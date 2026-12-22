import type { Conversation, Message } from '../../../shared/src/types';

/**
 * Which conversations a list wants, in one place for both stores: MongoDB turns it into a query
 * (mongoMatch / mongoSortStage), the local JSON files test each conversation with matchesInbox.
 * Every field is optional; an empty query means every conversation in the workspace.
 */
export interface InboxQuery {
  /** Inbox states: a Resolved/Closed conversation that was reopened counts as 'open' (inboxStatus). */
  status?: string[];
  /** The stored state as it is (a reopened conversation stays 'resolved'), for counts and jobs. */
  rawStatus?: string[];
  /** 'only' = snoozed until later, 'exclude' = not snoozed. */
  snoozed?: 'only' | 'exclude';
  priority?: string[];
  category?: string[];
  /** An agent id, or null / 'unassigned' for nobody. */
  assignedAgentId?: string | null;
  unread?: boolean;
  /** Conversations of customers with this tag. */
  tag?: string;
  kind?: string[];
  createdByAgentId?: string;
  /** Chat-flow chats never handed to a person: all, still in the menus, or resolved by the bot. */
  bot?: 'handled' | 'active' | 'resolved';
  teamId?: string;
  /** A brand id, or 'default' for conversations without one. */
  brand?: string;
  /** 'all' = every chat the AI Agent answered, 'active' = it's answering now, 'notActive' = the team's. */
  ai?: 'all' | 'active' | 'notActive';
  /** The AI Agent's state on the chat exactly (active / resolved / handoff). */
  aiState?: string;
  ids?: string[];
  customerId?: string;
  customerIds?: string[];
  /** Merged into one of these conversations. */
  mergedIntoIds?: string[];
  /** Any of these words (any case) in the ticket number, id, title, description or tags (Search). */
  textAny?: string[];
  /** Started at or after / at or before (ISO). */
  createdSince?: string;
  createdUntil?: string;
  /** Rated (CSAT) at or after (ISO). */
  ratedSince?: string;
  linkedIssueId?: string;
  /** Ticket number, title, last message or the customer's name / email / phone / tags. */
  search?: string;
  /** Conversations with a response-time clock (sla) running. */
  hasSla?: boolean;
  /** Snoozed until this moment or earlier (ISO). */
  snoozeEndedBy?: string;
  /** Changed at or after this moment (ISO). */
  updatedSince?: string;
  notMerged?: boolean;
}

export type InboxSort = 'last_activity' | 'date_started' | 'priority' | 'snoozed_until' | 'sla_due' | 'updated';
/** desc: newest / highest / soonest due first (as the inbox's sort menu means it). */
export interface InboxPage { sort?: InboxSort; desc?: boolean; offset?: number; limit?: number }

export const inboxStatus = (c: { status: string; reopenedAt?: string | null }) =>
  c.reopenedAt && (c.status === 'resolved' || c.status === 'closed') ? 'open' : c.status;

const PRIORITY_RANK: Record<string, number> = { none: 0, low: 1, medium: 2, high: 3, critical: 4 };
export const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const BOT_STATES = (b: NonNullable<InboxQuery['bot']>) => (b === 'active' ? ['menu', 'confirm'] : b === 'resolved' ? ['done'] : ['menu', 'confirm', 'done']);

/** Does this conversation belong in the list? (Local JSON files; MongoDB uses mongoMatch.) */
export function matchesInbox(c: Conversation, q: InboxQuery, now: number = Date.now()): boolean {
  const snoozed = !!c.snoozedUntil && Date.parse(c.snoozedUntil) > now;
  if (q.status?.length && !q.status.includes(inboxStatus(c))) return false;
  if (q.rawStatus?.length && !q.rawStatus.includes(c.status)) return false;
  if (q.snoozed === 'only' && !snoozed) return false;
  if (q.snoozed === 'exclude' && snoozed) return false;
  if (q.priority?.length && !q.priority.includes(c.priority)) return false;
  if (q.category?.length && !q.category.includes(c.category)) return false;
  if (q.assignedAgentId !== undefined) {
    if (q.assignedAgentId === null || q.assignedAgentId === 'unassigned') { if (c.assignedAgentId) return false; }
    else if (c.assignedAgentId !== q.assignedAgentId) return false;
  }
  if (q.unread && !(c.unreadCountAgent > 0)) return false;
  if (q.tag && !c.customer?.tags?.includes(q.tag)) return false;
  if (q.kind?.length && !q.kind.includes(c.kind || 'conversation')) return false;
  if (q.createdByAgentId && c.createdByAgentId !== q.createdByAgentId) return false;
  if (q.bot && !(c.bot && BOT_STATES(q.bot).includes(c.bot.state))) return false;
  if (q.teamId && c.teamId !== q.teamId) return false;
  if (q.brand && (q.brand === 'default' ? !!c.brandId : c.brandId !== q.brand)) return false;
  if (q.ai === 'all' && !c.aiAgent) return false;
  if (q.ai === 'active' && c.aiAgent?.state !== 'active') return false;
  if (q.ai === 'notActive' && c.aiAgent?.state === 'active') return false;
  if (q.aiState && c.aiAgent?.state !== q.aiState) return false;
  if (q.ids && !q.ids.includes(c.id)) return false;
  if (q.customerId && c.customer?.id !== q.customerId) return false;
  if (q.customerIds && !q.customerIds.includes(c.customer?.id)) return false;
  if (q.textAny && !q.textAny.some(t => [c.ticketNumber, c.id, c.title, c.description, ...(c.tags || [])].some(v => typeof v === 'string' && v.toLowerCase().includes(t.toLowerCase())))) return false;
  if (q.mergedIntoIds && !(c.mergedInto && q.mergedIntoIds.includes((c.mergedInto as any).id))) return false;
  if (q.createdSince && !(Date.parse(c.createdAt) >= Date.parse(q.createdSince))) return false;
  if (q.createdUntil && !(Date.parse(c.createdAt) <= Date.parse(q.createdUntil))) return false;
  if (q.ratedSince && !(c.rating?.at && c.rating.at >= q.ratedSince)) return false;
  if (q.linkedIssueId && c.linkedIssueId !== q.linkedIssueId) return false;
  if (q.hasSla && !c.sla) return false;
  if (q.snoozeEndedBy && !(c.snoozedUntil && c.snoozedUntil <= q.snoozeEndedBy)) return false;
  if (q.updatedSince && !(c.updatedAt >= q.updatedSince)) return false;
  if (q.notMerged && c.mergedInto) return false;
  if (q.search) {
    const re = new RegExp(escapeRegex(q.search), 'i');
    const cu = c.customer || ({} as any);
    if (![c.ticketNumber, c.title, c.lastMessageSnippet, cu.name, cu.email, cu.phone, ...(cu.tags || [])].some(v => typeof v === 'string' && re.test(v))) return false;
  }
  return true;
}

/** The value a list is sorted by (bigger = first when desc). Same rules as mongoSortStage. */
export function sortValue(c: Conversation, sort: InboxSort, now: number = Date.now()): number {
  const t = (iso?: string | null) => (iso ? Date.parse(iso) || 0 : 0);
  switch (sort) {
    case 'date_started': return t(c.createdAt);
    case 'priority': return PRIORITY_RANK[c.priority] || 0;
    case 'snoozed_until': return c.snoozedUntil && t(c.snoozedUntil) > now ? t(c.snoozedUntil) : 0;
    // Soonest due first; conversations without a clock go last
    case 'sla_due': return c.sla?.dueAt ? -t(c.sla.dueAt) : -Number.MAX_SAFE_INTEGER;
    case 'updated': return t(c.updatedAt);
    default: return t(c.lastMessageAt || c.updatedAt || c.createdAt);
  }
}

/** Sort and cut one page (local JSON files). Ties: most recently changed first. */
export function pageOf<T extends Conversation>(list: T[], p: InboxPage, now: number = Date.now()): T[] {
  const sort = p.sort || 'last_activity', dir = p.desc === false ? -1 : 1;
  const sorted = [...list].sort((a, b) => (sortValue(b, sort, now) - sortValue(a, sort, now)) * dir || b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id));
  const from = Math.max(0, p.offset || 0);
  return p.limit ? sorted.slice(from, from + p.limit) : sorted.slice(from);
}

// ── MongoDB ─────────────────────────────────────────────────────────────────

/**
 * The query for mongoMatch's conversations. `customerIds` answers the parts that live on customers
 * (tag, search by name/email/phone); null means that part isn't asked for.
 */
export function mongoMatch(q: InboxQuery, now: Date, customerIds: { tag: string[] | null; search: string[] | null }): Record<string, any> {
  const and: Record<string, any>[] = [];
  if (q.status?.length) {
    const w = q.status;
    const plain = w.filter(s => !['resolved', 'closed'].includes(s));
    const done = w.filter(s => ['resolved', 'closed'].includes(s));
    const or: Record<string, any>[] = [];
    if (plain.length) or.push({ status: { $in: plain } });
    if (done.length) or.push({ status: { $in: done }, reopenedAt: null });                       // not reopened
    if (w.includes('open')) or.push({ status: { $in: ['resolved', 'closed'] }, reopenedAt: { $ne: null } }); // reopened = open
    and.push(or.length ? { $or: or } : { _id: { $in: [] } });
  }
  if (q.rawStatus?.length) and.push({ status: { $in: q.rawStatus } });
  if (q.snoozed === 'only') and.push({ snoozedUntil: { $gt: now } });
  if (q.snoozed === 'exclude') and.push({ $or: [{ snoozedUntil: null }, { snoozedUntil: { $lte: now } }] });
  if (q.priority?.length) and.push({ priority: { $in: q.priority } });
  if (q.category?.length) and.push({ category: { $in: q.category } });
  if (q.assignedAgentId !== undefined) {
    and.push(q.assignedAgentId === null || q.assignedAgentId === 'unassigned'
      ? { $or: [{ assignedAgentId: { $exists: false } }, { assignedAgentId: null }, { assignedAgentId: '' }] }
      : { assignedAgentId: q.assignedAgentId });
  }
  if (q.unread) and.push({ unreadCountAgent: { $gt: 0 } });
  if (q.tag) and.push({ customerId: { $in: customerIds.tag || [] } });
  if (q.kind?.length) and.push(q.kind.includes('conversation') ? { kind: { $in: [...q.kind, null] } } : { kind: { $in: q.kind } });
  if (q.createdByAgentId) and.push({ createdByAgentId: q.createdByAgentId });
  if (q.bot) and.push({ 'bot.state': { $in: BOT_STATES(q.bot) } });
  if (q.teamId) and.push({ teamId: q.teamId });
  if (q.brand) and.push(q.brand === 'default' ? { $or: [{ brandId: { $exists: false } }, { brandId: null }, { brandId: '' }] } : { brandId: q.brand });
  if (q.ai === 'all') and.push({ aiAgent: { $exists: true, $ne: null } });
  if (q.ai === 'active') and.push({ 'aiAgent.state': 'active' });
  if (q.ai === 'notActive') and.push({ 'aiAgent.state': { $ne: 'active' } });
  if (q.aiState) and.push({ 'aiAgent.state': q.aiState });
  if (q.ids) and.push({ _id: { $in: q.ids } });
  if (q.customerId) and.push({ customerId: q.customerId });
  if (q.customerIds) and.push({ customerId: { $in: q.customerIds } });
  if (q.textAny?.length) and.push({ $or: q.textAny.flatMap(t => { const re = new RegExp(escapeRegex(t), 'i'); return [{ ticketNumber: re }, { _id: re }, { title: re }, { description: re }, { tags: re }]; }) });
  if (q.mergedIntoIds) and.push({ 'mergedInto.id': { $in: q.mergedIntoIds } });
  if (q.createdSince) and.push({ createdAt: { $gte: new Date(q.createdSince) } });
  if (q.createdUntil) and.push({ createdAt: { $lte: new Date(q.createdUntil) } });
  if (q.ratedSince) and.push({ 'rating.at': { $gte: q.ratedSince } });
  if (q.linkedIssueId) and.push({ linkedIssueId: q.linkedIssueId });
  if (q.hasSla) and.push({ sla: { $exists: true, $ne: null } });
  if (q.snoozeEndedBy) and.push({ snoozedUntil: { $ne: null, $lte: new Date(q.snoozeEndedBy) } });
  if (q.updatedSince) and.push({ updatedAt: { $gte: new Date(q.updatedSince) } });
  if (q.notMerged) and.push({ $or: [{ mergedInto: { $exists: false } }, { mergedInto: null }] });
  if (q.search) {
    const re = new RegExp(escapeRegex(q.search), 'i');
    and.push({ $or: [{ ticketNumber: re }, { title: re }, { lastMessageSnippet: re }, { customerId: { $in: customerIds.search || [] } }] });
  }
  return and.length ? { $and: and } : {};
}

/** Aggregation stages that sort like sortValue (with the same tie-breaks). */
export function mongoSortStages(p: InboxPage, now: Date): Record<string, any>[] {
  const sort = p.sort || 'last_activity', dir = p.desc === false ? 1 : -1;
  let key: any;
  switch (sort) {
    case 'date_started': key = '$createdAt'; break;
    case 'priority': key = { $switch: { branches: Object.entries(PRIORITY_RANK).map(([k, v]) => ({ case: { $eq: ['$priority', k] }, then: v })), default: 0 } }; break;
    case 'snoozed_until': key = { $cond: [{ $gt: ['$snoozedUntil', now] }, { $toLong: '$snoozedUntil' }, 0] }; break;
    case 'sla_due': key = { $cond: [{ $ifNull: ['$sla.dueAt', false] }, { $multiply: [-1, { $toLong: { $toDate: '$sla.dueAt' } }] }, -Number.MAX_SAFE_INTEGER] }; break;
    case 'updated': key = '$updatedAt'; break;
    default: key = { $ifNull: ['$lastMessageAt', '$updatedAt', '$createdAt'] };
  }
  return [{ $addFields: { __sort: key } }, { $sort: { __sort: dir, updatedAt: -1, _id: -1 } }];
}

// ── Who wrote last ──────────────────────────────────────────────────────────

/** Messages that aren't people talking: they don't change "who wrote last" or the list's order. */
export const NOT_SPOKEN = new Set(['event', 'customer_event', 'csat_request', 'auto_reply', 'merged_indicator']);

export const isSpoken = (m: Pick<Message, 'isInternalNote' | 'sender' | 'metadata'>) =>
  !m.isInternalNote && (m.sender?.type === 'customer' || m.sender?.type === 'agent') && !NOT_SPOKEN.has(m.metadata?.type);

/** The fields a conversation keeps about its latest spoken message (null when there is none). */
export function lastMessageFields(m: Pick<Message, 'sender' | 'createdAt'> | null) {
  return m
    ? { lastMessageAt: m.createdAt, lastMessageFrom: (m.sender.type === 'customer' ? 'customer' : 'team') as 'customer' | 'team', lastMessageBy: { id: m.sender.id, name: m.sender.name } }
    : { lastMessageAt: null, lastMessageFrom: null, lastMessageBy: null };
}
