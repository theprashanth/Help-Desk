import { Conversation } from '../../../../shared/src/types';
import { API_URL } from './config';

/** Resolved or closed, and not reopened yet: the Reopen action applies. */
export const canReopen = (c: Pick<Conversation, 'status' | 'reopenedAt'>) =>
  (c.status === 'resolved' || c.status === 'closed') && !c.reopenedAt;

/** Closed and not reopened: the Close action doesn't apply (a reopened closed chat can be closed again). */
export const isClosedNow = (c: Pick<Conversation, 'status' | 'reopenedAt'>) => c.status === 'closed' && !c.reopenedAt;

/** Reopened: back in Open while the state stays Resolved/Closed. */
export const isReopened = (c: Pick<Conversation, 'status' | 'reopenedAt'>) =>
  !!c.reopenedAt && (c.status === 'resolved' || c.status === 'closed');

/** Intercom-style Reopen: puts it back in Open; the state (Resolved / Closed) stays as it was. */
export async function reopenConversation(id: string, token: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const r = await fetch(`${API_URL}/api/tickets/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ reopen: true }),
    });
    if (r.ok) return { ok: true };
    const d = await r.json().catch(() => ({}));
    return { ok: false, error: d.error || 'Couldn’t reopen it' };
  } catch {
    return { ok: false, error: 'Couldn’t reach the server' };
  }
}
