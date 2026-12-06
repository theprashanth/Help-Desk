import { Plus, Trash2 } from 'lucide-react';
import { AiNote } from '../../../../../shared/src/types';
import { newId } from './aiStarterPack';

const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/** Settings › AI Agent › Your routine and today: short facts with optional dates. Saved with the page's Save button. */
export default function AiNotesEditor({ list, ro, today, timezone, onChange }: {
  list: AiNote[]; ro: boolean; today: string; timezone: string; onChange: (list: AiNote[]) => void;
}) {
  const set = (id: string, patch: Partial<AiNote>) => onChange(list.map(n => {
    if (n.id !== id) return n;
    const next = { ...n, ...patch };
    if (!next.from) delete next.from;
    if (!next.until) delete next.until;
    return next;
  }));
  const add = (until?: string) => onChange([{ id: newId(), text: '', ...(until ? { from: until, until } : {}) }, ...list]);
  const status = (n: AiNote) => (n.until && n.until < today ? { text: 'Ended, no longer used', off: true }
    : n.from && n.from > today ? { text: `Starts ${day(n.from)}`, off: true }
      : { text: n.until ? (n.until === today ? 'In use, last day' : `In use until ${day(n.until)}`) : 'Always in use', off: false });

  return (
    <div className="flex flex-col gap-3">
      {!ro && list.length < 50 && (
        <div className="flex flex-wrap gap-2">
          <button type="button" className="ic-btn-secondary" onClick={() => add()}><Plus className="w-4 h-4" /> Add to routine</button>
          <button type="button" className="ic-btn-ghost" onClick={() => add(today)}><Plus className="w-4 h-4" /> Add for today only</button>
        </div>
      )}
      {list.length === 0 && <p className="text-[13px] text-muted">Nothing yet. For example: “New episodes come out every Friday at 6 PM”, “Refunds are processed on Mondays”, or for today only: “UPI payments are slow, cards work”.</p>}
      {list.map(n => (
        <div key={n.id} className={`rounded-xl border border-line p-3.5 flex flex-col gap-2.5 ${status(n).off ? 'opacity-70' : ''}`}>
          <textarea className="ic-textarea" aria-label="Note" rows={2} autoFocus={!n.text} disabled={ro} maxLength={300} value={n.text} placeholder="New episodes come out every Friday at 6 PM" onChange={e => set(n.id, { text: e.target.value })} />
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[13px] text-muted">
            <label className="flex items-center gap-2">From <input type="date" className="ic-input !w-auto" disabled={ro} value={n.from || ''} max={n.until} onChange={e => set(n.id, { from: e.target.value })} /></label>
            <label className="flex items-center gap-2">Last day <input type="date" className="ic-input !w-auto" disabled={ro} value={n.until || ''} min={n.from} onChange={e => set(n.id, { until: e.target.value })} /></label>
            <span>{status(n).text}</span>
            {!ro && <button type="button" className="ic-btn-ghost ml-auto" onClick={() => onChange(list.filter(x => x.id !== n.id))}><Trash2 className="w-4 h-4" /> Remove</button>}
          </div>
        </div>
      ))}
      {today && <p className="text-[12.5px] text-muted">It also knows the date, the time and your office hours. Today is {day(today)} in {timezone}; the time zone is in Settings › General.</p>}
    </div>
  );
}
