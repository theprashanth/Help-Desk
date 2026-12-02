import http2 from 'http2';
import jwt from 'jsonwebtoken';
import { RecordRepository } from '../repositories/records';
import { RepositoryFactory } from '../repositories/factory';
import { plainText } from './conversationView';
import { Conversation, Message, Workspace } from '../../../shared/src/types';

/**
 * Push notifications to customers' phones (the native iOS SDK), sent straight to Apple (APNs).
 *  - The SDK registers its device token for the person (POST /api/messenger/push-token).
 *  - A teammate's public reply sends "Rishi: <text>" to every device of that person; tapping it opens the
 *    conversation (payload `helpdesk.conversationId`).
 *  - Settings › Messenger › Mobile: the APNs key (.p8), Key ID, Team ID and bundle id. The key never leaves
 *    the server. Best-effort: never throws or blocks a request; tokens Apple rejects are removed.
 */
export interface CustomerDevice {
  id: string;
  workspaceId?: string;
  customerId: string;
  token: string;
  platform: 'ios' | 'android';
  bundleId?: string;
  sandbox?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface ApnsSettings {
  teamId: string;
  keyId: string;
  bundleId: string;
  key: string;              // the .p8 file's contents (server-side only)
  enabled: boolean;
  updatedAt?: string;
  lastError?: string | null;
  lastSentAt?: string;
}

export const customerDevicesRepo = new RecordRepository<CustomerDevice>('customer_devices', 'cdev');

const TOKEN_RE = /^[0-9a-f]{64,200}$/i;
export const isApnsToken = (t: unknown): t is string => typeof t === 'string' && TOKEN_RE.test(t);
/** FCM registration tokens: long, URL-safe characters plus ':' */
const FCM_RE = /^[A-Za-z0-9_:\-]{100,4096}$/;
export const isFcmToken = (t: unknown): t is string => typeof t === 'string' && FCM_RE.test(t);

export const apnsOf = (ws?: Workspace | null): ApnsSettings | null => ws?.mobilePush?.apns || null;

/** Save a device for this person. A token moves to whoever used the app on that phone last. */
export async function registerCustomerDevice(customerId: string, token: string, opts: { platform?: 'ios' | 'android'; bundleId?: string; sandbox?: boolean }) {
  const platform = opts.platform || 'ios';
  const all = await customerDevicesRepo.list();
  const same = all.find(d => d.token === token);
  if (same) {
    if (same.customerId === customerId && same.bundleId === opts.bundleId && !!same.sandbox === !!opts.sandbox && (same.platform || 'ios') === platform) return same;
    return customerDevicesRepo.update(same.id, { customerId, platform, bundleId: opts.bundleId, sandbox: !!opts.sandbox });
  }
  return customerDevicesRepo.create({ customerId, token, platform, bundleId: opts.bundleId, sandbox: !!opts.sandbox });
}

export async function removeCustomerDevice(customerId: string, token: string): Promise<boolean> {
  const hit = (await customerDevicesRepo.list()).find(d => d.token === token && d.customerId === customerId);
  return hit ? customerDevicesRepo.delete(hit.id) : false;
}

// ── APNs ────────────────────────────────────────────────────────────────────

let cachedJwt: { key: string; token: string; at: number } | null = null;

/** Apple wants a fresh ES256 token at most once every 20 minutes and accepts one for an hour. */
function providerToken(s: ApnsSettings): string {
  const cacheKey = `${s.teamId}|${s.keyId}`;
  if (cachedJwt && cachedJwt.key === cacheKey && Date.now() - cachedJwt.at < 40 * 60_000) return cachedJwt.token;
  const token = jwt.sign({ iss: s.teamId, iat: Math.floor(Date.now() / 1000) }, s.key, { algorithm: 'ES256', header: { alg: 'ES256', kid: s.keyId } });
  cachedJwt = { key: cacheKey, token, at: Date.now() };
  return token;
}

/** APNS_HOST overrides Apple's host (tests point it at a local HTTP/2 receiver). */
const apnsHost = (sandbox: boolean) => process.env.APNS_HOST || (sandbox ? 'https://api.sandbox.push.apple.com' : 'https://api.push.apple.com');

interface ApnsResult { ok: boolean; status?: number; reason?: string }

function sendOne(s: ApnsSettings, device: CustomerDevice, payload: object): Promise<ApnsResult> {
  return new Promise(resolve => {
    let done = false;
    const finish = (r: ApnsResult) => { if (!done) { done = true; resolve(r); } };
    let client: http2.ClientHttp2Session;
    try {
      client = http2.connect(apnsHost(!!device.sandbox), process.env.APNS_HOST ? { rejectUnauthorized: false } : {});
    } catch (e: any) { return finish({ ok: false, reason: e?.message }); }
    client.on('error', (e: any) => { finish({ ok: false, reason: e?.message || 'connection failed' }); client.close(); });
    const timer = setTimeout(() => { finish({ ok: false, reason: 'Timed out' }); client.close(); }, 10_000);
    const body = JSON.stringify(payload);
    const req = client.request({
      ':method': 'POST',
      ':path': `/3/device/${device.token}`,
      authorization: `bearer ${providerToken(s)}`,
      'apns-topic': device.bundleId || s.bundleId,
      'apns-push-type': 'alert',
      'apns-priority': '10',
      'content-type': 'application/json',
    });
    let status = 0;
    let data = '';
    req.on('response', h => { status = Number(h[':status']) || 0; });
    req.on('data', chunk => { data += chunk; });
    req.on('end', () => {
      clearTimeout(timer);
      client.close();
      let reason: string | undefined;
      try { reason = data ? JSON.parse(data).reason : undefined; } catch { /* ignore */ }
      finish({ ok: status === 200, status, reason });
    });
    req.on('error', (e: any) => { clearTimeout(timer); client.close(); finish({ ok: false, reason: e?.message }); });
    req.end(body);
  });
}

async function recordResult(workspaceId: string, kind: 'apns' | 'fcm', error: string | null) {
  try {
    const repo = RepositoryFactory.getWorkspaceRepository();
    const ws = await repo.findById(workspaceId);
    const cur = ws?.mobilePush?.[kind];
    if (!ws || !cur) return;
    const next = { ...cur, ...(error ? { lastError: error.slice(0, 300) } : { lastError: null, lastSentAt: new Date().toISOString() }) };
    await repo.update(workspaceId, { mobilePush: { ...(ws.mobilePush || {}), [kind]: next } });
  } catch { /* best effort */ }
}

// ── FCM (Android) ───────────────────────────────────────────────────────────

export const fcmOf = (ws?: Workspace | null) => ws?.mobilePush?.fcm || null;
type FcmSettings = NonNullable<ReturnType<typeof fcmOf>>;

/** FCM_TOKEN_URL / FCM_HOST override Google's addresses (tests point them at a local receiver). */
const fcmTokenUrl = () => process.env.FCM_TOKEN_URL || 'https://oauth2.googleapis.com/token';
const fcmHost = () => process.env.FCM_HOST || 'https://fcm.googleapis.com';

let cachedAccess: { key: string; token: string; until: number } | null = null;

/** An OAuth access token for the service account (signed JWT exchanged at Google), cached ~50 minutes. */
async function fcmAccessToken(s: FcmSettings): Promise<string> {
  if (cachedAccess && cachedAccess.key === s.clientEmail && Date.now() < cachedAccess.until) return cachedAccess.token;
  const now = Math.floor(Date.now() / 1000);
  const assertion = jwt.sign(
    { iss: s.clientEmail, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: fcmTokenUrl(), iat: now, exp: now + 3600 },
    s.privateKey, { algorithm: 'RS256' });
  const res = await fetch(fcmTokenUrl(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
    signal: AbortSignal.timeout(10_000),
  });
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) throw new Error(`Google sign-in failed: ${body.error_description || body.error || res.status}`);
  cachedAccess = { key: s.clientEmail, token: body.access_token, until: Date.now() + 50 * 60_000 };
  return body.access_token;
}

async function sendFcm(s: FcmSettings, device: CustomerDevice, alert: { title: string; body: string }, data: Record<string, string>): Promise<{ ok: boolean; status?: number; reason?: string }> {
  try {
    const access = await fcmAccessToken(s);
    const res = await fetch(`${fcmHost()}/v1/projects/${encodeURIComponent(s.projectId)}/messages:send`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: {
        token: device.token,
        notification: alert,
        data: { helpdesk: '1', ...data },
        android: { priority: 'high', notification: { tag: data.conversationId || data.outboundId || 'helpdesk' } },
      } }),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) return { ok: true, status: res.status };
    const body: any = await res.json().catch(() => ({}));
    const code = body?.error?.details?.find((d: any) => d?.errorCode)?.errorCode || body?.error?.status;
    return { ok: false, status: res.status, reason: code || body?.error?.message };
  } catch (e: any) {
    return { ok: false, reason: e?.message || 'Request failed' };
  }
}

/** Send a notification to every device of this person (iPhones through APNs, Android through FCM). Returns how many were delivered. */
export async function pushToCustomer(ws: Workspace, customerId: string, alert: { title: string; body: string }, data: Record<string, string>, platforms?: ('ios' | 'android')[]): Promise<number> {
  const devices = (await customerDevicesRepo.list()).filter(d => d.customerId === customerId && (!platforms || platforms.includes(d.platform || 'ios')));
  let delivered = 0;
  const apns = apnsOf(ws);
  const iphones = devices.filter(d => (d.platform || 'ios') === 'ios');
  if (iphones.length && apns?.enabled && apns.key && apns.keyId && apns.teamId) {
    let lastError: string | null = null; let ok = 0;
    for (const d of iphones) {
      const r = await sendOne(apns, d, { aps: { alert, sound: 'default', 'thread-id': data.conversationId || data.outboundId || 'helpdesk' }, helpdesk: data });
      if (r.ok) ok++;
      else {
        lastError = `APNs ${r.status || ''} ${r.reason || ''}`.trim();
        if (r.status === 410 || ['BadDeviceToken', 'Unregistered', 'DeviceTokenNotForTopic'].includes(r.reason || '')) await customerDevicesRepo.delete(d.id).catch(() => {});
      }
    }
    delivered += ok;
    await recordResult(ws.id, 'apns', ok ? null : lastError);
  }
  const fcm = fcmOf(ws);
  const androids = devices.filter(d => d.platform === 'android');
  if (androids.length && fcm?.enabled && fcm.privateKey && fcm.clientEmail && fcm.projectId) {
    let lastError: string | null = null; let ok = 0;
    for (const d of androids) {
      const r = await sendFcm(fcm, d, alert, data);
      if (r.ok) ok++;
      else {
        lastError = `FCM ${r.status || ''} ${r.reason || ''}`.trim();
        // The app was uninstalled or the token is no longer valid: forget it
        if (r.reason === 'UNREGISTERED' || (r.status === 400 && r.reason === 'INVALID_ARGUMENT') || r.status === 404) await customerDevicesRepo.delete(d.id).catch(() => {});
      }
    }
    delivered += ok;
    await recordResult(ws.id, 'fcm', ok ? null : lastError);
  }
  return delivered;
}

/** A teammate replied: tell the customer's phones. Fire-and-forget. */
export function pushReplyToCustomer(conv: Conversation, msg: Message): void {
  setImmediate(async () => {
    try {
      if (msg.isInternalNote || msg.sender?.type !== 'agent') return;
      const ws = await RepositoryFactory.getWorkspaceRepository().findById(conv.workspaceId || 'default_workspace');
      if (!ws) return;
      const text = plainText(msg.content || '').trim() || (msg.attachments?.length ? 'Sent an attachment' : '');
      if (!text) return;
      const { brandedWorkspace } = await import('./brands');
      const team = brandedWorkspace(ws, conv)?.customerFacingName?.trim() || ws.name;
      await pushToCustomer(ws, conv.customer.id,
        { title: `${msg.sender.name || team}`, body: text.length > 180 ? `${text.slice(0, 179)}…` : text },
        { conversationId: conv.id });
    } catch (err: any) {
      console.error('[customer push] failed:', err?.message || err);
    }
  });
}
