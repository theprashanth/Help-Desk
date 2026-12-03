import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Star, X } from 'lucide-react';
import { SurveyAnswer, SurveyQuestion } from '../../../../../shared/src/types';

export const QUESTION_TYPES: [SurveyQuestion['type'], string][] = [
  ['rating', 'Star rating (1–5)'],
  ['nps', 'NPS (0–10)'],
  ['emoji', 'Emoji scale'],
  ['choice', 'Multiple choice'],
  ['text', 'Text answer'],
];
/** The emoji scale, worst to best (same faces in the Messenger and the apps). */
export const EMOJI = ['😡', '😕', '😐', '🙂', '😍'];

/** Settings preview: one question at a time, as people see it in the Messenger and the apps. */
export function SurveyPreview({ title, intro, questions, step, onStep }: {
  title: string; intro: string; questions: SurveyQuestion[]; step: number; onStep: (n: number) => void;
}) {
  const q = questions[Math.max(0, step)];
  const last = step >= questions.length - 1;
  return (
    <div className="p-4 pt-16 min-h-[380px] flex flex-col justify-end">
      <div className="bg-surface rounded-2xl shadow-card border border-line p-4">
        <div className="flex items-start gap-2">
          <div className="flex-1 min-w-0">
            {title && step === 0 && <p className="text-[15px] font-semibold text-ink">{title}</p>}
            {intro && step === 0 && <p className="text-[13px] text-muted mt-0.5">{intro}</p>}
          </div>
          <X className="w-4 h-4 text-muted shrink-0" />
        </div>
        <p className={`text-[14px] font-medium text-ink ${(title || intro) && step === 0 ? 'mt-3' : ''}`}>{q?.prompt || 'Your question'}</p>
        <div className="mt-3">
          {q?.type === 'rating' && <div className="flex gap-1.5">{[1, 2, 3, 4, 5].map(n => <Star key={n} className="w-7 h-7 text-line" />)}</div>}
          {q?.type === 'emoji' && <div className="flex justify-between text-[26px]">{EMOJI.map(e => <span key={e}>{e}</span>)}</div>}
          {q?.type === 'nps' && (
            <>
              <div className="grid grid-cols-11 gap-1">{Array.from({ length: 11 }, (_, n) => <span key={n} className="h-7 rounded-md border border-line text-[12px] text-ink flex items-center justify-center">{n}</span>)}</div>
              <div className="mt-1 flex justify-between text-[11px] text-faint"><span>Not likely</span><span>Very likely</span></div>
            </>
          )}
          {q?.type === 'choice' && (
            <div className="flex flex-col gap-1.5">
              {(q.options || []).filter(o => o.trim()).map(o => <span key={o} className="px-3 py-2 rounded-lg border border-line text-[13px] text-ink">{o}</span>)}
            </div>
          )}
          {q?.type === 'text' && <div className="h-16 rounded-lg border border-line px-3 py-2 text-[13px] text-faint">Type your answer…</div>}
        </div>
        <div className="mt-4 flex items-center justify-between">
          <div className="flex items-center gap-1">
            <button type="button" aria-label="Previous question" disabled={step <= 0} onClick={() => onStep(step - 1)} className="text-muted disabled:opacity-30"><ChevronLeft className="w-4 h-4" /></button>
            <span className="text-[12px] text-faint">{Math.max(1, step + 1)} of {questions.length}</span>
            <button type="button" aria-label="Next question" disabled={last} onClick={() => onStep(step + 1)} className="text-muted disabled:opacity-30"><ChevronRight className="w-4 h-4" /></button>
          </div>
          <span className="flex items-center gap-3">
            {!q?.required && <span className="text-[13px] text-muted">Skip</span>}
            {(q?.type === 'choice' && q.multiple) || q?.type === 'text' || last
              ? <span className="px-4 py-1.5 rounded-full bg-ink text-on-ink text-[13px] font-medium">{last ? 'Submit' : 'Next'}</span>
              : null}
          </span>
        </div>
      </div>
    </div>
  );
}

type Response = { id: string; customer: { id: string; name: string; email: string }; answers: Record<string, SurveyAnswer>; completedAt: string | null; updatedAt?: string };

/** Results under a saved survey: a summary per question and everyone's answers, with a CSV download. */
export default function SurveyResults({ id, questions, call }: {
  id: string; questions: SurveyQuestion[]; call: (method: string, path: string) => Promise<any>;
}) {
  const [list, setList] = useState<Response[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setList(null); call('GET', `/outbound/${id}/responses`).then(setList).catch(e => setError(e.message)); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const download = () => {
    if (!list) return;
    const cell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = [
      ['Name', 'Email', 'Completed', ...questions.map(q => q.prompt)],
      ...list.map(r => [r.customer.name, r.customer.email, r.completedAt ? 'Yes' : 'No', ...questions.map(q => {
        const a = r.answers[q.id];
        return Array.isArray(a) ? a.join('; ') : a ?? '';
      })]),
    ];
    const blob = new Blob([rows.map(r => r.map(cell).join(',')).join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'survey-responses.csv'; a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="pt-4 border-t border-line">
      <div className="flex items-center gap-2 mb-3">
        <p className="ic-section-title">Results</p>
        {list && <span className="text-[13px] text-muted">{list.length} {list.length === 1 ? 'response' : 'responses'} · {list.filter(r => r.completedAt).length} completed</span>}
        {list && list.length > 0 && <button type="button" onClick={download} className="ic-btn-ghost ml-auto h-8"><Download className="w-4 h-4" /> Download CSV</button>}
      </div>
      {error && <p className="text-[13px] text-red-600">{error}</p>}
      {!list && !error && <p className="text-[13px] text-muted">Loading…</p>}
      {list && list.length === 0 && <p className="text-[13px] text-muted">No answers yet. They appear here as people answer, even if they stop part-way.</p>}
      {list && list.length > 0 && (
        <div className="flex flex-col gap-3">
          {questions.map((q, i) => <QuestionSummary key={q.id} n={i + 1} q={q} answers={list.map(r => ({ who: r.customer.name, a: r.answers[q.id] })).filter(x => x.a !== undefined)} />)}
        </div>
      )}
    </div>
  );
}

function Bar({ label, count, total }: { label: string; count: number; total: number }) {
  const pct = total ? Math.round((count / total) * 100) : 0;
  return (
    <div className="grid grid-cols-[minmax(0,140px)_minmax(0,1fr)_64px] items-center gap-2 text-[13px]">
      <span className="truncate text-ink">{label}</span>
      <span className="h-2 rounded-full bg-subtle overflow-hidden"><span className="block h-full bg-ink/70" style={{ width: `${pct}%` }} /></span>
      <span className="text-muted text-right tabular-nums">{count} · {pct}%</span>
    </div>
  );
}

function QuestionSummary({ n, q, answers }: { n: number; q: SurveyQuestion; answers: { who: string; a: SurveyAnswer }[] }) {
  const total = answers.length;
  const nums = answers.map(x => x.a).filter((a): a is number => typeof a === 'number');
  const avg = nums.length ? (nums.reduce((s, x) => s + x, 0) / nums.length).toFixed(1) : '–';
  let headline = '';
  if (q.type === 'rating' || q.type === 'emoji') headline = `Average ${avg} of 5`;
  if (q.type === 'nps' && nums.length) {
    const promoters = nums.filter(x => x >= 9).length, detractors = nums.filter(x => x <= 6).length;
    headline = `NPS ${Math.round(((promoters - detractors) / nums.length) * 100)} · ${promoters} promoters, ${nums.length - promoters - detractors} passives, ${detractors} detractors`;
  }
  return (
    <div className="rounded-xl border border-line p-3">
      <p className="text-[13.5px] font-medium text-ink">{n}. {q.prompt}</p>
      <p className="text-[12.5px] text-muted mb-2">{total} {total === 1 ? 'answer' : 'answers'}{headline ? ` · ${headline}` : ''}</p>
      <div className="flex flex-col gap-1.5">
        {(q.type === 'rating' || q.type === 'emoji') && [5, 4, 3, 2, 1].map(v => (
          <Bar key={v} label={q.type === 'emoji' ? EMOJI[v - 1] : '★'.repeat(v)} count={nums.filter(x => x === v).length} total={total} />
        ))}
        {q.type === 'nps' && (
          <div className="grid grid-cols-11 gap-1">
            {Array.from({ length: 11 }, (_, v) => (
              <div key={v} className="text-center">
                <div className={`h-7 rounded-md text-[12px] flex items-center justify-center ${v >= 9 ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : v <= 6 ? 'bg-red-500/10 text-red-700 dark:text-red-300' : 'bg-subtle text-ink'}`}>{nums.filter(x => x === v).length}</div>
                <div className="text-[11px] text-faint mt-0.5">{v}</div>
              </div>
            ))}
          </div>
        )}
        {q.type === 'choice' && (q.options || []).map(o => (
          <Bar key={o} label={o} count={answers.filter(x => Array.isArray(x.a) && x.a.includes(o)).length} total={total} />
        ))}
        {q.type === 'text' && answers.slice(0, 20).map((x, k) => (
          <p key={k} className="text-[13px] text-ink"><span className="text-muted">{x.who}:</span> {String(x.a)}</p>
        ))}
        {q.type === 'text' && answers.length > 20 && <p className="text-[12.5px] text-faint">and {answers.length - 20} more (Download CSV)</p>}
      </div>
    </div>
  );
}
