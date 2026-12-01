import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Check, Copy, ImagePlus, Plus, Store, Trash2, X } from 'lucide-react';
import { useStore } from '../../store/useStore';
import { Brand } from '../../../../../shared/src/types';
import { refreshBrands } from '../../lib/brands';
import { BACKEND_URL, SettingsPageHeader } from './shared';

type Row = Omit<Brand, 'domains' | 'createdAt'> & { domainsText: string; createdAt?: string; key: string };

const toRow = (b: Brand): Row => ({ ...b, domainsText: b.domains.join(', '), key: b.id });
const toBrand = (r: Row) => ({
  id: r.id || undefined, name: r.name.trim(), themeColor: r.themeColor || undefined, logoUrl: r.logoUrl || undefined,
  greeting: r.greeting?.trim() || undefined, welcome: r.welcome?.trim() || undefined,
  domains: r.domainsText.split(/[\s,]+/).map(d => d.trim()).filter(Boolean),
});

/** Settings › Brands: more brands served from this workspace, each with its own Messenger look. */
export default function BrandsSettings({ onBack }: { onBack: () => void }) {
  const token = useStore(s => s.token);
  const me = useStore(s => s.agent);
  const workspaceName = useStore(s => s.workspaceName);
  const isAdmin = me?.role === 'admin';
  const [rows, setRows] = useState<Row[]>([]);
  const [original, setOriginal] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const fileRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const auth = { Authorization: `Bearer ${token}` };

  const apply = (list: Brand[]) => { const r = list.map(toRow); setRows(r); setOriginal(JSON.stringify(r.map(toBrand))); };
  useEffect(() => {
    fetch(`${BACKEND_URL}/api/brands`, { headers: auth })
      .then(r => (r.ok ? r.json() : []))
      .then(apply)
      .catch(e => setError(e.message))
      .finally(() => setLoading(false));
  }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  const dirty = JSON.stringify(rows.map(toBrand)) !== original;
  const update = (key: string, patch: Partial<Row>) => setRows(rs => rs.map(r => (r.key === key ? { ...r, ...patch } : r)));
  const add = () => setRows(rs => [...rs, { key: `new_${Date.now()}`, id: '', name: '', domainsText: '', themeColor: '#0E7C66' }]);

  const save = async () => {
    setSaving(true); setError(null); setSaved(false);
    try {
      const r = await fetch(`${BACKEND_URL}/api/brands`, { method: 'PUT', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ brands: rows.map(toBrand) }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Could not save');
      apply(d); refreshBrands();
      setSaved(true); setTimeout(() => setSaved(false), 2000);
    } catch (e: any) { setError(e.message); }
    setSaving(false);
  };

  const uploadLogo = async (key: string, file: File) => {
    setUploading(key); setError(null);
    try {
      const body = new FormData();
      body.append('file', file);
      const r = await fetch(`${BACKEND_URL}/api/messenger/logo`, { method: 'POST', headers: auth, body });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Could not upload the logo');
      update(key, { logoUrl: d.url });
    } catch (e: any) { setError(e.message); }
    setUploading(null);
  };

  const snippet = (id: string) => `ChaiShots('boot', { app_id: '…', brand_id: '${id}' })`;
  const copy = async (id: string) => {
    try { await navigator.clipboard.writeText(snippet(id)); setCopied(id); setTimeout(() => setCopied(null), 1500); } catch { /* ignore */ }
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      <SettingsPageHeader title="Brands" onBack={onBack}>
        {isAdmin && (
          <div className="flex items-center gap-2">
            {saved && <span className="text-[13px] text-emerald-600 flex items-center gap-1"><Check className="w-4 h-4" /> Saved</span>}
            <button type="button" className="ic-btn-primary" disabled={!dirty || saving} onClick={save}>{saving ? 'Saving…' : 'Save'}</button>
          </div>
        )}
      </SettingsPageHeader>
      <div className="flex-1 min-h-0 overflow-y-auto p-8">
        <div className="max-w-5xl flex flex-col gap-4">
          <p className="text-[14px] text-muted -mt-2">
            Support several brands from one inbox. On each brand’s websites the Messenger shows that brand’s name, colour, logo and greeting,
            and its conversations are marked with the brand, with an inbox per brand. Anything you leave empty uses the Messenger settings.
          </p>
          {error && (
            <div className="p-3 bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300 rounded-lg text-[13px] flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" /> {error}
            </div>
          )}

          <div className="rounded-xl border border-line p-4 flex items-center gap-3">
            <span className="ic-tile-icon bg-subtle text-ink"><Store className="w-5 h-5" /></span>
            <div className="min-w-0">
              <p className="text-[14px] font-semibold text-ink">{workspaceName || 'Default brand'} <span className="ic-badge ml-1">Default</span></p>
              <p className="text-[13px] text-muted">Every website without a brand of its own. Its look is set in Messenger Live Chat › Widget.</p>
            </div>
          </div>

          {loading && <p className="text-[14px] text-muted">Loading…</p>}
          {rows.map(r => (
            <div key={r.key} className="rounded-xl border border-line p-4 flex flex-col gap-3">
              <div className="flex items-start gap-3">
                <div className="shrink-0">
                  <input type="file" accept="image/png,image/jpeg,image/gif,image/webp" className="hidden" ref={el => { fileRefs.current[r.key] = el; }}
                    onChange={e => { const f = e.target.files?.[0]; if (f) uploadLogo(r.key, f); e.target.value = ''; }} />
                  <button type="button" disabled={!isAdmin || uploading === r.key} onClick={() => fileRefs.current[r.key]?.click()}
                    title={r.logoUrl ? 'Change logo' : 'Upload a logo'}
                    className="w-14 h-14 rounded-xl border border-dashed border-line flex items-center justify-center overflow-hidden hover:bg-subtle"
                    style={r.logoUrl ? undefined : { background: `${r.themeColor || '#64748b'}18`, color: r.themeColor || undefined }}>
                    {r.logoUrl ? <img src={r.logoUrl} alt="" className="w-full h-full object-contain" /> : uploading === r.key ? <span className="text-[11px] text-muted">…</span> : <ImagePlus className="w-5 h-5" />}
                  </button>
                  {r.logoUrl && isAdmin && <button type="button" className="text-[12px] text-muted hover:text-ink w-full mt-1" onClick={() => update(r.key, { logoUrl: undefined })}>Remove</button>}
                </div>
                <div className="flex-1 min-w-0 grid grid-cols-1 md:grid-cols-[1fr_auto] gap-3">
                  <label className="flex flex-col gap-1">
                    <span className="ic-label mb-0">Brand name</span>
                    <input className="ic-input" placeholder="e.g. Tea Club" maxLength={60} value={r.name} disabled={!isAdmin} onChange={e => update(r.key, { name: e.target.value })} />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="ic-label mb-0">Colour</span>
                    <span className="flex items-center gap-2">
                      <input type="color" className="w-10 h-9 rounded-md border border-line bg-surface cursor-pointer" value={r.themeColor || '#64748b'} disabled={!isAdmin}
                        onChange={e => update(r.key, { themeColor: e.target.value.toUpperCase() })} />
                      <input className="ic-input w-28 font-mono text-[13px]" value={r.themeColor || ''} placeholder="#0E7C66" disabled={!isAdmin}
                        onChange={e => update(r.key, { themeColor: e.target.value.trim() || undefined })} />
                    </span>
                  </label>
                  <label className="flex flex-col gap-1 md:col-span-2">
                    <span className="ic-label mb-0">Websites</span>
                    <input className="ic-input" placeholder="teaclub.com, help.teaclub.com" value={r.domainsText} disabled={!isAdmin} onChange={e => update(r.key, { domainsText: e.target.value })} />
                    <span className="text-[12.5px] text-faint">The Messenger uses this brand on these domains and their subdomains.</span>
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="ic-label mb-0">Greeting <span className="text-faint font-normal">(header subtitle)</span></span>
                    <input className="ic-input" placeholder="Uses the Messenger greeting" maxLength={80} value={r.greeting || ''} disabled={!isAdmin} onChange={e => update(r.key, { greeting: e.target.value })} />
                  </label>
                  <label className="flex flex-col gap-1 md:col-span-2">
                    <span className="ic-label mb-0">Welcome message</span>
                    <textarea className="ic-input min-h-[60px]" placeholder="Uses the Messenger welcome message" maxLength={300} value={r.welcome || ''} disabled={!isAdmin} onChange={e => update(r.key, { welcome: e.target.value })} />
                  </label>
                </div>
                {isAdmin && (
                  <button type="button" className="ic-icon-btn-ghost hover:text-red-600 shrink-0" title={`Delete ${r.name || 'brand'}`}
                    onClick={() => setRows(rs => rs.filter(x => x.key !== r.key))}>
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
              {r.id && (
                <div className="flex items-center gap-2 text-[12.5px] text-muted pl-[68px] min-w-0">
                  <span className="shrink-0">Or pick it in your install code:</span>
                  <code className="font-mono text-ink truncate">{snippet(r.id)}</code>
                  <button type="button" className="ic-icon-btn-ghost w-7 h-7 shrink-0" title="Copy" onClick={() => copy(r.id)}>
                    {copied === r.id ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                </div>
              )}
            </div>
          ))}

          {isAdmin && (
            <button type="button" className="ic-btn-outline self-start" onClick={add}><Plus className="w-4 h-4" /> Add brand</button>
          )}
          {!isAdmin && <p className="text-[13px] text-muted">Only admins can change brands.</p>}
          {rows.some(r => r.id) && (
            <p className="text-[12.5px] text-faint flex items-center gap-1"><X className="w-3 h-3" /> Deleting a brand moves its conversations back to the default brand.</p>
          )}
        </div>
      </div>
    </div>
  );
}
