import React, { useEffect, useState } from 'react';
import { Check, Copy, Eye, EyeOff, Globe, Plus, Trash2, X } from 'lucide-react';
import { useStore } from '../../store/useStore';
import { MessengerInstallation } from '../../../../../shared/src/types';
import { BACKEND_URL, relativeTime } from './shared';

type Key = { id: string; name: string; createdAt: string; lastUsedAt: string | null; hint: string };

const AppleIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true"><path d="M16.37 12.52c.02 2.47 2.17 3.29 2.19 3.3-.02.06-.34 1.17-1.13 2.32-.68.99-1.39 1.98-2.5 2-1.1.02-1.45-.65-2.71-.65-1.25 0-1.65.63-2.69.67-1.07.04-1.89-1.07-2.58-2.06-1.4-2.03-2.48-5.73-1.03-8.24.72-1.24 2-2.03 3.4-2.05 1.06-.02 2.06.71 2.71.71.65 0 1.87-.88 3.15-.75.54.02 2.05.22 3.02 1.64-.08.05-1.8 1.05-1.78 3.11M14.3 5.43c.57-.7.96-1.66.85-2.63-.83.03-1.83.55-2.42 1.24-.53.61-1 1.6-.87 2.54.92.07 1.87-.47 2.44-1.15" /></svg>
);
const AndroidIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true"><path d="M17.6 9.48l1.84-3.18a.38.38 0 0 0-.66-.38l-1.86 3.22a11.4 11.4 0 0 0-9.84 0L5.22 5.92a.38.38 0 0 0-.66.38L6.4 9.48A10.8 10.8 0 0 0 1 18h22a10.8 10.8 0 0 0-5.4-8.52M7 15.25a1.25 1.25 0 1 1 0-2.5 1.25 1.25 0 0 1 0 2.5m10 0a1.25 1.25 0 1 1 0-2.5 1.25 1.25 0 0 1 0 2.5" /></svg>
);

/** Web / iOS / Android status (identity verification is one setting for every platform). */
export function PlatformCards({ enforced, installations }: { enforced: boolean; installations: MessengerInstallation[] }) {
  const has = (p: 'web' | 'ios' | 'android') => installations.some(i =>
    p === 'web' ? i.kind === 'website' : i.kind === 'mobile' && (i.platform === p || i.platform === 'react-native'));
  const cards: { id: 'web' | 'ios' | 'android'; label: string; icon: React.ReactNode }[] = [
    { id: 'web', label: 'Web messenger', icon: <Globe className="w-7 h-7" /> },
    { id: 'ios', label: 'iOS messenger', icon: <AppleIcon className="w-7 h-7" /> },
    { id: 'android', label: 'Android messenger', icon: <AndroidIcon className="w-7 h-7" /> },
  ];
  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
      {cards.map(c => (
        <div key={c.id} className="rounded-xl border border-line p-4 flex items-start gap-3">
          <span className="text-ink shrink-0">{c.icon}</span>
          <div className="min-w-0">
            <p className="text-[14px] font-semibold text-ink flex items-center gap-2 flex-wrap">
              {c.label}
              <span className={`ic-badge ${enforced ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300' : ''}`}>{enforced ? 'On' : 'Off'}</span>
            </p>
            <p className="text-[13px] text-muted mt-0.5">
              {enforced ? `Identity verification is enforced for ${c.id === 'web' ? 'web' : c.id === 'ios' ? 'iOS' : 'Android'}` : 'Signed-in users aren’t verified'}
              {!has(c.id) && <span className="block text-faint">Not installed yet</span>}
            </p>
          </div>
        </div>
      ))}
    </div>
  );
}

/** Settings › Security › Messenger: the keys your server signs user_hash with. */
export default function IdentityKeys({ isAdmin }: { isAdmin: boolean }) {
  const token = useStore(s => s.token);
  const [keys, setKeys] = useState<Key[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState<Record<string, string>>({});
  const [copied, setCopied] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<Key | null>(null);

  const api = async (path: string, init?: RequestInit) => {
    const r = await fetch(`${BACKEND_URL}/api/security/identity-keys${path}`, { ...init, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` } });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'Something went wrong');
    return d;
  };
  const load = () => api('').then(setKeys).catch(e => setError(e.message));
  useEffect(() => { if (isAdmin) load(); }, [isAdmin]); // eslint-disable-line react-hooks/exhaustive-deps

  const reveal = async (k: Key) => {
    if (shown[k.id]) { setShown(s => { const n = { ...s }; delete n[k.id]; return n; }); return; }
    try { const d = await api(`/${k.id}/secret`); setShown(s => ({ ...s, [k.id]: d.secret })); } catch (e: any) { setError(e.message); }
  };
  const copy = async (k: Key) => {
    try {
      const secret = shown[k.id] || (await api(`/${k.id}/secret`)).secret;
      await navigator.clipboard.writeText(secret);
      setCopied(k.id); setTimeout(() => setCopied(null), 1500);
    } catch (e: any) { setError(e.message); }
  };
  const create = async () => {
    setBusy(true); setError(null);
    try {
      const k = await api('', { method: 'POST', body: JSON.stringify({ name }) });
      setShown(s => ({ ...s, [k.id]: k.secret }));
      setCreating(false); setName('');
      await load();
    } catch (e: any) { setError(e.message); }
    setBusy(false);
  };
  const remove = async (k: Key) => {
    setBusy(true); setError(null);
    try { await api(`/${k.id}`, { method: 'DELETE' }); setConfirmDelete(null); await load(); } catch (e: any) { setError(e.message); setConfirmDelete(null); }
    setBusy(false);
  };

  if (!isAdmin) return <p className="text-[14px] text-muted">Only admins can see or manage secret keys.</p>;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <p className="text-[15px] font-semibold text-ink">Secret keys</p>
        {!creating && (
          <button type="button" className="ic-btn-outline ic-btn-sm" onClick={() => setCreating(true)} disabled={(keys?.length || 0) >= 5}>
            <Plus className="w-3.5 h-3.5" /> Create new
          </button>
        )}
      </div>
      {creating && (
        <div className="flex items-center gap-2">
          <input autoFocus className="ic-input flex-1" placeholder="Name, e.g. Web app or Mobile app" value={name} maxLength={60}
            onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') create(); if (e.key === 'Escape') setCreating(false); }} />
          <button type="button" className="ic-btn-primary" disabled={busy} onClick={create}>{busy ? 'Creating…' : 'Create'}</button>
          <button type="button" className="ic-icon-btn-ghost" onClick={() => setCreating(false)} title="Cancel"><X className="w-4 h-4" /></button>
        </div>
      )}
      {error && <p className="text-[13px] text-red-600 dark:text-red-400">{error}</p>}
      <div className="rounded-xl border border-line overflow-x-auto">
        <table className="w-full text-[14px] min-w-[640px]">
          <thead>
            <tr className="text-left text-[12.5px] text-muted border-b border-line">
              <th className="font-medium px-4 py-2.5">Name</th>
              <th className="font-medium px-4 py-2.5">Key</th>
              <th className="font-medium px-4 py-2.5">Created on</th>
              <th className="font-medium px-4 py-2.5">Platform</th>
              <th className="font-medium px-4 py-2.5">Last used</th>
              <th className="px-2 py-2.5 w-10" />
            </tr>
          </thead>
          <tbody>
            {keys === null && <tr><td colSpan={6} className="px-4 py-4 text-muted">Loading…</td></tr>}
            {keys?.length === 0 && <tr><td colSpan={6} className="px-4 py-4 text-muted">No keys yet. Create one, then use it on your server to sign <code className="font-mono text-[13px]">user_hash</code>.</td></tr>}
            {keys?.map(k => (
              <tr key={k.id} className="border-b border-line last:border-0 align-middle">
                <td className="px-4 py-3 text-ink font-medium">{k.name}</td>
                <td className="px-4 py-3">
                  <div className="flex items-center gap-1 min-w-0">
                    <button type="button" className="ic-icon-btn-ghost w-7 h-7" title="Copy key" onClick={() => copy(k)}>
                      {copied === k.id ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                    <button type="button" className="ic-icon-btn-ghost w-7 h-7" title={shown[k.id] ? 'Hide' : 'Show key'} onClick={() => reveal(k)}>
                      {shown[k.id] ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                    <code className="font-mono text-[12.5px] text-ink truncate max-w-[280px]" title={shown[k.id] || undefined}>{shown[k.id] || `••••••••••••${k.hint.slice(1)}`}</code>
                  </div>
                </td>
                <td className="px-4 py-3 text-muted whitespace-nowrap">{new Date(k.createdAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</td>
                <td className="px-4 py-3 text-muted">All</td>
                <td className="px-4 py-3 text-muted whitespace-nowrap">{k.lastUsedAt ? relativeTime(k.lastUsedAt) : 'Not used yet'}</td>
                <td className="px-2 py-3">
                  <button type="button" className="ic-icon-btn-ghost w-7 h-7 hover:text-red-600" title={`Delete ${k.name}`} onClick={() => setConfirmDelete(k)}>
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="ic-help">
        Any of these keys can sign <code className="font-mono">user_hash</code>. To replace one without downtime: create a new key, switch your server to it, then delete the old one.
      </p>
      {confirmDelete && (
        <div className="rounded-xl border border-red-200 bg-red-50 dark:border-red-500/30 dark:bg-red-500/10 p-3.5 flex items-center gap-3 flex-wrap">
          <p className="text-[13.5px] text-red-800 dark:text-red-200 flex-1 min-w-[220px]">
            Delete “{confirmDelete.name}”? Signed-in users whose <code className="font-mono">user_hash</code> was made with it are treated as guests until your server uses another key.
          </p>
          <button type="button" className="ic-btn-secondary" disabled={busy} onClick={() => setConfirmDelete(null)}>Cancel</button>
          <button type="button" className="ic-btn-danger" disabled={busy} onClick={() => remove(confirmDelete)}>{busy ? 'Deleting…' : 'Delete key'}</button>
        </div>
      )}
    </div>
  );
}

