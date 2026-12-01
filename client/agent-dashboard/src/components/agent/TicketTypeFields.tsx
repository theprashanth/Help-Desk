import React, { useEffect, useState } from 'react';
import { Conversation, TicketFieldDef, TicketFieldValues, TicketTypeDef } from '../../../../../shared/src/types';
import { typeLabel, useTicketTypes } from '../../lib/ticketTypes';
import { API_URL } from '../../lib/config';

/*
 * Settings › Ticket types in the dashboard: the type picker and field inputs used when creating or converting
 * a ticket, and the "Ticket details" section in a ticket's sidebar.
 */

/** Required fields (other than checkboxes) that have no value yet. */
export function missingRequired(type: TicketTypeDef | undefined, values: TicketFieldValues): TicketFieldDef[] {
  if (!type) return [];
  return type.fields.filter(f => f.required && f.type !== 'boolean' && (values[f.key] === undefined || values[f.key] === ''));
}

/** One input for a field. `value` undefined = empty. */
export const FieldInput: React.FC<{
  field: TicketFieldDef; value: TicketFieldValues[string] | undefined; onChange: (v: TicketFieldValues[string] | null) => void;
  disabled?: boolean; compact?: boolean; onBlur?: () => void;
}> = ({ field, value, onChange, disabled, compact, onBlur }) => {
  const cls = compact ? 'ic-input h-8 text-[13px] w-full' : 'ic-input w-full';
  switch (field.type) {
    case 'longtext':
      return <textarea className={compact ? 'ic-textarea text-[13px] w-full' : 'ic-textarea w-full'} rows={compact ? 2 : 3} value={(value as string) ?? ''} disabled={disabled}
        maxLength={5000} onChange={e => onChange(e.target.value)} onBlur={onBlur} aria-label={field.label} />;
    case 'number':
      return <input type="number" className={cls} value={value === undefined ? '' : String(value)} disabled={disabled}
        onChange={e => onChange(e.target.value === '' ? null : Number(e.target.value))} onBlur={onBlur} aria-label={field.label} />;
    case 'date':
      return <input type="date" className={cls} value={(value as string) ?? ''} disabled={disabled}
        onChange={e => onChange(e.target.value || null)} onBlur={onBlur} aria-label={field.label} />;
    case 'list':
      return (
        <select className={cls} value={(value as string) ?? ''} disabled={disabled} onChange={e => onChange(e.target.value || null)} aria-label={field.label}>
          <option value="">{field.required ? 'Choose…' : '—'}</option>
          {(field.options || []).map(o => <option key={o} value={o}>{o}</option>)}
        </select>
      );
    case 'boolean':
      return <input type="checkbox" className="w-4 h-4 accent-[var(--color-brand,#4f46e5)]" checked={value === true} disabled={disabled}
        onChange={e => onChange(e.target.checked)} aria-label={field.label} />;
    default:
      return <input className={cls} value={(value as string) ?? ''} maxLength={300} disabled={disabled}
        onChange={e => onChange(e.target.value)} onBlur={onBlur} aria-label={field.label} />;
  }
};

/** Type picker + its fields, for the create and convert dialogs. Hidden when no types are set up. */
export const TicketTypeForm: React.FC<{
  typeId: string; onTypeId: (id: string) => void;
  values: TicketFieldValues; onValues: (v: TicketFieldValues) => void;
}> = ({ typeId, onTypeId, values, onValues }) => {
  const types = useTicketTypes().filter(t => !t.archived);
  const type = types.find(t => t.id === typeId);
  if (!types.length) return null;
  return (
    <>
      <label className="flex flex-col gap-1.5">
        <span className="text-[13px] font-medium text-ink">Ticket type <span className="text-faint font-normal">(optional)</span></span>
        <select className="ic-input" value={typeId} onChange={e => { onTypeId(e.target.value); onValues({}); }} aria-label="Ticket type">
          <option value="">No type</option>
          {types.map(t => <option key={t.id} value={t.id}>{typeLabel(t)}</option>)}
        </select>
      </label>
      {type?.fields.map(f => (
        <label key={f.key} className={f.type === 'boolean' ? 'flex items-center gap-2' : 'flex flex-col gap-1.5'}>
          {f.type === 'boolean' && <FieldInput field={f} value={values[f.key]} onChange={v => onValues(setValue(values, f.key, v))} />}
          <span className="text-[13px] font-medium text-ink">{f.label}{f.required && f.type !== 'boolean' ? <span className="text-red-600"> *</span> : null}</span>
          {f.type !== 'boolean' && <FieldInput field={f} value={values[f.key]} onChange={v => onValues(setValue(values, f.key, v))} />}
        </label>
      ))}
    </>
  );
};

export const setValue = (values: TicketFieldValues, key: string, v: TicketFieldValues[string] | null): TicketFieldValues => {
  const next = { ...values };
  if (v === null || v === '' || (typeof v === 'number' && !Number.isFinite(v))) delete next[key]; else next[key] = v;
  return next;
};

/** Values to send: text trimmed, empty ones dropped. */
export const cleanValues = (values: TicketFieldValues): TicketFieldValues =>
  Object.fromEntries(Object.entries(values).map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v]).filter(([, v]) => v !== ''));

/**
 * Ticket sidebar › Ticket details: change the type and fill in its fields. Each field saves when you leave it
 * (text) or change it (lists, dates, checkboxes), and the change is recorded in the timeline.
 */
export const TicketDetails: React.FC<{ ticket: Conversation; token: string; readOnly?: boolean; onUpdated: (c: Conversation) => void }> = ({ ticket, token, readOnly, onUpdated }) => {
  const types = useTicketTypes();
  const type = types.find(t => t.id === ticket.ticketTypeId);
  const [draft, setDraft] = useState<TicketFieldValues>(ticket.ticketFields || {});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => { setDraft(ticket.ticketFields || {}); setError(null); }, [ticket.id, ticket.ticketTypeId, JSON.stringify(ticket.ticketFields || {})]); // eslint-disable-line react-hooks/exhaustive-deps

  if (ticket.kind !== 'ticket' || (!types.length && !ticket.ticketTypeId)) return null;

  const put = async (body: Record<string, unknown>) => {
    setSaving(true); setError(null);
    try {
      const r = await fetch(`${API_URL}/api/tickets/${ticket.id}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Could not save');
      onUpdated(d);
    } catch (e: any) {
      setError(e.message);
      setDraft(ticket.ticketFields || {});
    } finally { setSaving(false); }
  };
  const saveField = (key: string, v: TicketFieldValues[string] | null) => {
    const before = ticket.ticketFields?.[key];
    const value = typeof v === 'string' ? v.trim() : v;
    if ((value === null || value === '' ? undefined : value) === before) return;
    put({ ticketFields: { [key]: value === '' ? null : value } });
  };

  const choices = types.filter(t => !t.archived || t.id === ticket.ticketTypeId);
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center gap-2">
        <span className="text-[13px] text-muted w-28 shrink-0">Type</span>
        <select className="ic-input h-8 text-[13px] flex-1 min-w-0" value={ticket.ticketTypeId || ''} disabled={readOnly || saving}
          onChange={e => {
            const next = e.target.value;
            if (ticket.ticketFields && Object.keys(ticket.ticketFields).length && !confirm('Change the ticket type? Values of fields the new type doesn’t have are removed.')) return;
            put({ ticketTypeId: next || null });
          }} aria-label="Ticket type">
          <option value="">No type</option>
          {choices.map(t => <option key={t.id} value={t.id}>{typeLabel(t)}{t.archived ? ' (archived)' : ''}</option>)}
        </select>
      </div>
      {type?.fields.map(f => {
        const missing = f.required && f.type !== 'boolean' && (draft[f.key] === undefined || draft[f.key] === '');
        return (
          <div key={f.key} className={f.type === 'longtext' ? 'flex flex-col gap-1' : 'flex items-center gap-2'}>
            <span className={`text-[13px] w-28 shrink-0 truncate ${missing ? 'text-amber-600 dark:text-amber-400' : 'text-muted'}`} title={missing ? `${f.label} is required` : f.label}>
              {f.label}{missing ? ' *' : ''}
            </span>
            <div className="flex-1 min-w-0">
              <FieldInput field={f} compact value={draft[f.key]} disabled={readOnly || saving}
                onChange={v => {
                  setDraft(d => setValue(d, f.key, v));
                  // Choices save at once; typed text saves when you leave the box
                  if (f.type === 'list' || f.type === 'boolean' || f.type === 'date') saveField(f.key, v);
                }}
                onBlur={() => { if (f.type === 'text' || f.type === 'longtext' || f.type === 'number') saveField(f.key, draft[f.key] ?? null); }} />
            </div>
          </div>
        );
      })}
      {error && <p className="text-[12.5px] text-red-600">{error}</p>}
    </div>
  );
};
