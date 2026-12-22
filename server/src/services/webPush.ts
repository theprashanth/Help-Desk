import webpush from 'web-push';
import { RecordRepository } from '../repositories/records';

/**
 * Web notifications to teammates' browsers (the dashboard), including the dashboard added to an iPhone's
 * Home Screen. Uses the standard Web Push protocol with the server's own VAPID keys: no Apple or Google
 * account. Off unless VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are set (npx web-push generate-vapid-keys).
 *  - Each browser that turns it on (Settings › Notifications) saves its subscription here.
 *  - Who gets what is decided by the callers (services/push.ts and the mention / snooze / SLA alerts).
 *  - Best-effort: never throws. Subscriptions the browser's push service reports as gone are removed.
 */
export interface WebPushSubscription {
  id: string;
  workspaceId?: string;
  agentId: string;
  endpoint: string;
  keys: { p256dh: string; auth: string };
  userAgent?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface WebPushPayload {
  title: string;
  body: string;
  /** Dashboard path to open when tapped, e.g. /agent/inbox?c=123 */
  url: string;
  /** Same tag replaces an earlier notification instead of stacking */
  tag?: string;
}

export const webPushRepo = new RecordRepository<WebPushSubscription>('web_push_subscriptions', 'webpush');

const TIMEOUT_MS = 8000;
let configuredFor = '';

/** The public key browsers subscribe with, or null when web notifications aren't set up on this server. */
export function webPushPublicKey(): string | null {
  const pub = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const priv = (process.env.VAPID_PRIVATE_KEY || '').trim();
  if (!pub || !priv) return null;
  if (configuredFor !== pub) {
    const subject = (process.env.VAPID_SUBJECT || '').trim() || 'mailto:support@example.com';
    try { webpush.setVapidDetails(subject, pub, priv); } catch (err: any) {
      console.warn('[web-push] the VAPID keys are not valid:', err?.message || err);
      return null;
    }
    configuredFor = pub;
  }
  return pub;
}

const validEndpoint = (u: unknown): u is string => {
  if (typeof u !== 'string' || u.length > 1000) return false;
  try { return new URL(u).protocol === 'https:'; } catch { return false; }
};

/** Save (or refresh) this browser for the teammate. A browser belongs to one teammate at a time. */
export async function saveSubscription(agentId: string, sub: any, userAgent?: string): Promise<WebPushSubscription | null> {
  const endpoint = sub?.endpoint, keys = sub?.keys;
  if (!validEndpoint(endpoint) || typeof keys?.p256dh !== 'string' || typeof keys?.auth !== 'string') return null;
  const all = await webPushRepo.list();
  for (const old of all.filter(s => s.endpoint === endpoint)) await webPushRepo.delete(old.id);
  // Keep the newest 10 browsers per teammate
  const mine = all.filter(s => s.agentId === agentId && s.endpoint !== endpoint)
    .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
  for (const old of mine.slice(0, Math.max(0, mine.length - 9))) await webPushRepo.delete(old.id);
  return webPushRepo.create({
    agentId, endpoint, keys: { p256dh: keys.p256dh.slice(0, 200), auth: keys.auth.slice(0, 100) },
    userAgent: typeof userAgent === 'string' ? userAgent.slice(0, 200) : undefined,
  });
}

/** Turn it off for this browser (only the teammate's own). */
export async function removeSubscription(agentId: string, endpoint: string): Promise<boolean> {
  const s = (await webPushRepo.list()).find(x => x.endpoint === endpoint && x.agentId === agentId);
  return s ? webPushRepo.delete(s.id) : false;
}

export async function hasSubscription(agentId: string, endpoint: string): Promise<boolean> {
  return (await webPushRepo.list()).some(x => x.endpoint === endpoint && x.agentId === agentId);
}

/** Send to these teammates' browsers. Returns how many browsers took it. */
export async function sendWebPush(agentIds: Iterable<string>, payload: WebPushPayload): Promise<number> {
  try {
    if (!webPushPublicKey()) return 0;
    const ids = new Set(agentIds);
    if (!ids.size) return 0;
    const subs = (await webPushRepo.list()).filter(s => ids.has(s.agentId));
    const body = JSON.stringify({ ...payload, title: payload.title.slice(0, 120), body: payload.body.slice(0, 300) });
    let sent = 0;
    await Promise.all(subs.map(async s => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, body, { TTL: 24 * 3600, urgency: 'high', timeout: TIMEOUT_MS });
        sent++;
      } catch (err: any) {
        // 404/410: the browser unsubscribed or was reset; forget it
        if (err?.statusCode === 404 || err?.statusCode === 410) await webPushRepo.delete(s.id);
        else console.warn('[web-push] could not send:', err?.statusCode || err?.message || err);
      }
    }));
    return sent;
  } catch (err: any) {
    console.warn('[web-push] could not send:', err?.message || err);
    return 0;
  }
}

/** Snooze ended / SLA missed: the assignee's browsers, or everyone's when unassigned (like the dashboard alert). */
export async function alertBrowsers(conv: { id: string; assignedAgentId?: string | null }, title: string, body: string, tag: string): Promise<void> {
  try {
    if (!webPushPublicKey()) return;
    let ids: string[];
    if (conv.assignedAgentId) ids = [conv.assignedAgentId];
    else {
      const { RepositoryFactory } = await import('../repositories/factory');
      ids = (await RepositoryFactory.getUserRepository().findAll()).filter(a => !a.away).map(a => a.id);
    }
    await sendWebPush(ids, { title, body, url: `/agent/inbox?c=${encodeURIComponent(conv.id)}`, tag });
  } catch { /* best-effort */ }
}
