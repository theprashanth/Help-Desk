import { useCallback, useEffect, useState } from 'react';
import { BookOpenCheck, Loader2 } from 'lucide-react';
import { AiSuggestion, AiTraining } from '../../../../../shared/src/types';
import { BACKEND_URL } from './shared';
import { hasBlanks } from './aiStarterPack';

type Status = {
  running: boolean; read: number; total: number; unread: number;
  last: { at: string; read: number; found: number; error?: string } | null;
  suggestions: AiSuggestion[];
};
const chats = (n: number) => `${n} ${n === 1 ? 'chat' : 'chats'}`;

/** Settings › AI Agent › Learn from your chats: replies found in finished conversations, to add or skip one by one. */
export default function AiLearning({ token, aiReady, onAdded }: { token: string | null; aiReady: boolean; onAdded: (t: AiTraining) => void }) {
  const [s, setS] = useState<Status | null>(null);
  const [edits, setEdits] = useState<Record<string, { question: string; answer: string }>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [all, setAll] = useState(false);

  const call = useCallback(async (path = '', body?: object) => {
    const res = await fetch(`${BACKEND_URL}/api/ai-agent/learning${path}`, {
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
    });
    const r = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(r.error || 'Something went wrong');
    return r;
  }, [token]);

  useEffect(() => { call().then(setS).catch(e => setError(e.message)); }, [call]);
  useEffect(() => {
    if (!s?.running) return;
    const t = setInterval(() => { call().then(setS).catch(() => {}); }, 2000);
    return () => clearInterval(t);
  }, [s?.running, call]);

  const start = async () => {
    setError(null);
    try { setS(await call('', {})); } catch (e: any) { setError(e.message); }
  };
  const decide = async (x: AiSuggestion, action: 'add' | 'skip') => {
    setBusy(x.id); setError(null);
    try {
      const r = await call(`/${x.id}`, { action, ...(action === 'add' ? edits[x.id] : {}) });
      if (r.training) onAdded(r.training);
      setS(cur => cur && { ...cur, suggestions: cur.suggestions.filter(y => y.id !== x.id) });
    } catch (e: any) { setError(e.message); }
    setBusy(null);
  };

  if (!s) return error ? <p className="text-[13px] text-red-600">{error}</p> : null;
  const shown = all ? s.suggestions : s.suggestions.slice(0, 10);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="ic-btn-secondary disabled:opacity-50" onClick={start} disabled={s.running || !s.unread || !aiReady}>
          {s.running ? <Loader2 className="w-4 h-4 animate-spin" /> : <BookOpenCheck className="w-4 h-4" />}
          {s.running ? 'Reading…' : 'Read finished chats'}
        </button>
        <span className="text-[13px] text-muted">
          {s.running ? (s.total ? `${s.read} of ${chats(s.total)} read` : 'Starting')
            : s.unread ? `${chats(s.unread)} not read yet` : 'All finished chats are read'}
        </span>
      </div>
      {error && <p className="text-[13px] text-red-600">{error}</p>}
      {!s.running && s.last?.error && <p className="text-[13px] text-amber-700 dark:text-amber-300 break-words">It read {chats(s.last.read)}, then had a problem: {s.last.error}{s.unread ? " Try again to read the rest." : ""}</p>}
      {!s.running && s.last && !s.last.error && s.suggestions.length === 0 && <p className="text-[13px] text-muted">No new replies to suggest. Last read {new Date(s.last.at).toLocaleString()}.</p>}
      {shown.map(x => {
        const e = edits[x.id] || { question: x.question, answer: x.answer };
        const set = (patch: Partial<typeof e>) => setEdits(all => ({ ...all, [x.id]: { ...e, ...patch } }));
        return (
          <div key={x.id} className="rounded-xl border border-line p-3.5 flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-muted">
              <span>Asked in {chats(x.chats.length)}</span>
              {x.chats.slice(0, 3).map((id, i) => <a key={id} className="underline hover:text-ink" href={`/agent/inbox?conversation=${encodeURIComponent(id)}`} target="_blank" rel="noreferrer">Chat {i + 1}</a>)}
            </div>
            <label className="flex flex-col gap-1.5">
              <span className="text-[13px] font-medium text-ink">When customers ask</span>
              <textarea className="ic-textarea" rows={2} maxLength={500} value={e.question} onChange={ev => set({ question: ev.target.value })} />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-[13px] font-medium text-ink">Reply</span>
              <textarea className="ic-textarea" rows={3} maxLength={2000} value={e.answer} onChange={ev => set({ answer: ev.target.value })} />
            </label>
            {x.varies && <p className="text-[12.5px] text-amber-700 dark:text-amber-300">Your team answered this in different ways. Check that this is the right one.</p>}
            {hasBlanks(e) && <p className="text-[12.5px] text-amber-700 dark:text-amber-300">Replace the {'{{…}}'} parts, or add it now and it stays off until you do.</p>}
            <div className="flex gap-2">
              <button type="button" className="ic-btn-secondary" disabled={busy === x.id || !e.question.trim() || !e.answer.trim()} onClick={() => decide(x, 'add')}>Add this reply</button>
              <button type="button" className="ic-btn-ghost" disabled={busy === x.id} onClick={() => decide(x, 'skip')}>Skip</button>
            </div>
          </div>
        );
      })}
      {s.suggestions.length > shown.length && <button type="button" className="ic-btn-ghost self-start" onClick={() => setAll(true)}>Show {s.suggestions.length - shown.length} more</button>}
    </div>
  );
}
