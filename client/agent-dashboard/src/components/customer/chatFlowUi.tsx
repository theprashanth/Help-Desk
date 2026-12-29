import { COUNTRY_DIAL } from '../../../../../shared/src/countries';
import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronRight, ChevronsRight, Headset, RotateCcw } from 'lucide-react';
import { ChatFlow, ChatFlowOption, ChatFlowQuestion, ConversationBotState } from '../../../../../shared/src/types';

/** The live flow as the public workspace endpoint returns it. */
export type LiveChatFlow = ChatFlow & { version: number };

// ── Phone country codes ─────────────────────────────────────────────────────

/** Every country with its calling code, by name in the viewer's language (India first in the source list, then A–Z). */
export const COUNTRIES: { code: string; dial: string; name: string }[] = (() => {
  let names: Intl.DisplayNames | null = null;
  try { names = new Intl.DisplayNames([navigator.language || 'en'], { type: 'region' }); } catch { /* old browsers: codes */ }
  return Object.entries(COUNTRY_DIAL)
    .map(([code, dial]) => ({ code, dial, name: names?.of(code) || code }))
    .sort((a, b) => a.name.localeCompare(b.name));
})();
export const flagOf = (code: string) => String.fromCodePoint(...[...code.toUpperCase()].map(c => 0x1f1e6 + c.charCodeAt(0) - 65));

// ── Rules shared with the server ────────────────────────────────────────────

export const validPhone = (v: string) => /^\+[1-9]\d{7,14}$/.test(v.replace(/[\s()-]/g, ''));
export const validEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) && v.length <= 254;
export function fillName(text: string, name?: string): string {
  const first = (name || '').trim().split(/\s+/)[0];
  if (first) return text.replace(/\{name\}/g, first);
  // No name (e.g. skipped): "Thanks, {name}!" → "Thanks!", but "Hi {name} 👋" → "Hi there 👋"
  return text.replace(/,?[ \t]*\{name\}(?=[ \t]*[!.?,])/g, '').replace(/\{name\}/g, 'there');
}
/** {details} in the welcome: how many questions this visitor is actually asked (ones your app already passed are skipped). */
export const fillDetails = (text: string, count: number) =>
  text.replace(/\{details\}/g, count === 1 ? '1 quick detail' : count > 1 ? `${count} quick details` : 'a few quick details');

function findOption(options: ChatFlowOption[], id: string | null): ChatFlowOption | null {
  if (!id) return null;
  for (const o of options) {
    if (o.id === id) return o;
    const hit = o.kind === 'menu' && o.children ? findOption(o.children, id) : null;
    if (hit) return hit;
  }
  return null;
}
export function optionsAt(flow: ChatFlow, node: string | null): ChatFlowOption[] {
  const n = findOption(flow.options, node);
  return n?.kind === 'menu' && n.children?.length ? n.children : flow.options;
}

// ── Details question card ("Your name" + input + Submit) ────────────────────

export const FlowQuestionCard: React.FC<{
  question: ChatFlowQuestion;
  defaultCountry: string;
  themeColor: string;
  busy: boolean;
  error?: string | null;
  onSubmit: (value: string | null) => void;
}> = ({ question, defaultCountry, themeColor, busy, error, onSubmit }) => {
  const [value, setValue] = useState('');
  const [country, setCountry] = useState(() => COUNTRIES.find(c => c.code === defaultCountry) || COUNTRIES.find(c => c.code === 'IN')!);
  const [localError, setLocalError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => { setValue(''); setLocalError(null); inputRef.current?.focus(); }, [question.id]);

  const submit = () => {
    const v = value.trim();
    if (!v) { setLocalError(question.required ? 'Please fill this in' : null); if (!question.required) onSubmit(null); return; }
    if (question.type === 'phone') {
      const full = `+${country.dial}${v.replace(/\D/g, '')}`;
      if (!validPhone(full)) return setLocalError('Enter a valid mobile number');
      return onSubmit(full);
    }
    if (question.type === 'email' && !validEmail(v)) return setLocalError('Enter a valid email address');
    onSubmit(v);
  };

  const shownError = localError || error;
  return (
    <div className="self-stretch bg-slate-100 dark:bg-slate-800 rounded-2xl p-4 flex flex-col gap-3">
      <span className="text-sm text-slate-800 dark:text-slate-100">{question.label}</span>
      <div
        className="flex items-center bg-white dark:bg-slate-900 rounded-lg border transition-colors"
        style={{ borderColor: shownError ? '#ef4444' : value ? themeColor : undefined }}
      >
        {question.type === 'phone' && (
          <label className="relative flex items-center gap-1 pl-3 pr-2 border-r border-slate-200 dark:border-slate-700 text-sm text-slate-700 dark:text-slate-200 shrink-0 cursor-pointer">
            <span>{flagOf(country.code)}</span>
            <span>+{country.dial}</span>
            <span className="text-slate-400 text-[10px]">▾</span>
            <select
              aria-label="Country code"
              className="absolute inset-0 opacity-0 cursor-pointer"
              value={country.code}
              onChange={e => setCountry(COUNTRIES.find(c => c.code === e.target.value) || country)}
            >
              {COUNTRIES.map(c => <option key={c.code} value={c.code}>{flagOf(c.code)} {c.name} (+{c.dial})</option>)}
            </select>
          </label>
        )}
        <input
          ref={inputRef}
          value={value}
          onChange={e => { setValue(e.target.value); setLocalError(null); }}
          onKeyDown={e => { if (e.key === 'Enter') submit(); }}
          placeholder={question.placeholder}
          inputMode={question.type === 'phone' ? 'tel' : question.type === 'email' ? 'email' : 'text'}
          type={question.type === 'email' ? 'email' : question.type === 'phone' ? 'tel' : 'text'}
          autoComplete={question.type === 'name' ? 'name' : question.type === 'email' ? 'email' : question.type === 'phone' ? 'tel-national' : 'off'}
          maxLength={question.type === 'phone' ? 15 : 200}
          disabled={busy}
          className="flex-1 min-w-0 bg-transparent px-3 py-2.5 text-sm text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
        />
      </div>
      {shownError && <span className="text-xs text-red-500 -mt-1">{shownError}</span>}
      {!question.required && (
        <button onClick={() => onSubmit(null)} disabled={busy} className="self-center text-sm text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 flex items-center gap-1">
          Skip <ChevronsRight className="w-4 h-4" />
        </button>
      )}
      <button onClick={submit} disabled={busy} className="self-end text-sm font-medium flex items-center gap-0.5 disabled:opacity-50" style={{ color: themeColor }}>
        {busy ? 'Sending…' : 'Submit'} <ChevronRight className="w-4 h-4" />
      </button>
    </div>
  );
};

// ── Buttons under the bot's message (options, Yes/No, Back, Restart) ────────

export type FlowAction = { action: 'choose' | 'yes' | 'no' | 'back' | 'restart'; optionId?: string; label: string; kind?: ChatFlowOption['kind'] };

export function flowButtons(flow: ChatFlow, bot: ConversationBotState): FlowAction[] {
  const out: FlowAction[] = [];
  if (bot.state === 'menu') {
    for (const o of optionsAt(flow, bot.node)) out.push({ action: 'choose', optionId: o.id, label: o.label, kind: o.kind });
    if (bot.node && flow.showBack) out.push({ action: 'back', label: flow.backLabel });
  } else if (bot.state === 'confirm') {
    out.push({ action: 'yes', label: flow.yesLabel }, { action: 'no', label: flow.noLabel });
    if (flow.showBack) out.push({ action: 'back', label: flow.backLabel });
  } else if (bot.state === 'done') {
    if (flow.showBack) out.push({ action: 'back', label: flow.backLabel });
  }
  if (bot.state !== 'handoff' && flow.showRestart) out.push({ action: 'restart', label: flow.restartLabel });
  return out;
}

const isNav = (b: FlowAction) => b.action === 'back' || b.action === 'restart';

/** The flow's choices as one tidy list, with Back / Restart as small links underneath. */
export const FlowChips: React.FC<{ buttons: FlowAction[]; themeColor: string; busy: boolean; onPick: (b: FlowAction) => void }> = ({ buttons, themeColor, busy, onPick }) => {
  const choices = buttons.filter(b => !isNav(b));
  const nav = buttons.filter(isNav);
  return (
    <div className="self-stretch flex flex-col gap-2 mt-1" style={{ ['--flow-color' as any]: themeColor }}>
      {choices.length > 0 && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden divide-y divide-slate-100 dark:divide-slate-800 shadow-sm">
          {choices.map(b => (
            <button
              key={`${b.action}-${b.optionId || ''}`}
              onClick={() => onPick(b)}
              disabled={busy}
              className="group w-full flex items-center gap-3 px-4 py-3 text-left text-sm text-slate-700 dark:text-slate-200 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/60 hover:text-[var(--flow-color)] disabled:opacity-50"
            >
              {b.kind === 'agent' && <Headset className="w-4 h-4 shrink-0 text-[var(--flow-color)]" />}
              <span className="flex-1 min-w-0 leading-snug">{b.label}</span>
              <ChevronRight className="w-4 h-4 shrink-0 text-slate-300 dark:text-slate-600 transition-transform group-hover:translate-x-0.5 group-hover:text-[var(--flow-color)]" />
            </button>
          ))}
        </div>
      )}
      {nav.length > 0 && (
        <div className="flex items-center gap-1 px-1">
          {nav.map(b => (
            <button
              key={b.action}
              onClick={() => onPick(b)}
              disabled={busy}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium text-slate-500 dark:text-slate-400 transition-colors hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-[var(--flow-color)] disabled:opacity-50"
            >
              {b.action === 'back' ? <ArrowLeft className="w-3.5 h-3.5" /> : <RotateCcw className="w-3.5 h-3.5" />}
              {b.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
