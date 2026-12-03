import { useState } from 'react';
import { ArrowLeft, Check, ChevronDown, ChevronRight, X } from 'lucide-react';
import { ChecklistTask } from '../../../../../shared/src/types';
import { RichText } from '../../lib/richText';

export type ChecklistItem = ChecklistTask & { done: boolean };
export type ChecklistMessage = { id: string; title: string; body: string; tasks: ChecklistItem[] };
type T = (key: 'checklistProgress' | 'markDone' | 'allDone' | 'hideChecklist', vars?: Record<string, string>) => string;

/** Black or white text, whichever reads on the brand colour. */
function onColor(hex: string) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return '#fff';
  const n = parseInt(m[1], 16);
  return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) > 160 ? '#000' : '#fff';
}

function Bar({ done, total, color }: { done: number; total: number; color: string }) {
  return (
    <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
      <div className="h-full rounded-full transition-all duration-300" style={{ width: `${total ? (done / total) * 100 : 0}%`, background: color }} />
    </div>
  );
}

/** The card on the Messenger home: title, progress, and a way to open the list. */
export function ChecklistCard({ list, color, t, onOpen }: { list: ChecklistMessage; color: string; t: T; onOpen: () => void }) {
  const done = list.tasks.filter(x => x.done).length;
  const all = done === list.tasks.length;
  return (
    <button onClick={onOpen} className="w-full text-left rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm px-4 py-3.5 flex items-center gap-3 hover:border-slate-300 dark:hover:border-slate-700">
      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold text-slate-800 dark:text-slate-100 truncate">{list.title}</p>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 mb-2">{all ? t('allDone') : t('checklistProgress', { done: String(done), total: String(list.tasks.length) })}</p>
        <Bar done={done} total={list.tasks.length} color={color} />
      </div>
      <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
    </button>
  );
}

/** The open checklist: every task, the next one open, with its button and "Mark as done". */
export function ChecklistView({ list, color, t, onBack, onDone, onHide }: {
  list: ChecklistMessage; color: string; t: T;
  onBack: () => void;
  /** A click task finished (its button or "Mark as done"). */
  onDone: (taskId: string) => void;
  onHide: () => void;
}) {
  const next = list.tasks.find(x => !x.done)?.id ?? null;
  const [open, setOpen] = useState<string | null>(next);
  const done = list.tasks.filter(x => x.done).length;
  const ink = onColor(color);
  return (
    <div className="p-4 flex flex-col gap-3 text-left">
      <div className="flex items-center gap-2">
        <button onClick={onBack} aria-label="Back" className="w-8 h-8 -ml-1 rounded-full hover:bg-slate-200/70 dark:hover:bg-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300"><ArrowLeft className="w-4 h-4" /></button>
        <span className="flex-1" />
        <button onClick={onHide} className="text-xs text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 inline-flex items-center gap-1"><X className="w-3.5 h-3.5" /> {t('hideChecklist')}</button>
      </div>
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm p-4">
        <p className="text-base font-bold text-slate-800 dark:text-slate-100">{list.title}</p>
        {list.body && <RichText className="text-sm text-slate-500 dark:text-slate-400 mt-1 whitespace-pre-wrap" text={list.body} linkClass="underline" />}
        <div className="mt-3 flex items-center gap-2">
          <div className="flex-1"><Bar done={done} total={list.tasks.length} color={color} /></div>
          <span className="text-xs text-slate-500 tabular-nums">{done}/{list.tasks.length}</span>
        </div>
        <div className="mt-3 flex flex-col divide-y divide-slate-100 dark:divide-slate-800">
          {list.tasks.map(task => {
            const expanded = open === task.id;
            return (
              <div key={task.id} className="py-2.5">
                <button onClick={() => setOpen(expanded ? null : task.id)} className="w-full flex items-center gap-3 text-left">
                  <span className="w-5 h-5 rounded-full shrink-0 flex items-center justify-center" style={task.done ? { background: color } : { border: '1.5px solid #cbd5e1' }}>
                    {task.done && <Check className="w-3 h-3" strokeWidth={3} style={{ color: ink }} />}
                  </span>
                  <span className={`flex-1 text-sm font-medium ${task.done ? 'text-slate-400 line-through' : 'text-slate-800 dark:text-slate-100'}`}>{task.title}</span>
                  <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform ${expanded ? 'rotate-180' : ''}`} />
                </button>
                {expanded && (
                  <div className="pl-8 pt-1.5 flex flex-col gap-2.5">
                    {task.body && <RichText className="text-[13px] text-slate-500 dark:text-slate-400 whitespace-pre-wrap" text={task.body} linkClass="underline" />}
                    {!task.done && (
                      <div className="flex items-center gap-3">
                        {task.action && (
                          <a href={task.action.url} target="_blank" rel="noreferrer" onClick={() => { if (task.doneWhen === 'click') onDone(task.id); }}
                            className="px-4 py-1.5 rounded-full text-[13px] font-semibold" style={{ background: color, color: ink }}>{task.action.label}</a>
                        )}
                        {task.doneWhen === 'click' && (
                          <button onClick={() => { onDone(task.id); setOpen(list.tasks.find(x => !x.done && x.id !== task.id)?.id ?? null); }}
                            className="text-[13px] font-medium text-slate-600 dark:text-slate-300 hover:underline">{t('markDone')}</button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
