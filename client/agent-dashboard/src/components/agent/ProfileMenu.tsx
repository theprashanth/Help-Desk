import React, { useEffect, useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Building2, Check, ChevronLeft, ChevronRight, HelpCircle, Contrast, ExternalLink, Languages, LogOut, Monitor, Moon, Sun } from 'lucide-react';
import { useStore } from '../../store/useStore';
import { Agent } from '../../../../../shared/src/types';
import { API_URL } from '../../lib/config';
import { useAssignmentSettings } from '../../lib/assignmentSettings';

const BACKEND_URL = API_URL;
export type ThemePref = 'system' | 'light' | 'dark';

const THEMES: { id: ThemePref; label: string; icon: React.ElementType }[] = [
  { id: 'system', label: 'System', icon: Monitor },
  { id: 'light', label: 'Light', icon: Sun },
  { id: 'dark', label: 'Dark', icon: Moon },
];
const HELP_LINKS = [
  { label: 'Documentation', href: 'https://github.com/theprashanth/Help-Desk#readme' },
  { label: 'Report a problem', href: 'https://github.com/theprashanth/Help-Desk/issues/new' },
];

type Sub = null | 'theme' | 'language' | 'help' | 'away';

/** Menu under your avatar (bottom of the far-left rail): status, workspace, preferences, help, log out. */
export const ProfileMenu: React.FC<{
  agent: Agent;
  avatar: React.ReactNode;
  anchor: HTMLElement | null;   // the avatar button; the menu opens beside it
  themePref: ThemePref;
  onThemeChange: (t: ThemePref) => void;
  onOpenSettings: (section: string) => void;
  onLogout: () => void;
  onClose: () => void;
  /** Hover: the menu stays open while the pointer is on it (Inbox closes it shortly after it leaves) */
  onPointerEnter?: () => void;
  onPointerLeave?: () => void;
}> = ({ agent, avatar, anchor, themePref, onThemeChange, onOpenSettings, onLogout, onClose, onPointerEnter, onPointerLeave }) => {
  const token = useStore(s => s.token);
  const setAuth = useStore(s => s.setAuth);
  const [sub, setSub] = useState<Sub>(null);
  const [workspaceName, setWorkspaceName] = useState('');
  const [savingAway, setSavingAway] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const away = !!agent.away;
  // Rendered on <body> (the rail clips its children), next to the avatar, bottom-aligned
  const [pos, setPos] = useState<{ left: number; bottom: number } | null>(null);
  useLayoutEffect(() => {
    const place = () => {
      const r = anchor?.getBoundingClientRect();
      if (r) setPos({ left: r.right + 12, bottom: Math.max(8, window.innerHeight - r.bottom) });
    };
    place();
    // The rail may still be widening when the menu opens on hover: follow the avatar button as it resizes
    const ro = typeof ResizeObserver !== 'undefined' && anchor ? new ResizeObserver(place) : null;
    if (ro && anchor) ro.observe(anchor);
    window.addEventListener('resize', place);
    return () => { ro?.disconnect(); window.removeEventListener('resize', place); };
  }, [anchor]);

  // A click anywhere else closes it (no full-screen overlay, so moving the pointer away can close it too)
  const menuRef = React.useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!menuRef.current?.contains(t) && !anchor?.contains(t)) onClose();
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [anchor, onClose]);

  useEffect(() => {
    if (!token) return;
    fetch(`${BACKEND_URL}/api/workspace`, { headers: { Authorization: `Bearer ${token}` } })
      .then(r => (r.ok ? r.json() : null))
      .then(ws => setWorkspaceName(ws?.name || ''))
      .catch(() => {});
  }, [token]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') (sub ? setSub(null) : onClose()); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sub, onClose]);

  // Settings › Inbox › Assignments: away reasons and "Reassign replies"
  const assignment = useAssignmentSettings();
  const [reason, setReason] = useState('');
  const [reassign, setReassign] = useState(false);
  const setStatus = async (body: { away: boolean; reason?: string; reassign?: boolean }) => {
    if (!token || savingAway) return;
    setSavingAway(true); setError(null);
    try {
      const res = await fetch(`${BACKEND_URL}/api/auth/profile/status`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Couldn’t change your status');
      setAuth({ ...agent, away: !!data.away, awayReason: data.awayReason || undefined, awayReassign: !!data.awayReassign, autoAway: !!data.autoAway }, token);
      setSub(null);
    } catch (e: any) {
      setError(e.message);
    } finally { setSavingAway(false); }
  };
  // Going away opens the reasons; coming back is one click
  const toggleAway = () => {
    if (away) { setStatus({ away: false }); return; }
    setReason(''); setReassign(false); setError(null); setSub('away');
  };

  const themeLabel = THEMES.find(t => t.id === themePref)?.label || 'System';
  const row = 'w-full flex items-center gap-3 px-3.5 h-10 rounded-lg text-[14px] text-ink hover:bg-subtle text-left';
  const sectionLabel = 'px-3.5 pt-2 pb-1 text-[12.5px] font-medium text-muted';

  const back = (title: string) => (
    <button onClick={() => setSub(null)} className="w-full flex items-center gap-2 px-2.5 h-10 text-[14px] font-semibold text-ink hover:bg-subtle rounded-lg">
      <ChevronLeft className="w-4 h-4 text-muted" /> {title}
    </button>
  );

  if (!pos) return null;
  return createPortal(
    <>
      <div
        ref={menuRef}
        onMouseEnter={onPointerEnter}
        // In a sub-panel (Set as away, Theme…) you've clicked in: it may be shorter than the main menu, so the
        // pointer can end up outside. Stay open then; a click elsewhere or Escape closes it.
        onMouseLeave={() => { if (!sub) onPointerLeave?.(); }}
        className="ic-menu fixed w-[300px] p-1.5 animate-fade-in z-[61]"
        style={{ left: pos.left, bottom: pos.bottom }}
        role="menu"
      >
        {/* Invisible bridge over the gap to the avatar, so moving the pointer across doesn't close it */}
        <span aria-hidden className="absolute -left-4 bottom-0 w-4 h-16" />
        {sub === 'theme' ? (
          <>
            {back('Theme')}
            {THEMES.map(t => (
              <button key={t.id} className={row} onClick={() => { onThemeChange(t.id); setSub(null); }}>
                <t.icon className="w-4 h-4" /> <span className="flex-1">{t.label}</span>
                {themePref === t.id && <Check className="w-4 h-4 text-accent" />}
              </button>
            ))}
            <p className="px-3.5 py-2 text-[12.5px] text-muted">System follows your computer’s light or dark setting.</p>
          </>
        ) : sub === 'language' ? (
          <>
            {back('Language')}
            <button className={row} onClick={() => setSub(null)}>
              <span className="flex-1">English (US)</span> <Check className="w-4 h-4 text-accent" />
            </button>
            <p className="px-3.5 py-2 text-[12.5px] text-muted">More languages are coming soon.</p>
          </>
        ) : sub === 'away' ? (
          <>
            {back('Set as away')}
            <p className={sectionLabel}>Reason{assignment?.awayReasonRequired ? '' : ' (optional)'}</p>
            <div className="max-h-[220px] overflow-y-auto">
              {(assignment?.awayReasons || []).map(r => (
                <button key={r} className={row} onClick={() => setReason(reason === r ? '' : r)} role="menuitemradio" aria-checked={reason === r}>
                  <span className="flex-1 truncate">{r}</span>
                  {reason === r && <Check className="w-4 h-4 text-accent" />}
                </button>
              ))}
            </div>
            <div className="my-1.5 border-t border-line" />
            <button className={row} onClick={() => setReassign(v => !v)} role="menuitemcheckbox" aria-checked={reassign}>
              <span className="flex-1">Reassign replies</span>
              <span className={`relative w-9 h-5 rounded-full transition-colors ${reassign ? 'bg-ink' : 'bg-ink/15'}`}>
                <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-surface shadow transition-all ${reassign ? 'left-[18px]' : 'left-0.5'}`} />
              </span>
            </button>
            <p className="px-3.5 pb-1 text-[12px] text-faint leading-snug">
              {reassign ? 'When a customer replies to one of your conversations, it goes to a teammate who’s available.' : 'Your conversations stay with you while you’re away.'}
            </p>
            {error && <p className="px-3.5 pb-1 text-[12.5px] text-red-600">{error}</p>}
            <div className="px-2 pt-1 pb-1">
              <button className="ic-btn-primary w-full justify-center disabled:opacity-40"
                disabled={savingAway || (!!assignment?.awayReasonRequired && !reason)}
                onClick={() => setStatus({ away: true, reason: reason || undefined, reassign })}>
                {savingAway ? 'Saving…' : 'Set as away'}
              </button>
            </div>
          </>
        ) : sub === 'help' ? (
          <>
            {back('Help & support')}
            {HELP_LINKS.map(l => (
              <a key={l.label} href={l.href} target="_blank" rel="noreferrer" className={row} onClick={onClose}>
                <span className="flex-1">{l.label}</span> <ExternalLink className="w-4 h-4 text-muted" />
              </a>
            ))}
          </>
        ) : (
          <>
            <div className="flex items-center gap-3 px-3.5 py-3">
              <span className="relative shrink-0">
                {avatar}
                <span className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full ring-2 ring-surface ${away ? 'bg-amber-400' : 'bg-emerald-500'}`} />
              </span>
              <div className="min-w-0">
                <p className="text-[15px] font-semibold text-ink truncate">{agent.name}</p>
                <p className="text-[12.5px] text-muted truncate">{agent.email}</p>
              </div>
            </div>

            <p className={sectionLabel}>My status</p>
            <button className={row} onClick={toggleAway} disabled={savingAway} role="menuitemcheckbox" aria-checked={away}>
              <span className={`w-2.5 h-2.5 rounded-full ${away ? 'bg-amber-400' : 'bg-emerald-500'}`} />
              <span className="flex-1">Away mode</span>
              <span className={`relative w-9 h-5 rounded-full transition-colors ${away ? 'bg-ink' : 'bg-ink/15'}`}>
                <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-surface shadow transition-all ${away ? 'left-[18px]' : 'left-0.5'}`} />
              </span>
            </button>
            <p className="px-3.5 pb-1 text-[12px] text-faint leading-snug">
              {away
                ? `${agent.awayReason ? `${agent.awayReason}${agent.autoAway ? ' (set automatically)' : ''}. ` : ''}${agent.awayReassign ? 'Customer replies go to available teammates.' : 'Customers don’t see you as online, and new chats aren’t auto-assigned to you.'}`
                : 'You’re shown as online and can be auto-assigned new chats.'}
            </p>
            {error && <p className="px-3.5 pb-1 text-[12.5px] text-red-600">{error}</p>}

            <div className="my-1.5 border-t border-line" />
            <button className={row} onClick={() => { onOpenSettings('general'); onClose(); }}>
              <Building2 className="w-4 h-4" /> <span className="flex-1">Workspace</span>
              <span className="text-[13px] text-muted truncate max-w-[110px]">{workspaceName}</span>
              <ChevronRight className="w-4 h-4 text-muted" />
            </button>

            <div className="my-1.5 border-t border-line" />
            <p className={sectionLabel}>Preferences</p>
            <button className={row} onClick={() => setSub('theme')}>
              <Contrast className="w-4 h-4" /> <span className="flex-1">Theme</span>
              <span className="text-[13px] text-muted">{themeLabel}</span>
              <ChevronRight className="w-4 h-4 text-muted" />
            </button>
            <button className={row} onClick={() => setSub('language')}>
              <Languages className="w-4 h-4" /> <span className="flex-1">Language</span>
              <span className="text-[13px] text-muted">English (US)</span>
              <ChevronRight className="w-4 h-4 text-muted" />
            </button>

            <div className="my-1.5 border-t border-line" />
            <button className={row} onClick={() => setSub('help')}>
              <HelpCircle className="w-4 h-4" /> <span className="flex-1">Help & support</span>
              <ChevronRight className="w-4 h-4 text-muted" />
            </button>

            <div className="my-1.5 border-t border-line" />
            <button className={row} onClick={onLogout}>
              <LogOut className="w-4 h-4" /> <span className="flex-1">Log out</span>
            </button>
          </>
        )}
      </div>
    </>,
    document.body,
  );
};

export default ProfileMenu;
