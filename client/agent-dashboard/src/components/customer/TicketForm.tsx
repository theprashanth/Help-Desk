import React, { useState } from 'react';
import { MessengerStringKey } from '../../../../../shared/src/messengerStrings';
import { TicketFieldDef, TicketFieldValues } from '../../../../../shared/src/types';

/** A ticket type as the Messenger gets it: only the fields customers fill in. */
export type MessengerTicketType = { id: string; name: string; emoji?: string; description?: string; fields: TicketFieldDef[] };

export type TicketFormValues = { title: string; details: string; fields: TicketFieldValues };

const inputCls = 'w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-offset-0';

/**
 * Messenger › Submit a ticket: the form for one ticket type (Settings › Ticket types, "Customers can submit
 * this"). Every ticket has a title; the type adds its own fields. The server checks everything again.
 */
export const TicketForm: React.FC<{
  type: MessengerTicketType;
  themeColor: string;
  t: (key: MessengerStringKey, vars?: Record<string, string | number>) => string;
  onSubmit: (values: TicketFormValues) => Promise<string | null>; // error message, or null when sent
}> = ({ type, themeColor, t, onSubmit }) => {
  const [title, setTitle] = useState('');
  const [details, setDetails] = useState('');
  const [fields, setFields] = useState<TicketFieldValues>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const set = (key: string, v: string | number | boolean | null) => setFields(cur => {
    const next = { ...cur };
    if (v === null || v === '' || (typeof v === 'number' && !Number.isFinite(v))) delete next[key]; else next[key] = v;
    return next;
  });
  const missing = [
    ...(title.trim() ? [] : [t('ticketTitle')]),
    ...type.fields.filter(f => f.required && f.type !== 'boolean' && (fields[f.key] === undefined || String(fields[f.key]).trim() === '')).map(f => f.label),
  ];

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (missing.length) { setError(t('fillIn', { fields: missing.join(', ') })); return; }
    setBusy(true); setError(null);
    const clean = Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v]).filter(([, v]) => v !== ''));
    const err = await onSubmit({ title: title.trim(), details: details.trim(), fields: clean });
    if (err) { setError(err); setBusy(false); }
  };

  const label = (text: string, required?: boolean) => (
    <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">{text}{required ? <span className="text-red-500"> *</span> : null}</span>
  );

  return (
    <form onSubmit={submit} className="p-4 flex flex-col gap-3" noValidate>
      <div className="px-1">
        <h4 className="text-sm font-bold text-slate-700 dark:text-slate-200">{type.emoji ? `${type.emoji} ` : ''}{type.name}</h4>
        {type.description && <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 whitespace-pre-line">{type.description}</p>}
      </div>
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200/70 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5" style={{ ['--tw-ring-color' as any]: `${themeColor}55` }}>
        <label className="flex flex-col gap-1.5">
          {label(t('ticketTitle'), true)}
          <input className={inputCls} value={title} maxLength={200} placeholder={t('ticketTitleHint')} onChange={e => setTitle(e.target.value)} autoFocus />
        </label>
        {type.fields.map(f => (
          f.type === 'boolean' ? (
            <label key={f.key} className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
              <input type="checkbox" checked={fields[f.key] === true} onChange={e => set(f.key, e.target.checked)} style={{ accentColor: themeColor }} className="w-4 h-4" />
              {f.label}
            </label>
          ) : (
            <label key={f.key} className="flex flex-col gap-1.5">
              {label(f.label, f.required)}
              {f.type === 'longtext' ? (
                <textarea className={`${inputCls} resize-none`} rows={3} maxLength={5000} value={(fields[f.key] as string) ?? ''} onChange={e => set(f.key, e.target.value)} />
              ) : f.type === 'list' ? (
                <select className={inputCls} value={(fields[f.key] as string) ?? ''} onChange={e => set(f.key, e.target.value || null)}>
                  <option value="">{t('choose')}</option>
                  {(f.options || []).map(o => <option key={o} value={o}>{o}</option>)}
                </select>
              ) : f.type === 'number' ? (
                <input type="number" className={inputCls} value={fields[f.key] === undefined ? '' : String(fields[f.key])} onChange={e => set(f.key, e.target.value === '' ? null : Number(e.target.value))} />
              ) : f.type === 'date' ? (
                <input type="date" className={inputCls} value={(fields[f.key] as string) ?? ''} onChange={e => set(f.key, e.target.value || null)} />
              ) : (
                <input className={inputCls} maxLength={300} value={(fields[f.key] as string) ?? ''} onChange={e => set(f.key, e.target.value)} />
              )}
            </label>
          )
        ))}
        <label className="flex flex-col gap-1.5">
          {label(t('ticketDetails'))}
          <textarea className={`${inputCls} resize-none`} rows={3} maxLength={5000} value={details} onChange={e => setDetails(e.target.value)} />
        </label>
      </div>
      {error && <p className="px-1 text-xs text-red-600 dark:text-red-400" role="alert">{error}</p>}
      <button type="submit" disabled={busy} className="h-11 rounded-xl text-sm font-semibold text-white disabled:opacity-60" style={{ background: themeColor }}>
        {busy ? t('submitting') : t('submit')}
      </button>
    </form>
  );
};
