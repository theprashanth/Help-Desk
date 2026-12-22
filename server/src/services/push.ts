import { RecordRepository } from '../repositories/records';
import { RepositoryFactory } from '../repositories/factory';
import { teamsRepo } from './teams';
import { plainText } from './conversationView';
import { sendWebPush } from './webPush';
import { Agent, Conversation, Message } from '../../../shared/src/types';

/**
 * Push notifications to the teammate mobile app (Expo push service).
 *  - The app registers its Expo push token after sign-in (POST /api/auth/push-token) and removes it on sign-out.
 *  - When a customer writes, the conversation's assignee gets a push; unassigned conversations go to the
 *    team inbox's members, or to everyone when there's no team. Teammates in Away mode get none.
 *  - Best-effort: never throws, never blocks a request. Tokens Expo reports as gone are removed.
 * Tokens are kept in their own collection, not on the teammate record (which other teammates can read).
 */
export interface PushDevice {
  id: string;
  workspaceId?: string;
  agentId: string;
  token: string;
  platform?: 'ios' | 'android';
  createdAt?: string;
  updatedAt?: string;
}

export const pushDevicesRepo = new RecordRepository<PushDevice>('push_devices', 'push');

const TOKEN_RE = /^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_\-]{10,200}\]$/;
export const isExpoPushToken = (t: unknown): t is string => typeof t === 'string' && TOKEN_RE.test(t);

/** Expo's push endpoint; EXPO_PUSH_URL overrides it (tests point it at a local receiver). */
const pushUrl = () => process.env.EXPO_PUSH_URL || 'https://exp.host/--/api/v2/push/send';
const TIMEOUT_MS = 8000;

/** Save a device for this teammate. A token moves to whoever signed in on that phone last. */
export async function registerDevice(agentId: string, token: string, platform?: string): Promise<PushDevice> {
  const all = await pushDevicesRepo.list();
  const plat = platform === 'ios' || platform === 'android' ? platform : undefined;
  const same = all.find(d => d.token === token);
  if (same) {
    if (same.agentId === agentId && same.platform === plat) return same;
    return (await pushDevicesRepo.update(same.id, { agentId, platform: plat })) || same;
  }
  // Keep the list small: at most 10 devices per teammate (oldest go first)
  const mine = all.filter(d => d.agentId === agentId);
  for (const old of mine.slice(0, Math.max(0, mine.length - 9))) await pushDevicesRepo.delete(old.id);
  return pushDevicesRepo.create({ agentId, token, platform: plat });
}

/** Remove a device (sign-out). Only the teammate's own devices. */
export async function unregisterDevice(agentId: string, token: string): Promise<boolean> {
  const d = (await pushDevicesRepo.list()).find(x => x.token === token && x.agentId === agentId);
  return d ? pushDevicesRepo.delete(d.id) : false;
}

/** Teammates who should hear about a new customer message in this conversation. */
export async function recipients(conv: Conversation): Promise<string[]> {
  const agents = await RepositoryFactory.getUserRepository().findAll();
  const active = (a: Agent | undefined): a is Agent => !!a && !a.away;
  const byId = new Map(agents.map(a => [a.id, a]));
  if (conv.assignedAgentId) {
    const a = byId.get(conv.assignedAgentId);
    return active(a) ? [a.id] : [];
  }
  if (conv.teamId) {
    const team = await teamsRepo.get(conv.teamId);
    if (team) return team.memberIds.map(id => byId.get(id)).filter(active).map(a => a.id);
  }
  return agents.filter(active).map(a => a.id);
}

const truncate = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

function bodyFor(msg: Message): string {
  const text = plainText(msg.content || '').trim();
  if (text) return truncate(text, 180);
  const n = msg.attachments?.length || 0;
  return n ? (n === 1 ? 'Sent an attachment' : `Sent ${n} attachments`) : 'New message';
}

/** A customer wrote (new conversation or a reply): push to the right teammates' phones. */
export async function pushCustomerMessage(conv: Conversation, msg: Message): Promise<void> {
  try {
    if (msg.sender?.type !== 'customer' || msg.isInternalNote) return;
    if (msg.metadata?.type === 'bot_choice' && !msg.metadata?.handoff) return; // taps inside the chat-flow bot
    if (conv.aiAgent?.state === 'active') return; // the AI Agent is answering; not the team's yet
    const ids = new Set(await recipients(conv));
    if (!ids.size) return;
    const title = conv.customer?.name?.trim() || 'New message';
    // The same teammates' browsers (Settings › Notifications › Notify me on this device)
    sendWebPush(ids, { title, body: bodyFor(msg), url: `/agent/inbox?c=${encodeURIComponent(conv.id)}`, tag: `conv-${conv.id}` });
    const devices = (await pushDevicesRepo.list()).filter(d => ids.has(d.agentId));
    if (!devices.length) return;

    const messages = devices.map(d => ({
      to: d.token,
      title,
      body: bodyFor(msg),
      sound: 'default',
      channelId: 'messages',
      priority: 'high',
      data: { conversationId: conv.id, messageId: msg.id },
    }));
    for (let i = 0; i < messages.length; i += 100) {
      const batch = messages.slice(i, i + 100);
      const tickets = await send(batch);
      // Expo says the app was uninstalled / the token is no longer valid: forget it
      for (let j = 0; j < tickets.length; j++) {
        if (tickets[j]?.details?.error === 'DeviceNotRegistered') {
          const dev = devices.find(d => d.token === batch[j].to);
          if (dev) await pushDevicesRepo.delete(dev.id);
        }
      }
    }
  } catch (err: any) {
    console.warn('[push] could not send:', err?.message || err);
  }
}

async function send(messages: object[]): Promise<any[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' };
    if (process.env.EXPO_ACCESS_TOKEN) headers.Authorization = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`;
    const res = await fetch(pushUrl(), { method: 'POST', headers, body: JSON.stringify(messages), signal: controller.signal });
    const json: any = await res.json().catch(() => null);
    if (!res.ok) console.warn(`[push] Expo answered ${res.status}`);
    return Array.isArray(json?.data) ? json.data : [];
  } finally {
    clearTimeout(timer);
  }
}
