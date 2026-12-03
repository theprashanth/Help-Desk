import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Check, ChevronRight, Download, Plus, X } from 'lucide-react';
import { ChecklistTask } from '../../../../../shared/src/types';

/** A new task gets a temporary id; the server keeps it (so progress stays with its task). */
export const blankTask = (): ChecklistTask => ({ id: `t_${Math.random().toString(36).slice(2, 10)}`, title: '', doneWhen: 'click' });

/** Settings: the tasks of a checklist, each with an optional button and how it gets ticked off. */
export function ChecklistEditor({ tasks, ro, onChange }: { tasks: ChecklistTask[]; ro: boolean; onChange: (tasks: ChecklistTask[]) => void }) {
  const set = (i: number, patch: Partial<ChecklistTask>) => onChange(tasks.map((t, j) => (j === i ? { ...t, ...patch } : t)));
  const move = (i: number, by: number) => { const ts = [...tasks]; [ts[i], ts[i + by]] = [ts[i + by], ts[i]]; onChange(ts); };
  return (
    <div className="flex flex-col gap-3">
      {tasks.map((t, i) => (
        <div key={t.id} className="rounded-xl border border-line p-3 flex flex-col gap-2.5">
          <div className="flex items-center gap-2">
            <span className="text-[13px] font-semibold text-ink">Task {i + 1}</span>
            {!ro && (
              <span className="ml-auto flex items-center gap-1">
                <button type="button" aria-label={`Move task ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)} className="text-muted hover:text-ink disabled:opacity-30"><ArrowUp className="w-4 h-4" /></button>
                <button type="button" aria-label={`Move task ${i + 1} down`} disabled={i === tasks.length - 1} onClick={() => move(i, 1)} className="text-muted hover:text-ink disabled:opacity-30"><ArrowDown className="w-4 h-4" /></button>
                {tasks.length > 1 && <button type="button" aria-label={`Remove task ${i + 1}`} onClick={() => onChange(tasks.filter((_, j) => j !== i))} className="text-muted hover:text-red-600"><X className="w-4 h-4" /></button>}
              </span>
            )}
          </div>
          <input className="ic-input" disabled={ro} value={t.title} maxLength={80} placeholder="Set up your profile" onChange={e => set(i, { title: e.target.value })} />
          <textarea className="ic-textarea" rows={2} disabled={ro} value={t.body || ''} maxLength={300} placeholder="What to do and why (optional)" onChange={e => set(i, { body: e.target.value || undefined })} />
          <div className="grid grid-cols-[160px_minmax(0,1fr)] gap-2">
            <input className="ic-input" disabled={ro} value={t.action?.label || ''} maxLength={30} placeholder="Button label"
              onChange={e => set(i, { action: e.target.value || t.action?.url ? { label: e.target.value, url: t.action?.url || '' } : undefined })} />
            <input className="ic-input" disabled={ro} value={t.action?.url || ''} placeholder="https://… or myapp://… (optional)"
              onChange={e => set(i, { action: e.target.value || t.action?.label ? { label: t.action?.label || '', url: e.target.value } : undefined })} />
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <label className="text-[13px] text-ink">Done when</label>
            <select className="ic-input w-auto h-8" disabled={ro} value={t.doneWhen}
              onChange={e => set(i, { doneWhen: e.target.value as ChecklistTask['doneWhen'], event: e.target.value === 'event' ? t.event || '' : undefined })}>
              <option value="click">they press the button or “Mark as done”</option>
              <option value="event">the app or site logs an event</option>
            </select>
            {t.doneWhen === 'event' && (
              <input className="ic-input h-8 flex-1 min-w-[160px] font-mono text-[12.5px]" disabled={ro} value={t.event || ''} maxLength={60} placeholder="invited_teammate" onChange={e => set(i, { event: e.target.value })} />
            )}
          </div>
          {t.doneWhen === 'event' && <p className="text-[12px] text-faint">Log it from the app with <code>HelpDesk.logEvent("{t.event || 'invited_teammate'}")</code>.</p>}
        </div>
      ))}
      {tasks.length < 10 && !ro && <button type="button" onClick={() => onChange([...tasks, blankTask()])} className="ic-btn-ghost self-start"><Plus className="w-4 h-4" /> Add task</button>}
    </div>
  );
}

/** Settings preview: the card on the Messenger home, and the open checklist. */
export function ChecklistPreview({ title, intro, tasks }: { title: string; intro: string; tasks: ChecklistTask[] }) {
  const shown = tasks.filter(t => t.title.trim());
  return (
    <div className="p-4 flex flex-col gap-3">
      <p className="text-[12px] text-faint">On the Messenger home</p>
      <div className="bg-surface rounded-2xl shadow-card border border-line p-3.5 flex items-center gap-3">
        <div className="flex-1 min-w-0">
          <p className="text-[14px] font-semibold text-ink truncate">{title || 'Get started'}</p>
          <p className="text-[12.5px] text-muted">0 of {shown.length || 1} done</p>
          <div className="mt-1.5 h-1.5 rounded-full bg-subtle" />
        </div>
        <ChevronRight className="w-4 h-4 text-muted" />
      </div>
      <p className="text-[12px] text-faint mt-1">Opened</p>
      <div className="bg-surface rounded-2xl shadow-card border border-line p-4">
        <p className="text-[15px] font-semibold text-ink">{title || 'Get started'}</p>
        {intro && <p className="text-[13px] text-muted mt-0.5">{intro}</p>}
        <div className="mt-3 flex flex-col divide-y divide-line">
          {(shown.length ? shown : [{ id: 'x', title: 'Your first task', doneWhen: 'click' as const }]).map((t, i) => (
            <div key={t.id} className="py-2.5 flex gap-3">
              <span className="w-5 h-5 mt-0.5 rounded-full border-[1.5px] border-line shrink-0" />
              <div className="min-w-0">
                <p className="text-[13.5px] font-medium text-ink">{t.title}</p>
                {i === 0 && t.body && <p className="text-[12.5px] text-muted mt-0.5">{t.body}</p>}
                {i === 0 && t.action?.label && <span className="inline-block mt-2 px-3 py-1 rounded-full bg-ink text-on-ink text-[12px] font-medium">{t.action.label}</span>}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

type Progress = { id: string; customer: { id: string; name: string; email: string }; done: string[]; completedAt: string | null; updatedAt?: string };

/** Results under a saved checklist: how many finished each task, and everyone's progress (CSV). */
export default function ChecklistResults({ id, tasks, call }: { id: string; tasks: ChecklistTask[]; call: (method: string, path: string) => Promise<any> }) {
  const [list, setList] = useState<Progress[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setList(null); call('GET', `/outbound/${id}/progress`).then(setList).catch(e => setError(e.message)); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const download = () => {
    if (!list) return;
    const cell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = [['Name', 'Email', 'All done', ...tasks.map(t => t.title)], ...list.map(r => [r.customer.name, r.customer.email, r.completedAt ? 'Yes' : 'No', ...tasks.map(t => (r.done.includes(t.id) ? 'Done' : ''))])];
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([rows.map(r => r.map(cell).join(',')).join('\n')], { type: 'text/csv' }));
    a.download = 'checklist-progress.csv'; a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="pt-4 border-t border-line">
      <div className="flex items-center gap-2 mb-3">
        <p className="ic-section-title">Progress</p>
        {list && <span className="text-[13px] text-muted">{list.length} started · {list.filter(r => r.completedAt).length} finished everything</span>}
        {list && list.length > 0 && <button type="button" onClick={download} className="ic-btn-ghost ml-auto h-8"><Download className="w-4 h-4" /> Download CSV</button>}
      </div>
      {error && <p className="text-[13px] text-red-600">{error}</p>}
      {!list && !error && <p className="text-[13px] text-muted">Loading…</p>}
      {list && list.length === 0 && <p className="text-[13px] text-muted">Nobody has finished a task yet.</p>}
      {list && list.length > 0 && (
        <div className="flex flex-col gap-1.5">
          {tasks.map(t => {
            const n = list.filter(r => r.done.includes(t.id)).length;
            const pct = Math.round((n / list.length) * 100);
            return (
              <div key={t.id} className="grid grid-cols-[minmax(0,180px)_minmax(0,1fr)_64px] items-center gap-2 text-[13px]">
                <span className="truncate text-ink flex items-center gap-1.5"><Check className="w-3.5 h-3.5 text-muted shrink-0" />{t.title}</span>
                <span className="h-2 rounded-full bg-subtle overflow-hidden"><span className="block h-full bg-ink/70" style={{ width: `${pct}%` }} /></span>
                <span className="text-muted text-right tabular-nums">{n} · {pct}%</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
