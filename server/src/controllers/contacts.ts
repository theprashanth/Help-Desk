import { Response } from 'express';
import { AuthenticatedRequest } from '../middleware/auth';
import { RepositoryFactory } from '../repositories/factory';
import { SocketService } from '../services/socket';
import { Conversation, Customer } from '../../../shared/src/types';
import { recordEvent, getActor } from '../services/events';
import { logAudit } from '../services/audit';
import { toCsv } from '../services/csv';
import { companiesRepo } from './org';
import { INTERNAL_CUSTOMER_ID } from './tickets';
import crypto from 'crypto';
import { getActiveWorkspaceId } from '../context/tenant.context';
import { plainText } from '../services/conversationView';
import { BASES, BUILTIN_SEGMENTS, ContactRow, cleanFilters, matchesAll } from '../services/contactFilters';
import { ContactFilter, ContactSegment } from '../../../shared/src/types';

/** Seen in your iOS or Android app (the mobile SDKs report the platform and app version). */
const isApp = (s?: { platform?: string; appVersion?: string }) => !!s?.appVersion || s?.platform === 'ios' || s?.platform === 'android';

/**
 * Contacts (the people who write in): a browsable list with search, filters and sorting, one contact's
 * full history, merging two records of the same person, deleting a contact, and CSV export.
 * Editing a contact's fields reuses PUT /api/customers/:id.
 */

type Row = ContactRow;

const SORTS = ['name', 'lastSeen', 'firstSeen', 'conversations', 'lastContacted', 'sessions'] as const;
type Sort = typeof SORTS[number];

const attributeDefs = async () => (await RepositoryFactory.getWorkspaceRepository().findById(getActiveWorkspaceId()))?.customerAttributes || [];
const savedSegments = async () => (await RepositoryFactory.getWorkspaceRepository().findById(getActiveWorkspaceId()))?.contactSegments || [];

async function buildRows(): Promise<Row[]> {
  const [customers, convs, companies] = await Promise.all([
    RepositoryFactory.getCustomerRepository().findAll(),
    RepositoryFactory.getConversationRepository().findAll(),
    companiesRepo.list(),
  ]);
  const companyName = new Map(companies.map(c => [c.id, c.name]));
  const stats = new Map<string, { n: number; open: number; last?: string }>();
  for (const c of convs) {
    if (c.kind === 'issue' || c.mergedInto) continue;
    const s = stats.get(c.customer.id) || { n: 0, open: 0 };
    s.n++;
    if (c.status === 'open' || c.status === 'waiting') s.open++;
    if (!s.last || c.updatedAt > s.last) s.last = c.updatedAt;
    stats.set(c.customer.id, s);
  }
  return customers
    .filter(c => c.id !== INTERNAL_CUSTOMER_ID)
    .map(c => {
      const s = stats.get(c.id);
      return {
        id: c.id, name: c.name, email: c.email || undefined, phone: c.phone || undefined, externalId: c.externalId,
        type: c.externalId ? 'user' as const : 'lead' as const,
        companyId: c.companyId, companyName: c.companyId ? companyName.get(c.companyId) : undefined,
        tags: c.tags || [], country: c.session?.country,
        browser: c.session?.browser, os: c.session?.os, platform: c.session?.platform, timezone: c.session?.timezone,
        // The phone or tablet model, only for people seen in your mobile apps (web contacts carry a placeholder)
        device: isApp(c.session) ? c.session?.device : undefined,
        appVersion: c.session?.appVersion, sdkVersion: c.session?.sdkVersion,
        sessions: c.session?.sessions || 0,
        firstSeen: c.session?.firstSeen, lastSeen: c.session?.lastSeen, lastContacted: s?.last,
        conversations: s?.n || 0, openConversations: s?.open || 0, blocked: c.blocked || undefined,
        attributes: c.attributes || {},
      };
    });
}

/**
 * The contacts a request asks for: a segment (built-in or saved) or a base, its filters plus "+ Add filter"
 * filters, and the quick search / tag / company / status filters. Throws a 400-worthy Error on bad input.
 */
async function selectRows(q: Record<string, any>): Promise<Row[]> {
  const defs = await attributeDefs();
  let base = 'everyone';
  let filters: ContactFilter[] = [];
  const segId = String(q.segment || '');
  if (segId) {
    const seg = BUILTIN_SEGMENTS.find(b => b.id === segId) || (await savedSegments()).find(x => x.id === segId);
    if (!seg) throw new BadRequest('That segment no longer exists');
    base = seg.base; filters = [...seg.filters];
  } else if ((BASES as readonly string[]).includes(q.base)) base = q.base;
  const extra = cleanFilters(q.filters, defs);
  if (extra.error) throw new BadRequest(extra.error);
  filters.push(...extra.value!);

  const search = String(q.search || '').trim().toLowerCase();
  const tag = String(q.tag || '');
  const company = String(q.companyId || '');
  const now = Date.now();
  return (await buildRows()).filter(r =>
    matchesAll(r, base, filters, defs, now) &&
    (!search || [r.name, r.email, r.phone, r.id, r.externalId, r.companyName].some(v => (v || '').toLowerCase().includes(search))) &&
    (!tag || r.tags.includes(tag)) &&
    (!company || (company === 'none' ? !r.companyId : r.companyId === company)) &&
    (q.status !== 'open' || r.openConversations > 0) &&
    (q.status !== 'blocked' || !!r.blocked));
}

class BadRequest extends Error {}
const fail = (res: Response, err: any) => res.status(err instanceof BadRequest ? 400 : 500).json({ error: err.message });

function sortRows(rows: Row[], q: Record<string, any>): Row[] {
  const sort: Sort = SORTS.includes(q.sort) ? q.sort : 'lastSeen';
  const asc = q.dir === 'asc';
  const key = (r: Row): string | number => (sort === 'name' ? (r.name || '').toLowerCase() : sort === 'conversations' || sort === 'sessions' ? r[sort] : (r[sort] || ''));
  return rows.sort((a, b) => {
    const ka = key(a), kb = key(b);
    const d = ka < kb ? -1 : ka > kb ? 1 : 0;
    return asc ? d : -d;
  });
}

/** GET /api/contacts?segment|base&filters(JSON)&search&tag&companyId&status=open|blocked&sort&dir&page&pageSize */
export async function listContacts(req: AuthenticatedRequest, res: Response) {
  try {
    const rows = sortRows(await selectRows(req.query), req.query);
    const pageSize = Math.min(200, Math.max(10, parseInt(String(req.query.pageSize || '50'), 10) || 50));
    const page = Math.max(0, parseInt(String(req.query.page || '0'), 10) || 0);
    return res.json({ total: rows.length, page, pageSize, rows: rows.slice(page * pageSize, page * pageSize + pageSize) });
  } catch (err: any) {
    return fail(res, err);
  }
}

// ── Segments ────────────────────────────────────────────────────────────────

/** GET /api/contacts/segments — the side panel: built-in and saved segments with how many contacts each has. */
export async function listSegments(_req: AuthenticatedRequest, res: Response) {
  try {
    const [rows, defs, saved] = await Promise.all([buildRows(), attributeDefs(), savedSegments()]);
    const now = Date.now();
    const count = (base: string, filters: ContactFilter[]) => rows.filter(r => matchesAll(r, base, filters, defs, now)).length;
    return res.json({
      everyone: rows.length,
      builtin: BUILTIN_SEGMENTS.map(b => ({ ...b, count: count(b.base, b.filters) })),
      saved: saved.map(x => ({ ...x, count: count(x.base, x.filters) })),
    });
  } catch (err: any) { return fail(res, err); }
}

function cleanSegment(body: any, defs: Parameters<typeof cleanFilters>[1]): { value?: Pick<ContactSegment, 'name' | 'base' | 'filters'>; error?: string } {
  const name = String(body?.name || '').trim();
  if (!name || name.length > 60) return { error: 'Give the segment a name of up to 60 characters' };
  const base = (BASES as readonly string[]).includes(body?.base) ? body.base : 'everyone';
  const f = cleanFilters(body?.filters ?? [], defs);
  if (f.error) return { error: f.error };
  return { value: { name, base, filters: f.value! } };
}

/** POST /api/contacts/segments { name, base, filters } — save the current view for the whole team. */
export async function createSegment(req: AuthenticatedRequest, res: Response) {
  try {
    const checked = cleanSegment(req.body, await attributeDefs());
    if (checked.error) return res.status(400).json({ error: checked.error });
    const saved = await savedSegments();
    if (saved.length >= 50) return res.status(400).json({ error: 'You can save at most 50 segments' });
    if (saved.some(x => x.name.toLowerCase() === checked.value!.name.toLowerCase()) || BUILTIN_SEGMENTS.some(b => b.name.toLowerCase() === checked.value!.name.toLowerCase())) {
      return res.status(400).json({ error: 'A segment with this name already exists' });
    }
    const seg: ContactSegment = { id: `seg_${crypto.randomBytes(6).toString('hex')}`, ...checked.value!, createdBy: req.user?.id, createdAt: new Date().toISOString() };
    await RepositoryFactory.getWorkspaceRepository().update(getActiveWorkspaceId(), { contactSegments: [...saved, seg] });
    await logAudit(req, 'contacts.segment', `Saved the contacts segment “${seg.name}”`);
    return res.status(201).json(seg);
  } catch (err: any) { return fail(res, err); }
}

/** PUT /api/contacts/segments/:id { name?, base?, filters? } */
export async function updateSegment(req: AuthenticatedRequest, res: Response) {
  try {
    const saved = await savedSegments();
    const cur = saved.find(x => x.id === req.params.id);
    if (!cur) return res.status(404).json({ error: 'Segment not found' });
    const checked = cleanSegment({ ...cur, ...req.body }, await attributeDefs());
    if (checked.error) return res.status(400).json({ error: checked.error });
    if (saved.some(x => x.id !== cur.id && x.name.toLowerCase() === checked.value!.name.toLowerCase())) return res.status(400).json({ error: 'A segment with this name already exists' });
    const next = { ...cur, ...checked.value! };
    await RepositoryFactory.getWorkspaceRepository().update(getActiveWorkspaceId(), { contactSegments: saved.map(x => (x.id === cur.id ? next : x)) });
    return res.json(next);
  } catch (err: any) { return fail(res, err); }
}

/** DELETE /api/contacts/segments/:id */
export async function deleteSegment(req: AuthenticatedRequest, res: Response) {
  try {
    const saved = await savedSegments();
    const cur = saved.find(x => x.id === req.params.id);
    if (!cur) return res.status(404).json({ error: 'Segment not found' });
    await RepositoryFactory.getWorkspaceRepository().update(getActiveWorkspaceId(), { contactSegments: saved.filter(x => x.id !== cur.id) });
    await logAudit(req, 'contacts.segment', `Deleted the contacts segment “${cur.name}”`);
    return res.json({ deleted: true });
  } catch (err: any) { return fail(res, err); }
}

// ── Bulk actions ────────────────────────────────────────────────────────────

const BULK_TAG_MAX = 5000, BULK_MESSAGE_MAX = 500;

/**
 * POST /api/contacts/bulk { ids?: string[] | query?: {segment, base, filters, search, tag, companyId, status},
 *   action: 'addTag' | 'removeTag' | 'message', tag?, message? }
 * "message" starts a new conversation with each contact (they see it in the Messenger). Blocked contacts are skipped.
 */
export async function bulkContacts(req: AuthenticatedRequest, res: Response) {
  const { action, ids, query } = req.body || {};
  if (!['addTag', 'removeTag', 'message'].includes(action)) return res.status(400).json({ error: 'Unknown action' });
  try {
    let targets: Row[];
    if (Array.isArray(ids)) {
      const want = new Set(ids.filter((x: unknown) => typeof x === 'string'));
      targets = (await buildRows()).filter(r => want.has(r.id));
    } else if (query && typeof query === 'object') {
      targets = await selectRows(query);
    } else return res.status(400).json({ error: 'Choose the contacts' });
    if (!targets.length) return res.status(400).json({ error: 'No contacts match' });

    const custRepo = RepositoryFactory.getCustomerRepository();
    if (action === 'addTag' || action === 'removeTag') {
      if (targets.length > BULK_TAG_MAX) return res.status(400).json({ error: `Tag at most ${BULK_TAG_MAX} contacts at once` });
      const tag = String(req.body.tag || '').trim();
      const known = (await RepositoryFactory.getTagRepository().findAll()).find((t: any) => t.name === tag);
      if (!known) return res.status(400).json({ error: 'Choose an existing tag' });
      let changed = 0;
      for (const r of targets) {
        const has = r.tags.includes(tag);
        if (action === 'addTag' ? has : !has) continue;
        const updated = await custRepo.update(r.id, { tags: action === 'addTag' ? [...r.tags, tag] : r.tags.filter(t => t !== tag) });
        if (updated) changed++;
      }
      await logAudit(req, 'contacts.bulk_tag', `${action === 'addTag' ? 'Tagged' : 'Untagged'} ${changed} contact${changed === 1 ? '' : 's'} ${action === 'addTag' ? 'with' : 'from'} “${tag}”`);
      return res.json({ matched: targets.length, changed });
    }

    // New message: one new conversation per contact, from this teammate
    const content = String(req.body.message || '').trim();
    if (!content || content.length > 5000) return res.status(400).json({ error: 'Write a message of up to 5,000 characters' });
    if (targets.length > BULK_MESSAGE_MAX) return res.status(400).json({ error: `Message at most ${BULK_MESSAGE_MAX} contacts at once. Narrow the segment with a filter.` });
    const me = req.user ? await RepositoryFactory.getUserRepository().findById(req.user.id) : null;
    if (!me) return res.status(401).json({ error: 'Unauthenticated' });
    const convRepo = RepositoryFactory.getConversationRepository();
    const msgRepo = RepositoryFactory.getMessageRepository();
    const actor = await getActor(req);
    let sent = 0, skipped = 0;
    for (const r of targets) {
      const customer = await custRepo.findById(r.id);
      if (!customer || customer.blocked) { skipped++; continue; }
      const conv = await convRepo.create({
        customer, status: 'open', priority: 'none', category: 'general', unreadCountAgent: 0, unreadCountCustomer: 1,
        assignedAgentId: me.id, kind: 'conversation', createdByAgentId: me.id, sharing: 'shared',
        lastMessageSnippet: plainText(content).slice(0, 200), customerSnippet: plainText(content).slice(0, 200),
      } as any);
      const msg = await msgRepo.create({
        conversationId: conv.id,
        sender: { type: 'agent', id: me.id, name: me.name, ...(me.avatar ? { avatar: me.avatar } : {}) },
        content, attachments: [], isInternalNote: false, seen: false, delivered: true, reactions: [],
      });
      await recordEvent(conv.id, 'tickets', `${actor?.name || 'A teammate'} sent this message to ${targets.length} contacts from Contacts`, actor, { field: 'created', kind: 'conversation', bulk: true });
      SocketService.broadcastMessageNew(msg);
      SocketService.broadcastConversationNew((await convRepo.findById(conv.id)) || conv);
      sent++;
    }
    await logAudit(req, 'contacts.bulk_message', `Messaged ${sent} contact${sent === 1 ? '' : 's'} from Contacts`);
    return res.json({ matched: targets.length, sent, skipped });
  } catch (err: any) {
    return fail(res, err);
  }
}

/** GET /api/contacts/export.csv — same filters as the list, every matching contact. */
export async function exportContacts(req: AuthenticatedRequest, res: Response) {
  try {
    const rows = sortRows(await selectRows(req.query), req.query);
    const csv = toCsv(
      ['User ID', 'External ID', 'Type', 'Name', 'Email', 'Phone', 'Company', 'Tags', 'Country', 'Browser', 'OS', 'Sessions', 'First seen', 'Last seen', 'Conversations', 'Open', 'Blocked'],
      rows.map(r => [r.id, r.externalId || '', r.type, r.name, r.email || '', r.phone || '', r.companyName || '', r.tags.join('; '), r.country || '',
        r.browser || '', r.os || '', r.sessions, r.firstSeen || '', r.lastSeen || '', r.conversations, r.openConversations, r.blocked ? 'yes' : '']),
    );
    await logAudit(req, 'data.contacts_exported', `Exported ${rows.length} contact${rows.length === 1 ? '' : 's'}`);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="contacts-${new Date().toISOString().slice(0, 10)}.csv"`);
    return res.send(csv);
  } catch (err: any) {
    return fail(res, err);
  }
}

/** GET /api/contacts/:id — the person, their company, every conversation, and recent pages they wrote from. */
export async function getContact(req: AuthenticatedRequest, res: Response) {
  try {
    const customer = await RepositoryFactory.getCustomerRepository().findById(req.params.id);
    if (!customer || customer.id === INTERNAL_CUSTOMER_ID) return res.status(404).json({ error: 'Contact not found' });
    const company = customer.companyId ? await companiesRepo.get(customer.companyId) : null;
    const convs = (await RepositoryFactory.getConversationRepository().findAll())
      .filter(c => c.customer.id === customer.id)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const msgRepo = RepositoryFactory.getMessageRepository();
    const pages = new Map<string, string>();
    for (const c of convs.slice(0, 30)) {
      for (const m of await msgRepo.findByConversationId(c.id, 500)) {
        const raw = m.sender.type === 'customer' ? m.metadata?.sourceUrl : undefined;
        // Older messages stored the Messenger's own address instead of the customer's page
        const url = raw && !/\/messenger\/[^/?#]+\/?([?#].*)?$/.test(raw) ? raw : undefined;
        if (url && (!pages.has(url) || pages.get(url)! < m.createdAt)) pages.set(url, m.createdAt);
      }
    }
    return res.json({
      customer,
      company,
      conversations: convs.map(c => ({
        id: c.id, ticketNumber: c.ticketNumber, kind: c.kind || 'conversation', title: c.title, status: c.status,
        channel: c.channel, snippet: c.lastMessageSnippet, createdAt: c.createdAt, updatedAt: c.updatedAt,
        mergedInto: c.mergedInto ? true : undefined, rating: c.rating?.score,
      })),
      pageViews: [...pages.entries()].map(([url, at]) => ({ url, at })).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 15),
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
}

/**
 * DELETE /api/contacts/:id (admins) — deletes the person and every conversation they had, with its
 * messages. Can't be undone; recorded in the audit log.
 */
export async function deleteContact(req: AuthenticatedRequest, res: Response) {
  try {
    const custRepo = RepositoryFactory.getCustomerRepository();
    const convRepo = RepositoryFactory.getConversationRepository();
    const msgRepo = RepositoryFactory.getMessageRepository();
    const customer = await custRepo.findById(req.params.id);
    if (!customer || customer.id === INTERNAL_CUSTOMER_ID) return res.status(404).json({ error: 'Contact not found' });
    const convs = (await convRepo.findAll()).filter(c => c.customer.id === customer.id);
    const gone = new Set(convs.map(c => c.id));
    for (const c of convs) {
      await msgRepo.deleteByConversationId(c.id);
      await convRepo.delete(c.id);
      SocketService.broadcastConversationDeleted(c.id, customer.id);
    }
    // Other conversations merged into one of these would point at nothing: un-merge them
    for (const c of await convRepo.findAll()) {
      if (c.mergedInto && gone.has((c.mergedInto as any).id)) await convRepo.update(c.id, { mergedInto: null } as any, { touch: false });
    }
    await (await import('../services/sideConversations')).deleteSideConversationsFor(gone);
    await custRepo.delete(customer.id);
    await logAudit(req, 'data.contact_deleted', `Deleted contact ${customer.name}${customer.email ? ` (${customer.email})` : ''} and ${convs.length} conversation${convs.length === 1 ? '' : 's'}`,
      { target: customer.id, details: { conversations: convs.length } });
    return res.json({ deleted: true, conversations: convs.length });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
}

/**
 * POST /api/contacts/merge { primaryId, secondaryId } — the same person known twice (e.g. once from email,
 * once from the Messenger). The secondary's conversations move to the primary; empty fields on the primary
 * are filled from the secondary; tags, notes and attributes are combined (the primary's values win); the
 * secondary record is removed.
 */
export async function mergeContacts(req: AuthenticatedRequest, res: Response) {
  const { primaryId, secondaryId } = req.body || {};
  if (!primaryId || !secondaryId || primaryId === secondaryId) return res.status(400).json({ error: 'Pick two different contacts' });
  try {
    const custRepo = RepositoryFactory.getCustomerRepository();
    const convRepo = RepositoryFactory.getConversationRepository();
    const [primary, secondary] = await Promise.all([custRepo.findById(primaryId), custRepo.findById(secondaryId)]);
    if (!primary || !secondary || [primary.id, secondary.id].includes(INTERNAL_CUSTOMER_ID)) return res.status(404).json({ error: 'Contact not found' });
    if (primary.externalId && secondary.externalId && primary.externalId !== secondary.externalId) {
      return res.status(400).json({ error: 'Both contacts have a different user ID from your own system, so they are different people' });
    }

    const earliest = (a?: string, b?: string) => (!a ? b : !b ? a : a < b ? a : b);
    const latest = (a?: string, b?: string) => (!a ? b : !b ? a : a > b ? a : b);
    const merged: Partial<Customer> = {
      name: primary.name && !/^(Guest|User |Unknown)/i.test(primary.name) ? primary.name : (secondary.name || primary.name),
      email: primary.email || secondary.email,
      phone: primary.phone || secondary.phone,
      externalId: primary.externalId || secondary.externalId,
      companyId: primary.companyId || secondary.companyId,
      tags: Array.from(new Set([...(primary.tags || []), ...(secondary.tags || [])])),
      notes: [...(primary.notes || []), ...(secondary.notes || [])],
      attributes: { ...(secondary.attributes || {}), ...(primary.attributes || {}) },
      blocked: primary.blocked || secondary.blocked || undefined,
      session: {
        ...secondary.session, ...primary.session,
        firstSeen: earliest(primary.session?.firstSeen, secondary.session?.firstSeen),
        lastSeen: latest(primary.session?.lastSeen, secondary.session?.lastSeen),
        totalConversations: (primary.session?.totalConversations || 0) + (secondary.session?.totalConversations || 0),
      },
    };
    // The external ID moves to the primary: take it off the secondary first so lookups never find two records
    if (secondary.externalId && !primary.externalId) await custRepo.update(secondary.id, { externalId: null } as any);
    const updated = await custRepo.update(primary.id, merged);
    if (!updated) return res.status(404).json({ error: 'Contact not found' });

    const actor = await getActor(req);
    const moved: Conversation[] = [];
    for (const c of (await convRepo.findAll()).filter(c => c.customer.id === secondary.id)) {
      const after = await convRepo.update(c.id, { customer: updated }, { touch: false });
      if (after) {
        moved.push(after);
        SocketService.broadcastConversationUpdate(after);
        await recordEvent(c.id, 'attributes', `${actor?.name || 'A teammate'} merged contact ${secondary.name} into ${updated.name}`, actor,
          { field: 'customerMerged', from: secondary.id, to: updated.id });
      }
    }
    // The primary's own conversations show the updated profile too
    for (const c of (await convRepo.findAll()).filter(c => c.customer.id === updated.id && !moved.some(m => m.id === c.id))) {
      SocketService.broadcastConversationUpdate({ ...c, customer: updated });
    }
    await custRepo.delete(secondary.id);
    await logAudit(req, 'data.contacts_merged', `Merged contact ${secondary.name} into ${updated.name}`,
      { target: updated.id, details: { from: secondary.id, conversations: moved.length } });
    return res.json({ customer: updated, movedConversations: moved.length });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
}
