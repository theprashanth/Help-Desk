import crypto from 'crypto';
import { ApiToken, Workspace } from '../../../shared/src/types';
import { RepositoryFactory } from '../repositories/factory';

/**
 * Settings › Developers: REST API access tokens.
 *
 * A token looks like `hdk_<workspace>.<secret>`: the workspace part (base64url of its id) lets the
 * server find the workspace without a global index, and only a SHA-256 hash of the whole token is
 * stored, so a token is shown once when it's created and can't be read back later.
 */
export const MAX_TOKENS = 20;
const PREFIX = 'hdk_';

export const hashToken = (token: string) => crypto.createHash('sha256').update(token).digest('hex');

export function newToken(workspaceId: string): string {
  return `${PREFIX}${Buffer.from(workspaceId).toString('base64url')}.${crypto.randomBytes(32).toString('base64url')}`;
}

export const tokensOf = (ws?: Workspace | null): ApiToken[] => (Array.isArray(ws?.apiTokens) ? ws!.apiTokens! : []);

/** What the dashboard sees: never the hash. */
export const tokenView = (t: ApiToken) => ({
  id: t.id, name: t.name, hint: t.hint, access: t.access, actAsId: t.actAsId,
  createdAt: t.createdAt, createdBy: t.createdBy, lastUsedAt: t.lastUsedAt || null,
});

/** The workspace and token a bearer token belongs to, or null. */
export async function findToken(raw: string): Promise<{ ws: Workspace; token: ApiToken } | null> {
  if (!raw.startsWith(PREFIX) || raw.length > 300) return null;
  const dot = raw.indexOf('.', PREFIX.length);
  if (dot < 0) return null;
  let workspaceId = '';
  try { workspaceId = Buffer.from(raw.slice(PREFIX.length, dot), 'base64url').toString('utf8'); } catch { return null; }
  if (!workspaceId || workspaceId.length > 100) return null;
  const ws = await RepositoryFactory.getWorkspaceRepository().findById(workspaceId);
  if (!ws) return null;
  const want = Buffer.from(hashToken(raw), 'hex');
  const token = tokensOf(ws).find(t => {
    const have = Buffer.from(t.hash || '', 'hex');
    return have.length === want.length && crypto.timingSafeEqual(have, want);
  });
  return token ? { ws, token } : null;
}

/** "Last used", written at most once a minute per token (it's a workspace write). */
const lastWritten = new Map<string, number>();
export async function touchToken(workspaceId: string, tokenId: string): Promise<void> {
  const now = Date.now();
  if (now - (lastWritten.get(tokenId) || 0) < 60_000) return;
  lastWritten.set(tokenId, now);
  try {
    const repo = RepositoryFactory.getWorkspaceRepository();
    const ws = await repo.findById(workspaceId);
    const list = tokensOf(ws);
    if (!ws || !list.some(t => t.id === tokenId)) return;
    const at = new Date(now).toISOString();
    await repo.update(workspaceId, { apiTokens: list.map(t => (t.id === tokenId ? { ...t, lastUsedAt: at } : t)) });
  } catch { /* best effort */ }
}
