import crypto from 'crypto';
import net from 'net';
import jwt from 'jsonwebtoken';
import { Request } from 'express';
import { Agent, Workspace, WorkspaceSecurity } from '../../../shared/src/types';
import { RepositoryFactory } from '../repositories/factory';
import { RecordRepository } from '../repositories/records';
import { tenantStorage } from '../context/tenant.context';
import { jwtSecret } from '../env';

/*
 * Settings › Security › Workspace: two-factor sign-in, IP allowlist, session length, Google sign-in,
 * security contact. Checked on every teammate request (middleware/auth.ts) and socket login.
 */

// ── Settings ────────────────────────────────────────────────────────────────

export function securityOf(ws?: Workspace | null): Required<Omit<WorkspaceSecurity, 'sessionsRevokedAt' | 'updatedAt'>> & Pick<WorkspaceSecurity, 'sessionsRevokedAt' | 'updatedAt'> {
  const s = ws?.security || {};
  return {
    require2fa: !!s.require2fa,
    contactEmail: s.contactEmail || '',
    ipAllowlist: { enabled: !!s.ipAllowlist?.enabled, ranges: s.ipAllowlist?.ranges || [] },
    sessionHours: typeof s.sessionHours === 'number' && s.sessionHours > 0 ? s.sessionHours : null,
    google: { enabled: !!s.google?.enabled, domains: s.google?.domains || [] },
    sessionsRevokedAt: s.sessionsRevokedAt,
    updatedAt: s.updatedAt,
  };
}

/** Workspace security settings for the request checks, cached briefly (every request needs them). */
const cache = new Map<string, { at: number; ws: Workspace | null }>();
export async function workspaceForChecks(workspaceId: string): Promise<Workspace | null> {
  const hit = cache.get(workspaceId);
  if (hit && Date.now() - hit.at < 10_000) return hit.ws;
  const ws = await tenantStorage.run(workspaceId, () => RepositoryFactory.getWorkspaceRepository().findById(workspaceId)).catch(() => null);
  cache.set(workspaceId, { at: Date.now(), ws });
  return ws;
}
export const forgetWorkspaceCache = (workspaceId: string) => cache.delete(workspaceId);

// ── IP allowlist ────────────────────────────────────────────────────────────

/** "203.0.113.7" or "2001:db8::1" (IPv4 written inside IPv6, "::ffff:1.2.3.4", is unwrapped). */
export function normaliseIp(ip?: string | null): string {
  const s = String(ip || '').trim();
  const m = s.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  return m ? m[1] : s;
}

/** The caller's address (real client IP behind nginx thanks to `trust proxy`). */
export const requestIp = (req: Request) => normaliseIp(req.ip || req.socket?.remoteAddress);

/** Parse "192.168.0.1" or "192.168.0.0/24" (or IPv6). null = not an address or range. */
export function parseRange(input: string): { ip: string; prefix: number; family: 'ipv4' | 'ipv6' } | null {
  const [addr, bits, extra] = input.trim().split('/');
  if (extra !== undefined || !addr) return null;
  const v = net.isIP(addr);
  if (!v) return null;
  const max = v === 4 ? 32 : 128;
  const prefix = bits === undefined ? max : Number(bits);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > max || (bits !== undefined && !/^\d+$/.test(bits))) return null;
  return { ip: addr, prefix, family: v === 4 ? 'ipv4' : 'ipv6' };
}

export function ipAllowed(ranges: string[], ip: string): boolean {
  const addr = normaliseIp(ip);
  const v = net.isIP(addr);
  if (!v) return false;
  const list = new net.BlockList();
  for (const r of ranges) {
    const p = parseRange(r);
    if (p) list.addSubnet(p.ip, p.prefix, p.family);
  }
  return list.check(addr, v === 4 ? 'ipv4' : 'ipv6');
}

/** Local development: the machine itself is always allowed, so an allowlist can't lock you out of localhost. */
const isLoopback = (ip: string) => ip === '127.0.0.1' || ip === '::1';

// ── Request checks (signed-in teammates) ────────────────────────────────────

export type GateFailure = { status: number; code: string; error: string };

/** Paths a teammate who must still set up 2FA can use (to set it up, or to sign out). */
const SETUP_PATHS = [/^\/auth\/profile$/, /^\/auth\/2fa(\/|$)/, /^\/auth\/methods$/, /^\/workspace\/public$/];

/**
 * The workspace's rules for a signed-in teammate's request: sessions signed out or too old, the IP
 * allowlist, and required two-factor authentication.
 */
export function checkTeammate(
  ws: Workspace | null, agent: Pick<Agent, 'twoFactorEnabled' | 'passwordChangedAt'> | null, tokenIssuedAt: number | undefined, ip: string, path?: string,
): GateFailure | null {
  const sec = securityOf(ws);
  const iatMs = (tokenIssuedAt || 0) * 1000;
  if (sec.sessionsRevokedAt && iatMs < Date.parse(sec.sessionsRevokedAt)) {
    return { status: 401, code: 'session_expired', error: 'You were signed out. Please sign in again.' };
  }
  if (agent?.passwordChangedAt && iatMs < Date.parse(agent.passwordChangedAt)) {
    return { status: 401, code: 'session_expired', error: 'Your password was changed. Please sign in again.' };
  }
  if (sec.sessionHours && Date.now() - iatMs > sec.sessionHours * 3_600_000) {
    return { status: 401, code: 'session_expired', error: 'Your session has ended. Please sign in again.' };
  }
  if (sec.ipAllowlist.enabled && sec.ipAllowlist.ranges.length && !isLoopback(normaliseIp(ip)) && !ipAllowed(sec.ipAllowlist.ranges, ip)) {
    return { status: 403, code: 'ip_not_allowed', error: `Your network (${normaliseIp(ip)}) isn’t allowed to access this workspace. Ask an admin to add it in Settings › Security.` };
  }
  if (sec.require2fa && agent && !agent.twoFactorEnabled && !(path && SETUP_PATHS.some(re => re.test(path)))) {
    return { status: 403, code: 'twofa_setup_required', error: 'Your workspace requires two-factor authentication. Set it up to continue.' };
  }
  return null;
}

// ── Test logins ─────────────────────────────────────────────────────────────

/** The logins the seeder and the Testing panel create. They're in the README, so anyone can know them. */
const TEST_PASSWORDS: Record<string, string> = { 'admin@localhost': 'admin123', 'agent@localhost': 'agent123' };
export const isTestPassword = (password: string) => Object.values(TEST_PASSWORDS).includes(password);
/** A live server refuses them, even if they're in its database. Staging servers with ALLOW_TESTING_TOOLS=true may use them. */
export const testLoginBlocked = (email: string, password: string) =>
  process.env.NODE_ENV === 'production' && process.env.ALLOW_TESTING_TOOLS !== 'true'
  && TEST_PASSWORDS[String(email).trim().toLowerCase()] === password;

// ── Tokens ──────────────────────────────────────────────────────────────────

/** issuedAt (whole seconds): only for the new session after a password change. */
export const signAgentToken = (agent: Agent, issuedAt?: number) => jwt.sign(
  { id: agent.id, email: agent.email, role: agent.role, workspaceId: agent.workspaceId, ...(issuedAt ? { iat: issuedAt } : {}) },
  jwtSecret(),
  { expiresIn: '7d' },
);

/** Short-lived proof that the password (or Google) step passed; exchanged for a session with the 2FA code. */
export const signTwoFactorTicket = (agent: Agent) => jwt.sign(
  { purpose: '2fa', id: agent.id, workspaceId: agent.workspaceId }, jwtSecret(), { expiresIn: '5m' },
);
export function readTwoFactorTicket(ticket: unknown): { id: string; workspaceId: string } | null {
  if (typeof ticket !== 'string') return null;
  try {
    const p = jwt.verify(ticket, jwtSecret()) as any;
    return p?.purpose === '2fa' && typeof p.id === 'string' ? { id: p.id, workspaceId: p.workspaceId || 'default_workspace' } : null;
  } catch { return null; }
}

// ── Two-factor authentication (TOTP, RFC 6238: authenticator apps) ──────────

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32Encode(buf: Buffer): string {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
export function base32Decode(s: string): Buffer {
  const clean = s.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    value = (value << 5) | B32.indexOf(ch); bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

export function totpCode(secretB32: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', base32Decode(secretB32)).update(counter).digest();
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1_000_000).padStart(6, '0');
}
export const currentStep = (now = Date.now()) => Math.floor(now / 30_000);

/** The time step the code matches (±1 step for clock drift), or null. */
export function matchTotp(secretB32: string, code: string, now = Date.now()): number | null {
  const c = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return null;
  const step = currentStep(now);
  for (const s of [step, step - 1, step + 1]) {
    const expected = Buffer.from(totpCode(secretB32, s));
    if (crypto.timingSafeEqual(expected, Buffer.from(c))) return s;
  }
  return null;
}

/** Secrets are stored encrypted with a key derived from JWT_SECRET (a database dump alone doesn't reveal them). */
const encKey = () => crypto.createHash('sha256').update(`${jwtSecret()}:two-factor`).digest();
export function encrypt(text: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', encKey(), iv);
  const data = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), data].map(b => b.toString('base64')).join('.');
}
export function decrypt(blob: string): string | null {
  try {
    const [iv, tag, data] = blob.split('.').map(p => Buffer.from(p, 'base64'));
    const d = crypto.createDecipheriv('aes-256-gcm', encKey(), iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(data), d.final()]).toString('utf8');
  } catch { return null; }
}

const hashCode = (code: string) => crypto.createHash('sha256').update(code.toLowerCase().replace(/[^a-z0-9]/g, '')).digest('hex');
export function newBackupCodes(): { plain: string[]; hashes: string[] } {
  const plain = Array.from({ length: 10 }, () => {
    const s = crypto.randomBytes(5).toString('hex'); // 10 hex characters
    return `${s.slice(0, 5)}-${s.slice(5)}`;
  });
  return { plain, hashes: plain.map(hashCode) };
}

/** Per-teammate two-factor record (kept apart from the teammate record, so it's never sent to browsers). */
export type TwoFactorRecord = {
  id: string; workspaceId?: string; createdAt?: string; updatedAt?: string;
  agentId: string;
  secret: string;          // encrypted base32 secret
  pending?: boolean;       // set up but not confirmed with a code yet
  backupCodes: string[];   // sha256 of unused backup codes
  lastStep?: number;       // last accepted time step (a code can't be used twice)
};
export const twoFactorRepo = new RecordRepository<TwoFactorRecord>('two_factor', 'tfa');
export const twoFactorOf = async (agentId: string) => (await twoFactorRepo.list()).find(r => r.agentId === agentId) || null;

/** Check a 6-digit code or a backup code for an enabled record; consumes backup codes and used steps. */
export async function verifySecondFactor(rec: TwoFactorRecord, input: string): Promise<'totp' | 'backup' | null> {
  const secret = decrypt(rec.secret);
  if (!secret) return null;
  const value = String(input || '').trim();
  if (/^\d{3}\s?\d{3}$/.test(value)) {
    const step = matchTotp(secret, value);
    if (step === null || (rec.lastStep !== undefined && step <= rec.lastStep)) return null;
    await twoFactorRepo.update(rec.id, { lastStep: step });
    return 'totp';
  }
  const h = hashCode(value);
  if (value.replace(/[^a-z0-9]/gi, '').length === 10 && rec.backupCodes.includes(h)) {
    await twoFactorRepo.update(rec.id, { backupCodes: rec.backupCodes.filter(x => x !== h) });
    return 'backup';
  }
  return null;
}

// ── Security alerts (Settings › Security › Security contact) ───────────────

export async function securityAlert(ws: Workspace | null, subject: string, text: string): Promise<void> {
  const to = securityOf(ws).contactEmail;
  if (!ws || !to) return;
  try {
    const { sendMail } = await import('./email');
    await sendMail(ws, { to, subject: `[Security] ${subject}`, text: `${text}\n\nWorkspace: ${ws.name}\n${new Date().toUTCString()}`, html: `<p>${text.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]!))}</p><p style="color:#666;font-size:13px">Workspace: ${ws.name.replace(/[&<>]/g, '')}<br>${new Date().toUTCString()}</p>` } as any);
  } catch (e: any) {
    console.warn(`[Security] Alert not sent: ${e.message}`);
  }
}
