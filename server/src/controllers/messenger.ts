import { applyLook } from '../services/messengerLook';
import { identityKeysOf } from '../services/securityPolicies';
import { appIdOf } from '../services/appId';
import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../middleware/auth';
import { RepositoryFactory } from '../repositories/factory';
import { MessengerAppearance, Workspace } from '../../../shared/src/types';
import { identityRequired } from '../services/customerIdentity';
import { directoryStatus } from '../services/userDirectory';
import {
  appearanceOf, ensureIdentitySecret, newIdentitySecret, verifyUserHash, normaliseDomain, hostAllowed, recordInstallation, dashboardHost,
} from '../services/messenger';
import { logAudit } from '../services/audit';

const wsIdOf = (req: AuthenticatedRequest) => req.workspaceId || req.user?.workspaceId || 'default_workspace';
const requireAdmin = (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) { res.status(401).json({ error: 'Unauthenticated' }); return false; }
  if (req.user.role !== 'admin') { res.status(403).json({ error: 'Only admins can change Messenger settings' }); return false; }
  return true;
};

function settingsResponse(ws: Workspace) {
  return {
    appId: appIdOf(ws),
    appearance: appearanceOf(ws),
    identityVerification: { enforced: identityRequired(ws), secretConfigured: identityKeysOf(ws).length > 0, keys: identityKeysOf(ws).length },
    userDirectory: directoryStatus(appIdOf(ws)),
    allowedDomains: ws.allowedDomains || [],
    installations: ws.installations || [],
  };
}

/** Public Messenger routes: the app id (X-Workspace-Id) must belong to a real workspace. */
export async function requireKnownWorkspace(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  if (!req.headers['x-workspace-id']) return next(); // dashboard / legacy default workspace
  const ws = await RepositoryFactory.getWorkspaceRepository().findById(wsIdOf(req));
  if (!ws) return res.status(404).json({ error: 'Unknown app id' });
  next();
}

/** GET /api/messenger/settings — any teammate (the secret itself is never included). */
export async function getMessengerSettings(req: AuthenticatedRequest, res: Response) {
  const ws = await RepositoryFactory.getWorkspaceRepository().findById(wsIdOf(req));
  if (!ws) return res.status(404).json({ error: 'Workspace not found' });
  return res.json(settingsResponse(ws));
}

/** PUT /api/messenger/settings — admins: { appearance?, enforced?, allowedDomains? } */
export async function updateMessengerSettings(req: AuthenticatedRequest, res: Response) {
  if (!requireAdmin(req, res)) return;
  const repo = RepositoryFactory.getWorkspaceRepository();
  const ws = await repo.findById(wsIdOf(req));
  if (!ws) return res.status(404).json({ error: 'Workspace not found' });
  const { appearance, enforced, allowedDomains } = req.body || {};
  const updates: Partial<Workspace> = {};

  if (appearance !== undefined) {
    if (typeof appearance !== 'object' || appearance === null) return res.status(400).json({ error: 'appearance must be an object' });
    const next: Partial<MessengerAppearance> = { ...(ws.messenger || {}) };
    const text = (k: 'brandName' | 'greeting' | 'welcome', max: number) => {
      if (appearance[k] === undefined) return null;
      if (typeof appearance[k] !== 'string' || appearance[k].length > max) return `${k} must be text of at most ${max} characters`;
      next[k] = appearance[k].trim();
      return null;
    };
    const err = text('brandName', 60) || text('greeting', 80) || text('welcome', 200);
    if (err) return res.status(400).json({ error: err });
    if (appearance.themeColor !== undefined) {
      if (typeof appearance.themeColor !== 'string' || !/^#[0-9a-f]{6}$/i.test(appearance.themeColor)) return res.status(400).json({ error: 'themeColor must be a hex color like #8B5CF6' });
      next.themeColor = appearance.themeColor;
    }
    if (appearance.launcherPosition !== undefined) {
      if (!['left', 'right'].includes(appearance.launcherPosition)) return res.status(400).json({ error: 'launcherPosition must be left or right' });
      next.launcherPosition = appearance.launcherPosition;
    }
    if (appearance.autoLanguage !== undefined) {
      if (typeof appearance.autoLanguage !== 'boolean') return res.status(400).json({ error: 'autoLanguage must be true or false' });
      next.autoLanguage = appearance.autoLanguage;
    }
    if (appearance.showLauncher !== undefined) {
      if (typeof appearance.showLauncher !== 'boolean') return res.status(400).json({ error: 'showLauncher must be true or false' });
      next.showLauncher = appearance.showLauncher;
    }
    // Appearance: colour scheme, logos, fonts, launcher, header, teammate avatars
    const lookError = applyLook(appearance, next);
    if (lookError) return res.status(400).json({ error: lookError });
    updates.messenger = next;
  }
  if (enforced !== undefined) {
    if (typeof enforced !== 'boolean') return res.status(400).json({ error: 'enforced must be true or false' });
    if (enforced) await ensureIdentitySecret(ws.id);
    updates.identityEnforced = enforced;
  }
  if (allowedDomains !== undefined) {
    if (!Array.isArray(allowedDomains) || allowedDomains.length > 50) return res.status(400).json({ error: 'allowedDomains must be a list of at most 50 domains' });
    const cleaned: string[] = [];
    for (const d of allowedDomains) {
      const n = typeof d === 'string' ? normaliseDomain(d) : null;
      if (!n) return res.status(400).json({ error: `Not a valid domain: ${String(d)}` });
      if (!cleaned.includes(n)) cleaned.push(n);
    }
    updates.allowedDomains = cleaned;
  }
  const updated = await repo.update(ws.id, updates);
  const what = [updates.messenger ? 'appearance' : '', updates.identityEnforced !== undefined ? 'identity verification' : '', updates.allowedDomains ? 'allowed domains' : ''].filter(Boolean);
  if (what.length) await logAudit(req, 'settings.messenger', `Changed Messenger ${what.join(', ')}`);
  // Open Messengers (website and apps) reload their look and home screen now, not on their next open
  if (updates.messenger) {
    try {
      const { SocketService, messengerRoom } = await import('../services/socket');
      SocketService.getIO().to(messengerRoom(ws.id)).emit('messenger:updated');
    } catch { /* sockets not ready */ }
  }
  return res.json(settingsResponse(updated || ws));
}

/** GET /api/messenger/identity-secret — admins: reveal (created on first use). */
export async function getIdentitySecret(req: AuthenticatedRequest, res: Response) {
  if (!requireAdmin(req, res)) return;
  await logAudit(req, 'security.secret_viewed', 'Viewed the identity verification secret');
  return res.json({ secret: await ensureIdentitySecret(wsIdOf(req)) });
}

/** POST /api/messenger/identity-secret/rotate — admins: replace it (old user_hash values stop working). */
export async function rotateIdentitySecret(req: AuthenticatedRequest, res: Response) {
  if (!requireAdmin(req, res)) return;
  const secret = newIdentitySecret();
  // Rotate = one new key replaces all the others (Settings › Security › Messenger manages several)
  await RepositoryFactory.getWorkspaceRepository().update(wsIdOf(req), { identitySecret: secret, identitySecrets: [{ id: `key_${Date.now().toString(36)}`, name: 'Default key', secret, createdAt: new Date().toISOString() }] });
  await logAudit(req, 'security.secret_rotated', 'Rotated the identity verification secret');
  return res.json({ secret });
}

/** DELETE /api/messenger/installations/:id — admins: forget a location (it reappears if the Messenger loads there again). */
export async function removeInstallation(req: AuthenticatedRequest, res: Response) {
  if (!requireAdmin(req, res)) return;
  const repo = RepositoryFactory.getWorkspaceRepository();
  const ws = await repo.findById(wsIdOf(req));
  if (!ws) return res.status(404).json({ error: 'Workspace not found' });
  const list = (ws.installations || []).filter(i => i.id !== req.params.id);
  const updated = await repo.update(ws.id, { installations: list });
  return res.json(settingsResponse(updated || ws));
}

/**
 * POST /api/messenger/ping — public, sent by the Messenger when it boots on a site or app.
 * Body: { host, url?, kind: 'website'|'mobile', platform?, userId?, userHash? }
 * Returns whether it may run there and how the identity checked out.
 */
export async function messengerPing(req: AuthenticatedRequest, res: Response) {
  const ws = await RepositoryFactory.getWorkspaceRepository().findById(wsIdOf(req));
  if (!ws) return res.status(404).json({ error: 'Unknown app id' });
  const { host, url, kind, platform, userId, userHash, customerId, name, email, phone, attributes } = req.body || {};
  // Mobile SDKs report the device: { os: "iOS 18.1", model: "iPhone 16 Pro", appVersion: "2.4.1 (118)", sdkVersion: "ios 0.1.0" }
  const rawDevice = req.body?.device && typeof req.body.device === 'object' ? req.body.device : {};
  const devStr = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
  const device = { os: devStr(rawDevice.os, 60), device: devStr(rawDevice.model, 80), appVersion: devStr(rawDevice.appVersion, 40), sdkVersion: devStr(rawDevice.sdkVersion, 40) };
  for (const k of Object.keys(device) as (keyof typeof device)[]) if (!device[k]) delete device[k];
  const h = typeof host === 'string' ? host.trim().toLowerCase().slice(0, 253) : '';
  if (!h) return res.status(400).json({ error: 'host is required' });
  if (!hostAllowed(ws, h)) return res.json({ allowed: false });

  const ident = await import('../services/customerIdentity');
  const identity = ident.checkIdentity(ws, userId, userHash);
  // A signed-in user: find their contact, bring their details up to date, and move this browser's guest
  // chats onto it. The Messenger then uses that contact's id (same history on every device).
  let canonicalId: string | undefined;
  let known: string[] | undefined;
  if (identity === 'verified' || identity === 'unverified') {
    const custRepo = RepositoryFactory.getCustomerRepository();
    const external = String(userId).trim().slice(0, 200);
    // Analytics › Users: this signed-in person was active today (counted, not stored per person)
    void import('../services/activeUsers').then(a => a.markActive(ws.id, workspaceZone(ws), external));
    let linked = await custRepo.findByExternalId(external);
    if (!linked && typeof customerId === 'string' && customerId) {
      // This browser's guest becomes the signed-in person (no other contact has their id yet)
      const guest = await custRepo.findById(customerId);
      if (guest && !guest.externalId) linked = await custRepo.update(guest.id, { externalId: external });
    }
    const profile = await ident.trustedProfile(ws, userId, identity, { name, email, phone });
    if (linked) {
      linked = await ident.syncProfile(linked, profile);
      await ident.adoptGuest(customerId, linked);
      canonicalId = linked.id;
    }
    // Verified users whose details came from your database: the Messenger doesn't ask for them again
    if (profile.fromDirectory) known = (['name', 'email', 'phone'] as const).filter(k => !!profile[k]);
  }
  // Contacts: when this person was last around, and how many separate visits (30+ minutes apart)
  const visitorId = canonicalId || (typeof customerId === 'string' && customerId ? customerId : undefined);
  if (visitorId) {
    try {
      const custRepo = RepositoryFactory.getCustomerRepository();
      const c = await custRepo.findById(visitorId);
      if (c) {
        const now = new Date();
        const last = c.session?.lastSeen ? Date.parse(c.session.lastSeen) : 0;
        const newVisit = !last || now.getTime() - last > 30 * 60_000;
        // Custom attributes your app sent (mobile SDKs: updateUser(attributes:)); only ones set up in Settings › People data
        if (attributes && typeof attributes === 'object' && !Array.isArray(attributes)) {
          const next = await appAttributes(ws, attributes, c.attributes || {});
          if (JSON.stringify(next) !== JSON.stringify(c.attributes || {})) await custRepo.update(c.id, { attributes: next });
        }
        const deviceChanged = (Object.keys(device) as (keyof typeof device)[]).some(k => (c.session as any)?.[k] !== device[k]);
        if (newVisit || now.getTime() - last > 60_000 || deviceChanged) {
          await custRepo.update(c.id, { session: {
            ...c.session,
            lastSeen: now.toISOString(),
            sessions: (c.session?.sessions || 0) + (newVisit ? 1 : 0),
            ...(typeof platform === 'string' && platform ? { platform: platform.slice(0, 30) } : {}),
            ...device,
          } });
        }
      }
    } catch { /* not worth failing the Messenger over */ }
  }
  // The dashboard's own preview/demo isn't a customer installation
  if (h !== dashboardHost()) await recordInstallation(ws.id, {
    kind: kind === 'mobile' ? 'mobile' : 'website',
    host: h,
    platform: typeof platform === 'string' ? platform.slice(0, 30) : undefined,
    url: typeof url === 'string' ? url : undefined,
    identified: identity === 'verified' || identity === 'unverified',
    verified: identity === 'verified',
  });
  return res.json({ allowed: true, identity, enforced: ident.identityRequired(ws), ...(canonicalId ? { customerId: canonicalId } : {}), ...(known ? { known } : {}) });
}

/** The workspace's time zone (Settings › General, else office hours), for "today" in Analytics. */
export const workspaceZone = (ws: Workspace) => ws.timezone || ws.officeHours?.timezone || 'Asia/Kolkata';

/**
 * Custom attributes from your app: keys that aren't set up in Settings › People data (or are archived), and
 * values of the wrong type, are skipped rather than failing the whole update.
 */
async function appAttributes(ws: Workspace, input: Record<string, unknown>, current: Record<string, any>) {
  const { cleanAttributeValues } = await import('./org');
  const defs = ws.customerAttributes || [];
  let out = { ...current };
  for (const [key, value] of Object.entries(input).slice(0, 50)) {
    if (!defs.some(d => d.key === key && !d.archived)) continue;
    const r = await cleanAttributeValues({ [key]: value }, out);
    if (r.value) out = r.value;
  }
  return out;
}

const MAX_EVENT_KINDS = 100;
/**
 * POST /messenger/events  (public, mobile SDKs: logEvent) — { customerId, name }. Keeps, per contact and event
 * name, how many times it happened and when first and last, e.g. "checkout_failed".
 */
export async function logCustomerEvent(req: AuthenticatedRequest, res: Response) {
  const { customerId, name } = req.body || {};
  const event = typeof name === 'string' ? name.trim().slice(0, 60) : '';
  if (!event || !/^[\w .:/-]+$/.test(event)) return res.status(400).json({ error: 'Event names use letters, numbers, spaces and _ . : / -' });
  if (typeof customerId !== 'string' || !customerId) return res.status(400).json({ error: 'customerId is required' });
  const repo = RepositoryFactory.getCustomerRepository();
  const c = await repo.findById(customerId);
  // A checklist task done by this event (website visitors may not be contacts yet)
  await (await import('./outbound')).checklistsOnEvent(customerId, event).catch(() => {});
  if (!c) return res.status(404).json({ error: 'Unknown customer' });
  const events = { ...(c.events || {}) };
  const now = new Date().toISOString();
  const prev = events[event];
  if (!prev && Object.keys(events).length >= MAX_EVENT_KINDS) return res.json({ ok: false, reason: 'too many event names' });
  events[event] = { count: (prev?.count || 0) + 1, first: prev?.first || now, last: now };
  await repo.update(c.id, { events });
  res.json({ ok: true });
}

// ── Messenger (public): this visitor's conversations, known issues, translated text ──

/** GET /api/messenger/conversations — every conversation and ticket of the visitor named by X-Customer-Id. */
export async function myConversations(req: AuthenticatedRequest, res: Response) {
  const customerId = req.headers['x-customer-id'];
  if (typeof customerId !== 'string' || !customerId) return res.json([]);
  try {
    const { isCustomerVisible, toCustomerView, isUntouchedFlow } = await import('../services/conversationView');
    const list = (await RepositoryFactory.getConversationRepository().query({ customerId, notMerged: true }, { sort: 'updated' }))
      .filter(c => isCustomerVisible(c) && c.status !== 'archived' && !isUntouchedFlow(c))
      .slice(0, 100)
      .map(toCustomerView);
    // Whether a teammate has answered (the app's "Recent message" shows the latest such chat, even when closed)
    const all = await RepositoryFactory.getMessageRepository().findByConversationIds(list.map(c => c.id));
    const out = list.map(c => {
      const ms = all.filter(m => m.conversationId === c.id);
      const teammateReplied = ms.some((m: any) => m.sender?.type === 'agent' && !m.isInternalNote && m.sender.id !== 'bot' && m.sender.id !== 'ai-agent'
        && !['bot', 'auto_reply', 'bot_choice'].includes(m.metadata?.type));
      return { ...c, teammateReplied };
    });
    return res.json(out);
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
}

/** GET /api/messenger/known-issues — public notices of open tracker issues ("We're aware of…"). */
export async function knownIssues(_req: AuthenticatedRequest, res: Response) {
  try {
    const list = (await RepositoryFactory.getConversationRepository().query({ kind: ['issue'], rawStatus: ['open', 'waiting'], notMerged: true }, { sort: 'updated' }))
      .filter(c => c.publicNotice?.trim())
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, 3)
      .map(c => ({ id: c.id, notice: c.publicNotice!.trim(), updatedAt: c.updatedAt }));
    return res.json(list);
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
}

/** GET /api/messenger/i18n?lang=hi — the Messenger's text in that language (null: show English). */
export async function messengerI18n(req: AuthenticatedRequest, res: Response) {
  const { normaliseLang, messengerStringsFor } = await import('../services/messengerI18n');
  const lang = normaliseLang(req.query.lang);
  if (!lang) return res.json({ lang: 'en', strings: null });
  try {
    return res.json({ lang, strings: await messengerStringsFor(lang) });
  } catch (err: any) {
    console.warn(`[i18n] ${lang}: ${err.message}`);
    return res.json({ lang, strings: null }); // English rather than a broken Messenger
  }
}
