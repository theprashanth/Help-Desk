import { FormEvent, useState } from 'react';
import { Check, KeyRound } from 'lucide-react';
import { useStore } from '../../store/useStore';
import { BACKEND_URL } from './shared';

/** Change your own password (Profile). Your other devices are signed out; this one gets a new session. */
export default function PasswordCard() {
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => { setCurrent(''); setNext(''); setAgain(''); setError(null); };
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (next.length < 8) return setError('Your new password must be at least 8 characters');
    if (next !== again) return setError('The new passwords don’t match');
    setBusy(true); setError(null);
    try {
      const { token, agent, setAuth } = useStore.getState();
      const r = await fetch(`${BACKEND_URL}/api/auth/password`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ currentPassword: current, newPassword: next }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Something went wrong');
      setAuth(agent, d.token);
      reset(); setOpen(false); setDone(true);
    } catch (err: any) { setError(err.message); }
    setBusy(false);
  };

  const field = (id: string, label: string, value: string, set: (v: string) => void, autoComplete: string, focus = false) => (
    <div>
      <label className="ic-label" htmlFor={id}>{label}</label>
      <input id={id} type="password" className="ic-input" autoComplete={autoComplete} maxLength={128} required autoFocus={focus} value={value} onChange={e => set(e.target.value)} />
    </div>
  );

  if (!open) {
    return (
      <div className="flex flex-col gap-3">
        {done
          ? <p className="flex items-center gap-2 text-[14px] text-ink" role="status"><Check className="w-4 h-4 text-emerald-600" /> Password changed. Your other devices were signed out.</p>
          : <p className="text-[14px] text-muted">Got a temporary password from an admin? Change it to one only you know.</p>}
        <button type="button" className="ic-btn-outline self-start" onClick={() => { reset(); setDone(false); setOpen(true); }}><KeyRound className="w-4 h-4" /> Change password</button>
      </div>
    );
  }
  return (
    <form className="flex flex-col gap-3 max-w-sm" onSubmit={save}>
      {/* Lets password managers save the new password for the right account */}
      <input type="email" className="hidden" autoComplete="username" readOnly value={useStore.getState().agent?.email || ''} />
      {field('pw-current', 'Current password', current, setCurrent, 'current-password', true)}
      {field('pw-new', 'New password (8+ characters)', next, setNext, 'new-password')}
      {field('pw-again', 'New password again', again, setAgain, 'new-password')}
      {error && <p className="text-[13.5px] text-red-600 dark:text-red-400" role="alert">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" className="ic-btn-primary" disabled={busy || !current || !next || !again}>{busy ? 'Saving…' : 'Change password'}</button>
        <button type="button" className="ic-btn-secondary" onClick={() => { reset(); setOpen(false); }}>Cancel</button>
      </div>
    </form>
  );
}
