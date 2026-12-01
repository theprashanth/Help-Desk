import crypto from 'crypto';
import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../middleware/auth';
import { ApiRequest } from '../middleware/apiToken';
import { RepositoryFactory } from '../repositories/factory';
import { ApiToken } from '../../../shared/src/types';
import { logAudit } from '../services/audit';
import { MAX_TOKENS, hashToken, newToken, tokensOf, tokenView } from '../services/apiTokens';
import { workspaceIdOf } from './workspace';
import { createMessage } from './messages';
import { updateTicket } from './tickets';

// ─── Settings › Developers: access tokens (admins) ───────────────────────────

const wsRepo = () => RepositoryFactory.getWorkspaceRepository();

export async function listApiTokens(req: AuthenticatedRequest, res: Response) {
  const ws = await wsRepo().findById(workspaceIdOf(req));
  return res.json(tokensOf(ws).map(tokenView));
}

/** POST /api/developers/tokens { name, access, actAsId } — the token is returned once, never again. */
export async function createApiToken(req: AuthenticatedRequest, res: Response) {
  const ws = await wsRepo().findById(workspaceIdOf(req));
  if (!ws) return res.status(404).json({ error: 'Workspace not found' });
  const list = tokensOf(ws);
  if (list.length >= MAX_TOKENS) return res.status(400).json({ error: `At most ${MAX_TOKENS} tokens. Delete an old one first.` });
  const name = (typeof req.body?.name === 'string' ? req.body.name.trim() : '').slice(0, 60);
  if (!name) return res.status(400).json({ error: 'Give the token a name, e.g. the app that will use it' });
  const access = req.body?.access === 'read' ? 'read' : req.body?.access === 'write' ? 'write' : null;
  if (!access) return res.status(400).json({ error: 'access must be read or write' });
  const actAsId = typeof req.body?.actAsId === 'string' && req.body.actAsId ? req.body.actAsId : req.user!.id;
  const teammate = await RepositoryFactory.getUserRepository().findById(actAsId);
  if (!teammate) return res.status(400).json({ error: 'That teammate no longer exists' });

  const secret = newToken(ws.id);
  const token: ApiToken = {
    id: `tok_${crypto.randomBytes(6).toString('hex')}`, name, hash: hashToken(secret), hint: secret.slice(-4),
    access, actAsId: teammate.id, createdAt: new Date().toISOString(), createdBy: req.user!.id,
  };
  await wsRepo().update(ws.id, { apiTokens: [...list, token] });
  await logAudit(req, 'developers.token_created', `Created ${access === 'read' ? 'read-only' : 'read and write'} API token “${name}” acting as ${teammate.name}`);
  return res.status(201).json({ ...tokenView(token), token: secret });
}

/** DELETE /api/developers/tokens/:id — apps using it stop working right away. */
export async function deleteApiToken(req: AuthenticatedRequest, res: Response) {
  const ws = await wsRepo().findById(workspaceIdOf(req));
  const list = tokensOf(ws);
  const token = list.find(t => t.id === req.params.id);
  if (!ws || !token) return res.status(404).json({ error: 'Token not found' });
  await wsRepo().update(ws.id, { apiTokens: list.filter(t => t.id !== token.id) });
  await logAudit(req, 'developers.token_deleted', `Deleted API token “${token.name}”`);
  return res.json({ ok: true });
}

// ─── REST API v1 handlers that aren't plain dashboard endpoints ────────────────

/** GET /api/v1/me — who the token is and what it may do. */
export async function v1Me(req: ApiRequest, res: Response) {
  const ws = await wsRepo().findById(workspaceIdOf(req));
  const me = await RepositoryFactory.getUserRepository().findById(req.user!.id);
  return res.json({
    workspace: { id: ws?.id, name: ws?.name },
    token: { id: req.apiToken!.id, name: req.apiToken!.name, access: req.apiToken!.access },
    actingAs: me ? { id: me.id, name: me.name, email: me.email, role: me.role } : null,
  });
}

/** Use the conversation id from the path for dashboard handlers that read it elsewhere. */
export function conversationParam(req: AuthenticatedRequest, _res: Response, next: NextFunction) {
  req.params.conversationId = req.params.id;
  next();
}

/** POST /api/v1/conversations/:id/reply { body, type: "reply" | "note", attachments? } */
export function v1Reply(req: AuthenticatedRequest, res: Response) {
  const { body, type = 'reply', attachments } = req.body || {};
  if (!['reply', 'note'].includes(type)) return res.status(400).json({ error: 'type must be reply or note' });
  if (typeof body !== 'string' || !body.trim()) return res.status(400).json({ error: 'body is required' });
  if (body.length > 20_000) return res.status(400).json({ error: 'body is too long (20,000 characters at most)' });
  req.body = {
    conversationId: req.params.id,
    content: body,
    isInternalNote: type === 'note',
    sender: { type: 'agent' }, // createMessage always sends as the signed-in teammate
    ...(Array.isArray(attachments) ? { attachments } : {}),
  };
  return createMessage(req, res);
}

/** Fields of a conversation the API may change (everything else in the body is ignored). */
const UPDATABLE = ['status', 'priority', 'category', 'tags', 'assignedAgentId', 'teamId', 'title', 'snoozedUntil', 'starred', 'ticketTypeId', 'ticketFields'];
const STATUSES = ['open', 'waiting', 'resolved', 'closed'];

/** PUT /api/v1/conversations/:id */
export function v1UpdateConversation(req: AuthenticatedRequest, res: Response) {
  const src = req.body || {};
  const body: Record<string, any> = {};
  for (const k of UPDATABLE) if (src[k] !== undefined) body[k] = src[k];
  if (!Object.keys(body).length) return res.status(400).json({ error: `Nothing to change. Send any of: ${UPDATABLE.join(', ')}` });
  if (body.status !== undefined && !STATUSES.includes(body.status)) return res.status(400).json({ error: `status must be one of ${STATUSES.join(', ')}` });
  if (body.tags !== undefined && (!Array.isArray(body.tags) || !body.tags.every((t: unknown) => typeof t === 'string'))) {
    return res.status(400).json({ error: 'tags must be a list of tag names' });
  }
  req.body = body;
  return updateTicket(req, res);
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * POST /api/v1/contacts { externalId?, email?, name?, phone?, attributes? }
 * Creates a contact, or updates the one with the same externalId (or, without one, the same email).
 */
export async function v1UpsertContact(req: AuthenticatedRequest, res: Response) {
  const b = req.body || {};
  const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : undefined);
  const externalId = str(b.externalId, 200);
  const email = str(b.email, 320)?.toLowerCase();
  const name = str(b.name, 200);
  const phone = str(b.phone, 60);
  if (!externalId && !email) return res.status(400).json({ error: 'externalId or email is required' });
  if (email && !EMAIL_RE.test(email)) return res.status(400).json({ error: 'email is not a valid address' });
  let attributes: Record<string, string | number | boolean> | undefined;
  if (b.attributes !== undefined) {
    if (!b.attributes || typeof b.attributes !== 'object' || Array.isArray(b.attributes)) return res.status(400).json({ error: 'attributes must be an object' });
    attributes = {};
    for (const [k, v] of Object.entries(b.attributes).slice(0, 100)) {
      if (['string', 'number', 'boolean'].includes(typeof v)) attributes[k.slice(0, 60)] = typeof v === 'string' ? v.slice(0, 1000) : (v as number | boolean);
    }
  }
  try {
    const repo = RepositoryFactory.getCustomerRepository();
    let existing = externalId ? await repo.findByExternalId(externalId) : null;
    if (!existing && !externalId && email) existing = (await repo.findAll()).find(c => (c.email || '').toLowerCase() === email) || null;
    if (existing) {
      const patch: Record<string, any> = {};
      if (name) patch.name = name;
      if (email) patch.email = email;
      if (phone !== undefined) patch.phone = phone;
      if (attributes) patch.attributes = { ...(existing.attributes || {}), ...attributes };
      const updated = Object.keys(patch).length ? await repo.update(existing.id, patch) : existing;
      return res.json({ contact: updated, created: false });
    }
    const { resolveCustomerId } = await import('../services/customerIdentity');
    const id = externalId ? (await resolveCustomerId(undefined, externalId)).id : crypto.randomUUID();
    const now = new Date().toISOString();
    const created = await repo.create({
      id, ...(externalId ? { externalId } : {}),
      name: name || (email ? email.split('@')[0] : `User ${externalId}`),
      email: email || '', phone: phone || '',
      session: { firstSeen: now, lastSeen: now, totalConversations: 0 },
      tags: [], notes: [], ...(attributes ? { attributes } : {}),
    });
    await logAudit(req, 'contacts.created_by_api', `Created contact ${created.name} through the REST API`, { target: created.id });
    return res.status(201).json({ contact: created, created: true });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Could not save the contact' });
  }
}
