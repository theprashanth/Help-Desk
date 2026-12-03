import { Response } from 'express';
import { AuthenticatedRequest } from '../middleware/auth';
import { RepositoryFactory } from '../repositories/factory';
import { RecordRepository, StoredRecord } from '../repositories/records';
import { logAudit } from '../services/audit';
import { CarouselScreen, ChecklistTask, TourStep, Customer, OutboundMessage, OutboundPlatform, SurveyAnswer, SurveyQuestion } from '../../../shared/src/types';

/**
 * Proactive messages (Settings › Outbound): chat messages that pop up from the Messenger launcher,
 * and banners across the top of the page, shown to people matching an audience (page URL, leads
 * vs users, a custom attribute). Each person gets a "once" message only once; dismissing hides it.
 */
export const outboundRepo = new RecordRepository<OutboundMessage>('outbound_messages', 'out');
type Receipt = StoredRecord & { messageId: string; customerId: string; openedAt?: string; dismissedAt?: string; repliedAt?: string; conversationId?: string };
export const receiptsRepo = new RecordRepository<Receipt>('outbound_receipts', 'orc');
/** A person's answers to a survey, saved as they go (completedAt once they reach the end). */
type SurveyResponse = StoredRecord & { messageId: string; customerId: string; answers: Record<string, SurveyAnswer>; completedAt?: string };
export const surveyResponsesRepo = new RecordRepository<SurveyResponse>('survey_responses', 'srv');
/** A person's finished checklist tasks (click tasks they marked; event tasks are read from their events too). */
type ChecklistProgress = StoredRecord & { messageId: string; customerId: string; done: string[]; completedAt?: string };
export const checklistProgressRepo = new RecordRepository<ChecklistProgress>('checklist_progress', 'chk');

const OPS = ['contains', 'equals', 'starts_with'];
const KINDS = ['chat', 'banner', 'push', 'carousel', 'survey', 'checklist', 'tour'];
const QUESTION_TYPES: SurveyQuestion['type'][] = ['rating', 'nps', 'emoji', 'choice', 'text'];
const PLATFORMS: OutboundPlatform[] = ['web', 'ios', 'android'];
/** Push notifications and carousels only exist in the apps. */
const APP_ONLY = (kind: string) => kind === 'push' || kind === 'carousel';

/** Where a message shows. Messages made before the apps could show them have no list: website only. */
export function platformsOf(m: Pick<OutboundMessage, 'kind' | 'audience'>): OutboundPlatform[] {
  if (m.kind === 'tour') return ['web']; // tours point at a website's own page
  const list = m.audience?.platforms?.length ? m.audience.platforms : (APP_ONLY(m.kind) ? ['ios', 'android'] as OutboundPlatform[] : ['web'] as OutboundPlatform[]);
  return APP_ONLY(m.kind) ? list.filter(p => p !== 'web') : list;
}

/** A web link, or (where the app opens it) the app's own deep link such as myapp://orders. Never javascript: and friends. */
function linkOk(url: string, allowApp: boolean): boolean {
  if (/^https?:\/\/\S+$/i.test(url)) return true;
  if (!allowApp) return false;
  const scheme = url.match(/^([a-z][a-z0-9+.-]*):\/\/\S+$/i)?.[1]?.toLowerCase();
  return !!scheme && !['javascript', 'data', 'file', 'vbscript', 'about', 'blob'].includes(scheme);
}
/** Carousel pictures: an https image, or one uploaded here (/uploads/…). */
const imageOk = (url: string) => /^https:\/\/\S+$/i.test(url) || /^(https?:\/\/[^\s/]+)?\/uploads\/[\w.\-]+$/i.test(url);

function cleanScreens(raw: unknown): { screens?: CarouselScreen[]; error?: string } {
  if (!Array.isArray(raw) || raw.length === 0) return { error: 'A carousel needs at least one screen' };
  if (raw.length > 5) return { error: 'A carousel can have up to 5 screens' };
  const screens: CarouselScreen[] = [];
  for (const [i, x] of raw.entries()) {
    const n = i + 1;
    const title = String(x?.title ?? '').trim();
    const body = String(x?.body ?? '').trim();
    if (!title) return { error: `Screen ${n} needs a title` };
    if (title.length > 80) return { error: `Screen ${n}: titles can be up to 80 characters` };
    if (body.length > 600) return { error: `Screen ${n}: text can be up to 600 characters` };
    const imageUrl = String(x?.imageUrl ?? '').trim();
    if (imageUrl && !imageOk(imageUrl)) return { error: `Screen ${n}: the picture must be an https link or an upload` };
    let button: CarouselScreen['button'];
    const label = String(x?.button?.label ?? '').trim();
    const url = String(x?.button?.url ?? '').trim();
    if (label || url) {
      if (!label) return { error: `Screen ${n}: the button needs a label` };
      if (label.length > 30) return { error: `Screen ${n}: button labels can be up to 30 characters` };
      if (url && !linkOk(url, true)) return { error: `Screen ${n}: the button's link must start with https:// or your app's scheme (myapp://)` };
      button = { label, ...(url ? { url } : {}) };
    }
    screens.push({ title, body, ...(imageUrl ? { imageUrl } : {}), ...(button ? { button } : {}) });
  }
  return { screens };
}

function cleanQuestions(raw: unknown): { questions?: SurveyQuestion[]; error?: string } {
  if (!Array.isArray(raw) || raw.length === 0) return { error: 'A survey needs at least one question' };
  if (raw.length > 10) return { error: 'A survey can have up to 10 questions' };
  const questions: SurveyQuestion[] = [];
  const seen = new Set<string>();
  for (const [i, x] of raw.entries()) {
    const n = i + 1;
    const type = x?.type;
    if (!QUESTION_TYPES.includes(type)) return { error: `Question ${n}: choose a type` };
    const prompt = String(x?.prompt ?? '').trim();
    if (!prompt) return { error: `Question ${n} needs a question` };
    if (prompt.length > 200) return { error: `Question ${n}: questions can be up to 200 characters` };
    // Keep the id a question had, so answers already given stay with it; new questions get one
    let id = typeof x?.id === 'string' && /^[\w-]{1,40}$/.test(x.id) ? x.id : '';
    if (!id || seen.has(id)) id = `q_${Math.random().toString(36).slice(2, 10)}`;
    seen.add(id);
    const q: SurveyQuestion = { id, type, prompt, ...(x?.required ? { required: true } : {}) };
    if (type === 'choice') {
      const options = Array.isArray(x?.options) ? x.options.map((o: unknown) => String(o ?? '').trim()).filter(Boolean) : [];
      if (options.length < 2) return { error: `Question ${n}: add at least two options` };
      if (options.length > 8) return { error: `Question ${n}: up to 8 options` };
      if (options.some((o: string) => o.length > 80)) return { error: `Question ${n}: options can be up to 80 characters` };
      if (new Set(options.map((o: string) => o.toLowerCase())).size !== options.length) return { error: `Question ${n}: options must be different` };
      q.options = options;
      if (x?.multiple) q.multiple = true;
    }
    questions.push(q);
  }
  return { questions };
}

function cleanSteps(raw: unknown): { steps?: TourStep[]; error?: string } {
  if (!Array.isArray(raw) || raw.length === 0) return { error: 'A tour needs at least one step' };
  if (raw.length > 8) return { error: 'A tour can have up to 8 steps' };
  const steps: TourStep[] = [];
  const ids = new Set<string>();
  for (const [i, x] of raw.entries()) {
    const title = String(x?.title ?? '').trim();
    if (!title) return { error: `Step ${i + 1} needs a title` };
    if (title.length > 80) return { error: `Step ${i + 1}: the title can be up to 80 characters` };
    const body = String(x?.body ?? '').trim();
    if (body.length > 300) return { error: `Step ${i + 1}: the text can be up to 300 characters` };
    const selector = String(x?.selector ?? '').trim();
    if (selector.length > 300) return { error: `Step ${i + 1}: the element is too long a selector` };
    let id = typeof x?.id === 'string' && /^[\w-]{1,40}$/.test(x.id) ? x.id : `s_${Math.random().toString(36).slice(2, 10)}`;
    while (ids.has(id)) id = `s_${Math.random().toString(36).slice(2, 10)}`;
    ids.add(id);
    steps.push({ id, title, ...(body ? { body } : {}), ...(selector ? { selector } : {}) });
  }
  return { steps };
}

const EVENT_NAME = /^[\w .:/-]{1,60}$/;
function cleanTasks(raw: unknown, allowApp: boolean): { tasks?: ChecklistTask[]; error?: string } {
  if (!Array.isArray(raw) || raw.length === 0) return { error: 'A checklist needs at least one task' };
  if (raw.length > 10) return { error: 'A checklist can have up to 10 tasks' };
  const tasks: ChecklistTask[] = [];
  const ids = new Set<string>();
  for (const [i, t] of raw.entries()) {
    const title = String(t?.title ?? '').trim();
    if (!title) return { error: `Task ${i + 1} needs a title` };
    if (title.length > 80) return { error: `Task ${i + 1}: the title can be up to 80 characters` };
    const body = String(t?.body ?? '').trim();
    if (body.length > 300) return { error: `Task ${i + 1}: the description can be up to 300 characters` };
    let id = typeof t?.id === 'string' && /^[\w-]{1,40}$/.test(t.id) ? t.id : `t_${Math.random().toString(36).slice(2, 10)}`;
    while (ids.has(id)) id = `t_${Math.random().toString(36).slice(2, 10)}`;
    ids.add(id);
    const url = String(t?.action?.url ?? '').trim();
    const label = String(t?.action?.label ?? '').trim().slice(0, 30);
    if (url && !linkOk(url, allowApp)) return { error: `Task ${i + 1}: the button needs a web link${allowApp ? ' or an app link (myapp://…)' : ''}` };
    if (url && !label) return { error: `Task ${i + 1}: give the button a label` };
    const doneWhen = t?.doneWhen === 'event' ? 'event' : 'click';
    const event = String(t?.event ?? '').trim();
    if (doneWhen === 'event' && !EVENT_NAME.test(event)) return { error: `Task ${i + 1}: name the event that completes it (letters, numbers, spaces and _ . : / -)` };
    tasks.push({ id, title, ...(body ? { body } : {}), ...(url ? { action: { label, url } } : {}), doneWhen, ...(doneWhen === 'event' ? { event } : {}) });
  }
  return { tasks };
}

/** Check one answer against its question; undefined = not a valid answer. */
function cleanAnswer(q: SurveyQuestion, v: unknown): SurveyAnswer | undefined {
  if (q.type === 'rating' || q.type === 'emoji') return Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 5 ? v as number : undefined;
  if (q.type === 'nps') return Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 10 ? v as number : undefined;
  if (q.type === 'text') { const t = typeof v === 'string' ? v.trim().slice(0, 2000) : ''; return t || undefined; }
  const picked = (Array.isArray(v) ? v : [v]).filter((o): o is string => typeof o === 'string' && !!q.options?.includes(o));
  const unique = Array.from(new Set(picked));
  if (!unique.length || (!q.multiple && unique.length > 1)) return undefined;
  return unique;
}

async function clean(b: any, cur?: OutboundMessage): Promise<{ value?: Omit<OutboundMessage, 'id'>; error?: string }> {
  const name = b.name !== undefined ? String(b.name).trim() : cur?.name;
  if (!name) return { error: 'Give the message a name' };
  const kind = b.kind ?? cur?.kind ?? 'chat';
  if (!KINDS.includes(kind)) return { error: 'kind must be chat, banner, push or carousel' };
  const body = b.body !== undefined ? String(b.body).trim() : cur?.body || '';
  if (kind !== 'carousel' && kind !== 'survey' && kind !== 'checklist' && kind !== 'tour' && !body) return { error: 'Write the message' };
  const maxBody = kind === 'banner' ? 300 : kind === 'push' ? 240 : kind === 'survey' || kind === 'checklist' ? 500 : 2000;
  if (body.length > maxBody) return { error: kind === 'banner' ? 'Banners can be up to 300 characters' : kind === 'push' ? 'Push notifications can be up to 240 characters' : kind === 'survey' || kind === 'checklist' ? 'The intro can be up to 500 characters' : 'Messages can be up to 2000 characters' };
  const title = b.title !== undefined ? String(b.title || '').trim() : cur?.title || '';
  if (title.length > 60) return { error: 'Titles can be up to 60 characters' };
  let senderId = b.senderId !== undefined ? b.senderId || undefined : cur?.senderId;
  if (kind === 'chat' && senderId && !(await RepositoryFactory.getUserRepository().findById(senderId))) return { error: 'That teammate no longer exists' };
  let link = b.link !== undefined ? b.link : cur?.link;
  if (link) {
    const label = String(link.label || '').trim().slice(0, 40);
    const url = String(link.url || '').trim();
    if (kind === 'push') {
      if (!url) link = undefined;
      else if (!linkOk(url, true)) return { error: 'The link must start with https:// or your app\'s scheme (myapp://)' };
      else link = { label: '', url };
    } else if (!label && !url) link = undefined;
    else if (!label || !linkOk(url, platformsOf({ kind, audience: b.audience ?? cur?.audience ?? { people: 'everyone' } }).every(p => p !== 'web'))) return { error: 'A button needs a label and a link starting with https://' };
    else link = { label, url };
  }
  let screens: CarouselScreen[] | undefined;
  if (kind === 'carousel') {
    const r = cleanScreens(b.screens !== undefined ? b.screens : cur?.screens);
    if (r.error) return { error: r.error };
    screens = r.screens;
  }
  let questions: SurveyQuestion[] | undefined;
  let thanks: string | undefined;
  if (kind === 'survey') {
    const r = cleanQuestions(b.questions !== undefined ? b.questions : cur?.questions);
    if (r.error) return { error: r.error };
    questions = r.questions;
    thanks = String(b.thanks !== undefined ? b.thanks ?? '' : cur?.thanks ?? '').trim();
    if (thanks.length > 200) return { error: 'The thank-you message can be up to 200 characters' };
  }
  let steps: TourStep[] | undefined;
  if (kind === 'tour') {
    const r = cleanSteps(b.steps !== undefined ? b.steps : cur?.steps);
    if (r.error) return { error: r.error };
    steps = r.steps;
  }
  let tasks: ChecklistTask[] | undefined;
  if (kind === 'checklist') {
    if (!title) return { error: 'Give the checklist a title' };
    const r = cleanTasks(b.tasks !== undefined ? b.tasks : cur?.tasks, true);
    if (r.error) return { error: r.error };
    tasks = r.tasks;
  }
  const a = b.audience ?? cur?.audience ?? { people: 'everyone' };
  if (!['everyone', 'leads', 'users'].includes(a.people)) return { error: 'Audience must be everyone, leads or users' };
  let platforms: OutboundPlatform[] | undefined;
  if (a.platforms !== undefined) {
    if (!Array.isArray(a.platforms) || a.platforms.some((p: unknown) => !PLATFORMS.includes(p as OutboundPlatform))) return { error: 'Show on must be web, ios and/or android' };
    platforms = PLATFORMS.filter(p => a.platforms.includes(p));
    if (APP_ONLY(kind) && platforms.includes('web')) return { error: `${kind === 'push' ? 'Push notifications' : 'Carousels'} only show in the iOS and Android apps` };
    if (!platforms.length) return { error: 'Choose where the message shows' };
  }
  const shown = platformsOf({ kind, audience: { people: a.people, platforms } });
  let pageUrl = shown.includes('web') && a.pageUrl && String(a.pageUrl.value || '').trim() ? { op: a.pageUrl.op, value: String(a.pageUrl.value).trim().slice(0, 300) } : undefined;
  if (pageUrl && !OPS.includes(pageUrl.op)) return { error: 'Page rule must be contains, equals or starts_with' };
  const attribute = a.attribute && String(a.attribute.key || '').trim() ? { key: String(a.attribute.key).trim(), value: String(a.attribute.value ?? '').trim() } : undefined;
  if (attribute) {
    const defs = (await RepositoryFactory.getWorkspaceRepository().findById((await import('../context/tenant.context')).getActiveWorkspaceId()))?.customerAttributes || [];
    if (!defs.some(d => d.key === attribute.key)) return { error: 'Unknown attribute in the audience' };
  }
  // Push notifications go out once; a carousel or survey shows once per person (a checklist stays until done)
  const frequency = APP_ONLY(kind) || kind === 'survey' || kind === 'checklist' || kind === 'tour' ? 'once' : b.frequency ?? cur?.frequency ?? 'once';
  if (!['once', 'every_page'].includes(frequency)) return { error: 'frequency must be once or every_page' };
  const state = b.state ?? cur?.state ?? 'paused';
  if (!['live', 'paused'].includes(state)) return { error: 'state must be live or paused' };
  return {
    value: {
      name: name.slice(0, 80), kind, body, ...((kind === 'push' || kind === 'survey' || kind === 'checklist') && title ? { title } : {}),
      ...(kind === 'chat' && senderId ? { senderId } : {}),
      ...((kind === 'banner' || kind === 'push') && link ? { link } : {}),
      ...(kind === 'banner' ? { bannerStyle: (b.bannerStyle ?? cur?.bannerStyle) === 'promo' ? 'promo' as const : 'info' as const } : {}),
      ...(screens ? { screens } : {}),
      ...(questions ? { questions, ...(thanks ? { thanks } : {}) } : {}),
      ...(tasks ? { tasks } : {}),
      ...(steps ? { steps } : {}),
      audience: { people: a.people, ...(platforms ? { platforms } : cur?.audience?.platforms && cur.kind === kind ? { platforms: cur.audience.platforms } : {}), ...(pageUrl ? { pageUrl } : {}), ...(attribute ? { attribute } : {}) },
      frequency, state, ...(cur?.sentAt ? { sentAt: cur.sentAt } : {}),
      stats: cur?.stats || { sent: 0, opened: 0, replied: 0, dismissed: 0 },
    },
  };
}

export async function listOutbound(_req: AuthenticatedRequest, res: Response) {
  return res.json((await outboundRepo.list()).sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || '')));
}
export async function createOutbound(req: AuthenticatedRequest, res: Response) {
  const { value, error } = await clean(req.body || {});
  if (error || !value) return res.status(400).json({ error });
  const m = await outboundRepo.create(value);
  await logAudit(req, 'outbound.created', `Created the ${m.kind} message “${m.name}”${m.state === 'live' ? ' (live)' : ''}`, { target: m.name });
  return res.status(201).json(await sendIfPushGoesLive(req, m));
}
export async function updateOutbound(req: AuthenticatedRequest, res: Response) {
  const cur = await outboundRepo.get(req.params.id);
  if (!cur) return res.status(404).json({ error: 'Message not found' });
  const { value, error } = await clean(req.body || {}, cur);
  if (error || !value) return res.status(400).json({ error });
  const m = await outboundRepo.update(cur.id, value);
  if (cur.state !== value.state) await logAudit(req, 'outbound.state', `${value.state === 'live' ? 'Set live' : 'Paused'} the message “${value.name}”`, { target: value.name });
  return res.json(m ? await sendIfPushGoesLive(req, m) : m);
}
export async function deleteOutbound(req: AuthenticatedRequest, res: Response) {
  const cur = await outboundRepo.get(req.params.id);
  if (!cur) return res.status(404).json({ error: 'Message not found' });
  await outboundRepo.delete(cur.id);
  // A survey's answers go with it
  for (const x of (await surveyResponsesRepo.list()).filter(x => x.messageId === cur.id)) await surveyResponsesRepo.delete(x.id);
  for (const x of (await checklistProgressRepo.list()).filter(x => x.messageId === cur.id)) await checklistProgressRepo.delete(x.id);
  await logAudit(req, 'outbound.deleted', `Deleted the message “${cur.name}”`, { target: cur.name });
  return res.json({ success: true });
}

// ── Messenger (public) ────────────────────────────────────────────────────

function pageMatches(rule: OutboundMessage['audience']['pageUrl'], url: string): boolean {
  if (!rule) return true;
  const u = url.toLowerCase(), v = rule.value.toLowerCase();
  // Match with or without the protocol, so "example.com/pricing" works
  const bare = u.replace(/^https?:\/\//, '');
  if (rule.op === 'equals') return u === v || bare === v.replace(/^https?:\/\//, '') || bare.replace(/\/$/, '') === v.replace(/^https?:\/\//, '').replace(/\/$/, '');
  if (rule.op === 'starts_with') return u.startsWith(v) || bare.startsWith(v.replace(/^https?:\/\//, ''));
  return u.includes(v);
}

/** Does this person fit the audience? `url` is the website page; the apps have none (page rules are website-only). */
function audienceMatches(m: OutboundMessage, customer: Customer | null, platform: OutboundPlatform, url: string): boolean {
  if (!platformsOf(m).includes(platform)) return false;
  const isUser = !!(customer?.email || customer?.externalId);
  if (m.audience.people === 'users' && !isUser) return false;
  if (m.audience.people === 'leads' && isUser) return false;
  if (platform === 'web' && !pageMatches(m.audience.pageUrl, url)) return false;
  if (m.audience.attribute) {
    const v = customer?.attributes?.[m.audience.attribute.key];
    if (v === undefined || String(v).toLowerCase() !== m.audience.attribute.value.toLowerCase()) return false;
  }
  return true;
}

async function bumpStat(id: string, key: keyof NonNullable<OutboundMessage['stats']>) {
  const m = await outboundRepo.get(id);
  if (!m) return;
  const stats = { sent: 0, opened: 0, replied: 0, dismissed: 0, ...(m.stats || {}) };
  stats[key]++;
  await outboundRepo.update(id, { stats });
}

/**
 * POST /api/messenger/outbound { customerId, url, platform? } → the live messages this person should see now.
 * platform: 'web' (default, the website Messenger), 'ios' or 'android' (the SDKs, which also get carousels).
 */
export async function matchOutbound(req: AuthenticatedRequest, res: Response) {
  const customerId = typeof req.body?.customerId === 'string' ? req.body.customerId.slice(0, 100) : '';
  const url = typeof req.body?.url === 'string' ? req.body.url.slice(0, 2000) : '';
  const platform: OutboundPlatform = req.body?.platform === 'ios' || req.body?.platform === 'android' ? req.body.platform : 'web';
  if (!customerId) return res.json([]);
  // Push notifications are sent, never fetched; carousels only show in the apps
  const live = (await outboundRepo.list()).filter(m => m.state === 'live' && m.kind !== 'push' && (m.kind !== 'carousel' || platform !== 'web'));
  if (!live.length) return res.json([]);
  const customer = await RepositoryFactory.getCustomerRepository().findById(customerId);
  if (customer?.blocked) return res.json([]);
  const mine = (await receiptsRepo.list()).filter(r => r.customerId === customerId);
  const out = [];
  for (const m of live) {
    if (!audienceMatches(m, customer, platform, url)) continue;
    const r = mine.find(x => x.messageId === m.id);
    // A finished checklist stays a day ("All done!"), then goes
    if (r?.dismissedAt || (r?.repliedAt && !(m.kind === 'checklist' && Date.now() - Date.parse(r.repliedAt) < 86_400_000))) continue;
    // A checklist stays on the Messenger home until every task is done (repliedAt) or it's dismissed
    if (r && m.kind !== 'checklist' && m.frequency === 'once' && (m.kind === 'chat' ? r.openedAt : true)) continue;
    if (!r) { await receiptsRepo.create({ messageId: m.id, customerId }); await bumpStat(m.id, 'sent'); }
    const sender = m.senderId ? await RepositoryFactory.getUserRepository().findById(m.senderId) : null;
    out.push({
      id: m.id, kind: m.kind, body: m.body, link: m.link, bannerStyle: m.bannerStyle || 'info',
      sender: sender ? { name: sender.name, avatar: sender.avatar } : null,
      ...(m.kind === 'carousel' ? { screens: m.screens || [] } : {}),
      ...(m.kind === 'survey' ? { title: m.title || '', questions: m.questions || [], thanks: m.thanks || '' } : {}),
      ...(m.kind === 'tour' ? { steps: m.steps || [] } : {}),
      ...(m.kind === 'checklist' ? { title: m.title || '', tasks: await checklistFor(m, customerId, customer) } : {}),
    });
  }
  return res.json(out.slice(0, 3));
}

/** POST /api/messenger/outbound/:id/event { customerId, event: 'opened' | 'dismissed' | 'completed' (a tour's last step) } */
export async function outboundEvent(req: AuthenticatedRequest, res: Response) {
  const customerId = String(req.body?.customerId || '');
  const event = req.body?.event;
  if (!customerId || !['opened', 'dismissed', 'completed'].includes(event)) return res.status(400).json({ error: 'customerId and event are required' });
  const r = (await receiptsRepo.list()).find(x => x.messageId === req.params.id && x.customerId === customerId);
  if (!r) return res.status(404).json({ error: 'Not shown to this person' });
  // A tour reached its last step: finished (the stats' "replied")
  if (event === 'completed') {
    const now = new Date().toISOString();
    if (!r.openedAt) { await receiptsRepo.update(r.id, { openedAt: now }); await bumpStat(req.params.id, 'opened'); }
    if (!r.repliedAt) { await receiptsRepo.update(r.id, { repliedAt: now }); await bumpStat(req.params.id, 'replied'); }
    return res.json({ ok: true });
  }
  const key = event === 'opened' ? 'openedAt' : 'dismissedAt';
  if (!r[key]) {
    await receiptsRepo.update(r.id, { [key]: new Date().toISOString() } as any);
    await bumpStat(req.params.id, event as 'opened' | 'dismissed');
  }
  return res.json({ ok: true });
}

/**
 * POST /api/messenger/outbound/:id/answers { customerId, answers: { [questionId]: answer }, done? }
 * Saved after each step, so a half-finished survey still counts; done = they reached the end.
 */
export async function surveyAnswers(req: AuthenticatedRequest, res: Response) {
  const customerId = String(req.body?.customerId || '');
  const raw = req.body?.answers;
  if (!customerId || !raw || typeof raw !== 'object' || Array.isArray(raw)) return res.status(400).json({ error: 'customerId and answers are required' });
  const m = await outboundRepo.get(req.params.id);
  if (!m || m.kind !== 'survey') return res.status(404).json({ error: 'Survey not found' });
  const r = (await receiptsRepo.list()).find(x => x.messageId === m.id && x.customerId === customerId);
  if (!r) return res.status(404).json({ error: 'Not shown to this person' });
  const answers: Record<string, SurveyAnswer> = {};
  for (const q of m.questions || []) {
    if (!(q.id in raw)) continue;
    const v = cleanAnswer(q, raw[q.id]);
    if (v === undefined) return res.status(400).json({ error: `That's not an answer to “${q.prompt}”` });
    answers[q.id] = v;
  }
  const done = !!req.body?.done;
  const existing = (await surveyResponsesRepo.list()).find(x => x.messageId === m.id && x.customerId === customerId);
  if (done) {
    const all = { ...(existing?.answers || {}), ...answers };
    const missing = (m.questions || []).find(q => q.required && !(q.id in all));
    if (missing) return res.status(400).json({ error: `“${missing.prompt}” needs an answer` });
  }
  const now = new Date().toISOString();
  if (existing?.completedAt) return res.json({ ok: true }); // answered already: keep the first, finished response
  if (existing) await surveyResponsesRepo.update(existing.id, { answers: { ...existing.answers, ...answers }, ...(done ? { completedAt: now } : {}) });
  else await surveyResponsesRepo.create({ messageId: m.id, customerId, answers, ...(done ? { completedAt: now } : {}) });
  // Started = opened; finished = completed (the stats' "replied")
  if (!r.openedAt) { await receiptsRepo.update(r.id, { openedAt: now }); await bumpStat(m.id, 'opened'); }
  if (done && !r.repliedAt) { await receiptsRepo.update(r.id, { repliedAt: now }); await bumpStat(m.id, 'replied'); }
  return res.json({ ok: true });
}

/** The checklist's tasks with this person's progress (event tasks count as done once the event was logged). */
async function checklistFor(m: OutboundMessage, customerId: string, customer: Customer | null) {
  const p = (await checklistProgressRepo.list()).find(x => x.messageId === m.id && x.customerId === customerId);
  return (m.tasks || []).map(t => ({ ...t, done: !!p?.done.includes(t.id) || (t.doneWhen === 'event' && !!t.event && !!customer?.events?.[t.event]) }));
}

/** Count a person's progress: started (opened) at the first done task, completed (replied) when every task is done. */
async function checklistProgress(m: OutboundMessage, customerId: string, customer: Customer | null, markDone?: string) {
  const r = (await receiptsRepo.list()).find(x => x.messageId === m.id && x.customerId === customerId);
  if (!r) return null;
  const all = await checklistFor(m, customerId, customer);
  const done = Array.from(new Set([...all.filter(t => t.done).map(t => t.id), ...(markDone ? [markDone] : [])]));
  const now = new Date().toISOString();
  const complete = all.length > 0 && all.every(t => done.includes(t.id));
  const p = (await checklistProgressRepo.list()).find(x => x.messageId === m.id && x.customerId === customerId);
  if (p) await checklistProgressRepo.update(p.id, { done, ...(complete && !p.completedAt ? { completedAt: now } : {}) });
  else if (done.length) await checklistProgressRepo.create({ messageId: m.id, customerId, done, ...(complete ? { completedAt: now } : {}) });
  if (done.length && !r.openedAt) { await receiptsRepo.update(r.id, { openedAt: now }); await bumpStat(m.id, 'opened'); }
  if (complete && !r.repliedAt) { await receiptsRepo.update(r.id, { repliedAt: now }); await bumpStat(m.id, 'replied'); }
  return all.map(t => ({ ...t, done: done.includes(t.id) }));
}

/** POST /api/messenger/outbound/:id/tasks { customerId, taskId } → a click task marked done; the tasks with progress. */
export async function checklistTaskDone(req: AuthenticatedRequest, res: Response) {
  const customerId = String(req.body?.customerId || '');
  const taskId = String(req.body?.taskId || '');
  if (!customerId || !taskId) return res.status(400).json({ error: 'customerId and taskId are required' });
  const m = await outboundRepo.get(req.params.id);
  if (!m || m.kind !== 'checklist') return res.status(404).json({ error: 'Checklist not found' });
  const t = (m.tasks || []).find(x => x.id === taskId);
  if (!t) return res.status(404).json({ error: 'Task not found' });
  if (t.doneWhen !== 'click') return res.status(400).json({ error: 'This task is done when the app logs its event' });
  const customer = await RepositoryFactory.getCustomerRepository().findById(customerId);
  const tasks = await checklistProgress(m, customerId, customer, taskId);
  if (!tasks) return res.status(404).json({ error: 'Not shown to this person' });
  return res.json({ tasks });
}

/** A person logged an event (logEvent): tick off the checklist tasks it completes. */
export async function checklistsOnEvent(customerId: string, event: string) {
  const live = (await outboundRepo.list()).filter(m => m.kind === 'checklist' && m.state === 'live' && (m.tasks || []).some(t => t.doneWhen === 'event' && t.event === event));
  if (!live.length) return;
  const customer = await RepositoryFactory.getCustomerRepository().findById(customerId);
  for (const m of live) for (const t of (m.tasks || []).filter(t => t.doneWhen === 'event' && t.event === event)) await checklistProgress(m, customerId, customer, t.id);
}

/** GET /api/outbound/:id/progress → each person's finished tasks, newest first. */
export async function listChecklistProgress(req: AuthenticatedRequest, res: Response) {
  const m = await outboundRepo.get(req.params.id);
  if (!m || m.kind !== 'checklist') return res.status(404).json({ error: 'Checklist not found' });
  const customers = RepositoryFactory.getCustomerRepository();
  const list = (await checklistProgressRepo.list()).filter(x => x.messageId === m.id)
    .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  const out = [];
  for (const x of list) {
    const c = await customers.findById(x.customerId);
    out.push({ id: x.id, customer: { id: x.customerId, name: c?.name || 'Visitor', email: c?.email || '' }, done: x.done, completedAt: x.completedAt || null, updatedAt: x.updatedAt });
  }
  return res.json(out);
}

/** GET /api/outbound/:id/responses → each person's answers, newest first. */
export async function listSurveyResponses(req: AuthenticatedRequest, res: Response) {
  const m = await outboundRepo.get(req.params.id);
  if (!m || m.kind !== 'survey') return res.status(404).json({ error: 'Survey not found' });
  const customers = RepositoryFactory.getCustomerRepository();
  const list = (await surveyResponsesRepo.list()).filter(x => x.messageId === m.id)
    .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  const out = [];
  for (const x of list) {
    const c = await customers.findById(x.customerId);
    out.push({ id: x.id, customer: { id: x.customerId, name: c?.name || 'Visitor', email: c?.email || '' }, answers: x.answers, completedAt: x.completedAt || null, updatedAt: x.updatedAt });
  }
  return res.json(out);
}

/** createTicket: the customer answered a chat message → it starts the conversation, from its sender. */
export async function outboundForReply(id: unknown, customerId: string): Promise<{ message: OutboundMessage; senderName: string; senderId: string; senderAvatar?: string } | null> {
  if (typeof id !== 'string' || !id) return null;
  const m = await outboundRepo.get(id);
  if (!m || m.kind !== 'chat') return null;
  const r = (await receiptsRepo.list()).find(x => x.messageId === id && x.customerId === customerId);
  if (!r) return null; // only someone it was shown to can reply to it
  const sender = m.senderId ? await RepositoryFactory.getUserRepository().findById(m.senderId) : null;
  // No teammate chosen: it comes from the team, by the name customers see (as the Messenger showed it)
  const ws = sender ? null : await RepositoryFactory.getWorkspaceRepository().findById((await import('../context/tenant.context')).getActiveWorkspaceId());
  const team = ws?.customerFacingName?.trim() || ws?.name || 'Team';
  return { message: m, senderName: sender?.name || team, senderId: sender?.id || 'bot', senderAvatar: sender?.avatar };
}
export async function markOutboundReplied(id: string, customerId: string, conversationId: string) {
  const r = (await receiptsRepo.list()).find(x => x.messageId === id && x.customerId === customerId);
  if (r && !r.repliedAt) {
    await receiptsRepo.update(r.id, { repliedAt: new Date().toISOString(), conversationId });
    await bumpStat(id, 'replied');
  }
}

// ── Push campaigns (mobile) ───────────────────────────────────────────────

/** A push message was just created or set live and hasn't gone out: send it now, in the background. */
async function sendIfPushGoesLive(req: AuthenticatedRequest, m: OutboundMessage): Promise<OutboundMessage> {
  if (m.kind !== 'push' || m.state !== 'live' || m.sentAt) return m;
  const sentAt = new Date().toISOString();
  const marked = (await outboundRepo.update(m.id, { sentAt })) || { ...m, sentAt };
  const who = req.user?.id;
  setImmediate(async () => {
    try {
      const n = await sendPushCampaign(marked);
      await logAudit(req, 'outbound.sent', `Sent the push notification “${m.name}” to ${n} ${n === 1 ? 'person' : 'people'}`, { target: m.name });
    } catch (err: any) {
      console.error(`[outbound push] “${m.name}” (by ${who}) failed:`, err?.message || err);
    }
  });
  return marked;
}

/** Send a push campaign to everyone in its audience who has the app with notifications on. Returns how many people got it. */
export async function sendPushCampaign(m: OutboundMessage): Promise<number> {
  const { customerDevicesRepo, pushToCustomer } = await import('../services/customerPush');
  const ws = await RepositoryFactory.getWorkspaceRepository().findById((await import('../context/tenant.context')).getActiveWorkspaceId());
  if (!ws) return 0;
  const platforms = platformsOf(m);
  const devices = (await customerDevicesRepo.list()).filter(d => platforms.includes(d.platform || 'ios'));
  const already = new Set((await receiptsRepo.list()).filter(r => r.messageId === m.id).map(r => r.customerId));
  const customers = RepositoryFactory.getCustomerRepository();
  const title = m.title?.trim() || ws.customerFacingName?.trim() || ws.name;
  let people = 0;
  for (const customerId of new Set(devices.map(d => d.customerId))) {
    if (already.has(customerId)) continue;
    const customer = await customers.findById(customerId);
    if (!customer || customer.blocked) continue;
    const mine = devices.filter(d => d.customerId === customerId);
    if (!mine.some(d => audienceMatches(m, customer, (d.platform || 'ios') as OutboundPlatform, ''))) continue;
    const data: Record<string, string> = { outboundId: m.id, ...(m.link?.url ? { url: m.link.url } : {}) };
    const delivered = await pushToCustomer(ws, customerId, { title, body: m.body }, data, platforms.filter(p => p !== 'web') as ('ios' | 'android')[]);
    if (delivered > 0) {
      await receiptsRepo.create({ messageId: m.id, customerId });
      await bumpStat(m.id, 'sent');
      people++;
    }
  }
  return people;
}
