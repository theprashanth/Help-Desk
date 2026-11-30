import { Response } from 'express';
import { AuthenticatedRequest } from '../middleware/auth';
import { RepositoryFactory } from '../repositories/factory';
import { AssignmentSettings } from '../../../shared/src/types';
import { assignmentOf, DEFAULT_AWAY_REASONS } from '../services/assignment';
import { teamsRepo } from '../services/teams';
import { logAudit } from '../services/audit';

const wsIdOf = (req: AuthenticatedRequest) => req.workspaceId || req.user?.workspaceId || 'default_workspace';

/** GET /api/assignment — any teammate (the dashboard needs presence, away reasons and automatic away). */
export async function getAssignment(req: AuthenticatedRequest, res: Response) {
  if (!req.user) return res.status(401).json({ error: 'Unauthenticated' });
  const ws = await RepositoryFactory.getWorkspaceRepository().findById(wsIdOf(req));
  return res.json({ ...assignmentOf(ws), defaultAwayReasons: DEFAULT_AWAY_REASONS });
}

/** PUT /api/assignment — admins. Only the fields sent change. */
export async function updateAssignment(req: AuthenticatedRequest, res: Response) {
  if (!req.user) return res.status(401).json({ error: 'Unauthenticated' });
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Only admins can change assignment settings', code: 'admin_only' });
  const repo = RepositoryFactory.getWorkspaceRepository();
  const ws = await repo.findById(wsIdOf(req));
  if (!ws) return res.status(404).json({ error: 'Workspace not found' });
  const b = req.body || {};
  const next: AssignmentSettings = { ...(ws.assignment || {}) };
  const changed: string[] = [];
  const bool = (k: string) => { if (b[k] !== undefined && typeof b[k] !== 'boolean') throw new Error(`${k} must be true or false`); return b[k]; };

  try {
    if (b.defaultAssignee !== undefined) {
      const t = b.defaultAssignee?.type;
      if (!['auto', 'team', 'agent', 'none'].includes(t)) throw new Error('Choose who new conversations go to');
      const id = typeof b.defaultAssignee?.id === 'string' ? b.defaultAssignee.id : undefined;
      if (t === 'team') {
        const team = id ? await teamsRepo.get(id) : null;
        if (!team) throw new Error('That team inbox doesn’t exist');
        changed.push(`default assignee: ${team.name} team inbox`);
      } else if (t === 'agent') {
        const agent = id ? await RepositoryFactory.getUserRepository().findById(id) : null;
        if (!agent) throw new Error('That teammate doesn’t exist');
        if (agent.role === 'light') throw new Error('Light seats can’t reply to customers, so they can’t be the default assignee');
        changed.push(`default assignee: ${agent.name}`);
      } else changed.push(`default assignee: ${t === 'none' ? 'unassigned' : 'automatic'}`);
      next.defaultAssignee = { type: t, ...(t === 'team' || t === 'agent' ? { id } : {}) };
    }
    if (bool('selfAssignOnReply') !== undefined) { next.selfAssignOnReply = b.selfAssignOnReply; changed.push(`self-assign by replying ${b.selfAssignOnReply ? 'on' : 'off'}`); }
    if (bool('showPresence') !== undefined) { next.showPresence = b.showPresence; changed.push(`teammate presence ${b.showPresence ? 'shown' : 'hidden'}`); }
    if (bool('awayReasonRequired') !== undefined) { next.awayReasonRequired = b.awayReasonRequired; changed.push(`away reasons ${b.awayReasonRequired ? 'mandatory' : 'optional'}`); }
    if (b.awayReasons !== undefined) {
      if (!Array.isArray(b.awayReasons)) throw new Error('awayReasons must be a list');
      const list = Array.from(new Set(b.awayReasons.map((r: unknown) => String(r ?? '').trim()).filter(Boolean))) as string[];
      if (!list.length) throw new Error('Keep at least one away reason');
      if (list.length > 20) throw new Error('At most 20 away reasons');
      if (list.some(r => r.length > 60)) throw new Error('Away reasons must be at most 60 characters');
      next.awayReasons = list; changed.push('away reasons');
    }
    if (b.autoAway !== undefined) {
      const minutes = Number(b.autoAway?.minutes);
      if (!Number.isInteger(minutes) || minutes < 5 || minutes > 480) throw new Error('Automatic away must be between 5 minutes and 8 hours');
      next.autoAway = { enabled: !!b.autoAway?.enabled, minutes, reassign: !!b.autoAway?.reassign };
      changed.push(next.autoAway.enabled ? `automatic away after ${minutes} min${next.autoAway.reassign ? ' (reassigning)' : ''}` : 'automatic away off');
    }
    if (b.assignmentLimit !== undefined) {
      const n = b.assignmentLimit === null || b.assignmentLimit === '' ? null : Number(b.assignmentLimit);
      if (n !== null && (!Number.isInteger(n) || n < 1 || n > 500)) throw new Error('The assignment limit must be between 1 and 500');
      next.assignmentLimit = n; changed.push(n ? `assignment limit ${n}` : 'no assignment limit');
    }
    if (b.reassign !== undefined) {
      const r = b.reassign || {};
      if (!['all', 'conversations', 'tickets'].includes(r.appliesTo)) throw new Error('Reassignment must apply to conversations, tickets or both');
      const u = r.onUnsnooze || {};
      if (!['away', 'away_reassigning'].includes(u.awayMode)) throw new Error('Choose Away or Away and reassigning');
      next.reassign = { appliesTo: r.appliesTo, onUnsnooze: { atCapacity: !!u.atCapacity, away: !!u.away, awayMode: u.awayMode } };
      changed.push('reassignment rules');
    }
  } catch (e: any) {
    return res.status(400).json({ error: e.message });
  }

  next.updatedAt = new Date().toISOString();
  const updated = await repo.update(ws.id, { assignment: next });
  if (changed.length) await logAudit(req, 'settings.assignment', `Assignments: ${changed.join('; ')}`);
  return res.json({ ...assignmentOf(updated), defaultAwayReasons: DEFAULT_AWAY_REASONS });
}
