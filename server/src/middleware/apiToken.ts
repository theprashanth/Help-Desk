import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from './auth';
import { RepositoryFactory } from '../repositories/factory';
import { tenantStorage } from '../context/tenant.context';
import { findToken, touchToken } from '../services/apiTokens';
import { ApiToken } from '../../../shared/src/types';

export interface ApiRequest extends AuthenticatedRequest { apiToken?: ApiToken }

/**
 * REST API (/api/v1): `Authorization: Bearer hdk_…`. The request then runs as the token's
 * teammate (their role and seat apply), in the token's workspace. Read-only tokens may only GET.
 */
export async function authenticateApiToken(req: ApiRequest, res: Response, next: NextFunction) {
  const header = String(req.headers.authorization || '');
  const raw = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!raw) return res.status(401).json({ error: 'Send your access token as "Authorization: Bearer <token>"', code: 'unauthorized' });
  let found: Awaited<ReturnType<typeof findToken>> = null;
  try { found = await findToken(raw); } catch { return res.status(500).json({ error: 'Could not check the token', code: 'server_error' }); }
  if (!found) return res.status(401).json({ error: 'Invalid access token', code: 'unauthorized' });
  const { ws, token } = found;
  if (token.access !== 'write' && req.method !== 'GET') {
    return res.status(403).json({ error: 'This token is read-only', code: 'read_only_token' });
  }
  tenantStorage.run(ws.id, async () => {
    const agent = await RepositoryFactory.getUserRepository().findById(token.actAsId).catch(() => null);
    if (!agent) return res.status(401).json({ error: 'The teammate this token acts as was removed. Create a new token.', code: 'token_teammate_removed' });
    req.user = { id: agent.id, email: agent.email, role: agent.role, workspaceId: ws.id };
    req.workspaceId = ws.id;
    req.apiToken = token;
    touchToken(ws.id, token.id);
    next();
  });
}
