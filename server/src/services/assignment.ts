import { Agent, AssignmentSettings, Conversation, Workspace } from '../../../shared/src/types';
import { RepositoryFactory } from '../repositories/factory';
import { getActiveWorkspaceId } from '../context/tenant.context';
import { SocketService } from './socket';
import { recordEvent } from './events';

/*
 * Settings › Inbox › Assignments. Every default matches how assignment already worked, so a workspace
 * that changes nothing sees no difference:
 *  - default assignee "auto" (default team's rule, or balanced across everyone online)
 *  - replying doesn't assign you; presence shown; no away reasons required; no automatic away
 *  - no assignment limit; reassignment only for teammates who chose "Away and reassigning"
 */

export const DEFAULT_AWAY_REASONS = ['☕ On a break', '🍔 Out for lunch', '📅 In a meeting', '🏠 Done for the day', '🌴 On holiday', '🤒 Out sick'];

export type ResolvedAssignment = Required<Omit<AssignmentSettings, 'updatedAt'>> & { updatedAt?: string };

export function assignmentOf(ws?: Workspace | null): ResolvedAssignment {
  const a = ws?.assignment || {};
  const type = a.defaultAssignee?.type;
  return {
    defaultAssignee: type && ['auto', 'team', 'agent', 'none'].includes(type) ? { type, id: a.defaultAssignee?.id } : { type: 'auto' },
    selfAssignOnReply: !!a.selfAssignOnReply,
    showPresence: a.showPresence !== false,
    awayReasons: Array.isArray(a.awayReasons) ? a.awayReasons : DEFAULT_AWAY_REASONS,
    awayReasonRequired: !!a.awayReasonRequired,
    autoAway: { enabled: !!a.autoAway?.enabled, minutes: Math.min(480, Math.max(5, Number(a.autoAway?.minutes) || 30)), reassign: !!a.autoAway?.reassign },
    assignmentLimit: typeof a.assignmentLimit === 'number' && a.assignmentLimit > 0 ? a.assignmentLimit : null,
    reassign: {
      appliesTo: a.reassign?.appliesTo === 'conversations' || a.reassign?.appliesTo === 'tickets' ? a.reassign.appliesTo : 'all',
      onUnsnooze: {
        atCapacity: !!a.reassign?.onUnsnooze?.atCapacity,
        away: !!a.reassign?.onUnsnooze?.away,
        awayMode: a.reassign?.onUnsnooze?.awayMode === 'away_reassigning' ? 'away_reassigning' : 'away',
      },
    },
    updatedAt: a.updatedAt,
  };
}

/** Open conversations assigned to each teammate (merged ones don't count). */
export async function openCounts(): Promise<Record<string, number>> {
  const open = await RepositoryFactory.getConversationRepository().countFields({ rawStatus: ['open', 'waiting'], notMerged: true });
  const counts: Record<string, number> = {};
  for (const c of open) if (c.assignedAgentId) counts[c.assignedAgentId] = (counts[c.assignedAgentId] || 0) + 1;
  return counts;
}

/** Reassignment covers this kind of conversation? (Issues are never reassigned.) */
function covers(settings: ResolvedAssignment, conv: Conversation): boolean {
  const kind = conv.kind || 'conversation';
  if (kind === 'issue') return false;
  const to = settings.reassign.appliesTo;
  return to === 'all' || (to === 'tickets' ? kind === 'ticket' : kind === 'conversation');
}

/**
 * Give a conversation to someone else (its team's rule, or balanced across everyone available),
 * never back to `from`. Nobody available: it goes back to the team inbox / unassigned.
 */
async function reassign(conv: Conversation, from: Agent, why: string): Promise<Conversation | null> {
  const { pickFromTeam, teamsRepo, pickBalanced } = await import('./teams');
  const team = conv.teamId ? await teamsRepo.get(conv.teamId) : null;
  let to: string | undefined;
  if (team) to = await pickFromTeam(team, [from.id]);
  else to = await pickBalanced([from.id]);
  const repo = RepositoryFactory.getConversationRepository();
  const updated = await repo.update(conv.id, { assignedAgentId: to || null } as any, { touch: false });
  if (!updated) return null;
  const toAgent = to ? await RepositoryFactory.getUserRepository().findById(to) : null;
  await recordEvent(conv.id, 'assignment',
    toAgent ? `Reassigned from ${from.name} to ${toAgent.name} because ${from.name} ${why}` : `Unassigned from ${from.name} because ${from.name} ${why}${team ? ` (back to the ${team.name} inbox)` : ''}`,
    undefined, { field: 'assignedAgentId', from: from.id, to: to || null, auto: true, targetId: to, targetName: toAgent?.name });
  SocketService.broadcastConversationUpdate(updated);
  return updated;
}

/** A customer wrote: if the assignee is "Away and reassigning", someone else takes it. */
export async function reassignOnCustomerReply(conv: Conversation): Promise<void> {
  try {
    if (!conv.assignedAgentId) return;
    const ws = await RepositoryFactory.getWorkspaceRepository().findById(getActiveWorkspaceId());
    const settings = assignmentOf(ws);
    if (!covers(settings, conv)) return;
    const agent = await RepositoryFactory.getUserRepository().findById(conv.assignedAgentId);
    if (!agent?.away || !agent.awayReassign) return;
    await reassign(conv, agent, 'is away');
  } catch (err: any) {
    console.error('[Assignment] Reassign on reply failed:', err.message);
  }
}

/** A snooze ended: reassign if the assignee is away or at their limit (Settings › Assignments › Reassignment). */
export async function reassignOnUnsnooze(conv: Conversation): Promise<void> {
  try {
    if (!conv.assignedAgentId) return;
    const ws = await RepositoryFactory.getWorkspaceRepository().findById(getActiveWorkspaceId());
    const settings = assignmentOf(ws);
    const rule = settings.reassign.onUnsnooze;
    if ((!rule.away && !rule.atCapacity) || !covers(settings, conv)) return;
    const agent = await RepositoryFactory.getUserRepository().findById(conv.assignedAgentId);
    if (!agent) return;
    if (rule.away && agent.away && (rule.awayMode === 'away' || agent.awayReassign)) {
      await reassign(conv, agent, 'is away');
      return;
    }
    if (rule.atCapacity) {
      const { teamsRepo } = await import('./teams');
      const team = conv.teamId ? await teamsRepo.get(conv.teamId) : null;
      const limit = settings.assignmentLimit || team?.assignment.capacity || 0;
      if (!limit) return;
      const counts = await openCounts();
      const others = (counts[agent.id] || 0) - 1; // their other open conversations
      if (others >= limit) await reassign(conv, agent, `has reached their limit of ${limit} open conversations`);
    }
  } catch (err: any) {
    console.error('[Assignment] Reassign on unsnooze failed:', err.message);
  }
}

/**
 * Automatic away for teammates whose dashboard has been closed (computer off, asleep) longer than the
 * workspace allows. The dashboard itself handles inactivity while it's open.
 */
export async function autoAwayOffline(): Promise<void> {
  const ws = await RepositoryFactory.getWorkspaceRepository().findById(getActiveWorkspaceId());
  const settings = assignmentOf(ws);
  if (!settings.autoAway.enabled) return;
  const cutoff = Date.now() - settings.autoAway.minutes * 60_000;
  for (const a of await RepositoryFactory.getUserRepository().findAll()) {
    if (a.away || SocketService.onlineAgents.has(a.id) || !a.lastSeen || Date.parse(a.lastSeen) > cutoff) continue;
    const updated = await RepositoryFactory.getUserRepository().update(a.id, { away: true, autoAway: true, awayReason: 'Inactive', awayReassign: settings.autoAway.reassign });
    if (updated) { SocketService.emitGlobal('agent:status', { agentId: a.id, away: true, awayReason: 'Inactive', awayReassign: settings.autoAway.reassign, autoAway: true }); SocketService.notifyMessengers(); }
  }
}
