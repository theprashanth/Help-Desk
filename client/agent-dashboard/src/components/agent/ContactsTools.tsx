import React, { useEffect, useRef, useState } from 'react';
import { useIsPhone } from '../../lib/useIsPhone';
import { createPortal } from 'react-dom';
import { Check, Columns3, Filter, MessageSquarePlus, Plus, Tag as TagIcon, Trash2, Users, UserRound, X, Bookmark, Building2 } from 'lucide-react';
import { Company, ContactFilter, ContactSegment, CustomAttributeDef } from '../../../../../shared/src/types';

/*
 * Contacts (Intercom-style): the segments side panel, "+ Add filter" rules, the column picker and the
 * bulk "Add tag" / "New message" dialogs. The server applies every filter again (services/contactFilters.ts).
 */

export type ContactRow = {
  id: string; name: string; email?: string; phone?: string; externalId?: string; type: 'user' | 'lead';
  companyId?: string; companyName?: string; tags: string[]; country?: string;
  browser?: string; os?: string; platform?: string; timezone?: string; sessions: number;
  device?: string; appVersion?: string; sdkVersion?: string; // mobile SDKs
  firstSeen?: string; lastSeen?: string; lastContacted?: string;
  conversations: number; openConversations: number; blocked?: boolean;
  attributes: Record<string, string | number | boolean>;
};

export type SegmentInfo = { id: string; name: string; base: ContactSegment['base']; filters: ContactFilter[]; count: number; builtin?: boolean; createdBy?: string };
export type SegmentList = { everyone: number; builtin: SegmentInfo[]; saved: SegmentInfo[] };

// ── Filter fields ──────────────────────────────────────────────────────────

type Kind = 'text' | 'date' | 'number' | 'bool' | 'tag' | 'company' | 'type' | 'list';
export type FieldDef = { field: string; label: string; kind: Kind; options?: string[] };

export const BASE_FIELDS: FieldDef[] = [
  { field: 'type', label: 'Type', kind: 'type' },
  { field: 'name', label: 'Name', kind: 'text' },
  { field: 'email', label: 'Email', kind: 'text' },
  { field: 'phone', label: 'Phone', kind: 'text' },
  { field: 'externalId', label: 'User ID (your app)', kind: 'text' },
  { field: 'tag', label: 'Tag', kind: 'tag' },
  { field: 'company', label: 'Company', kind: 'company' },
  { field: 'lastSeen', label: 'Last seen', kind: 'date' },
  { field: 'firstSeen', label: 'First seen', kind: 'date' },
  { field: 'lastContacted', label: 'Last contacted', kind: 'date' },
  { field: 'conversations', label: 'Conversations', kind: 'number' },
  { field: 'openConversations', label: 'Open conversations', kind: 'number' },
  { field: 'sessions', label: 'Web sessions', kind: 'number' },
  { field: 'country', label: 'Location', kind: 'text' },
  { field: 'browser', label: 'Browser', kind: 'text' },
  { field: 'os', label: 'OS', kind: 'text' },
  { field: 'platform', label: 'Platform', kind: 'text' },
  { field: 'device', label: 'Device (mobile)', kind: 'text' },
  { field: 'appVersion', label: 'App version', kind: 'text' },
  { field: 'sdkVersion', label: 'SDK version', kind: 'text' },
  { field: 'blocked', label: 'Blocked', kind: 'bool' },
];

export const fieldsWithAttributes = (defs: CustomAttributeDef[]): FieldDef[] => [
  ...BASE_FIELDS,
  ...defs.filter(d => !d.archived).map(d => ({
    field: `attr.${d.key}`, label: d.label,
    kind: (d.type === 'boolean' ? 'bool' : d.type === 'number' ? 'number' : d.type === 'date' ? 'date' : d.type === 'list' ? 'list' : 'text') as Kind,
    options: d.options,
  })),
];

const OPS: Record<Kind, { op: string; label: string }[]> = {
  text: [{ op: 'is', label: 'is' }, { op: 'is_not', label: 'is not' }, { op: 'contains', label: 'contains' }, { op: 'not_contains', label: 'doesn’t contain' }, { op: 'starts_with', label: 'starts with' }, { op: 'known', label: 'is known' }, { op: 'unknown', label: 'is unknown' }],
  list: [{ op: 'is', label: 'is' }, { op: 'is_not', label: 'is not' }, { op: 'known', label: 'is known' }, { op: 'unknown', label: 'is unknown' }],
  date: [{ op: 'within', label: 'less than' }, { op: 'before', label: 'more than' }, { op: 'known', label: 'is known' }, { op: 'unknown', label: 'is unknown' }],
  number: [{ op: 'gt', label: 'greater than' }, { op: 'lt', label: 'less than' }, { op: 'eq', label: 'equals' }, { op: 'known', label: 'is known' }, { op: 'unknown', label: 'is unknown' }],
  bool: [{ op: 'is', label: 'is' }],
  tag: [{ op: 'has', label: 'is tagged' }, { op: 'not_has', label: 'is not tagged' }],
  company: [{ op: 'is', label: 'is' }, { op: 'is_not', label: 'is not' }, { op: 'known', label: 'has a company' }, { op: 'unknown', label: 'has no company' }],
  type: [{ op: 'is', label: 'is' }],
};
const NO_VALUE = new Set(['known', 'unknown']);

const defaultValue = (f: FieldDef, tags: string[], companies: Company[]): ContactFilter['value'] =>
  f.kind === 'date' ? 30 : f.kind === 'number' ? 0 : f.kind === 'bool' ? true : f.kind === 'type' ? 'user'
    : f.kind === 'tag' ? tags[0] || '' : f.kind === 'company' ? companies[0]?.id || '' : f.kind === 'list' ? f.options?.[0] || '' : '';

/** "Last seen less than 30 days ago" */
export function describeFilter(f: ContactFilter, fields: FieldDef[], companies: Company[]): string {
  const def = fields.find(d => d.field === f.field);
  if (!def) return f.field;
  const op = OPS[def.kind].find(o => o.op === f.op)?.label || f.op;
  if (NO_VALUE.has(f.op)) return `${def.label} ${op}`;
  if (def.kind === 'tag') return `${op} ${f.value}`;
  if (def.kind === 'date') return `${def.label} ${op} ${f.value} day${f.value === 1 ? '' : 's'} ago`;
  if (def.kind === 'bool') return `${def.label} ${op} ${f.value ? 'true' : 'false'}`;
  if (def.kind === 'type') return f.value === 'user' ? 'Type is User' : 'Type is Lead';
  if (def.kind === 'company') return `Company ${op} ${companies.find(c => c.id === f.value)?.name || 'a removed company'}`;
  return `${def.label} ${op} ${f.value}`;
}

/** A popover anchored under its button (closes on outside click / Escape). */
function Popover({ anchor, onClose, children, width = 300 }: { anchor: HTMLElement | null; onClose: () => void; children: React.ReactNode; width?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const down = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node) && !anchor?.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', down); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key); };
  }, [anchor, onClose]);
  if (!anchor) return null;
  const r = anchor.getBoundingClientRect();
  const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
  return createPortal(
    <div ref={ref} className="fixed z-[70] bg-surface border border-line rounded-xl shadow-pop p-3" style={{ top: r.bottom + 6, left, width }}>{children}</div>,
    document.body,
  );
}

/** Edits one filter rule: field, operator and value. */
export const FilterEditor: React.FC<{
  initial?: ContactFilter; fields: FieldDef[]; tags: string[]; companies: Company[];
  anchor: HTMLElement | null; onClose: () => void; onSave: (f: ContactFilter) => void;
}> = ({ initial, fields, tags, companies, anchor, onClose, onSave }) => {
  const [field, setField] = useState(initial?.field || '');
  const def = fields.find(d => d.field === field);
  const [op, setOp] = useState(initial?.op || '');
  const [value, setValue] = useState<ContactFilter['value']>(initial?.value);
  const pick = (f: string) => {
    const d = fields.find(x => x.field === f)!;
    setField(f); setOp(OPS[d.kind][0].op); setValue(defaultValue(d, tags, companies));
  };
  const needsValue = def && !NO_VALUE.has(op);
  const valid = !!def && !!op && (!needsValue || (value !== '' && value !== undefined && !(typeof value === 'number' && !Number.isFinite(value))));
  const save = () => { if (valid) onSave(needsValue ? { field, op, value } : { field, op }); };

  return (
    <Popover anchor={anchor} onClose={onClose} width={320}>
      {!def ? (
        <div className="flex flex-col max-h-[320px] overflow-y-auto -mx-1">
          <p className="px-1 pb-1.5 text-[12px] font-medium text-muted">Filter by</p>
          {fields.map(f => (
            <button key={f.field} type="button" onClick={() => pick(f.field)} className="text-left px-2 py-1.5 rounded-md text-[13.5px] text-ink hover:bg-subtle">{f.label}</button>
          ))}
        </div>
      ) : (
        <form className="flex flex-col gap-2.5" onSubmit={e => { e.preventDefault(); save(); }}>
          <div className="flex items-center justify-between">
            <span className="text-[13.5px] font-medium text-ink">{def.label}</span>
            {!initial && <button type="button" className="text-[12px] text-muted hover:text-ink" onClick={() => setField('')}>Change</button>}
          </div>
          <div className="flex flex-col gap-1.5">
            {OPS[def.kind].map(o => (
              <label key={o.op} className="flex items-center gap-2 text-[13px] text-ink cursor-pointer">
                <input type="radio" name="op" checked={op === o.op} onChange={() => setOp(o.op)} />
                {o.label}
                {op === o.op && needsValue && def.kind === 'date' && (
                  <span className="flex items-center gap-1.5 ml-1">
                    <input type="number" min={0} className="ic-input h-7 w-16 text-[13px]" value={value as number} onChange={e => setValue(e.target.value === '' ? ('' as any) : Number(e.target.value))} />
                    <span className="text-muted">days ago</span>
                  </span>
                )}
              </label>
            ))}
          </div>
          {needsValue && def.kind !== 'date' && (
            def.kind === 'tag' ? (
              <select className="ic-select h-8 text-[13px]" value={String(value || '')} onChange={e => setValue(e.target.value)}>
                {!tags.length && <option value="">No tags yet</option>}
                {tags.map(t => <option key={t} value={t}>{t}</option>)}
              </select>
            ) : def.kind === 'company' ? (
              <select className="ic-select h-8 text-[13px]" value={String(value || '')} onChange={e => setValue(e.target.value)}>
                {!companies.length && <option value="">No companies yet</option>}
                {companies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            ) : def.kind === 'type' ? (
              <select className="ic-select h-8 text-[13px]" value={String(value)} onChange={e => setValue(e.target.value)}>
                <option value="user">User (identified by your app)</option>
                <option value="lead">Lead (anonymous visitor)</option>
              </select>
            ) : def.kind === 'bool' ? (
              <select className="ic-select h-8 text-[13px]" value={String(value)} onChange={e => setValue(e.target.value === 'true')}>
                <option value="true">true</option><option value="false">false</option>
              </select>
            ) : def.kind === 'list' ? (
              <select className="ic-select h-8 text-[13px]" value={String(value || '')} onChange={e => setValue(e.target.value)}>
                {(def.options || []).map(o => <option key={o} value={o}>{o}</option>)}
              </select>
            ) : def.kind === 'number' ? (
              <input type="number" className="ic-input h-8 text-[13px]" value={value as number} onChange={e => setValue(e.target.value === '' ? ('' as any) : Number(e.target.value))} />
            ) : (
              <input className="ic-input h-8 text-[13px]" autoFocus value={String(value ?? '')} maxLength={200} onChange={e => setValue(e.target.value)} placeholder="Value" />
            )
          )}
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" className="ic-btn-ghost h-8 text-[13px]" onClick={onClose}>Cancel</button>
            <button type="submit" className="ic-btn-primary h-8 text-[13px]" disabled={!valid}>Apply</button>
          </div>
        </form>
      )}
    </Popover>
  );
};

// ── Columns ────────────────────────────────────────────────────────────────

export type ColumnId = string;
export const COLUMN_CHOICES: { id: ColumnId; label: string; sort?: string }[] = [
  { id: 'type', label: 'Type' },
  { id: 'email', label: 'Email' },
  { id: 'phone', label: 'Phone' },
  { id: 'company', label: 'Company' },
  { id: 'tags', label: 'Tags' },
  { id: 'conversations', label: 'Conversations', sort: 'conversations' },
  { id: 'lastContacted', label: 'Last contacted', sort: 'lastContacted' },
  { id: 'lastSeen', label: 'Last seen', sort: 'lastSeen' },
  { id: 'firstSeen', label: 'First seen', sort: 'firstSeen' },
  { id: 'sessions', label: 'Web sessions', sort: 'sessions' },
  { id: 'country', label: 'Location' },
  { id: 'browser', label: 'Browser' },
  { id: 'os', label: 'OS' },
  { id: 'platform', label: 'Platform' },
  { id: 'device', label: 'Device (mobile)' },
  { id: 'appVersion', label: 'App version' },
  { id: 'sdkVersion', label: 'SDK version' },
  { id: 'externalId', label: 'User ID (your app)' },
];
export const DEFAULT_COLUMNS: ColumnId[] = ['type', 'company', 'tags', 'conversations', 'lastContacted', 'lastSeen'];

export const ColumnPicker: React.FC<{ value: ColumnId[]; onChange: (v: ColumnId[]) => void; attributes: CustomAttributeDef[] }> = ({ value, onChange, attributes }) => {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const all = [...COLUMN_CHOICES, ...attributes.filter(a => !a.archived).map(a => ({ id: `attr.${a.key}`, label: a.label }))];
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter(x => x !== id) : [...value, id]);
  return (
    <>
      <button ref={btn} type="button" className="ic-btn-secondary h-8 text-[13px]" onClick={() => setOpen(o => !o)} title="Choose columns">
        <Columns3 className="w-4 h-4" /> Columns
      </button>
      {open && (
        <Popover anchor={btn.current} onClose={() => setOpen(false)} width={260}>
          <div className="flex flex-col max-h-[360px] overflow-y-auto -mx-1">
            <p className="px-1 pb-1.5 text-[12px] font-medium text-muted">Show columns</p>
            {all.map(c => (
              <button key={c.id} type="button" onClick={() => toggle(c.id)} className="flex items-center gap-2 text-left px-2 py-1.5 rounded-md text-[13.5px] text-ink hover:bg-subtle">
                <span className={`w-4 h-4 rounded border flex items-center justify-center ${value.includes(c.id) ? 'bg-ink border-ink text-surface' : 'border-line'}`}>
                  {value.includes(c.id) && <Check className="w-3 h-3" />}
                </span>
                {c.label}
              </button>
            ))}
            <button type="button" onClick={() => onChange(DEFAULT_COLUMNS)} className="mt-1 text-left px-2 py-1.5 text-[12.5px] text-muted hover:text-ink">Reset to default</button>
          </div>
        </Popover>
      )}
    </>
  );
};

// ── Segments panel ─────────────────────────────────────────────────────────

export const SegmentsPanel: React.FC<{
  segments: SegmentList | null; active: string; onPick: (id: string) => void; onDelete?: (s: SegmentInfo) => void;
  companies?: number; // Contacts › Companies: shown under People (pick 'companies')
}> = ({ segments, active, onPick, onDelete, companies }) => {
  const phone = useIsPhone();
  const item = (id: string, label: string, count: number | undefined, icon?: React.ReactNode, del?: () => void) => (
    <div key={id} className={`group flex items-center gap-2 rounded-lg px-2.5 h-8 text-[13.5px] cursor-pointer ${active === id ? 'bg-subtle text-ink font-medium' : 'text-muted hover:bg-subtle/60 hover:text-ink'}`}
      onClick={() => onPick(id)} role="button" aria-current={active === id}>
      {icon}
      <span className="flex-1 truncate">{label}</span>
      {del && <button type="button" onClick={e => { e.stopPropagation(); del(); }} className="hidden group-hover:block text-muted hover:text-red-600" title="Delete segment"><Trash2 className="w-3.5 h-3.5" /></button>}
      <span className="tabular-nums text-[12.5px] text-faint group-hover:hidden">{count?.toLocaleString() ?? ''}</span>
    </div>
  );
  // Phone layout: the segments become a row of chips above the list (the side column doesn't fit)
  if (phone) {
    const chip = (id: string, label: string, count: number | undefined) => (
      <button key={id} type="button" onClick={() => onPick(id)} aria-current={active === id}
        className={`shrink-0 h-8 px-3 rounded-full text-[13px] whitespace-nowrap ${active === id ? 'bg-ink text-on-ink font-medium' : 'bg-ink/[0.06] text-ink'}`}>
        {label}{count !== undefined ? <span className="ml-1.5 opacity-60 tabular-nums">{count.toLocaleString()}</span> : null}
      </button>
    );
    return (
      <div className="segments-chips shrink-0 flex gap-1.5 overflow-x-auto px-3 py-2 border-b border-line">
        {chip('everyone', 'Everyone', segments?.everyone)}
        {segments?.builtin.map(s => chip(s.id, s.name, s.count))}
        {segments?.saved.map(s => chip(s.id, s.name, s.count))}
        {chip('companies', 'Companies', companies)}
      </div>
    );
  }
  return (
    <aside className="w-[220px] shrink-0 border-r border-line flex flex-col gap-0.5 p-3 overflow-y-auto">
      <p className="px-2.5 pb-1 text-[12px] font-semibold text-muted uppercase tracking-wide flex items-center gap-1.5"><Users className="w-3.5 h-3.5" /> People</p>
      {item('everyone', 'Everyone', segments?.everyone)}
      {segments?.builtin.map(s => item(s.id, s.name, s.count))}
      {!!segments?.saved.length && <p className="px-2.5 pt-3 pb-1 text-[12px] font-semibold text-muted uppercase tracking-wide flex items-center gap-1.5"><Bookmark className="w-3.5 h-3.5" /> Saved</p>}
      {segments?.saved.map(s => item(s.id, s.name, s.count, <UserRound className="w-3.5 h-3.5 shrink-0" />, onDelete ? () => onDelete(s) : undefined))}
      <p className="px-2.5 pt-3 pb-1 text-[12px] font-semibold text-muted uppercase tracking-wide flex items-center gap-1.5"><Building2 className="w-3.5 h-3.5" /> Companies</p>
      {item('companies', 'All companies', companies)}
    </aside>
  );
};

// ── Dialogs ────────────────────────────────────────────────────────────────

export const Dialog: React.FC<{ title: string; icon: React.ReactNode; onClose: () => void; busy?: boolean; children: React.ReactNode; footer: React.ReactNode }> = ({ title, icon, onClose, busy, children, footer }) =>
  createPortal(
    <div className="fixed inset-0 z-[60] bg-ink/25 flex items-center justify-center p-4 animate-fade-in"
      onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="w-[520px] max-w-full bg-surface rounded-2xl shadow-pop border border-line overflow-hidden" onKeyDown={e => { if (e.key === 'Escape' && !busy) onClose(); }}>
        <div className="flex items-center gap-3 px-5 h-14 border-b border-line">
          {icon}
          <h3 className="flex-1 text-[16px] font-semibold text-ink">{title}</h3>
          <button onClick={onClose} className="ic-icon-btn-ghost" title="Close" disabled={busy}><X className="w-[18px] h-[18px]" /></button>
        </div>
        <div className="px-5 py-4 flex flex-col gap-3">{children}</div>
        <div className="flex justify-end gap-2 px-5 py-3 border-t border-line">{footer}</div>
      </div>
    </div>,
    document.body,
  );

export const BulkTagDialog: React.FC<{ count: number; tags: string[]; onClose: () => void; onRun: (tag: string, remove: boolean) => Promise<string> }> = ({ count, tags, onClose, onRun }) => {
  const [tag, setTag] = useState(tags[0] || '');
  const [remove, setRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const run = async () => {
    setBusy(true); setMsg(null);
    try { setMsg({ text: await onRun(tag, remove) }); } catch (e: any) { setMsg({ text: e.message, error: true }); }
    setBusy(false);
  };
  return (
    <Dialog title={`Tag ${count.toLocaleString()} contact${count === 1 ? '' : 's'}`} icon={<TagIcon className="w-[18px] h-[18px] text-muted" />} onClose={onClose} busy={busy}
      footer={msg && !msg.error ? <button className="ic-btn-primary" onClick={onClose}>Done</button> : <>
        <button className="ic-btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="ic-btn-primary" onClick={run} disabled={busy || !tag}>{busy ? 'Working…' : remove ? 'Remove tag' : 'Add tag'}</button>
      </>}>
      {!tags.length ? <p className="text-[13.5px] text-muted">There are no tags yet. Create one from a conversation first.</p> : <>
        <select className="ic-select h-9" value={tag} onChange={e => setTag(e.target.value)} aria-label="Tag">
          {tags.map(t => <option key={t} value={t}>{t}</option>)}
        </select>
        <label className="flex items-center gap-2 text-[13.5px] text-ink"><input type="checkbox" checked={remove} onChange={e => setRemove(e.target.checked)} /> Remove this tag instead</label>
      </>}
      {msg && <p className={`text-[13px] ${msg.error ? 'text-red-600' : 'text-emerald-700 dark:text-emerald-300'}`}>{msg.text}</p>}
    </Dialog>
  );
};

export const BulkMessageDialog: React.FC<{ count: number; onClose: () => void; onRun: (message: string) => Promise<string> }> = ({ count, onClose, onRun }) => {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const run = async () => {
    if (!confirm(`Start a new conversation with ${count.toLocaleString()} contact${count === 1 ? '' : 's'}? Each one sees this message in their Messenger.`)) return;
    setBusy(true); setMsg(null);
    try { setMsg({ text: await onRun(text.trim()) }); } catch (e: any) { setMsg({ text: e.message, error: true }); }
    setBusy(false);
  };
  return (
    <Dialog title={`New message to ${count.toLocaleString()} contact${count === 1 ? '' : 's'}`} icon={<MessageSquarePlus className="w-[18px] h-[18px] text-muted" />} onClose={onClose} busy={busy}
      footer={msg && !msg.error ? <button className="ic-btn-primary" onClick={onClose}>Done</button> : <>
        <button className="ic-btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="ic-btn-primary" onClick={run} disabled={busy || !text.trim()}>{busy ? 'Sending…' : 'Send'}</button>
      </>}>
      <p className="text-[13px] text-muted">Each contact gets a new conversation from you with this message, shown in their Messenger. Replies come back to your inbox. Blocked contacts are skipped.</p>
      <textarea className="ic-textarea" rows={5} maxLength={5000} value={text} onChange={e => setText(e.target.value)} placeholder="Write your message…" autoFocus disabled={busy || (!!msg && !msg.error)} />
      {msg && <p className={`text-[13px] ${msg.error ? 'text-red-600' : 'text-emerald-700 dark:text-emerald-300'}`}>{msg.text}</p>}
    </Dialog>
  );
};

export const SaveSegmentDialog: React.FC<{ onClose: () => void; onSave: (name: string) => Promise<void> }> = ({ onClose, onSave }) => {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setBusy(true); setError(null);
    try { await onSave(name.trim()); } catch (e: any) { setError(e.message); setBusy(false); }
  };
  return (
    <Dialog title="Save as a segment" icon={<Bookmark className="w-[18px] h-[18px] text-muted" />} onClose={onClose} busy={busy}
      footer={<>
        <button className="ic-btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="ic-btn-primary" onClick={save} disabled={busy || !name.trim()}>{busy ? 'Saving…' : 'Save segment'}</button>
      </>}>
      <p className="text-[13px] text-muted">Saves these filters in the side panel for the whole team. The list updates as people match.</p>
      <input className="ic-input" autoFocus maxLength={60} value={name} onChange={e => setName(e.target.value)} placeholder="e.g. VIP customers" onKeyDown={e => { if (e.key === 'Enter' && name.trim()) save(); }} />
      {error && <p className="text-[13px] text-red-600">{error}</p>}
    </Dialog>
  );
};

export { Filter, Plus };
