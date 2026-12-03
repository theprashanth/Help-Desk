import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Crosshair, Plus, X } from 'lucide-react';
import { TourStep } from '../../../../../shared/src/types';

/** A new step gets a temporary id; the server keeps it. */
export const blankStep = (): TourStep => ({ id: `s_${Math.random().toString(36).slice(2, 10)}`, title: '' });

const PICK_PAGE_KEY = 'chai-shots-tour-pick-page';

/**
 * Settings: the steps of a tour. "Pick" opens your website with the Messenger installed; you click the
 * element there and its selector comes back here (messenger.js does the picking).
 */
export function TourEditor({ steps, ro, onChange, onPreview }: {
  steps: TourStep[]; ro: boolean; onChange: (steps: TourStep[]) => void; onPreview: (i: number) => void;
}) {
  const [page, setPage] = useState(() => localStorage.getItem(PICK_PAGE_KEY) || '');
  const [picking, setPicking] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const stepsRef = useRef(steps);
  stepsRef.current = steps;
  const set = (i: number, patch: Partial<TourStep>) => onChange(steps.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const move = (i: number, by: number) => { const ss = [...steps]; [ss[i], ss[i + by]] = [ss[i + by], ss[i]]; onChange(ss); };

  // The picked element comes back from the site's window
  useEffect(() => {
    if (picking === null) return;
    const onMessage = (e: MessageEvent) => {
      const d = e.data;
      if (!d || d.source !== 'chai-shots-picker' || typeof d.selector !== 'string') return;
      const sel = d.selector.slice(0, 300);
      onChange(stepsRef.current.map((s, j) => (j === picking ? { ...s, selector: sel } : s)));
      onPreview(picking);
      setPicking(null);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [picking]); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = (i: number) => {
    setError(null);
    let url: URL;
    try { url = new URL(page.trim()); if (!/^https?:$/.test(url.protocol)) throw new Error(); } catch { setError('Enter the page of your website to pick from (https://…)'); return; }
    localStorage.setItem(PICK_PAGE_KEY, url.href);
    url.hash = 'chaishots-pick';
    const w = window.open(url.href, 'chai-shots-picker');
    if (!w) { setError('Allow pop-ups for this page to pick on your site'); return; }
    setPicking(i);
  };

  return (
    <div className="flex flex-col gap-3">
      <div>
        <label className="ic-label">Your website page (to pick elements on)</label>
        <input className="ic-input" disabled={ro} value={page} placeholder="https://example.com/dashboard" onChange={e => setPage(e.target.value)} />
        <p className="mt-1 text-[12.5px] text-faint">The page needs the Messenger installed. Press “Pick” on a step, then click the element on your site.</p>
        {error && <p className="mt-1 text-[12.5px] text-red-600">{error}</p>}
      </div>
      {steps.map((s, i) => (
        <div key={s.id} className="rounded-xl border border-line p-3 flex flex-col gap-2.5">
          <div className="flex items-center gap-2">
            <span className="text-[13px] font-semibold text-ink">Step {i + 1}</span>
            <button type="button" onClick={() => onPreview(i)} className="text-[12.5px] text-muted hover:text-ink">Preview</button>
            {!ro && (
              <span className="ml-auto flex items-center gap-1">
                <button type="button" aria-label={`Move step ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)} className="text-muted hover:text-ink disabled:opacity-30"><ArrowUp className="w-4 h-4" /></button>
                <button type="button" aria-label={`Move step ${i + 1} down`} disabled={i === steps.length - 1} onClick={() => move(i, 1)} className="text-muted hover:text-ink disabled:opacity-30"><ArrowDown className="w-4 h-4" /></button>
                {steps.length > 1 && <button type="button" aria-label={`Remove step ${i + 1}`} onClick={() => onChange(steps.filter((_, j) => j !== i))} className="text-muted hover:text-red-600"><X className="w-4 h-4" /></button>}
              </span>
            )}
          </div>
          <input className="ic-input" disabled={ro} value={s.title} maxLength={80} placeholder="This is your inbox" onChange={e => set(i, { title: e.target.value })} />
          <textarea className="ic-textarea" rows={2} disabled={ro} value={s.body || ''} maxLength={300} placeholder="New conversations land here. (optional)" onChange={e => set(i, { body: e.target.value || undefined })} />
          <div className="flex items-center gap-2">
            <input className="ic-input flex-1 font-mono text-[12.5px]" disabled={ro} value={s.selector || ''} maxLength={300} placeholder="Element (CSS selector) — empty = centred on the page"
              onChange={e => set(i, { selector: e.target.value || undefined })} />
            {!ro && (
              <button type="button" onClick={() => pick(i)} className="ic-btn-ghost h-9 shrink-0">
                <Crosshair className="w-4 h-4" /> {picking === i ? 'Picking… (click it on your site)' : 'Pick'}
              </button>
            )}
          </div>
        </div>
      ))}
      {steps.length < 8 && !ro && <button type="button" onClick={() => { onChange([...steps, blankStep()]); onPreview(steps.length); }} className="ic-btn-ghost self-start"><Plus className="w-4 h-4" /> Add step</button>}
    </div>
  );
}

/** Settings preview: one step, pointing at a stand-in for the element (or centred). */
export function TourPreview({ steps, step, onStep }: { steps: TourStep[]; step: number; onStep: (n: number) => void }) {
  const s = steps[Math.max(0, Math.min(step, steps.length - 1))];
  const i = steps.indexOf(s);
  const last = i >= steps.length - 1;
  const card = (
    <div className="bg-surface rounded-xl shadow-card border border-line p-3.5 w-[250px]">
      <div className="flex items-start gap-2">
        <p className="flex-1 text-[14px] font-semibold text-ink">{s?.title || 'Step title'}</p>
        <X className="w-4 h-4 text-muted shrink-0" />
      </div>
      {s?.body && <p className="text-[12.5px] text-muted mt-1">{s.body}</p>}
      <div className="mt-3 flex items-center gap-2">
        <span className="text-[11.5px] text-faint flex-1">{i + 1} of {steps.length}</span>
        {i > 0 && <button type="button" onClick={() => onStep(i - 1)} className="text-[12.5px] text-muted">Back</button>}
        <button type="button" onClick={() => !last && onStep(i + 1)} className="px-3 py-1 rounded-full bg-ink text-on-ink text-[12.5px] font-medium">{last ? 'Done' : 'Next'}</button>
      </div>
    </div>
  );
  return (
    <div className="relative min-h-[380px] bg-subtle/60 p-4">
      <div className="absolute inset-0 bg-black/35" />
      {s?.selector ? (
        <div className="relative flex flex-col items-start gap-2 pt-6 pl-4">
          <div className="rounded-lg bg-surface ring-4 ring-white/70 px-3 py-2 text-[12px] font-mono text-muted max-w-[260px] truncate">{s.selector}</div>
          <div className="ml-5 w-3 h-3 rotate-45 bg-surface -mb-3.5 relative z-10 border-l border-t border-line" />
          {card}
        </div>
      ) : (
        <div className="relative flex items-center justify-center min-h-[350px]">{card}</div>
      )}
    </div>
  );
}
