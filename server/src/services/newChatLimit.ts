import type { Request } from 'express';
import type { Workspace } from '../../../shared/src/types';

/**
 * Settings › Messenger › Conversation › "New conversations per internet address": how many chats (and Messenger
 * tickets) visitors may start from one address in 24 hours. Stops someone who reinstalls the app or clears the
 * browser to get a new customer id each time. Signed-in users (your app's user id) and teammates are never limited.
 * Counts live in memory: a server restart starts them again.
 */
const DAY = 86_400_000;
const started = new Map<string, number[]>(); // address → when chats were started from it (last 24 hours)

export function newChatsPerDayOf(ws: Workspace | null | undefined): number | null {
  const n = Number(ws?.messenger?.conversation?.newChatsPerDay);
  return Number.isInteger(n) && n >= 1 ? n : null;
}

/** Addresses of the machine itself or a private network: the real visitor is behind them, so they aren't limited. */
function isPrivate(ip: string): boolean {
  if (ip === '127.0.0.1' || ip === '::1') return process.env.NODE_ENV === 'production'; // local testing counts
  return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.|fc|fd|fe80:)/i.test(ip);
}

/** The visitor's address as the server sees it (behind one proxy), or null when it can't be told apart. */
export function addressOf(req: Request): string | null {
  const ip = (req.ip || '').replace(/^::ffff:/i, '');
  return ip && !isPrivate(ip) ? ip : null;
}

function recent(ip: string, now: number) { return (started.get(ip) || []).filter(t => now - t < DAY); }

/** Seconds until this address may start another chat, or null when it may now. Records nothing. */
export function newChatWait(ws: Workspace | null | undefined, ip: string | null, now = Date.now()): number | null {
  const limit = newChatsPerDayOf(ws);
  if (!limit || !ip) return null;
  const times = recent(ip, now);
  return times.length >= limit ? Math.ceil((times[0] + DAY - now) / 1000) : null;
}

/** Counts one new chat from this address (call when it is actually created). */
export function countNewChat(ws: Workspace | null | undefined, ip: string | null, now = Date.now()): void {
  if (!newChatsPerDayOf(ws) || !ip) return;
  const times = recent(ip, now);
  times.push(now);
  started.set(ip, times);
  if (started.size > 50_000) for (const [k, ts] of started) if (!ts.length || now - ts[ts.length - 1] > DAY) started.delete(k);
}

/** The reply the Messengers show (they display the server's `error` text). */
export function tooManyChats(waitSeconds: number) {
  return {
    error: 'You’ve started a lot of conversations today. Please continue in one of your conversations, or try again later.',
    code: 'too_many_chats', retryAfter: waitSeconds,
  };
}

/** For tests. */
export function resetNewChatCounts() { started.clear(); }
