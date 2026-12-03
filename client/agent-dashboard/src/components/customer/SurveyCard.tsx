import { useEffect, useRef, useState } from 'react';
import { Check, CheckCircle2, Star, X } from 'lucide-react';
import { SurveyAnswer, SurveyQuestion } from '../../../../../shared/src/types';
import { EMOJI } from '../settings/SurveyParts';

export type SurveyMessage = { id: string; title?: string; body: string; questions: SurveyQuestion[]; thanks?: string };

/** Black or white text, whichever reads on the brand colour. */
function onColor(hex: string) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return '#fff';
  const n = parseInt(m[1], 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b > 160 ? '#000' : '#fff';
}

/**
 * A survey (Settings › Proactive messages › Survey) popping up from the launcher, one question at a time:
 * stars, emoji, 0–10 and single choices move on by themselves; several choices and text answers have Next.
 * Answers are saved after every step, so a half-finished survey still counts. Same steps as the apps.
 */
export default function SurveyCard({ survey, color, t, onAnswer, onClose }: {
  survey: SurveyMessage;
  color: string;
  t: (key: 'next' | 'skip' | 'submit' | 'stepOf' | 'notLikely' | 'veryLikely' | 'typeAnswer' | 'surveyThanks', vars?: Record<string, string>) => string;
  onAnswer: (answers: Record<string, SurveyAnswer>, done: boolean) => void;
  /** Closed: `finished` is true after the thank-you. */
  onClose: (finished: boolean) => void;
}) {
  const qs = survey.questions;
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<Record<string, SurveyAnswer>>({});
  const [picked, setPicked] = useState<string[]>([]);
  const [text, setText] = useState('');
  const [finished, setFinished] = useState(false);
  const stepRef = useRef(0);
  stepRef.current = step;
  const q = qs[step];
  const isLast = step >= qs.length - 1;
  const hasIntro = step === 0 && !finished && (!!survey.title || !!survey.body);
  const ink = onColor(color);

  useEffect(() => {
    if (!finished) return;
    const id = setTimeout(() => onClose(true), 2500);
    return () => clearTimeout(id);
  }, [finished]); // eslint-disable-line react-hooks/exhaustive-deps

  const advance = (v: SurveyAnswer | null) => {
    const next = { ...answers };
    if (v === null) delete next[q.id]; else next[q.id] = v;
    setAnswers(next);
    onAnswer(next, isLast);
    if (isLast) setFinished(true);
    else { setStep(step + 1); setPicked([]); setText(''); }
  };
  /** A one-tap answer: show it chosen for a moment, then move on. */
  const choose = (v: SurveyAnswer) => {
    setAnswers(a => ({ ...a, [q.id]: v }));
    const at = step;
    setTimeout(() => { if (stepRef.current === at) advance(v); }, 350);
  };
  const current = typeof answers[q?.id] === 'number' ? (answers[q.id] as number) : null;
  const needsButton = q && (q.type === 'text' || (q.type === 'choice' && q.multiple));
  const canGo = q?.type === 'text' ? !!text.trim() : picked.length > 0;

  return (
    <div className="w-[360px] max-w-[calc(100vw-24px)] rounded-3xl bg-white text-slate-900 shadow-2xl border border-slate-200 px-5 pt-4 pb-5" role="dialog" aria-label={survey.title || 'Survey'}>
      <div className="h-1 rounded-full bg-slate-200 overflow-hidden mb-4">
        <div className="h-full rounded-full transition-all duration-200" style={{ width: `${((finished ? qs.length : step) / Math.max(qs.length, 1)) * 100}%`, background: color }} />
      </div>
      <div className="flex items-start gap-3">
        <div className="flex-1 min-w-0 pt-1">
          {hasIntro ? (
            <>
              {survey.title && <p className="text-[16px] font-semibold">{survey.title}</p>}
              {survey.body && <p className="text-[14px] text-slate-500 mt-0.5">{survey.body}</p>}
            </>
          ) : q && !finished && <p className="text-[16px] font-semibold">{q.prompt}</p>}
        </div>
        <button onClick={() => onClose(finished)} aria-label="Close" className="w-[30px] h-[30px] shrink-0 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center"><X className="w-4 h-4" /></button>
      </div>

      {finished ? (
        <div className="py-6 flex flex-col items-center gap-2.5">
          <CheckCircle2 className="w-11 h-11" style={{ color }} />
          <p className="text-[16px] font-semibold text-center">{survey.thanks || t('surveyThanks')}</p>
        </div>
      ) : q && (
        <>
          {hasIntro && <p className="text-[16px] font-semibold mt-3.5">{q.prompt}</p>}
          <div className="mt-4">
            {q.type === 'rating' && (
              <div className="flex justify-center gap-2.5">
                {[1, 2, 3, 4, 5].map(n => (
                  <button key={n} aria-label={`${n} of 5`} onClick={() => choose(n)}>
                    <Star className="w-8 h-8" style={(current ?? 0) >= n ? { color, fill: color } : { color: '#c7c7c7', fill: '#c7c7c7' }} />
                  </button>
                ))}
              </div>
            )}
            {q.type === 'emoji' && (
              <div className="flex justify-between px-2">
                {EMOJI.map((e, i) => (
                  <button key={e} aria-label={`${i + 1} of 5`} onClick={() => choose(i + 1)}
                    className="text-[34px] transition-transform" style={{ transform: current === i + 1 ? 'scale(1.2)' : undefined, opacity: current === null || current === i + 1 ? 1 : 0.45 }}>{e}</button>
                ))}
              </div>
            )}
            {q.type === 'nps' && (
              <>
                <div className="grid grid-cols-11 gap-1">
                  {Array.from({ length: 11 }, (_, n) => (
                    <button key={n} onClick={() => choose(n)} className="h-9 rounded-lg border text-[13px] font-medium"
                      style={current === n ? { background: color, borderColor: color, color: ink } : { borderColor: '#d9d9d9' }}>{n}</button>
                  ))}
                </div>
                <div className="mt-1.5 flex justify-between text-[12px] text-slate-500">
                  <span>{t('notLikely')}</span><span>{t('veryLikely')}</span>
                </div>
              </>
            )}
            {q.type === 'choice' && (
              <div className="flex flex-col gap-2">
                {(q.options || []).map(o => {
                  const on = picked.includes(o);
                  return (
                    <button key={o} onClick={() => {
                      if (q.multiple) setPicked(p => (p.includes(o) ? p.filter(x => x !== o) : [...p, o]));
                      else { setPicked([o]); choose([o]); }
                    }} className="flex items-center gap-2.5 px-3.5 py-3 rounded-xl border text-left text-[14px]"
                      style={on ? { borderColor: color, background: `${color}14` } : { borderColor: '#dedede' }}>
                      {q.multiple ? (
                        <span className="w-5 h-5 shrink-0 rounded-[5px] border-[1.5px] flex items-center justify-center" style={on ? { background: color, borderColor: color } : { borderColor: '#b3b3b3' }}>
                          {on && <Check className="w-3.5 h-3.5" strokeWidth={3} style={{ color: ink }} />}
                        </span>
                      ) : (
                        <span className="w-5 h-5 shrink-0 rounded-full" style={{ border: on ? `6px solid ${color}` : '1.5px solid #b3b3b3' }} />
                      )}
                      {o}
                    </button>
                  );
                })}
              </div>
            )}
            {q.type === 'text' && (
              <textarea value={text} onChange={e => setText(e.target.value)} rows={3} placeholder={t('typeAnswer')}
                className="w-full resize-none rounded-xl border border-slate-300 px-3 py-2.5 text-[14px] outline-none bg-white"
                onFocus={e => (e.currentTarget.style.borderColor = color)} onBlur={e => (e.currentTarget.style.borderColor = '')} />
            )}
          </div>
          <div className="mt-4 flex items-center gap-2">
            <span className="text-[13px] text-slate-500 flex-1">{t('stepOf', { n: String(step + 1), total: String(qs.length) })}</span>
            {!q.required && <button onClick={() => advance(null)} className="text-[14px] text-slate-500 hover:text-slate-700 px-1.5 py-1">{t('skip')}</button>}
            {needsButton && (
              <button disabled={!canGo} onClick={() => advance(q.type === 'text' ? text.trim() : picked)}
                className="h-[38px] px-5 rounded-full text-[14px] font-semibold disabled:opacity-40" style={{ background: color, color: ink }}>
                {isLast ? t('submit') : t('next')}
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
