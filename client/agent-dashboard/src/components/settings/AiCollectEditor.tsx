import { Plus, Trash2 } from 'lucide-react';
import { AiCollect } from '../../../../../shared/src/types';
import { newId, ottCollect, sameQuestion } from './aiStarterPack';

/** Settings › AI Agent › Details to collect: what to ask for before this kind of problem goes to the team. */
export default function AiCollectEditor({ list, ro, onChange }: { list: AiCollect[]; ro: boolean; onChange: (list: AiCollect[]) => void }) {
  const set = (id: string, patch: Partial<AiCollect>) => onChange(list.map(c => (c.id === id ? { ...c, ...patch } : c)));
  const starters = ottCollect().filter(c => !list.some(x => sameQuestion(x.topic, c.topic)));
  return (
    <div className="flex flex-col gap-3">
      {list.length === 0 && <p className="text-[13px] text-muted">Nothing yet: it hands over without asking for details.</p>}
      {list.map(c => (
        <div key={c.id} className="rounded-xl border border-line p-3.5 flex flex-col gap-2.5">
          <label className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium text-ink">Problem</span>
            <input className="ic-input" disabled={ro} maxLength={200} value={c.topic} placeholder="Paid but the plan isn’t active" onChange={e => set(c.id, { topic: e.target.value })} />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium text-ink">Ask for</span>
            <input className="ic-input" disabled={ro} maxLength={300} value={c.details} placeholder="payment ID, date, registered mobile number" onChange={e => set(c.id, { details: e.target.value })} />
          </label>
          {!ro && <button type="button" className="ic-btn-ghost self-end" onClick={() => onChange(list.filter(x => x.id !== c.id))}><Trash2 className="w-4 h-4" /> Remove</button>}
        </div>
      ))}
      {!ro && list.length < 20 && (
        <div className="flex flex-wrap gap-2">
          <button type="button" className="ic-btn-secondary" onClick={() => onChange([...list, { id: newId(), topic: '', details: '' }])}><Plus className="w-4 h-4" /> Add problem</button>
          {starters.length > 0 && <button type="button" className="ic-btn-ghost" onClick={() => onChange([...list, ...starters].slice(0, 20))}>Add streaming app examples</button>}
        </div>
      )}
    </div>
  );
}
