import { useEffect, useState } from 'react';
import { Check, Copy, Download, KeyRound, ShieldCheck } from 'lucide-react';
import { useStore } from '../../store/useStore';
import { BACKEND_URL } from './shared';

type Status = { enabled: boolean; backupCodesLeft: number; required: boolean };

/**
 * Two-factor authentication for your own account: set it up with an authenticator app (QR code),
 * keep backup codes, turn it off. Used in Profile and in the "your workspace requires 2FA" screen.
 */
export default function TwoFactorCard({ onEnabled, compact }: { onEnabled?: () => void; compact?: boolean }) {
  const token = useStore(s => s.token);
  const [status, setStatus] = useState<Status | null>(null);
  const [setup, setSetup] = useState<{ qr: string; secret: string } | null>(null);
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [mode, setMode] = useState<'idle' | 'disable' | 'newCodes'>('idle');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const api = async (path: string, body?: any) => {
    const r = await fetch(`${BACKEND_URL}/api/auth/2fa${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'Something went wrong');
    return d;
  };
  const load = () => api('').then(setStatus).catch(e => setError(e.message));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (fn: () => Promise<void>) => { setBusy(true); setError(null); try { await fn(); } catch (e: any) { setError(e.message); } setBusy(false); };
  const start = () => run(async () => { setSetup(await api('/setup', {})); setCode(''); });
  const confirm = () => run(async () => {
    const d = await api('/enable', { code });
    setCodes(d.backupCodes); setSetup(null); setCode('');
    const agent = useStore.getState().agent;
    if (agent) useStore.getState().setAuth({ ...agent, twoFactorEnabled: true }, useStore.getState().token);
    await load();
  });
  const disable = () => run(async () => { await api('/disable', { code }); setMode('idle'); setCode(''); setCodes(null); await load(); });
  const newCodes = () => run(async () => { const d = await api('/backup-codes', { code }); setCodes(d.backupCodes); setMode('idle'); setCode(''); await load(); });

  const codesText = codes ? `Backup codes for two-factor authentication. Each works once.\n\n${codes.join('\n')}\n` : '';
  const copyCodes = async () => { try { await navigator.clipboard.writeText(codesText); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* blocked */ } };
  const downloadCodes = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([codesText], { type: 'text/plain' }));
    a.download = 'backup-codes.txt'; a.click(); URL.revokeObjectURL(a.href);
  };

  const codeInput = (onEnter: () => void, placeholder = '123 456') => (
    <input autoFocus inputMode="numeric" autoComplete="one-time-code" className="ic-input w-40 font-mono tracking-widest text-center" placeholder={placeholder}
      value={code} maxLength={11} onChange={e => setCode(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') onEnter(); }} />
  );

  if (!status) return <p className="text-[14px] text-muted">{error || 'Loading…'}</p>;

  return (
    <div className="flex flex-col gap-4">
      {error && <p className="text-[13.5px] text-red-600 dark:text-red-400">{error}</p>}

      {codes && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 dark:border-amber-500/30 dark:bg-amber-500/10 p-4 flex flex-col gap-3">
          <p className="text-[14px] font-semibold text-ink">Save your backup codes</p>
          <p className="text-[13.5px] text-muted">If you lose your phone, sign in with one of these. Each works once, and they won’t be shown again.</p>
          <div className="grid grid-cols-2 gap-x-6 gap-y-1 font-mono text-[14px] text-ink w-fit">{codes.map(c => <span key={c}>{c}</span>)}</div>
          <div className="flex gap-2 flex-wrap">
            <button type="button" className="ic-btn-outline ic-btn-sm" onClick={copyCodes}>{copied ? <><Check className="w-3.5 h-3.5" /> Copied</> : <><Copy className="w-3.5 h-3.5" /> Copy</>}</button>
            <button type="button" className="ic-btn-outline ic-btn-sm" onClick={downloadCodes}><Download className="w-3.5 h-3.5" /> Download</button>
            <button type="button" className="ic-btn-primary ic-btn-sm" onClick={() => { setCodes(null); onEnabled?.(); }}>I’ve saved them</button>
          </div>
        </div>
      )}

      {status.enabled && !codes && (
        <>
          <div className="flex items-center gap-2 text-[14px]">
            <ShieldCheck className="w-5 h-5 text-emerald-600" />
            <span className="font-medium text-ink">Two-factor authentication is on</span>
            <span className="text-muted">· {status.backupCodesLeft} backup code{status.backupCodesLeft === 1 ? '' : 's'} left</span>
          </div>
          {mode === 'idle' ? (
            <div className="flex gap-2 flex-wrap">
              <button type="button" className="ic-btn-outline" onClick={() => { setMode('newCodes'); setCode(''); setError(null); }}><KeyRound className="w-4 h-4" /> New backup codes</button>
              <button type="button" className="ic-btn-outline text-red-600 dark:text-red-400" onClick={() => { setMode('disable'); setCode(''); setError(null); }}>Turn off</button>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <p className="text-[13.5px] text-muted">
                {mode === 'disable'
                  ? `Enter a code from your authenticator app (or a backup code) to turn off two-factor authentication.${status.required ? ' Your workspace requires it, so you’ll be asked to set it up again.' : ''}`
                  : 'Enter a code from your authenticator app to replace your backup codes. The old ones stop working.'}
              </p>
              <div className="flex items-center gap-2 flex-wrap">
                {codeInput(mode === 'disable' ? disable : newCodes, 'Code')}
                <button type="button" className={mode === 'disable' ? 'ic-btn-danger' : 'ic-btn-primary'} disabled={busy || !code.trim()} onClick={mode === 'disable' ? disable : newCodes}>
                  {busy ? 'Checking…' : mode === 'disable' ? 'Turn off 2FA' : 'Create new codes'}
                </button>
                <button type="button" className="ic-btn-secondary" onClick={() => { setMode('idle'); setCode(''); }}>Cancel</button>
              </div>
            </div>
          )}
        </>
      )}

      {!status.enabled && !setup && !codes && (
        <div className="flex flex-col gap-3">
          {!compact && <p className="text-[14px] text-muted">Sign in with your password and a 6-digit code from an authenticator app on your phone (Google Authenticator, Microsoft Authenticator, Authy, 1Password…).</p>}
          <button type="button" className="ic-btn-primary self-start" disabled={busy} onClick={start}><ShieldCheck className="w-4 h-4" /> {busy ? 'Starting…' : 'Set up two-factor authentication'}</button>
        </div>
      )}

      {setup && (
        <div className="flex flex-col sm:flex-row gap-5">
          <img src={setup.qr} alt="QR code for your authenticator app" className="w-[180px] h-[180px] rounded-lg border border-line bg-white p-1.5 shrink-0" />
          <div className="flex flex-col gap-3 min-w-0">
            <ol className="list-decimal pl-5 text-[14px] text-ink flex flex-col gap-1.5">
              <li>Open your authenticator app and scan this QR code.</li>
              <li>Can’t scan? Enter this key instead: <code className="font-mono text-[13px] break-all select-all">{setup.secret}</code></li>
              <li>Enter the 6-digit code the app shows:</li>
            </ol>
            <div className="flex items-center gap-2 flex-wrap">
              {codeInput(confirm)}
              <button type="button" className="ic-btn-primary" disabled={busy || code.replace(/\s/g, '').length !== 6} onClick={confirm}>{busy ? 'Checking…' : 'Turn on'}</button>
              <button type="button" className="ic-btn-secondary" onClick={() => setSetup(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
