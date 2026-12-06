import { useRef, useState } from 'react';
import { Download, Plus, Search, Sparkles, Trash2, Upload } from 'lucide-react';
import { AiTraining } from '../../../../../shared/src/types';
import { BACKEND_URL } from './shared';
import { hasBlanks, newId, ottReplies, sameQuestion } from './aiStarterPack';

const MAX = 500;
type Found = { question: string; answer: string; exact: boolean; enabled?: boolean };
type Filter = 'all' | 'on' | 'off' | 'blanks';

const blank = (): AiTraining => ({ id: newId(), question: '', answer: '', exact: false, enabled: true });

/** Settings › AI Agent › Teach it replies: "when customers ask this, reply that". Saved with the page's Save button. */
export default function AiTrainingEditor({ list, ro, token, topics, onChange }: {
  list: AiTraining[]; ro: boolean; token: string | null; topics: string[]; onChange: (list: AiTraining[]) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [file, setFile] = useState<{ name: string; replies: Found[]; problems: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const set = (id: string, patch: Partial<AiTraining>) => onChange(list.map(t => (t.id === id ? { ...t, ...patch } : t)));
  const find = q.trim().toLowerCase();
  const inFilter = (t: AiTraining) => filter === 'all' || (filter === 'on' ? t.enabled : filter === 'off' ? !t.enabled : hasBlanks(t));
  const shown = list.filter(t => t.id === open || (inFilter(t) && (!find || `${t.question}\n${t.answer}`.toLowerCase().includes(find))));
  const starters = ottReplies().filter(t => !list.some(x => sameQuestion(x.question, t.question)));
  // Topics that always go to a person are checked first, so a reply about one is never sent for those words
  const blockedBy = (t: AiTraining) => topics.find(w => w && t.question.toLowerCase().includes(w.toLowerCase()));

  const readFile = async (f: File) => {
    setError(null); setFile(null);
    try {
      const res = await fetch(`${BACKEND_URL}/api/ai-agent/training/parse`, { method: 'POST', headers: { 'Content-Type': 'text/csv', Authorization: `Bearer ${token}` }, body: await f.text() });
      const r = await res.json();
      if (!res.ok) throw new Error(r.error || 'Couldn’t read the file');
      setFile({ name: f.name, ...r });
    } catch (e: any) { setError(e.message); }
  };
  // The last row wins when a file has the same question twice; questions already here are updated
  const unique = (file?.replies || []).filter((x, i, all) => !all.slice(i + 1).some(y => sameQuestion(x.question, y.question)));
  const fresh = unique.filter(x => !list.some(t => sameQuestion(t.question, x.question)));
  const addFile = () => {
    const updated = list.map(t => { const x = unique.find(y => sameQuestion(y.question, t.question)); return x ? { ...t, answer: x.answer, exact: x.exact, enabled: (x.enabled ?? t.enabled) && !hasBlanks(x) } : t; });
    onChange([...fresh.map(x => ({ ...x, id: newId(), enabled: (x.enabled ?? true) && !hasBlanks(x) })), ...updated]);
    setFile(null);
  };
  // A copy to keep: the same columns Import CSV reads, so it can be brought back
  const download = () => {
    const cell = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const rows = [['Question', 'Reply', 'Word for word', 'In use'], ...list.map(t => [t.question, t.answer, t.exact ? 'yes' : 'no', t.enabled ? 'yes' : 'no'])];
    const url = URL.createObjectURL(new Blob(['\uFEFF' + rows.map(r => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = `ai-replies-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const add = () => { const t = blank(); setQ(''); setFilter('all'); onChange([t, ...list]); setOpen(t.id); };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {list.length > 5 && (
          <label className="relative flex-1 min-w-[180px]">
            <Search className="w-4 h-4 text-faint absolute left-3 top-1/2 -translate-y-1/2" />
            <input className="ic-input !pl-9" value={q} onChange={e => setQ(e.target.value)} placeholder="Search replies" aria-label="Search replies" />
          </label>
        )}
        {!ro && <button type="button" className="ic-btn-secondary shrink-0" onClick={add} disabled={list.length >= MAX}><Plus className="w-4 h-4" /> Add reply</button>}
        {!ro && <button type="button" className="ic-btn-ghost shrink-0" onClick={() => picker.current?.click()}><Upload className="w-4 h-4" /> Import CSV</button>}
        {list.length > 0 && <button type="button" className="ic-btn-ghost shrink-0" onClick={download}><Download className="w-4 h-4" /> Download a copy</button>}
        {!ro && starters.length > 0 && <button type="button" className="ic-btn-ghost shrink-0" disabled={list.length + starters.length > MAX} onClick={() => { onChange([...list, ...starters]); setFilter('all'); }}><Sparkles className="w-4 h-4" /> Add streaming app starters ({starters.length})</button>}
        <input ref={picker} type="file" accept=".csv,text/csv" className="hidden" aria-label="CSV file of replies" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) readFile(f); }} />
      </div>
      {error && <p className="text-[13px] text-red-600">{error}</p>}
      {file && (
        <div className="rounded-xl border border-line p-3.5 flex flex-col gap-2.5 text-[13px]">
          <p className="text-[14px] font-medium text-ink">{file.name}: {fresh.length} new, {unique.length - fresh.length} already here (their reply is updated)</p>
          <div className="max-h-56 overflow-y-auto flex flex-col gap-1.5">
            {unique.map((x, i) => <div key={i}><span className="block truncate text-ink">{x.question}</span><span className="block truncate text-muted">{x.answer}</span></div>)}
          </div>
          {file.problems.length > 0 && <p className="text-amber-700 dark:text-amber-300">Skipped: {file.problems.slice(0, 5).join('; ')}{file.problems.length > 5 ? ` and ${file.problems.length - 5} more` : ''}</p>}
          {list.length + fresh.length > MAX && <p className="text-red-600">That’s over {MAX} replies in total. Remove some first.</p>}
          <div className="flex gap-2">
            <button type="button" className="ic-btn-secondary" disabled={!unique.length || list.length + fresh.length > MAX} onClick={addFile}>Add to the list</button>
            <button type="button" className="ic-btn-ghost" onClick={() => setFile(null)}>Cancel</button>
          </div>
        </div>
      )}
      {list.length > 5 && (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter replies">
          {([['all', 'All', list.length], ['on', 'In use', list.filter(t => t.enabled).length], ['off', 'Off', list.filter(t => !t.enabled).length], ['blanks', 'To fill in', list.filter(hasBlanks).length]] as const).map(([k, label, n]) => (
            <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)} className={`px-2.5 py-1 rounded-full text-[12.5px] border border-line ${filter === k ? 'bg-ink text-on-ink' : 'text-muted hover:text-ink'}`}>{label} {n}</button>
          ))}
        </div>
      )}
      {list.length > 0 && <p className="text-[13px] text-muted">If the AI can’t be reached, a question that closely matches one of these still gets its reply, as written. Anything else goes to your team.</p>}
      {list.length === 0 && <p className="text-[13px] text-muted">Nothing taught yet. Start with the questions your team answers most often, or import a CSV with a question and a reply column.</p>}
      {shown.map(t => open === t.id ? (
        <div key={t.id} className="rounded-xl border border-line p-3.5 flex flex-col gap-3">
          <label className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium text-ink">When customers ask</span>
            <textarea className="ic-textarea" rows={2} autoFocus={!t.question} disabled={ro} maxLength={500} value={t.question} placeholder="Can I get my money back? How do refunds work?" onChange={e => set(t.id, { question: e.target.value, ...(hasBlanks({ ...t, question: e.target.value }) ? { enabled: false } : {}) })} />
            <span className="text-[12.5px] text-muted">A topic or a few example questions. Other wordings and languages match too.</span>
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium text-ink">Reply</span>
            <textarea className="ic-textarea" rows={4} disabled={ro} maxLength={2000} value={t.answer} placeholder="Refunds take 5–7 working days and go back to the way you paid." onChange={e => set(t.id, { answer: e.target.value, ...(hasBlanks({ ...t, answer: e.target.value }) ? { enabled: false } : {}) })} />
            {hasBlanks(t) && <span className="text-[12.5px] text-amber-700 dark:text-amber-300">Replace the {'{{…}}'} parts with your own details, then turn it on.</span>}
          </label>
          <label className="flex items-start gap-2.5">
            <input type="checkbox" className="mt-1" disabled={ro} checked={t.exact} onChange={e => set(t.id, { exact: e.target.checked })} />
            <span className="flex flex-col"><span className="text-[14px] text-ink">Send word for word</span><span className="text-[13px] text-muted">Otherwise it uses these facts in its own words, in the customer’s language.</span></span>
          </label>
          <label className="flex items-center gap-2.5">
            <input type="checkbox" disabled={ro || hasBlanks(t)} checked={t.enabled} onChange={e => set(t.id, { enabled: e.target.checked })} />
            <span className="text-[14px] text-ink">Use this reply</span>
          </label>
          {blockedBy(t) && <p className="text-[12.5px] text-amber-700 dark:text-amber-300">Messages with “{blockedBy(t)}” always go to a person, so this reply isn’t used for them. Change that under Handing over.</p>}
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
            {hasBlanks(t) && <span className="ic-badge text-[12px] shrink-0">To fill in</span>}
            {!t.enabled && <span className="ic-badge text-[12px] shrink-0">Off</span>}
          </span>
          <span className="block truncate text-[13px] text-muted">{t.answer || 'No reply yet'}</span>
        </button>
      ))}
      {list.length > 0 && shown.length === 0 && <p className="text-[13px] text-muted">No replies match.</p>}
    </div>
  );
}
