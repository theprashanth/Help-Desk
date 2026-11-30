import { RecordRepository } from '../repositories/records';
import { RepositoryFactory } from '../repositories/factory';
import { SocketService } from './socket';
import { getActiveWorkspaceId } from '../context/tenant.context';
import { Agent, Team } from '../../../shared/src/types';
import { assignmentOf, openCounts } from './assignment';

/**
 * Team inboxes and assignment rules (Settings › Teams).
 *  - Every new customer conversation goes to the workspace's default team, if one is set.
 *  - The team's rule picks a teammate: manual (none), round robin (take turns) or balanced
 *    (fewest open conversations). Only teammates who are online, not Away, have a full seat and
 *    are under the team's capacity are picked.
 *  - No teams yet: the whole workspace is balanced, as before.
 */
export const teamsRepo = new RecordRepository<Team>('teams', 'team');

type Pick = { teamId?: string; assignedAgentId?: string; reason?: string };

/** Settings › Assignments › assignment limit (no limit unless an admin sets one). */
async function workspaceLimit(): Promise<number | null> {
  const ws = await RepositoryFactory.getWorkspaceRepository().findById(getActiveWorkspaceId());
  return assignmentOf(ws).assignmentLimit;
}

function available(agents: Agent[]): Agent[] {
  return agents.filter(a => SocketService.onlineAgents.has(a.id) && !a.away && a.role !== 'light');
}

/** Pick a teammate from a team by its rule. Updates the round-robin pointer. */
export async function pickFromTeam(team: Team, exclude: string[] = []): Promise<string | undefined> {
  if (team.assignment.method === 'manual') return undefined;
  const all = await RepositoryFactory.getUserRepository().findAll();
  const byId = new Map(all.map(a => [a.id, a]));
  const members = available(team.memberIds.map(id => byId.get(id)).filter((a): a is Agent => !!a)).filter(a => !exclude.includes(a.id));
  if (!members.length) return undefined;
  const counts = await openCounts();
  const wsLimit = await workspaceLimit();
  const cap = team.assignment.capacity && wsLimit ? Math.min(team.assignment.capacity, wsLimit) : team.assignment.capacity || wsLimit || 0;
  const eligible = members.filter(a => !cap || (counts[a.id] || 0) < cap);
  if (!eligible.length) return undefined;

  let chosen: Agent;
  if (team.assignment.method === 'round_robin') {
    // Next one after whoever got the last conversation, in the team's member order
    const order = team.memberIds;
    const start = team.assignment.lastAssignedId ? order.indexOf(team.assignment.lastAssignedId) + 1 : 0;
    const rotated = [...order.slice(start), ...order.slice(0, start)];
    chosen = rotated.map(id => eligible.find(a => a.id === id)).find((a): a is Agent => !!a) || eligible[0];
    await teamsRepo.update(team.id, { assignment: { ...team.assignment, lastAssignedId: chosen.id } });
  } else {
    chosen = [...eligible].sort((a, b) => (counts[a.id] || 0) - (counts[b.id] || 0))[0];
  }
  return chosen.id;
}

/** Balanced across everyone available (fewest open conversations), under the assignment limit if one is set. */
export async function pickBalanced(exclude: string[] = []): Promise<string | undefined> {
  const agents = available(await RepositoryFactory.getUserRepository().findAll()).filter(a => !exclude.includes(a.id));
  if (!agents.length) return undefined;
  const counts = await openCounts();
  const limit = await workspaceLimit();
  const eligible = limit ? agents.filter(a => (counts[a.id] || 0) < limit) : agents;
  if (!eligible.length) return undefined;
  return [...eligible].sort((a, b) => (counts[a.id] || 0) - (counts[b.id] || 0))[0].id;
}

/**
 * Where a brand-new inbound conversation goes (Settings › Inbox › Assignments › Default assignee):
 * auto = the default team and its rule, or balanced across everyone (the original behaviour);
 * a team inbox and its rule; one teammate; or unassigned.
 */
export async function routeNewConversation(): Promise<Pick> {
  const ws = await RepositoryFactory.getWorkspaceRepository().findById(getActiveWorkspaceId());
  const choice = assignmentOf(ws).defaultAssignee;
  if (choice.type === 'none') return {};
  if (choice.type === 'agent' && choice.id) {
    const agent = await RepositoryFactory.getUserRepository().findById(choice.id);
    if (agent && agent.role !== 'light') return { assignedAgentId: agent.id, reason: 'default assignee' };
  }
  const teamId = choice.type === 'team' && choice.id ? choice.id : ws?.defaultTeamId;
  const team = teamId ? await teamsRepo.get(teamId) : null;
  if (team) {
    const id = await pickFromTeam(team);
    return { teamId: team.id, assignedAgentId: id, reason: id ? `${team.name} · ${team.assignment.method === 'round_robin' ? 'round robin' : 'balanced'}` : undefined };
  }
  // No teams: balanced across everyone available (the original behaviour)
  const id = await pickBalanced();
  return id ? { assignedAgentId: id, reason: 'balanced' } : {};
}
