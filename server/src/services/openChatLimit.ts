import { RepositoryFactory } from '../repositories/factory';
import type { Conversation, Workspace } from '../../../shared/src/types';

/**
 * Settings › Messenger › Widget › Content › Conversation: how many chats one customer may have open at once
 * (website, iOS and Android). Stops someone flooding the inbox with new chats. Tickets and resolved or closed
 * chats don't count. `null` = no limit.
 */
export function openChatLimit(ws: Workspace | null | undefined): number | null {
  const c = ws?.messenger?.conversation;
  if (c?.allowNewWhileOpen === false) return 1;
  const max = Number(c?.maxOpen);
  return Number.isInteger(max) && max >= 1 ? max : null;
}

/** A chat that is still waiting on the team (not a ticket, not resolved/closed/archived, not merged away). */
export function isOpenChat(c: Conversation): boolean {
  return (c.kind || 'conversation') === 'conversation'
    && c.status !== 'resolved' && c.status !== 'closed' && c.status !== 'archived'
    && !c.mergedInto;
}

/**
 * When this customer is at the limit: their most recently active open chat, which the Messenger continues
 * instead of starting another. `null` = they may start a new one.
 */
export async function chatToContinue(ws: Workspace | null | undefined, customerId: string | undefined): Promise<Conversation | null> {
  const limit = openChatLimit(ws);
  if (!limit || !customerId) return null;
  const open = (await RepositoryFactory.getConversationRepository().findAll())
    .filter(c => c.customer.id === customerId && isOpenChat(c))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return open.length >= limit ? open[0] : null;
}
