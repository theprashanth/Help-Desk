import { jwtSecret } from '../env';
import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { UserRole } from '../../../shared/src/types';
import { RepositoryFactory } from '../repositories/factory';
import { tenantStorage } from '../context/tenant.context';
import { checkTeammate, GateFailure, requestIp, workspaceForChecks } from '../services/security';


export interface AuthenticatedRequest extends Request {
  user?: {
    id: string;
    email: string;
    role: UserRole;
    workspaceId: string;
  };
  workspaceId?: string;
}

/**
 * The teammate's current role, read from their record (a role change or removal applies right
 * away, not at their next login). null = the teammate no longer exists.
 */
async function currentAgent(payload: { id: string; role: UserRole; workspaceId: string }): Promise<{ role: UserRole; twoFactorEnabled?: boolean; passwordChangedAt?: string } | null> {
  try {
    const me = await tenantStorage.run(payload.workspaceId || 'default_workspace', () => RepositoryFactory.getUserRepository().findById(payload.id));
    return me ? { role: me.role, twoFactorEnabled: me.twoFactorEnabled, passwordChangedAt: me.passwordChangedAt } : null;
  } catch {
    return { role: payload.role }; // storage hiccup: fall back to the token
  }
}

/** Settings › Security rules for this signed-in request (session age, IP allowlist, required 2FA). */
async function securityGate(req: Request, payload: any, agent: { twoFactorEnabled?: boolean; passwordChangedAt?: string }): Promise<GateFailure | null> {
  const ws = await workspaceForChecks(payload.workspaceId || 'default_workspace');
  return checkTeammate(ws, agent, payload.iat, requestIp(req), req.path);
}

/** Only real session tokens (not the short-lived 2FA sign-in step). */
const isSessionToken = (p: any) => !!p && typeof p.id === 'string' && !p.purpose;

/** A sign-in that no longer works. The dashboard acts on the code: it signs out and shows the sign-in page. */
const signInAgain = (res: Response, error = 'Your sign-in has expired. Please sign in again.') =>
  res.status(401).json({ error, code: 'session_expired' });

export function authenticateJWT(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader) {
    return res.status(401).json({ error: 'Authorization header is missing' });
  }

  const token = authHeader.split(' ')[1];
  if (!token) {
    return res.status(401).json({ error: 'Token missing from bearer header' });
  }

  let payload: any;
  try {
    payload = jwt.verify(token, jwtSecret()) as any;
  } catch (err) {
    return signInAgain(res);
  }
  if (!isSessionToken(payload)) return signInAgain(res);
  currentAgent(payload).then(async agent => {
    if (!agent) return signInAgain(res, 'Your account was removed from this workspace');
    const blocked = await securityGate(req, payload, agent);
    if (blocked) return res.status(blocked.status).json({ error: blocked.error, code: blocked.code });
    const role = agent.role;
    req.user = { id: payload.id, email: payload.email, role, workspaceId: payload.workspaceId };
    req.workspaceId = payload.workspaceId;
    // Everything after this runs in the teammate's own workspace (resolveTenant ran before the login was known)
    tenantStorage.run(payload.workspaceId || 'default_workspace', () => next());
  });
}

export function requireRole(roles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Forbidden: Insufficient permissions' });
    }
    next();
  };
}

/** Verify a JWT and return its payload, or null if it's missing/invalid. */
export function verifyAgentToken(token?: string | null): { id: string; email: string; role: string; workspaceId: string; iat?: number } | null {
  if (!token) return null;
  try {
    const p = jwt.verify(token, jwtSecret()) as any;
    return isSessionToken(p) ? p : null;
  } catch {
    return null;
  }
}

/**
 * A teammate socket's login (live updates): a valid session token that also passes the workspace's
 * security rules (signed out, session length, IP allowlist).
 */
export async function verifyAgentSocket(token: string | undefined, ip: string): Promise<{ id: string; workspaceId: string } | null> {
  const payload = verifyAgentToken(token);
  if (!payload) return null;
  const agent = await currentAgent(payload as any);
  if (!agent) return null;
  const ws = await workspaceForChecks(payload.workspaceId || 'default_workspace');
  const blocked = checkTeammate(ws, agent, payload.iat, ip);
  return blocked ? null : { id: payload.id, workspaceId: payload.workspaceId };
}

/** Like authenticateJWT, but lets unauthenticated requests (e.g. the customer widget) through without req.user. */
export function optionalJWT(req: AuthenticatedRequest, _res: Response, next: NextFunction) {
  const token = req.headers.authorization?.split(' ')[1];
  const payload = verifyAgentToken(token);
  if (!payload) return next();
  currentAgent(payload as any).then(async agent => {
    if (!agent) return next();
    if (await securityGate(req, payload, agent)) return next(); // blocked by Settings › Security: treat as a visitor
    const role = agent.role;
    req.user = { id: payload.id, email: payload.email, role, workspaceId: payload.workspaceId };
    req.workspaceId = payload.workspaceId;
    tenantStorage.run(payload.workspaceId || 'default_workspace', () => next());
  });
}

/** Light seats are read-only (internal notes only): block anything that changes conversations or data. */
export function requireFullSeat(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
  if (req.user.role === 'light') return res.status(403).json({ error: 'Your Light seat is read-only. Ask an admin for a full seat to do this.', code: 'light_seat' });
  next();
}

/** Admins only (workspace settings, teammates, teams, data, audit log). */
export function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Only admins can do this', code: 'admin_only' });
  next();
}
