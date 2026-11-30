import { useEffect, useRef } from 'react';
import { useStore } from '../store/useStore';
import { API_URL } from './config';
import { useAssignmentSettings } from './assignmentSettings';

/**
 * Settings › Inbox › Assignments › Automatic away: after the set minutes without activity in the
 * dashboard (another tab in front, screen off, computer asleep), you're set away; the first activity
 * afterwards brings you back. Away you chose yourself is never changed. (A dashboard that's closed is
 * handled by the server.)
 */
export function useAutoAway() {
  const settings = useAssignmentSettings();
  const lastActive = useRef(Date.now());
  const busy = useRef(false);

  useEffect(() => {
    const auto = settings?.autoAway;
    if (!auto?.enabled) return;

    const setAway = async (away: boolean) => {
      const { token, agent, setAuth } = useStore.getState();
      if (!token || !agent || busy.current) return;
      busy.current = true;
      try {
        const r = await fetch(`${API_URL}/api/auth/profile/status`, {
          method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify(away ? { away: true, auto: true } : { away: false }),
        });
        if (r.ok) {
          const d = await r.json();
          setAuth({ ...agent, away: !!d.away, awayReason: d.awayReason || undefined, awayReassign: !!d.awayReassign, autoAway: !!d.autoAway }, token);
        }
      } catch { /* try again on the next check */ }
      busy.current = false;
    };

    const active = () => {
      lastActive.current = Date.now();
      const me = useStore.getState().agent;
      if (me?.away && me.autoAway) setAway(false); // back from automatic away
    };
    let lastMove = 0;
    const onMove = () => { const now = Date.now(); if (now - lastMove > 5000) { lastMove = now; active(); } };
    const onVisible = () => { if (!document.hidden) active(); };
    window.addEventListener('mousemove', onMove, { passive: true });
    window.addEventListener('keydown', active);
    window.addEventListener('mousedown', active);
    window.addEventListener('touchstart', active, { passive: true });
    document.addEventListener('visibilitychange', onVisible);

    const timer = setInterval(() => {
      const me = useStore.getState().agent;
      if (!me || me.away) return;
      // A hidden tab or a sleeping computer doesn't move lastActive, so this also covers those
      if (Date.now() - lastActive.current >= auto.minutes * 60_000) setAway(true);
    }, 30_000);
    // Just opened the dashboard after being set away automatically: you're back
    active();

    return () => {
      clearInterval(timer);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('keydown', active);
      window.removeEventListener('mousedown', active);
      window.removeEventListener('touchstart', active);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [settings?.autoAway?.enabled, settings?.autoAway?.minutes]); // eslint-disable-line react-hooks/exhaustive-deps
}
