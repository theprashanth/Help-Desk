/**
 * Web notifications on this browser (Settings › Notifications › Notify me on this device).
 * The background script (public/sw.js) shows them while the dashboard is closed; the server sends them
 * to the same teammates as the phone app (services/webPush.ts). On iPhone they need the dashboard added
 * to the Home Screen first (Safari › Share › Add to Home Screen).
 */
import { API_URL } from './config';
import { useStore } from '../store/useStore';

export type WebPushState =
  | 'unsupported'   // this browser can't (or iPhone Safari outside the Home Screen app)
  | 'needs-install' // iPhone/iPad: add to the Home Screen first
  | 'not-configured'// the server has no VAPID keys
  | 'blocked'       // the person blocked notifications for this site
  | 'off' | 'on';

const LS_KEY = 'webpush_on';
const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as any).standalone === true;
export const webPushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

/** True when this browser gets web notifications: the dashboard then skips its own pop-ups (no doubles). */
export const webPushOnHere = () => { try { return localStorage.getItem(LS_KEY) === '1'; } catch { return false; } };

async function call(method: string, path: string, body?: unknown) {
  const token = useStore.getState().token;
  const r = await fetch(`${API_URL}/api/auth/web-push${path}`, {
    method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(json?.error || `Request failed (${r.status})`);
  return json;
}

async function registration(): Promise<ServiceWorkerRegistration> {
  return (await navigator.serviceWorker.getRegistration('/agent/')) || navigator.serviceWorker.register('/sw.js', { scope: '/agent/' });
}

function keyBytes(base64: string): Uint8Array {
  const pad = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}

export async function webPushState(): Promise<{ state: WebPushState; publicKey?: string }> {
  if (!webPushSupported()) return { state: isIOS() && !standalone() ? 'needs-install' : 'unsupported' };
  const reg = await navigator.serviceWorker.getRegistration('/agent/');
  const sub = await reg?.pushManager.getSubscription();
  const { publicKey, enabled } = await call('GET', sub ? `?endpoint=${encodeURIComponent(sub.endpoint)}` : '');
  if (!publicKey) return { state: 'not-configured' };
  if (Notification.permission === 'denied') return { state: 'blocked', publicKey };
  const on = !!sub && enabled;
  try { localStorage.setItem(LS_KEY, on ? '1' : '0'); } catch { /* private mode */ }
  return { state: on ? 'on' : 'off', publicKey };
}

/** Ask permission (must follow a click), subscribe and tell the server. */
export async function turnOnWebPush(publicKey: string): Promise<void> {
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error(perm === 'denied' ? 'Notifications are blocked for this site in your browser settings.' : 'Notifications were not allowed.');
  const reg = await registration();
  await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  // Subscribed with an old server key: start again
  const current = sub?.options?.applicationServerKey;
  if (sub && current && btoa(String.fromCharCode(...new Uint8Array(current))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') !== publicKey) {
    await sub.unsubscribe(); sub = null;
  }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) as BufferSource });
  await call('POST', '', { subscription: sub.toJSON() });
  try { localStorage.setItem(LS_KEY, '1'); } catch { /* private mode */ }
}

export async function turnOffWebPush(): Promise<void> {
  try { localStorage.setItem(LS_KEY, '0'); } catch { /* private mode */ }
  const reg = await navigator.serviceWorker?.getRegistration('/agent/');
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  await call('DELETE', '', { endpoint: sub.endpoint }).catch(() => {});
  await sub.unsubscribe().catch(() => {});
}

export const sendTestWebPush = () => call('POST', '/test') as Promise<{ sent: number }>;

/** Sign-out: stop notifications for this browser (the next person to sign in turns it on for themselves). */
export const webPushSignOut = () => (webPushOnHere() ? turnOffWebPush().catch(() => {}) : Promise.resolve());

export const iosNeedsInstall = () => isIOS() && !standalone();
