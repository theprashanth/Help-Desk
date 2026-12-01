import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowDown, ArrowLeft, ArrowUp, Building2, Download, ExternalLink, MessageSquare, Pencil, Plus, Search, Trash2, UserPlus, Users, X,
} from 'lucide-react';
import { useStore } from '../../store/useStore';
import { Company } from '../../../../../shared/src/types';
import { StatusPill } from './mergeUi';
import TimeHover from '../ui/TimeHover';
import { shortAgo } from '../../lib/timeAgo';
import { API_URL } from '../../lib/config';
import { Dialog } from './ContactsTools';

/*
 * Contacts › Companies: every company with its people and conversations, and one company's page.
 */

type CompanyRow = Company & { people: number; conversations: number; openConversations: number; lastSeen: string | null };
type CompanyDetail = Company & {
  people: { id: string; name: string; email?: string; externalId?: string; lastSeen?: string }[];
  conversations: { id: string; ticketNumber: string; status: string; customerName: string; title?: string; snippet?: string; updatedAt: string }[];
  openConversations: number;
};
type Sort = 'name' | 'people' | 'conversations' | 'open' | 'lastSeen' | 'createdAt';

function useApi() {
  const token = useStore(s => s.token);
  return useCallback(async (path: string, init: RequestInit = {}) => {
    const res = await fetch(`${API_URL}${path}`, { ...init, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(init.headers || {}) } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Something went wrong');
    return data;
  }, [token]);
}

const ago = (iso?: string | null) => (iso ? <TimeHover iso={iso}>{shortAgo(iso)}</TimeHover> : <span className="text-faint">—</span>);
const initial = (name?: string) => (name || '?').trim().charAt(0).toUpperCase() || '?';
const siteUrl = (w?: string) => (!w ? '' : /^https?:\/\//i.test(w) ? w : `https://${w}`);
const siteLabel = (w?: string) => (w || '').replace(/^https?:\/\//i, '').replace(/\/$/, '');

// ── Create / edit ───────────────────────────────────────────────────────────

const CompanyDialog: React.FC<{ company?: Company; onClose: () => void; onSaved: (c: Company) => void }> = ({ company, onClose, onSaved }) => {
  const api = useApi();
  const [form, setForm] = useState({ name: company?.name || '', website: siteLabel(company?.website), plan: company?.plan || '', size: company?.size?.toString() || '', notes: company?.notes || '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setBusy(true); setError(null);
    try {
      const body = { ...form, size: form.size.trim() ? Number(form.size) : null };
      const saved = await api(company ? `/api/companies/${company.id}` : '/api/companies', { method: company ? 'PUT' : 'POST', body: JSON.stringify(body) });
      onSaved(saved);
    } catch (e: any) { setError(e.message); setBusy(false); }
  };
  const field = (k: keyof typeof form, label: string, placeholder: string, type = 'text') => (
    <label className="flex flex-col gap-1">
      <span className="ic-label mb-0">{label}</span>
      <input className="ic-input" type={type} autoFocus={k === 'name'} placeholder={placeholder} value={form[k]} onChange={e => setForm(f => ({ ...f, [k]: e.target.value }))}
        onKeyDown={e => { if (e.key === 'Enter' && form.name.trim()) save(); }} />
    </label>
  );
  return (
    <Dialog title={company ? 'Edit company' : 'New company'} icon={<Building2 className="w-5 h-5 text-muted" />} onClose={onClose} busy={busy}
      footer={<>
        <button className="ic-btn-ghost" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="ic-btn-primary" onClick={save} disabled={busy || !form.name.trim()}>{busy ? 'Saving…' : company ? 'Save' : 'Create company'}</button>
      </>}>
      {field('name', 'Name', 'e.g. Acme Inc.')}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {field('website', 'Website', 'acme.com')}
        {field('plan', 'Plan', 'e.g. Pro')}
        {field('size', 'Employees', 'e.g. 50', 'number')}
      </div>
      <label className="flex flex-col gap-1">
        <span className="ic-label mb-0">Notes</span>
        <textarea className="ic-input min-h-[70px]" value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} placeholder="Anything teammates should know" />
      </label>
      {error && <p className="text-[13px] text-red-600 dark:text-red-400">{error}</p>}
    </Dialog>
  );
};

// ── List ────────────────────────────────────────────────────────────────────

export const CompanyList: React.FC<{ onOpen: (id: string) => void }> = ({ onOpen }) => {
  const api = useApi();
  const token = useStore(s => s.token);
  const isLight = useStore(s => s.agent?.role === 'light');
  const [rows, setRows] = useState<CompanyRow[] | null>(null);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<Sort>('name');
  const [dir, setDir] = useState<'asc' | 'desc'>('asc');
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => {
      api(`/api/companies?search=${encodeURIComponent(search)}&sort=${sort}&dir=${dir}`).then(setRows).catch(e => setError(e.message));
    }, search ? 250 : 0);
    return () => clearTimeout(t);
  }, [api, search, sort, dir]);

  const sortBy = (k: Sort) => {
    if (sort === k) setDir(d => (d === 'asc' ? 'desc' : 'asc'));
    else { setSort(k); setDir(k === 'name' ? 'asc' : 'desc'); }
  };
  const exportCsv = async () => {
    setExporting(true);
    try {
      const r = await fetch(`${API_URL}/api/companies/export.csv`, { headers: { Authorization: `Bearer ${token}` } });
      if (!r.ok) throw new Error('Could not export');
      const url = URL.createObjectURL(await r.blob());
      const a = document.createElement('a');
      a.href = url; a.download = `companies-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
      URL.revokeObjectURL(url);
    } catch (e: any) { setError(e.message); }
    setExporting(false);
  };

  const th = (k: Sort, label: string, cls = '') => (
    <th className={`font-medium px-4 py-2.5 ${cls}`}>
      <button className="inline-flex items-center gap-1 hover:text-ink" onClick={() => sortBy(k)}>
        {label}{sort === k && (dir === 'asc' ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />)}
      </button>
    </th>
  );

  return (
    <div className="flex-1 min-w-0 flex flex-col">
      <div className="ic-panel-header justify-between">
        <div className="flex items-center gap-2.5 min-w-0">
          <Building2 className="w-5 h-5 text-muted shrink-0" />
          <h1 className="ic-title truncate">Companies</h1>
          {rows && <span className="text-[13px] text-muted tabular-nums">{rows.length.toLocaleString()}</span>}
        </div>
        {!isLight && (
          <div className="flex items-center gap-2">
            <button className="ic-btn-secondary h-8 text-[13px]" onClick={exportCsv} disabled={exporting || !rows?.length}>
              <Download className="w-4 h-4" /> {exporting ? 'Exporting…' : 'Export CSV'}
            </button>
            <button className="ic-btn-primary h-8 text-[13px]" onClick={() => setCreating(true)}><Plus className="w-4 h-4" /> New company</button>
          </div>
        )}
      </div>
      <div className="px-5 py-3 border-b border-line">
        <label className="flex items-center gap-2 h-8 px-3 rounded-lg border border-line bg-surface max-w-[380px]">
          <Search className="w-4 h-4 text-muted shrink-0" />
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search name, website or plan" className="flex-1 min-w-0 bg-transparent text-[13.5px] focus:outline-none placeholder:text-faint" />
          {search && <button onClick={() => setSearch('')} className="text-muted hover:text-ink"><X className="w-4 h-4" /></button>}
        </label>
      </div>
      {error && <p className="px-5 py-2 text-[13px] text-red-600 dark:text-red-400">{error}</p>}
      <div className="flex-1 min-h-0 overflow-auto">
        <table className="w-full text-[13.5px] min-w-[760px]">
          <thead className="sticky top-0 bg-surface z-[1]">
            <tr className="text-left text-[12.5px] text-muted border-b border-line">
              {th('name', 'Name')}
              <th className="font-medium px-4 py-2.5">Website</th>
              <th className="font-medium px-4 py-2.5">Plan</th>
              {th('people', 'People', 'w-[100px]')}
              {th('conversations', 'Conversations', 'w-[130px]')}
              {th('open', 'Open', 'w-[80px]')}
              {th('lastSeen', 'Last seen', 'w-[110px]')}
            </tr>
          </thead>
          <tbody>
            {rows === null && <tr><td colSpan={7} className="px-4 py-6 text-muted">Loading…</td></tr>}
            {rows?.length === 0 && (
              <tr><td colSpan={7} className="px-4 py-10 text-center text-muted">
                {search ? 'No companies match your search.' : 'No companies yet. Create one here, or set a company on a contact.'}
              </td></tr>
            )}
            {rows?.map(c => (
              <tr key={c.id} className="border-b border-line hover:bg-subtle/50 cursor-pointer" onClick={() => onOpen(c.id)}>
                <td className="px-4 py-2.5">
                  <span className="flex items-center gap-2.5 min-w-0">
                    <span className="w-7 h-7 rounded-lg bg-subtle text-ink text-[12px] font-semibold flex items-center justify-center shrink-0">{initial(c.name)}</span>
                    <span className="font-medium text-ink truncate">{c.name}</span>
                  </span>
                </td>
                <td className="px-4 py-2.5 text-muted truncate max-w-[200px]">{siteLabel(c.website) || <span className="text-faint">—</span>}</td>
                <td className="px-4 py-2.5 text-muted">{c.plan || <span className="text-faint">—</span>}</td>
                <td className="px-4 py-2.5 tabular-nums">{c.people}</td>
                <td className="px-4 py-2.5 tabular-nums">{c.conversations}</td>
                <td className="px-4 py-2.5 tabular-nums">{c.openConversations || <span className="text-faint">0</span>}</td>
                <td className="px-4 py-2.5 text-muted whitespace-nowrap">{ago(c.lastSeen)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {creating && <CompanyDialog onClose={() => setCreating(false)} onSaved={c => { setCreating(false); onOpen(c.id); }} />}
    </div>
  );
};

// ── One company ─────────────────────────────────────────────────────────────

const AddPersonDialog: React.FC<{ companyId: string; companyName: string; onClose: () => void; onAdded: () => void }> = ({ companyId, companyName, onClose, onAdded }) => {
  const api = useApi();
  const [q, setQ] = useState('');
  const [results, setResults] = useState<{ id: string; name: string; email?: string; companyName?: string }[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!q.trim()) { setResults([]); return; }
    const t = setTimeout(() => {
      api(`/api/contacts?search=${encodeURIComponent(q)}&pageSize=8`).then(d => setResults(d.rows || [])).catch(() => {});
    }, 250);
    return () => clearTimeout(t);
  }, [api, q]);
  const add = async (id: string) => {
    setBusy(id); setError(null);
    try { await api(`/api/customers/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify({ companyId }) }); onAdded(); }
    catch (e: any) { setError(e.message); setBusy(null); }
  };
  return (
    <Dialog title={`Add people to ${companyName}`} icon={<UserPlus className="w-5 h-5 text-muted" />} onClose={onClose} busy={!!busy}
      footer={<button className="ic-btn-ghost" onClick={onClose}>Done</button>}>
      <label className="flex items-center gap-2 h-9 px-3 rounded-lg border border-line bg-surface">
        <Search className="w-4 h-4 text-muted shrink-0" />
        <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Search contacts by name, email or user ID" className="flex-1 min-w-0 bg-transparent text-[13.5px] focus:outline-none placeholder:text-faint" />
      </label>
      <div className="flex flex-col max-h-[280px] overflow-y-auto -mx-1">
        {results.map(r => (
          <div key={r.id} className="flex items-center gap-3 px-1 py-2 border-b border-line last:border-0">
            <span className="w-7 h-7 rounded-full bg-subtle text-[12px] font-semibold flex items-center justify-center shrink-0">{initial(r.name)}</span>
            <span className="flex-1 min-w-0">
              <span className="block text-[13.5px] text-ink truncate">{r.name}</span>
              <span className="block text-[12px] text-muted truncate">{[r.email, r.companyName && `at ${r.companyName}`].filter(Boolean).join(' · ') || '—'}</span>
            </span>
            <button className="ic-btn-outline ic-btn-sm" disabled={!!busy} onClick={() => add(r.id)}>{busy === r.id ? 'Adding…' : 'Add'}</button>
          </div>
        ))}
        {q.trim() && !results.length && <p className="text-[13px] text-muted px-1 py-2">No contacts found.</p>}
      </div>
      {error && <p className="text-[13px] text-red-600 dark:text-red-400">{error}</p>}
    </Dialog>
  );
};

export const CompanyPage: React.FC<{
  id: string; onBack: () => void; onOpenContact: (id: string) => void; onOpenConversation: (id: string) => void;
}> = ({ id, onBack, onOpenContact, onOpenConversation }) => {
  const api = useApi();
  const role = useStore(s => s.agent?.role);
  const [data, setData] = useState<CompanyDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<'edit' | 'add' | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => { api(`/api/companies/${encodeURIComponent(id)}`).then(setData).catch(e => setError(e.message)); }, [api, id]);
  useEffect(load, [load]);

  const removePerson = async (personId: string) => {
    try { await api(`/api/customers/${encodeURIComponent(personId)}`, { method: 'PUT', body: JSON.stringify({ companyId: null }) }); load(); }
    catch (e: any) { setError(e.message); }
  };
  const remove = async () => {
    if (!data || !confirm(`Delete ${data.name}? Its ${data.people.length} people stay as contacts, without a company.`)) return;
    setBusy(true);
    try { await api(`/api/companies/${data.id}`, { method: 'DELETE' }); onBack(); } catch (e: any) { setError(e.message); setBusy(false); }
  };

  return (
    <div className="flex-1 min-w-0 flex flex-col">
      <div className="ic-panel-header justify-between">
        <div className="flex items-center gap-2.5 min-w-0">
          <button className="ic-icon-btn-ghost" onClick={onBack} title="Back to companies"><ArrowLeft className="w-[18px] h-[18px]" /></button>
          <h1 className="ic-title truncate">{data?.name || 'Company'}</h1>
        </div>
        {data && role !== 'light' && (
          <div className="flex items-center gap-2">
            <button className="ic-btn-secondary h-8 text-[13px]" onClick={() => setDialog('edit')}><Pencil className="w-4 h-4" /> Edit</button>
            {role === 'admin' && <button className="ic-btn-secondary h-8 text-[13px] hover:text-red-600" disabled={busy} onClick={remove}><Trash2 className="w-4 h-4" /> Delete</button>}
          </div>
        )}
      </div>
      {error && <p className="px-6 py-2 text-[13px] text-red-600 dark:text-red-400">{error}</p>}
      {!data && !error && <p className="px-6 py-6 text-muted text-[14px]">Loading…</p>}
      {data && (
        <div className="flex-1 min-h-0 overflow-y-auto">
          <div className="max-w-5xl p-6 flex flex-col gap-6">
            <div className="flex items-start gap-4">
              <span className="w-14 h-14 rounded-xl bg-subtle text-ink text-[22px] font-semibold flex items-center justify-center shrink-0">{initial(data.name)}</span>
              <div className="min-w-0 flex-1">
                <p className="text-[20px] font-semibold text-ink">{data.name}</p>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13.5px] text-muted mt-1">
                  {data.website && <a href={siteUrl(data.website)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-link hover:underline">{siteLabel(data.website)} <ExternalLink className="w-3 h-3" /></a>}
                  {data.plan && <span>Plan: <span className="text-ink">{data.plan}</span></span>}
                  {data.size !== undefined && data.size !== null && <span>{data.size.toLocaleString()} employees</span>}
                  {data.createdAt && <span>Added {ago(data.createdAt)}</span>}
                </div>
                {data.notes && <p className="text-[13.5px] text-ink mt-2 whitespace-pre-wrap">{data.notes}</p>}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3 max-w-xl">
              {[['People', data.people.length], ['Conversations', data.conversations.length], ['Open', data.openConversations]].map(([label, n]) => (
                <div key={label} className="rounded-xl border border-line px-4 py-3">
                  <p className="text-[12.5px] text-muted">{label}</p>
                  <p className="text-[20px] font-semibold text-ink tabular-nums">{Number(n).toLocaleString()}</p>
                </div>
              ))}
            </div>

            <section className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <h2 className="text-[15px] font-semibold text-ink flex items-center gap-2"><Users className="w-4 h-4 text-muted" /> People</h2>
                {role !== 'light' && <button className="ic-btn-outline ic-btn-sm" onClick={() => setDialog('add')}><UserPlus className="w-3.5 h-3.5" /> Add people</button>}
              </div>
              <div className="rounded-xl border border-line overflow-hidden">
                {!data.people.length && <p className="px-4 py-4 text-[13.5px] text-muted">Nobody yet. Add contacts to this company to see their conversations here.</p>}
                {data.people.map(p => (
                  <div key={p.id} className="group flex items-center gap-3 px-4 py-2.5 border-b border-line last:border-0 hover:bg-subtle/50 cursor-pointer" onClick={() => onOpenContact(p.id)}>
                    <span className="w-7 h-7 rounded-full bg-subtle text-[12px] font-semibold flex items-center justify-center shrink-0">{initial(p.name)}</span>
                    <span className="flex-1 min-w-0">
                      <span className="block text-[13.5px] text-ink truncate">{p.name}</span>
                      <span className="block text-[12px] text-muted truncate">{p.email || (p.externalId ? `User ID ${p.externalId}` : 'Lead')}</span>
                    </span>
                    <span className="text-[12.5px] text-muted whitespace-nowrap">{ago(p.lastSeen)}</span>
                    {role !== 'light' && (
                      <button className="ic-icon-btn-ghost w-7 h-7 opacity-0 group-hover:opacity-100 hover:text-red-600" title={`Remove ${p.name} from ${data.name}`}
                        onClick={e => { e.stopPropagation(); removePerson(p.id); }}>
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </section>

            <section className="flex flex-col gap-2">
              <h2 className="text-[15px] font-semibold text-ink flex items-center gap-2"><MessageSquare className="w-4 h-4 text-muted" /> Conversations</h2>
              <div className="rounded-xl border border-line overflow-hidden">
                {!data.conversations.length && <p className="px-4 py-4 text-[13.5px] text-muted">No conversations yet.</p>}
                {data.conversations.map(c => (
                  <button key={c.id} className="w-full text-left flex items-center gap-3 px-4 py-2.5 border-b border-line last:border-0 hover:bg-subtle/50" onClick={() => onOpenConversation(c.id)}>
                    <span className="text-[12.5px] text-muted tabular-nums w-16 shrink-0">#{String(c.ticketNumber).replace(/^#/, '')}</span>
                    <span className="flex-1 min-w-0">
                      <span className="block text-[13.5px] text-ink truncate">{c.title || c.snippet || 'Conversation'}</span>
                      <span className="block text-[12px] text-muted truncate">{c.customerName}</span>
                    </span>
                    <StatusPill status={c.status} />
                    <span className="text-[12.5px] text-muted whitespace-nowrap w-12 text-right">{ago(c.updatedAt)}</span>
                  </button>
                ))}
              </div>
              {data.conversations.length >= 50 && <p className="text-[12.5px] text-faint">Showing the 50 most recent.</p>}
            </section>
          </div>
        </div>
      )}
      {dialog === 'edit' && data && <CompanyDialog company={data} onClose={() => setDialog(null)} onSaved={() => { setDialog(null); load(); }} />}
      {dialog === 'add' && data && <AddPersonDialog companyId={data.id} companyName={data.name} onClose={() => setDialog(null)} onAdded={load} />}
    </div>
  );
};
