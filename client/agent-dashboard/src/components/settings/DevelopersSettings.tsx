import { useEffect, useState } from 'react';
import { AlertCircle, Check, Copy, KeyRound, Plus, Trash2, X } from 'lucide-react';
import { useStore } from '../../store/useStore';
import { Agent } from '../../../../../shared/src/types';
import { BACKEND_URL, SettingsPageHeader, relativeTime } from './shared';

type Token = { id: string; name: string; hint: string; access: 'read' | 'write'; actAsId: string; createdAt: string; createdBy: string; lastUsedAt: string | null };

const ENDPOINTS: { method: string; path: string; what: string }[] = [
  { method: 'GET', path: '/me', what: 'The workspace, this token and the teammate it acts as' },
  { method: 'GET', path: '/conversations', what: 'List conversations. Filters: ?status=open,waiting &assignedAgentId= &tag= &kind=ticket &search=' },
  { method: 'POST', path: '/conversations', what: 'Start a conversation or ticket: { kind, customer: { id | externalId }, title, message: { content } }' },
  { method: 'GET', path: '/conversations/:id', what: 'One conversation' },
  { method: 'PUT', path: '/conversations/:id', what: 'Change status, priority, tags, assignedAgentId, teamId, title, snoozedUntil, ticketTypeId, ticketFields' },
  { method: 'GET', path: '/conversations/:id/messages', what: 'Its messages and internal notes, oldest first' },
  { method: 'POST', path: '/conversations/:id/reply', what: 'Reply to the customer or add a note: { body, type: "reply" | "note" }' },
  { method: 'GET', path: '/contacts', what: 'List contacts. ?search= &segment= &page=' },
  { method: 'POST', path: '/contacts', what: 'Create a contact, or update the one with the same externalId (or email): { externalId, email, name, phone, attributes }' },
  { method: 'GET', path: '/contacts/:id', what: 'One contact with their conversations' },
  { method: 'PUT', path: '/contacts/:id', what: 'Change name, email, phone, tags, companyId or blocked' },
  { method: 'GET', path: '/tags', what: 'Tags' },
  { method: 'GET', path: '/teammates', what: 'Teammates' },
  { method: 'GET', path: '/teams', what: 'Teams' },
];

const METHOD_COLORS: Record<string, string> = {
  GET: 'bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300',
  POST: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
  PUT: 'bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300',
};

/** Settings › Developers: REST API access tokens and a short API reference. */
export default function DevelopersSettings({ onBack }: { onBack: () => void }) {
  const token = useStore(s => s.token);
  const me = useStore(s => s.agent);
  const isAdmin = me?.role === 'admin';
  const [tokens, setTokens] = useState<Token[] | null>(null);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ name: '', access: 'write' as 'read' | 'write', actAsId: '' });
  const [busy, setBusy] = useState(false);
  const [fresh, setFresh] = useState<{ id: string; token: string } | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Token | null>(null);

  const api = async (path: string, init?: RequestInit) => {
    const r = await fetch(`${BACKEND_URL}/api${path}`, { ...init, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` } });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'Something went wrong');
    return d;
  };
  const load = () => api('/developers/tokens').then(setTokens).catch(e => setError(e.message));
  useEffect(() => {
    if (!isAdmin) return;
    load();
    api('/auth/agents').then(setAgents).catch(() => {});
  }, [isAdmin]); // eslint-disable-line react-hooks/exhaustive-deps

  const nameOf = (id: string) => agents.find(a => a.id === id)?.name || 'Removed teammate';
  const copy = async (key: string, text: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(key); setTimeout(() => setCopied(null), 1500); } catch { /* ignore */ }
  };

  const create = async () => {
    setBusy(true); setError(null);
    try {
      const t = await api('/developers/tokens', { method: 'POST', body: JSON.stringify({ ...form, actAsId: form.actAsId || me?.id }) });
      setFresh({ id: t.id, token: t.token });
      setCreating(false); setForm({ name: '', access: 'write', actAsId: '' });
      await load();
    } catch (e: any) { setError(e.message); }
    setBusy(false);
  };
  const remove = async (t: Token) => {
    setBusy(true); setError(null);
    try { await api(`/developers/tokens/${t.id}`, { method: 'DELETE' }); if (fresh?.id === t.id) setFresh(null); await load(); } catch (e: any) { setError(e.message); }
    setConfirmDelete(null); setBusy(false);
  };

  const base = `${BACKEND_URL}/api/v1`;
  const example = `curl ${base}/conversations?status=open \\\n  -H "Authorization: Bearer <your token>"`;

  return (
    <div className="flex flex-col h-full min-h-0">
      <SettingsPageHeader title="Developers" onBack={onBack} />
      <div className="flex-1 min-h-0 overflow-y-auto p-8">
        <div className="max-w-5xl flex flex-col gap-8">
          <p className="text-[14px] text-muted -mt-2">
            Connect your own systems with the REST API: create tickets from your app, sync contacts, or reply from another tool.
            To get told when things happen here, add a webhook in <span className="text-ink">Integrations</span>.
          </p>

          {!isAdmin && <p className="text-[14px] text-muted">Only admins can see or manage access tokens.</p>}

          {isAdmin && (
            <section className="flex flex-col gap-3">
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-[15px] font-semibold text-ink">Access tokens</h3>
                {!creating && (
                  <button type="button" className="ic-btn-outline ic-btn-sm" onClick={() => { setCreating(true); setFresh(null); }}>
                    <Plus className="w-3.5 h-3.5" /> New token
                  </button>
                )}
              </div>

              {creating && (
                <div className="rounded-xl border border-line p-4 flex flex-col gap-3">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <label className="flex flex-col gap-1">
                      <span className="ic-label mb-0">Name</span>
                      <input autoFocus className="ic-input" placeholder="e.g. Billing system" maxLength={60} value={form.name}
                        onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                        onKeyDown={e => { if (e.key === 'Enter' && form.name.trim()) create(); if (e.key === 'Escape') setCreating(false); }} />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="ic-label mb-0">Access</span>
                      <select className="ic-input" value={form.access} onChange={e => setForm(f => ({ ...f, access: e.target.value as 'read' | 'write' }))}>
                        <option value="write">Read and write</option>
                        <option value="read">Read only</option>
                      </select>
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="ic-label mb-0">Acts as</span>
                      <select className="ic-input" value={form.actAsId || me?.id || ''} onChange={e => setForm(f => ({ ...f, actAsId: e.target.value }))}>
                        {agents.map(a => <option key={a.id} value={a.id}>{a.name}{a.id === me?.id ? ' (you)' : ''}</option>)}
                      </select>
                    </label>
                  </div>
                  <p className="text-[13px] text-muted">Replies, notes and changes made with this token show as this teammate, and their role decides what the token may do.</p>
                  <div className="flex items-center gap-2">
                    <button type="button" className="ic-btn-primary" disabled={busy || !form.name.trim()} onClick={create}>{busy ? 'Creating…' : 'Create token'}</button>
                    <button type="button" className="ic-btn-ghost" onClick={() => setCreating(false)}>Cancel</button>
                  </div>
                </div>
              )}

              {fresh && (
                <div className="rounded-xl border border-emerald-300 bg-emerald-50/60 dark:border-emerald-500/40 dark:bg-emerald-500/10 p-4 flex flex-col gap-2">
                  <p className="text-[14px] font-medium text-ink flex items-center gap-2"><KeyRound className="w-4 h-4" /> Copy your new token now. You won’t be able to see it again.</p>
                  <div className="flex items-center gap-2 min-w-0">
                    <code className="font-mono text-[12.5px] text-ink bg-surface border border-line rounded-md px-2 py-1.5 flex-1 min-w-0 break-all">{fresh.token}</code>
                    <button type="button" className="ic-btn-outline ic-btn-sm shrink-0" onClick={() => copy('fresh', fresh.token)}>
                      {copied === 'fresh' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />} {copied === 'fresh' ? 'Copied' : 'Copy'}
                    </button>
                    <button type="button" className="ic-icon-btn-ghost shrink-0" title="Done" onClick={() => setFresh(null)}><X className="w-4 h-4" /></button>
                  </div>
                </div>
              )}

              {error && (
                <p className="text-[13px] text-red-600 dark:text-red-400 flex items-center gap-1.5"><AlertCircle className="w-4 h-4" /> {error}</p>
              )}

              <div className="rounded-xl border border-line overflow-x-auto">
                <table className="w-full text-[14px] min-w-[680px]">
                  <thead>
                    <tr className="text-left text-[12.5px] text-muted border-b border-line">
                      <th className="font-medium px-4 py-2.5">Name</th>
                      <th className="font-medium px-4 py-2.5">Token</th>
                      <th className="font-medium px-4 py-2.5">Access</th>
                      <th className="font-medium px-4 py-2.5">Acts as</th>
                      <th className="font-medium px-4 py-2.5">Created</th>
                      <th className="font-medium px-4 py-2.5">Last used</th>
                      <th className="px-2 py-2.5 w-10" />
                    </tr>
                  </thead>
                  <tbody>
                    {tokens === null && <tr><td colSpan={7} className="px-4 py-4 text-muted">Loading…</td></tr>}
                    {tokens?.length === 0 && <tr><td colSpan={7} className="px-4 py-4 text-muted">No tokens yet. Create one for each app that talks to the API, so you can revoke them one at a time.</td></tr>}
                    {tokens?.map(t => (
                      <tr key={t.id} className="border-b border-line last:border-0">
                        <td className="px-4 py-3 text-ink font-medium">{t.name}</td>
                        <td className="px-4 py-3 font-mono text-[12.5px] text-muted">hdk_…{t.hint}</td>
                        <td className="px-4 py-3 text-muted whitespace-nowrap">{t.access === 'read' ? 'Read only' : 'Read and write'}</td>
                        <td className="px-4 py-3 text-muted">{nameOf(t.actAsId)}</td>
                        <td className="px-4 py-3 text-muted whitespace-nowrap">{new Date(t.createdAt).toLocaleDateString([], { dateStyle: 'medium' })}</td>
                        <td className="px-4 py-3 text-muted whitespace-nowrap">{t.lastUsedAt ? relativeTime(t.lastUsedAt) : 'Not used yet'}</td>
                        <td className="px-2 py-3">
                          {confirmDelete?.id === t.id ? (
                            <span className="flex items-center gap-1 whitespace-nowrap">
                              <button type="button" className="ic-btn-sm rounded-md px-2 py-1 bg-red-600 text-white text-[12.5px]" disabled={busy} onClick={() => remove(t)}>Revoke</button>
                              <button type="button" className="ic-icon-btn-ghost w-7 h-7" title="Cancel" onClick={() => setConfirmDelete(null)}><X className="w-3.5 h-3.5" /></button>
                            </span>
                          ) : (
                            <button type="button" className="ic-icon-btn-ghost w-7 h-7 hover:text-red-600" title={`Revoke ${t.name}`} onClick={() => setConfirmDelete(t)}>
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-[12.5px] text-faint">Revoking a token stops every app using it right away. Creating and revoking tokens is recorded in the audit log.</p>
            </section>
          )}

          <section className="flex flex-col gap-3">
            <h3 className="text-[15px] font-semibold text-ink">REST API</h3>
            <p className="text-[14px] text-muted">
              Base URL <code className="font-mono text-[13px] text-ink">{base}</code>. Send the token in the <code className="font-mono text-[13px]">Authorization</code> header.
              Requests and responses are JSON. Each token may make 600 requests a minute.
            </p>
            <div className="relative">
              <pre className="font-mono text-[12.5px] text-ink bg-sidebar border border-line rounded-lg p-3 overflow-x-auto">{example}</pre>
              <button type="button" className="ic-icon-btn-ghost w-7 h-7 absolute top-2 right-2" title="Copy" onClick={() => copy('example', example)}>
                {copied === 'example' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </div>
            <div className="rounded-xl border border-line overflow-x-auto">
              <table className="w-full text-[13.5px] min-w-[640px]">
                <tbody>
                  {ENDPOINTS.map(e => (
                    <tr key={e.method + e.path} className="border-b border-line last:border-0 align-top">
                      <td className="px-4 py-2.5 w-16"><span className={`ic-badge font-mono ${METHOD_COLORS[e.method] || ''}`}>{e.method}</span></td>
                      <td className="px-2 py-2.5 font-mono text-[12.5px] text-ink whitespace-nowrap">{e.path}</td>
                      <td className="px-4 py-2.5 text-muted">{e.what}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-[13px] text-muted">
              Errors come back as <code className="font-mono text-[12.5px]">{'{ "error": "…", "code": "…" }'}</code> with status 400 (bad input), 401 (missing or revoked token),
              403 (read-only token or not allowed for the teammate), 404 (not found) or 429 (rate limit; see <code className="font-mono text-[12.5px]">Retry-After</code>).
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
