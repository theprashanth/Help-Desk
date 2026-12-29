import { Response } from 'express';
import { AuthenticatedRequest } from '../middleware/auth';
import { RepositoryFactory } from '../repositories/factory';
import { getActiveWorkspaceId } from '../context/tenant.context';
import { logAudit } from '../services/audit';
import { aiFor } from '../services/aiAssist';
import crypto from 'crypto';
import { parseCsv } from '../services/csv';
import { awayUntil, asksForPerson, handoffText, zoneOf, aiAgentSettingsOf, answer, ruleHandoff, customerFeedback, takeOver } from '../services/aiAgent';
import { toCustomerView } from '../services/conversationView';
import { learningStatus, startLearning, suggestionsRepo } from '../services/aiLearning';
import { zonedParts } from '../services/officeHours';
import { AiAgentSettings, AiCollect, AiNote, AiTraining, CustomerSession, Workspace } from '../../../shared/src/types';

/** Settings › AI Agent, its test box and numbers; "Take over" in the chat; the customer's buttons. */

async function workspace() {
  return RepositoryFactory.getWorkspaceRepository().findById(getActiveWorkspaceId());
}

/** Starter replies have {{parts to fill in}}; a reply with any left can't be used yet. */
const BLANKS = /\{\{[\s\S]*?\}\}/;

/** Taught replies as saved: both sides filled in, sensible lengths. */
function cleanTraining(input: unknown): { error: string } | { value: AiTraining[] } {
  if (!Array.isArray(input)) return { error: 'training must be a list' };
  if (input.length > 500) return { error: 'You can teach up to 500 replies' };
  const value: AiTraining[] = [];
  const seen = new Set<string>();
  for (const [i, t] of input.entries()) {
    const question = String(t?.question || '').trim(), answer = String(t?.answer || '').trim();
    if (!question || !answer) return { error: `Reply ${i + 1}: fill in both what customers ask and the reply` };
    if (question.length > 500) return { error: `Reply ${i + 1}: what customers ask is too long (500 characters at most)` };
    if (answer.length > 2000) return { error: `Reply ${i + 1}: the reply is too long (2,000 characters at most)` };
    if (t.enabled !== false && BLANKS.test(`${question} ${answer}`)) return { error: `“${question.slice(0, 60)}”: fill in the {{…}} parts before using this reply` };
    let id = typeof t.id === 'string' && /^[\w-]{1,40}$/.test(t.id) ? t.id : crypto.randomUUID();
    if (seen.has(id)) id = crypto.randomUUID();
    seen.add(id);
    value.push({ id, question, answer, exact: !!t.exact, enabled: t.enabled !== false });
  }
  return { value };
}

function cleanCollect(input: unknown): { error: string } | { value: AiCollect[] } {
  if (!Array.isArray(input)) return { error: 'collect must be a list' };
  if (input.length > 20) return { error: 'You can add up to 20 kinds of problems' };
  const value: AiCollect[] = [];
  for (const [i, c] of input.entries()) {
    const topic = String(c?.topic || '').trim().slice(0, 200), details = String(c?.details || '').trim().slice(0, 300);
    if (!topic || !details) return { error: `Details to collect ${i + 1}: fill in both the problem and what to ask for` };
    value.push({ id: typeof c.id === 'string' && /^[\w-]{1,40}$/.test(c.id) ? c.id : crypto.randomUUID(), topic, details });
  }
  return { value };
}

const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));

function cleanNotes(input: unknown): { error: string } | { value: AiNote[] } {
  if (!Array.isArray(input)) return { error: 'notes must be a list' };
  if (input.length > 50) return { error: 'You can add up to 50 notes' };
  const value: AiNote[] = [];
  for (const [i, n] of input.entries()) {
    const text = String(n?.text || '').trim();
    if (!text) return { error: `Note ${i + 1} is empty` };
    if (text.length > 300) return { error: `Note ${i + 1} is too long (300 characters at most)` };
    if ((n.from && !isDate(n.from)) || (n.until && !isDate(n.until))) return { error: `“${text.slice(0, 60)}”: that isn’t a date` };
    if (n.from && n.until && n.from > n.until) return { error: `“${text.slice(0, 60)}”: the last day is before the first` };
    value.push({ id: typeof n.id === 'string' && /^[\w-]{1,40}$/.test(n.id) ? n.id : crypto.randomUUID(), text, ...(n.from ? { from: n.from } : {}), ...(n.until ? { until: n.until } : {}) });
  }
  return { value };
}

/** POST /api/ai-agent/training/parse (text/csv): the replies in a file, for checking before they're saved. */
export async function parseTrainingFile(req: AuthenticatedRequest, res: Response) {
  const text = typeof req.body === 'string' ? req.body.replace(/^\uFEFF/, '') : '';
  const rows = parseCsv(text).filter(r => r.some(c => c.trim()));
  if (!rows.length) return res.status(400).json({ error: 'The file is empty' });
  const head = rows[0].map(h => h.trim().toLowerCase());
  const col = (names: string[]) => head.findIndex(h => names.includes(h));
  let q = col(['question', 'questions', 'customer asks', 'when customers ask']);
  let a = col(['reply', 'answer', 'response', 'replies', 'answers']);
  const exact = col(['word for word', 'exact']);
  const inUse = col(['in use', 'enabled']);
  const titled = q >= 0 && a >= 0;
  if (!titled) {
    if (q >= 0 || a >= 0 || rows[0].length !== 2) return res.status(400).json({ error: 'The file needs two columns: question and reply (a CSV file separated by commas)' });
    q = 0; a = 1;
  }
  const out: { question: string; answer: string; exact: boolean; enabled?: boolean }[] = [];
  const problems: string[] = [];
  rows.slice(titled ? 1 : 0).forEach((r, i) => {
    const question = (r[q] || '').trim(), answer = (r[a] || '').trim(), row = i + (titled ? 2 : 1);
    if (!question || !answer) problems.push(`Row ${row}: ${question ? 'no reply' : 'no question'}`);
    else if (question.length > 500) problems.push(`Row ${row}: the question is over 500 characters`);
    else if (answer.length > 2000) problems.push(`Row ${row}: the reply is over 2,000 characters`);
    else out.push({ question, answer, exact: titled && exact >= 0 && /^(yes|true|1|y)$/i.test((r[exact] || '').trim()), ...(titled && inUse >= 0 && (r[inUse] || '').trim() ? { enabled: /^(yes|true|1|y)$/i.test(r[inUse].trim()) } : {}) });
  });
  return res.json({ replies: out, problems });
}

/** What "today" means for notes. */
const clock = (ws: Workspace) => ({ timezone: zoneOf(ws), today: zonedParts(new Date(), zoneOf(ws)).date });

/** GET /api/ai-agent/settings */
export async function getAiAgentSettings(_req: AuthenticatedRequest, res: Response) {
  const ws = await workspace();
  if (!ws) return res.status(404).json({ error: 'Workspace not found' });
  return res.json({ settings: aiAgentSettingsOf(ws), aiReady: !!(await aiFor()), hasOfficeHours: !!(ws.officeHours?.intervals?.length || ws.officeHours?.closures?.length), ...clock(ws) });
}

/** PUT /api/ai-agent/settings (admins) */
export async function saveAiAgentSettings(req: AuthenticatedRequest, res: Response) {
  const ws = await workspace();
  if (!ws) return res.status(404).json({ error: 'Workspace not found' });
  const b = req.body || {};
  const cur = aiAgentSettingsOf(ws);
  const next: AiAgentSettings = { ...cur, channels: { ...cur.channels } };
  if (b.enabled !== undefined) next.enabled = !!b.enabled;
  if (b.name !== undefined) {
    const n = String(b.name || '').trim();
    if (!n || n.length > 40) return res.status(400).json({ error: 'Name must be 1–40 characters' });
    next.name = n;
  }
  if (b.answerFrom !== undefined) {
    if (!['knowledge', 'general'].includes(b.answerFrom)) return res.status(400).json({ error: 'answerFrom must be knowledge or general' });
    next.answerFrom = b.answerFrom;
  }
  if (b.minConfidence !== undefined) {
    const v = Number(b.minConfidence);
    if (!(v >= 0 && v <= 1)) return res.status(400).json({ error: 'minConfidence must be between 0 and 1' });
    next.minConfidence = v;
  }
  if (b.maxReplies !== undefined) {
    const v = Math.round(Number(b.maxReplies));
    if (!(v >= 1 && v <= 20)) return res.status(400).json({ error: 'maxReplies must be between 1 and 20' });
    next.maxReplies = v;
  }
  if (b.handoffTopics !== undefined) {
    if (!Array.isArray(b.handoffTopics)) return res.status(400).json({ error: 'handoffTopics must be a list' });
    next.handoffTopics = Array.from(new Set(b.handoffTopics.map((t: unknown) => String(t || '').trim()).filter(Boolean))).slice(0, 50) as string[];
  }
  if (b.handoffMessage !== undefined) next.handoffMessage = String(b.handoffMessage || '').slice(0, 300);
  if (b.channels !== undefined) {
    if (b.channels.messenger !== undefined) next.channels.messenger = !!b.channels.messenger;
    if (b.channels.email !== undefined) next.channels.email = !!b.channels.email;
  }
  if (b.afterChatFlow !== undefined) next.afterChatFlow = !!b.afterChatFlow;
  if (b.askFeedback !== undefined) next.askFeedback = !!b.askFeedback;
  if (b.guidance !== undefined) {
    const g = String(b.guidance || '').trim();
    if (g.length > 4000) return res.status(400).json({ error: 'Guidance is too long (4,000 characters at most)' });
    next.guidance = g;
  }
  if (b.training !== undefined) {
    const t = cleanTraining(b.training);
    if ('error' in t) return res.status(400).json({ error: t.error });
    next.training = t.value;
  }
  if (b.notes !== undefined) {
    const n = cleanNotes(b.notes);
    if ('error' in n) return res.status(400).json({ error: n.error });
    next.notes = n.value;
  }
  if (b.learnDaily !== undefined) next.learnDaily = !!b.learnDaily;
  if (b.collect !== undefined) {
    const c = cleanCollect(b.collect);
    if ('error' in c) return res.status(400).json({ error: c.error });
    next.collect = c.value;
  }
  if (b.useDevice !== undefined) next.useDevice = !!b.useDevice;
  if (b.useIssues !== undefined) next.useIssues = !!b.useIssues;
  if (b.useCountry !== undefined) next.useCountry = !!b.useCountry;
  if (b.onlyOnTopic !== undefined) next.onlyOnTopic = !!b.onlyOnTopic;
  if (b.when !== undefined) {
    if (!['always', 'away'].includes(b.when)) return res.status(400).json({ error: 'when must be always or away' });
    next.when = b.when;
  }
  if (b.awayMessage !== undefined) next.awayMessage = String(b.awayMessage || '').slice(0, 300);
  if (b.keepHelpingAway !== undefined) next.keepHelpingAway = !!b.keepHelpingAway;
  await RepositoryFactory.getWorkspaceRepository().update(ws.id, { aiAgent: next });
  if (cur.enabled !== next.enabled) await logAudit(req, 'settings.ai_agent', next.enabled ? 'Turned the AI Agent on' : 'Turned the AI Agent off');
  else await logAudit(req, 'settings.ai_agent', 'Changed AI Agent settings');
  return res.json({ settings: next, aiReady: !!(await aiFor()) });
}

const TEST_DEVICES: Record<string, CustomerSession> = {
  android: { platform: 'android', device: 'Samsung Galaxy A54', os: 'Android 15' },
  ios: { platform: 'ios', device: 'iPhone 16', os: 'iOS 26.1' },
  web: { platform: 'web', browser: 'Chrome', os: 'Windows' },
};

/** POST /api/ai-agent/test { question, away?, device?: android | ios | web } — what it would say, without any customer involved. */
export async function testAiAgent(req: AuthenticatedRequest, res: Response) {
  const question = String(req.body?.question || '').trim().slice(0, 2000);
  if (!question) return res.status(400).json({ error: 'Type a question to test' });
  const ws = await workspace();
  const s = aiAgentSettingsOf(ws);
  // "As if the team were away" also works during office hours
  const back = awayUntil(ws) || (req.body?.away ? 'when we’re back' : null);
  if (!(await aiFor())) return res.status(409).json({ error: 'The AI assistant isn’t set up yet (Settings › AI assistant).' });
  const rule = ruleHandoff(s, question);
  if (rule && (asksForPerson(question) || !s.collect.length)) return res.json({ handoff: true, reason: rule, reply: '', confidence: 0, sources: [], wouldSay: handoffText(s, back) });
  try {
    const country = typeof req.body?.country === 'string' ? req.body.country.trim().slice(0, 60) : '';
    const device = TEST_DEVICES[String(req.body?.device)];
    const session = device || country ? { ...(device || {}), ...(country ? { country } : {}) } as CustomerSession : undefined;
    const d = await answer(s, question, '', { back, session, must: rule || undefined });
    const handoff = !d.offTopic && (d.handoff || !d.reply || d.confidence < s.minConfidence);
    return res.json({ ...d, handoff, reason: handoff ? (d.reason || (d.reply ? `Not confident enough (${Math.round(d.confidence * 100)}%, needs ${Math.round(s.minConfidence * 100)}%)` : 'No answer found')) : undefined, wouldSay: handoff ? handoffText(s, back) : d.reply });
  } catch (err: any) {
    return res.status(502).json({ error: `The AI couldn’t answer: ${err.message}` });
  }
}

/** GET /api/ai-agent/learning (admins): replies found in finished chats, and how the reading is going. */
export async function getLearning(_req: AuthenticatedRequest, res: Response) {
  return res.json(await learningStatus());
}

/** POST /api/ai-agent/learning (admins): read the finished chats it hasn't read yet. */
export async function runLearning(req: AuthenticatedRequest, res: Response) {
  if (!(await aiFor())) return res.status(409).json({ error: 'The AI assistant isn’t set up yet (Settings › AI assistant).' });
  if (startLearning()) await logAudit(req, 'settings.ai_agent', 'Looked for replies in finished chats');
  return res.status(202).json(await learningStatus());
}

/** POST /api/ai-agent/learning/:id { action: 'add' | 'skip', question?, answer? } (admins): teach a found reply, or don't suggest it again. */
export async function decideSuggestion(req: AuthenticatedRequest, res: Response) {
  const found = await suggestionsRepo.get(req.params.id);
  if (!found || found.state !== 'new') return res.status(404).json({ error: 'That suggestion is gone' });
  if (req.body?.action === 'skip') {
    await suggestionsRepo.update(found.id, { state: 'skipped' });
    return res.json({ ok: true });
  }
  if (req.body?.action !== 'add') return res.status(400).json({ error: 'action must be add or skip' });
  const ws = await workspace();
  if (!ws) return res.status(404).json({ error: 'Workspace not found' });
  const cur = aiAgentSettingsOf(ws);
  const question = String(req.body?.question ?? found.question), answer = String(req.body?.answer ?? found.answer);
  const t = cleanTraining([{ question, answer, enabled: !BLANKS.test(`${question} ${answer}`) }, ...cur.training]);
  if ('error' in t) return res.status(400).json({ error: t.error.replace(/^Reply 1: /, '') });
  await RepositoryFactory.getWorkspaceRepository().update(ws.id, { aiAgent: { ...cur, training: t.value } });
  await suggestionsRepo.delete(found.id);
  await logAudit(req, 'settings.ai_agent', 'Taught the AI Agent a reply found in chats');
  return res.json({ ok: true, training: t.value[0] });
}

/** GET /api/ai-agent/stats?days=30 — conversations it took, resolved, and handed over. */
export async function aiAgentStats(req: AuthenticatedRequest, res: Response) {
  const days = Math.min(365, Math.max(1, parseInt(String(req.query.days || '30'), 10) || 30));
  const since = new Date(Date.now() - days * 86400_000).toISOString();
  const list = (await RepositoryFactory.getConversationRepository().query({ ai: 'all' }, { sort: 'updated' })).filter(c => c.aiAgent && c.aiAgent.startedAt >= since);
  const resolved = list.filter(c => c.aiAgent!.state === 'resolved').length;
  const handoff = list.filter(c => c.aiAgent!.state === 'handoff').length;
  const reasons: Record<string, number> = {};
  for (const c of list) if (c.aiAgent!.state === 'handoff' && c.aiAgent!.reason) {
    const r = c.aiAgent!.reason.replace(/\s*\([\s\S]*\)\s*$/, '').replace(/“[\s\S]*”/, '…').slice(0, 100);
    reasons[r] = (reasons[r] || 0) + 1;
  }
  return res.json({
    days, total: list.length, active: list.filter(c => c.aiAgent!.state === 'active').length, resolved, handoff,
    resolutionRate: list.length ? resolved / list.length : null,
    replies: list.reduce((n, c) => n + (c.aiAgent!.replies || 0), 0),
    topHandoffReasons: Object.entries(reasons).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([reason, count]) => ({ reason, count })),
  });
}

/** POST /api/tickets/:id/ai-takeover — a teammate takes the conversation from the AI Agent. */
export async function takeOverFromAi(req: AuthenticatedRequest, res: Response) {
  const convRepo = RepositoryFactory.getConversationRepository();
  const conv = await convRepo.findById(req.params.id);
  if (!conv) return res.status(404).json({ error: 'Conversation not found' });
  const me = req.user ? await RepositoryFactory.getUserRepository().findById(req.user.id) : null;
  await takeOver(conv, me?.name || 'A teammate');
  // Taking over makes it yours
  const updated = await convRepo.update(conv.id, { assignedAgentId: req.user?.id, status: 'open' });
  if (updated) (await import('../services/socket')).SocketService.broadcastConversationUpdate(updated);
  return res.json(updated || conv);
}

/** POST /api/messenger/ai-feedback { conversationId, action: helpful | not_helpful | human } — public (X-Customer-Id). */
export async function aiFeedback(req: AuthenticatedRequest, res: Response) {
  const { conversationId, action } = req.body || {};
  if (!['helpful', 'not_helpful', 'human'].includes(action)) return res.status(400).json({ error: 'Unknown action' });
  const conv = typeof conversationId === 'string' ? await RepositoryFactory.getConversationRepository().findById(conversationId) : null;
  if (!conv || req.headers['x-customer-id'] !== conv.customer.id) return res.status(404).json({ error: 'Conversation not found' });
  const updated = await customerFeedback(conv, action);
  return res.json(toCustomerView(updated || conv));
}
