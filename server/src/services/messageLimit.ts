import type { Workspace } from '../../../shared/src/types';

/**
 * Settings › Messenger › Conversation › "Messages per customer": how fast one customer may send messages
 * (website, iOS and Android), so one person can't flood a chat. Teammates are never limited.
 * Counts live in memory: a server restart starts them again, which is fine for a short window.
 */
const MINUTE = 60_000, HOUR = 3_600_000;
const sent = new Map<string, number[]>(); // customer id → times of their recent messages (last hour)

export function messageLimitOf(ws: Workspace | null | undefined): { perMinute: number; perHour: number } | null {
  const l = ws?.messenger?.conversation?.messageLimit;
  const perMinute = Number(l?.perMinute) || 0, perHour = Number(l?.perHour) || 0;
  return perMinute > 0 || perHour > 0 ? { perMinute, perHour } : null;
}

/**
 * Records one message from this customer when it's allowed. Returns null when it may be sent,
 * or the number of seconds to wait when they're over the limit (nothing is recorded then).
 */
export function takeMessage(ws: Workspace | null | undefined, customerId: string | undefined, now = Date.now()): number | null {
  const limit = messageLimitOf(ws);
  if (!limit || !customerId) return null;
  const times = (sent.get(customerId) || []).filter(t => now - t < HOUR);
  const lastMinute = times.filter(t => now - t < MINUTE);
  let wait = 0;
  if (limit.perMinute && lastMinute.length >= limit.perMinute) wait = Math.max(wait, lastMinute[0] + MINUTE - now);
  if (limit.perHour && times.length >= limit.perHour) wait = Math.max(wait, times[0] + HOUR - now);
  if (wait > 0) { sent.set(customerId, times); return Math.ceil(wait / 1000); }
  times.push(now);
  sent.set(customerId, times);
  if (sent.size > 50_000) for (const [id, ts] of sent) if (!ts.length || now - ts[ts.length - 1] > HOUR) sent.delete(id);
  return null;
}

/** The reply the Messengers show (they display the server's `error` text). */
export function tooFast(waitSeconds: number) {
  const minutes = Math.ceil(waitSeconds / 60);
  const wait = waitSeconds <= 90 ? `${waitSeconds} second${waitSeconds === 1 ? '' : 's'}` : `${minutes} minutes`;
  return { error: `You're sending messages too fast. Please wait ${wait} and try again.`, code: 'too_many_messages', retryAfter: waitSeconds };
}
