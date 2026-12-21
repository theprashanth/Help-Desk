import { useEffect, useState } from 'react';
import { LogOut, ShieldCheck } from 'lucide-react';
import { API_URL } from './config';
import { useStore } from '../store/useStore';
import TwoFactorCard from '../components/settings/TwoFactorCard';

/*
 * Settings › Security rules, as the dashboard meets them: the server answers a teammate's request with
 *   401 session_expired       (signed out by an admin, or the session is older than the workspace allows)
 *   403 ip_not_allowed        (not on the IP allowlist)
 *   403 twofa_setup_required  (the workspace requires 2FA and you haven't set it up)
 * A small watcher on fetch turns those into an "auth:blocked" event; <AuthGuard> signs out (with a note
 * for the sign-in page) or shows the 2FA setup screen.
 */

const CODES = new Set(['session_expired', 'ip_not_allowed', 'twofa_setup_required']);
export const AUTH_NOTICE_KEY = 'auth_notice';

let installed = false;
export function installAuthWatcher() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  const original = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const res = await original(input, init);
    try {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if ((res.status === 401 || res.status === 403) && url.startsWith(API_URL) && !/\/api\/auth\/(login|google)/.test(url)) {
        const body = await res.clone().json().catch(() => null);
        // A request sent just before the session was replaced (password change) says nothing about the new one
        const sent = new Headers(init?.headers).get('Authorization');
        const now = useStore.getState().token;
        if (sent && now && sent !== `Bearer ${now}`) return res;
        if (body?.code && CODES.has(body.code)) window.dispatchEvent(new CustomEvent('auth:blocked', { detail: body }));
      }
    } catch { /* never break the request */ }
    return res;
  };
}

/** The note the sign-in page shows after a forced sign-out (kept until the next successful sign-in). */
export function takeAuthNotice(): string {
  try { return sessionStorage.getItem(AUTH_NOTICE_KEY) || ''; } catch { return ''; }
}
export function clearAuthNotice() {
  try { sessionStorage.removeItem(AUTH_NOTICE_KEY); } catch { /* storage blocked */ }
}

export function AuthGuard() {
  const token = useStore(s => s.token);
  const logout = useStore(s => s.logout);
  const [needs2fa, setNeeds2fa] = useState(false);

  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ code: string; error?: string }>).detail;
      if (!useStore.getState().token) return;
      if (d.code === 'twofa_setup_required') { setNeeds2fa(true); return; }
      try { sessionStorage.setItem(AUTH_NOTICE_KEY, d.error || 'Please sign in again.'); } catch { /* storage blocked */ }
      setNeeds2fa(false);
      logout();
      if (!window.location.pathname.startsWith('/agent/login')) window.location.assign('/agent/login');
    };
    window.addEventListener('auth:blocked', on);
    return () => window.removeEventListener('auth:blocked', on);
  }, [logout]);
  useEffect(() => { if (!token) setNeeds2fa(false); }, [token]);

  if (!needs2fa || !token) return null;
  return (
    <div className="fixed inset-0 z-[100] bg-canvas/95 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-[640px] bg-surface rounded-panel border border-line shadow-pop p-8 flex flex-col gap-5">
        <div className="flex items-start gap-3">
          <ShieldCheck className="w-7 h-7 text-accent shrink-0" />
          <div>
            <h2 className="text-[20px] font-semibold text-ink">Set up two-factor authentication</h2>
            <p className="text-[14px] text-muted mt-1">Your workspace requires it. You’ll sign in with your password and a 6-digit code from an authenticator app on your phone.</p>
          </div>
        </div>
        <TwoFactorCard compact onEnabled={() => { setNeeds2fa(false); window.location.reload(); }} />
        <button type="button" className="ic-btn-ghost self-start" onClick={() => { setNeeds2fa(false); logout(); window.location.assign('/agent/login'); }}>
          <LogOut className="w-4 h-4" /> Sign out
        </button>
      </div>
    </div>
  );
}
