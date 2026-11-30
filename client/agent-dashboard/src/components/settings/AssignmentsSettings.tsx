import { useEffect, useMemo, useState } from 'react';
import { Bot, Check, GripVertical, Plus, Trash2, UserRound, Users } from 'lucide-react';
import { useStore } from '../../store/useStore';
import { BACKEND_URL, SettingsPageHeader, SettingsFormSection } from './shared';
import { AssignmentSettings, refreshAssignmentSettings } from '../../lib/assignmentSettings';

type Team = { id: string; name: string };
type Mate = { id: string; name: string; role: string };
type Draft = Omit<AssignmentSettings, 'defaultAwayReasons'>;

function Toggle({ checked, onChange, disabled, label }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50 ${checked ? 'bg-accent' : 'bg-ink/15'}`}>
      <span className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-5' : ''}`} />
    </button>
  );
}

const draftOf = (s: AssignmentSettings): Draft => {
  const { defaultAwayReasons, ...rest } = s; void defaultAwayReasons;
  return JSON.parse(JSON.stringify(rest));
};

/** Settings › Inbox › Assignments (Intercom-style). Nothing changes until an admin saves. */
export default function AssignmentsSettings({ onBack, onOpenAiAgent, onOpenTeams }: { onBack: () => void; onOpenAiAgent: () => void; onOpenTeams: () => void }) {
  const token = useStore(s => s.token);
  const me = useStore(s => s.agent);
  const isAdmin = me?.role === 'admin';
  const headers = useMemo(() => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }), [token]);
  const [saved, setSaved] = useState<AssignmentSettings | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [teams, setTeams] = useState<Team[]>([]);
  const [defaultTeamId, setDefaultTeamId] = useState<string | null>(null);
  const [mates, setMates] = useState<Mate[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [flash, setFlash] = useState(false);
  const [newReason, setNewReason] = useState('');
  const [editingReasons, setEditingReasons] = useState(false);

  useEffect(() => {
    fetch(`${BACKEND_URL}/api/assignment`, { headers }).then(r => r.json()).then((s: AssignmentSettings) => { setSaved(s); setDraft(draftOf(s)); }).catch(e => setError(e.message));
    fetch(`${BACKEND_URL}/api/teams`, { headers }).then(r => (r.ok ? r.json() : null)).then(d => { if (d) { setTeams(d.teams || []); setDefaultTeamId(d.defaultTeamId || null); } }).catch(() => {});
    fetch(`${BACKEND_URL}/api/auth/agents`, { headers }).then(r => (r.ok ? r.json() : [])).then(l => setMates(Array.isArray(l) ? l : [])).catch(() => {});
  }, [headers]);

  const dirty = !!(saved && draft && JSON.stringify(draftOf(saved)) !== JSON.stringify(draft));
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft(d => (d ? { ...d, [k]: v } : d));
  const save = async () => {
    if (!draft) return;
    setSaving(true); setError(null);
    try {
      const r = await fetch(`${BACKEND_URL}/api/assignment`, { method: 'PUT', headers, body: JSON.stringify(draft) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Couldn’t save');
      setSaved(d); setDraft(draftOf(d)); refreshAssignmentSettings(d);
      setFlash(true); setTimeout(() => setFlash(false), 1800);
    } catch (e: any) { setError(e.message); }
    setSaving(false);
  };

  const defaultTeamName = teams.find(t => t.id === defaultTeamId)?.name;
  const assigneeValue = draft ? (draft.defaultAssignee.type === 'team' || draft.defaultAssignee.type === 'agent' ? `${draft.defaultAssignee.type}:${draft.defaultAssignee.id}` : draft.defaultAssignee.type) : 'auto';
  const onAssignee = (v: string) => {
    const [type, id] = v.split(':');
    set('defaultAssignee', type === 'team' || type === 'agent' ? { type, id } : { type: type as 'auto' | 'none' });
  };
  const reasons = draft?.awayReasons || [];
  const moveReason = (i: number, d: -1 | 1) => { const n = [...reasons]; const j = i + d; if (j < 0 || j >= n.length) return; [n[i], n[j]] = [n[j], n[i]]; set('awayReasons', n); };
  const ro = !isAdmin;

  return (
    <>
      <SettingsPageHeader title="Assignments" onBack={onBack}>
        {flash && <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-emerald-700 dark:text-emerald-300"><Check className="w-4 h-4" /> Saved</span>}
        {isAdmin && <button type="button" className="ic-btn-primary disabled:opacity-40 disabled:pointer-events-none" disabled={!dirty || saving} onClick={save}>{saving ? 'Saving…' : 'Save'}</button>}
      </SettingsPageHeader>
      <div className="flex-1 min-h-0 overflow-y-auto p-8">
        {!isAdmin && <p className="ic-help mb-4">Only admins can change assignment settings. You’re viewing them read-only.</p>}
        {error && <div className="mb-4 rounded-xl border border-red-200 bg-red-50 dark:border-red-500/30 dark:bg-red-500/10 px-4 py-3 text-[14px] text-red-800 dark:text-red-200">{error}</div>}
        {!draft ? <p className="text-[14px] text-muted">Loading…</p> : (
          <div className="flex flex-col gap-4 max-w-5xl">
            <SettingsFormSection title="Default assignee" description="New inbound conversations (Messenger, email) that the chat flow hasn’t assigned go to this team inbox or teammate.">
              <div>
                <label className="ic-label" htmlFor="as-default">Select a team inbox or teammate</label>
                <select id="as-default" className="ic-select" disabled={ro} value={assigneeValue} onChange={e => onAssignee(e.target.value)}>
                  <option value="auto">Automatic — {defaultTeamName ? `the ${defaultTeamName} team’s rule` : 'balanced across available teammates'}</option>
                  {teams.length > 0 && <optgroup label="Team inboxes">{teams.map(t => <option key={t.id} value={`team:${t.id}`}>{t.name}</option>)}</optgroup>}
                  <optgroup label="Teammates">{mates.filter(m => m.role !== 'light').map(m => <option key={m.id} value={`agent:${m.id}`}>{m.name}</option>)}</optgroup>
                  <option value="none">Unassigned</option>
                </select>
                <p className="ic-help mt-1.5">
                  {draft.defaultAssignee.type === 'team' ? <><Users className="w-3.5 h-3.5 inline -mt-0.5 mr-1" />The team’s rule (balanced, round robin or manual) picks a teammate.</>
                    : draft.defaultAssignee.type === 'agent' ? <><UserRound className="w-3.5 h-3.5 inline -mt-0.5 mr-1" />Every new conversation goes to this teammate, even when they’re away.</>
                    : draft.defaultAssignee.type === 'none' ? 'New conversations wait in the Unassigned inbox.'
                    : <>How it works today. Team inboxes and their rules are in <button type="button" className="ic-link" onClick={onOpenTeams}>Teams</button>.</>}
                </p>
              </div>
            </SettingsFormSection>

            <SettingsFormSection title="Self-assign by replying" description="What happens when you reply to a conversation that’s unassigned or assigned to a team inbox.">
              {[{ v: true, label: 'Assign it to me' }, { v: false, label: 'Keep it unassigned or assigned to the team inbox' }].map(o => (
                <label key={String(o.v)} className={`flex items-center gap-2.5 text-[14px] text-ink ${ro ? '' : 'cursor-pointer'}`}>
                  <input type="radio" name="as-self" disabled={ro} checked={draft.selfAssignOnReply === o.v} onChange={() => set('selfAssignOnReply', o.v)} />
                  {o.label}
                </label>
              ))}
              <p className="ic-help">Internal notes never assign a conversation.</p>
            </SettingsFormSection>

            <SettingsFormSection title="Teammate presence" description="See if another teammate is viewing or replying to a conversation or ticket. This prevents duplicated work and helps your team collaborate.">
              <div className="flex items-center gap-3">
                <Toggle checked={draft.showPresence} disabled={ro} label="Show teammate presence" onChange={v => set('showPresence', v)} />
                <p className="text-[14px] font-medium text-ink">Show teammate presence</p>
              </div>
              <div className="rounded-xl border border-line p-4 bg-surface" aria-label="Preview">
                <div className="flex items-center gap-3">
                  <p className="text-[15px] font-semibold text-ink flex-1">Luis Easton</p>
                  {draft.showPresence && (
                    <span className="inline-flex items-center gap-1.5 h-7 pl-1 pr-2.5 rounded-full bg-subtle text-[12.5px] text-ink">
                      <span className="w-5 h-5 rounded-full bg-sky-200 text-sky-900 text-[10px] font-semibold flex items-center justify-center">JS</span> Josh Smith is looking
                    </span>
                  )}
                </div>
                <div className="mt-3 inline-block rounded-2xl bg-subtle px-3.5 py-2 text-[13px] text-muted">Hello, I have a question</div>
              </div>
            </SettingsFormSection>

            <SettingsFormSection title="Assign conversations to the AI Agent" description="Let the AI Agent answer new conversations first, from your knowledge base, and hand over to your team when it can’t help.">
              <button type="button" className="ic-btn-outline self-start" onClick={onOpenAiAgent}><Bot className="w-4 h-4" /> Set up in AI Agent</button>
            </SettingsFormSection>

            <div className="ic-card p-8 flex flex-col gap-6">
              <div>
                <h3 className="ic-section-title">Away mode</h3>
                <p className="text-[14px] text-muted mt-1">Away reasons, when teammates are set away automatically, and what happens to their conversations and tickets while they’re away.</p>
              </div>
              <div className="flex flex-col gap-3">
                <p className="text-[15px] font-semibold text-ink">Away reasons</p>
                <p className="text-[14px] text-muted -mt-2">The reasons teammates can pick when setting their status to away, and whether picking one is mandatory.</p>
                <div className="flex items-center gap-3">
                  <Toggle checked={draft.awayReasonRequired} disabled={ro} label="Make away reasons mandatory" onChange={v => set('awayReasonRequired', v)} />
                  <p className="text-[14px] text-ink">Make away reasons mandatory</p>
                </div>
                <button type="button" className="ic-link self-start text-[14px]" onClick={() => setEditingReasons(v => !v)}>{editingReasons ? 'Hide away reasons' : `Customize away reasons (${reasons.length})`}</button>
                {editingReasons && (
                  <div className="rounded-xl border border-line divide-y divide-line max-w-xl">
                    {reasons.map((r, i) => (
                      <div key={`${r}-${i}`} className="flex items-center gap-2 px-3 py-2">
                        <span className="flex flex-col">
                          <button type="button" className="text-faint hover:text-ink disabled:opacity-30 leading-none" disabled={ro || i === 0} onClick={() => moveReason(i, -1)} title="Move up">▲</button>
                          <button type="button" className="text-faint hover:text-ink disabled:opacity-30 leading-none" disabled={ro || i === reasons.length - 1} onClick={() => moveReason(i, 1)} title="Move down">▼</button>
                        </span>
                        <GripVertical className="w-4 h-4 text-faint" />
                        <input className="ic-input h-8 flex-1" value={r} maxLength={60} disabled={ro} onChange={e => set('awayReasons', reasons.map((x, j) => (j === i ? e.target.value : x)))} />
                        <button type="button" className="ic-icon-btn-ghost w-7 h-7 hover:text-red-600 disabled:opacity-30" disabled={ro || reasons.length <= 1} title="Remove" onClick={() => set('awayReasons', reasons.filter((_, j) => j !== i))}><Trash2 className="w-3.5 h-3.5" /></button>
                      </div>
                    ))}
                    {!ro && reasons.length < 20 && (
                      <form className="flex items-center gap-2 px-3 py-2" onSubmit={e => { e.preventDefault(); const v = newReason.trim(); if (v && !reasons.includes(v)) { set('awayReasons', [...reasons, v]); setNewReason(''); } }}>
                        <Plus className="w-4 h-4 text-muted" />
                        <input className="ic-input h-8 flex-1" placeholder="Add a reason, e.g. 🎓 In training" value={newReason} maxLength={60} onChange={e => setNewReason(e.target.value)} />
                        <button type="submit" className="ic-btn-outline ic-btn-sm" disabled={!newReason.trim()}>Add</button>
                      </form>
                    )}
                  </div>
                )}
              </div>
              <div className="border-t border-line pt-5 flex flex-col gap-3">
                <p className="text-[15px] font-semibold text-ink">Automatic away mode</p>
                <p className="text-[14px] text-muted -mt-2">Change a teammate’s status to away after a period of inactivity: the dashboard isn’t the active browser tab, the screen is off, or the computer sleeps or is turned off. They’re back as soon as they’re active again.</p>
                <div className="flex items-center gap-3 flex-wrap">
                  <Toggle checked={draft.autoAway.enabled} disabled={ro} label="Automatic away mode" onChange={v => set('autoAway', { ...draft.autoAway, enabled: v })} />
                  <p className="text-[14px] text-ink">Set teammates away after</p>
                  <select className="ic-select w-auto" disabled={ro || !draft.autoAway.enabled} value={draft.autoAway.minutes} onChange={e => set('autoAway', { ...draft.autoAway, minutes: Number(e.target.value) })}>
                    {[5, 10, 15, 30, 45, 60, 120, 240].map(m => <option key={m} value={m}>{m < 60 ? `${m} minutes` : `${m / 60} hour${m === 60 ? '' : 's'}`}</option>)}
                  </select>
                  <p className="text-[14px] text-ink">of inactivity</p>
                </div>
                <label className={`flex items-start gap-2.5 text-[14px] ${draft.autoAway.enabled ? 'text-ink' : 'text-muted'} ${ro ? '' : 'cursor-pointer'}`}>
                  <input type="checkbox" className="mt-1" disabled={ro || !draft.autoAway.enabled} checked={draft.autoAway.reassign} onChange={e => set('autoAway', { ...draft.autoAway, reassign: e.target.checked })} />
                  <span>Reassign their conversations while they’re away automatically
                    <span className="block text-[13px] text-muted">New customer replies go to an available teammate (“Away and reassigning”).</span>
                  </span>
                </label>
              </div>
            </div>

            <SettingsFormSection title="Assignment limit" description="The most open conversations and tickets a teammate is automatically assigned. Team inboxes can set their own, lower limit.">
              <div className="flex items-center gap-3 flex-wrap">
                <Toggle checked={draft.assignmentLimit !== null} disabled={ro} label="Limit assignments" onChange={v => set('assignmentLimit', v ? (draft.assignmentLimit || 10) : null)} />
                <p className="text-[14px] text-ink">Up to</p>
                <input type="number" min={1} max={500} className="ic-input w-24" disabled={ro || draft.assignmentLimit === null}
                  value={draft.assignmentLimit ?? 10} onChange={e => set('assignmentLimit', Math.max(1, Math.min(500, Number(e.target.value) || 1)))} />
                <p className="text-[14px] text-ink">open per teammate</p>
              </div>
              <p className="ic-help">Teammates at their limit aren’t picked for new conversations. Off = no limit (as before).</p>
            </SettingsFormSection>

            <div className="ic-card p-8 flex flex-col gap-5">
              <div>
                <h3 className="ic-section-title">Reassignment</h3>
                <p className="text-[14px] text-muted mt-1">When to give a conversation or ticket to someone else.</p>
              </div>
              <div className="flex items-center gap-3 flex-wrap">
                <p className="text-[14px] text-ink">Applies to</p>
                <select className="ic-select w-auto" disabled={ro} value={draft.reassign.appliesTo} onChange={e => set('reassign', { ...draft.reassign, appliesTo: e.target.value as Draft['reassign']['appliesTo'] })}>
                  <option value="all">Conversations and tickets</option>
                  <option value="conversations">Conversations only</option>
                  <option value="tickets">Tickets only</option>
                </select>
              </div>
              <p className="text-[14px] text-ink">A new customer reply always reassigns the conversation or ticket if the assignee is <span className="font-medium">Away and reassigning</span>.</p>
              <div className="flex flex-col gap-3">
                <p className="text-[14px] text-ink">When a conversation or ticket <span className="font-medium">unsnoozes</span>, reassign it if the teammate is…</p>
                <p className="ic-help -mt-2">Any selected condition triggers reassignment. Nobody available: it goes back to its team inbox, or Unassigned.</p>
                <div className="flex items-start gap-3">
                  <Toggle checked={draft.reassign.onUnsnooze.atCapacity} disabled={ro} label="Teammate is at capacity" onChange={v => set('reassign', { ...draft.reassign, onUnsnooze: { ...draft.reassign.onUnsnooze, atCapacity: v } })} />
                  <div>
                    <p className="text-[14px] font-medium text-ink">Teammate is at capacity</p>
                    <p className="ic-help">They’ve reached their assignment limit (above, or their team’s).</p>
                  </div>
                </div>
                <div className="flex items-start gap-3">
                  <Toggle checked={draft.reassign.onUnsnooze.away} disabled={ro} label="Teammate status is away" onChange={v => set('reassign', { ...draft.reassign, onUnsnooze: { ...draft.reassign.onUnsnooze, away: v } })} />
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-[14px] font-medium text-ink">Teammate status is</p>
                      <select className="ic-select h-8 w-auto text-[13px]" disabled={ro || !draft.reassign.onUnsnooze.away} value={draft.reassign.onUnsnooze.awayMode}
                        onChange={e => set('reassign', { ...draft.reassign, onUnsnooze: { ...draft.reassign.onUnsnooze, awayMode: e.target.value as 'away' | 'away_reassigning' } })}>
                        <option value="away">Away</option>
                        <option value="away_reassigning">Away and reassigning</option>
                      </select>
                    </div>
                    <p className="ic-help">{draft.reassign.onUnsnooze.awayMode === 'away' ? 'Their status is set to Away (with or without reassigning).' : 'Only teammates who turned on Reassign replies.'}</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
