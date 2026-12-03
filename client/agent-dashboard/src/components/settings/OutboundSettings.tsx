import { useEffect, useState } from 'react';
import { Plus, Trash2, AlertCircle, Check, Megaphone, MessageCircle, PanelTop, Bell, Images, Upload, ChevronLeft, ChevronRight, X, ClipboardList, ArrowUp, ArrowDown, ListChecks, Navigation } from 'lucide-react';
import { TourEditor, TourPreview, blankStep } from './TourParts';
import ChecklistResults, { ChecklistEditor, ChecklistPreview, blankTask } from './ChecklistParts';
import SurveyResults, { SurveyPreview, QUESTION_TYPES } from './SurveyParts';
import { useStore } from '../../store/useStore';
import { Agent, CarouselScreen, ChecklistTask, TourStep, CustomAttributeDef, OutboundMessage, OutboundPlatform, SurveyQuestion } from '../../../../../shared/src/types';
import { RichText } from '../../lib/richText';
import { BACKEND_URL, SettingsPageHeader } from './shared';

type Kind = OutboundMessage['kind'];
type Draft = {
  name: string; kind: Kind; body: string; title: string; senderId: string;
  linkLabel: string; linkUrl: string; bannerStyle: 'info' | 'promo';
  screens: CarouselScreen[];
  questions: SurveyQuestion[]; thanks: string;
  tasks: ChecklistTask[];
  steps: TourStep[];
  platforms: OutboundPlatform[];
  people: 'everyone' | 'leads' | 'users'; pageOp: 'contains' | 'equals' | 'starts_with'; pageValue: string;
  attrKey: string; attrValue: string; frequency: 'once' | 'every_page'; state: 'live' | 'paused';
};

const APP_ONLY = (k: Kind) => k === 'push' || k === 'carousel';
/** Same rule as the server: no list = website only (older messages); push and carousels = both apps. */
const platformsOf = (m?: OutboundMessage): OutboundPlatform[] =>
  m?.kind === 'tour' ? ['web'] : m?.audience.platforms?.length ? m.audience.platforms : APP_ONLY(m?.kind || 'chat') ? ['ios', 'android'] : ['web'];
const PLATFORM_LABEL: Record<OutboundPlatform, string> = { web: 'Website', ios: 'iOS app', android: 'Android app' };
const blankScreen = (): CarouselScreen => ({ title: '', body: '' });
/** A new question gets a temporary id; the server keeps it (so answers stay with their question). */
const blankQuestion = (type: SurveyQuestion['type'] = 'rating'): SurveyQuestion => ({ id: `q_${Math.random().toString(36).slice(2, 10)}`, type, prompt: '', ...(type === 'choice' ? { options: ['', ''] } : {}) });

const toDraft = (m?: OutboundMessage, me?: string): Draft => ({
  name: m?.name || '', kind: m?.kind || 'chat', body: m?.body || '', title: m?.title || '', senderId: m?.senderId || me || '',
  linkLabel: m?.link?.label || '', linkUrl: m?.link?.url || '', bannerStyle: m?.bannerStyle || 'info',
  screens: m?.screens?.length ? m.screens : [blankScreen()],
  questions: m?.questions?.length ? m.questions : [blankQuestion()], thanks: m?.thanks || '',
  tasks: m?.tasks?.length ? m.tasks : [blankTask()],
  steps: m?.steps?.length ? m.steps : [blankStep()],
  platforms: platformsOf(m),
  people: m?.audience.people || 'everyone', pageOp: m?.audience.pageUrl?.op || 'contains', pageValue: m?.audience.pageUrl?.value || '',
  attrKey: m?.audience.attribute?.key || '', attrValue: m?.audience.attribute?.value || '',
  frequency: m?.frequency || 'once', state: m?.state || 'paused',
});

const KIND_ICON = { chat: MessageCircle, banner: PanelTop, push: Bell, carousel: Images, survey: ClipboardList, checklist: ListChecks, tour: Navigation } as const;
const KINDS: [Kind, string, string][] = [
  ['chat', 'Chat message', 'Pops up from the Messenger launcher (website) or over the app; people can reply'],
  ['banner', 'Banner', 'A bar across the top of the page or app screen'],
  ['push', 'Push notification', 'Sent once to app users’ phones, even when the app is closed'],
  ['carousel', 'Carousel', 'Full-screen cards in the app (onboarding, what’s new); shown once'],
  ['survey', 'Survey', 'Questions one at a time: ratings, NPS, choices, text; shown once'],
  ['tour', 'Product tour', 'Steps pointing at parts of your website; shown once (website only)'],
  ['checklist', 'Checklist', 'Tasks on the Messenger home (getting started); stays until all are done'],
];

/**
 * Settings › Proactive messages: chat messages and banners on the website and in the apps, plus
 * mobile-only push notifications and carousels, shown to the people you choose.
 */
export default function OutboundSettings({ onBack }: { onBack: () => void }) {
  const token = useStore(s => s.token);
  const me = useStore(s => s.agent);
  const isAdmin = me?.role === 'admin';
  const [list, setList] = useState<OutboundMessage[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [attrs, setAttrs] = useState<CustomAttributeDef[]>([]);
  const [selected, setSelected] = useState<string | 'new' | null>(null);
  const [d, setD] = useState<Draft>(toDraft());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [previewScreen, setPreviewScreen] = useState(0);
  const [uploading, setUploading] = useState<number | null>(null);

  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(`${BACKEND_URL}/api${path}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
    const x = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(x.error || 'Something went wrong');
    return x;
  };
  const load = () => call('GET', '/outbound').then(setList).catch(e => setError(e.message));
  useEffect(() => {
    if (!token) return;
    load();
    call('GET', '/auth/agents').then(setAgents).catch(() => {});
    call('GET', '/people-attributes').then(setAttrs).catch(() => {});
  }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  const current = list.find(m => m.id === selected);
  useEffect(() => { setError(null); setPreviewScreen(0); setD(selected === 'new' ? toDraft(undefined, me?.id) : toDraft(current, me?.id)); }, [selected]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD(p => ({ ...p, [k]: v }));
  const setKind = (k: Kind) => setD(p => ({
    ...p, kind: k,
    // Push and carousels only exist in the apps; switching back to chat/banner keeps the apps chosen
    platforms: APP_ONLY(k) ? (p.platforms.filter(x => x !== 'web').length ? p.platforms.filter(x => x !== 'web') : ['ios', 'android']) : p.platforms,
  }));
  const togglePlatform = (p: OutboundPlatform) => setD(x => ({ ...x, platforms: x.platforms.includes(p) ? x.platforms.filter(y => y !== p) : [...x.platforms, p] }));
  const setQuestion = (i: number, patch: Partial<SurveyQuestion>) => setD(p => ({ ...p, questions: p.questions.map((q, j) => (j === i ? { ...q, ...patch } : q)) }));
  const moveQuestion = (i: number, by: number) => setD(p => {
    const qs = [...p.questions]; const j = i + by;
    if (j < 0 || j >= qs.length) return p;
    [qs[i], qs[j]] = [qs[j], qs[i]];
    return { ...p, questions: qs };
  });
  const setScreen = (i: number, patch: Partial<CarouselScreen>) => setD(p => ({ ...p, screens: p.screens.map((s, j) => (j === i ? { ...s, ...patch } : s)) }));

  const uploadImage = async (i: number, file: File) => {
    setUploading(i); setError(null);
    try {
      const fd = new FormData(); fd.append('file', file);
      const r = await fetch(`${BACKEND_URL}/api/messages/upload`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: fd });
      const x = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(x.error || 'Upload failed');
      if (x.type !== 'image') throw new Error('Choose a picture (PNG, JPG, GIF or WebP)');
      setScreen(i, { imageUrl: x.url });
    } catch (e: any) { setError(e.message); } finally { setUploading(null); }
  };

  const save = async (state?: Draft['state']) => {
    setSaving(true); setError(null);
    const s = state || d.state;
    const web = d.platforms.includes('web') && !APP_ONLY(d.kind);
    const body = {
      name: d.name, kind: d.kind, body: d.body, senderId: d.kind === 'chat' ? d.senderId || null : null,
      title: d.kind === 'push' || d.kind === 'survey' || d.kind === 'checklist' ? d.title : undefined,
      link: d.kind === 'banner' && (d.linkLabel || d.linkUrl) ? { label: d.linkLabel, url: d.linkUrl }
        : d.kind === 'push' && d.linkUrl.trim() ? { label: '', url: d.linkUrl } : null,
      bannerStyle: d.bannerStyle, frequency: d.frequency, state: s,
      ...(d.kind === 'carousel' ? { screens: d.screens } : {}),
      ...(d.kind === 'survey' ? { questions: d.questions.map(q => (q.type === 'choice' ? { ...q, options: (q.options || []).map(o => o.trim()).filter(Boolean) } : q)), thanks: d.thanks } : {}),
      ...(d.kind === 'tour' ? { steps: d.steps } : {}),
      ...(d.kind === 'checklist' ? { tasks: d.tasks.map(t => ({ ...t, action: t.action?.url.trim() ? t.action : undefined })) } : {}),
      audience: {
        people: d.people, platforms: d.kind === 'tour' ? ['web'] : d.platforms,
        ...(web && d.pageValue.trim() ? { pageUrl: { op: d.pageOp, value: d.pageValue } } : {}),
        ...(d.attrKey ? { attribute: { key: d.attrKey, value: d.attrValue } } : {}),
      },
    };
    try {
      const m = selected === 'new' ? await call('POST', '/outbound', body) : await call('PUT', `/outbound/${selected}`, body);
      await load(); setSelected(m.id); setD(x => ({ ...x, state: m.state }));
      setFlash(m.kind === 'push' && m.state === 'live' && !current?.sentAt ? 'Sending' : m.state === 'live' ? 'Live' : 'Saved'); setTimeout(() => setFlash(null), 2000);
      // The send runs in the background: pick up the "sent" count a moment later
      if (m.kind === 'push' && m.state === 'live') setTimeout(load, 2500);
    } catch (e: any) { setError(e.message); } finally { setSaving(false); }
  };
  const remove = async () => {
    if (!current || !window.confirm(`Delete “${current.name}”?`)) return;
    try { await call('DELETE', `/outbound/${current.id}`); await load(); setSelected(null); } catch (e: any) { setError(e.message); }
  };

  const sender = agents.find(a => a.id === d.senderId);
  const sent = d.kind === 'push' && !!current?.sentAt;
  const ro = !isAdmin || sent;
  const hasContent = d.kind === 'carousel' ? d.screens.some(s => s.title.trim()) : d.kind === 'survey' ? d.questions.every(q => q.prompt.trim()) : d.kind === 'tour' ? d.steps.every(s => s.title.trim()) : d.kind === 'checklist' ? !!d.title.trim() && d.tasks.every(t => t.title.trim() && (t.doneWhen === 'click' || t.event?.trim())) : !!d.body.trim();
  const ready = !!d.name.trim() && hasContent && (d.kind === 'tour' || d.platforms.length > 0);
  const showWeb = d.kind === 'tour' || (d.platforms.includes('web') && !APP_ONLY(d.kind));
  const screen = d.screens[Math.min(previewScreen, d.screens.length - 1)] || blankScreen();

  return (
    <>
      <SettingsPageHeader title="Proactive messages" onBack={onBack}>
        {flash && <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-emerald-700 dark:text-emerald-300"><Check className="w-4 h-4" /> {flash}</span>}
        {isAdmin && <button type="button" onClick={() => setSelected('new')} className="ic-btn-primary"><Plus className="w-4 h-4" /> New message</button>}
      </SettingsPageHeader>
      <div className="flex-1 min-h-0 flex">
        <div className="w-80 shrink-0 border-r border-line overflow-y-auto p-2">
          {list.length === 0 && (
            <div className="p-6 text-center">
              <Megaphone className="w-8 h-8 text-muted mx-auto mb-2" strokeWidth={1.5} />
              <p className="text-[14px] text-muted">Reach people before they ask: greet visitors on your pricing page, announce a feature, or warn about an outage.</p>
            </div>
          )}
          {list.map(m => {
            const Icon = KIND_ICON[m.kind] || MessageCircle;
            const where = platformsOf(m).map(p => PLATFORM_LABEL[p].replace(' app', '')).join(', ');
            return (
              <button key={m.id} onClick={() => setSelected(m.id)} className={`w-full text-left px-3 py-2.5 rounded-xl ${selected === m.id ? 'bg-subtle' : 'hover:bg-ink/[0.03]'}`}>
                <span className="flex items-center gap-2">
                  <Icon className="w-4 h-4 text-muted shrink-0" />
                  <span className="flex-1 min-w-0 truncate text-[14px] font-medium text-ink">{m.name}</span>
                  <span className={`ic-badge h-5 px-1.5 text-[11px] ${m.state === 'live' ? 'text-emerald-700 dark:text-emerald-300' : 'text-muted'}`}>
                    {m.kind === 'push' && m.sentAt ? 'Sent' : m.state === 'live' ? 'Live' : 'Paused'}
                  </span>
                </span>
                <span className="mt-0.5 block text-[12px] text-faint pl-6">
                  {where} · Sent {m.stats?.sent || 0}{m.kind === 'checklist' ? '' : ` · ${m.kind === 'tour' ? 'Started' : 'Opened'} ${m.stats?.opened || 0}`}{m.kind === 'chat' ? ` · Replied ${m.stats?.replied || 0}` : m.kind === 'survey' ? ` · Completed ${m.stats?.replied || 0}` : m.kind === 'tour' ? ` · Finished ${m.stats?.replied || 0} · Closed early ${m.stats?.dismissed || 0}` : m.kind === 'checklist' ? ` · Started ${m.stats?.opened || 0} · Finished ${m.stats?.replied || 0}` : m.kind === 'push' ? '' : ` · Dismissed ${m.stats?.dismissed || 0}`}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex-1 min-w-0 overflow-y-auto">
          {selected === null || (selected !== 'new' && !current) ? (
            <div className="ic-empty h-full"><Megaphone className="w-10 h-10 text-muted mb-2" strokeWidth={1.25} /><p className="text-[14px] text-muted">Select a message, or create one.</p></div>
          ) : (
            <div className="p-6 grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_320px] gap-6">
              <div className="flex flex-col gap-4">
                {error && <div className="p-3 bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300 rounded-lg text-[13px] flex items-center gap-2"><AlertCircle className="w-4 h-4 shrink-0" /> {error}</div>}
                {sent && current?.sentAt && (
                  <div className="p-3 bg-subtle rounded-lg text-[13px] text-muted">
                    Sent {new Date(current.sentAt).toLocaleString()} to {current.stats?.sent || 0} {current.stats?.sent === 1 ? 'person' : 'people'}; {current.stats?.opened || 0} opened it. A push notification goes out once: duplicate it as a new message to send it again.
                  </div>
                )}
                <div><label className="ic-label">Name (only teammates see it)</label><input className="ic-input" disabled={ro} value={d.name} maxLength={80} placeholder="Pricing page greeting" onChange={e => set('name', e.target.value)} /></div>
                <div>
                  <label className="ic-label">Type</label>
                  <div className="grid grid-cols-2 gap-2">
                    {KINDS.map(([v, label, hint]) => {
                      const Icon = KIND_ICON[v];
                      // A saved message keeps its type once it has gone out or been seen
                      const locked = ro || (selected !== 'new' && !!current?.stats?.sent && current.kind !== v);
                      return (
                        <label key={v} className={`flex items-start gap-3 p-3 rounded-xl border ${d.kind === v ? 'border-ink/40 bg-subtle' : 'border-line'} ${locked ? 'opacity-60' : 'cursor-pointer'}`}>
                          <input type="radio" className="mt-1" checked={d.kind === v} disabled={locked} onChange={() => setKind(v)} />
                          <span><span className="flex items-center gap-1.5 text-[14px] font-medium text-ink"><Icon className="w-4 h-4" />{label}</span><span className="block text-[13px] text-muted">{hint}</span></span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                {d.kind === 'tour' && <p className="text-[12.5px] text-faint -mt-2">Tours show on your website only (pages with the Messenger installed).</p>}
                {d.kind !== 'tour' && <div>
                  <label className="ic-label">Show on</label>
                  <div className="flex flex-wrap gap-4">
                    {(['web', 'ios', 'android'] as OutboundPlatform[]).map(p => {
                      const off = p === 'web' && APP_ONLY(d.kind);
                      return (
                        <label key={p} className={`inline-flex items-center gap-2 text-[14px] ${off ? 'text-faint' : 'text-ink'} ${ro || off ? '' : 'cursor-pointer'}`}>
                          <input type="checkbox" disabled={ro || off} checked={!off && d.platforms.includes(p)} onChange={() => togglePlatform(p)} />
                          {PLATFORM_LABEL[p]}
                        </label>
                      );
                    })}
                  </div>
                  <p className="mt-1 text-[12.5px] text-faint">
                    {APP_ONLY(d.kind) ? 'Only in apps using the iOS or Android SDK.' : 'The apps show it when people open the app (iOS and Android SDKs).'}
                  </p>
                </div>}

                {d.kind === 'survey' && (
                  <div><label className="ic-label">Heading (optional)</label><input className="ic-input" disabled={ro} value={d.title} maxLength={60} placeholder="Quick question" onChange={e => set('title', e.target.value)} /></div>
                )}
                {d.kind === 'checklist' && (
                  <div><label className="ic-label">Title</label><input className="ic-input" disabled={ro} value={d.title} maxLength={60} placeholder="Get started" onChange={e => set('title', e.target.value)} /></div>
                )}
                {d.kind === 'push' && (
                  <div><label className="ic-label">Title</label><input className="ic-input" disabled={ro} value={d.title} maxLength={60} placeholder="Your workspace name" onChange={e => set('title', e.target.value)} /></div>
                )}
                {d.kind !== 'carousel' && d.kind !== 'tour' && (
                  <div>
                    <label className="ic-label">{d.kind === 'survey' || d.kind === 'checklist' ? 'Intro (optional)' : 'Message'}</label>
                    <textarea className="ic-textarea" rows={d.kind === 'banner' || d.kind === 'push' || d.kind === 'survey' || d.kind === 'checklist' ? 2 : 4} disabled={ro} maxLength={d.kind === 'banner' ? 300 : d.kind === 'push' ? 240 : d.kind === 'survey' || d.kind === 'checklist' ? 500 : 2000} value={d.body}
                      placeholder={d.kind === 'banner' ? 'Scheduled maintenance on Sunday 2–4am UTC.' : d.kind === 'push' ? 'Your order is on its way 🚚' : d.kind === 'survey' ? 'Help us improve: it takes 30 seconds.' : d.kind === 'checklist' ? 'A few steps to get the most out of your account.' : 'Hi! Looking at plans? Happy to help you pick one.'} onChange={e => set('body', e.target.value)} />
                  </div>
                )}
                {d.kind === 'chat' && (
                  <div><label className="ic-label">From</label>
                    <select className="ic-input" disabled={ro} value={d.senderId} onChange={e => set('senderId', e.target.value)}>
                      {agents.filter(a => a.role !== 'light').map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                    </select>
                  </div>
                )}
                {d.kind === 'banner' && (
                  <>
                    <div className="grid grid-cols-[160px_minmax(0,1fr)] gap-3">
                      <div><label className="ic-label">Button label</label><input className="ic-input" disabled={ro} value={d.linkLabel} maxLength={40} placeholder="Learn more" onChange={e => set('linkLabel', e.target.value)} /></div>
                      <div><label className="ic-label">Button link</label><input className="ic-input" disabled={ro} value={d.linkUrl} placeholder="https://…" onChange={e => set('linkUrl', e.target.value)} /></div>
                    </div>
                    <div><label className="ic-label">Style</label>
                      <select className="ic-input w-48" disabled={ro} value={d.bannerStyle} onChange={e => set('bannerStyle', e.target.value as Draft['bannerStyle'])}>
                        <option value="info">Neutral</option><option value="promo">Brand color</option>
                      </select>
                    </div>
                  </>
                )}
                {d.kind === 'push' && (
                  <div><label className="ic-label">When tapped, open (optional)</label>
                    <input className="ic-input" disabled={ro} value={d.linkUrl} placeholder="myapp://orders  or  https://…  (empty = just open the app)" onChange={e => set('linkUrl', e.target.value)} />
                  </div>
                )}
                {d.kind === 'carousel' && (
                  <div className="flex flex-col gap-3">
                    {d.screens.map((s, i) => (
                      <div key={i} className="rounded-xl border border-line p-3 flex flex-col gap-2.5">
                        <div className="flex items-center gap-2">
                          <span className="text-[13px] font-semibold text-ink">Screen {i + 1}</span>
                          <button type="button" onClick={() => setPreviewScreen(i)} className="text-[12.5px] text-muted hover:text-ink">Preview</button>
                          {d.screens.length > 1 && !ro && (
                            <button type="button" aria-label={`Remove screen ${i + 1}`} onClick={() => { setD(p => ({ ...p, screens: p.screens.filter((_, j) => j !== i) })); setPreviewScreen(0); }} className="ml-auto text-muted hover:text-red-600"><X className="w-4 h-4" /></button>
                          )}
                        </div>
                        <input className="ic-input" disabled={ro} value={s.title} maxLength={80} placeholder="Title" onChange={e => setScreen(i, { title: e.target.value })} />
                        <textarea className="ic-textarea" rows={2} disabled={ro} maxLength={600} value={s.body} placeholder="Text (optional)" onChange={e => setScreen(i, { body: e.target.value })} />
                        <div className="flex gap-2 items-center">
                          <input className="ic-input flex-1" disabled={ro} value={s.imageUrl || ''} placeholder="Picture: https://… (optional)" onChange={e => setScreen(i, { imageUrl: e.target.value || undefined })} />
                          {!ro && (
                            <label className="ic-btn-secondary h-9 cursor-pointer">
                              <Upload className="w-4 h-4" /> {uploading === i ? 'Uploading…' : 'Upload'}
                              <input type="file" accept="image/*" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) uploadImage(i, f); e.target.value = ''; }} />
                            </label>
                          )}
                        </div>
                        <div className="grid grid-cols-[160px_minmax(0,1fr)] gap-2">
                          <input className="ic-input" disabled={ro} value={s.button?.label || ''} maxLength={30} placeholder={i === d.screens.length - 1 ? 'Button: Done' : 'Button: Next'}
                            onChange={e => setScreen(i, { button: e.target.value || s.button?.url ? { label: e.target.value, ...(s.button?.url ? { url: s.button.url } : {}) } : undefined })} />
                          <input className="ic-input" disabled={ro} value={s.button?.url || ''} placeholder="Button link (optional): myapp://… or https://…"
                            onChange={e => setScreen(i, { button: { label: s.button?.label || '', ...(e.target.value ? { url: e.target.value } : {}) } })} />
                        </div>
                      </div>
                    ))}
                    {d.screens.length < 5 && !ro && (
                      <button type="button" onClick={() => { setD(p => ({ ...p, screens: [...p.screens, blankScreen()] })); setPreviewScreen(d.screens.length); }} className="ic-btn-ghost self-start"><Plus className="w-4 h-4" /> Add screen</button>
                    )}
                  </div>
                )}

                {d.kind === 'survey' && (
                  <div className="flex flex-col gap-3">
                    {d.questions.map((q, i) => (
                      <div key={q.id} className="rounded-xl border border-line p-3 flex flex-col gap-2.5">
                        <div className="flex items-center gap-2">
                          <span className="text-[13px] font-semibold text-ink">Question {i + 1}</span>
                          <button type="button" onClick={() => setPreviewScreen(i)} className="text-[12.5px] text-muted hover:text-ink">Preview</button>
                          {!ro && (
                            <span className="ml-auto flex items-center gap-1">
                              <button type="button" aria-label={`Move question ${i + 1} up`} disabled={i === 0} onClick={() => moveQuestion(i, -1)} className="text-muted hover:text-ink disabled:opacity-30"><ArrowUp className="w-4 h-4" /></button>
                              <button type="button" aria-label={`Move question ${i + 1} down`} disabled={i === d.questions.length - 1} onClick={() => moveQuestion(i, 1)} className="text-muted hover:text-ink disabled:opacity-30"><ArrowDown className="w-4 h-4" /></button>
                              {d.questions.length > 1 && (
                                <button type="button" aria-label={`Remove question ${i + 1}`} onClick={() => { setD(p => ({ ...p, questions: p.questions.filter((_, j) => j !== i) })); setPreviewScreen(0); }} className="text-muted hover:text-red-600"><X className="w-4 h-4" /></button>
                              )}
                            </span>
                          )}
                        </div>
                        <div className="grid grid-cols-[180px_minmax(0,1fr)] gap-2">
                          <select className="ic-input" disabled={ro} value={q.type}
                            onChange={e => { const t = e.target.value as SurveyQuestion['type']; setQuestion(i, { type: t, options: t === 'choice' ? (q.options?.length ? q.options : ['', '']) : undefined, multiple: t === 'choice' ? q.multiple : undefined }); }}>
                            {QUESTION_TYPES.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
                          </select>
                          <input className="ic-input" disabled={ro} value={q.prompt} maxLength={200} placeholder="How was your experience?" onChange={e => setQuestion(i, { prompt: e.target.value })} />
                        </div>
                        {q.type === 'choice' && (
                          <div className="flex flex-col gap-1.5 pl-1">
                            {(q.options || []).map((o, k) => (
                              <div key={k} className="flex items-center gap-2">
                                <span className={`w-3.5 h-3.5 border border-line shrink-0 ${q.multiple ? 'rounded' : 'rounded-full'}`} />
                                <input className="ic-input h-8 flex-1" disabled={ro} value={o} maxLength={80} placeholder={`Option ${k + 1}`}
                                  onChange={e => setQuestion(i, { options: (q.options || []).map((x, z) => (z === k ? e.target.value : x)) })} />
                                {(q.options || []).length > 2 && !ro && (
                                  <button type="button" aria-label={`Remove option ${k + 1}`} onClick={() => setQuestion(i, { options: (q.options || []).filter((_, z) => z !== k) })} className="text-muted hover:text-red-600"><X className="w-3.5 h-3.5" /></button>
                                )}
                              </div>
                            ))}
                            {(q.options || []).length < 8 && !ro && (
                              <button type="button" onClick={() => setQuestion(i, { options: [...(q.options || []), ''] })} className="ic-btn-ghost h-8 self-start"><Plus className="w-3.5 h-3.5" /> Add option</button>
                            )}
                            <label className={`inline-flex items-center gap-2 text-[13px] text-ink ${ro ? '' : 'cursor-pointer'}`}>
                              <input type="checkbox" disabled={ro} checked={!!q.multiple} onChange={e => setQuestion(i, { multiple: e.target.checked || undefined })} /> People can pick more than one
                            </label>
                          </div>
                        )}
                        <label className={`inline-flex items-center gap-2 text-[13px] text-ink ${ro ? '' : 'cursor-pointer'}`}>
                          <input type="checkbox" disabled={ro} checked={!!q.required} onChange={e => setQuestion(i, { required: e.target.checked || undefined })} /> Required (no Skip)
                        </label>
                      </div>
                    ))}
                    {d.questions.length < 10 && !ro && (
                      <button type="button" onClick={() => { setD(p => ({ ...p, questions: [...p.questions, blankQuestion()] })); setPreviewScreen(d.questions.length); }} className="ic-btn-ghost self-start"><Plus className="w-4 h-4" /> Add question</button>
                    )}
                    <div><label className="ic-label">Thank-you message (optional)</label><input className="ic-input" disabled={ro} value={d.thanks} maxLength={200} placeholder="Thanks for your feedback!" onChange={e => set('thanks', e.target.value)} /></div>
                  </div>
                )}

                {d.kind === 'tour' && <TourEditor steps={d.steps} ro={ro} onChange={steps => setD(p => ({ ...p, steps }))} onPreview={setPreviewScreen} />}
                {d.kind === 'checklist' && <ChecklistEditor tasks={d.tasks} ro={ro} onChange={tasks => setD(p => ({ ...p, tasks }))} />}

                <div className="pt-2 border-t border-line">
                  <p className="ic-section-title mb-3">Audience</p>
                  <div className="flex flex-col gap-3">
                    <div><label className="ic-label">People</label>
                      <select className="ic-input w-64" disabled={ro} value={d.people} onChange={e => set('people', e.target.value as Draft['people'])}>
                        <option value="everyone">Everyone</option><option value="leads">Leads (not logged in, no email)</option><option value="users">Users (logged in or with an email)</option>
                      </select>
                    </div>
                    {showWeb && (
                      <div><label className="ic-label">On website pages where the URL</label>
                        <div className="flex gap-2">
                          <select className="ic-input w-40" disabled={ro} value={d.pageOp} onChange={e => set('pageOp', e.target.value as Draft['pageOp'])}>
                            <option value="contains">contains</option><option value="starts_with">starts with</option><option value="equals">is</option>
                          </select>
                          <input className="ic-input flex-1" disabled={ro} value={d.pageValue} placeholder="/pricing  (empty = every page)" onChange={e => set('pageValue', e.target.value)} />
                        </div>
                      </div>
                    )}
                    {attrs.length > 0 && (
                      <div><label className="ic-label">And their attribute</label>
                        <div className="flex gap-2">
                          <select className="ic-input w-48" disabled={ro} value={d.attrKey} onChange={e => set('attrKey', e.target.value)}>
                            <option value="">— any —</option>{attrs.filter(a => !a.archived).map(a => <option key={a.key} value={a.key}>{a.label}</option>)}
                          </select>
                          {d.attrKey && <input className="ic-input flex-1" disabled={ro} value={d.attrValue} placeholder="is…" onChange={e => set('attrValue', e.target.value)} />}
                        </div>
                      </div>
                    )}
                    {d.kind === 'survey' && <p className="text-[12.5px] text-faint">Each person sees a survey once.</p>}
                    {d.kind === 'tour' && <p className="text-[12.5px] text-faint">Each person sees a tour once. It starts on the first matching page.</p>}
                    {d.kind === 'checklist' && <p className="text-[12.5px] text-faint">Shows on the Messenger home until the person finishes every task or dismisses it.</p>}
                    {!APP_ONLY(d.kind) && d.kind !== 'survey' && d.kind !== 'checklist' && d.kind !== 'tour' && (
                      <div><label className="ic-label">Show</label>
                        <select className="ic-input w-64" disabled={ro} value={d.frequency} onChange={e => set('frequency', e.target.value as Draft['frequency'])}>
                          <option value="once">Once per person</option><option value="every_page">Every time (each page or app open) until dismissed</option>
                        </select>
                      </div>
                    )}
                    {d.kind === 'push' && <p className="text-[12.5px] text-faint">Goes to people in this audience who have the app with notifications allowed (Settings › Messenger › Mobile SDKs).</p>}
                  </div>
                </div>

                {isAdmin && !sent && (
                  <div className="flex items-center gap-2 pt-4 border-t border-line">
                    {d.kind === 'push'
                      ? <><button onClick={() => { if (window.confirm(`Send “${d.name}” now? Push notifications can't be unsent.`)) save('live'); }} disabled={saving || !ready} className="ic-btn-primary disabled:opacity-40">{saving ? 'Sending…' : 'Send now'}</button><button onClick={() => save('paused')} disabled={saving || !ready} className="ic-btn-ghost disabled:opacity-40">Save draft</button></>
                      : d.state === 'live'
                        ? <><button onClick={() => save('live')} disabled={saving || !ready} className="ic-btn-primary disabled:opacity-40">{saving ? 'Saving…' : 'Update'}</button><button onClick={() => save('paused')} disabled={saving} className="ic-btn-ghost">Pause</button></>
                        : <><button onClick={() => save('live')} disabled={saving || !ready} className="ic-btn-primary disabled:opacity-40">{saving ? 'Saving…' : 'Set live'}</button><button onClick={() => save('paused')} disabled={saving || !ready} className="ic-btn-ghost disabled:opacity-40">Save paused</button></>}
                    {current && <button onClick={remove} className="ic-btn-ghost ml-auto text-red-600 dark:text-red-400"><Trash2 className="w-4 h-4" /> Delete</button>}
                  </div>
                )}
                {current?.kind === 'checklist' && d.kind === 'checklist' && <ChecklistResults id={current.id} tasks={current.tasks || []} call={call} />}
                {current?.kind === 'survey' && d.kind === 'survey' && <SurveyResults id={current.id} questions={current.questions || []} call={call} />}
                {isAdmin && sent && current && (
                  <div className="flex pt-4 border-t border-line"><button onClick={remove} className="ic-btn-ghost ml-auto text-red-600 dark:text-red-400"><Trash2 className="w-4 h-4" /> Delete</button></div>
                )}
              </div>

              {/* Preview */}
              <div>
                <p className="ic-label">Preview</p>
                <div className="rounded-2xl border border-line bg-sidebar overflow-hidden min-h-[260px] relative">
                  {d.kind === 'banner' && (
                    <div className={`px-4 py-2.5 text-[13px] flex items-center gap-3 ${d.bannerStyle === 'promo' ? 'bg-ink text-on-ink' : 'bg-surface text-ink border-b border-line'}`}>
                      <span className="flex-1 min-w-0">{d.body || 'Your banner text'}</span>
                      {d.linkLabel && <span className="shrink-0 underline font-medium">{d.linkLabel}</span>}
                      <span className="shrink-0 opacity-60">✕</span>
                    </div>
                  )}
                  {d.kind === 'chat' && (
                    <div className="absolute right-4 bottom-4 flex flex-col items-end gap-3 w-[240px]">
                      <div className="bg-surface rounded-2xl shadow-card border border-line p-3 w-full">
                        <p className="text-[12px] text-muted mb-1">{sender?.name || 'Teammate'}</p>
                        <RichText className="text-[13.5px] text-ink whitespace-pre-wrap" text={d.body || 'Your message'} linkClass="underline" />
                      </div>
                      <span className="w-12 h-12 rounded-full bg-ink" />
                    </div>
                  )}
                  {d.kind === 'push' && (
                    <div className="p-4 pt-10">
                      <div className="bg-surface/95 rounded-2xl shadow-card border border-line p-3 flex gap-3">
                        <span className="w-9 h-9 rounded-lg bg-ink shrink-0" />
                        <div className="min-w-0">
                          <p className="text-[13px] font-semibold text-ink truncate">{d.title || 'Your workspace'}</p>
                          <p className="text-[13px] text-ink line-clamp-3">{d.body || 'Your notification'}</p>
                        </div>
                      </div>
                    </div>
                  )}
                  {d.kind === 'tour' && <TourPreview steps={d.steps} step={previewScreen} onStep={setPreviewScreen} />}
                  {d.kind === 'checklist' && <ChecklistPreview title={d.title} intro={d.body} tasks={d.tasks} />}
                  {d.kind === 'survey' && (
                    <SurveyPreview title={d.title} intro={d.body} questions={d.questions} step={Math.min(previewScreen, d.questions.length - 1)} onStep={setPreviewScreen} />
                  )}
                  {d.kind === 'carousel' && (
                    <div className="bg-surface min-h-[380px] flex flex-col">
                      <div className="flex justify-end p-3"><X className="w-4 h-4 text-muted" /></div>
                      {screen.imageUrl
                        ? <img src={screen.imageUrl} alt="" className="mx-5 rounded-xl max-h-40 object-cover" />
                        : <div className="mx-5 h-32 rounded-xl bg-subtle flex items-center justify-center"><Images className="w-8 h-8 text-faint" /></div>}
                      <div className="px-5 pt-4 flex-1">
                        <p className="text-[17px] font-bold text-ink">{screen.title || 'Title'}</p>
                        {screen.body && <RichText className="mt-1 text-[13.5px] text-muted whitespace-pre-wrap" text={screen.body} linkClass="underline" />}
                      </div>
                      <div className="flex items-center justify-between px-5 pb-5 pt-3">
                        <div className="flex items-center gap-1">
                          <button type="button" aria-label="Previous screen" disabled={previewScreen === 0} onClick={() => setPreviewScreen(i => i - 1)} className="text-muted disabled:opacity-30"><ChevronLeft className="w-4 h-4" /></button>
                          {d.screens.map((_, i) => <span key={i} className={`w-1.5 h-1.5 rounded-full ${i === previewScreen ? 'bg-ink' : 'bg-line'}`} />)}
                          <button type="button" aria-label="Next screen" disabled={previewScreen >= d.screens.length - 1} onClick={() => setPreviewScreen(i => i + 1)} className="text-muted disabled:opacity-30"><ChevronRight className="w-4 h-4" /></button>
                        </div>
                        <span className="px-4 py-1.5 rounded-full bg-ink text-on-ink text-[13px] font-medium">
                          {screen.button?.label || (previewScreen >= d.screens.length - 1 ? 'Done' : 'Next')}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
