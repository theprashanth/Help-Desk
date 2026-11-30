import React, { useEffect, useRef, useState } from 'react';
import { useStore } from '../../store/useStore';
import { Link, useNavigate } from 'react-router-dom';
import Input from '../../components/ui/Input';
import Button from '../../components/ui/Button';
import { Globe, KeyRound, Lock, Mail, ShieldCheck } from 'lucide-react';
import { API_URL } from '../../lib/config';
import { takeAuthNotice, clearAuthNotice } from '../../lib/authGuard';

const BACKEND_URL = API_URL;

export const Login: React.FC = () => {
  // The local test account is filled in only while developing, never on a deployed site
  const isDev = !!(import.meta as any).env?.DEV;
  const [email, setEmail] = useState(isDev ? 'admin@localhost' : '');
  const [password, setPassword] = useState(isDev ? 'admin123' : '');
  const [error, setError] = useState('');
  const [notice] = useState(takeAuthNotice); // e.g. "Your session has ended" after a forced sign-out
  const [loading, setLoading] = useState(false);
  // Settings › Security: the second step (authenticator code) and Google sign-in
  const [ticket, setTicket] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [useBackup, setUseBackup] = useState(false);
  const [google, setGoogle] = useState<{ clientId: string } | null>(null);
  const googleBtn = useRef<HTMLDivElement>(null);

  const setAuth = useStore((state) => state.setAuth);
  const navigate = useNavigate();

  /** A sign-in answer: a session, or the 2FA step. */
  const handleAnswer = async (res: Response) => {
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setError(data.error || 'Sign-in failed. Check your details.'); return; }
    if (data.twoFactorRequired) { setTicket(data.ticket); setCode(''); setError(''); return; }
    clearAuthNotice();
    setAuth(data.agent, data.token);
    if (data.twoFactorSetupRequired) window.dispatchEvent(new CustomEvent('auth:blocked', { detail: { code: 'twofa_setup_required' } }));
    navigate('/agent/inbox');
  };

  const submitCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setLoading(true);
    try {
      const res = await fetch(`${BACKEND_URL}/api/auth/login/2fa`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ticket, code }) });
      const data = await res.clone().json().catch(() => ({}));
      if (data.code === 'ticket_expired') { setTicket(null); setError(data.error); return; }
      await handleAnswer(res);
    } catch { setError('Connection refused. Is the server running?'); }
    finally { setLoading(false); }
  };

  // "Sign in with Google" (shown when the server has GOOGLE_CLIENT_ID)
  useEffect(() => {
    fetch(`${BACKEND_URL}/api/auth/methods`).then(r => (r.ok ? r.json() : null)).then(m => setGoogle(m?.google || null)).catch(() => {});
  }, []);
  useEffect(() => {
    if (!google || ticket) return;
    const render = () => {
      const g = (window as any).google?.accounts?.id;
      if (!g || !googleBtn.current) return;
      g.initialize({
        client_id: google.clientId,
        callback: async (resp: { credential: string }) => {
          setError(''); setLoading(true);
          try { await handleAnswer(await fetch(`${BACKEND_URL}/api/auth/google`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ credential: resp.credential }) })); }
          catch { setError('Connection refused. Is the server running?'); }
          finally { setLoading(false); }
        },
      });
      g.renderButton(googleBtn.current, { theme: 'outline', size: 'large', width: 336, text: 'signin_with' });
    };
    if ((window as any).google?.accounts?.id) { render(); return; }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.onload = render;
    document.head.appendChild(script);
  }, [google, ticket]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const res = await fetch(`${BACKEND_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password })
      });

      await handleAnswer(res);
    } catch (err: any) {
      setError('Connection refused. Is the server running?');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-canvas flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-[400px] bg-surface rounded-panel border border-line p-8">
        <div className="flex flex-col items-start">
          <div className="w-10 h-10 bg-ink text-on-ink rounded-xl flex items-center justify-center mb-6">
            <Globe className="w-5 h-5" />
          </div>
          <h2 className="text-[24px] leading-8 font-semibold tracking-tight text-ink">
            Agent Dashboard
          </h2>
          <p className="mt-1 text-[14px] text-muted">
            Help Desk customer support platform
          </p>
        </div>

        {notice && !error && !ticket && (
          <div className="mt-6 px-3 py-2.5 bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/20 text-[13px] font-medium text-amber-800 dark:text-amber-200 rounded-lg">
            {notice}
          </div>
        )}

        {ticket ? (
          <form className="mt-8 space-y-5" onSubmit={submitCode}>
            {error && <div className="px-3 py-2.5 bg-red-50 dark:bg-red-500/15 border border-red-200 dark:border-red-500/20 text-[13px] font-medium text-red-700 dark:text-red-300 rounded-lg">{error}</div>}
            <div className="flex items-start gap-3">
              <ShieldCheck className="w-5 h-5 text-accent shrink-0 mt-0.5" />
              <p className="text-[14px] text-ink">{useBackup ? 'Enter one of your backup codes.' : 'Enter the 6-digit code from your authenticator app.'}</p>
            </div>
            <Input
              label={useBackup ? 'Backup code' : 'Authentication code'}
              type="text"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              required
              autoFocus
              autoComplete="one-time-code"
              inputMode={useBackup ? 'text' : 'numeric'}
              placeholder={useBackup ? 'xxxxx-xxxxx' : '123 456'}
              icon={<KeyRound className="w-4 h-4" />}
            />
            <Button type="submit" size="lg" loading={loading} className="w-full">Verify</Button>
            <div className="flex justify-between text-[13px]">
              <button type="button" className="text-muted hover:text-ink" onClick={() => { setUseBackup(b => !b); setCode(''); }}>
                {useBackup ? 'Use your authenticator app' : 'Use a backup code'}
              </button>
              <button type="button" className="text-muted hover:text-ink" onClick={() => { setTicket(null); setCode(''); setError(''); }}>Back</button>
            </div>
          </form>
        ) : (
        <form className="mt-8 space-y-5" onSubmit={handleLogin}>
          {error && (
            <div className="px-3 py-2.5 bg-red-50 dark:bg-red-500/15 border border-red-200 dark:border-red-500/20 text-[13px] font-medium text-red-700 dark:text-red-300 rounded-lg">
              {error}
            </div>
          )}

          <Input
            label="Email address"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            icon={<Mail className="w-4 h-4" />}
          />

          <Input
            label="Password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            icon={<Lock className="w-4 h-4" />}
          />

          <div className="pt-1">
            <Button
              type="submit"
              size="lg"
              loading={loading}
              className="w-full"
            >
              Sign in to dashboard
            </Button>
          </div>
          {google && (
            <>
              <div className="flex items-center gap-3 text-[12px] text-faint"><span className="flex-1 h-px bg-line" />or<span className="flex-1 h-px bg-line" /></div>
              <div ref={googleBtn} className="flex justify-center min-h-[44px]" />
            </>
          )}
        </form>
        )}

        <div className="mt-6 border-t border-line pt-5 text-center text-[13px] text-muted flex flex-col gap-2">
          <span>New here? <Link to="/agent/signup" className="font-medium text-ink hover:underline">Create a workspace</Link></span>
          {isDev && <span><span className="font-medium text-ink">Testing preset:</span> admin@localhost / admin123</span>}
        </div>
      </div>
    </div>
  );
};

export default Login;
