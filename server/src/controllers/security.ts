import { giphyKeyOf } from '../services/giphy';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import QRCode from 'qrcode';
import { Request, Response } from 'express';
import { AuthenticatedRequest } from '../middleware/auth';
import { RepositoryFactory } from '../repositories/factory';
import { tenantStorage } from '../context/tenant.context';
import { Agent, AttachmentPolicy, IdentitySecretKey, Workspace, WorkspaceSecurity } from '../../../shared/src/types';
import { logAudit } from '../services/audit';
import {
  securityOf, forgetWorkspaceCache, parseRange, ipAllowed, requestIp, normaliseIp, checkTeammate, workspaceForChecks,
  signAgentToken, signTwoFactorTicket, readTwoFactorTicket, base32Encode, encrypt, newBackupCodes, matchTotp,
  twoFactorRepo, twoFactorOf, verifySecondFactor, securityAlert,
} from '../services/security';
import { identityKeysOf, attachmentPolicyOf, FORBIDDEN_UPLOAD_EXTENSIONS, STANDARD_UPLOAD_EXTENSIONS } from '../services/securityPolicies';

const wsIdOf = (req: AuthenticatedRequest) => req.workspaceId || req.user?.workspaceId || 'default_workspace';
const admin = (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) { res.status(401).json({ error: 'Unauthenticated' }); return false; }
  if (req.user.role !== 'admin') { res.status(403).json({ error: 'Only admins can change security settings', code: 'admin_only' }); return false; }
  return true;
};
const loadWs = async (req: AuthenticatedRequest) => RepositoryFactory.getWorkspaceRepository().findById(wsIdOf(req));
const saveWs = async (id: string, patch: Partial<Workspace>) => {
  const updated = await RepositoryFactory.getWorkspaceRepository().update(id, patch);
  forgetWorkspaceCache(id);
  return updated;
};
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// ── Sign-in: the second step, methods, Google ───────────────────────────────

/** After the password (or Google) step: IP allowlist, then either a session or the 2FA step. */
async function finishSignIn(req: Request, res: Response, agent: Agent) {
  const wsId = agent.workspaceId || 'default_workspace';
  const ws = await workspaceForChecks(wsId);
  const blocked = checkTeammate(ws, null, Math.floor(Date.now() / 1000), requestIp(req));
  if (blocked) return res.status(blocked.status).json({ error: blocked.error, code: blocked.code });
  if (agent.twoFactorEnabled) return res.json({ twoFactorRequired: true, ticket: signTwoFactorTicket(agent) });
  return res.json({ agent, token: signAgentToken(agent), twoFactorSetupRequired: securityOf(ws).require2fa || undefined });
}
export { finishSignIn };

/** POST /api/auth/login/2fa { ticket, code } — a 6-digit code or a backup code. */
export async function loginSecondFactor(req: Request, res: Response) {
  const t = readTwoFactorTicket(req.body?.ticket);
  if (!t) return res.status(401).json({ error: 'That sign-in took too long. Please start again.', code: 'ticket_expired' });
  return tenantStorage.run(t.workspaceId, async () => {
    const agent = await RepositoryFactory.getUserRepository().findById(t.id);
    const rec = agent ? await twoFactorOf(agent.id) : null;
    if (!agent || !rec || rec.pending) return res.status(401).json({ error: 'Please start again.', code: 'ticket_expired' });
    const how = await verifySecondFactor(rec, String(req.body?.code || ''));
    if (!how) return res.status(401).json({ error: 'That code isn’t right. Check your authenticator app and try again.' });
    const ws = await workspaceForChecks(t.workspaceId);
    const blocked = checkTeammate(ws, null, Math.floor(Date.now() / 1000), requestIp(req));
    if (blocked) return res.status(blocked.status).json({ error: blocked.error, code: blocked.code });
    if (how === 'backup') {
      const left = (await twoFactorOf(agent.id))?.backupCodes.length ?? 0;
      await logAudit({ user: { id: agent.id, email: agent.email, role: agent.role, workspaceId: t.workspaceId } } as any, 'security.2fa_backup_used', `Signed in with a backup code (${left} left)`);
    }
    return res.json({ agent, token: signAgentToken(agent), usedBackupCode: how === 'backup' || undefined });
  });
}

/** GET /api/auth/methods — what the sign-in page offers (public). */
export function authMethods(_req: Request, res: Response) {
  const clientId = (process.env.GOOGLE_CLIENT_ID || '').trim();
  return res.json({ password: true, google: clientId ? { clientId } : null });
}

// Google's public keys for its sign-in tokens, cached
let googleKeys: { at: number; keys: any[] } | null = null;
async function googleKey(kid: string): Promise<crypto.KeyObject | null> {
  if (!googleKeys || Date.now() - googleKeys.at > 3_600_000 || !googleKeys.keys.some(k => k.kid === kid)) {
    const r = await fetch('https://www.googleapis.com/oauth2/v3/certs', { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error('Couldn’t reach Google');
    googleKeys = { at: Date.now(), keys: ((await r.json()) as any).keys || [] };
  }
  const jwk = googleKeys.keys.find(k => k.kid === kid);
  return jwk ? crypto.createPublicKey({ key: jwk, format: 'jwk' }) : null;
}

/** Verify a "Sign in with Google" credential; returns the verified email and Google Workspace domain. */
export async function verifyGoogleCredential(credential: string, clientId: string, keyFor = googleKey): Promise<{ email: string; domain: string } | null> {
  const decoded = jwt.decode(credential, { complete: true }) as any;
  if (!decoded?.header?.kid) return null;
  const key = await keyFor(decoded.header.kid);
  if (!key) return null;
  const p = jwt.verify(credential, key, { algorithms: ['RS256'], audience: clientId, issuer: ['accounts.google.com', 'https://accounts.google.com'] }) as any;
  if (!p?.email || p.email_verified !== true && p.email_verified !== 'true') return null;
  const email = String(p.email).toLowerCase();
  return { email, domain: String(p.hd || email.split('@')[1] || '').toLowerCase() };
}

/** POST /api/auth/google { credential } — teammates invited with that email, in workspaces that allow it. */
export async function googleSignIn(req: Request, res: Response) {
  const clientId = (process.env.GOOGLE_CLIENT_ID || '').trim();
  if (!clientId) return res.status(404).json({ error: 'Google sign-in isn’t set up on this server.' });
  let who: { email: string; domain: string } | null = null;
  try { who = await verifyGoogleCredential(String(req.body?.credential || ''), clientId); } catch { who = null; }
  if (!who) return res.status(401).json({ error: 'Google couldn’t confirm your account. Please try again.' });
  // Find the teammate with this email (sign-in looks across workspaces, like email and password)
  for (const ws of await RepositoryFactory.getWorkspaceRepository().findAll()) {
    const agent = await tenantStorage.run(ws.id, () => RepositoryFactory.getUserRepository().findByEmail(who!.email)).catch(() => null);
    if (!agent) continue;
    const g = securityOf(ws).google;
    if (!g.enabled) return res.status(403).json({ error: 'Google sign-in is turned off for your workspace. Sign in with your email and password.', code: 'google_disabled' });
    if (g.domains.length && !g.domains.includes(who.domain)) {
      return res.status(403).json({ error: `Only Google accounts from ${g.domains.join(', ')} can sign in to this workspace.`, code: 'google_domain' });
    }
    return finishSignIn(req, res, { ...agent, workspaceId: agent.workspaceId || ws.id });
  }
  return res.status(404).json({ error: `There’s no teammate with ${who.email}. Ask an admin to invite you first.`, code: 'no_teammate' });
}

// ── Two-factor authentication (Profile) ─────────────────────────────────────

/** GET /api/auth/2fa — your status. */
export async function twoFactorStatus(req: AuthenticatedRequest, res: Response) {
  if (!req.user) return res.status(401).json({ error: 'Unauthenticated' });
  const rec = await twoFactorOf(req.user.id);
  const ws = await loadWs(req);
  return res.json({ enabled: !!rec && !rec.pending, backupCodesLeft: rec && !rec.pending ? rec.backupCodes.length : 0, required: securityOf(ws).require2fa });
}

/** POST /api/auth/2fa/setup — a new secret to scan (not active until confirmed with a code). */
export async function twoFactorSetup(req: AuthenticatedRequest, res: Response) {
  if (!req.user) return res.status(401).json({ error: 'Unauthenticated' });
  const rec = await twoFactorOf(req.user.id);
  if (rec && !rec.pending) return res.status(409).json({ error: 'Two-factor authentication is already on. Turn it off first to set up a new device.' });
  const ws = await loadWs(req);
  const secret = base32Encode(crypto.randomBytes(20));
  const issuer = (ws?.customerFacingName?.trim() || ws?.name || 'Chai Shots').replace(/:/g, '');
  const otpauth = `otpauth://totp/${encodeURIComponent(`${issuer}:${req.user.email}`)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
  if (rec) await twoFactorRepo.update(rec.id, { secret: encrypt(secret), pending: true, backupCodes: [], lastStep: undefined });
  else await twoFactorRepo.create({ agentId: req.user.id, secret: encrypt(secret), pending: true, backupCodes: [] } as any);
  const qr = await QRCode.toDataURL(otpauth, { margin: 1, width: 220, errorCorrectionLevel: 'M' });
  return res.json({ secret: secret.match(/.{1,4}/g)!.join(' '), otpauth, qr });
}

/** POST /api/auth/2fa/enable { code } — confirm the app works; returns backup codes (shown once). */
export async function twoFactorEnable(req: AuthenticatedRequest, res: Response) {
  if (!req.user) return res.status(401).json({ error: 'Unauthenticated' });
  const rec = await twoFactorOf(req.user.id);
  if (!rec || !rec.pending) return res.status(409).json({ error: 'Start the setup again.' });
  const { decrypt } = await import('../services/security');
  const secret = decrypt(rec.secret);
  const step = secret ? matchTotp(secret, String(req.body?.code || '')) : null;
  if (step === null) return res.status(400).json({ error: 'That code isn’t right. Enter the 6-digit code your authenticator app shows now.' });
  const codes = newBackupCodes();
  await twoFactorRepo.update(rec.id, { pending: false, backupCodes: codes.hashes, lastStep: step });
  await RepositoryFactory.getUserRepository().update(req.user.id, { twoFactorEnabled: true });
  await logAudit(req, 'security.2fa_enabled', 'Turned on two-factor authentication');
  return res.json({ enabled: true, backupCodes: codes.plain });
}

/** POST /api/auth/2fa/disable { code } — needs a current code or a backup code. */
export async function twoFactorDisable(req: AuthenticatedRequest, res: Response) {
  if (!req.user) return res.status(401).json({ error: 'Unauthenticated' });
  const rec = await twoFactorOf(req.user.id);
  if (!rec || rec.pending) return res.status(409).json({ error: 'Two-factor authentication isn’t on.' });
  if (!(await verifySecondFactor(rec, String(req.body?.code || '')))) return res.status(400).json({ error: 'That code isn’t right.' });
  await twoFactorRepo.delete(rec.id);
  await RepositoryFactory.getUserRepository().update(req.user.id, { twoFactorEnabled: false });
  await logAudit(req, 'security.2fa_disabled', 'Turned off two-factor authentication');
  await securityAlert(await loadWs(req), 'Two-factor authentication turned off', `${req.user.email} turned off two-factor authentication for their account.`);
  return res.json({ enabled: false });
}

/** POST /api/auth/2fa/backup-codes { code } — replace your backup codes. */
export async function twoFactorNewBackupCodes(req: AuthenticatedRequest, res: Response) {
  if (!req.user) return res.status(401).json({ error: 'Unauthenticated' });
  const rec = await twoFactorOf(req.user.id);
  if (!rec || rec.pending) return res.status(409).json({ error: 'Two-factor authentication isn’t on.' });
  if (!(await verifySecondFactor(rec, String(req.body?.code || '')))) return res.status(400).json({ error: 'That code isn’t right.' });
  const codes = newBackupCodes();
  await twoFactorRepo.update(rec.id, { backupCodes: codes.hashes });
  await logAudit(req, 'security.2fa_backup_codes', 'Created new two-factor backup codes');
  return res.json({ backupCodes: codes.plain });
}

/** POST /api/auth/agents/:id/2fa/reset — admins: a teammate lost their phone and backup codes. */
export async function resetTeammateTwoFactor(req: AuthenticatedRequest, res: Response) {
  if (!admin(req, res)) return;
  const target = await RepositoryFactory.getUserRepository().findById(req.params.id);
  if (!target) return res.status(404).json({ error: 'Teammate not found' });
  const rec = await twoFactorOf(target.id);
  if (rec) await twoFactorRepo.delete(rec.id);
  await RepositoryFactory.getUserRepository().update(target.id, { twoFactorEnabled: false });
  await logAudit(req, 'security.2fa_reset', `Reset two-factor authentication for ${target.name} (${target.email})`);
  await securityAlert(await loadWs(req), 'Two-factor authentication reset', `${req.user!.email} reset two-factor authentication for ${target.email}.`);
  return res.json({ ok: true });
}

// ── Settings › Security › Workspace ─────────────────────────────────────────

async function securityResponse(req: AuthenticatedRequest, ws: Workspace | null) {
  const me = req.user ? await RepositoryFactory.getUserRepository().findById(req.user.id) : null;
  const team = await RepositoryFactory.getUserRepository().findAll();
  return {
    ...securityOf(ws),
    yourIp: requestIp(req),
    youHave2fa: !!me?.twoFactorEnabled,
    teammatesWith2fa: team.filter(a => a.twoFactorEnabled).length,
    teammates: team.length,
    googleConfigured: !!(process.env.GOOGLE_CLIENT_ID || '').trim(),
  };
}

/** GET /api/security — admins. */
export async function getSecurity(req: AuthenticatedRequest, res: Response) {
  if (!admin(req, res)) return;
  return res.json(await securityResponse(req, await loadWs(req)));
}

/** PUT /api/security — admins: { require2fa?, contactEmail?, ipAllowlist?, sessionHours?, google? } */
export async function updateSecurity(req: AuthenticatedRequest, res: Response) {
  if (!admin(req, res)) return;
  const ws = await loadWs(req);
  if (!ws) return res.status(404).json({ error: 'Workspace not found' });
  const cur = securityOf(ws);
  const b = req.body || {};
  const next: WorkspaceSecurity = { ...(ws.security || {}) };
  const changed: string[] = [];

  if (b.require2fa !== undefined) {
    if (typeof b.require2fa !== 'boolean') return res.status(400).json({ error: 'require2fa must be true or false' });
    if (b.require2fa && !cur.require2fa) {
      const me = await RepositoryFactory.getUserRepository().findById(req.user!.id);
      if (!me?.twoFactorEnabled) return res.status(400).json({ error: 'Turn on two-factor authentication for your own account first (Profile › Two-factor authentication).', code: 'admin_needs_2fa' });
    }
    if (b.require2fa !== cur.require2fa) changed.push(b.require2fa ? 'required two-factor authentication' : 'stopped requiring two-factor authentication');
    next.require2fa = b.require2fa;
  }
  if (b.contactEmail !== undefined) {
    const e = typeof b.contactEmail === 'string' ? b.contactEmail.trim().toLowerCase() : '';
    if (e && (!EMAIL_RE.test(e) || e.length > 200)) return res.status(400).json({ error: 'Enter a valid security contact email' });
    if (e !== cur.contactEmail) changed.push('changed the security contact');
    next.contactEmail = e || undefined;
  }
  if (b.ipAllowlist !== undefined) {
    const enabled = !!b.ipAllowlist?.enabled;
    const raw: string[] = Array.isArray(b.ipAllowlist?.ranges) ? b.ipAllowlist.ranges
      : typeof b.ipAllowlist?.ranges === 'string' ? b.ipAllowlist.ranges.split(/[\s,]+/) : [];
    const ranges = Array.from(new Set(raw.map(r => String(r).trim()).filter(Boolean)));
    if (ranges.length > 100) return res.status(400).json({ error: 'At most 100 addresses or ranges' });
    const bad = ranges.find(r => !parseRange(r));
    if (bad) return res.status(400).json({ error: `“${bad}” isn’t an IP address or range (e.g. 203.0.113.7 or 203.0.113.0/24)` });
    const ip = requestIp(req);
    const local = ip === '127.0.0.1' || ip === '::1';
    if (enabled && ranges.length && !local && !ipAllowed(ranges, ip)) {
      return res.status(400).json({ error: `Your own address (${normaliseIp(ip)}) isn’t in the list, so saving would lock you out. Add it first.`, code: 'would_lock_out' });
    }
    if (enabled !== cur.ipAllowlist.enabled || ranges.join() !== cur.ipAllowlist.ranges.join()) changed.push(enabled && ranges.length ? `limited access to ${ranges.length} IP address${ranges.length === 1 ? '' : 'es'}/range${ranges.length === 1 ? '' : 's'}` : 'turned off the IP allowlist');
    next.ipAllowlist = { enabled, ranges };
  }
  if (b.sessionHours !== undefined) {
    const h = b.sessionHours === null || b.sessionHours === '' ? null : Number(b.sessionHours);
    if (h !== null && (!Number.isFinite(h) || h < 1 || h > 24 * 90)) return res.status(400).json({ error: 'Session length must be between 1 hour and 90 days' });
    if (h !== cur.sessionHours) changed.push(h ? `set the session length to ${h} hours` : 'removed the custom session length');
    next.sessionHours = h;
  }
  if (b.google !== undefined) {
    const enabled = !!b.google?.enabled;
    const raw: string[] = Array.isArray(b.google?.domains) ? b.google.domains : typeof b.google?.domains === 'string' ? b.google.domains.split(/[\s,]+/) : [];
    const domains = Array.from(new Set(raw.map(d => String(d).trim().toLowerCase().replace(/^@/, '')).filter(Boolean)));
    const badDomain = domains.find(d => !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d));
    if (badDomain) return res.status(400).json({ error: `“${badDomain}” isn’t a domain (e.g. yourcompany.com)` });
    if (enabled && !(process.env.GOOGLE_CLIENT_ID || '').trim()) return res.status(400).json({ error: 'Google sign-in needs GOOGLE_CLIENT_ID on the server first (see DEPLOY.md).', code: 'google_not_configured' });
    if (enabled !== cur.google.enabled || domains.join() !== cur.google.domains.join()) changed.push(enabled ? `turned on Google sign-in${domains.length ? ` for ${domains.join(', ')}` : ''}` : 'turned off Google sign-in');
    next.google = { enabled, domains };
  }

  next.updatedAt = new Date().toISOString();
  const updated = await saveWs(ws.id, { security: next });
  if (changed.length) {
    await logAudit(req, 'security.settings', `Security: ${changed.join('; ')}`);
    await securityAlert(updated, 'Security settings changed', `${req.user!.email} ${changed.join('; ')}.`);
  }
  return res.json(await securityResponse(req, updated));
}

/** POST /api/security/sign-out-everyone — admins: every session ends (yours too). */
export async function signOutEveryone(req: AuthenticatedRequest, res: Response) {
  if (!admin(req, res)) return;
  const ws = await loadWs(req);
  if (!ws) return res.status(404).json({ error: 'Workspace not found' });
  // Rounded up to the next whole second: tokens issued during this second (iat is in whole seconds) are
  // signed out too, and a sign-in right after works
  await saveWs(ws.id, { security: { ...(ws.security || {}), sessionsRevokedAt: new Date(Math.ceil(Date.now() / 1000) * 1000).toISOString() } });
  await logAudit(req, 'security.sign_out_all', 'Signed everyone out');
  await securityAlert(ws, 'Everyone was signed out', `${req.user!.email} signed every teammate out.`);
  return res.json({ ok: true });
}

// ── Settings › Security › Messenger: identity secret keys ──────────────────

const keyView = (k: IdentitySecretKey) => ({ id: k.id, name: k.name, createdAt: k.createdAt, lastUsedAt: k.lastUsedAt || null, hint: `…${k.secret.slice(-4)}` });

async function saveKeys(wsId: string, keys: IdentitySecretKey[]) {
  // identitySecret mirrors the first key for older code paths and install snippets
  return saveWs(wsId, { identitySecrets: keys, identitySecret: keys[0]?.secret || undefined } as Partial<Workspace>);
}

/** GET /api/security/identity-keys — admins. */
export async function listIdentityKeys(req: AuthenticatedRequest, res: Response) {
  if (!admin(req, res)) return;
  const ws = await loadWs(req);
  return res.json(identityKeysOf(ws).map(keyView));
}

/** POST /api/security/identity-keys { name } — admins. Returns the new key with its secret (once). */
export async function createIdentityKey(req: AuthenticatedRequest, res: Response) {
  if (!admin(req, res)) return;
  const ws = await loadWs(req);
  if (!ws) return res.status(404).json({ error: 'Workspace not found' });
  const keys = identityKeysOf(ws);
  if (keys.length >= 5) return res.status(400).json({ error: 'At most 5 keys. Delete an old one first.' });
  const name = (typeof req.body?.name === 'string' ? req.body.name.trim() : '').slice(0, 60) || `Key ${keys.length + 1}`;
  const key: IdentitySecretKey = { id: `key_${crypto.randomBytes(6).toString('hex')}`, name, secret: crypto.randomBytes(32).toString('hex'), createdAt: new Date().toISOString(), createdBy: req.user!.id };
  await saveKeys(ws.id, [...keys, key]);
  await logAudit(req, 'security.identity_key_created', `Created identity verification key “${name}”`);
  return res.status(201).json({ ...keyView(key), secret: key.secret });
}

/** GET /api/security/identity-keys/:id/secret — admins: reveal (logged). */
export async function revealIdentityKey(req: AuthenticatedRequest, res: Response) {
  if (!admin(req, res)) return;
  const key = identityKeysOf(await loadWs(req)).find(k => k.id === req.params.id);
  if (!key) return res.status(404).json({ error: 'Key not found' });
  await logAudit(req, 'security.secret_viewed', `Viewed identity verification key “${key.name}”`);
  return res.json({ secret: key.secret });
}

/** DELETE /api/security/identity-keys/:id — admins. user_hash values made with it stop working. */
export async function deleteIdentityKey(req: AuthenticatedRequest, res: Response) {
  if (!admin(req, res)) return;
  const ws = await loadWs(req);
  if (!ws) return res.status(404).json({ error: 'Workspace not found' });
  const keys = identityKeysOf(ws);
  const key = keys.find(k => k.id === req.params.id);
  if (!key) return res.status(404).json({ error: 'Key not found' });
  const { identityRequired } = await import('../services/customerIdentity');
  if (keys.length === 1 && identityRequired(ws)) {
    return res.status(400).json({ error: 'This is your only key and identity verification is on, so signed-in users would become guests. Create a new key first.', code: 'last_key' });
  }
  await saveKeys(ws.id, keys.filter(k => k.id !== key.id));
  await logAudit(req, 'security.identity_key_deleted', `Deleted identity verification key “${key.name}”`);
  await securityAlert(ws, 'Identity verification key deleted', `${req.user!.email} deleted the key “${key.name}”.`);
  return res.json({ ok: true });
}

// ── Settings › Security › Attachments ──────────────────────────────────────

/** GET /api/security/attachments — any teammate. */
export async function getAttachmentPolicy(req: AuthenticatedRequest, res: Response) {
  if (!req.user) return res.status(401).json({ error: 'Unauthenticated' });
  const ws = await loadWs(req);
  return res.json({ ...attachmentPolicyOf(ws), standard: STANDARD_UPLOAD_EXTENSIONS, forbidden: FORBIDDEN_UPLOAD_EXTENSIONS, gifSearch: !!giphyKeyOf(ws) });
}

/** PUT /api/security/attachments — admins: { customerUploads?, extraTypes?, inputs? } */
export async function updateAttachmentPolicy(req: AuthenticatedRequest, res: Response) {
  if (!admin(req, res)) return;
  const ws = await loadWs(req);
  if (!ws) return res.status(404).json({ error: 'Workspace not found' });
  const cur = attachmentPolicyOf(ws);
  const b = req.body || {};
  const next: AttachmentPolicy = { ...cur, inputs: { ...cur.inputs } };
  if (b.customerUploads !== undefined) next.customerUploads = !!b.customerUploads;
  if (b.extraTypes !== undefined) {
    const raw: string[] = Array.isArray(b.extraTypes) ? b.extraTypes : typeof b.extraTypes === 'string' ? b.extraTypes.split(/[\s,]+/) : [];
    const exts = Array.from(new Set(raw.map(x => String(x).trim().toLowerCase()).filter(Boolean).map(x => (x.startsWith('.') ? x : `.${x}`))));
    const bad = exts.find(x => !/^\.[a-z0-9]{1,10}$/.test(x));
    if (bad) return res.status(400).json({ error: `“${bad}” isn’t a file extension (e.g. .psd)` });
    const forbidden = exts.filter(x => FORBIDDEN_UPLOAD_EXTENSIONS.includes(x));
    if (forbidden.length) return res.status(400).json({ error: `${forbidden.join(', ')} can’t be allowed: these files could run code on someone’s computer or in the browser.` });
    if (exts.length > 30) return res.status(400).json({ error: 'At most 30 extra file types' });
    next.extraTypes = exts.filter(x => !STANDARD_UPLOAD_EXTENSIONS.includes(x));
  }
  if (b.inputs !== undefined) {
    if (typeof b.inputs !== 'object' || !b.inputs) return res.status(400).json({ error: 'inputs must be an object' });
    if (b.inputs.files !== undefined) next.inputs.files = !!b.inputs.files;
    if (b.inputs.mic !== undefined) next.inputs.mic = !!b.inputs.mic;
    if (b.inputs.gifs !== undefined) next.inputs.gifs = !!b.inputs.gifs;
  }
  await saveWs(ws.id, { attachmentPolicy: next });
  await logAudit(req, 'security.attachments', `Attachments: customer uploads ${next.customerUploads ? 'on' : 'off'}${next.extraTypes.length ? `, extra types ${next.extraTypes.join(' ')}` : ''}; Messenger buttons: files ${next.inputs.files ? 'on' : 'off'}, mic ${next.inputs.mic ? 'on' : 'off'}, GIFs ${next.inputs.gifs !== false ? 'on' : 'off'}`);
  return res.json({ ...next, standard: STANDARD_UPLOAD_EXTENSIONS, forbidden: FORBIDDEN_UPLOAD_EXTENSIONS, gifSearch: !!giphyKeyOf(ws) });
}
