import { useEffect, useState } from 'react';
import { Plus, Trash2, AlertCircle, Check, Archive, ArchiveRestore, ChevronDown, ChevronRight, ArrowUp, ArrowDown } from 'lucide-react';
import { useStore } from '../../store/useStore';
import { TicketFieldDef, TicketTypeDef } from '../../../../../shared/src/types';
import { BACKEND_URL, SettingsPageHeader } from './shared';
import { refreshTicketTypes } from '../../lib/ticketTypes';

export const FIELD_TYPES: { value: TicketFieldDef['type']; label: string }[] = [
  { value: 'text', label: 'Short text' }, { value: 'longtext', label: 'Long text' }, { value: 'number', label: 'Number' },
  { value: 'list', label: 'List' }, { value: 'boolean', label: 'Checkbox' }, { value: 'date', label: 'Date' },
];
const keyFrom = (label: string) => label.toLowerCase().trim().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, 'f_$1').slice(0, 40);

type FieldRow = TicketFieldDef & { optionsText?: string; isNew?: boolean };
type TypeRow = Omit<TicketTypeDef, 'fields' | 'id'> & { id?: string; fields: FieldRow[]; open?: boolean };

const fromDefs = (defs: TicketTypeDef[]): TypeRow[] =>
  defs.map(d => ({ ...d, fields: d.fields.map(f => ({ ...f, optionsText: (f.options || []).join(', ') })) }));
const toDefs = (rows: TypeRow[]) => rows.map(r => ({
  ...(r.id ? { id: r.id } : {}),
  name: r.name.trim(),
  ...(r.emoji?.trim() ? { emoji: r.emoji.trim() } : {}),
  ...(r.description?.trim() ? { description: r.description.trim() } : {}),
  ...(r.customerCanCreate ? { customerCanCreate: true } : {}),
  ...(r.archived ? { archived: true } : {}),
  fields: r.fields.map(f => ({
    key: f.key, label: f.label.trim(), type: f.type,
    ...(f.type === 'list' ? { options: (f.optionsText || '').split(',').map(o => o.trim()).filter(Boolean) } : {}),
    ...(f.required ? { required: true } : {}),
    ...(f.customerVisible ? { customerVisible: true } : {}),
  })),
}));

function Toggle({ checked, onChange, disabled, label }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <label className="inline-flex items-center gap-2 text-[13px] text-ink cursor-pointer select-none">
      <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}
        className={`ic-toggle ${checked ? 'ic-toggle-on' : ''} disabled:cursor-not-allowed`}>
        <span className="ic-toggle-knob" />
      </button>
      {label}
    </label>
  );
}

/**
 * Settings › Ticket types: kinds of ticket (e.g. Bug report, Refund request), each with its own fields.
 * Teammates pick a type when they create or convert a ticket; types customers can create appear as a form
 * in the Messenger. Types with tickets can be archived, not deleted.
 */
export default function TicketTypesSettings({ onBack }: { onBack: () => void }) {
  const token = useStore(s => s.token);
  const me = useStore(s => s.agent);
  const isAdmin = me?.role === 'admin';
  const [rows, setRows] = useState<TypeRow[]>([]);
  const [original, setOriginal] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!token) return;
    fetch(`${BACKEND_URL}/api/ticket-types`, { headers: { Authorization: `Bearer ${token}` } })
      .then(r => (r.ok ? r.json() : []))
      .then((d: TicketTypeDef[]) => { setRows(fromDefs(d)); setOriginal(JSON.stringify(toDefs(fromDefs(d)))); })
      .catch(e => setError(e.message))
      .finally(() => setLoading(false));
  }, [token]);

  const dirty = JSON.stringify(toDefs(rows)) !== original;
  const updateType = (i: number, patch: Partial<TypeRow>) => setRows(rs => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const updateField = (i: number, k: number, patch: Partial<FieldRow>) => setRows(rs => rs.map((r, j) => j !== i ? r : {
    ...r,
    fields: r.fields.map((f, m) => {
      if (m !== k) return f;
      const next = { ...f, ...patch };
      if (f.isNew && patch.label !== undefined) next.key = keyFrom(patch.label); // keys are fixed once saved
      return next;
    }),
  }));
  const moveField = (i: number, k: number, by: number) => setRows(rs => rs.map((r, j) => {
    if (j !== i || k + by < 0 || k + by >= r.fields.length) return r;
    const fields = [...r.fields];
    [fields[k], fields[k + by]] = [fields[k + by], fields[k]];
    return { ...r, fields };
  }));

  const save = async () => {
    setSaving(true); setError(null);
    try {
      const res = await fetch(`${BACKEND_URL}/api/ticket-types`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ types: toDefs(rows) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not save');
      const openIds = new Set(rows.filter(r => r.open).map(r => r.name.trim()));
      setRows(fromDefs(data).map(r => ({ ...r, open: openIds.has(r.name) })));
      setOriginal(JSON.stringify(toDefs(fromDefs(data))));
      refreshTicketTypes();
      setSaved(true); setTimeout(() => setSaved(false), 2000);
    } catch (e: any) { setError(e.message); } finally { setSaving(false); }
  };

  return (
    <>
      <SettingsPageHeader title="Ticket types" onBack={onBack}>
        {saved && <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-emerald-700 dark:text-emerald-300"><Check className="w-4 h-4" /> Saved</span>}
        {isAdmin && <button type="button" onClick={save} disabled={!dirty || saving} className="ic-btn-primary disabled:opacity-40 disabled:pointer-events-none">{saving ? 'Saving…' : 'Save'}</button>}
      </SettingsPageHeader>
      <div className="flex-1 min-h-0 overflow-y-auto p-8">
        <div className="max-w-5xl flex flex-col gap-4">
          {!isAdmin && <p className="ic-help">Only admins can change ticket types. You’re viewing them read-only.</p>}
          {error && (
            <div className="p-3 bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300 rounded-lg text-[13px] flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" /> {error}
            </div>
          )}
          {loading ? <p className="text-[14px] text-muted">Loading…</p> : (
            <div className="flex flex-col gap-4">
              <p className="text-[14px] text-muted max-w-3xl leading-relaxed">
                Kinds of ticket, each with its own fields, like a Bug report with Steps to reproduce. Teammates choose a type when they create or convert a ticket.
                Turn on “Customers can submit this from the Messenger” to offer it as a form there. Types that already have tickets can be archived, not deleted.
              </p>
              <div className="flex flex-col gap-3">
                {rows.length === 0 && <p className="text-[14px] text-muted">No ticket types yet. Tickets work without one.</p>}
                {rows.map((r, i) => (
                  <div key={r.id || `new-${i}`} className={`rounded-xl border border-line ${r.archived ? 'opacity-60' : ''}`}>
                    <div className="flex items-center gap-2 p-3">
                      <button type="button" onClick={() => updateType(i, { open: !r.open })} className="ic-icon-btn-ghost" aria-label={r.open ? 'Collapse' : 'Expand'}>
                        {r.open ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                      </button>
                      <input className="ic-input h-9 w-14 text-center" placeholder="🐞" value={r.emoji || ''} maxLength={8} disabled={!isAdmin}
                        onChange={e => updateType(i, { emoji: e.target.value })} aria-label="Emoji" />
                      <input className="ic-input h-9 flex-1 min-w-[180px]" placeholder="Name, e.g. Bug report" value={r.name} maxLength={60} disabled={!isAdmin}
                        onChange={e => updateType(i, { name: e.target.value })} aria-label="Ticket type name" />
                      <span className="text-[12px] text-faint shrink-0">{r.fields.length} field{r.fields.length === 1 ? '' : 's'}{r.customerCanCreate ? ' · in Messenger' : ''}{r.archived ? ' · archived' : ''}</span>
                      {isAdmin && (!r.id
                        ? <button type="button" onClick={() => setRows(rs => rs.filter((_, j) => j !== i))} title="Delete" className="ic-icon-btn-ghost"><Trash2 className="w-4 h-4" /></button>
                        : <>
                            <button type="button" onClick={() => updateType(i, { archived: !r.archived })} title={r.archived ? 'Restore' : 'Archive'} className="ic-icon-btn-ghost">
                              {r.archived ? <ArchiveRestore className="w-4 h-4" /> : <Archive className="w-4 h-4" />}
                            </button>
                            <button type="button" onClick={() => { if (confirm(`Delete “${r.name}”? Types that already have tickets can only be archived.`)) setRows(rs => rs.filter((_, j) => j !== i)); }} title="Delete" className="ic-icon-btn-ghost"><Trash2 className="w-4 h-4" /></button>
                          </>)}
                    </div>
                    {r.open && (
                      <div className="border-t border-line p-3 flex flex-col gap-3">
                        <textarea className="ic-input min-h-[60px] py-2" placeholder="Description shown to customers above the form (optional)" value={r.description || ''} maxLength={300} disabled={!isAdmin}
                          onChange={e => updateType(i, { description: e.target.value })} aria-label="Description" />
                        <Toggle label="Customers can submit this from the Messenger" checked={!!r.customerCanCreate} disabled={!isAdmin} onChange={v => updateType(i, { customerCanCreate: v })} />
                        <div className="flex flex-col gap-2">
                          <p className="text-[13px] font-medium text-ink">Fields</p>
                          <p className="text-[12.5px] text-muted -mt-1">Every ticket has a title. Add the extra details you need for this type.</p>
                          {r.fields.map((f, k) => (
                            <div key={k} className="rounded-lg border border-line p-2.5 flex flex-col gap-2">
                              <div className="flex items-center gap-2">
                                <input className="ic-input h-9 flex-1 min-w-[160px]" placeholder="Label, e.g. Order number" value={f.label} maxLength={60} disabled={!isAdmin}
                                  onChange={e => updateField(i, k, { label: e.target.value })} aria-label="Field label" />
                                <select className="ic-input h-9 w-36" value={f.type} disabled={!isAdmin || !f.isNew} onChange={e => updateField(i, k, { type: e.target.value as FieldRow['type'] })} aria-label="Field type">
                                  {FIELD_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                                </select>
                                {isAdmin && <>
                                  <button type="button" onClick={() => moveField(i, k, -1)} disabled={k === 0} title="Move up" className="ic-icon-btn-ghost disabled:opacity-30"><ArrowUp className="w-4 h-4" /></button>
                                  <button type="button" onClick={() => moveField(i, k, 1)} disabled={k === r.fields.length - 1} title="Move down" className="ic-icon-btn-ghost disabled:opacity-30"><ArrowDown className="w-4 h-4" /></button>
                                  <button type="button" onClick={() => updateType(i, { fields: r.fields.filter((_, m) => m !== k) })} title="Remove field" className="ic-icon-btn-ghost"><Trash2 className="w-4 h-4" /></button>
                                </>}
                              </div>
                              {f.type === 'list' && (
                                <input className="ic-input h-9" placeholder="Choices, separated by commas (e.g. iOS, Android, Web)" value={f.optionsText || ''} disabled={!isAdmin}
                                  onChange={e => updateField(i, k, { optionsText: e.target.value })} aria-label="List choices" />
                              )}
                              <div className="flex flex-wrap items-center gap-4">
                                {f.type !== 'boolean' && <Toggle label="Required" checked={!!f.required} disabled={!isAdmin} onChange={v => updateField(i, k, { required: v })} />}
                                <Toggle label="Customers fill this in" checked={!!f.customerVisible} disabled={!isAdmin} onChange={v => updateField(i, k, { customerVisible: v })} />
                                <span className="text-[12px] text-faint font-mono ml-auto">{f.key || 'key'}</span>
                              </div>
                            </div>
                          ))}
                          {isAdmin && (
                            <button type="button" className="ic-btn-ghost self-start"
                              onClick={() => updateType(i, { fields: [...r.fields, { key: '', label: '', type: 'text', isNew: true, customerVisible: !!r.customerCanCreate }] })}>
                              <Plus className="w-4 h-4" /> Add field
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                ))}
                {isAdmin && (
                  <button type="button" onClick={() => setRows(rs => [...rs, { name: '', fields: [], open: true }])} className="ic-btn-ghost self-start">
                    <Plus className="w-4 h-4" /> Add ticket type
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
