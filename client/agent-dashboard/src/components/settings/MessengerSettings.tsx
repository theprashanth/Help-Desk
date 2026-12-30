import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import MobilePushCard, { AndroidPushCard } from './MobilePushCard';
import {
  AlertCircle, Check, Copy, Globe, Inbox, MoreHorizontal, Palette,
  ShieldCheck, Smartphone, Trash2, X, Plus, MessageSquare as MessageSquareIcon, Moon, Sun, Upload, Wand2, ChevronDown, ArrowLeft, ArrowUp, Loader2, ChevronUp,
  ChevronLeft,
} from 'lucide-react';
import { CORNER_RADIUS, DEFAULT_HOME_CARDS, LAUNCHER_ICONS, MESSENGER_FONTS, fontFamily, headerBackground, launcherIcon, loadFont } from '../../lib/messengerLook';
import { useStore } from '../../store/useStore';
import { MessengerAppearance, MessengerInstallation, MessengerHomeCard } from '../../../../../shared/src/types';
import Modal from '../ui/Modal';
import { BACKEND_URL, SettingsPageHeader, SettingsFormSection, relativeTime } from './shared';
import IdentityKeys, { PlatformCards } from './IdentityKeys';

export type MessengerTab = 'overview' | 'widget' | 'install' | 'mobile' | 'security';

const TABS: { id: MessengerTab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'widget', label: 'Widget' },
  { id: 'install', label: 'Install' },
  { id: 'mobile', label: 'Mobile SDKs' },
];
// 'security' lives in Settings › Security › Messenger (this page renders it there with `embedded`)

type MessengerSettingsData = {
  appId: string;
  appearance: MessengerAppearance;
  identityVerification: { enforced: boolean; secretConfigured: boolean; keys?: number };
  userDirectory?: { enabled: boolean; collection?: string; idField?: string; phoneField?: string; nameField?: string; emailField?: string };
  allowedDomains: string[];
  installations: MessengerInstallation[];
};

/** Mirrors the server's DEFAULT_APPEARANCE (server/src/services/messenger.ts). */
const DEFAULT_APPEARANCE: MessengerAppearance = {
  brandName: '',
  themeColor: '#8B5CF6',
  greeting: 'We reply in a few minutes',
  welcome: 'Ask us anything, or share your feedback.',
  launcherPosition: 'right',
  showLauncher: true,
};
/** The old browser-only defaults (store/useStore.ts widgetSettings). */
const OLD_LOCAL_DEFAULTS = { themeColor: '#8B5CF6', brandName: 'Chai Shots', greeting: 'We reply in a few minutes', welcome: 'Ask us anything, or share your feedback.' };

const PRESET_COLORS = [
  '#8B5CF6', '#6366F1', '#3B82F6', '#0EA5E9', '#10B981',
  '#F59E0B', '#EF4444', '#EC4899', '#1D4ED8', '#111827',
];

const LIVE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const isLive = (i: MessengerInstallation) => Date.now() - new Date(i.lastSeenAt).getTime() < LIVE_WINDOW_MS;

/** Appearance options (Widget › Appearance); unset = today's look, so '' / undefined / the default compare equal. */
const LOOK_DEFAULTS: Partial<MessengerAppearance> = {
  colorScheme: 'light', themeColorDark: '', homeColor: '', bubbleStyle: 'brand', logoUrl: '', launcherLogoUrl: '', launcherIcon: 'chat', launcherLabel: '',
  launcherSize: 'standard', launcherSide: 12, launcherBottom: 12, unreadBadge: false, font: 'system',
  headerStyle: 'gradient', headerGradient: {}, corners: 'rounded', avatars: { mode: 'online' },
  home: {}, conversation: {}, visibility: {}, chatHeader: {},
};
const LOOK_KEYS = Object.keys(LOOK_DEFAULTS) as (keyof MessengerAppearance)[];
const lookValue = (a: MessengerAppearance, k: keyof MessengerAppearance) => {
  const v = a[k] ?? LOOK_DEFAULTS[k];
  if (k === 'home' || k === 'conversation' || k === 'visibility' || k === 'headerGradient' || k === 'chatHeader') return JSON.stringify(v || {});
  if (k === 'avatars') { const av = v as MessengerAppearance['avatars']; return JSON.stringify(av?.mode === 'chosen' ? av : { mode: av?.mode || 'online' }); }
  return typeof v === 'string' ? v.toLowerCase() : v;
};

const sameAppearance = (a: MessengerAppearance, b: MessengerAppearance) =>
  a.brandName === b.brandName && a.themeColor.toLowerCase() === b.themeColor.toLowerCase() && a.greeting === b.greeting
  && a.welcome === b.welcome && a.launcherPosition === b.launcherPosition && a.showLauncher === b.showLauncher
  && LOOK_KEYS.every(k => lookValue(a, k) === lookValue(b, k));

// ─── Small building blocks (module level so they never remount while typing) ──

function ErrorBox({ children }: { children: React.ReactNode }) {
  return (
    <div className="p-3 bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300 rounded-lg text-[13px] flex items-start gap-2">
      <AlertCircle className="w-4 h-4 shrink-0 mt-[1px]" /> <span className="min-w-0 break-words">{children}</span>
    </div>
  );
}

/** The preview's chat header line: Chat header › 4 (Waiting for a teammate) */
const previewWaitingLine = (a: MessengerAppearance) => {
  const w = a.chatHeader?.waiting;
  if (w?.show === false) return '';
  return (w?.text ?? a.greeting) || 'We’ll reply as soon as we can';
};

const CHAT_HEADER_ROWS: { key: keyof NonNullable<MessengerAppearance['chatHeader']>; n: number; title: string; help: string; placeholder: string; defaultShow: boolean }[] = [
  { key: 'bot', n: 1, title: 'The bot is answering', help: 'Under the bot’s name while the chat flow runs.', placeholder: 'e.g. Here to help, anytime.', defaultShow: true },
  { key: 'active', n: 2, title: 'Teammate online', help: 'Under the teammate who replied, while they’re online (and for 5 minutes after).', placeholder: 'Active now', defaultShow: true },
  { key: 'lastSeen', n: 3, title: 'Teammate offline', help: 'Under the teammate who replied, once they’ve been offline for 5 minutes. {time} becomes 15m, 2h or 3d.', placeholder: 'Active {time} ago', defaultShow: true },
  { key: 'waiting', n: 4, title: 'Waiting for a teammate', help: 'Under your company name until a teammate replies, during office hours.', placeholder: 'We’ll reply as soon as we can', defaultShow: true },
  { key: 'away', n: 5, title: 'Outside office hours', help: 'Under your company name until a teammate replies, outside office hours.', placeholder: 'We’re away right now. We’ll reply when we’re back.', defaultShow: true },
  { key: 'closed', n: 6, title: 'Closed conversation', help: 'Once the conversation is closed or resolved.', placeholder: 'This conversation has ended', defaultShow: false },
];

function Toggle({ checked, onChange, disabled }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`ic-toggle ${checked ? 'ic-toggle-on' : ''} shrink-0 disabled:opacity-50 disabled:cursor-not-allowed`}
    >
      <span className="ic-toggle-knob" />
    </button>
  );
}

function Segmented<T extends string>({ options, value, onChange, disabled }: {
  options: { id: T; label: string }[]; value: T; onChange: (v: T) => void; disabled?: boolean;
}) {
  return (
    <div className="inline-flex self-start p-1 bg-subtle rounded-full text-[13px]">
      {options.map(o => (
        <button
          key={o.id}
          type="button"
          disabled={disabled}
          onClick={() => onChange(o.id)}
          className={`h-7 px-3.5 rounded-full font-medium transition-colors disabled:cursor-not-allowed ${value === o.id ? 'bg-surface shadow-pill text-ink' : 'text-muted hover:text-ink'}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function CopyButton({ text, label = 'Copy', className = '' }: { text: string; label?: string; className?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={() => navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1800); }).catch(() => {})}
      className={`ic-btn-outline ic-btn-sm ${className}`}
    >
      {done ? <><Check className="w-3.5 h-3.5 text-emerald-600" /> Copied</> : <><Copy className="w-3.5 h-3.5" /> {label}</>}
    </button>
  );
}

function CodeBox({ code, title }: { code: string; title?: string }) {
  return (
    <div className="rounded-lg border border-line bg-subtle overflow-hidden">
      <div className="flex items-center justify-between gap-3 h-11 px-3.5 border-b border-line">
        <span className="text-[13px] font-medium text-muted truncate">{title || ''}</span>
        <CopyButton text={code} />
      </div>
      <pre className="text-ink text-[13px] font-mono p-4 overflow-x-auto leading-relaxed whitespace-pre">{code}</pre>
    </div>
  );
}

function StatusDot({ tone, children }: { tone: 'green' | 'amber' | 'gray'; children: React.ReactNode }) {
  const dot = tone === 'green' ? 'bg-emerald-500' : tone === 'amber' ? 'bg-amber-500' : 'bg-faint';
  const text = tone === 'green' ? 'text-emerald-700 dark:text-emerald-300' : tone === 'amber' ? 'text-amber-700 dark:text-amber-300' : 'text-muted';
  return (
    <span className={`inline-flex items-center gap-1.5 text-[13px] font-medium ${text}`}>
      <span className={`w-2 h-2 rounded-full ${dot}`} /> {children}
    </span>
  );
}

function CustomerDataStatus({ inst }: { inst: MessengerInstallation }) {
  if (inst.verifiedAt) return <StatusDot tone="green">Connected</StatusDot>;
  if (inst.identifiedAt) return <StatusDot tone="amber">Connected (unverified)</StatusDot>;
  return <StatusDot tone="gray">Not connected</StatusDot>;
}

export type PreviewScreen = 'home' | 'chat';
export type PreviewAudience = 'visitors' | 'users';
export type PreviewPlatform = 'web' | 'app';

/** Dark text goes on a light background (same test as the Messenger and the SDKs). */
function isLightColor(hex: string) {
  const h = (hex || '').replace('#', '');
  if (h.length !== 6) return false;
  const [r, g, b] = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.7;
}

/** Keeps the live preview column within the visible area of the page and shrinks the preview to fit it. */
function PreviewColumn({ controls, children }: { controls: React.ReactNode; children: React.ReactNode }) {
  const col = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number>();
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const measure = () => {
      // The settings page scrolls inside its own box: the column is as tall as that box's visible inside
      let box = col.current?.parentElement || null;
      while (box && !/(auto|scroll)/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
      if (box) {
        const cs = getComputedStyle(box);
        setHeight(box.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom));
      }
      if (area.current && inner.current) {
        const natural = inner.current.offsetHeight;
        setScale(natural ? Math.min(1, area.current.clientHeight / natural) : 1);
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (area.current) ro.observe(area.current);
    if (inner.current) ro.observe(inner.current);
    window.addEventListener('resize', measure);
    return () => { ro.disconnect(); window.removeEventListener('resize', measure); };
  }, []);
  return (
    <div ref={col} className="hidden xl:flex flex-col gap-3 sticky top-0 self-start w-80 shrink-0" style={{ height }}>
      {controls}
      <div ref={area} className="flex-1 min-h-0 overflow-hidden">
        <div ref={inner} style={{ transform: `scale(${scale})`, transformOrigin: 'top center' }}>{children}</div>
      </div>
    </div>
  );
}

/** Static mock of the Messenger, driven by the (unsaved) draft. */
function WidgetPreview({ a, brandName, screen, audience, dark, faces }: {
  a: MessengerAppearance; brandName: string; screen: PreviewScreen; audience: PreviewAudience; dark: boolean;
  faces: { id: string; name: string; avatar?: string }[];
}) {
  const left = a.launcherPosition === 'left';
  const color = (dark && a.themeColorDark) || a.themeColor;
  const radius = CORNER_RADIUS[a.corners || 'rounded'];
  const Icon = launcherIcon(a.launcherIcon);
  const small = a.launcherSize === 'small';
  const label = (a.launcherLabel || '').trim();
  const shown = a.avatars?.mode === 'none' ? [] : faces.slice(0, 3);
  const c = dark
    ? { body: '#020617', card: '#0f172a', line: '#1e293b', text: '#f1f5f9', muted: '#94a3b8', bubble: '#1e293b' }
    : { body: '#f8fafc', card: '#ffffff', line: '#e2e8f0', text: '#0f172a', muted: '#64748b', bubble: '#ffffff' };
  // Settings › Header colour: the website header on home and in chats (your messages and buttons keep the primary colour)
  const headerColor = a.homeColor || color;
  const homeLight = isLightColor(headerColor);
  return (
    <div className="flex flex-col gap-3" style={{ alignItems: left ? 'flex-start' : 'flex-end', fontFamily: fontFamily(a.font) }}>
      <div className="w-72 h-[460px] overflow-hidden shadow-card border flex flex-col" style={{ borderRadius: radius, background: c.body, borderColor: c.line }}>
        <div className={`p-5 shrink-0 ${homeLight ? 'text-slate-900 [&_.text-white\/80]:!text-slate-600 [&_.text-white\/90]:!text-slate-700' : 'text-white'}`}
          style={{ background: headerBackground(headerColor, a.headerStyle, a.headerGradient) }}>
          <div className="flex items-center gap-2.5">
            {screen === 'chat' && <ArrowLeft className="w-4 h-4 text-white/90 shrink-0" />}
            {a.logoUrl
              ? <img src={a.logoUrl} alt="" className="h-7 max-w-[72px] object-contain shrink-0" />
              : null}
            <div className="min-w-0">
              <p className="font-semibold text-sm truncate">{brandName}</p>
              <p className="text-[11px] text-white/80 flex items-center gap-1 truncate">
                <span className="w-1.5 h-1.5 bg-emerald-400 rounded-full shrink-0" />{previewWaitingLine(a)}
              </p>
            </div>
          </div>
          {!!shown.length && (
            <div className="flex items-center gap-2 mt-3">
              <div className="flex -space-x-2">
                {shown.map(f => f.avatar
                  ? <img key={f.id} src={f.avatar} alt="" className="w-7 h-7 rounded-full border-2 border-white/40 object-cover" />
                  : <span key={f.id} className="w-7 h-7 rounded-full border-2 border-white/40 bg-white/25 text-[10px] font-semibold flex items-center justify-center uppercase">{f.name.split(/\s+/).map(w => w[0]).slice(0, 2).join('')}</span>)}
              </div>
              <span className="text-[11px] text-white/80 truncate">{shown[0].name.split(/\s+/)[0]}{shown.length > 1 ? ` and ${shown.length - 1} more` : ''} {a.avatars?.mode === 'chosen' ? '' : 'online'}</span>
            </div>
          )}
        </div>
        {screen === 'home' ? (
          <div className="p-4 flex flex-col gap-2.5 overflow-hidden">
            {/* Same as the real home screen: icon, heading and welcome message above the cards */}
            {(a.home?.showHeading !== false || !!a.welcome?.trim()) && (
              <div className="flex flex-col items-center text-center gap-1.5 py-2">
                {a.home?.showHeading !== false && <>
                  <span className="p-2.5 rounded-full" style={{ background: `${color}18`, color }}><MessageSquareIcon className="w-6 h-6" /></span>
                  <p className="text-sm font-bold" style={{ color: c.text }}>{audience === 'users' && a.home?.greetUser ? 'Hi Priya 👋' : (a.home?.heading?.trim() || 'Hello there!')}</p>
                  {!!a.home?.subheading?.trim() && <p className="text-sm font-bold" style={{ color: c.text }}>{a.home.subheading}</p>}
                </>}
                {!!a.welcome?.trim() && <p className="text-xs leading-relaxed" style={{ color: c.muted }}>{a.welcome}</p>}
              </div>
            )}
            <button type="button" tabIndex={-1} className="w-full py-2.5 text-xs font-semibold text-white rounded-xl" style={{ background: color }}>
              {a.home?.startLabel?.trim() || 'Start a new chat'}
            </button>
            {(a.home?.cards || DEFAULT_HOME_CARDS).includes('links') && !!a.home?.links?.filter(l => l.label.trim()).length && (
              <div className="rounded-xl border overflow-hidden" style={{ borderColor: c.line, background: c.card }}>
                {a.home.links.filter(l => l.label.trim()).map((l, i) => (
                  <div key={i} className="px-3 py-2 text-xs font-medium flex items-center justify-between border-b last:border-b-0" style={{ color: c.text, borderColor: c.line }}>
                    <span className="truncate">{l.label}</span><ArrowUp className="w-3 h-3 rotate-45 shrink-0" style={{ color }} />
                  </div>
                ))}
              </div>
            )}
            {audience === 'users' ? (
              <>
                <div className="text-[11px] font-semibold mt-1" style={{ color: c.muted }}>Recent conversations</div>
                {[
                  { t: 'Order #1042', s: 'Thanks for your help!', unread: 1 },
                  { t: 'Billing question', s: 'I need help with billing.', unread: 0 },
                ].map(x => (
                  <div key={x.t} className="flex items-center justify-between p-2.5 rounded-xl border" style={{ borderColor: c.line, background: c.card }}>
                    <div>
                      <p className="text-[11px] font-semibold" style={{ color: c.muted }}>{x.t}</p>
                      <p className="text-xs" style={{ color: c.text }}>{x.s}</p>
                    </div>
                    {x.unread > 0 && <span className="text-white text-[11px] font-semibold w-4 h-4 rounded-full flex items-center justify-center" style={{ background: color }}>{x.unread}</span>}
                  </div>
                ))}
              </>
            ) : (
              <div className="mt-1 p-3 rounded-xl border text-xs" style={{ borderColor: c.line, background: c.card, color: c.muted }}>
                Search for help
                <div className="mt-2 h-7 rounded-lg" style={{ background: c.body }} />
              </div>
            )}
          </div>
        ) : (
          <div className="flex-1 flex flex-col min-h-0">
            <div className="flex-1 p-3 flex flex-col gap-2 text-xs overflow-hidden">
              <div className="self-start max-w-[80%] px-3 py-2 rounded-2xl rounded-tl-sm border" style={{ background: c.bubble, borderColor: c.line, color: c.text }}>Hi! How can we help today?</div>
              <div className="self-end max-w-[80%] px-3 py-2 rounded-2xl rounded-tr-sm text-white" style={{ background: color }}>Where is my order #1042?</div>
              <div className="self-start max-w-[80%] px-3 py-2 rounded-2xl rounded-tl-sm border" style={{ background: c.bubble, borderColor: c.line, color: c.text }}>It ships today — you'll get a tracking link by email.</div>
            </div>
            <div className="p-2.5 border-t" style={{ borderColor: c.line, background: c.card }}>
              <div className="h-9 rounded-xl border flex items-center justify-between px-3 text-[11px]" style={{ borderColor: c.line, color: c.muted }}>
                Message… <span className="w-6 h-6 rounded-lg flex items-center justify-center text-white" style={{ background: color }}><ArrowUp className="w-3.5 h-3.5" /></span>
              </div>
            </div>
          </div>
        )}
      </div>
      {a.showLauncher ? (
        <div className={`relative rounded-full flex items-center justify-center gap-2 shadow-card text-white ${small ? 'h-10 min-w-10' : 'h-12 min-w-12'} ${label ? 'px-3.5' : ''}`} style={{ background: color }}>
          {a.launcherLogoUrl ? <img src={a.launcherLogoUrl} alt="" className={small ? 'w-5 h-5 object-contain' : 'w-6 h-6 object-contain'} /> : <Icon className={small ? 'w-4 h-4' : 'w-5 h-5'} />}
          {label && <span className="text-[13px] font-semibold whitespace-nowrap">{label}</span>}
          {a.unreadBadge && <span className="absolute -top-1 -right-1 min-w-4 h-4 px-1 rounded-full bg-red-500 text-[10px] font-bold flex items-center justify-center ring-2 ring-white">1</span>}
        </div>
      ) : (
        <p className="text-[12px] text-faint w-72" style={{ textAlign: left ? 'left' : 'right' }}>Launcher hidden — opened from your own button</p>
      )}
    </div>
  );
}

// The SDKs' own icons (Messages bubble, ticket, send arrow), drawn the same way
const MessagesGlyph = () => (
  <svg viewBox="0 0 24 24" className="w-[14px] h-[14px]" fill="currentColor" fillRule="evenodd" aria-hidden>
    <path d="M5 3h14q2 0 2 2v17l-4.5-4.5H5q-2 0-2-2V5q0-2 2-2zM8 7.5h8a1 1 0 0 1 0 2H8a1 1 0 0 1 0-2zM12 11.5h4a1 1 0 0 1 0 2h-4a1 1 0 0 1 0-2z" />
  </svg>
);
const TicketGlyph = () => (
  <svg viewBox="0 0 24 24" className="w-[14px] h-[14px]" fill="currentColor" aria-hidden>
    <path d="M22 10V6c0-1.11-.9-2-2-2H4c-1.1 0-1.99.89-1.99 2v4c1.1 0 1.99.9 1.99 2s-.89 2-2 2v4c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2v-4c-1.1 0-2-.9-2-2s.9-2 2-2zm-9 7.5h-2v-2h2v2zm0-4.5h-2v-2h2v2zm0-4.5h-2v-2h2v2z" />
  </svg>
);
const SendGlyph = () => (
  <svg viewBox="0 0 24 24" className="w-[12px] h-[12px]" fill="currentColor" aria-hidden><path d="M2.01 21 23 12 2.01 3 2 10l15 2-15 2z" /></svg>
);

/** Static mock of the iOS / Android Messenger (both SDKs look the same), driven by the (unsaved) draft. */
function AppPreview({ a, brandName, screen, audience, dark }: {
  a: MessengerAppearance; brandName: string; screen: PreviewScreen; audience: PreviewAudience; dark: boolean;
}) {
  const accent = (dark && a.themeColorDark) || a.themeColor;
  const home = a.homeColor || accent;
  const onHome = isLightColor(home) ? '#1a1a1a' : '#ffffff';
  const onAccent = isLightColor(accent) ? '#1a1a1a' : '#ffffff';
  const c = dark
    ? { page: '#000000', card: '#1c1c1e', line: '#38383a', text: '#ffffff', muted: '#98989f', soft: '#999999', faint: '#636366', bubble: '#2c2c2e', round: '#2c2c2e' }
    : { page: '#ffffff', card: '#ffffff', line: '#e5e5ea', text: '#000000', muted: '#6c6c70', soft: '#9c9c9c', faint: '#aeaeb2', bubble: '#f2f2f7', round: '#f2f2f7' };
  const cardStyle = { background: c.card, boxShadow: dark ? 'none' : '0 2px 8px rgba(0,0,0,0.08)', border: dark ? `1px solid ${c.line}` : 'none' };
  // Same lines as the SDKs: greeting (or heading), then the second line (default "How can we help?")
  const line1 = audience === 'users' && a.home?.greetUser ? 'Hi Priya 👋' : (a.home?.heading?.trim() || 'Hello there!');
  const line2 = a.home?.subheading?.trim() || 'How can we help?';
  // App home logo size (Appearance › Theme & branding), at the preview's 0.72 scale
  const logoScale = a.home?.logoSize === 'small' ? 0.75 : a.home?.logoSize === 'large' ? 1.375 : 1;
  const customLogo = a.home?.logoSize === 'custom' && a.home?.logoHeight ? Math.min(96, Math.max(16, a.home.logoHeight)) : 0;
  const topLogo = (customLogo || 32 * logoScale) * 0.72, bigLogo = (customLogo || 48 * logoScale) * 0.72;
  return (
    <div className="flex justify-center">
      <div className="relative w-72 h-[560px] rounded-[44px] border-[6px] border-slate-900 dark:border-slate-700 overflow-hidden flex flex-col shadow-card"
        style={{ background: c.page, fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", Roboto, sans-serif' }}>
        {screen === 'home' ? (
          <>
            {/* Home background at the top, fading into the page (as in the SDKs) */}
            <div className="absolute inset-x-0 top-0 h-[330px]" style={{ background: `linear-gradient(to bottom, ${home} 0%, ${home} 55%, ${c.page} 100%)` }} />
            <div className="relative flex flex-col flex-1 min-h-0">
              <div className="flex items-center justify-between px-6 pt-2.5 text-[11px] font-semibold" style={{ color: onHome }}>
                <span>9:41</span><span className="w-16 h-5 rounded-full bg-black" /><span className="w-6" />
              </div>
              {/* Sizes are the SDKs' (Intercom's) points × 0.72, the phone's scale here */}
              <div className="relative flex items-center justify-between pl-[14px] pr-[12px] pt-[18px]">
                {a.logoUrl && (a.home?.logo || 'left') === 'left' ? <img src={a.logoUrl} alt="" className="object-contain object-left shrink-0" style={{ height: topLogo, maxWidth: topLogo * 4.7 }} /> : <span className="h-[23px]" />}
                {a.logoUrl && a.home?.logo === 'center' && <img src={a.logoUrl} alt="" className="absolute left-1/2 -translate-x-1/2 object-contain" style={{ height: topLogo, maxWidth: topLogo * 4.7, bottom: (30 - topLogo) / 2 }} />}
                <span className="w-[30px] h-[30px] rounded-full flex items-center justify-center" style={{ background: 'rgba(255,255,255,0.4)', color: '#141414' }}><X className="w-[15px] h-[15px]" strokeWidth={1.75} /></span>
              </div>
              {a.logoUrl && a.home?.logo === 'greeting' && <img src={a.logoUrl} alt="" className="mx-[24px] mt-[26px] object-contain object-left self-start shrink-0" style={{ height: bigLogo, maxWidth: bigLogo * 4.2 }} />}
              {a.home?.showHeading !== false && (
                <div className={`px-[24px] ${a.logoUrl && a.home?.logo === 'greeting' ? 'pt-[13px]' : 'pt-[34px]'} text-[21.5px] font-bold leading-[26px]`} style={{ color: onHome }}>
                  <p>{line1}</p>{line2 && <p>{line2}</p>}
                </div>
              )}
              <div className="flex flex-col gap-[9px] px-[12px] pt-[22px] overflow-hidden">
                <div className="rounded-[9px]" style={cardStyle}>
                  <div className="flex items-center justify-between px-[13px] py-[9px] text-[12.5px] font-semibold" style={{ color: c.text }}>Messages <MessagesGlyph /></div>
                  <div className="mx-[13px] h-px" style={{ background: c.line }} />
                  <div className="flex items-center justify-between px-[13px] py-[9px] text-[12.5px] font-semibold" style={{ color: c.text }}>Tickets <TicketGlyph /></div>
                </div>
                {audience === 'users' && (
                  <div className="rounded-[9px] pt-[12px] pb-[15px]" style={cardStyle}>
                    <p className="px-[13px] text-[12.5px] font-semibold mb-[10px]" style={{ color: c.text }}>Recent message</p>
                    {/* Intercom: a solid dark circle with a white letter, set further out than the title (lighter grey in dark mode) */}
                    <div className="flex items-center gap-[9px] pl-[6.5px] pr-[13px]">
                      <span className="w-[23px] h-[23px] rounded-full flex items-center justify-center text-[10px] text-white shrink-0" style={{ background: dark ? '#525252' : '#101216' }}>R</span>
                      <div className="min-w-0 text-[12.5px] leading-[16px]">
                        <p><span style={{ color: c.text }}>Rishi</span> <span className="ml-0.5" style={{ color: c.soft }}>15m</span></p>
                        <p className="truncate" style={{ color: c.soft }}>Thanks for your help!</p>
                      </div>
                    </div>
                  </div>
                )}
                <div className="rounded-[9px] flex items-center justify-between px-[13px] py-[11.5px] text-[12.5px] font-semibold" style={{ ...cardStyle, color: c.text }}>
                  Send us a message <SendGlyph />
                </div>
              </div>
              <p className="mt-auto py-3 text-center text-[10px]" style={{ color: c.faint }}>Powered by Chai Shots</p>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center justify-between px-6 pt-2.5 text-[11px] font-semibold" style={{ color: c.text }}>
              <span>9:41</span><span className="w-16 h-5 rounded-full bg-black" /><span className="w-6" />
            </div>
            <div className="flex items-center gap-2.5 px-3 py-2.5 border-b" style={{ borderColor: c.line }}>
              <span className="w-8 h-8 rounded-full flex items-center justify-center shrink-0" style={{ background: c.round, color: c.text }}><ChevronLeft className="w-4 h-4" /></span>
              <span className="w-7 h-7 rounded-full flex items-center justify-center text-[11px] font-semibold text-white shrink-0" style={{ background: '#1f2937' }}>{brandName.charAt(0).toUpperCase()}</span>
              <div className="min-w-0">
                <p className="text-[13px] font-semibold truncate" style={{ color: c.text }}>{brandName}</p>
                <p className="text-[11px] truncate" style={{ color: c.muted }}>{previewWaitingLine(a)}</p>
              </div>
            </div>
            <div className="flex-1 p-3 flex flex-col gap-2 text-[13px] overflow-hidden">
              <div className="self-start max-w-[80%] px-3 py-2 rounded-2xl" style={{ background: c.bubble, color: c.text }}>Hi! How can we help today?</div>
              <div className="self-end max-w-[80%] px-3 py-2 rounded-2xl" style={{ background: accent, color: onAccent }}>Where is my order #1042?</div>
              <div className="self-start max-w-[80%] px-3 py-2 rounded-2xl" style={{ background: c.bubble, color: c.text }}>It ships today — you'll get a tracking link by email.</div>
            </div>
            <div className="px-3 pb-5 pt-2">
              <div className="h-10 rounded-full border flex items-center justify-between pl-4 pr-1 text-[12px]" style={{ borderColor: c.line, color: c.muted }}>
                Message… <span className="w-8 h-8 rounded-full flex items-center justify-center" style={{ background: accent, color: onAccent }}><ArrowUp className="w-4 h-4" /></span>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function LogoField({ label, help, url, busy, disabled, onPick, onClear }: {
  label: string; help: string; url?: string; busy: boolean; disabled?: boolean; onPick: (f: File | null) => void; onClear: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div>
      <p className="ic-label">{label}</p>
      <div className="flex items-center gap-3">
        <div className="w-14 h-14 rounded-lg border border-line bg-subtle flex items-center justify-center overflow-hidden shrink-0">
          {url ? <img src={url} alt="" className="max-w-full max-h-full object-contain" /> : <Upload className="w-4 h-4 text-faint" />}
        </div>
        <input ref={input} type="file" accept="image/png,image/jpeg,image/gif,image/webp" className="hidden"
          onChange={e => { onPick(e.target.files?.[0] || null); e.target.value = ''; }} />
        <button type="button" disabled={disabled || busy} onClick={() => input.current?.click()} className="ic-btn-outline ic-btn-sm">
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />} {url ? 'Replace' : 'Upload'}
        </button>
        {url && <button type="button" disabled={disabled} onClick={onClear} className="ic-btn-ghost ic-btn-sm">Remove</button>}
      </div>
      <p className="ic-help">{help}</p>
    </div>
  );
}

/** A collapsible card on the Appearance tab. */
function LookCard({ title, description, open, onToggle, children }: {
  title: string; description: string; open: boolean; onToggle: () => void; children: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-line bg-surface">
      <button type="button" onClick={onToggle} aria-expanded={open} className="w-full flex items-center gap-3 px-5 py-4 text-left">
        <div className="flex-1 min-w-0">
          <p className="text-[14px] font-semibold text-ink">{title}</p>
          <p className="text-[13px] text-muted">{description}</p>
        </div>
        <ChevronDown className={`w-4 h-4 text-muted transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && <div className="px-5 pb-5 flex flex-col gap-4 border-t border-line pt-4">{children}</div>}
    </div>
  );
}

/** Type a colour code (#1B2140 or 1B2140); applied once it's a valid 6-digit code. */
function HexInput({ value, onChange, disabled, placeholder, canClear }: { value: string; onChange: (v: string) => void; disabled?: boolean; placeholder: string; canClear?: boolean }) {
  const [text, setText] = useState(value);
  const editing = useRef(false);
  // Follow outside changes (a swatch click), but never overwrite what the admin is typing
  useEffect(() => { if (!editing.current) setText(value); }, [value]);
  const full = (t: string) => { const h = t.trim().replace(/^#?/, '#').toUpperCase(); return /^#[0-9A-F]{6}$/.test(h) ? h : null; };
  const short = (t: string) => { const h = t.trim().replace(/^#?/, '#').toUpperCase(); return /^#[0-9A-F]{3}$/.test(h) ? '#' + h.slice(1).split('').map(c => c + c).join('') : null; };
  const bad = !editing.current && !!text.trim() && !full(text);
  return (
    <div className={`flex items-center gap-2 h-10 pl-3 pr-1 bg-subtle rounded-lg self-start w-[180px] border ${bad ? 'border-red-400' : 'border-transparent focus-within:border-ink/30'}`}>
      <div className="w-5 h-5 rounded-full border border-line shrink-0" style={{ background: full(text) || value || 'transparent' }} />
      <input
        value={text}
        disabled={disabled}
        maxLength={7}
        spellCheck={false}
        autoComplete="off"
        aria-label="Colour code"
        placeholder={placeholder}
        onFocus={() => { editing.current = true; }}
        onChange={e => {
          const t = e.target.value.replace(/[^#0-9a-fA-F]/g, '');
          setText(t);
          const h = full(t);
          if (h) onChange(h); // only complete 6-digit codes apply while typing
        }}
        onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
        onBlur={() => {
          editing.current = false;
          const h = full(text) || short(text);
          if (h) { onChange(h); setText(h); }
          else if (!text.trim() && canClear) { onChange(''); setText(''); }
          else setText(value); // incomplete code: back to the current colour
        }}
        className="flex-1 min-w-0 bg-transparent text-[13px] font-mono text-ink focus:outline-none"
      />
    </div>
  );
}

function ColorPicker({ value, onChange, disabled, allowEmpty }: { value: string; onChange: (v: string) => void; disabled?: boolean; allowEmpty?: string }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2.5">
        {allowEmpty && (
          <button type="button" disabled={disabled} onClick={() => onChange('')}
            className={`h-8 px-3 rounded-full border text-[12px] font-medium disabled:cursor-not-allowed ${!value ? 'border-ink text-ink' : 'border-line text-muted hover:text-ink'}`}>
            {allowEmpty}
          </button>
        )}
        {PRESET_COLORS.map(color => (
          <button
            key={color}
            type="button"
            disabled={disabled}
            onClick={() => onChange(color)}
            className={`w-8 h-8 rounded-full transition-shadow ring-offset-2 ring-offset-surface disabled:cursor-not-allowed ${value.toLowerCase() === color.toLowerCase() ? 'ring-2 ring-ink' : 'hover:ring-2 hover:ring-line'}`}
            style={{ background: color }}
            title={color}
          />
        ))}
        <label className="flex items-center gap-2">
          <input
            type="color"
            value={/^#[0-9a-f]{6}$/i.test(value) ? value : '#8B5CF6'}
            disabled={disabled}
            onChange={e => onChange(e.target.value.toUpperCase())}
            className="w-8 h-8 rounded-full border border-dashed border-line bg-surface cursor-pointer disabled:cursor-not-allowed"
            title="Custom color"
          />
          <span className="text-[13px] text-muted">Custom</span>
        </label>
      </div>
      <HexInput value={value} disabled={disabled} onChange={onChange} placeholder={allowEmpty || '#8B5CF6'} canClear={!!allowEmpty} />
    </div>
  );
}

type Confirm = { title: string; body: React.ReactNode; confirmLabel: string; danger?: boolean; action: () => Promise<void> | void };

// ─── Snippets ────────────────────────────────────────────────────────────────

type WebFramework = 'web' | 'react' | 'next' | 'vue';
type ServerLang = 'node' | 'python' | 'php' | 'ruby';
type MobilePlatform = 'ios' | 'android' | 'react-native';

const STUB = 'window.ChaiShots=window.ChaiShots||function(){(ChaiShots.q=ChaiShots.q||[]).push(arguments)};';

function webSnippet(fw: WebFramework, appId: string, origin: string): string {
  const src = `${origin}/messenger.js`;
  if (fw === 'react') return `import { useEffect } from 'react';

// Render once near the root of your app, e.g. <ChaiShotsMessenger user={currentUser} />
export function ChaiShotsMessenger({ user }) {
  useEffect(() => {
    const settings = {
      app_id: "${appId}",
      // For logged-in users (optional); user_hash comes from YOUR server:
      ...(user ? { user_id: user.id, name: user.name, email: user.email, user_hash: user.chaiShotsHash } : {}),
    };
    if (document.getElementById('chai-shots-messenger')) {
      window.ChaiShots('boot', settings); // the user changed (logged in / switched account)
      return;
    }
    window.ChaiShotsSettings = settings;
    ${STUB}
    const script = document.createElement('script');
    script.id = 'chai-shots-messenger';
    script.async = true;
    script.src = "${src}";
    document.body.appendChild(script);
  }, [user?.id]);
  return null;
}

// In your logout handler:
window.ChaiShots('shutdown');`;
  if (fw === 'next') return `// app/layout.tsx
import Script from 'next/script';

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        <Script id="chai-shots-settings" strategy="afterInteractive">
          {\`window.ChaiShotsSettings = { app_id: "${appId}" };
          ${STUB}\`}
        </Script>
        <Script src="${src}" strategy="afterInteractive" />
      </body>
    </html>
  );
}

// After a user logs in (in a client component):
// window.ChaiShots('boot', { app_id: "${appId}", user_id, name, email, user_hash });
// In your logout handler:
// window.ChaiShots('shutdown');`;
  if (fw === 'vue') return `<!-- App.vue -->
<script setup>
import { onMounted } from 'vue';

onMounted(() => {
  window.ChaiShotsSettings = {
    app_id: "${appId}",
    // For logged-in users (optional); user_hash comes from YOUR server:
    // user_id: user.id, name: user.name, email: user.email, user_hash: user.chaiShotsHash,
  };
  ${STUB}
  const script = document.createElement('script');
  script.async = true;
  script.src = "${src}";
  document.body.appendChild(script);
});

// In your logout handler:
// window.ChaiShots('shutdown');
</script>`;
  return `<script>
  window.ChaiShotsSettings = {
    app_id: "${appId}",
    // For logged-in users (optional):
    // user_id: "123",            // your user id
    // name: "Asha Rao",
    // email: "asha@example.com",
    // user_hash: "<HMAC-SHA256 of user_id, computed on YOUR server>"
  };
</script>
<script async src="${src}"></script>`;
}

function jsApiSnippet(appId: string): string {
  return `// Put this before the Messenger script so calls made early are queued:
${STUB}

// Start (or restart) the Messenger, e.g. right after a user logs in
ChaiShots('boot', { app_id: "${appId}", user_id, name, email, user_hash });

// Update the current user's details
ChaiShots('update', { name, email });

// Call on logout, so the next person on this browser starts fresh
ChaiShots('shutdown');

// Open / close the Messenger (e.g. from your own "Help" button)
ChaiShots('show');
ChaiShots('hide');`;
}

function serverSnippet(lang: ServerLang): string {
  if (lang === 'python') return `import hmac, hashlib, os

# The identity secret from Settings > Security > Messenger (server-side only)
SECRET = os.environ["CHAI_SHOTS_IDENTITY_SECRET"]

def chai_shots_user_hash(user_id: str) -> str:
    return hmac.new(SECRET.encode(), str(user_id).encode(), hashlib.sha256).hexdigest()

# Pass it to the page that loads the Messenger:
# user_hash = chai_shots_user_hash(current_user.id)`;
  if (lang === 'php') return `<?php
// The identity secret from Settings > Security > Messenger (server-side only)
$secret = getenv('CHAI_SHOTS_IDENTITY_SECRET');

$userHash = hash_hmac('sha256', (string) $user->id, $secret);

// Pass it to the page that loads the Messenger:
// user_hash: "<?= htmlspecialchars($userHash) ?>"`;
  if (lang === 'ruby') return `require 'openssl'

# The identity secret from Settings > Security > Messenger (server-side only)
secret = ENV.fetch('CHAI_SHOTS_IDENTITY_SECRET')

user_hash = OpenSSL::HMAC.hexdigest('sha256', secret, current_user.id.to_s)

# Pass it to the page that loads the Messenger:
# user_hash: <%= user_hash.to_json %>`;
  return `const crypto = require('crypto');

// The identity secret from Settings > Security > Messenger (server-side only)
const SECRET = process.env.CHAI_SHOTS_IDENTITY_SECRET;

function chaiShotsUserHash(userId) {
  return crypto.createHmac('sha256', SECRET).update(String(userId)).digest('hex');
}

// Pass it to the page that loads the Messenger:
// user_hash: chaiShotsUserHash(currentUser.id)`;
}

/**
 * The Messenger in a WebView, plus the native mic bridge: the Messenger's mic button asks the app to listen
 * with the phone's own speech recognition (web views can't), and the app sends the words back.
 * Protocol in lib/dictation.ts.
 */
function mobileSnippet(p: MobilePlatform, url: string): string {
  if (p === 'android') return `import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import org.json.JSONObject

class SupportActivity : AppCompatActivity() {
    private lateinit var webView: WebView
    // Mic (speech to text) for the Messenger's mic button
    private var recognizer: SpeechRecognizer? = null
    private var pendingLanguage: String? = null
    private var cancelled = false
    private val askMicPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) startListening(pendingLanguage) else send(JSONObject().put("error", "blocked"))
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        webView = WebView(this)
        webView.settings.javaScriptEnabled = true
        webView.settings.domStorageEnabled = true
        // The Messenger's mic button talks to the app through "ChaiShotsAndroid"
        webView.addJavascriptInterface(MicBridge(), "ChaiShotsAndroid")

        // Logged-in users: fetch userHash from YOUR backend (never compute it in the app).
        // Identity goes in the URL fragment, so it never reaches server logs.
        val fragment = listOf(
            "user_id" to user.id,
            "name" to user.name,
            "email" to user.email,
            "user_hash" to userHash,
        ).joinToString("&") { (key, value) -> key + "=" + Uri.encode(value) }

        webView.loadUrl("${url}#" + fragment)
        setContentView(webView)
    }

    override fun onDestroy() {
        recognizer?.destroy()
        webView.destroy()
        super.onDestroy()
    }

    inner class MicBridge {
        @JavascriptInterface
        fun postMessage(json: String) {
            val message = try { JSONObject(json) } catch (e: Exception) { return }
            if (message.optString("type") != "dictation") return
            runOnUiThread {
                when (message.optString("action")) {
                    "start" -> {
                        pendingLanguage = message.optString("lang").ifEmpty { null }
                        val granted = ContextCompat.checkSelfPermission(this@SupportActivity, Manifest.permission.RECORD_AUDIO) ==
                            PackageManager.PERMISSION_GRANTED
                        if (granted) startListening(pendingLanguage) else askMicPermission.launch(Manifest.permission.RECORD_AUDIO)
                    }
                    "cancel" -> { cancelled = true; recognizer?.cancel(); send(JSONObject().put("state", "stopped")) }
                    else -> recognizer?.stopListening() // "stop": the last words arrive, then "stopped"
                }
            }
        }
    }

    private fun startListening(language: String?) {
        if (!SpeechRecognizer.isRecognitionAvailable(this)) { send(JSONObject().put("error", "failed")); return }
        cancelled = false
        recognizer?.destroy()
        recognizer = SpeechRecognizer.createSpeechRecognizer(this).apply {
            setRecognitionListener(object : RecognitionListener {
                override fun onReadyForSpeech(params: Bundle?) { send(JSONObject().put("state", "listening")) }
                override fun onResults(results: Bundle?) {
                    val text = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()
                    if (!cancelled && !text.isNullOrBlank()) send(JSONObject().put("text", text))
                    send(JSONObject().put("state", "stopped"))
                }
                override fun onError(error: Int) {
                    send(
                        if (error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) JSONObject().put("error", "blocked")
                        else JSONObject().put("state", "stopped") // e.g. nothing heard
                    )
                }
                override fun onBeginningOfSpeech() {}
                override fun onRmsChanged(rmsdB: Float) {}
                override fun onBufferReceived(buffer: ByteArray?) {}
                override fun onEndOfSpeech() {}
                override fun onPartialResults(partialResults: Bundle?) {}
                override fun onEvent(eventType: Int, params: Bundle?) {}
            })
            startListening(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                language?.let { putExtra(RecognizerIntent.EXTRA_LANGUAGE, it) }
            })
        }
    }

    private fun send(payload: JSONObject) = runOnUiThread {
        webView.evaluateJavascript("window.ChaiShotsNative && window.ChaiShotsNative.dictation($payload)", null)
    }
}`;
  if (p === 'react-native') return `import React, { useEffect, useRef } from 'react';
import { PermissionsAndroid, Platform } from 'react-native';
import { WebView } from 'react-native-webview';
import Voice from '@react-native-voice/voice';

// native_mic=1 tells the Messenger this app handles its mic button
const ${url} = "${url}" + "&native_mic=1";

// userHash comes from YOUR backend (never compute it in the app).
export function SupportScreen({ user, userHash }) {
  const web = useRef(null);
  const cancelled = useRef(false);
  const send = (payload) =>
    web.current?.injectJavaScript(\`window.ChaiShotsNative && window.ChaiShotsNative.dictation(\${JSON.stringify(payload)}); true;\`);

  // Mic (speech to text) for the Messenger's mic button
  useEffect(() => {
    Voice.onSpeechStart = () => send({ state: 'listening' });
    Voice.onSpeechResults = (e) => {
      const text = e.value && e.value[0];
      if (text && !cancelled.current) send({ text });
      send({ state: 'stopped' });
    };
    Voice.onSpeechError = () => send({ state: 'stopped' });
    return () => { Voice.destroy().then(Voice.removeAllListeners); };
  }, []);

  const onMessage = async (event) => {
    let message;
    try { message = JSON.parse(event.nativeEvent.data); } catch { return; }
    if (message.source !== 'chai-shots' || message.type !== 'dictation') return;
    try {
      if (message.action === 'start') {
        if (Platform.OS === 'android') {
          const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
          if (result !== PermissionsAndroid.RESULTS.GRANTED) return send({ error: 'blocked' });
        }
        cancelled.current = false;
        await Voice.start(message.lang || 'en-US'); // iOS asks for microphone + speech permission itself
      } else if (message.action === 'cancel') {
        cancelled.current = true;
        await Voice.cancel();
        send({ state: 'stopped' });
      } else {
        await Voice.stop(); // "stop": the last words arrive, then "stopped"
      }
    } catch (e) {
      send(/permission|denied|not.?allowed/i.test(String(e && e.message)) ? { error: 'blocked' } : { error: 'failed' });
    }
  };

  const identity = user
    ? '#' + Object.entries({ user_id: user.id, name: user.name, email: user.email, user_hash: userHash })
        .map(([key, value]) => key + '=' + encodeURIComponent(value))
        .join('&')
    : '';
  return <WebView ref={web} source={{ uri: ${url} + identity }} onMessage={onMessage} style={{ flex: 1 }} />;
}`;
  return `import UIKit
import WebKit
import Speech
import AVFoundation

class SupportViewController: UIViewController, WKScriptMessageHandler {
    var user: User?          // your logged-in user (optional)
    var userHash: String?    // fetched from YOUR backend, never computed in the app

    private var webView: WKWebView!
    // Mic (speech to text) for the Messenger's mic button
    private let audioEngine = AVAudioEngine()
    private var recognizer: SFSpeechRecognizer?
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var task: SFSpeechRecognitionTask?
    private var cancelled = false

    override func loadView() {
        let config = WKWebViewConfiguration()
        // The Messenger's mic button talks to the app through "chaiShots" (weak proxy: no retain cycle)
        config.userContentController.add(WeakScriptHandler(self), name: "chaiShots")
        webView = WKWebView(frame: .zero, configuration: config)
        view = webView
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        var components = URLComponents(string: "${url}")!
        if let user = user, let userHash = userHash {
            // Identity goes in the URL fragment, so it never reaches server logs.
            var identity = URLComponents()
            identity.queryItems = [
                URLQueryItem(name: "user_id", value: user.id),
                URLQueryItem(name: "name", value: user.name),
                URLQueryItem(name: "email", value: user.email),
                URLQueryItem(name: "user_hash", value: userHash),
            ]
            components.percentEncodedFragment = identity.percentEncodedQuery?
                .replacingOccurrences(of: "+", with: "%2B")
                .replacingOccurrences(of: "@", with: "%40")
        }
        webView.load(URLRequest(url: components.url!))
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        cancelled = true
        finishListening()
    }

    deinit { webView?.configuration.userContentController.removeScriptMessageHandler(forName: "chaiShots") }

    // MARK: Mic (speech to text)

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], body["type"] as? String == "dictation" else { return }
        switch body["action"] as? String {
        case "start": askPermissionsThenListen(language: body["lang"] as? String)
        case "cancel": cancelled = true; finishListening()
        default: finishListening()                      // "stop": the last words arrive, then "stopped"
        }
    }

    private func askPermissionsThenListen(language: String?) {
        SFSpeechRecognizer.requestAuthorization { status in
            DispatchQueue.main.async {
                guard status == .authorized else { return self.send(["error": "blocked"]) }
                let afterMic: (Bool) -> Void = { granted in
                    DispatchQueue.main.async {
                        guard granted else { return self.send(["error": "blocked"]) }
                        do { try self.startListening(language: language) } catch { self.reset(); self.send(["error": "failed"]) }
                    }
                }
                if #available(iOS 17.0, *) { AVAudioApplication.requestRecordPermission(completionHandler: afterMic) }
                else { AVAudioSession.sharedInstance().requestRecordPermission(afterMic) }
            }
        }
    }

    private func startListening(language: String?) throws {
        reset()
        cancelled = false
        let locale = language.map { Locale(identifier: $0) } ?? Locale.current
        guard let recognizer = SFSpeechRecognizer(locale: locale) ?? SFSpeechRecognizer(), recognizer.isAvailable else {
            return send(["error": "failed"])
        }
        self.recognizer = recognizer
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.record, mode: .measurement, options: .duckOthers)
        try session.setActive(true, options: .notifyOthersOnDeactivation)

        let request = SFSpeechAudioBufferRecognitionRequest()
        request.shouldReportPartialResults = false
        self.request = request
        let input = audioEngine.inputNode
        input.installTap(onBus: 0, bufferSize: 1024, format: input.outputFormat(forBus: 0)) { buffer, _ in
            request.append(buffer)
        }
        audioEngine.prepare()
        try audioEngine.start()
        send(["state": "listening"])

        task = recognizer.recognitionTask(with: request) { [weak self] result, error in
            DispatchQueue.main.async {
                guard let self = self else { return }
                if let result = result, result.isFinal {
                    let text = result.bestTranscription.formattedString
                    if !self.cancelled && !text.isEmpty { self.send(["text": text]) }
                }
                if error != nil || result?.isFinal == true {
                    self.reset()
                    self.send(["state": "stopped"])
                }
            }
        }
    }

    /** Stop the microphone; the recognizer then delivers the final text (unless cancelled). */
    private func finishListening() {
        if audioEngine.isRunning {
            audioEngine.stop()
            audioEngine.inputNode.removeTap(onBus: 0)
            request?.endAudio()
        }
        if cancelled { task?.cancel() }
    }

    private func reset() {
        if audioEngine.isRunning { audioEngine.stop(); audioEngine.inputNode.removeTap(onBus: 0) }
        task = nil
        request = nil
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    private func send(_ payload: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: payload),
              let json = String(data: data, encoding: .utf8) else { return }
        webView.evaluateJavaScript("window.ChaiShotsNative && window.ChaiShotsNative.dictation(\\(json))")
    }
}

/// Forwards the Messenger's messages without WKUserContentController keeping the view controller alive.
final class WeakScriptHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?
    init(_ target: WKScriptMessageHandler) { self.target = target }
    func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(c, didReceive: message)
    }
}`;
}

// ─── Page ────────────────────────────────────────────────────────────────────

export default function MessengerSettings({ onBack, tab, onTabChange, embedded }: {
  onBack: () => void; tab: MessengerTab; onTabChange: (t: MessengerTab) => void;
  /** Settings › Security › Messenger: only the security content, without this page's header and tabs */
  embedded?: boolean;
}) {
  const token = useStore(s => s.token);
  const me = useStore(s => s.agent);
  const widgetSettings = useStore(s => s.widgetSettings);
  const setWidgetSettings = useStore(s => s.setWidgetSettings);
  const isAdmin = me?.role === 'admin';
  const origin = window.location.origin;

  const [data, setData] = useState<MessengerSettingsData | null>(null);
  const [workspaceName, setWorkspaceName] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Widget (appearance) draft — saved with the header button
  const [draft, setDraft] = useState<MessengerAppearance>(DEFAULT_APPEARANCE);
  const [fromLocal, setFromLocal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedFlash, setSavedFlash] = useState(false);
  // Widget › Content | Appearance, and the preview toolbar
  const [widgetSub, setWidgetSub] = useState<'content' | 'appearance'>('content');
  const [openCards, setOpenCards] = useState<Record<string, boolean>>({ import: true, theme: true });
  // Chat header lines as customers get them now (carries over the old settings until these are edited)
  const [effectiveHeader, setEffectiveHeader] = useState<Record<string, { show: boolean; text: string; replyTime?: boolean }> | null>(null);
  useEffect(() => {
    fetch(`${BACKEND_URL}/api/workspace/public`).then(r => (r.ok ? r.json() : null)).then(ws => ws?.chatHeader && setEffectiveHeader(ws.chatHeader)).catch(() => {});
  }, []);
  const [previewScreen, setPreviewScreen] = useState<PreviewScreen>('home');
  const [previewPlatform, setPreviewPlatform] = useState<PreviewPlatform>('web');
  const [previewAudience, setPreviewAudience] = useState<PreviewAudience>('users');
  const [previewDark, setPreviewDark] = useState<boolean | null>(null); // null = follow the colour scheme
  const [teammates, setTeammates] = useState<{ id: string; name: string; avatar?: string }[]>([]);
  const [importUrl, setImportUrl] = useState('');
  const [importBusy, setImportBusy] = useState(false);
  const [importNote, setImportNote] = useState<{ ok: boolean; text: string; colors?: string[] } | null>(null);
  const [wsSwitches, setWsSwitches] = useState<{ csatEnabled: boolean; showAttribution: boolean } | null>(null);
  const [wsSwitchBusy, setWsSwitchBusy] = useState(false);
  const [uploading, setUploading] = useState<'logoUrl' | 'launcherLogoUrl' | null>(null);

  // Install / Mobile
  const [framework, setFramework] = useState<WebFramework>('web');
  const [serverLang, setServerLang] = useState<ServerLang>('node');
  const [mobilePlatform, setMobilePlatform] = useState<MobilePlatform>('ios');
  const [bundleId, setBundleId] = useState('com.example.app');
  const [scrollToIdentity, setScrollToIdentity] = useState(false);
  const identityRef = useRef<HTMLDivElement>(null);

  // Overview
  const [menuFor, setMenuFor] = useState<string | null>(null);
  // The row menu is pinned to the screen (the table scrolls sideways, which would clip it); it opens upward near the bottom
  const [menuPos, setMenuPos] = useState<React.CSSProperties>({});
  useEffect(() => {
    if (!menuFor) return;
    const close = () => setMenuFor(null);
    window.addEventListener('scroll', close, true); window.addEventListener('resize', close);
    return () => { window.removeEventListener('scroll', close, true); window.removeEventListener('resize', close); };
  }, [menuFor]);
  const [removeHelpOpen, setRemoveHelpOpen] = useState(false);
  const [overviewError, setOverviewError] = useState<string | null>(null);

  // Security (changes here apply immediately)
  const [securityError, setSecurityError] = useState<string | null>(null);
  const [domainInput, setDomainInput] = useState('');
  const [domainBusy, setDomainBusy] = useState(false);
  const [domainError, setDomainError] = useState<string | null>(null);
  const [enforceBusy, setEnforceBusy] = useState(false);

  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const authHeaders = useMemo(() => ({ 'Authorization': `Bearer ${token}` }), [token]);
  // The address the server sees for this teammate: if it isn't their real one, a per-address limit can't work
  const [seenAddress, setSeenAddress] = useState<{ address: string; usable: boolean } | null>(null);
  useEffect(() => {
    fetch(`${BACKEND_URL}/api/messenger/your-address`, { headers: authHeaders }).then(r => (r.ok ? r.json() : null)).then(setSeenAddress).catch(() => {});
  }, [authHeaders]);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    (async () => {
      try {
        const [r, w] = await Promise.all([
          fetch(`${BACKEND_URL}/api/messenger/settings`, { headers: authHeaders }),
          fetch(`${BACKEND_URL}/api/workspace`, { headers: authHeaders }).catch(() => null),
        ]);
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || 'Could not load Messenger settings');
        const ws = w && w.ok ? await w.json().catch(() => null) : null;
        if (cancelled) return;
        setData(d);
        setWorkspaceName(ws?.customerFacingName || ws?.name || '');
        if (ws) setWsSwitches({ csatEnabled: ws.csatEnabled !== false, showAttribution: ws.showAttribution !== false });
        // First visit after the move to server-side settings: suggest the look that was saved in this browser.
        const local = widgetSettings;
        const localCustomised = local && (['themeColor', 'brandName', 'greeting', 'welcome'] as const)
          .some(k => (local[k] || '') !== OLD_LOCAL_DEFAULTS[k]);
        if (isAdmin && sameAppearance(d.appearance, DEFAULT_APPEARANCE) && localCustomised) {
          setDraft({
            ...d.appearance,
            themeColor: /^#[0-9a-f]{6}$/i.test(local.themeColor) ? local.themeColor : d.appearance.themeColor,
            brandName: local.brandName !== OLD_LOCAL_DEFAULTS.brandName ? (local.brandName || '').slice(0, 60) : '',
            greeting: (local.greeting || '').slice(0, 80),
            welcome: (local.welcome || '').slice(0, 200),
          });
          setFromLocal(true);
        } else {
          setDraft(d.appearance);
        }
      } catch (err: any) {
        if (!cancelled) setLoadError(err.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  // "Connect customer data" jumps to the identity section of the Install tab
  useEffect(() => {
    if (scrollToIdentity && tab === 'install' && identityRef.current) {
      identityRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
      setScrollToIdentity(false);
    }
  }, [scrollToIdentity, tab]);

  // Close the row menu / popover on outside click
  useEffect(() => {
    if (!menuFor && !removeHelpOpen) return;
    const close = (e: MouseEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest('[data-popover]')) return;
      setMenuFor(null);
      setRemoveHelpOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [menuFor, removeHelpOpen]);

  useEffect(() => {
    if (!token) return;
    fetch(`${BACKEND_URL}/api/auth/agents`, { headers: authHeaders })
      .then(r => (r.ok ? r.json() : [])).then(d => Array.isArray(d) && setTeammates(d.map((a: any) => ({ id: a.id, name: a.name, avatar: a.avatar }))))
      .catch(() => {});
  }, [token, authHeaders]);
  useEffect(() => { loadFont(draft.font); }, [draft.font]);

  const appearanceDirty = !!data && !sameAppearance(draft, data.appearance);
  const setA = <K extends keyof MessengerAppearance>(k: K, v: MessengerAppearance[K]) => setDraft(d => ({ ...d, [k]: v }));
  const previewName = draft.brandName.trim() || workspaceName || 'Your company';
  const previewIsDark = previewDark ?? draft.colorScheme === 'dark';
  const previewFaces = draft.avatars?.mode === 'chosen'
    ? (draft.avatars.ids || []).map(id => teammates.find(t => t.id === id)).filter(Boolean) as typeof teammates
    : draft.avatars?.mode === 'none' ? [] : (me ? [{ id: me.id, name: me.name, avatar: (me as any).avatar }] : []);

  const putSettings = async (body: Record<string, unknown>): Promise<MessengerSettingsData> => {
    const res = await fetch(`${BACKEND_URL}/api/messenger/settings`, {
      method: 'PUT',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(d.error || 'Could not save Messenger settings');
    setData(d);
    useStore.getState().setChatColorTheme(d.appearance?.bubbleStyle || 'brand'); // the Inbox follows at once
    return d;
  };

  const saveAppearance = async () => {
    if (!data || !appearanceDirty) return;
    if (!/^#[0-9a-f]{6}$/i.test(draft.themeColor)) { setSaveError('Theme color must be a hex color like #8B5CF6'); return; }
    if (draft.avatars?.mode === 'chosen' && !draft.avatars.ids?.length) { setSaveError('Choose at least one teammate to show in the header'); setWidgetSub('appearance'); return; }
    setSaving(true);
    setSaveError(null);
    try {
      const d = await putSettings({ appearance: draft });
      setDraft(d.appearance);
      setFromLocal(false);
      // Keep the dashboard's own copy in step (used by the in-app Messenger preview until it reads the server).
      setWidgetSettings({
        themeColor: d.appearance.themeColor,
        brandName: d.appearance.brandName || workspaceName || OLD_LOCAL_DEFAULTS.brandName,
        greeting: d.appearance.greeting,
        welcome: d.appearance.welcome,
      });
      setSavedFlash(true);
      setTimeout(() => setSavedFlash(false), 2500);
    } catch (err: any) {
      setSaveError(err.message);
      onTabChange('widget');
    } finally {
      setSaving(false);
    }
  };

  const uploadLogo = async (k: 'logoUrl' | 'launcherLogoUrl', file?: File | null) => {
    if (!file) return;
    if (file.size > 1024 * 1024) { setSaveError('The logo must be at most 1 MB'); return; }
    setUploading(k);
    setSaveError(null);
    try {
      const body = new FormData();
      body.append('file', file);
      const r = await fetch(`${BACKEND_URL}/api/messenger/logo`, { method: 'POST', headers: authHeaders, body });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Could not upload the logo');
      setA(k, d.url);
    } catch (err: any) {
      setSaveError(err.message);
    } finally {
      setUploading(null);
    }
  };

  const importStyle = async () => {
    if (!importUrl.trim()) return;
    setImportBusy(true);
    setImportNote(null);
    try {
      const r = await fetch(`${BACKEND_URL}/api/messenger/import-style`, {
        method: 'POST', headers: { ...authHeaders, 'Content-Type': 'application/json' }, body: JSON.stringify({ url: importUrl.trim() }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Could not read that website');
      setDraft(x => ({ ...x, ...(d.themeColor ? { themeColor: d.themeColor } : {}), ...(d.logoUrl ? { logoUrl: d.logoUrl } : {}) }));
      const found = [d.themeColor && 'brand colour', d.logoUrl && 'logo'].filter(Boolean).join(' and ');
      setImportNote(found
        ? { ok: true, text: `Applied the ${found} from ${d.site}. Check the preview, then Save and set live.`, colors: d.colors }
        : { ok: false, text: `Couldn’t find a brand colour or logo on ${d.site}. Pick them below instead.` });
    } catch (err: any) {
      setImportNote({ ok: false, text: err.message });
    } finally {
      setImportBusy(false);
    }
  };

  // Widget › Content helpers
  const home = draft.home || {};
  const conv = draft.conversation || {};
  const vis = draft.visibility || {};
  const setHome = (patch: Partial<NonNullable<MessengerAppearance['home']>>) => setDraft(d => ({ ...d, home: { ...(d.home || {}), ...patch } }));
  const setConv = (patch: Partial<NonNullable<MessengerAppearance['conversation']>>) => setDraft(d => ({ ...d, conversation: { ...(d.conversation || {}), ...patch } }));
  const setVis = (patch: Partial<NonNullable<MessengerAppearance['visibility']>>) => setDraft(d => ({ ...d, visibility: { ...(d.visibility || {}), ...patch } }));
  const cardsOn: MessengerHomeCard[] = home.cards || DEFAULT_HOME_CARDS;
  const allCards: MessengerHomeCard[] = [...cardsOn, ...(['issues', 'start', 'tickets', 'help', 'recent', 'links'] as MessengerHomeCard[]).filter(c => !cardsOn.includes(c))];
  const moveCard = (c: MessengerHomeCard, dir: -1 | 1) => {
    const list = [...cardsOn]; const i = list.indexOf(c); const j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]]; setHome({ cards: list });
  };
  const toggleCard = (c: MessengerHomeCard) => setHome({ cards: cardsOn.includes(c) ? cardsOn.filter(x => x !== c) : [...cardsOn, c] });
  // Rating and "Powered by" live in General settings; these switches change them right away
  const setWsSwitch = async (k: 'csatEnabled' | 'showAttribution', v: boolean) => {
    setWsSwitchBusy(true); setSaveError(null);
    try {
      const r = await fetch(`${BACKEND_URL}/api/workspace`, { method: 'PUT', headers: { ...authHeaders, 'Content-Type': 'application/json' }, body: JSON.stringify({ [k]: v }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Could not change that setting');
      setWsSwitches(s => (s ? { ...s, [k]: v } : s));
    } catch (err: any) { setSaveError(err.message); } finally { setWsSwitchBusy(false); }
  };

  const goInstallIdentity = () => { onTabChange('install'); setScrollToIdentity(true); };

  const removeLocation = (inst: MessengerInstallation) => {
    setMenuFor(null);
    setConfirm({
      title: 'Remove location?',
      body: (
        <>
          <span className="font-medium text-ink">{inst.host}</span> will be removed from this list. If the Messenger loads there again it
          reappears automatically — remove the code from that {inst.kind === 'mobile' ? 'app' : 'site'} (or use Allowed domains in Security) to stop it.
        </>
      ),
      confirmLabel: 'Remove',
      danger: true,
      action: async () => {
        setOverviewError(null);
        const res = await fetch(`${BACKEND_URL}/api/messenger/installations/${encodeURIComponent(inst.id)}`, { method: 'DELETE', headers: authHeaders });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) { setOverviewError(d.error || 'Could not remove the location'); return; }
        setData(d);
      },
    });
  };

  // ── Security actions (secret keys: IdentityKeys.tsx) ──
  const setEnforced = async (on: boolean) => {
    const apply = async () => {
      setEnforceBusy(true);
      setSecurityError(null);
      try { await putSettings({ enforced: on }); } catch (err: any) { setSecurityError(err.message); } finally { setEnforceBusy(false); }
    };
    if (!on) { await apply(); return; }
    const unverified = (data?.installations || []).filter(i => i.identifiedAt && !i.verifiedAt);
    setConfirm({
      title: 'Enforce identity verification?',
      body: (
        <div className="flex flex-col gap-3">
          <p>Once this is on, logged-in users whose <code className="font-mono text-[13px]">user_hash</code> is missing or wrong can’t start conversations. Anonymous visitors are not affected.</p>
          <p>Make sure every site and app where you pass <code className="font-mono text-[13px]">user_id</code> already sends a valid <code className="font-mono text-[13px]">user_hash</code> computed with your identity secret.</p>
          {unverified.length > 0 && (
            <div className="p-3 rounded-lg bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-200 text-[13px]">
              Recently sending unverified users: {unverified.map(i => i.host).join(', ')}
            </div>
          )}
        </div>
      ),
      confirmLabel: 'Turn on',
      action: apply,
    });
  };

  const saveDomains = async (list: string[]) => {
    setDomainBusy(true);
    setDomainError(null);
    try {
      await putSettings({ allowedDomains: list });
      return true;
    } catch (err: any) {
      setDomainError(err.message);
      return false;
    } finally {
      setDomainBusy(false);
    }
  };
  const addDomain = async () => {
    const v = domainInput.trim();
    if (!v || !data) return;
    if (await saveDomains([...data.allowedDomains, v])) setDomainInput('');
  };

  const runConfirm = async () => {
    if (!confirm) return;
    setConfirmBusy(true);
    try { await confirm.action(); } finally { setConfirmBusy(false); setConfirm(null); }
  };

  const websites = (data?.installations || []).filter(i => i.kind !== 'mobile');
  const mobiles = (data?.installations || []).filter(i => i.kind === 'mobile');
  const hostedUrl = data
    ? `${origin}/messenger/${encodeURIComponent(data.appId)}?mode=fullscreen&platform=${mobilePlatform}&app=${encodeURIComponent(bundleId.trim() || 'com.example.app')}`
    : '';

  // ── Overview ──────────────────────────────────────────────────────────────
  const installationsTable = (list: MessengerInstallation[], kind: 'website' | 'mobile') => (
    <div className="overflow-x-auto">
      <table className="w-full text-[14px]">
        <thead>
          <tr className="text-left text-[13px] text-muted border-b border-line">
            <th className="font-medium py-2.5 pr-4">{kind === 'website' ? 'Website name' : 'App'}</th>
            <th className="font-medium py-2.5 pr-4">Messenger</th>
            <th className="font-medium py-2.5 pr-4">Customer data</th>
            <th className="font-medium py-2.5 pr-4">Last seen</th>
            <th className="py-2.5" />
          </tr>
        </thead>
        <tbody>
          {list.map(inst => (
            <tr key={inst.id} className="border-b border-line last:border-0">
              <td className="py-3 pr-4 max-w-[260px]">
                <p className="text-ink font-medium truncate" title={inst.host}>{inst.host}</p>
                {inst.lastUrl && <p className="text-[12px] text-faint truncate" title={inst.lastUrl}>{inst.lastUrl}</p>}
              </td>
              <td className="py-3 pr-4 whitespace-nowrap">
                {isLive(inst) ? <StatusDot tone="green">Live</StatusDot> : <StatusDot tone="gray">Inactive</StatusDot>}
              </td>
              <td className="py-3 pr-4 whitespace-nowrap"><CustomerDataStatus inst={inst} /></td>
              <td className="py-3 pr-4 whitespace-nowrap text-muted" title={new Date(inst.lastSeenAt).toLocaleString()}>{relativeTime(inst.lastSeenAt)}</td>
              <td className="py-3">
                <div className="flex items-center justify-end gap-1.5">
                  {!inst.verifiedAt && (
                    <button type="button" onClick={kind === 'mobile' ? () => onTabChange('mobile') : goInstallIdentity} className="ic-btn-outline ic-btn-sm whitespace-nowrap">
                      Connect customer data
                    </button>
                  )}
                  {isAdmin && (
                    <div className="relative" data-popover>
                      <button type="button" className="ic-icon-btn-ghost" title="More" onClick={e => {
                        const r = e.currentTarget.getBoundingClientRect();
                        const up = r.bottom + 80 > window.innerHeight;
                        setMenuPos({ position: 'fixed', right: window.innerWidth - r.right, ...(up ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }) });
                        setMenuFor(m => (m === inst.id ? null : inst.id));
                      }}>
                        <MoreHorizontal className="w-4 h-4" />
                      </button>
                      {menuFor === inst.id && (
                        <div className="ic-menu z-50" style={menuPos}>
                          <button type="button" className="ic-menu-item text-red-600 dark:text-red-400" onClick={() => removeLocation(inst)}>
                            <Trash2 className="w-4 h-4" /> Remove location
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  const renderOverview = () => data && (
    <div className="flex flex-col gap-8 max-w-5xl">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="ic-card p-5 flex items-start gap-4">
          <div className="ic-tile-icon bg-pink-200/70 text-pink-900 dark:bg-pink-400/20 dark:text-pink-200"><Inbox className="w-5 h-5" /></div>
          <div className="min-w-0">
            <p className="text-[15px] font-medium text-ink">Conversations that come in through Messenger arrive in your Inbox</p>
            <button type="button" onClick={() => onTabChange('install')} className="ic-link text-[14px] mt-1">Install the Messenger</button>
          </div>
        </div>
        <div className="ic-card p-5 flex items-start gap-4">
          <div className="ic-tile-icon bg-violet-200/70 text-violet-900 dark:bg-violet-400/20 dark:text-violet-200"><Palette className="w-5 h-5" /></div>
          <div className="min-w-0">
            <p className="text-[15px] font-medium text-ink">Make it look like your brand — name, color, greeting and launcher</p>
            <button type="button" onClick={() => onTabChange('widget')} className="ic-link text-[14px] mt-1">Customize the widget</button>
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-4">
        <h3 className="ic-section-title">Installation locations</h3>
        {overviewError && <ErrorBox>{overviewError}</ErrorBox>}

        <div className="ic-card p-6 flex flex-col gap-4">
          <div className="flex items-center gap-2.5">
            <Globe className="w-[18px] h-[18px] text-muted" />
            <p className="text-[15px] font-semibold text-ink flex-1">Website</p>
            {websites.length > 0 && <span className="ic-badge">{websites.length}</span>}
          </div>
          {websites.length === 0 ? (
            <div className="flex flex-col items-start gap-3 py-2">
              <p className="text-[14px] text-muted">No websites yet — the Messenger appears here automatically the first time it loads on your site.</p>
              <button type="button" onClick={() => onTabChange('install')} className="ic-btn-primary">Install on your website</button>
            </div>
          ) : installationsTable(websites, 'website')}
          {websites.length > 0 && (
            <button type="button" onClick={() => onTabChange('install')} className="ic-add-link self-start text-[14px]">
              <Plus className="w-4 h-4" /> Add another location
            </button>
          )}
        </div>

        <div className="ic-card p-6 flex flex-col gap-4">
          <div className="flex items-center gap-2.5">
            <Smartphone className="w-[18px] h-[18px] text-muted" />
            <p className="text-[15px] font-semibold text-ink flex-1">Mobile app</p>
            {mobiles.length > 0 && <span className="ic-badge">{mobiles.length}</span>}
          </div>
          {mobiles.length === 0 ? (
            <div className="flex flex-col items-start gap-3 py-2">
              <p className="text-[14px] text-muted">Install Messenger in your iOS, Android, or React Native app.</p>
              <button type="button" onClick={() => onTabChange('mobile')} className="ic-btn-primary">Install on mobile app</button>
            </div>
          ) : installationsTable(mobiles, 'mobile')}
          {mobiles.length > 0 && (
            <button type="button" onClick={() => onTabChange('mobile')} className="ic-add-link self-start text-[14px]">
              <Plus className="w-4 h-4" /> Add another app
            </button>
          )}
        </div>

        <div className="relative self-start" data-popover>
          <button
            type="button"
            onClick={() => setRemoveHelpOpen(o => !o)}
            className="text-[13px] text-muted underline decoration-dotted underline-offset-4 hover:text-ink"
          >
            Need to remove Messenger?
          </button>
          {removeHelpOpen && (
            <div className="absolute left-0 bottom-8 w-[360px] bg-surface rounded-xl shadow-pop border border-line p-4 z-40 text-[13px] text-muted leading-relaxed flex flex-col gap-2">
              <p className="text-[14px] font-semibold text-ink">Removing the Messenger</p>
              <p>Delete the Messenger <code className="font-mono">&lt;script&gt;</code> tag (or the framework code) from your site, or remove the WebView from your app. The location turns “Inactive” after 7 days.</p>
              <p>
                To block it immediately, add your allowed domains in{' '}
                <button type="button" className="ic-link" onClick={() => { setRemoveHelpOpen(false); onTabChange('security'); }}>Security</button>
                {' '}— the Messenger won’t load on any other site.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );

  // ── Widget ────────────────────────────────────────────────────────────────
  const renderWidget = () => (
    <div className="flex gap-8">
      <div className="flex-1 flex flex-col gap-4 max-w-3xl min-w-0">
        {fromLocal && appearanceDirty && (
          <div className="p-3 rounded-lg bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-200 text-[13px] flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-[1px]" />
            <span>We filled in the look you set up earlier in this browser. Click <b>Save and set live</b> to apply it everywhere the Messenger is installed.</span>
          </div>
        )}
        {saveError && <ErrorBox>{saveError}</ErrorBox>}

        <Segmented
          options={[{ id: 'content', label: 'Content' }, { id: 'appearance', label: 'Appearance' }]}
          value={widgetSub}
          onChange={setWidgetSub}
        />
        {widgetSub === 'content' && <>
        <SettingsFormSection title="Brand identity" description="The name, greeting and welcome message customers see when they open the Messenger.">
          <div>
            <label className="ic-label" htmlFor="msg-brand">Brand name</label>
            <input
              id="msg-brand"
              value={draft.brandName}
              maxLength={60}
              disabled={!isAdmin}
              onChange={e => setA('brandName', e.target.value)}
              className="ic-input"
              placeholder={workspaceName ? `Use workspace customer-facing name (${workspaceName})` : 'Use workspace customer-facing name'}
            />
            <p className="ic-help">Leave empty to use the customer-facing name from General settings.</p>
          </div>
          <div>
            <label className="ic-label" htmlFor="msg-welcome">Welcome message</label>
            <textarea
              id="msg-welcome"
              value={draft.welcome}
              maxLength={200}
              disabled={!isAdmin}
              onChange={e => setA('welcome', e.target.value)}
              rows={3}
              className="ic-textarea"
              placeholder="e.g. Ask us anything, or share your feedback."
            />
          </div>
        </SettingsFormSection>

        <LookCard title="Home screen" description="What customers see first, and in which order." open={!!openCards.home} onToggle={() => setOpenCards(o => ({ ...o, home: !o.home }))}>
          <div>
            <p className="ic-label">Cards</p>
            <div className="flex flex-col rounded-lg border border-line divide-y divide-line">
              {allCards.map(c => {
                const on = cardsOn.includes(c);
                const i = cardsOn.indexOf(c);
                return (
                  <div key={c} className="flex items-center gap-3 px-3 h-11">
                    <Toggle checked={on} disabled={!isAdmin} onChange={() => toggleCard(c)} />
                    <span className={`flex-1 text-[14px] ${on ? 'text-ink' : 'text-muted'}`}>{({ issues: 'Known issues', start: 'Start a conversation', tickets: 'Your tickets', help: 'Search for help', recent: 'Recent conversations', links: 'Quick links' } as Record<string, string>)[c]}</span>
                    {on && <>
                      <button type="button" aria-label="Move up" disabled={!isAdmin || i === 0} onClick={() => moveCard(c, -1)} className="p-1 rounded text-muted hover:text-ink disabled:opacity-30"><ChevronUp className="w-4 h-4" /></button>
                      <button type="button" aria-label="Move down" disabled={!isAdmin || i === cardsOn.length - 1} onClick={() => moveCard(c, 1)} className="p-1 rounded text-muted hover:text-ink disabled:opacity-30"><ChevronDown className="w-4 h-4" /></button>
                    </>}
                  </div>
                );
              })}
            </div>
            <p className="ic-help">Cards only show when they have something in them (e.g. Your tickets needs a ticket).</p>
          </div>
          <div className="flex items-start gap-3">
            <Toggle checked={home.showHeading !== false} disabled={!isAdmin} onChange={v => setHome({ showHeading: v })} />
            <div>
              <p className="text-[14px] font-medium text-ink">Show the heading</p>
              <p className="ic-help">The chat icon and “Hello there!” above the welcome message. The welcome message is set under Brand identity (leave it empty to hide it).</p>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="ic-label" htmlFor="msg-heading">Heading</label>
              <input id="msg-heading" value={home.heading || ''} maxLength={60} disabled={!isAdmin || home.showHeading === false} onChange={e => setHome({ heading: e.target.value })} className="ic-input" placeholder="Hello there!" />
            </div>
            <div>
              <label className="ic-label" htmlFor="msg-start">Button text</label>
              <input id="msg-start" value={home.startLabel || ''} maxLength={40} disabled={!isAdmin} onChange={e => setHome({ startLabel: e.target.value })} className="ic-input" placeholder="Start a New Chat" />
            </div>
          </div>
          <div>
            <label className="ic-label" htmlFor="msg-subheading">Second line</label>
            <input id="msg-subheading" value={home.subheading || ''} maxLength={60} disabled={!isAdmin || home.showHeading === false} onChange={e => setHome({ subheading: e.target.value })} className="ic-input" placeholder="How can we help?" />
            <p className="ic-help">Shown under the heading. The iOS and Android SDKs show “How can we help?” when it’s empty.</p>
          </div>
          <div className="flex items-start gap-3">
            <Toggle checked={!!home.greetUser} disabled={!isAdmin || home.showHeading === false} onChange={v => setHome({ greetUser: v })} />
            <div>
              <p className="text-[14px] font-medium text-ink">Greet signed-in users by name</p>
              <p className="ic-help">“Hi Priya 👋” instead of the heading, for users your app signs in. In the iOS and Android SDKs, also for visitors who gave their name in the chat flow’s details form.</p>
            </div>
          </div>
          <div>
            <p className="ic-label">Quick links</p>
            <div className="flex flex-col gap-2">
              {(home.links || []).map((l, i) => (
                <div key={i} className="flex gap-2">
                  <input value={l.label} maxLength={40} disabled={!isAdmin} aria-label="Link label" placeholder="Track my order" className="ic-input w-40"
                    onChange={e => setHome({ links: (home.links || []).map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} />
                  <input value={l.url} maxLength={500} disabled={!isAdmin} aria-label="Link address" placeholder="https://yourcompany.com/orders" className="ic-input flex-1"
                    onChange={e => setHome({ links: (home.links || []).map((x, j) => (j === i ? { ...x, url: e.target.value } : x)) })} />
                  <button type="button" aria-label="Remove link" disabled={!isAdmin} onClick={() => setHome({ links: (home.links || []).filter((_, j) => j !== i) })} className="p-2 text-muted hover:text-ink"><Trash2 className="w-4 h-4" /></button>
                </div>
              ))}
              {(home.links || []).length < 5 && (
                <button type="button" disabled={!isAdmin} className="ic-btn-outline ic-btn-sm self-start"
                  onClick={() => setHome({ links: [...(home.links || []), { label: '', url: '' }], cards: cardsOn.includes('links') ? cardsOn : [...cardsOn, 'links'] })}>
                  <Plus className="w-3.5 h-3.5" /> Add a link
                </button>
              )}
            </div>
            <p className="ic-help">Up to 5. They open in a new tab.</p>
          </div>
        </LookCard>

        <LookCard title="Chat header" description="The line under the name at the top of a chat, on the website and in the iOS and Android apps." open={!!openCards.chatHeader} onToggle={() => setOpenCards(o => ({ ...o, chatHeader: !o.chatHeader }))}>
          <p className="ic-help -mt-1">Each line has its own switch. Leave a text empty to use the built-in wording, which is translated with the rest of the Messenger.</p>
          {CHAT_HEADER_ROWS.map(row => {
            const cur = draft.chatHeader?.[row.key];
            const eff = effectiveHeader?.[row.key];
            const show = cur?.show ?? eff?.show ?? row.defaultShow;
            const text = cur?.text ?? eff?.text ?? '';
            const setLine = (patch: { show?: boolean; text?: string; replyTime?: boolean; handBack?: number }) =>
              setDraft(d => ({ ...d, chatHeader: { ...(d.chatHeader || {}), [row.key]: { show, text, ...(row.key === 'waiting' ? { replyTime: (d.chatHeader?.waiting?.replyTime ?? effectiveHeader?.waiting?.replyTime ?? true) } : {}), ...(d.chatHeader?.[row.key] || {}), ...patch } } }));
            const replyTime = row.key === 'waiting' ? (draft.chatHeader?.waiting?.replyTime ?? effectiveHeader?.waiting?.replyTime ?? true) : false;
            return (
              <div key={row.key} className="border-t border-line pt-3">
                <div className="flex items-start gap-3">
                  <Toggle checked={show} disabled={!isAdmin} onChange={v => setLine({ show: v })} />
                  <div className="min-w-0 flex-1">
                    <p className="text-[14px] font-medium text-ink">{row.n} · {row.title}</p>
                    <p className="ic-help">{row.help}</p>
                    {show && <>
                      {row.key === 'waiting' && (
                        <label className="flex items-center gap-2 mt-2 text-[13px] text-ink">
                          <input type="checkbox" checked={replyTime} disabled={!isAdmin} onChange={e => setLine({ replyTime: e.target.checked })} />
                          Show the expected reply time from Office hours instead (“We usually reply in a few minutes”)
                        </label>
                      )}
                      {!(row.key === 'waiting' && replyTime) && (
                        <input
                          aria-label={`${row.title} text`}
                          value={text}
                          maxLength={80}
                          disabled={!isAdmin}
                          onChange={e => setLine({ text: e.target.value })}
                          className="ic-input mt-2"
                          placeholder={row.placeholder}
                        />
                      )}
                      {row.key === 'lastSeen' && (
                        <label className="block mt-2 text-[13px] text-ink">
                          When the teammate has been offline for
                          <select
                            className="ic-input inline-block w-auto mx-1.5 py-1"
                            value={draft.chatHeader?.lastSeen?.handBack ?? (effectiveHeader as any)?.lastSeen?.handBack ?? 30}
                            disabled={!isAdmin}
                            onChange={e => setLine({ handBack: Number(e.target.value) })}
                          >
                            <option value={30}>30 minutes</option>
                            <option value={60}>1 hour</option>
                            <option value={120}>2 hours</option>
                            <option value={0}>never</option>
                          </select>
                          , show your company and line 4 (or 5 outside office hours) instead.
                        </label>
                      )}
                      {row.key === 'waiting' && replyTime && <p className="ic-help">Your own text is used when no reply time is set in Office hours: {text || row.placeholder}</p>}
                    </>}
                  </div>
                </div>
              </div>
            );
          })}
        </LookCard>

        <LookCard title="Conversation" description="What customers can do inside a conversation." open={!!openCards.conv} onToggle={() => setOpenCards(o => ({ ...o, conv: !o.conv }))}>
          <div className="flex items-start gap-3">
            <Toggle checked={conv.allowNewWhileOpen !== false} disabled={!isAdmin} onChange={v => setConv({ allowNewWhileOpen: v })} />
            <div>
              <p className="text-[14px] font-medium text-ink">Allow a new conversation while one is open</p>
              <p className="ic-help">Off: the button becomes “Continue the conversation” until the open one is resolved.</p>
              {conv.allowNewWhileOpen !== false && (
                <label className="ic-help mt-2 flex items-center gap-2">
                  Open chats per customer, at most
                  <select className="ic-input w-auto py-1" disabled={!isAdmin} value={conv.maxOpen || 0}
                    onChange={e => setConv({ maxOpen: Number(e.target.value) || undefined })}>
                    <option value={0}>no limit</option>
                    {[2, 3, 5, 10].map(n => <option key={n} value={n}>{n}</option>)}
                  </select>
                </label>
              )}
              <p className="ic-help">Stops one person flooding the inbox. At the limit, a new message goes into their latest open chat instead (website, iOS and Android). Tickets don’t count.</p>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <Toggle checked={!!(conv.messageLimit?.perMinute || conv.messageLimit?.perHour)} disabled={!isAdmin}
              onChange={v => setConv({ messageLimit: v ? { perMinute: 10, perHour: 100 } : undefined })} />
            <div>
              <p className="text-[14px] font-medium text-ink">Limit how fast one customer can send messages</p>
              {!!(conv.messageLimit?.perMinute || conv.messageLimit?.perHour) && (
                <div className="ic-help mt-2 flex flex-wrap items-center gap-2">
                  At most
                  <select className="ic-input w-auto py-1" disabled={!isAdmin} value={conv.messageLimit?.perMinute || 0}
                    onChange={e => setConv({ messageLimit: { ...conv.messageLimit, perMinute: Number(e.target.value) || undefined } })}>
                    <option value={0}>any number</option>
                    {[5, 10, 20, 30].map(n => <option key={n} value={n}>{n}</option>)}
                  </select>
                  a minute and
                  <select className="ic-input w-auto py-1" disabled={!isAdmin} value={conv.messageLimit?.perHour || 0}
                    onChange={e => setConv({ messageLimit: { ...conv.messageLimit, perHour: Number(e.target.value) || undefined } })}>
                    <option value={0}>any number</option>
                    {[50, 100, 200, 500].map(n => <option key={n} value={n}>{n}</option>)}
                  </select>
                  an hour
                </div>
              )}
              <p className="ic-help">Over the limit, the customer sees “You’re sending messages too fast” until they wait a moment (website, iOS and Android). Teammates are never limited.</p>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <Toggle checked={!!conv.newChatsPerDay} disabled={!isAdmin}
              onChange={v => setConv({ newChatsPerDay: v ? 20 : undefined })} />
            <div>
              <p className="text-[14px] font-medium text-ink">Limit new conversations from one internet address</p>
              {!!conv.newChatsPerDay && (
                <label className="ic-help mt-2 flex flex-wrap items-center gap-2">
                  At most
                  <select className="ic-input w-auto py-1" disabled={!isAdmin} value={conv.newChatsPerDay}
                    onChange={e => setConv({ newChatsPerDay: Number(e.target.value) })}>
                    {[...new Set([3, 5, 10, 20, 50, 100, conv.newChatsPerDay])].sort((a, b) => a - b).map(n => <option key={n} value={n}>{n}</option>)}
                  </select>
                  new conversations a day
                </label>
              )}
              <p className="ic-help">Stops someone who reinstalls your app or clears their browser to start chat after chat. Over the limit they see “You’ve started a lot of conversations today” and can still write in their existing chats. Signed-in users of your app and teammates are never limited. People on the same mobile network or office Wi‑Fi can share one address, so keep the number generous.</p>
              {seenAddress && (seenAddress.usable
                ? <p className="ic-help">The server sees your address as <span className="font-mono">{seenAddress.address}</span>. If that isn’t your real internet address, ask your tech team to pass visitors’ addresses through before you turn this on.</p>
                : <p className="ic-help text-amber-700 dark:text-amber-300">The server sees a private address for you (<span className="font-mono">{seenAddress.address}</span>), so it can’t tell visitors apart and this limit won’t apply. Ask your tech team to pass visitors’ real addresses through to the server.</p>)}
            </div>
          </div>
          {wsSwitches && <>
            <div className="flex items-start gap-3">
              <Toggle checked={wsSwitches.csatEnabled} disabled={!isAdmin || wsSwitchBusy} onChange={v => setWsSwitch('csatEnabled', v)} />
              <div>
                <p className="text-[14px] font-medium text-ink">Ask for a rating when a conversation is resolved</p>
                <p className="ic-help">Same switch as in General settings. Changes right away.</p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <Toggle checked={wsSwitches.showAttribution} disabled={!isAdmin || wsSwitchBusy} onChange={v => setWsSwitch('showAttribution', v)} />
              <div>
                <p className="text-[14px] font-medium text-ink">Show “Powered by Chai Shots”</p>
                <p className="ic-help">Same switch as in General settings. Changes right away.</p>
              </div>
            </div>
          </>}
          <p className="text-[13px] text-muted">File uploads and the mic button are set in <button type="button" className="ic-link" onClick={() => onTabChange('security')}>Security › Attachments</button>.</p>
        </LookCard>

        <LookCard title="Where and when it shows" description="Pages, people, hours and devices. Only on websites — your mobile apps always show it." open={!!openCards.vis} onToggle={() => setOpenCards(o => ({ ...o, vis: !o.vis }))}>
          <div>
            <p className="ic-label">Pages</p>
            <Segmented options={[{ id: 'all', label: 'All pages' }, { id: 'only', label: 'Only on' }, { id: 'except', label: 'All except' }]} value={vis.pages || 'all'} disabled={!isAdmin} onChange={v => setVis({ pages: v })} />
            {vis.pages && vis.pages !== 'all' && (
              <>
                <textarea rows={3} disabled={!isAdmin} className="ic-textarea mt-2" placeholder={'/help\ncheckout'}
                  value={(vis.patterns || []).join('\n')} onChange={e => setVis({ patterns: e.target.value.split('\n') })} aria-label="Page addresses" />
                <p className="ic-help">One per line. A page matches when its address contains the text, e.g. <code className="font-mono">/checkout</code>.</p>
              </>
            )}
          </div>
          <div>
            <p className="ic-label">People</p>
            <Segmented options={[{ id: 'everyone', label: 'Everyone' }, { id: 'users', label: 'Signed-in users' }, { id: 'visitors', label: 'Visitors only' }]} value={vis.audience || 'everyone'} disabled={!isAdmin} onChange={v => setVis({ audience: v })} />
          </div>
          <div>
            <p className="ic-label">Hours</p>
            <Segmented options={[{ id: 'always', label: 'Always' }, { id: 'office', label: 'Office hours only' }, { id: 'office-launcher', label: 'Hide launcher after hours' }]} value={vis.schedule || 'always'} disabled={!isAdmin} onChange={v => setVis({ schedule: v })} />
            <p className="ic-help">Uses Office hours. Customers with an open conversation can always get back to it.</p>
          </div>
          <div>
            <p className="ic-label">Devices</p>
            <Segmented options={[{ id: 'all', label: 'All' }, { id: 'desktop', label: 'Desktop only' }, { id: 'mobile', label: 'Phones only' }]} value={vis.devices || 'all'} disabled={!isAdmin} onChange={v => setVis({ devices: v })} />
          </div>
        </LookCard>
        </>}
        {widgetSub === 'appearance' && <>
        <LookCard title="Import your style" description="Pull your brand colour and logo from your website." open={!!openCards.import} onToggle={() => setOpenCards(o => ({ ...o, import: !o.import }))}>
          <div className="flex gap-2">
            <input
              value={importUrl}
              onChange={e => setImportUrl(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') importStyle(); }}
              disabled={!isAdmin || importBusy}
              className="ic-input flex-1"
              placeholder="https://yourcompany.com"
              aria-label="Your website address"
            />
            <button type="button" onClick={importStyle} disabled={!isAdmin || importBusy || !importUrl.trim()} className="ic-btn-outline shrink-0">
              {importBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wand2 className="w-4 h-4" />} Import
            </button>
          </div>
          {importNote && (
            <div className={`text-[13px] ${importNote.ok ? 'text-emerald-700 dark:text-emerald-300' : 'text-amber-700 dark:text-amber-300'}`}>
              {importNote.text}
              {importNote.ok && (importNote.colors?.length || 0) > 1 && (
                <div className="flex items-center gap-2 mt-2 text-muted">Other colours from your site:
                  {importNote.colors!.slice(1).map(col => (
                    <button key={col} type="button" onClick={() => setA('themeColor', col)} title={col} className="w-6 h-6 rounded-full border border-line" style={{ background: col }} />
                  ))}
                </div>
              )}
            </div>
          )}
        </LookCard>

        <LookCard title="Theme & branding" description="Colours, light or dark, header and logo." open={!!openCards.theme} onToggle={() => setOpenCards(o => ({ ...o, theme: !o.theme }))}>
          <div>
            <p className="ic-label">Colour scheme</p>
            <Segmented
              options={[{ id: 'system', label: 'Match system' }, { id: 'light', label: 'Light' }, { id: 'dark', label: 'Dark' }]}
              value={draft.colorScheme || 'light'}
              disabled={!isAdmin}
              onChange={v => { setA('colorScheme', v); setPreviewDark(null); }}
            />
            <p className="ic-help">Match system follows each visitor’s device setting.</p>
          </div>
          <div>
            <p className="ic-label">{draft.colorScheme === 'light' || !draft.colorScheme ? 'Primary colour' : 'Primary colour (light)'}</p>
            <ColorPicker value={draft.themeColor} disabled={!isAdmin} onChange={v => setA('themeColor', v || draft.themeColor)} />
            <p className="ic-help">Your messages, buttons and links.</p>
          </div>
          <div>
            <p className="ic-label">Header colour</p>
            <ColorPicker value={draft.homeColor || ''} allowEmpty="Same as primary" disabled={!isAdmin} onChange={v => setA('homeColor', v)} />
            <p className="ic-help">The website header on the home screen and in chats, and the top of the home screen in iOS and Android, e.g. black with a yellow primary colour. Header, Direction and Gradient blends into below shape it on the website.</p>
          </div>
          {draft.colorScheme && draft.colorScheme !== 'light' && (
            <div>
              <p className="ic-label">Primary colour (dark)</p>
              <ColorPicker value={draft.themeColorDark || ''} allowEmpty="Same as light" disabled={!isAdmin} onChange={v => setA('themeColorDark', v)} />
            </div>
          )}
          <div className="flex flex-wrap gap-6">
            <div>
              <p className="ic-label">Header</p>
              <Segmented options={[{ id: 'gradient', label: 'Gradient' }, { id: 'solid', label: 'Solid' }]} value={draft.headerStyle || 'gradient'} disabled={!isAdmin} onChange={v => setA('headerStyle', v)} />
            </div>
            {(draft.headerStyle || 'gradient') === 'gradient' && (
              <div>
                <p className="ic-label">Direction</p>
                <Segmented options={[{ id: '135', label: 'Diagonal' }, { id: '90', label: 'Across' }, { id: '180', label: 'Down' }]}
                  value={String(draft.headerGradient?.angle || 135)} disabled={!isAdmin}
                  onChange={v => setA('headerGradient', { ...(draft.headerGradient || {}), angle: Number(v) })} />
              </div>
            )}
            <div>
              <p className="ic-label">Corners</p>
              <Segmented options={[{ id: 'rounded', label: 'Rounded' }, { id: 'soft', label: 'Soft' }, { id: 'square', label: 'Square' }]} value={draft.corners || 'rounded'} disabled={!isAdmin} onChange={v => setA('corners', v)} />
            </div>
          </div>
          {(draft.headerStyle || 'gradient') === 'gradient' && (
            <div>
              <p className="ic-label">Gradient blends into</p>
              <ColorPicker value={draft.headerGradient?.to || ''} allowEmpty="Automatic" disabled={!isAdmin}
                onChange={v => setA('headerGradient', { ...(draft.headerGradient || {}), to: v || undefined })} />
              <p className="ic-help">Automatic is a soft shade of your primary colour (today’s look). Pick a second colour for a two-colour header.</p>
            </div>
          )}
          <LogoField label="Header logo" help="Shown next to your brand name. PNG, JPG, GIF or WebP, up to 1 MB." url={draft.logoUrl} busy={uploading === 'logoUrl'} disabled={!isAdmin} onPick={f => uploadLogo('logoUrl', f)} onClear={() => setA('logoUrl', '')} />
          <div>
            <p className="ic-label">Logo in the iOS and Android apps</p>
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Logo in the iOS and Android apps">
              {([['left', 'Top left'], ['center', 'Top centre'], ['greeting', 'Above the greeting'], ['hidden', 'Hidden']] as const).map(([v, label]) => (
                <button key={v} type="button" role="radio" aria-checked={(draft.home?.logo || 'left') === v} disabled={!isAdmin} onClick={() => setHome({ logo: v })}
                  className={`h-8 px-3 rounded-lg border text-[13px] font-medium ${(draft.home?.logo || 'left') === v ? 'border-ink bg-ink text-on-ink' : 'border-line text-ink hover:bg-hover'} disabled:opacity-50`}>
                  {label}
                </button>
              ))}
            </div>
            <p className="ic-help">Where the header logo goes on the app’s Messenger home. “Above the greeting” shows it larger, next to the text. {draft.logoUrl ? '' : 'Upload a header logo above first.'}</p>
            <p className="ic-label mt-4">Logo size in the apps</p>
            <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="Logo size in the apps">
              {([['small', 'Small'], ['medium', 'Medium'], ['large', 'Large'], ['custom', 'Custom']] as const).map(([v, label]) => (
                <button key={v} type="button" role="radio" aria-checked={(draft.home?.logoSize || 'medium') === v} disabled={!isAdmin || draft.home?.logo === 'hidden'}
                  onClick={() => setHome(v === 'custom' ? { logoSize: v, logoHeight: draft.home?.logoHeight || (draft.home?.logo === 'greeting' ? 48 : 32) } : { logoSize: v })}
                  className={`h-8 px-3 rounded-lg border text-[13px] font-medium ${(draft.home?.logoSize || 'medium') === v ? 'border-ink bg-ink text-on-ink' : 'border-line text-ink hover:bg-hover'} disabled:opacity-50`}>
                  {label}
                </button>
              ))}
              {draft.home?.logoSize === 'custom' && (
                <label className="flex items-center gap-1.5 text-[13px] text-muted">
                  <input type="number" min={16} max={96} value={draft.home?.logoHeight ?? 32} disabled={!isAdmin || draft.home?.logo === 'hidden'} aria-label="Logo height in pixels"
                    onChange={e => setHome({ logoHeight: Math.min(96, Math.max(16, Number(e.target.value) || 16)) })} className="ic-input w-20 h-8" />
                  px high
                </label>
              )}
            </div>
            <p className="ic-help">Medium is 32 px at the top and 48 px above the greeting; Small and Large scale both. Custom sets the exact height (16–96 px) wherever the logo is.</p>
          </div>
        </LookCard>

        <LookCard title="Font" description="The typeface used inside the Messenger." open={!!openCards.font} onToggle={() => setOpenCards(o => ({ ...o, font: !o.font }))}>
          <select value={draft.font || 'system'} disabled={!isAdmin} onChange={e => setA('font', e.target.value as any)} className="ic-input max-w-xs" aria-label="Font">
            {MESSENGER_FONTS.map(f => <option key={f.id} value={f.id}>{f.label}</option>)}
          </select>
          <p className="text-[15px] text-ink" style={{ fontFamily: fontFamily(draft.font) }}>The quick brown fox jumps over the lazy dog.</p>
        </LookCard>

        <LookCard title="Teammate avatars" description="The faces shown in the Messenger header." open={!!openCards.avatars} onToggle={() => setOpenCards(o => ({ ...o, avatars: !o.avatars }))}>
          <Segmented
            options={[{ id: 'online', label: 'Who’s online' }, { id: 'chosen', label: 'Choose teammates' }, { id: 'none', label: 'None' }]}
            value={draft.avatars?.mode || 'online'}
            disabled={!isAdmin}
            onChange={v => setA('avatars', v === 'chosen' ? { mode: 'chosen', ids: draft.avatars?.ids?.length ? draft.avatars.ids : teammates.slice(0, 1).map(t => t.id) } : { mode: v })}
          />
          <p className="ic-help -mt-2">
            {draft.avatars?.mode === 'none' ? 'No faces are shown. “Rishi is online” still shows when someone is available.'
              : draft.avatars?.mode === 'chosen' ? 'Always shows these teammates (up to 3), online or not.'
              : 'Shows up to 3 teammates who are online and not away (today’s behaviour).'}
          </p>
          {draft.avatars?.mode === 'chosen' && (
            <div className="flex flex-wrap gap-2">
              {teammates.map(t => {
                const ids = draft.avatars?.ids || [];
                const on = ids.includes(t.id);
                const full = !on && ids.length >= 3;
                return (
                  <button key={t.id} type="button" disabled={!isAdmin || full}
                    onClick={() => setA('avatars', { mode: 'chosen', ids: on ? ids.filter(i => i !== t.id) : [...ids, t.id] })}
                    className={`h-8 pl-1 pr-3 rounded-full border text-[13px] flex items-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed ${on ? 'border-ink text-ink bg-subtle' : 'border-line text-muted hover:text-ink'}`}>
                    {t.avatar ? <img src={t.avatar} alt="" className="w-6 h-6 rounded-full object-cover" />
                      : <span className="w-6 h-6 rounded-full bg-subtle text-[10px] font-semibold flex items-center justify-center uppercase">{t.name.charAt(0)}</span>}
                    {t.name} {on && <Check className="w-3.5 h-3.5" />}
                  </button>
                );
              })}
              {!(draft.avatars?.ids || []).length && <p className="text-[13px] text-amber-700 dark:text-amber-300">Choose at least one teammate.</p>}
            </div>
          )}
        </LookCard>

        <LookCard title="Launcher" description="The button that opens the Messenger on your site." open={!!openCards.launcher} onToggle={() => setOpenCards(o => ({ ...o, launcher: !o.launcher }))}>
          <div className="flex items-start gap-3">
            <Toggle checked={draft.showLauncher} disabled={!isAdmin} onChange={v => setA('showLauncher', v)} />
            <div>
              <p className="text-[14px] font-medium text-ink">Show the launcher</p>
              <p className="ic-help">Turn off to open the Messenger from your own button with <code className="font-mono">ChaiShots('show')</code></p>
            </div>
          </div>
          {draft.showLauncher && <>
          <div className="flex flex-wrap gap-6">
            <div>
              <p className="ic-label">Position</p>
              <Segmented options={[{ id: 'right', label: 'Right' }, { id: 'left', label: 'Left' }]} value={draft.launcherPosition} disabled={!isAdmin} onChange={v => setA('launcherPosition', v)} />
            </div>
            <div>
              <p className="ic-label">Size</p>
              <Segmented options={[{ id: 'standard', label: 'Standard' }, { id: 'small', label: 'Small' }]} value={draft.launcherSize || 'standard'} disabled={!isAdmin} onChange={v => setA('launcherSize', v)} />
            </div>
          </div>
          <div>
            <p className="ic-label">Icon</p>
            <div className="flex gap-2">
              {LAUNCHER_ICONS.map(({ id, label, Icon }) => (
                <button key={id} type="button" title={label} aria-label={label} disabled={!isAdmin || !!draft.launcherLogoUrl} onClick={() => setA('launcherIcon', id)}
                  className={`w-11 h-11 rounded-full flex items-center justify-center border disabled:opacity-40 disabled:cursor-not-allowed ${(draft.launcherIcon || 'chat') === id ? 'border-ink ring-1 ring-ink' : 'border-line hover:border-ink/30'}`}>
                  <Icon className="w-5 h-5 text-ink" />
                </button>
              ))}
            </div>
          </div>
          <LogoField label="Custom launcher image" help="Replaces the icon. A square PNG with a transparent background works best." url={draft.launcherLogoUrl} busy={uploading === 'launcherLogoUrl'} disabled={!isAdmin} onPick={f => uploadLogo('launcherLogoUrl', f)} onClear={() => setA('launcherLogoUrl', '')} />
          <div>
            <label className="ic-label" htmlFor="msg-launcher-label">Label (optional)</label>
            <input id="msg-launcher-label" value={draft.launcherLabel || ''} maxLength={30} disabled={!isAdmin} onChange={e => setA('launcherLabel', e.target.value)} className="ic-input max-w-xs" placeholder="e.g. Chat with us" />
            <p className="ic-help">Shown next to the icon. Leave empty for a round button.</p>
          </div>
          <div className="flex flex-wrap gap-6">
            {(['launcherSide', 'launcherBottom'] as const).map(k => (
              <div key={k}>
                <label className="ic-label" htmlFor={`msg-${k}`}>{k === 'launcherSide' ? 'Side spacing' : 'Bottom spacing'}</label>
                <div className="flex items-center gap-2">
                  <input id={`msg-${k}`} type="number" min={0} max={200} value={draft[k] ?? 12} disabled={!isAdmin}
                    onChange={e => setA(k, Math.max(0, Math.min(200, Math.round(Number(e.target.value) || 0))))} className="ic-input w-24" />
                  <span className="text-[13px] text-muted">px</span>
                </div>
              </div>
            ))}
          </div>
          <p className="ic-help -mt-2">Phones always use the standard bottom corner.</p>
          <div className="flex items-start gap-3">
            <Toggle checked={!!draft.unreadBadge} disabled={!isAdmin} onChange={v => setA('unreadBadge', v)} />
            <div>
              <p className="text-[14px] font-medium text-ink">Unread badge</p>
              <p className="ic-help">A red count on the launcher when your team has replied and the customer hasn’t read it.</p>
            </div>
          </div>
          </>}
        </LookCard>

        {/* Full width (not the two-column form layout), so the three choices get room side by side */}
        <div className="ic-card p-6 flex flex-col gap-4">
          <div>
            <h3 className="ic-section-title">Chat bubble colors</h3>
            <p className="text-[14px] text-muted mt-1">How bubbles look everywhere: your team's Inbox, the website Messenger and the iOS and Android apps.</p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3" role="radiogroup" aria-label="Chat bubble colors">
            {([
              { id: 'brand', label: 'Brand colour', desc: 'Your primary colour', recipient: 'bg-subtle text-ink', sender: { background: draft.themeColor, color: isLightColor(draft.themeColor) ? '#141414' : '#fff' } },
              { id: 'sky-blue', label: 'Sky blue', desc: 'Blue, soft grey replies', recipient: 'bg-subtle text-ink', sender: { background: '#0284c7', color: '#fff' } },
              { id: 'classic', label: 'Classic violet', desc: 'Violet, outlined replies', recipient: 'bg-surface border border-line text-ink', sender: { background: '#7c3aed', color: '#fff' } },
            ] as const).map(opt => {
              const on = (draft.bubbleStyle || 'brand') === opt.id;
              return (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={on}
                disabled={!isAdmin}
                onClick={() => setA('bubbleStyle', opt.id)}
                className={`flex flex-col gap-3 p-3 rounded-xl border text-left transition-colors disabled:cursor-not-allowed ${on ? 'border-ink ring-1 ring-ink' : 'border-line hover:border-ink/30'}`}
              >
                {/* A tiny conversation: the team's reply on the left, the customer's message on the right */}
                <div className="flex flex-col gap-1.5 p-3 rounded-lg bg-subtle/60 dark:bg-black/20">
                  <span className={`${opt.recipient} self-start max-w-[85%] px-2.5 py-1 rounded-2xl rounded-bl-md text-[12px] leading-snug`}>Hi! How can we help?</span>
                  <span style={opt.sender} className="self-end max-w-[85%] px-2.5 py-1 rounded-2xl rounded-br-md text-[12px] leading-snug">I have a question</span>
                </div>
                <div className="flex items-start gap-2 px-0.5">
                  <span className={`mt-0.5 w-4 h-4 shrink-0 rounded-full border-2 flex items-center justify-center ${on ? 'border-ink' : 'border-line'}`}>
                    {on && <span className="w-1.5 h-1.5 rounded-full bg-ink" />}
                  </span>
                  <span className="min-w-0">
                    <span className="text-[14px] font-medium text-ink block">{opt.label}</span>
                    <span className="text-[13px] text-muted block">{opt.desc}</span>
                  </span>
                </div>
              </button>
              );
            })}
          </div>
          <p className="text-[13px] text-muted">The customer's own messages use the bubble colour; replies use the second style.</p>
        </div>
        </>}
      </div>

      <PreviewColumn controls={<>
        <p className="text-[13px] font-medium text-muted">Live preview{appearanceDirty ? ' · unsaved changes' : ''}</p>
        <div className="flex flex-wrap items-center gap-2">
          <Segmented options={[{ id: 'web', label: 'Website' }, { id: 'app', label: 'iOS & Android' }]} value={previewPlatform} onChange={setPreviewPlatform} />
          <button type="button" title={previewIsDark ? 'Show light' : 'Show dark'} aria-label={previewIsDark ? 'Show light' : 'Show dark'}
            onClick={() => setPreviewDark(!previewIsDark)} className="w-9 h-9 rounded-full bg-subtle flex items-center justify-center text-muted hover:text-ink">
            {previewIsDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Segmented options={[{ id: 'home', label: 'Home' }, { id: 'chat', label: 'Conversation' }]} value={previewScreen} onChange={setPreviewScreen} />
          {previewScreen === 'home' && (
            <Segmented options={[{ id: 'users', label: 'Users' }, { id: 'visitors', label: 'Visitors' }]} value={previewAudience} onChange={setPreviewAudience} />
          )}
        </div>
      </>}>
        {previewPlatform === 'web'
          ? <WidgetPreview a={draft} brandName={previewName} screen={previewScreen} audience={previewAudience} dark={previewIsDark} faces={previewFaces} />
          : <AppPreview a={draft} brandName={previewName} screen={previewScreen} audience={previewAudience} dark={previewIsDark} />}
      </PreviewColumn>
    </div>
  );

  // ── Install ───────────────────────────────────────────────────────────────
  const renderInstall = () => data && (
    <div className="flex flex-col gap-4 max-w-4xl">
      <div className="ic-card p-8 flex flex-col gap-5">
        <div>
          <h3 className="ic-section-title">Install the Messenger on your website</h3>
          <p className="text-[14px] text-muted mt-1">
            Paste this just before the closing <code className="font-mono text-[13px]">&lt;/body&gt;</code> tag on every page where you want the Messenger.
            Your site shows up under Overview the first time it loads.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Segmented
            options={[{ id: 'web', label: 'Web' }, { id: 'react', label: 'React' }, { id: 'next', label: 'Next.js' }, { id: 'vue', label: 'Vue' }]}
            value={framework}
            onChange={setFramework}
          />
          <span className="text-[13px] text-muted">App ID <code className="font-mono text-ink">{data.appId}</code></span>
        </div>
        <CodeBox
          code={webSnippet(framework, data.appId, origin)}
          title={framework === 'web' ? 'HTML' : framework === 'react' ? 'ChaiShotsMessenger.jsx' : framework === 'next' ? 'app/layout.tsx' : 'App.vue'}
        />
      </div>

      <div className="ic-card p-8 flex flex-col gap-4">
        <div>
          <h3 className="ic-section-title">JavaScript API for single-page apps</h3>
          <p className="text-[14px] text-muted mt-1">
            If users log in or out without a full page load, tell the Messenger with these calls. Always call <code className="font-mono text-[13px]">shutdown</code> on
            logout so the next person on the same browser doesn’t see the previous user’s conversations.
          </p>
        </div>
        <CodeBox code={jsApiSnippet(data.appId)} title="JavaScript" />
      </div>

      <div ref={identityRef} id="messenger-identity" className="ic-card p-8 flex flex-col gap-4 scroll-mt-4">
        <div className="flex items-start gap-3">
          <div className="ic-tile-icon bg-emerald-200/70 text-emerald-900 dark:bg-emerald-400/20 dark:text-emerald-200"><ShieldCheck className="w-5 h-5" /></div>
          <div>
            <h3 className="ic-section-title">Identity verification</h3>
            <p className="text-[14px] text-muted mt-1">
              When you pass a logged-in user’s <code className="font-mono text-[13px]">user_id</code>, anyone could edit the page and pretend to be that user to read their conversations.
              Identity verification prevents this: your server signs the user id with a secret (<code className="font-mono text-[13px]">user_hash</code>), and we only trust identities that carry a valid signature.
              Compute it on your server — never in the browser or app.
            </p>
          </div>
        </div>
        <Segmented
          options={[{ id: 'node', label: 'Node.js' }, { id: 'python', label: 'Python' }, { id: 'php', label: 'PHP' }, { id: 'ruby', label: 'Ruby' }]}
          value={serverLang}
          onChange={setServerLang}
        />
        <CodeBox code={serverSnippet(serverLang)} title="Server" />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[14px]">
          <span className="text-muted">Enforcement:</span>
          {data.identityVerification.enforced
            ? <StatusDot tone="green">On — unverified logged-in users are blocked</StatusDot>
            : <StatusDot tone="gray">Off — unverified users can still chat</StatusDot>}
          <button type="button" onClick={() => onTabChange('security')} className="ic-link">
            {isAdmin ? 'Get your secret and manage enforcement in Security' : 'View in Security'}
          </button>
        </div>
      </div>
    </div>
  );

  // ── Mobile ────────────────────────────────────────────────────────────────
  const nativeIosSnippet = `// Package: File › Add Package Dependencies… (the HelpDesk iOS SDK, sdk/ios)
import HelpDesk

// At launch
HelpDesk.setup(appId: "${data?.appId || 'YOUR_APP_ID'}", server: URL(string: "${BACKEND_URL}")!)

// After your user signs in (user_hash comes from your server)
HelpDesk.loginUser(HelpDeskUser(userId: user.id, email: user.email, name: user.name, userHash: userHash))

// Open the Messenger
HelpDesk.present()

// Push notifications (AppDelegate)
func application(_ app: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken token: Data) {
    HelpDesk.setDeviceToken(token)
}
// When a notification is tapped
if HelpDesk.isHelpDeskPush(userInfo) { HelpDesk.handlePush(userInfo) }

// Sign out
HelpDesk.logout()`;

  const nativeAndroidSnippet = `import com.helpdesk.sdk.HelpDesk
import com.helpdesk.sdk.HelpDeskUser

// Application.onCreate
HelpDesk.setup(this, appId = "${data?.appId || 'YOUR_APP_ID'}", server = "${BACKEND_URL}")

// After your user signs in (userHash comes from your server)
HelpDesk.loginUser(HelpDeskUser(userId = user.id, email = user.email, name = user.name, userHash = userHash))

// Open the Messenger
HelpDesk.present(context)

// Push notifications (your FirebaseMessagingService)
override fun onNewToken(token: String) = HelpDesk.setPushToken(token)
// When a notification is tapped (intent extras from FCM)
HelpDesk.handlePush(this, extrasAsMap)

// Sign out
HelpDesk.logout()`;

  const renderMobile = () => data && (
    <div className="flex flex-col gap-4 max-w-4xl">
      <div className="ic-card p-8 flex flex-col gap-4">
        <div>
          <h3 className="ic-section-title">Native iOS SDK <span className="ic-badge ml-1 align-middle">Recommended</span></h3>
          <p className="text-[14px] text-muted mt-1 leading-relaxed">
            A native SwiftUI Messenger for iOS 16+: home, conversations, chat flow, tickets, help center, ratings and push notifications,
            in your Messenger colours. Add the Swift package, then:
          </p>
        </div>
        <CodeBox code={nativeIosSnippet} title="AppDelegate.swift" />
      </div>

      <MobilePushCard isAdmin={isAdmin} />

      <div className="ic-card p-8 flex flex-col gap-4">
        <div>
          <h3 className="ic-section-title">Native Android SDK <span className="ic-badge ml-1 align-middle">Recommended</span></h3>
          <p className="text-[14px] text-muted mt-1 leading-relaxed">
            The same Messenger for Android 7+ (Kotlin, Jetpack Compose): home, conversations, chat flow, tickets, help center, ratings and push notifications.
            Add the <code className="font-mono text-[13px]">helpdesk</code> library (sdk/android), then:
          </p>
        </div>
        <CodeBox code={nativeAndroidSnippet} title="MyApplication.kt" />
      </div>

      <AndroidPushCard isAdmin={isAdmin} />

      <div className="ic-card p-8 flex flex-col gap-5">
        <div>
          <h3 className="ic-section-title">Or: the web Messenger in a WebView</h3>
          <p className="text-[14px] text-muted mt-1">
            For React Native or a quick start, open the hosted Messenger page in a WebView. Your app appears under Overview the first time it loads, named by its bundle id.
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-[180px_minmax(0,1fr)] gap-3">
          <div>
            <label className="ic-label" htmlFor="msg-platform">Platform</label>
            <select id="msg-platform" className="ic-select" value={mobilePlatform} onChange={e => setMobilePlatform(e.target.value as MobilePlatform)}>
              <option value="ios">iOS</option>
              <option value="android">Android</option>
              <option value="react-native">React Native</option>
            </select>
          </div>
          <div>
            <label className="ic-label" htmlFor="msg-bundle">Bundle / application id</label>
            <input id="msg-bundle" className="ic-input" value={bundleId} onChange={e => setBundleId(e.target.value)} placeholder="com.example.app" />
          </div>
        </div>
        <div>
          <p className="ic-label">Messenger URL</p>
          <div className="flex items-stretch gap-2">
            <code className="flex-1 min-w-0 h-10 flex items-center text-[13px] font-mono text-ink bg-subtle border border-line rounded-lg px-3 overflow-x-auto whitespace-nowrap">{hostedUrl}</code>
            <CopyButton text={hostedUrl} className="h-10" />
          </div>
          <p className="ic-help mt-1.5">
            For logged-in users, add their identity in the URL fragment so it never reaches server logs:{' '}
            <code className="font-mono break-all">#user_id=123&amp;name=Asha&amp;email=asha%40example.com&amp;user_hash=…</code> (URL-encoded).
            Fetch <code className="font-mono">user_hash</code> from your backend — never compute it in the app, or the secret would ship inside it.
          </p>
        </div>
      </div>

      <div className="ic-card p-8 flex flex-col gap-4">
        <h3 className="ic-section-title">Code</h3>
        <Segmented
          options={[{ id: 'ios', label: 'iOS (Swift)' }, { id: 'android', label: 'Android (Kotlin)' }, { id: 'react-native', label: 'React Native' }]}
          value={mobilePlatform}
          onChange={setMobilePlatform}
        />
        <CodeBox
          code={mobileSnippet(mobilePlatform, hostedUrl)}
          title={mobilePlatform === 'ios' ? 'SupportViewController.swift' : mobilePlatform === 'android' ? 'SupportActivity.kt' : 'SupportScreen.jsx'}
        />
        {mobilePlatform === 'react-native' && (
          <p className="ic-help">Requires <code className="font-mono">react-native-webview</code> and <code className="font-mono">@react-native-voice/voice</code> (<code className="font-mono">npm install react-native-webview @react-native-voice/voice</code>, then <code className="font-mono">cd ios && pod install</code>).</p>
        )}
        <div className="rounded-xl border border-line bg-subtle/60 p-4 flex flex-col gap-2 text-[13.5px] text-ink">
          <p className="font-semibold">Mic (speech to text)</p>
          <p className="text-muted leading-relaxed">
            The code above also powers the Messenger’s mic button: the app asks for microphone permission, listens with the
            phone’s own speech recognition and puts the words in the message box. Without it, the mic is hidden in your app.
            Add these permissions:
          </p>
          {mobilePlatform === 'ios' && (
            <ul className="list-disc pl-5 text-muted leading-relaxed">
              <li><span className="text-ink">Info.plist</span>: <code className="font-mono">NSMicrophoneUsageDescription</code> and <code className="font-mono">NSSpeechRecognitionUsageDescription</code> (e.g. “To type your support message by voice”).</li>
              <li>iOS 15 or later.</li>
            </ul>
          )}
          {mobilePlatform === 'android' && (
            <ul className="list-disc pl-5 text-muted leading-relaxed">
              <li><span className="text-ink">AndroidManifest.xml</span>: <code className="font-mono">{'<uses-permission android:name="android.permission.RECORD_AUDIO"/>'}</code></li>
              <li>and, inside <code className="font-mono">{'<manifest>'}</code>: <code className="font-mono break-all">{'<queries><intent><action android:name="android.speech.RecognitionService"/></intent></queries>'}</code> (Android 11+ needs it to find the speech service).</li>
              <li>The activity extends <code className="font-mono">AppCompatActivity</code> (androidx).</li>
            </ul>
          )}
          {mobilePlatform === 'react-native' && (
            <ul className="list-disc pl-5 text-muted leading-relaxed">
              <li><span className="text-ink">iOS Info.plist</span>: <code className="font-mono">NSMicrophoneUsageDescription</code> and <code className="font-mono">NSSpeechRecognitionUsageDescription</code>.</li>
              <li><span className="text-ink">Android</span>: <code className="font-mono">{'<uses-permission android:name="android.permission.RECORD_AUDIO"/>'}</code> and <code className="font-mono break-all">{'<queries><intent><action android:name="android.speech.RecognitionService"/></intent></queries>'}</code> in AndroidManifest.xml.</li>
              <li>Keep <code className="font-mono">&amp;native_mic=1</code> on the Messenger URL: it tells the Messenger your app handles the mic.</li>
            </ul>
          )}
        </div>
        <p className="ic-help">
          Compute <code className="font-mono">user_hash</code> on your server with the snippets under{' '}
          <button type="button" className="ic-link" onClick={goInstallIdentity}>Install › Identity verification</button>.
        </p>
      </div>
    </div>
  );

  // ── Security ──────────────────────────────────────────────────────────────
  const renderSecurity = () => data && (
    <div className="flex flex-col gap-4 max-w-5xl">
      {securityError && <ErrorBox>{securityError}</ErrorBox>}
      <div className="ic-card p-8 flex flex-col gap-5">
        <div>
          <h3 className="ic-section-title">Messenger security</h3>
          <p className="text-[14px] text-muted mt-1 leading-relaxed">Stops others from pretending to be your signed-in users and reading their conversations. We strongly recommend enforcing it on every platform.</p>
        </div>
        <PlatformCards enforced={data.identityVerification.enforced} installations={data.installations} />
        <IdentityKeys isAdmin={isAdmin} />
      </div>

      <SettingsFormSection
        title="Identity verification"
        description={<>Your server signs each logged-in user’s id with this secret to create their <code className="font-mono text-[13px]">user_hash</code>. Keep it on your server only. <button type="button" className="ic-link" onClick={goInstallIdentity}>See the code</button></>}
      >
        <div className="flex items-start gap-3 pt-1">
          <Toggle checked={data.identityVerification.enforced} disabled={!isAdmin || enforceBusy} onChange={setEnforced} />
          <div>
            <p className="text-[14px] font-medium text-ink">Enforce identity verification</p>
            <p className="ic-help">Logged-in users without a valid user_hash can't start conversations. Anonymous visitors are not affected.</p>
          </div>
        </div>
      </SettingsFormSection>

      <SettingsFormSection
        title="Your user database"
        description="For signed-in users, take the phone number, name and email from your own MongoDB, looked up by their user id. Only users verified with user_hash are looked up. Set up on the server (USER_DIRECTORY_* settings, see DEPLOY.md)."
      >
        {data.userDirectory?.enabled ? (
          <div className="flex flex-col gap-1.5 text-[14px]">
            <span className="inline-flex items-center gap-2 text-emerald-700 dark:text-emerald-300 font-medium"><span className="w-2 h-2 rounded-full bg-emerald-500" /> Connected</span>
            <span className="text-muted">Collection <code className="font-mono text-[13px] text-ink">{data.userDirectory.collection}</code>, matched on <code className="font-mono text-[13px] text-ink">{data.userDirectory.idField}</code></span>
            <span className="text-muted">Phone <code className="font-mono text-[13px] text-ink">{data.userDirectory.phoneField}</code> · Name <code className="font-mono text-[13px] text-ink">{data.userDirectory.nameField}</code> · Email <code className="font-mono text-[13px] text-ink">{data.userDirectory.emailField}</code></span>
            {!data.identityVerification.enforced && <span className="text-amber-700 dark:text-amber-300">Identity verification is off, so nothing is looked up yet. Turn it on above.</span>}
          </div>
        ) : (
          <p className="text-[14px] text-muted">Not connected. Signed-in users’ details come from what your page passes to the Messenger.</p>
        )}
      </SettingsFormSection>

      <SettingsFormSection
        title="Allowed domains"
        description="Only load the Messenger on these websites. Changes apply immediately."
      >
        {data.allowedDomains.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {data.allowedDomains.map(d => (
              <span key={d} className="inline-flex items-center gap-1 h-8 pl-3 pr-1 rounded-full border border-line bg-surface text-[14px] text-ink">
                <code className="font-mono text-[13px]">{d}</code>
                {isAdmin && (
                  <button
                    type="button"
                    title={`Remove ${d}`}
                    disabled={domainBusy}
                    onClick={() => saveDomains(data.allowedDomains.filter(x => x !== d))}
                    className="w-6 h-6 rounded-full inline-flex items-center justify-center text-muted hover:text-ink hover:bg-subtle disabled:opacity-50"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </span>
            ))}
          </div>
        ) : (
          <p className="text-[14px] text-muted">Any website can load the Messenger.</p>
        )}
        {isAdmin && (
          <form className="flex items-stretch gap-2" onSubmit={e => { e.preventDefault(); addDomain(); }}>
            <input
              id="msg-domain"
              className="ic-input flex-1"
              value={domainInput}
              onChange={e => { setDomainInput(e.target.value); setDomainError(null); }}
              placeholder="shop.com, *.shop.com, localhost:3000 or https://shop.com"
            />
            <button type="submit" disabled={!domainInput.trim() || domainBusy} className="ic-btn-primary h-10 disabled:opacity-40 disabled:pointer-events-none">
              {domainBusy ? 'Saving…' : 'Add'}
            </button>
          </form>
        )}
        {domainError && <ErrorBox>{domainError}</ErrorBox>}
        <p className="ic-help">Leave empty to allow the Messenger on any website. The dashboard preview is always allowed.</p>
      </SettingsFormSection>
    </div>
  );

  if (embedded) {
    return (
      <>
        {!isAdmin && <p className="ic-help mb-4">Only admins can change these settings. You’re viewing them read-only.</p>}
        {loading && <p className="text-[14px] text-muted">Loading…</p>}
        {loadError && <ErrorBox>{loadError}</ErrorBox>}
        {data && renderSecurity()}
        <Modal isOpen={!!confirm} onClose={() => !confirmBusy && setConfirm(null)} title={confirm?.title} size="sm">
          {confirm && (
            <div className="flex flex-col gap-5">
              <div className="text-[14px] text-muted leading-relaxed">{confirm.body}</div>
              <div className="flex justify-end gap-2">
                <button type="button" className="ic-btn-secondary" disabled={confirmBusy} onClick={() => setConfirm(null)}>Cancel</button>
                <button type="button" className={`${confirm.danger ? 'ic-btn-danger' : 'ic-btn-primary'} disabled:opacity-50`} disabled={confirmBusy} onClick={runConfirm}>
                  {confirmBusy ? 'Working…' : confirm.confirmLabel}
                </button>
              </div>
            </div>
          )}
        </Modal>
      </>
    );
  }

  return (
    <>
      <SettingsPageHeader title="Messenger Live Chat" onBack={onBack}>
        {savedFlash && (
          <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-emerald-700 dark:text-emerald-300">
            <Check className="w-4 h-4" /> Live
          </span>
        )}
        {isAdmin ? (
          <button
            type="button"
            onClick={saveAppearance}
            disabled={!appearanceDirty || saving || loading}
            className="ic-btn-primary disabled:opacity-40 disabled:pointer-events-none"
            title={appearanceDirty ? 'Save the widget changes and apply them everywhere' : 'No unsaved widget changes'}
          >
            {saving ? 'Saving…' : 'Save and set live'}
          </button>
        ) : (
          <span className="ic-badge">View only</span>
        )}
      </SettingsPageHeader>

      <div className="ic-tabs pt-4 px-8 shrink-0">
        {TABS.map(t => (
          <button key={t.id} type="button" onClick={() => onTabChange(t.id)} className={`ic-tab ${tab === t.id ? 'ic-tab-active' : ''}`}>
            {t.label}{t.id === 'widget' && appearanceDirty ? ' •' : ''}
          </button>
        ))}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-8">
        {!isAdmin && <p className="ic-help mb-4">Only admins can change Messenger settings. You’re viewing them read-only.</p>}
        {loading && <p className="text-[14px] text-muted">Loading…</p>}
        {loadError && <ErrorBox>{loadError}</ErrorBox>}
        {data && (
          <>
            {tab === 'overview' && renderOverview()}
            {tab === 'widget' && renderWidget()}
            {tab === 'install' && renderInstall()}
            {tab === 'mobile' && renderMobile()}
          </>
        )}
      </div>

      <Modal isOpen={!!confirm} onClose={() => !confirmBusy && setConfirm(null)} title={confirm?.title} size="sm">
        {confirm && (
          <div className="flex flex-col gap-5">
            <div className="text-[14px] text-muted leading-relaxed">{confirm.body}</div>
            <div className="flex justify-end gap-2">
              <button type="button" className="ic-btn-secondary" disabled={confirmBusy} onClick={() => setConfirm(null)}>Cancel</button>
              <button type="button" className={`${confirm.danger ? 'ic-btn-danger' : 'ic-btn-primary'} disabled:opacity-50`} disabled={confirmBusy} onClick={runConfirm}>
                {confirmBusy ? 'Working…' : confirm.confirmLabel}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
