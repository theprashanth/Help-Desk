import { useState } from 'react';
import { Plus, Search, Trash2 } from 'lucide-react';
import { AiTraining } from '../../../../../shared/src/types';

const blank = (): AiTraining => ({ id: `t_${Math.random().toString(36).slice(2, 12)}`, question: '', answer: '', exact: false, enabled: true });

/** Settings › AI Agent › Teach it replies: "when customers ask this, reply that". Saved with the page's Save button. */
export default function AiTrainingEditor({ list, ro, onChange }: { list: AiTraining[]; ro: boolean; onChange: (list: AiTraining[]) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const set = (id: string, patch: Partial<AiTraining>) => onChange(list.map(t => (t.id === id ? { ...t, ...patch } : t)));
  const find = q.trim().toLowerCase();
  const shown = list.filter(t => !find || t.id === open || `${t.question}\n${t.answer}`.toLowerCase().includes(find));
  const add = () => { const t = blank(); setQ(''); onChange([t, ...list]); setOpen(t.id); };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        {list.length > 5 && (
          <label className="relative flex-1">
            <Search className="w-4 h-4 text-faint absolute left-3 top-1/2 -translate-y-1/2" />
            <input className="ic-input !pl-9" value={q} onChange={e => setQ(e.target.value)} placeholder="Search replies" aria-label="Search replies" />
          </label>
        )}
        {!ro && <button type="button" className="ic-btn-secondary shrink-0" onClick={add} disabled={list.length >= 200}><Plus className="w-4 h-4" /> Add reply</button>}
      </div>
      {list.length === 0 && <p className="text-[13px] text-muted">Nothing taught yet. Start with the questions your team answers most often.</p>}
      {shown.map(t => open === t.id ? (
        <div key={t.id} className="rounded-xl border border-line p-3.5 flex flex-col gap-3">
          <label className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium text-ink">When customers ask</span>
            <textarea className="ic-textarea" rows={2} autoFocus={!t.question} disabled={ro} maxLength={500} value={t.question} placeholder="Can I get my money back? How do refunds work?" onChange={e => set(t.id, { question: e.target.value })} />
            <span className="text-[12.5px] text-muted">A topic or a few example questions. Other wordings and languages match too.</span>
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium text-ink">Reply</span>
            <textarea className="ic-textarea" rows={4} disabled={ro} maxLength={2000} value={t.answer} placeholder="Refunds take 5–7 working days and go back to the way you paid." onChange={e => set(t.id, { answer: e.target.value })} />
          </label>
          <label className="flex items-start gap-2.5">
            <input type="checkbox" className="mt-1" disabled={ro} checked={t.exact} onChange={e => set(t.id, { exact: e.target.checked })} />
            <span className="flex flex-col"><span className="text-[14px] text-ink">Send word for word</span><span className="text-[13px] text-muted">Otherwise it uses these facts in its own words, in the customer’s language.</span></span>
          </label>
          <label className="flex items-center gap-2.5">
            <input type="checkbox" disabled={ro} checked={t.enabled} onChange={e => set(t.id, { enabled: e.target.checked })} />
            <span className="text-[14px] text-ink">Use this reply</span>
          </label>
          <div className="flex items-center gap-2">
            <button type="button" className="ic-btn-ghost" onClick={() => setOpen(null)}>Close</button>
            {!ro && <button type="button" className="ic-btn-ghost ml-auto" onClick={() => { onChange(list.filter(x => x.id !== t.id)); setOpen(null); }}><Trash2 className="w-4 h-4" /> Remove</button>}
          </div>
        </div>
      ) : (
        <button key={t.id} type="button" onClick={() => setOpen(t.id)} className={`text-left rounded-xl border border-line px-3.5 py-2.5 hover:bg-subtle ${t.enabled ? '' : 'opacity-60'}`}>
          <span className="flex items-center gap-2">
            <span className="flex-1 truncate text-[14px] font-medium text-ink">{t.question || 'New reply'}</span>
            {t.exact && <span className="ic-badge text-[12px] shrink-0">Word for word</span>}
            {!t.enabled && <span className="ic-badge text-[12px] shrink-0">Off</span>}
          </span>
          <span className="block truncate text-[13px] text-muted">{t.answer || 'No reply yet'}</span>
        </button>
      ))}
      {find && shown.length === 0 && <p className="text-[13px] text-muted">No replies match “{q.trim()}”.</p>}
    </div>
  );
}
