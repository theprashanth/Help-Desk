import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Bell, Check, Upload } from 'lucide-react';
import { useStore } from '../../store/useStore';
import { BACKEND_URL, relativeTime } from './shared';

type PushView = {
  configured: boolean; enabled: boolean; teamId: string; keyId: string; bundleId: string; hasKey: boolean;
  updatedAt: string | null; lastError: string | null; lastSentAt: string | null; devices: number;
};

/** Settings › Messenger › Mobile: Apple push notifications for the native iOS SDK (admins). */
export default function MobilePushCard({ isAdmin }: { isAdmin: boolean }) {
  const token = useStore(s => s.token);
  const [data, setData] = useState<PushView | null>(null);
  const [form, setForm] = useState({ teamId: '', keyId: '', bundleId: '', key: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const file = useRef<HTMLInputElement>(null);

  const api = async (init?: RequestInit) => {
    const r = await fetch(`${BACKEND_URL}/api/messenger/push`, { ...init, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` } });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'Something went wrong');
    return d as PushView;
  };
  const apply = (d: PushView) => { setData(d); setForm({ teamId: d.teamId, keyId: d.keyId, bundleId: d.bundleId, key: '' }); };
  useEffect(() => { if (isAdmin) api().then(apply).catch(e => setError(e.message)); }, [isAdmin]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (enabled?: boolean) => {
    setBusy(true); setError(null); setSaved(false);
    try {
      apply(await api({ method: 'PUT', body: JSON.stringify({ ...form, key: form.key || undefined, ...(enabled !== undefined ? { enabled } : {}) }) }));
      setSaved(true); setTimeout(() => setSaved(false), 2000);
    } catch (e: any) { setError(e.message); }
    setBusy(false);
  };
  const remove = async () => {
    if (!confirm('Remove the APNs key? Customers stop getting notifications in your app.')) return;
    setBusy(true); setError(null);
    try { apply(await api({ method: 'DELETE' })); } catch (e: any) { setError(e.message); }
    setBusy(false);
  };
  const readKey = (f: File) => { f.text().then(text => setForm(v => ({ ...v, key: text }))).catch(() => setError('Could not read that file')); };

  if (!isAdmin) return null;
  const field = (k: 'teamId' | 'keyId' | 'bundleId', label: string, placeholder: string) => (
    <label className="flex flex-col gap-1">
      <span className="ic-label mb-0">{label}</span>
      <input className="ic-input font-mono text-[13px]" placeholder={placeholder} value={form[k]} onChange={e => setForm(v => ({ ...v, [k]: e.target.value }))} />
    </label>
  );

  return (
    <div className="ic-card p-8 flex flex-col gap-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="ic-section-title flex items-center gap-2"><Bell className="w-5 h-5 text-muted" /> Push notifications (iOS)</h3>
          <p className="text-[14px] text-muted mt-1 leading-relaxed">
            When a teammate replies, customers get a notification on their iPhone, even with your app closed. Tapping it opens the conversation.
            Create an APNs key under Certificates, IDs &amp; Profiles › Keys in your Apple Developer account.
          </p>
        </div>
        {data?.configured && (
          <span className={`ic-badge shrink-0 ${data.enabled ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300' : ''}`}>{data.enabled ? 'On' : 'Off'}</span>
        )}
      </div>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {field('teamId', 'Team ID', 'ABCDE12345')}
        {field('keyId', 'Key ID', 'KEY1234567')}
        {field('bundleId', 'Bundle ID', 'com.example.app')}
      </div>
      <div className="flex flex-col gap-1">
        <span className="ic-label mb-0">APNs key (.p8)</span>
        <div className="flex items-center gap-2 flex-wrap">
          <input ref={file} type="file" accept=".p8" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) readKey(f); e.target.value = ''; }} />
          <button type="button" className="ic-btn-outline ic-btn-sm" onClick={() => file.current?.click()}><Upload className="w-3.5 h-3.5" /> {form.key ? 'Choose another file' : data?.hasKey ? 'Replace key' : 'Upload .p8 file'}</button>
          {form.key ? <span className="text-[13px] text-emerald-700 dark:text-emerald-300">Key ready to save</span>
            : data?.hasKey ? <span className="text-[13px] text-muted">A key is saved (it never leaves the server)</span>
            : <span className="text-[13px] text-faint">No key yet</span>}
        </div>
      </div>
      {error && <p className="text-[13px] text-red-600 dark:text-red-400 flex items-center gap-1.5"><AlertCircle className="w-4 h-4" /> {error}</p>}
      {data?.lastError && !error && <p className="text-[13px] text-amber-700 dark:text-amber-300">Last delivery failed: {data.lastError}</p>}
      <div className="flex items-center gap-2 flex-wrap">
        <button type="button" className="ic-btn-primary" disabled={busy} onClick={() => save()}>{busy ? 'Saving…' : 'Save'}</button>
        {data?.configured && (
          <>
            <button type="button" className="ic-btn-outline" disabled={busy} onClick={() => save(!data.enabled)}>{data.enabled ? 'Turn off' : 'Turn on'}</button>
            <button type="button" className="ic-btn-ghost hover:text-red-600" disabled={busy} onClick={remove}>Remove key</button>
          </>
        )}
        {saved && <span className="text-[13px] text-emerald-600 flex items-center gap-1"><Check className="w-4 h-4" /> Saved</span>}
      </div>
      {data && (
        <p className="text-[12.5px] text-faint">
          {data.devices} {data.devices === 1 ? 'device' : 'devices'} registered
          {data.lastSentAt ? ` · last notification ${relativeTime(data.lastSentAt)}` : ''}
          . Builds run from Xcode use Apple’s sandbox automatically; App Store and TestFlight builds use production.
        </p>
      )}
    </div>
  );
}

type AndroidView = { configured: boolean; enabled: boolean; projectId: string; clientEmail: string; updatedAt: string | null; lastError: string | null; lastSentAt: string | null; devices: number };

/** Settings › Messenger › Mobile: Firebase Cloud Messaging for the native Android SDK (admins). */
export function AndroidPushCard({ isAdmin }: { isAdmin: boolean }) {
  const token = useStore(s => s.token);
  const [data, setData] = useState<AndroidView | null>(null);
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const api = async (init?: RequestInit) => {
    const r = await fetch(`${BACKEND_URL}/api/messenger/push/android`, { ...init, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` } });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'Something went wrong');
    return d as AndroidView;
  };
  useEffect(() => { if (isAdmin) api().then(setData).catch(e => setError(e.message)); }, [isAdmin]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (enabled?: boolean) => {
    setBusy(true); setError(null); setSaved(false);
    try {
      setData(await api({ method: 'PUT', body: JSON.stringify({ ...(file ? { serviceAccount: file.text } : {}), ...(enabled !== undefined ? { enabled } : {}) }) }));
      setFile(null); setSaved(true); setTimeout(() => setSaved(false), 2000);
    } catch (e: any) { setError(e.message); }
    setBusy(false);
  };
  const remove = async () => {
    if (!confirm('Remove the Firebase service account? Customers stop getting notifications in your Android app.')) return;
    setBusy(true); setError(null);
    try { setData(await api({ method: 'DELETE' })); } catch (e: any) { setError(e.message); }
    setBusy(false);
  };

  if (!isAdmin) return null;
  return (
    <div className="ic-card p-8 flex flex-col gap-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="ic-section-title flex items-center gap-2"><Bell className="w-5 h-5 text-muted" /> Push notifications (Android)</h3>
          <p className="text-[14px] text-muted mt-1 leading-relaxed">
            Sent with Firebase Cloud Messaging. In the Firebase console, open Project settings › Service accounts › Generate new private key, and upload that JSON file here.
          </p>
        </div>
        {data?.configured && (
          <span className={`ic-badge shrink-0 ${data.enabled ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300' : ''}`}>{data.enabled ? 'On' : 'Off'}</span>
        )}
      </div>
      {data?.configured && (
        <p className="text-[13.5px] text-muted">Project <code className="font-mono text-[13px] text-ink">{data.projectId}</code> · <code className="font-mono text-[12.5px]">{data.clientEmail}</code></p>
      )}
      <div className="flex items-center gap-2 flex-wrap">
        <input ref={input} type="file" accept=".json,application/json" className="hidden"
          onChange={e => { const f = e.target.files?.[0]; if (f) f.text().then(text => setFile({ name: f.name, text })).catch(() => setError('Could not read that file')); e.target.value = ''; }} />
        <button type="button" className="ic-btn-outline ic-btn-sm" onClick={() => input.current?.click()}><Upload className="w-3.5 h-3.5" /> {data?.configured ? 'Replace service account' : 'Upload service account JSON'}</button>
        {file ? <span className="text-[13px] text-emerald-700 dark:text-emerald-300">{file.name} ready to save</span>
          : data?.configured ? <span className="text-[13px] text-muted">The private key never leaves the server</span> : null}
      </div>
      {error && <p className="text-[13px] text-red-600 dark:text-red-400 flex items-center gap-1.5"><AlertCircle className="w-4 h-4" /> {error}</p>}
      {data?.lastError && !error && <p className="text-[13px] text-amber-700 dark:text-amber-300">Last delivery failed: {data.lastError}</p>}
      <div className="flex items-center gap-2 flex-wrap">
        <button type="button" className="ic-btn-primary" disabled={busy || (!file && !data?.configured)} onClick={() => save()}>{busy ? 'Saving…' : 'Save'}</button>
        {data?.configured && (
          <>
            <button type="button" className="ic-btn-outline" disabled={busy} onClick={() => save(!data.enabled)}>{data.enabled ? 'Turn off' : 'Turn on'}</button>
            <button type="button" className="ic-btn-ghost hover:text-red-600" disabled={busy} onClick={remove}>Remove</button>
          </>
        )}
        {saved && <span className="text-[13px] text-emerald-600 flex items-center gap-1"><Check className="w-4 h-4" /> Saved</span>}
      </div>
      {data && <p className="text-[12.5px] text-faint">{data.devices} Android {data.devices === 1 ? 'device' : 'devices'} registered{data.lastSentAt ? ` · last notification ${relativeTime(data.lastSentAt)}` : ''}.</p>}
    </div>
  );
}
