import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { useSocket } from '../../context/SocketContext';
import { Message, Conversation, Attachment, CustomerSession, MessengerAppearance, MessengerHomeCard } from '../../../../../shared/src/types';
import { MessageSquare, X, Paperclip, ExternalLink, Mic, ArrowLeft, ArrowUp, CheckCheck, ChevronRight, Ticket, AlertTriangle, BookOpen } from 'lucide-react';
import { MessengerTextProvider, useMessengerStrings } from './messengerText';
import { MESSENGER_STRINGS, MessengerStringKey, fillString } from '../../../../../shared/src/messengerStrings';
import TimeHover from '../ui/TimeHover';
import { useDictation, dictationSupported } from '../../lib/dictation';
import { MessengerGifPicker } from './MessengerGifPicker';
import CsatCard from './CsatCard';
import { createPortal } from 'react-dom';
import { HelpCenter, HelpHomeCard, ArticleSuggestions, HelpView } from './HelpCenter';
import { shortAgo } from '../../lib/timeAgo';
import { API_URL } from '../../lib/config';

/** What the customer sees: no internal notes or team events, but customer-facing state lines ("Ticket resolved"). */
const CUSTOMER_SYSTEM_TYPES = ['customer_event', 'csat_request'];
const customerVisible = (m: Message) => !m.isInternalNote && (m.sender?.type !== 'system' || CUSTOMER_SYSTEM_TYPES.includes(m.metadata?.type));
import { motion, AnimatePresence } from 'framer-motion';
import { CORNER_RADIUS, DEFAULT_HOME_CARDS, fontFamily, headerBackground, launcherIcon, loadFont, usePrefersDark } from '../../lib/messengerLook';
import { RichText } from '../../lib/richText';
import SurveyCard, { SurveyMessage } from './SurveyCard';
import { ChecklistCard, ChecklistMessage, ChecklistView } from './Checklist';
import { TicketForm, MessengerTicketType, TicketFormValues } from './TicketForm';
import { LiveChatFlow, FlowQuestionCard, FlowChips, flowButtons, FlowAction, fillDetails } from './chatFlowUi';

const BACKEND_URL = API_URL;

/** Where the Messenger runs: the demo page in this app, inside the iframe on a customer's site, or a mobile WebView. */
export type MessengerMode = 'demo' | 'embedded' | 'fullscreen';

/** Who the visitor is on the host site/app (set by the host via ChaiShotsSettings / boot). */
type Identity = { userId?: string; name?: string; email?: string; phone?: string; userHash?: string };

/** localStorage, namespaced per app id when embedded so different sites/apps never share visitors. */
function makeStore(prefix: string) {
  return {
    get: (k: string) => { try { return localStorage.getItem(prefix + k); } catch { return null; } },
    set: (k: string, v: string) => { try { localStorage.setItem(prefix + k, v); } catch { /* storage blocked */ } },
    remove: (k: string) => { try { localStorage.removeItem(prefix + k); } catch { /* ignore */ } },
  };
}

/** Identity handed to the Messenger: demo page uses window.HelpDesk; mobile WebViews use the URL #fragment. */
function initialIdentity(mode: MessengerMode): Identity {
  if (mode === 'fullscreen') {
    const h = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    return { userId: h.get('user_id') || undefined, name: h.get('name') || undefined, email: h.get('email') || undefined, phone: h.get('phone') || undefined, userHash: h.get('user_hash') || undefined };
  }
  if (mode === 'demo') {
    const cfg = (window as any).HelpDesk || {};
    return { userId: cfg.userId ? String(cfg.userId) : undefined, name: cfg.userName, email: cfg.userEmail, phone: cfg.userPhone, userHash: cfg.userHash };
  }
  return {}; // embedded: arrives from the host page via postMessage
}

/** Map the host's settings object ({ user_id, name, email, phone, user_hash }) to an Identity. */
function identityFromSettings(st: any): Identity {
  if (!st || typeof st !== 'object') return {};
  const str = (v: any) => (v === undefined || v === null || v === '' ? undefined : String(v).slice(0, 300));
  return { userId: str(st.user_id), name: str(st.name), email: str(st.email), phone: str(st.phone), userHash: str(st.user_hash) };
}

/** Read widget settings from localStorage, with fallback defaults */
function getStoredSettings() {
  try {
    const raw = localStorage.getItem('widget_settings');
    if (raw) return JSON.parse(raw);
  } catch {}
  return {
    themeColor: '#8B5CF6',
    brandName: 'Chai Shots',
    greeting: 'We reply in a few minutes',
    welcome: 'Ask us anything, or share your feedback.',
    darkTheme: false,
  };
}

const REPLY_TIME_KEY: Record<string, MessengerStringKey> = { asap: 'replyAsap', minutes: 'replyMinutes', hours: 'replyHours', day: 'replyDay' };

/** What the customer sees for a ticket's state. */
const TICKET_STATE: Record<string, { key: MessengerStringKey; cls: string }> = {
  submitted: { key: 'stateSubmitted', cls: 'bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300' },
  open: { key: 'stateInProgress', cls: 'bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300' },
  waiting: { key: 'stateWaiting', cls: 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300' },
  resolved: { key: 'stateResolved', cls: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300' },
  closed: { key: 'stateResolved', cls: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300' },
};

type Availability = {
  replyTime: string | null; isOpenNow: boolean; nextOpenAt?: string;
  name?: string; showAttribution?: boolean; attributionText?: string;
  onlineAgents?: { id: string; name: string; avatar?: string }[];
  headerAvatars?: { id: string; name: string; avatar?: string }[]; // Settings › Widget › Teammate avatars
  messenger?: Partial<MessengerAppearance>;
  inputs?: { files: boolean; mic: boolean; gifs?: boolean }; // Settings › Security › Attachments
  chatFlow?: LiveChatFlow | null;   // Settings › Chat flow (published), null when off
  // Settings › Messenger › Chat header, filled in by the server (key = translation of the owner's own text)
  chatHeader?: Record<string, { show: boolean; text: string; key?: string; replyTime?: boolean; handBack?: number }>;
  teammates?: Record<string, { online: boolean; lastSeen?: string }>; // for "Active now" / "Active 15m ago"
};

/** 15m, 2h, 3d */
function agoShort(ms: number) {
  const min = Math.max(1, Math.floor(ms / 60000));
  if (min < 60) return `${min}m`;
  const h = Math.floor(min / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

/** "in 25 minutes", "at 9:00 AM", "tomorrow at 9:00 AM", "on Monday at 9:00 AM" */
function describeBack(iso?: string): string {
  if (!iso) return 'soon';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return 'soon';
  const diffMin = Math.round((d.getTime() - Date.now()) / 60000);
  if (diffMin <= 1) return 'in a moment';
  if (diffMin < 60) return `in ${diffMin} minutes`;
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const today = new Date();
  const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
  if (d.toDateString() === today.toDateString()) return `at ${time}`;
  if (d.toDateString() === tomorrow.toDateString()) return `tomorrow at ${time}`;
  if (diffMin < 7 * 24 * 60) return `on ${d.toLocaleDateString([], { weekday: 'long' })} at ${time}`;
  return `on ${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} at ${time}`;
}


/** Message body: **bold**, *italic*, `code`, safe links */
const formatMarkdown = (text: string) => (
  <RichText
    text={text}
    className="leading-relaxed whitespace-pre-wrap"
    codeClass="bg-black/10 px-1 rounded text-[0.85em]"
    linkClass="underline opacity-90"
  />
);

export const MessengerWidget: React.FC<{ appId?: string; mode?: MessengerMode }> = ({ appId = 'default_workspace', mode = 'demo' }) => {
  const embedded = mode === 'embedded';
  const fullscreen = mode === 'fullscreen';
  const store = useMemo(() => makeStore(mode === 'demo' ? '' : `cs_${appId}_`), [mode, appId]);
  const [identity, setIdentity] = useState<Identity>(() => initialIdentity(mode));
  const [serverKnown, setServerKnown] = useState<string[]>([]); // e.g. ['phone'] when your user database had it
  const [booted, setBooted] = useState(mode !== 'embedded'); // embedded waits for the host page
  const [blocked, setBlocked] = useState(false);             // not allowed on this domain
  const [resetNonce, setResetNonce] = useState(0);           // bumps on shutdown (logout)
  const parentOriginRef = useRef<string | null>(null);
  const [isOpen, setIsOpen] = useState(fullscreen);
  const [activeTab, setActiveTab] = useState<'home' | 'chat' | 'all' | 'help' | 'tickets' | 'ticketForm'>('home');
  const [helpView, setHelpView] = useState<HelpView>({ kind: 'home' });
  const openHelp = (v: HelpView) => { setHelpView(v); setActiveTab('help'); };
  // Proactive messages (Settings › Proactive messages): a chat message popping up from the launcher, or a page banner
  type Outbound = { id: string; kind: 'chat' | 'banner' | 'carousel' | 'survey'; body: string; link?: { label: string; url: string }; bannerStyle: 'info' | 'promo'; sender: { name: string; avatar?: string } | null };
  const [outboundChat, setOutboundChat] = useState<Outbound | null>(null);     // preview above the launcher
  const [pendingOutbound, setPendingOutbound] = useState<Outbound | null>(null); // opened: the reply starts a conversation
  const [banner, setBanner] = useState<Outbound | null>(null);
  const [survey, setSurvey] = useState<SurveyMessage | null>(null); // pops up from the launcher
  const surveyAnswered = useRef(false);
  const [checklist, setChecklist] = useState<ChecklistMessage | null>(null); // on the home screen until done or hidden
  const [checklistOpen, setChecklistOpen] = useState(false);
  const [outboundTick, setOutboundTick] = useState(0); // fetch again (an event may have ticked off a task)
  const trackEventRef = useRef<(name: string) => void>(() => {});
  const surveySend = useRef<Promise<unknown>>(Promise.resolve());
  const [hostUrl, setHostUrl] = useState('');
  const [workspaceTried, setWorkspaceTried] = useState(false); // the public workspace answered (or failed) once
  const [guestId, setGuestId] = useState('');
  // Every request names the app (workspace) and, once known, this visitor's User id — the server only
  // returns a conversation to the customer it belongs to.
  const guestIdRef = useRef('');
  useEffect(() => { guestIdRef.current = guestId; }, [guestId]);
  // Settings › Brands: which brand this Messenger is for, from boot's brand_id or the website it's on
  // (a ?brand= link to the hosted Messenger works too). The server falls back to the default brand.
  const brandRef = useRef<{ id: string; host: string }>({ id: new URLSearchParams(window.location.search).get('brand') || '', host: '' });
  const [brandKey, setBrandKey] = useState('');
  const setBrand = (next: { id?: string; host?: string }) => {
    brandRef.current = { id: next.id ?? brandRef.current.id, host: next.host ?? brandRef.current.host };
    setBrandKey(`${brandRef.current.id}|${brandRef.current.host}`);
  };
  const api = useCallback((path: string, init: RequestInit = {}) => fetch(`${BACKEND_URL}${path}`, {
    ...init,
    headers: {
      ...((init.headers as Record<string, string>) || {}),
      'X-Workspace-Id': appId,
      ...(guestIdRef.current ? { 'X-Customer-Id': guestIdRef.current } : {}),
      ...(brandRef.current.id ? { 'X-Brand-Id': brandRef.current.id } : {}),
      ...(brandRef.current.host ? { 'X-Host': brandRef.current.host } : {}),
    },
  }), [appId]);
  const [guestName, setGuestName] = useState('');
  const [localConversations, setLocalConversations] = useState<Conversation[]>([]);
  const [activeConv, setActiveConv] = useState<Conversation | null>(null);
  const [chatMessages, setChatMessages] = useState<Message[]>([]);

  const [inputText, setInputText] = useState('');
  const [sendError, setSendError] = useState<string | null>(null);
  const [isTyping, setIsTyping] = useState(false);
  const [agentTyping, setAgentTyping] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  // Files attached to the draft; sent together with the text when the customer presses Send
  const [pendingAttachments, setPendingAttachments] = useState<Attachment[]>([]);
  const [gifPicker, setGifPicker] = useState(false); // composer › GIF
  // True when the user clicked "Start New Chat" but hasn't sent a first message yet.
  // The actual ticket is created lazily on first send to avoid empty tickets.
  const [isPendingNewConv, setIsPendingNewConv] = useState(false);
  // Chat flow: the details form runs locally until it's complete, then the server takes over
  const [flowIntake, setFlowIntake] = useState<{ step: number; answers: Record<string, string | null> } | null>(null);
  const [flowBusy, setFlowBusy] = useState(false);
  const [flowError, setFlowError] = useState<string | null>(null);
  const flowBusyRef = useRef(false);                 // blocks double taps before React re-renders
  const reloadWorkspaceRef = useRef<() => void>(() => {});
  // Real geo-IP data fetched once and cached
  const [geoInfo, setGeoInfo] = useState<{
    country: string; city: string; ip: string; countryCode: string; timezone?: string;
  } | null>(null);
  // Workspace office hours / reply time (public endpoint)
  const [availability, setAvailability] = useState<Availability | null>(null);

  // ── Live theme settings (re-read whenever storage changes) ──────────────
  const [widgetSettings, setWidgetSettings] = useState(getStoredSettings);

  useEffect(() => {
    const onStorage = () => {
      setWidgetSettings(getStoredSettings());
    };
    window.addEventListener('storage', onStorage);
    // Also poll every 500ms for same-tab changes (Zustand writes to localStorage)
    const interval = setInterval(onStorage, 500);
    return () => {
      window.removeEventListener('storage', onStorage);
      clearInterval(interval);
    };
  }, []);



  const socket = useSocket();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const messagesScrollRef = useRef<HTMLDivElement>(null);
  // Composer grows with the text (up to ~6 lines), like Intercom's
  const composerRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [inputText]);
  // Re-render every minute so "5m" / "1h" message times stay current
  const [, setClock] = useState(0);
  useEffect(() => { const t = setInterval(() => setClock(n => n + 1), 60_000); return () => clearInterval(t); }, []);
  const typingTimeoutRef = useRef<any>(null);

  /** Preview text a customer may see: the last public message, never an internal note */
  const customerPreview = (c: Conversation) =>
    c.customerSnippet ?? (c.lastMessageSnippet?.startsWith('[Note]') ? '' : c.lastMessageSnippet);

  /** Parse OS name from userAgent string */
  const parseOS = (): string => {
    const ua = navigator.userAgent;
    // Windows 11 still reports "Windows NT 10", so the version can't be told apart
    if (/Windows NT 10/.test(ua)) return 'Windows';
    if (/Windows NT 6\.3/.test(ua)) return 'Windows 8.1';
    if (/Windows NT 6\.1/.test(ua)) return 'Windows 7';
    if (/Windows/.test(ua)) return 'Windows';
    // iOS/iPadOS first: their user agents also contain "like Mac OS X"
    if (/iPhone OS/.test(ua)) { const m = ua.match(/iPhone OS ([\d_]+)/); return `iOS ${m?.[1]?.replace(/_/g, '.') || ''}`; }
    if (/iPad/.test(ua)) return 'iPadOS';
    if (/Android/.test(ua)) { const m = ua.match(/Android ([\d.]+)/); return `Android ${m?.[1] || ''}`; }
    // Browsers report every recent Mac as "10.15", so the macOS version can't be known
    if (/Mac OS X/.test(ua)) return 'macOS';
    if (/Linux/.test(ua)) return 'Linux';
    return 'Unknown OS';
  };

  /** Parse short browser name from userAgent */
  const parseBrowser = (): string => {
    const ua = navigator.userAgent;
    // iOS browsers all use WebKit but identify themselves with their own tokens
    if (/CriOS\//.test(ua)) { const m = ua.match(/CriOS\/([\d.]+)/); return `Chrome ${m?.[1]?.split('.')[0] || ''}`; }
    if (/FxiOS\//.test(ua)) { const m = ua.match(/FxiOS\/([\d.]+)/); return `Firefox ${m?.[1]?.split('.')[0] || ''}`; }
    if (/EdgiOS\//.test(ua)) { const m = ua.match(/EdgiOS\/([\d.]+)/); return `Edge ${m?.[1]?.split('.')[0] || ''}`; }
    if (/Edg[A]?\//.test(ua)) { const m = ua.match(/Edg[A]?\/([\d.]+)/); return `Edge ${m?.[1]?.split('.')[0] || ''}`; }
    if (/OPR\//.test(ua)) { const m = ua.match(/OPR\/([\d.]+)/); return `Opera ${m?.[1]?.split('.')[0] || ''}`; }
    if (/Chrome\//.test(ua)) { const m = ua.match(/Chrome\/([\d.]+)/); return `Chrome ${m?.[1]?.split('.')[0] || ''}`; }
    if (/Firefox\//.test(ua)) { const m = ua.match(/Firefox\/([\d.]+)/); return `Firefox ${m?.[1]?.split('.')[0] || ''}`; }
    if (/Safari\//.test(ua)) { const m = ua.match(/Version\/([\d.]+)/); return `Safari ${m?.[1]?.split('.')[0] || ''}`; }
    return 'Unknown Browser';
  };

  /**
   * Device the message is sent from. Native apps that embed the widget in a webview can
   * set `window.HelpDesk = { platform: 'ios' | 'android', channel: 'app' }` to be explicit.
   */
  /**
   * The page of YOUR website the customer is on: the host page around the embedded Messenger. Opened on
   * its own (a test link, or inside a mobile app) there is no website page, so nothing is recorded
   * rather than the Messenger's own address.
   */
  const customerPage = (): string | undefined =>
    embedded ? hostPageRef.current?.url || undefined : fullscreen ? undefined : window.location.href;

  const getDeviceMetadata = () => {
    const ua = navigator.userAgent;
    const cfg = (window as any).HelpDesk || {};
    const isIOS = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
    const isAndroid = /Android/.test(ua);
    // In-app webviews: iOS WKWebView lacks the "Safari/" token; Android WebView adds "; wv)"
    const isWebView = isIOS ? !/Safari\//.test(ua) : isAndroid ? /; wv\)/.test(ua) : false;
    return {
      platform: cfg.platform || (isIOS ? 'ios' : isAndroid ? 'android' : 'web'),
      channel: cfg.channel || (isWebView ? 'app' : 'browser'),
      browser: parseBrowser(),
      os: isIOS && /Macintosh/.test(ua) ? 'iPadOS' : parseOS(),
      sourceUrl: customerPage(),
    };
  };

  // Initialize Guest/User
  useEffect(() => {
 
    // User id: a UUID v4 (e.g. 47f1664a-c15e-42fc-b74e-5046559f92db) for everyone, guest or logged in.
    // A logged-in user's own id (window.HelpDesk.userId) is sent separately as externalUserId, and the
    // server answers with the canonical User id for that person (same id on every device).
    if (!booted) return;
    let id = store.get('customer_guest_id') || '';
    if (!id) {
      id = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
            const r = (crypto.getRandomValues(new Uint8Array(1))[0] & 15);
            const v = c === 'x' ? r : (r & 0x3) | 0x8;
            return v.toString(16);
          });
      store.set('customer_guest_id', id);
    }
    guestIdRef.current = id;
    setGuestId(id);

    // Read or set display name
    let name = store.get('customer_guest_name') || '';
    if (identity.name) {
      name = identity.name;
      store.set('customer_guest_name', name);
    } else if (!name) {
      name = `Guest #${id.slice(-4)}`;
      store.set('customer_guest_name', name);
    }
    setGuestName(name);

    // Cache email and phone if provided by the host site/app
    if (identity.email) store.set('customer_guest_email', identity.email);
    if (identity.phone) store.set('customer_guest_phone', identity.phone);

    // Fetch geo-IP data once (cached in localStorage for 24h)
    const geoKey = 'customer_geo_info';
    const geoExpiry = 'customer_geo_expiry';
    const cachedGeo = store.get(geoKey);
    const cachedExpiry = store.get(geoExpiry);
    const now = Date.now();

    if (cachedGeo && cachedExpiry && now < parseInt(cachedExpiry)) {
      setGeoInfo(JSON.parse(cachedGeo));
    } else {
      fetch('https://ipapi.co/json/')
        .then(r => r.json())
        .then(data => {
          const geo = {
            country: data.country_name || 'Unknown',
            city: data.city || '',
            ip: data.ip || '',
            countryCode: data.country_code || '',
            timezone: data.timezone || undefined,
          };
          setGeoInfo(geo);
          store.set(geoKey, JSON.stringify(geo));
          // Cache for 24 hours
          store.set(geoExpiry, String(now + 24 * 60 * 60 * 1000));
        })
        .catch(() => {
          // Silently fall back — geo will be null
        });
    }
  }, [booted, store, identity, resetNonce]);

  // Office hours + reply time: on mount, whenever the Messenger is opened, and every 5 min while open
  useEffect(() => {
    let cancelled = false;
    const load = () => {
      reloadWorkspaceRef.current = load;
      // Public workspace info: customer-facing name, attribution, reply time, office hours, who's online
      api(`/api/workspace/public`)
        .then(r => (r.ok ? r.json() : null))
        .then(data => {
          if (!cancelled && data) setAvailability({
            replyTime: data.replyTime, isOpenNow: data.isOpenNow !== false, nextOpenAt: data.nextOpenAt,
            name: data.name, showAttribution: data.showAttribution !== false, attributionText: data.attributionText,
            onlineAgents: Array.isArray(data.onlineAgents) ? data.onlineAgents : [],
            headerAvatars: Array.isArray(data.headerAvatars) ? data.headerAvatars : undefined,
            messenger: data.messenger || undefined,
            chatFlow: data.chatFlow || null,
            inputs: data.messengerInputs || undefined,
            chatHeader: data.chatHeader || undefined,
            teammates: data.teammates || undefined,
          });
        })
        .catch(() => {})
        .finally(() => { if (!cancelled) setWorkspaceTried(true); });
    };
    load();
    const interval = isOpen ? setInterval(load, 5 * 60 * 1000) : undefined;
    socket?.on('chatflow:updated', load); // an admin published a new version of the chat flow
    socket?.on('availability:changed', load); // a teammate went Away / came back / signed in or out
    socket?.on('messenger:updated', load); // an admin saved Settings › Messenger (look, home screen)
    return () => { cancelled = true; if (interval) clearInterval(interval); socket?.off('chatflow:updated', load); socket?.off('availability:changed', load); socket?.off('messenger:updated', load); };
  }, [isOpen, api, socket, brandKey]);

  // Appearance from Settings > Messenger Live Chat (server); local dashboard settings only as a fallback
  const look = {
    themeColor: availability?.messenger?.themeColor || widgetSettings.themeColor || '#8B5CF6',
    brandName: availability?.messenger?.brandName || availability?.name || widgetSettings.brandName,
    greeting: availability?.messenger?.greeting || widgetSettings.greeting,
    welcome: availability?.messenger ? (availability.messenger.welcome ?? widgetSettings.welcome) : widgetSettings.welcome, // '' = no welcome message
    launcherPosition: (availability?.messenger?.launcherPosition || 'right') as 'left' | 'right',
    showLauncher: fullscreen ? false : availability?.messenger?.showLauncher !== false,
  };
  // Settings › Widget › Appearance (every option unset = today's look)
  const m = availability?.messenger || {};
  const prefersDark = usePrefersDark();
  const dark = m.colorScheme === 'dark' || (m.colorScheme === 'system' && prefersDark);
  const themeColor = (dark && m.themeColorDark) || look.themeColor;
  // Settings › Messenger › Header colour: the header on home and in chats (your messages and buttons keep the primary colour)
  const homeColor = m.homeColor || themeColor;
  const homeIsLight = (() => { const h = homeColor.replace('#', ''); if (h.length !== 6) return false;
    const [r, g, b] = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)); return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.7; })();
  const radius = CORNER_RADIUS[m.corners || 'rounded'];
  const LauncherIcon = launcherIcon(m.launcherIcon);
  const launcherSmall = m.launcherSize === 'small';
  const launcherLabel = (m.launcherLabel || '').trim();
  useEffect(() => { loadFont(m.font); }, [m.font]);

  // Widget › Content › Where and when (websites only; your mobile apps always show the Messenger)
  const vis = m.visibility || {};
  const hasOpenChat = localConversations.some(c => c.status !== 'resolved' && c.status !== 'closed');
  const offHours = availability ? !availability.isOpenNow : false;
  const ruleHidden = (() => {
    if (!embedded) return false;
    if (!workspaceTried) return true; // don't flash the launcher on a page where it shouldn't be
    const url = (hostUrl || '').toLowerCase();
    const patterns = (vis.patterns || []).map(p => p.toLowerCase());
    if (vis.pages === 'only' && url && !patterns.some(p => url.includes(p))) return true;
    if (vis.pages === 'except' && url && patterns.some(p => url.includes(p))) return true;
    if (vis.audience === 'users' && !identity.userId) return true;
    if (vis.audience === 'visitors' && identity.userId) return true;
    const phone = typeof window !== 'undefined' && window.screen && window.screen.width < 768;
    if (vis.devices === 'desktop' && phone) return true;
    if (vis.devices === 'mobile' && !phone) return true;
    if (vis.schedule === 'office' && offHours && !hasOpenChat && !isOpen) return true; // people mid-conversation can still get back
    return false;
  })();
  const launcherShown = look.showLauncher && !(vis.schedule === 'office-launcher' && offHours && !hasOpenChat);
  // Settings › Multilingual: the Messenger's text in the visitor's language (English until it loads)
  const strings = useMessengerStrings(api, !!availability?.messenger?.autoLanguage);
  const t = (key: MessengerStringKey, vars?: Record<string, string | number>) => fillString(strings?.[key] || MESSENGER_STRINGS[key], vars);
  const welcomeText = look.welcome ? (strings?.welcome || look.welcome) : '';
  // Widget › Content › Home: which cards, in which order, and their wording
  const homeCards: MessengerHomeCard[] = (m.home?.cards || DEFAULT_HOME_CARDS);
  const firstName = (identity.name || '').trim().split(/\s+/)[0];
  const homeHeading = m.home?.greetUser && identity.userId && firstName ? t('hiUser', { name: firstName }) : (m.home?.heading || t('hello'));
  // Open tracker issues with a public notice ("We're aware of…"), shown on the home screen
  const [knownIssues, setKnownIssues] = useState<{ id: string; notice: string; updatedAt: string }[]>([]);
  useEffect(() => {
    if (!isOpen) return;
    api('/api/messenger/known-issues').then(r => (r.ok ? r.json() : [])).then(l => setKnownIssues(Array.isArray(l) ? l : [])).catch(() => {});
  }, [isOpen, api]);
  // Settings › Ticket types the customer can submit as a form
  const [ticketTypes, setTicketTypes] = useState<MessengerTicketType[]>([]);
  const [ticketFormType, setTicketFormType] = useState<MessengerTicketType | null>(null);
  useEffect(() => {
    if (!isOpen) return;
    api('/api/messenger/ticket-types').then(r => (r.ok ? r.json() : [])).then(l => setTicketTypes(Array.isArray(l) ? l : [])).catch(() => {});
  }, [isOpen, api]);
  const openTicketForm = (type: MessengerTicketType) => { setTicketFormType(type); setActiveTab('ticketForm'); };
  // AI Agent buttons: it helped (resolve) / it didn't / talk to a person (both hand over to the team)
  const [aiBusy, setAiBusy] = useState(false);
  const sendAiFeedback = async (action: 'helpful' | 'not_helpful' | 'human') => {
    if (!activeConv) return;
    setAiBusy(true);
    try {
      const res = await api('/api/messenger/ai-feedback', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ conversationId: activeConv.id, action }) });
      if (res.ok) { const c = await res.json(); setActiveConv(c); setLocalConversations(prev => prev.map(x => (x.id === c.id ? c : x))); }
    } catch { /* offline: the buttons stay */ }
    setAiBusy(false);
  };
  // "Updated 5m" — or "Just now" for anything this minute
  const updatedText = (iso?: string) => (shortAgo(iso) === 'Now' ? t('justNow') : t('updated', { time: shortAgo(iso) }));
  const ticketPill = (c: Conversation) => {
    const st = TICKET_STATE[c.ticketSubmitted && c.status === 'open' ? 'submitted' : c.status] || TICKET_STATE.open;
    return <span className={`text-[10.5px] font-semibold px-2 py-0.5 rounded-full shrink-0 ${st.cls}`}>{t(st.key)}</span>;
  };
  /** "Submit a ticket" choices (Settings › Ticket types the customer can submit). */
  const renderTicketTypeButtons = () => ticketTypes.length === 0 ? null : (
    <div className="flex flex-col gap-2.5 text-left">
      <span className="px-1 text-xs font-bold text-slate-400 uppercase tracking-wider">{t('submitTicket')}</span>
      <div className="flex flex-col rounded-2xl border border-slate-200/70 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden divide-y divide-slate-100 dark:divide-slate-800">
        {ticketTypes.map(type => (
          <button key={type.id} type="button" onClick={() => openTicketForm(type)}
            className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors">
            <span className="w-8 h-8 shrink-0 rounded-lg flex items-center justify-center text-base" style={{ background: `${themeColor}1a`, color: themeColor }}>{type.emoji || '🎫'}</span>
            <span className="flex-1 min-w-0">
              <span className="block text-sm font-semibold text-slate-800 dark:text-slate-100 truncate">{type.name}</span>
              {type.description && <span className="block text-xs text-slate-500 dark:text-slate-400 truncate">{type.description}</span>}
            </span>
            <span aria-hidden className="text-slate-400">›</span>
          </button>
        ))}
      </div>
    </div>
  );

  const renderTicketRow = (c: Conversation) => (
    <button
      key={c.id}
      onClick={() => { setActiveConv(c); setActiveTab('chat'); }}
      className="w-full px-4 py-3 flex items-center gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors"
    >
      <span className="w-9 h-9 rounded-full flex items-center justify-center shrink-0" style={{ background: `${themeColor}18`, color: themeColor }}>
        <Ticket className="w-4 h-4" />
      </span>
      <span className="flex-1 min-w-0">
        <span className={`block text-sm truncate ${c.unreadCountCustomer > 0 ? 'font-semibold text-slate-900 dark:text-white' : 'text-slate-800 dark:text-slate-200'}`}>
          {c.title || customerPreview(c) || t('ticket')}
        </span>
        <span className="block text-xs text-slate-400 truncate">{c.ticketNumber} · {updatedText(c.updatedAt || c.createdAt)}</span>
      </span>
      {ticketPill(c)}
    </button>
  );
  const renderConvRow = (c: Conversation) => c.kind === 'ticket' ? renderTicketRow(c) : (
    <button
      key={c.id}
      onClick={() => { setActiveConv(c); setActiveTab('chat'); }}
      className="w-full px-4 py-3 flex items-center gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors"
    >
      <span className="w-9 h-9 rounded-full flex items-center justify-center shrink-0" style={{ background: `${themeColor}18`, color: themeColor }}>
        <MessageSquare className="w-4 h-4" />
      </span>
      <span className="flex-1 min-w-0">
        <span className={`block text-sm truncate ${c.unreadCountCustomer > 0 ? 'font-semibold text-slate-900 dark:text-white' : 'text-slate-800 dark:text-slate-200'}`}>
          {customerPreview(c) || t('openConversation')}
        </span>
        <span className="block text-xs text-slate-400 truncate">
          {c.ticketNumber} · {shortAgo(c.updatedAt || c.createdAt)}{c.status === 'resolved' || c.status === 'closed' ? ` · ${t('stateResolved')}` : ''}
        </span>
      </span>
      {c.unreadCountCustomer > 0 ? (
        <span className="text-white font-bold text-[10px] min-w-5 h-5 px-1 rounded-full flex items-center justify-center shrink-0" style={{ background: themeColor }}>
          {c.unreadCountCustomer}
        </span>
      ) : (
        <ChevronRight className="w-4 h-4 text-slate-300 shrink-0" />
      )}
    </button>
  );

  // ── Host page <-> Messenger (embedded in an iframe by messenger.js) ─────
  const postToHost = useCallback((msg: any) => {
    if (!embedded || window.parent === window) return;
    window.parent.postMessage({ source: 'chai-shots', ...msg }, parentOriginRef.current || '*');
  }, [embedded]);

  const resetVisitor = useCallback(() => {
    // ChaiShots('shutdown'): forget this visitor (e.g. on logout) and start fresh as a new lead
    const id = store.get('customer_guest_id');
    if (id) store.remove(`guest_conv_ids_${id}`);
    ['customer_guest_id', 'customer_guest_name', 'customer_guest_email', 'customer_guest_phone'].forEach(k => store.remove(k));
    guestIdRef.current = '';
    setGuestId('');
    setLocalConversations([]);
    setActiveConv(null);
    setChatMessages([]);
    setIsOpen(false);
    setResetNonce(n => n + 1);
  }, [store]);

  useEffect(() => {
    if (!embedded) return;
    const onMessage = (e: MessageEvent) => {
      if (e.source !== window.parent || !e.data || e.data.source !== 'chai-shots-host') return;
      const { type, settings, page } = e.data;
      if (type === 'boot') {
        parentOriginRef.current = e.origin; // the browser guarantees this is the real host site
        hostPageRef.current = { host: new URL(e.origin).host, url: typeof page?.url === 'string' ? page.url : e.origin };
        setHostUrl(hostPageRef.current.url);
        setBrand({ host: hostPageRef.current.host, id: typeof settings?.brand_id === 'string' ? settings.brand_id.slice(0, 60) : '' });
        setIdentity(identityFromSettings(settings));
        setBooted(true);
      } else if (type === 'update') {
        if (settings) setIdentity(prev => ({ ...prev, ...identityFromSettings(settings) }));
        if (typeof settings?.brand_id === 'string') setBrand({ id: settings.brand_id.slice(0, 60) });
        if (typeof page?.url === 'string') setHostUrl(page.url);
      } else if (type === 'trackEvent') {
        if (typeof e.data.name === 'string') trackEventRef.current(e.data.name);
      } else if (type === 'page') {
        if (typeof page?.url === 'string') setHostUrl(page.url); // the host page navigated (single-page apps)
      } else if (type === 'tour-event') {
        const { id, event } = e.data;
        if (typeof id === 'string' && ['opened', 'dismissed', 'completed'].includes(event)) outboundEventRef.current(id, event);
      } else if (type === 'banner-dismissed' || type === 'banner-clicked') {
        const id = e.data.id;
        if (typeof id === 'string') outboundEventRef.current(id, type === 'banner-dismissed' ? 'dismissed' : 'opened');
        if (type === 'banner-dismissed') setBanner(null);
      } else if (type === 'shutdown') {
        setIdentity({});
        resetVisitor();
      } else if (type === 'show') {
        setIsOpen(true);
      } else if (type === 'hide') {
        setIsOpen(false);
      }
    };
    window.addEventListener('message', onMessage);
    window.parent.postMessage({ source: 'chai-shots', type: 'ready' }, '*'); // ask the host for boot settings
    return () => window.removeEventListener('message', onMessage);
  }, [embedded, resetVisitor]);

  // Tell the host how big the iframe must be (closed = just the launcher, open = the panel)
  const showSurvey = !!survey && !isOpen;
  const showPreview = !!outboundChat && !isOpen && !showSurvey;
  // The launcher's size (it grows with a label), so the host page sizes the iframe to fit it
  const [launcherBox, setLauncherBox] = useState<{ w: number; h: number } | null>(null);
  const launcherObserver = useRef<ResizeObserver | null>(null);
  const launcherRef = useCallback((el: HTMLButtonElement | null) => {
    launcherObserver.current?.disconnect();
    if (!el || typeof ResizeObserver === 'undefined') return;
    // scrollWidth: the full width even while the frame is still too narrow for the label
    const measure = () => { const w = Math.max(el.offsetWidth, el.scrollWidth), h = el.offsetHeight; setLauncherBox(b => (b && b.w === w && b.h === h ? b : { w, h })); };
    launcherObserver.current = new ResizeObserver(measure);
    launcherObserver.current.observe(el);
    measure();
    document.fonts?.ready.then(measure).catch(() => {});
  }, []);
  useEffect(() => {
    if (booted) postToHost({
      type: 'resize', open: isOpen, preview: showPreview, survey: showSurvey, position: look.launcherPosition, showLauncher: launcherShown, hidden: blocked || ruleHidden,
      launcher: launcherBox, side: availability?.messenger?.launcherSide ?? 12, bottom: availability?.messenger?.launcherBottom ?? 12,
    });
  }, [booted, isOpen, showPreview, showSurvey, look.launcherPosition, launcherShown, ruleHidden, blocked, postToHost, launcherBox, availability?.messenger?.launcherSide, availability?.messenger?.launcherBottom]);

  // ── Proactive messages ───────────────────────────────────────────────────
  const outboundEventRef = useRef<(id: string, event: 'opened' | 'dismissed' | 'completed') => void>(() => {});
  outboundEventRef.current = (id, event) => {
    api(`/api/messenger/outbound/${id}/event`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ customerId: guestIdRef.current, event }) }).catch(() => {});
  };
  const toursShown = useRef(new Set<string>());
  const pageUrl = embedded ? hostUrl : (typeof window !== 'undefined' ? window.location.href : '');
  useEffect(() => {
    if (!booted || blocked || !guestId || (embedded && !pageUrl)) return;
    let cancelled = false;
    api('/api/messenger/outbound', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ customerId: guestId, url: pageUrl }) })
      .then(r => (r.ok ? r.json() : []))
      .then((list: Outbound[]) => {
        if (cancelled || !Array.isArray(list)) return;
        const chat = list.find(m => m.kind === 'chat');
        if (chat) setOutboundChat(prev => prev || chat);
        setBanner(list.find(m => m.kind === 'banner') || null);
        const sv = (list as unknown as (SurveyMessage & { kind: string })[]).find(m => m.kind === 'survey' && m.questions?.length);
        if (sv) setSurvey(prev => prev || sv);
        const ck = (list as unknown as (ChecklistMessage & { kind: string })[]).find(m => m.kind === 'checklist' && m.tasks?.length);
        // A product tour is drawn on the host page (website only), once per page load
        const tour = (list as unknown as { id: string; kind: string; steps?: unknown[] }[]).find(m => m.kind === 'tour' && m.steps?.length);
        if (tour && embedded && !toursShown.current.has(tour.id)) {
          toursShown.current.add(tour.id);
          postToHost({ type: 'tour', tour: { id: tour.id, steps: tour.steps, color: look.themeColor } });
        }
        setChecklist(prev => (ck ? ck : prev && prev.tasks.every(x => x.done) ? prev : null)); // a finished one stays until the page reloads
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [booted, blocked, guestId, pageUrl, embedded, api, outboundTick]);
  // ChaiShots('trackEvent', 'invited_teammate'): saved on the person, and may tick off a checklist task
  trackEventRef.current = name => {
    api('/api/messenger/events', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ customerId: guestIdRef.current, name }) })
      .then(() => setOutboundTick(n => n + 1)).catch(() => {});
  };
  const checklistDone = (taskId: string) => {
    if (!checklist) return;
    setChecklist(c => (c ? { ...c, tasks: c.tasks.map(x => (x.id === taskId ? { ...x, done: true } : x)) } : c));
    api(`/api/messenger/outbound/${checklist.id}/tasks`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ customerId: guestIdRef.current, taskId }) })
      .then(r => (r.ok ? r.json() : null)).then(res => { if (res?.tasks) setChecklist(c => (c ? { ...c, tasks: res.tasks } : c)); }).catch(() => {});
  };
  const hideChecklist = () => {
    if (!checklist) return;
    if (!checklist.tasks.every(x => x.done)) outboundEventRef.current(checklist.id, 'dismissed');
    setChecklist(null); setChecklistOpen(false);
  };
  // Embedded: the host page draws the banner (outside the iframe)
  useEffect(() => {
    if (!embedded || !booted) return;
    postToHost({ type: 'banner', banner: banner ? { id: banner.id, body: banner.body, link: banner.link, style: banner.bannerStyle, color: look.themeColor } : null });
  }, [banner, embedded, booted, postToHost, look.themeColor]);
  const openOutboundChat = () => {
    if (!outboundChat) return;
    outboundEventRef.current(outboundChat.id, 'opened');
    setPendingOutbound(outboundChat);
    setOutboundChat(null);
    setActiveConv(null);
    setChatMessages([]);
    setFlowIntake(null);
    setFlowError(null);
    setIsPendingNewConv(true);
    setActiveTab('chat');
    setIsOpen(true);
  };
  const dismissOutboundChat = () => {
    if (!outboundChat) return;
    outboundEventRef.current(outboundChat.id, 'dismissed');
    setOutboundChat(null);
  };

  // Boot check: is the Messenger allowed on this site, and does the logged-in identity verify?
  const hostPageRef = useRef<{ host: string; url: string } | null>(null);
  useEffect(() => {
    if (!booted) return;
    const params = new URLSearchParams(window.location.search);
    const isMobile = fullscreen;
    const host = isMobile
      ? `${params.get('app') || 'mobile app'}`
      : hostPageRef.current?.host || window.location.host;
    api('/api/messenger/ping', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        host,
        url: isMobile ? undefined : (hostPageRef.current?.url || window.location.href),
        kind: isMobile ? 'mobile' : 'website',
        platform: isMobile ? (params.get('platform') || 'mobile') : 'web',
        userId: identity.userId,
        userHash: identity.userHash,
        // Signed-in users: the server updates their details and moves this browser's guest chats to them
        customerId: guestIdRef.current || undefined,
        name: identity.name, email: identity.email, phone: identity.phone,
      }),
    })
      .then(r => (r.ok ? r.json() : null))
      .then(res => {
        if (!res) return;
        if (res.allowed === false) { setBlocked(true); return; }
        if (res.identity === 'rejected') {
          console.warn('[Chai Shots] Identity verification failed (missing or wrong user_hash). Continuing as an anonymous visitor.');
          setIdentity({});
          return;
        }
        // Details your user database already gave us (verified users): don't ask for them again
        if (Array.isArray(res.known)) setServerKnown(res.known);
        // The signed-in person's contact: use its id from now on (their history on every device)
        if (typeof res.customerId === 'string' && res.customerId !== guestIdRef.current) {
          const from = guestIdRef.current;
          const previous: string[] = JSON.parse(store.get(`guest_conv_ids_${from}`) || '[]');
          const merged: string[] = JSON.parse(store.get(`guest_conv_ids_${res.customerId}`) || '[]');
          store.set(`guest_conv_ids_${res.customerId}`, JSON.stringify([...new Set([...merged, ...previous])]));
          store.set('customer_guest_id', res.customerId);
          guestIdRef.current = res.customerId;
          setGuestId(res.customerId);
        }
      })
      .catch(() => {});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [booted, identity.userId, identity.userHash, identity.name, identity.email, identity.phone]);

  // Private real-time channel for this visitor (their messages, typing, read receipts)
  useEffect(() => {
    if (!socket || !guestId) return;
    const join = () => socket.emit('messenger:join', { customerId: guestId, appId });
    join();
    socket.on('connect', join);
    return () => { socket.off('connect', join); };
  }, [socket, guestId]);

  const isAway = availability ? !availability.isOpenNow : false;
  // Newest first, for the home screen ("Recent conversations") and the All conversations screen
  const sortedConversations = useMemo(
    () => [...localConversations].sort((x, y) => new Date(y.updatedAt || y.createdAt).getTime() - new Date(x.updatedAt || x.createdAt).getTime()),
    [localConversations],
  );

  const inFlowChat = activeTab === 'chat' && (!!flowIntake || (!!activeConv?.bot && activeConv.bot.state !== 'handoff'));
  const flowLocked = !!availability?.chatFlow && inFlowChat;
  // Settings › Messenger › Chat header: one line per state, each with its own switch and text (empty = built-in wording)
  const chLine = (k: 'bot' | 'active' | 'lastSeen' | 'waiting' | 'away' | 'closed') => {
    const saved = availability?.chatHeader?.[k], own = (m.chatHeader as any)?.[k];
    const text = String(own?.text ?? saved?.text ?? '').trim();
    return {
      show: own?.show ?? saved?.show ?? k !== 'closed',
      text: text && saved?.key && saved.text === text ? ((strings as any)?.[saved.key] || text) : text,
    };
  };
  const waitingLine = chLine('waiting'), awayLine = chLine('away');
  const replyTimeOn = (m.chatHeader?.waiting?.replyTime ?? availability?.chatHeader?.waiting?.replyTime ?? m.conversation?.showReplyTime) !== false;
  const headerSubtitle = isAway
    ? (awayLine.show ? awayLine.text || t('awayBack', { when: describeBack(availability?.nextOpenAt) }) : '')
    : !waitingLine.show ? ''
    : (replyTimeOn && availability?.replyTime && REPLY_TIME_KEY[availability.replyTime] ? t(REPLY_TIME_KEY[availability.replyTime]) : waitingLine.text || t('replyAsap'));
  // Who the chat header shows: the bot, the teammate who replied last, or your company
  const isTeammateReply = (x: Message) => x.sender?.type === 'agent' && !x.isInternalNote && x.sender.id !== 'bot' && x.sender.id !== 'ai-agent'
    && !['bot', 'auto_reply', 'bot_choice'].includes(x.metadata?.type);
  const lastReplyAt = activeTab === 'chat' ? chatMessages.map(x => isTeammateReply(x)).lastIndexOf(true) : -1;
  const helper = lastReplyAt >= 0 ? chatMessages[lastReplyAt].sender : undefined;
  const convClosed = activeTab === 'chat' && (activeConv?.status === 'resolved' || activeConv?.status === 'closed');
  const helperPresence = helper ? availability?.teammates?.[helper.id] : undefined;
  const helperOffFor = helperPresence?.lastSeen ? Date.now() - new Date(helperPresence.lastSeen).getTime() : Infinity;
  const helperOnline = !!helperPresence?.online || helperOffFor < 5 * 60_000; // "Active now" for 5 minutes after leaving
  const chatHeader: { name: string; face?: { name: string; avatar?: string }; line: string; live: boolean } = (() => {
    const flow = availability?.chatFlow;
    if (inFlowChat && flow) { const l = chLine('bot'); return { name: flow.botName, line: l.show ? l.text : '', live: !isAway }; }
    if (convClosed) { const l = chLine('closed'); return { name: look.brandName, line: l.show ? l.text || t('headerClosed') : '', live: false }; }
    if (helper) {
      if (helperOnline) { const l = chLine('active'); return { name: helper.name, face: helper, line: l.show ? l.text || t('headerActive') : '', live: true }; }
      // The teammate left long ago: your company and line 4/5 (Chat header › 3, "hand back")
      const handBack = (m.chatHeader?.lastSeen as any)?.handBack ?? availability?.chatHeader?.lastSeen?.handBack ?? 30;
      if (handBack > 0 && helperOffFor >= handBack * 60_000) return { name: look.brandName, line: headerSubtitle, live: !isAway };
      const l = chLine('lastSeen');
      const time = isFinite(helperOffFor) ? agoShort(helperOffFor) : '';
      return { name: helper.name, face: helper, line: l.show && time ? (l.text || t('headerLastSeen')).replace('{time}', time) : '', live: false };
    }
    return { name: look.brandName, line: headerSubtitle, live: !isAway };
  })();
  const chats = useMemo(() => sortedConversations.filter(c => c.kind !== 'ticket'), [sortedConversations]);
  // Widget › Content › Conversation: "Allow a new conversation while one is open" off → the button continues the open one
  // Or "Open chats per customer, at most N": at the cap the button continues the latest open one (the server enforces it too)
  const continueChat = (() => {
    const limit = m.conversation?.allowNewWhileOpen === false ? 1 : (m.conversation?.maxOpen || 0);
    if (!limit) return null;
    const open = chats.filter(c => c.status !== 'resolved' && c.status !== 'closed' && c.status !== 'archived');
    return open.length >= limit ? open[0] : null;
  })();
  const unreadTotal = localConversations.reduce((n, c) => n + (c.unreadCountCustomer || 0), 0);
  // Customer tickets (open ones first), for the home screen and the Tickets screen
  const tickets = useMemo(() => sortedConversations.filter(c => c.kind === 'ticket')
    .sort((a, b) => Number(a.status === 'resolved' || a.status === 'closed') - Number(b.status === 'resolved' || b.status === 'closed')), [sortedConversations]);

  // Read receipts: when the customer is looking at a conversation, mark the team's replies as seen
  // (the agent dashboard then shows "Seen" instead of "Not seen")
  useEffect(() => {
    if (!isOpen || !activeConv) return;
    const markSeen = () => {
      if (document.visibilityState !== 'visible') return;
      const hasUnseen = chatMessages.some(m => m.sender.type === 'agent' && !m.isInternalNote && !m.seen);
      if (!hasUnseen) return;
      // optimistic local update so we don't send this again for the same messages
      setChatMessages(prev => prev.map(m => (m.sender.type === 'agent' && !m.isInternalNote ? { ...m, seen: true } : m)));
      api(`/api/messages/seen/${activeConv.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: 'customer' })
      }).catch(() => {});
    };
    markSeen();
    document.addEventListener('visibilitychange', markSeen);
    window.addEventListener('focus', markSeen);
    return () => {
      document.removeEventListener('visibilitychange', markSeen);
      window.removeEventListener('focus', markSeen);
    };
  }, [isOpen, activeConv, chatMessages]);

  // Fetch Guest's previous conversations (stored IDs in localStorage)
  useEffect(() => {
    if (!guestId) return;

    const fetchGuestConvs = async () => {
      try {
        // IDs are stored in localStorage when tickets are created (guest has no auth token)
        const raw = store.get(`guest_conv_ids_${guestId}`);
        const ids: string[] = raw ? JSON.parse(raw) : [];

        // Fetch each ticket individually via the open endpoint
        const results = await Promise.all(
          ids.map(id =>
            api(`/api/tickets/${id}`)
              .then(r => (r.ok ? r.json() : null))
              .catch(() => null)
          )
        );
        const convs: Conversation[] = results
          .filter(Boolean)
          .filter((c: Conversation) => c.customer.id === guestId);
        // Plus everything the server knows for this visitor (e.g. tickets a teammate opened for them)
        const mine: Conversation[] = await api('/api/messenger/conversations').then(r => (r.ok ? r.json() : [])).catch(() => []);
        for (const c of Array.isArray(mine) ? mine : []) if (!convs.some(x => x.id === c.id)) convs.push(c);
        setLocalConversations(convs.sort(
          (a, b) => new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime()
        ));
      } catch (err) {
        console.error('Failed to fetch customer conversations:', err);
      }
    };

    fetchGuestConvs();

    // Keep list fresh via real-time socket events
    const handleConvUpdate = (conv: Conversation) => {
      // Internal-only tickets/issues are never shown to the customer
      if (conv.kind === 'issue' || conv.sharing === 'internal') return;
      if (conv.customer.id === guestId) {
        // Updates can arrive out of order: an older copy must never replace a newer one
        // (that's what made chat-flow buttons jump back to the previous menu)
        const newer = (old?: Conversation | null) => !old?.updatedAt || !conv.updatedAt || conv.updatedAt >= old.updatedAt;
        setLocalConversations(prev => {
          const idx = prev.findIndex(c => c.id === conv.id);
          if (idx === -1) return [conv, ...prev];
          if (!newer(prev[idx])) return prev;
          const next = [...prev];
          next[idx] = conv;
          return next.sort(
            (a, b) => new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime()
          );
        });
        if (activeConv && activeConv.id === conv.id && newer(activeConv)) {
          setActiveConv(conv);
        }
      }
    };

    // Server emits 'conversation:update' and 'conversation:new'
    socket?.on('conversation:update', handleConvUpdate);
    socket?.on('conversation:new', handleConvUpdate);

    return () => {
      socket?.off('conversation:update', handleConvUpdate);
      socket?.off('conversation:new', handleConvUpdate);
    };
  }, [guestId, socket, activeConv]);

  // Load messages when entering an active conversation
  useEffect(() => {
    if (!activeConv) return;

    const fetchMessages = async () => {
      try {
        const res = await api(`/api/messages/${activeConv.id}`);
        if (res.ok) {
          const data: Message[] = await res.json();
          setChatMessages(data.filter(customerVisible));
        }
      } catch (err) {
        console.error('Failed to fetch messages:', err);
      }
    };

    fetchMessages();

    const handleNewMessage = (msg: Message) => {
      // Never show teammates' internal notes or conversation events to the customer
      if (!customerVisible(msg)) return;
      if (msg.conversationId === activeConv.id) {
        setChatMessages(prev => {
          if (prev.some(m => m.id === msg.id)) return prev;
          return [...prev, msg];
        });
      }
    };

    const handleTyping = ({ agentName }: { agentName: string }) => {
      setAgentTyping(agentName);
      setTimeout(() => setAgentTyping(null), 3000);
    };

    socket?.on('message:new', handleNewMessage);
    socket?.on('agent:typing', handleTyping);

    return () => {
      socket?.off('message:new', handleNewMessage);
      socket?.off('agent:typing', handleTyping);
    };
  }, [activeConv, socket]);

  // Auto-scroll. While the bot's menus run, put the visitor's latest tap at the top so the reply and its
  // options are read from the start (not jumped past to the last option); otherwise follow the newest message.
  const botRunning = !!activeConv?.bot && activeConv.bot.state !== 'handoff';
  useEffect(() => {
    const box = messagesScrollRef.current;
    const taps = box?.querySelectorAll<HTMLElement>('[data-from="customer"]');
    const lastTap = taps?.length ? taps[taps.length - 1] : null;
    if (box && botRunning && lastTap) {
      const top = lastTap.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - 12;
      box.scrollTo({ top, behavior: 'smooth' });
      return;
    }
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chatMessages, agentTyping, botRunning]);

  // Navigate to the chat view but do NOT create the ticket yet.
  // The ticket is created lazily when the customer sends their first message.
  const liveFlow = availability?.chatFlow || null;

  /** The server decides the canonical User id; adopt it and remember this conversation in this browser. */
  const adoptConversation = (conv: Conversation) => {
    const userId = conv.customer?.id || guestId;
    if (userId !== guestId) {
      const previous: string[] = JSON.parse(store.get(`guest_conv_ids_${guestId}`) || '[]');
      const merged: string[] = JSON.parse(store.get(`guest_conv_ids_${userId}`) || '[]');
      store.set(`guest_conv_ids_${userId}`, JSON.stringify([...new Set([...merged, ...previous])]));
      store.set('customer_guest_id', userId);
      guestIdRef.current = userId;
      setGuestId(userId);
    }
    const storageKey = `guest_conv_ids_${userId}`;
    const existing: string[] = JSON.parse(store.get(storageKey) || '[]');
    if (!existing.includes(conv.id)) store.set(storageKey, JSON.stringify([conv.id, ...existing]));
  };

  const sessionInfo = () => ({
    browser: parseBrowser(),
    os: parseOS(),
    currentPage: customerPage(),
    firstSeen: new Date().toISOString(),
    lastSeen: new Date().toISOString(),
    country: geoInfo ? `${geoInfo.city ? geoInfo.city + ', ' : ''}${geoInfo.country}` : undefined,
    ip: geoInfo?.ip || undefined,
    timezone: geoInfo?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || undefined,
  } as CustomerSession & { timezone?: string });

  /** Questions this visitor still has to answer (logged-in users skip what the site already told us). */
  // A question the server still needed (e.g. a phone from your app it couldn't use) is asked after all
  const [mustAsk, setMustAsk] = useState<string[]>([]);
  const flowQuestions = (flow: LiveChatFlow) => (flow.askDetails ? flow.questions : []).filter(q => mustAsk.includes(q.id) || (
    !(q.type === 'name' && (identity.name || serverKnown.includes('name')))
    && !(q.type === 'email' && (identity.email || serverKnown.includes('email')))
    && !(q.type === 'phone' && (identity.phone || serverKnown.includes('phone')))));

  /** Details form complete: create the bot-handled conversation (the server writes the transcript). */
  const finishFlowIntake = async (answers: Record<string, string | null>) => {
    if (!liveFlow || flowBusyRef.current) return;
    flowBusyRef.current = true;
    // What your app already told us; the server also fills in what your user database has
    const known = { name: identity.name || undefined, email: identity.email || undefined, phone: identity.phone || undefined };
    setFlowBusy(true); setFlowError(null);
    try {
      const res = await api('/api/chat-flow/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customerId: guestId, externalUserId: identity.userId, userHash: identity.userHash, answers, known, session: sessionInfo() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFlowError(data.error || 'Something went wrong — please try again');
        // Jump back to the question the server rejected
        const qs = flowQuestions(liveFlow);
        let at = qs.findIndex(q => q.id === data.questionId);
        if (at < 0 && data.questionId && liveFlow.questions.some(q => q.id === data.questionId)) {
          // A question we'd skipped: ask it now, in its place in the form
          const forced = [...mustAsk, data.questionId];
          setMustAsk(forced);
          const order = (liveFlow.askDetails ? liveFlow.questions : []).filter(q => forced.includes(q.id) || qs.some(x => x.id === q.id));
          at = order.findIndex(q => q.id === data.questionId);
        }
        if (at >= 0) setFlowIntake({ step: at, answers });
        else if (res.status === 409) { setFlowIntake(null); }
        return;
      }
      const conv: Conversation = data;
      adoptConversation(conv);
      const name = (answers && Object.entries(answers).find(([id]) => liveFlow.questions.find(q => q.id === id)?.type === 'name')?.[1]) || '';
      if (name) { store.set('customer_guest_name', name); setGuestName(name); }
      setLocalConversations(prev => [conv, ...prev.filter(c => c.id !== conv.id)]);
      setActiveConv(conv);
      setIsPendingNewConv(false);
      setFlowIntake(null);
      const msgRes = await api(`/api/messages/${conv.id}`);
      if (msgRes.ok) setChatMessages(await msgRes.json());
    } catch {
      setFlowError('Couldn’t connect — please try again');
    } finally {
      flowBusyRef.current = false;
      setFlowBusy(false);
    }
  };

  const answerFlowQuestion = (value: string | null) => {
    if (!flowIntake || !liveFlow) return;
    const qs = flowQuestions(liveFlow);
    const q = qs[flowIntake.step];
    if (!q) return;
    const answers = { ...flowIntake.answers, [q.id]: value };
    setFlowError(null);
    if (flowIntake.step + 1 >= qs.length) { setFlowIntake({ step: qs.length, answers }); finishFlowIntake(answers); }
    else setFlowIntake({ step: flowIntake.step + 1, answers });
  };

  /** A button in the flow (option, Yes/No, Back, Restart). */
  const runFlowAction = async (b: FlowAction) => {
    if (!activeConv || flowBusyRef.current) return;
    flowBusyRef.current = true;
    setFlowBusy(true); setFlowError(null);
    try {
      const res = await api('/api/chat-flow/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationId: activeConv.id, action: b.action, optionId: b.optionId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFlowError(data.error || 'Something went wrong — please try again');
        // The flow was edited/published while the visitor was in it: fetch the latest version
        if (data.resync || res.status === 409) reloadWorkspaceRef.current();
        // Re-sync this conversation's position too
        const fresh = await api(`/api/tickets/${activeConv.id}`).then(r => (r.ok ? r.json() : null)).catch(() => null);
        if (fresh) setActiveConv(fresh);
        return;
      }
      setActiveConv(data);
      setLocalConversations(prev => prev.map(c => (c.id === data.id ? data : c)));
      const msgRes = await api(`/api/messages/${activeConv.id}`);
      if (msgRes.ok) {
        const list: Message[] = await msgRes.json();
        setChatMessages(list.filter(customerVisible));
      }
    } catch {
      setFlowError('Couldn’t connect — please try again');
    } finally {
      flowBusyRef.current = false;
      setFlowBusy(false);
    }
  };

  const startOrContinue = () => { if (continueChat) { setActiveConv(continueChat); setActiveTab('chat'); } else startNewConversation(); };
  const startNewConversation = () => {
    setPendingOutbound(null);
    setActiveConv(null);
    setChatMessages([]);
    setIsPendingNewConv(true);
    setFlowError(null);
    setFlowIntake(null);
    setActiveTab('chat');
    if (liveFlow) {
      // Chat flow: greet, ask the details one by one, then show the menu
      if (flowQuestions(liveFlow).length) setFlowIntake({ step: 0, answers: {} });
      else finishFlowIntake({});
    }
  };

  /** Messenger › Submit a ticket: creates a ticket of that type for this visitor and opens it. */
  const submitTicketForm = async (type: MessengerTicketType, v: TicketFormValues): Promise<string | null> => {
    try {
      const res = await api(`/api/tickets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerId: guestId,
          externalUserId: identity.userId,
          userHash: identity.userHash,
          name: guestName,
          email: store.get('customer_guest_email') || undefined,
          phone: store.get('customer_guest_phone') || undefined,
          ticketTypeId: type.id,
          title: v.title,
          ticketFields: v.fields,
          ...(v.details ? { initialMessage: v.details } : {}),
          messageMetadata: getDeviceMetadata(),
          session: {
            browser: parseBrowser(),
            os: parseOS(),
            currentPage: customerPage(),
            firstSeen: new Date().toISOString(),
            lastSeen: new Date().toISOString(),
            country: geoInfo ? `${geoInfo.city ? geoInfo.city + ', ' : ''}${geoInfo.country}` : undefined,
            ip: geoInfo?.ip || undefined,
            timezone: geoInfo?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || undefined,
          } as CustomerSession & { timezone?: string },
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok && res.status !== 210) return body.error || t('sendFailed');
      const conv: Conversation = body;
      adoptConversation(conv);
      setLocalConversations(prev => [conv, ...prev.filter(c => c.id !== conv.id)]);
      setIsPendingNewConv(false);
      setPendingOutbound(null);
      setFlowIntake(null);
      setActiveConv(conv);
      setTicketFormType(null);
      setActiveTab('chat');
      const msgRes = await api(`/api/messages/${conv.id}`);
      setChatMessages(msgRes.ok ? await msgRes.json() : []);
      return null;
    } catch {
      return t('sendOffline');
    }
  };

  const handleSendMessage = async (text?: string, attachmentsArg?: Attachment[]) => {
    const content = text ?? inputText;
    // Sending from the composer includes any attached files
    const attachments = attachmentsArg ?? (text === undefined ? pendingAttachments : []);
    if (!content.trim() && attachments.length === 0) return;
    if (uploading) return;

    setSendError(null);
    setInputText('');
    dictation.cancel(); // sent: stop listening and drop late words so they don't start the next message
    if (text === undefined) setPendingAttachments([]);

    try {
      // ── Lazy ticket creation: first message creates the conversation ──────
      if (isPendingNewConv) {
        const res = await api(`/api/tickets`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            customerId: guestId,
            externalUserId: identity.userId,
            userHash: identity.userHash,
            name: guestName,
            email: store.get('customer_guest_email') || undefined,
            phone: store.get('customer_guest_phone') || undefined,
            initialMessage: content,
            initialAttachments: attachments,
            ...(pendingOutbound ? { outboundId: pendingOutbound.id } : {}),
            messageMetadata: getDeviceMetadata(),
            session: {
              browser: parseBrowser(),
              os: parseOS(),
              currentPage: customerPage(),
              firstSeen: new Date().toISOString(),
              lastSeen: new Date().toISOString(),
              country: geoInfo ? `${geoInfo.city ? geoInfo.city + ', ' : ''}${geoInfo.country}` : undefined,
              ip: geoInfo?.ip || undefined,
              // Not on CustomerSession yet — passed through via assertion (server spreads session fields).
              timezone: geoInfo?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || undefined,
            } as CustomerSession & { timezone?: string }
          })
        });

        if (res.ok || res.status === 210) {
          const conv: Conversation = await res.json();
          adoptConversation(conv);
          setLocalConversations(prev => [conv, ...prev.filter(c => c.id !== conv.id)]);
          setActiveConv(conv);
          setIsPendingNewConv(false);
          setPendingOutbound(null);
          // Fetch the messages that now include the initial message
          const msgRes = await api(`/api/messages/${conv.id}`);
          if (msgRes.ok) {
            setChatMessages(await msgRes.json());
          }
        } else {
          const body = await res.json().catch(() => ({}));
          setSendError(body.error || t('sendFailed'));
          if (text === undefined) setInputText(content);
        }
        return;
      }

      // ── Normal send to existing conversation ─────────────────────────────
      if (!activeConv) return;

      const res = await api(`/api/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          conversationId: activeConv.id,
          sender: { id: guestId, name: guestName, type: 'customer' },
          content,
          attachments: attachments || [],
          metadata: getDeviceMetadata()
        })
      });

      if (res.ok) {
        const msg: Message = await res.json();
        setChatMessages(prev => {
          if (prev.some(m => m.id === msg.id)) return prev;
          return [...prev, msg];
        });
      } else {
        const body = await res.json().catch(() => ({}));
        setSendError(body.error || t('sendFailed'));
        if (text === undefined) setInputText(content);
      }
    } catch (err) {
      console.error('Failed to send message:', err);
      setSendError(t('sendOffline'));
    }
  };

  const handleTextChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setInputText(e.target.value);
    if (!isTyping) {
      setIsTyping(true);
      socket?.emit('customer:typing', { conversationId: activeConv?.id, guestName });
    }
    clearTimeout(typingTimeoutRef.current);
    typingTimeoutRef.current = setTimeout(() => setIsTyping(false), 2000);
  };

  const stageFiles = async (files: File[]) => {
    if (files.length === 0) return;
    setUploading(true);
    try {
      for (const file of files) {
        const formData = new FormData();
        formData.append('file', file, file.name || `screenshot-${Date.now()}.png`);
        if (activeConv) formData.append('conversationId', activeConv.id);
        const res = await api(`/api/attachments/upload`, { method: 'POST', body: formData });
        if (res.ok) {
          const attachment: Attachment = await res.json();
          setPendingAttachments(prev => [...prev, attachment]);
        }
      }
    } catch (err) {
      console.error('Failed uploading attachment:', err);
    } finally {
      setUploading(false);
    }
  };

  // Attach files to the draft — they're sent with the message, not on their own
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    await stageFiles(files);
  };

  // Paste a screenshot into the message box
  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(e.clipboardData.files || []).filter(f => f.type.startsWith('image/'));
    if (files.length && canAttach) { e.preventDefault(); stageFiles(files); }
  };

  // Mic: speech to text into the message box (the visitor can edit before sending), in their browser's language
  const dictation = useDictation(text => setInputText(prev => (prev && !/\s$/.test(prev) ? `${prev} ` : prev) + text));
  const [canDictate] = useState(dictationSupported);
  // Settings › Security › Attachments can turn off the paperclip (and pasting files)
  const canAttach = availability?.inputs?.files !== false;
  useEffect(() => { dictation.cancel(); dictation.clearError(); setGifPicker(false); }, [activeConv?.id, activeTab, isOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Bubble style helpers ─────────────────────────────────────────────────
  // Settings › Messenger › Chat bubble colors (workspace): brand colour (default), sky blue or classic violet
  const bubbleStyle = m.bubbleStyle || 'brand';
  const themeIsLight = (() => { const h = themeColor.replace('#', ''); if (h.length !== 6) return false;
    const [r, g, b] = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)); return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.7; })();
  const senderBubbleStyle =
    bubbleStyle === 'sky-blue' ? { background: '#0284c7', color: '#fff' }
    : bubbleStyle === 'classic' ? { background: '#7c3aed', color: '#fff' }
    : { background: themeColor, color: themeIsLight ? '#141414' : '#fff' };

  const recipientBubbleClass =
    bubbleStyle === 'classic'
      ? 'bg-white dark:bg-slate-900 border border-slate-200/60 dark:border-slate-800 text-slate-800 dark:text-slate-200'
      : 'bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-100';

  // Not allowed on this domain (Settings > Messenger > Security), or still waiting for the host page
  if (blocked || !booted) return null;
  const onLeft = look.launcherPosition === 'left';
  // Inside a conversation the header is a compact bar (like Intercom); the home screen keeps the big header
  const compactHeader = activeTab !== 'home';
  const rootClass = fullscreen
    ? 'fixed inset-0 flex flex-col'
    : embedded
      ? `fixed bottom-3 ${onLeft ? 'left-3 items-start' : 'right-3 items-end'} z-50 flex flex-col${isOpen ? '' : ' w-max'}`
      : `fixed bottom-6 ${onLeft ? 'left-6 items-start' : 'right-6 items-end'} z-50 flex flex-col`;
  const panelSize = fullscreen
    ? 'w-full h-full rounded-none border-0 shadow-none'
    : embedded
      ? 'w-[calc(100vw-24px)] max-w-96 h-[calc(100vh-96px)] max-h-[600px] rounded-3xl shadow-xl border mb-3'
      : 'w-96 h-[550px] rounded-3xl shadow-2xl border mb-4';

  return (
    <MessengerTextProvider strings={strings}>
    <div className={`${rootClass}${dark ? ' dark' : ''}`} style={{ fontFamily: fontFamily(m.font), colorScheme: dark ? 'dark' : undefined }}>
      {/* Messenger Screen Container */}
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, y: 30, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 30, scale: 0.9 }}
            transition={{ duration: 0.25, ease: 'easeOut' }}
            className={`${panelSize} bg-white dark:bg-slate-900 border-slate-200/80 dark:border-slate-800 flex flex-col overflow-hidden`}
            style={fullscreen ? undefined : { borderRadius: radius }}
          >
            {/* Header — uses themeColor */}
            <div
              className={`flex flex-col relative ${compactHeader ? 'px-4 py-3 gap-2' : 'p-6 gap-4'} ${homeIsLight ? 'text-slate-900 [&_.text-white\/80]:!text-slate-600 [&_.text-white\/70]:!text-slate-600' : 'text-white'}`}
              style={{ background: headerBackground(homeColor, m.headerStyle, m.headerGradient) }}
            >
              {!fullscreen && (
                <button
                  onClick={() => setIsOpen(false)}
                  className={`absolute ${compactHeader ? 'top-1/2 -translate-y-1/2 right-3' : 'top-4 right-4'} text-white/70 hover:text-white hover:bg-white/10 p-1.5 rounded-full transition-colors`}
                  title="Close"
                >
                  <X className="w-5 h-5" />
                </button>
              )}

              <div className={`flex items-center ${compactHeader ? 'gap-2' : 'gap-3'}`}>
                {activeTab !== 'home' && (
                  <button
                    title="Back"
                    onClick={() => {
                      // In the help center, go up one level first
                      if (activeTab === 'help' && helpView.kind !== 'home') { setHelpView({ kind: 'home' }); return; }
                      setActiveTab('home'); setIsPendingNewConv(false); setPendingOutbound(null); setFlowIntake(null); setFlowError(null);
                    }}
                    className="p-1 -ml-1 rounded-full hover:bg-white/10 transition-colors shrink-0"
                  >
                    <ArrowLeft className="w-5 h-5" />
                  </button>
                )}
                {chatHeader.face ? (
                  chatHeader.face.avatar
                    ? <img src={chatHeader.face.avatar} alt="" className="w-9 h-9 rounded-full object-cover shrink-0" />
                    : <span className="w-9 h-9 rounded-full bg-black/25 flex items-center justify-center text-[14px] font-semibold uppercase shrink-0">{chatHeader.face.name.trim().charAt(0)}</span>
                ) : m.logoUrl && !(inFlowChat && liveFlow) && (
                  <img src={m.logoUrl} alt="" className={`${compactHeader ? 'h-8 max-w-[64px]' : 'h-10 max-w-[96px]'} w-auto object-contain shrink-0`} />
                )}
                <div className="min-w-0 flex-1 pr-8 text-left">
                  <h3 className={`font-bold truncate leading-tight ${compactHeader ? 'text-[15px]' : 'text-lg tracking-wide'}`}>{chatHeader.name}</h3>
                  <p className="text-xs text-white/80 flex items-center gap-1.5 mt-0.5 min-w-0">
                    {chatHeader.line && <span className={`w-2 h-2 rounded-full ${chatHeader.live ? 'bg-emerald-400 animate-pulse' : 'bg-slate-300'}`} />}
                    <span className="truncate">{chatHeader.line}</span>
                  </p>
                </div>
              </div>

              {/* Teammates who are online right now (real data) */}
              {(() => {
                const faces = (availability?.headerAvatars ?? availability?.onlineAgents ?? []).slice(0, 3);
                const online = availability?.onlineAgents || [];
                if (compactHeader || (!faces.length && !online.length)) return null; // compact bar: name and status only
                return (
                <div className="flex items-center gap-2 mt-1">
                  {!!faces.length && <div className="flex -space-x-2">
                    {faces.map(a => a.avatar ? (
                      <img key={a.id} src={a.avatar} className="w-8 h-8 rounded-full border-2 border-white/40 object-cover" alt={a.name} />
                    ) : (
                      <span key={a.id} className="w-8 h-8 rounded-full border-2 border-white/40 bg-white/25 text-white text-xs font-semibold flex items-center justify-center uppercase">
                        {a.name.split(/\s+/).map(w => w[0]).slice(0, 2).join('')}
                      </span>
                    ))}
                  </div>}
                  {!!online.length && <span className="text-xs text-white/80 font-medium truncate">
                    {(() => {
                      const names = online.map(a => a.name.split(/\s+/)[0]);
                      if (names.length === 1) return t('oneOnline', { name: names[0] });
                      if (names.length === 2) return t('twoOnline', { a: names[0], b: names[1] });
                      return t('manyOnline', { names: names.slice(0, -1).join(', '), last: names[names.length - 1] });
                    })()}
                  </span>}
                </div>
                );
              })()}
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto bg-slate-50 dark:bg-slate-950 flex flex-col">
              {activeTab === 'home' && checklistOpen && checklist ? (
                <ChecklistView list={checklist} color={themeColor} t={t} onBack={() => setChecklistOpen(false)} onDone={checklistDone} onHide={hideChecklist} />
              ) : activeTab === 'home' ? (
                /* Home View: Create / Join existing conversations */
                <div className="p-6 flex flex-col flex-1 text-center">
                <div className="my-auto flex flex-col gap-6">
                  {(m.home?.showHeading !== false || !!welcomeText?.trim()) && (
                  <div className="flex flex-col items-center gap-3">
                    {m.home?.showHeading !== false && <>
                    <div
                      className="p-4 rounded-full mb-2"
                      style={{ background: `${themeColor}18`, color: themeColor }}
                    >
                      <MessageSquare className="w-10 h-10" />
                    </div>
                    <h4 className="font-bold text-slate-800 dark:text-slate-100 text-lg">{homeHeading}</h4>
                    {!!m.home?.subheading?.trim() && <p className="font-semibold text-slate-700 dark:text-slate-200 -mt-1">{m.home.subheading}</p>}
                    </>}
                    {!!welcomeText?.trim() && (
                    <p className="text-sm text-slate-500 dark:text-slate-400 max-w-[280px]">
                      {welcomeText}
                    </p>
                    )}
                  </div>
                  )}

                  {checklist && <ChecklistCard list={checklist} color={themeColor} t={t} onOpen={() => setChecklistOpen(true)} />}
                  {homeCards.map(card => {
                    if (card === 'issues') return (
                      <React.Fragment key="issues">
                  {/* Known issues the team has posted ("We're aware of…") */}
                  {knownIssues.map(k => (
                    <div key={k.id} className="text-left rounded-2xl border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-4 py-3 flex gap-3">
                      <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-300 shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <p className="text-[11px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300">{t('knownIssue')}</p>
                        <p className="text-sm text-slate-700 dark:text-slate-200 mt-0.5 whitespace-pre-wrap">{k.notice}</p>
                        <p className="text-[11px] text-slate-400 mt-1">{updatedText(k.updatedAt)}</p>
                      </div>
                    </div>
                  ))}

                      </React.Fragment>
                    );
                    if (card === 'start') return (
                      <React.Fragment key="start">
                  <button
                    onClick={startOrContinue}
                    className="w-full text-white font-semibold py-3 px-4 rounded-xl shadow-lg active:scale-[0.98] transition-all"
                    style={{ background: themeColor }}
                  >
                    {continueChat ? t('continueChat') : (m.home?.startLabel || t('startChat'))}
                  </button>

                      </React.Fragment>
                    );
                    if (card === 'tickets') return (
                      <React.Fragment key="tickets">
                  {renderTicketTypeButtons()}
                  {/* Their tickets: open ones first */}
                  {tickets.length > 0 && (
                    <div className="flex flex-col gap-2.5 text-left">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">{t('yourTickets')}</span>
                        {tickets.length > 2 && (
                          <button onClick={() => setActiveTab('tickets')} className="text-xs font-semibold hover:underline" style={{ color: themeColor }}>
                            {t('seeAll', { count: tickets.length })}
                          </button>
                        )}
                      </div>
                      <div className="flex flex-col rounded-2xl border border-slate-200/70 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden divide-y divide-slate-100 dark:divide-slate-800">
                        {tickets.slice(0, 2).map(c => renderTicketRow(c))}
                      </div>
                    </div>
                  )}

                      </React.Fragment>
                    );
                    if (card === 'help') return (
                      <React.Fragment key="help">
                  {/* Knowledge base: search + popular articles */}
                  <HelpHomeCard api={api} themeColor={themeColor} onOpen={openHelp} />

                      </React.Fragment>
                    );
                    if (card === 'recent') return (
                      <React.Fragment key="recent">
                  {/* Recent conversations: the latest two; the rest under "See all" */}
                  {chats.length > 0 && (
                    <div className="flex flex-col gap-2.5 text-left mt-2 border-t border-slate-100 dark:border-slate-800/80 pt-5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">{t('recentConversations')}</span>
                        {chats.length > 2 && (
                          <button onClick={() => setActiveTab('all')} className="text-xs font-semibold hover:underline" style={{ color: themeColor }}>
                            {t('seeAll', { count: chats.length })}
                          </button>
                        )}
                      </div>
                      <div className="flex flex-col rounded-2xl border border-slate-200/70 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden divide-y divide-slate-100 dark:divide-slate-800">
                        {chats.slice(0, 2).map(c => renderConvRow(c))}
                      </div>
                    </div>
                  )}
                      </React.Fragment>
                    );
                    if (card === 'links') return (
                      <React.Fragment key="links">
                  {/* Quick links (Widget › Content › Home) */}
                  {!!m.home?.links?.length && (
                    <div className="flex flex-col gap-2.5 text-left">
                      <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">{t('quickLinks')}</span>
                      <div className="flex flex-col rounded-2xl border border-slate-200/70 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden divide-y divide-slate-100 dark:divide-slate-800">
                        {m.home.links.map(l => (
                          <a key={l.url + l.label} href={l.url} target="_blank" rel="noopener noreferrer"
                            className="px-4 py-3 flex items-center gap-3 text-sm font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800/60">
                            <span className="flex-1 min-w-0 truncate">{l.label}</span>
                            <ExternalLink className="w-4 h-4 shrink-0" style={{ color: themeColor }} />
                          </a>
                        ))}
                      </div>
                    </div>
                  )}
                      </React.Fragment>
                    );
                    return null;
                  })}
                </div>
                </div>
              ) : activeTab === 'help' ? (
                <HelpCenter api={api} themeColor={themeColor} view={helpView} onNavigate={setHelpView} onAskTeam={startOrContinue} />
              ) : activeTab === 'ticketForm' && ticketFormType ? (
                <TicketForm key={ticketFormType.id} type={ticketFormType} themeColor={themeColor} t={t} onSubmit={v => submitTicketForm(ticketFormType, v)} />
              ) : activeTab === 'tickets' ? (
                /* All tickets */
                <div className="p-4 flex flex-col gap-3">
                  {renderTicketTypeButtons()}
                  <h4 className="px-1 text-sm font-bold text-slate-700 dark:text-slate-200">{t('allTickets')}</h4>
                  <div className="flex flex-col rounded-2xl border border-slate-200/70 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden divide-y divide-slate-100 dark:divide-slate-800">
                    {tickets.map(c => renderTicketRow(c))}
                  </div>
                </div>
              ) : activeTab === 'all' ? (
                /* All conversations */
                <div className="p-4 flex flex-col gap-3">
                  <h4 className="px-1 text-sm font-bold text-slate-700 dark:text-slate-200">{t('allConversations')}</h4>
                  <div className="flex flex-col rounded-2xl border border-slate-200/70 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden divide-y divide-slate-100 dark:divide-slate-800">
                    {chats.map(c => renderConvRow(c))}
                  </div>
                  <button
                    onClick={startOrContinue}
                    className="mt-1 w-full text-white font-semibold py-2.5 px-4 rounded-xl active:scale-[0.98] transition-all text-sm"
                    style={{ background: themeColor }}
                  >
                    {t('startChat')}
                  </button>
                </div>
              ) : (
                /* Chat view */
                <div className="flex flex-col flex-1 h-full overflow-hidden">
                  {/* Message feed */}
                  {/* A ticket: its title and state stay visible above the messages */}
                  {activeConv?.kind === 'ticket' && (
                    <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center gap-3 shrink-0">
                      <span className="w-8 h-8 rounded-full flex items-center justify-center shrink-0" style={{ background: `${themeColor}18`, color: themeColor }}>
                        <Ticket className="w-4 h-4" />
                      </span>
                      <span className="flex-1 min-w-0">
                        <span className="block text-sm font-semibold text-slate-800 dark:text-slate-100 truncate">{activeConv.title || t('ticket')}</span>
                        <span className="block text-xs text-slate-400">{t('ticket')} {activeConv.ticketNumber}</span>
                      </span>
                      {ticketPill(activeConv)}
                    </div>
                  )}
                  <div ref={messagesScrollRef} className="flex-1 overflow-y-auto p-4 flex flex-col gap-3">
                    {chatMessages.length === 0 && !flowIntake && (
                      <p className="text-xs text-slate-400 text-center my-6">{t('beginning')}</p>
                    )}

                    {/* Chat flow details form (local until complete) */}
                    {flowIntake && liveFlow && (() => {
                      const qs = flowQuestions(liveFlow);
                      const botBubble = (key: string, text: string) => (
                        <div key={key} className="flex flex-col max-w-[85%] self-start items-start">
                          <span className="text-[10px] text-slate-400 dark:text-slate-500 mb-1 px-1">{liveFlow.botName}</span>
                          <div className={`p-3 rounded-2xl rounded-tl-none text-sm ${recipientBubbleClass}`}>{formatMarkdown(text)}</div>
                        </div>
                      );
                      return (
                        <>
                          {botBubble('welcome', fillDetails(liveFlow.welcome, qs.length))}
                          {qs.slice(0, flowIntake.step).map(q => (
                            <React.Fragment key={q.id}>
                              {botBubble(`q-${q.id}`, q.label)}
                              <div className="flex flex-col max-w-[75%] self-end items-end">
                                <div className="p-3 rounded-2xl rounded-tr-none text-sm" style={senderBubbleStyle}>{flowIntake.answers[q.id] ?? 'Skipped'}</div>
                              </div>
                            </React.Fragment>
                          ))}
                          {qs[flowIntake.step] ? (
                            <FlowQuestionCard
                              question={qs[flowIntake.step]}
                              defaultCountry={liveFlow.defaultCountry}
                              themeColor={themeColor}
                              busy={flowBusy}
                              error={flowError}
                              onSubmit={answerFlowQuestion}
                            />
                          ) : (
                            <p className="text-xs text-slate-400 self-center">{flowBusy ? 'One moment…' : flowError}</p>
                          )}
                        </>
                      );
                    })()}

                    {isPendingNewConv && pendingOutbound && (
                      <div className="flex flex-col max-w-[85%] self-start items-start">
                        <span className="text-[10px] text-slate-400 dark:text-slate-500 mb-1 px-1">{pendingOutbound.sender?.name || look.brandName}</span>
                        <div className={`p-3 rounded-2xl rounded-tl-none text-sm ${recipientBubbleClass}`}>{formatMarkdown(pendingOutbound.body)}</div>
                      </div>
                    )}

                    {chatMessages.map((m, idx) => {
                      // Ticket state lines: in progress / waiting on you / resolved / closed (Settings › General)
                      // CSAT: rate the conversation after it was resolved (only the latest request is live)
                      if (m.metadata?.type === 'csat_request') {
                        const latest = [...chatMessages].reverse().find(x => x.metadata?.type === 'csat_request')?.id === m.id;
                        const rated = activeConv?.rating && activeConv.rating.at >= m.createdAt ? activeConv.rating : undefined;
                        return (
                          <CsatCard
                            key={m.id}
                            question={m.content}
                            rating={rated}
                            active={latest}
                            themeColor={themeColor}
                            onSubmit={async (score, comment) => {
                              if (!activeConv) return 'Something went wrong';
                              try {
                                const res = await api(`/api/conversations/${activeConv.id}/rating`, {
                                  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ score, comment }),
                                });
                                const data = await res.json().catch(() => ({}));
                                if (!res.ok) return data.error || 'Your rating couldn’t be sent';
                                setActiveConv(data);
                                return null;
                              } catch { return 'Your rating couldn’t be sent. Check your connection.'; }
                            }}
                          />
                        );
                      }
                      if (m.metadata?.type === 'customer_event') {
                        const st = m.metadata.state as string;
                        const tone = st === 'resolved'
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300'
                          : st === 'waiting'
                          ? 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300'
                          : st === 'open' || st === 'submitted'
                          ? 'border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-300'
                          : 'border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900';
                        return (
                          <div key={m.id} className="self-center flex items-center gap-2 my-1 text-xs text-slate-500 dark:text-slate-400">
                            <span className="h-px w-8 bg-slate-200 dark:bg-slate-700" />
                            <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border ${tone}`}>
                              {st === 'resolved' ? <CheckCheck className="w-3.5 h-3.5" /> : <span className="w-1.5 h-1.5 rounded-full bg-current" />}
                              {m.content}
                              <TimeHover iso={m.createdAt} className="text-slate-400">· {shortAgo(m.createdAt)}</TimeHover>
                            </span>
                            <span className="h-px w-8 bg-slate-200 dark:bg-slate-700" />
                          </div>
                        );
                      }
                      const isMe = m.sender.type === 'customer';
                      // Messages from the same person within 5 minutes form a group; the last one gets "Name · 1h"
                      const sameGroup = (a?: Message, b?: Message) => !!a && !!b && a.metadata?.type !== 'customer_event' && b.metadata?.type !== 'customer_event'
                        && a.sender.type === b.sender.type && a.sender.id === b.sender.id
                        && Math.abs(new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()) < 5 * 60_000;
                      const lastInGroup = !sameGroup(m, chatMessages[idx + 1]);
                      const firstInGroup = !sameGroup(chatMessages[idx - 1], m);
                      return (
                        <div
                          key={m.id}
                          data-from={m.sender.type}
                          className={`flex flex-col max-w-[75%] ${isMe ? 'self-end items-end' : 'self-start items-start'} ${firstInGroup ? '' : '-mt-2'}`}
                        >

                          {(m.content || (m.attachments?.length ?? 0) > 0) && (() => {
                          // Only pictures or GIFs: shown on their own, without the coloured bubble around them (as in the apps)
                          const pictureOnly = !m.content && (m.attachments?.length ?? 0) > 0 && m.attachments!.every(a => a.type === 'image');
                          return (
                          <div
                            className={pictureOnly ? 'text-sm' : `p-3 rounded-2xl text-sm ${isMe ? 'rounded-tr-none' : `${recipientBubbleClass} rounded-tl-none`}`}
                            style={isMe && !pictureOnly ? senderBubbleStyle : undefined}
                          >
                            {m.content && formatMarkdown(m.content)}

                            {/* File Attachments */}
                            {m.attachments && m.attachments.length > 0 && (
                              <div className="flex flex-col gap-1.5 mt-1">
                                {m.attachments.map((a, idx) => a.type === 'image' && (/\.gif($|[?#])/i.test(a.url) || /giphy\.com/i.test(a.url)) ? (
                                  <a key={idx} href={a.url} target="_blank" rel="noreferrer" className="block">
                                    <img src={a.url} alt={a.name} className="max-w-[200px] max-h-[200px] rounded-2xl" />
                                  </a>
                                ) : (
                                  <a
                                    key={idx}
                                    href={a.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className={`flex items-center gap-2 p-2 rounded-lg border text-xs ${
                                      isMe
                                        ? 'bg-black/20 border-white/20 hover:bg-black/30 text-white'
                                        : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100'
                                    }`}
                                  >
                                    {a.type === 'image' ? (
                                      <img src={a.url} alt={a.name} className="w-16 h-16 rounded object-cover border" />
                                    ) : (
                                      <Paperclip className="w-4 h-4 shrink-0" />
                                    )}
                                    <span className="truncate max-w-[120px]">{a.name}</span>
                                  </a>
                                ))}
                              </div>
                            )}
                          </div>
                          ); })()}

                          {/* Help articles a teammate shared: open in the help center */}
                          {Array.isArray(m.metadata?.articles) && m.metadata.articles.length > 0 && (
                            <div className="mt-1.5 flex flex-col gap-1.5 items-stretch w-full min-w-[220px]">
                              {m.metadata.articles.map((a: { id: string; title: string }) => (
                                <button key={a.id} onClick={() => openHelp({ kind: 'article', id: a.id })}
                                  className="text-left px-3 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 flex items-center gap-2.5">
                                  <span className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0" style={{ background: `${themeColor}1a`, color: themeColor }}><BookOpen className="w-4 h-4" /></span>
                                  <span className="flex-1 min-w-0 text-[13px] font-semibold text-slate-800 dark:text-slate-100 truncate">{a.title}</span>
                                  <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                                </button>
                              ))}
                            </div>
                          )}

                          {/* AI Agent: the help articles it answered from */}
                          {m.metadata?.type === 'ai_agent' && Array.isArray(m.metadata.sources) && m.metadata.sources.length > 0 && (
                            <div className="mt-1.5 flex flex-col gap-1 items-start">
                              <span className="px-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">{t('aiSources')}</span>
                              {m.metadata.sources.map((src: { id: string; title: string }) => (
                                <button key={src.id} onClick={() => openHelp({ kind: 'article', id: src.id })}
                                  className="text-left text-xs px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:underline flex items-center gap-1.5 max-w-full"
                                  style={{ color: themeColor }}>
                                  <span className="truncate">{src.title}</span><ChevronRight className="w-3 h-3 shrink-0" />
                                </button>
                              ))}
                            </div>
                          )}
                          {lastInGroup && (
                            <span className="mt-1 px-1 text-[11px] text-slate-400 dark:text-slate-500">
                              {!isMe && m.metadata?.type === 'ai_agent' && <span className="mr-1 px-1 py-px rounded bg-slate-200/70 dark:bg-slate-800 text-[9px] font-bold text-slate-500">{t('aiLabel')}</span>}
                              {!isMe && <>{m.sender.name} · </>}
                              <TimeHover iso={m.createdAt}>{shortAgo(m.createdAt) === 'Now' ? t('justNow') : shortAgo(m.createdAt)}</TimeHover>
                            </span>
                          )}
                        </div>
                      );
                    })}

                    {/* AI Agent: "Did that answer your question?" under its latest answer */}
                    {activeConv?.aiAgent?.state === 'active' && (() => {
                      const last = [...chatMessages].reverse().find(x => x.sender.type !== 'system');
                      if (!last || last.metadata?.type !== 'ai_agent' || !last.metadata?.askFeedback || last.metadata?.handoff) return null;
                      return (
                        <div className="self-start flex flex-col gap-2 max-w-[85%]">
                          <span className="px-1 text-xs text-slate-500 dark:text-slate-400">{t('aiHelpful')}</span>
                          <div className="flex gap-2">
                            <button disabled={aiBusy} onClick={() => sendAiFeedback('helpful')} className="text-xs font-semibold px-3 py-1.5 rounded-full text-white disabled:opacity-60" style={{ background: themeColor }}>{t('aiYes')}</button>
                            <button disabled={aiBusy} onClick={() => sendAiFeedback('not_helpful')} className="text-xs font-semibold px-3 py-1.5 rounded-full border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 disabled:opacity-60">{t('aiNo')}</button>
                          </div>
                        </div>
                      );
                    })()}

                    {/* Chat flow buttons under the bot's latest message */}
                    {liveFlow && activeConv?.bot && activeConv.bot.state !== 'handoff' && (
                      <>
                        <FlowChips buttons={flowButtons(liveFlow, activeConv.bot)} themeColor={themeColor} busy={flowBusy} onPick={runFlowAction} />
                        {flowError && <p className="text-xs text-red-500 self-end">{flowError}</p>}
                      </>
                    )}

                    {/* Agent typing */}
                    {agentTyping && (
                      <div className="self-start flex flex-col items-start max-w-[70%]">
                        <span className="text-[10px] text-slate-400 mb-1">{agentTyping} typing</span>
                        <div className="bg-white dark:bg-slate-900 border border-slate-200/50 dark:border-slate-800 p-3 rounded-2xl rounded-tl-none flex gap-1 items-center">
                          <span className="w-1.5 h-1.5 bg-slate-400 rounded-full typing-dot" />
                          <span className="w-1.5 h-1.5 bg-slate-400 rounded-full typing-dot" />
                          <span className="w-1.5 h-1.5 bg-slate-400 rounded-full typing-dot" />
                        </div>
                      </div>
                    )}

                    <div ref={messagesEndRef} />
                  </div>

                  {/* While the chat flow is running, typing is locked (the visitor uses the buttons) */}
                  {flowLocked ? (
                    <div className="p-3 bg-white dark:bg-slate-900 border-t border-slate-100 dark:border-slate-800">
                      <div className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-sm px-3 py-2.5 text-slate-400 select-none" aria-disabled="true">
                        {(flowIntake ? liveFlow?.detailsPlaceholder : liveFlow?.menuPlaceholder) || t('chooseOption')}
                      </div>
                    </div>
                  ) : (
                  <div className="p-3 bg-white dark:bg-slate-900 border-t border-slate-100 dark:border-slate-800 relative">

                    {isPendingNewConv && !pendingOutbound && !flowIntake && (
                      <ArticleSuggestions api={api} text={inputText} onOpen={id => openHelp({ kind: 'article', id })} />
                    )}

                    {/* While the AI Agent is answering, a person is always one tap away */}
                    {activeConv?.aiAgent?.state === 'active' && (
                      <div className="mb-2 flex justify-end">
                        <button disabled={aiBusy} onClick={() => sendAiFeedback('human')} className="text-xs font-semibold hover:underline disabled:opacity-60" style={{ color: themeColor }}>
                          {t('talkToPerson')}
                        </button>
                      </div>
                    )}

                    {sendError && (
                      <div className="mb-2 px-3 py-2 rounded-xl bg-red-50 dark:bg-red-500/10 text-red-700 dark:text-red-300 text-xs flex items-start gap-2" role="alert">
                        <span className="flex-1">{sendError}</span>
                        <button onClick={() => setSendError(null)} className="shrink-0 opacity-70 hover:opacity-100" aria-label="Dismiss"><X className="w-3.5 h-3.5" /></button>
                      </div>
                    )}

                    {/* Attached files, sent together with the message */}
                    {(pendingAttachments.length > 0 || uploading) && (
                      <div className="flex flex-wrap gap-2 pb-2">
                        {pendingAttachments.map((a, i) => (
                          <div key={`${a.url}-${i}`} className="relative">
                            {a.type === 'image' ? (
                              <img src={a.url} alt={a.name} className="w-14 h-14 rounded-lg object-cover border border-slate-200 dark:border-slate-700" />
                            ) : (
                              <div className="h-14 max-w-[150px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-200">
                                <Paperclip className="w-3.5 h-3.5 shrink-0" /><span className="truncate">{a.name}</span>
                              </div>
                            )}
                            <button
                              onClick={() => setPendingAttachments(prev => prev.filter((_, j) => j !== i))}
                              className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-slate-900 text-white flex items-center justify-center shadow"
                              title={`Remove ${a.name}`}
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                        {uploading && <div className="w-14 h-14 rounded-lg border border-dashed border-slate-300 flex items-center justify-center text-[10px] text-slate-400">{t('uploading')}</div>}
                      </div>
                    )}

                    {gifPicker && availability?.inputs?.gifs && (
                      <MessengerGifPicker api={api} t={t} onClose={() => setGifPicker(false)} onPick={g => {
                        setPendingAttachments(prev => [...prev, { name: g.title && g.title !== 'GIF' ? `${g.title.slice(0, 60)}.gif` : 'GIF', url: g.url, type: 'image' }]);
                        setGifPicker(false);
                        setTimeout(() => composerRef.current?.focus(), 0);
                      }} />
                    )}
                    <div
                      className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 transition-colors focus-within:border-[var(--composer-color)]"
                      style={{ ['--composer-color' as any]: themeColor }}
                    >
                      <input
                        type="file"
                        ref={fileInputRef}
                        onChange={handleFileUpload}
                        className="hidden"
                        multiple
                        accept="image/*,application/pdf"
                      />
                      {/* Enter sends; Shift+Enter starts a new line */}
                      <textarea
                        ref={composerRef}
                        rows={1}
                        value={inputText}
                        onChange={handleTextChange}
                        onPaste={handlePaste}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                            e.preventDefault();
                            handleSendMessage();
                          }
                        }}
                        placeholder={isPendingNewConv ? t('firstMessage') : t('message')}
                        aria-label="Message"
                        className="block w-full resize-none bg-transparent px-4 pt-3 pb-1 text-sm leading-relaxed text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none max-h-[140px] overflow-y-auto"
                      />
                      <div className="flex items-center gap-0.5 px-2 pb-2">
                        {canAttach && (
                        <button
                          onClick={() => fileInputRef.current?.click()}
                          disabled={uploading}
                          title="Attach a file"
                          className="w-8 h-8 flex items-center justify-center text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors disabled:opacity-40"
                        >
                          <Paperclip className="w-[18px] h-[18px]" />
                        </button>
                        )}
                        {canDictate && availability?.inputs?.mic !== false && (
                          <button
                            onClick={() => dictation.toggle()}
                            title={dictation.listening ? t('listening') : t('speak')}
                            aria-label={t('speak')}
                            aria-pressed={dictation.listening}
                            className={`w-8 h-8 flex items-center justify-center rounded-lg transition-colors ${dictation.listening ? 'bg-red-50 text-red-600 dark:bg-red-500/15 dark:text-red-400' : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'}`}
                          >
                            <Mic className={`w-[18px] h-[18px] ${dictation.listening ? 'animate-pulse' : ''}`} />
                          </button>
                        )}
                        {availability?.inputs?.gifs && (
                          <button
                            onClick={() => setGifPicker(v => !v)}
                            title={t('gif')}
                            aria-label={t('searchGifs')}
                            aria-pressed={gifPicker}
                            className={`h-8 px-1.5 flex items-center justify-center rounded-lg transition-colors ${gifPicker ? 'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-200' : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'}`}
                          >
                            <span className="text-[11px] font-bold border-[1.5px] border-current rounded px-1 leading-[14px]">GIF</span>
                          </button>
                        )}
                        {(dictation.listening || dictation.errorCode) && (
                          <span className={`ml-1 text-[11px] leading-tight truncate ${dictation.errorCode ? 'text-red-600 dark:text-red-400' : 'text-slate-500'}`}>
                            {dictation.listening ? t('listening') : dictation.errorCode === 'blocked' ? t('micBlocked') : t('micFailed')}
                          </span>
                        )}
                        <span className="flex-1" />
                        {(() => {
                          const canSend = (!!inputText.trim() || pendingAttachments.length > 0) && !uploading;
                          return (
                            <button
                              onClick={() => handleSendMessage()}
                              disabled={!canSend}
                              title="Send (Enter)"
                              className="w-8 h-8 rounded-full flex items-center justify-center transition-all active:scale-95 disabled:pointer-events-none"
                              style={canSend ? { background: themeColor, color: '#fff' } : { background: 'rgb(226 232 240)', color: 'rgb(148 163 184)' }}
                            >
                              <ArrowUp className="w-4 h-4" strokeWidth={2.5} />
                            </button>
                          );
                        })()}
                      </div>
                    </div>
                  </div>
                  )}
                </div>
              )}
            </div>

            {/* Attribution (Settings > General) */}
            {availability?.showAttribution !== false && (
              <div className="shrink-0 py-1.5 text-center text-[11px] text-slate-400 dark:text-slate-500 bg-white dark:bg-slate-900 border-t border-slate-100 dark:border-slate-800">
                {availability?.attributionText && availability.attributionText !== 'Powered by Chai Shots'
                  ? availability.attributionText
                  : '⚡ Powered by Chai Shots'}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Survey, popping up from the launcher (answers are saved after every step, one save after another) */}
      {showSurvey && survey && (
        <div className="mb-3">
          <SurveyCard key={survey.id} survey={survey} color={themeColor} t={t}
            onAnswer={(answers, done) => {
              surveyAnswered.current = true;
              const body = JSON.stringify({ customerId: guestIdRef.current, answers, done });
              surveySend.current = surveySend.current.then(() => api(`/api/messenger/outbound/${survey.id}/answers`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body })).catch(() => {});
            }}
            onClose={finished => {
              if (!finished && !surveyAnswered.current) outboundEventRef.current(survey.id, 'dismissed');
              surveyAnswered.current = false;
              setSurvey(null);
            }} />
        </div>
      )}

      {/* Proactive chat message, popping up from the launcher */}
      {showPreview && outboundChat && (
        <div className="mb-3 w-[300px] max-w-[calc(100vw-24px)] relative">
          <button onClick={dismissOutboundChat} aria-label="Dismiss" className="absolute -top-2 -right-2 w-6 h-6 rounded-full bg-slate-700 text-white flex items-center justify-center shadow z-10"><X className="w-3.5 h-3.5" /></button>
          <button onClick={openOutboundChat} className="w-full text-left rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl p-4">
            <span className="flex items-center gap-2 mb-1.5">
              {outboundChat.sender?.avatar
                ? <img src={outboundChat.sender.avatar} alt="" className="w-6 h-6 rounded-full object-cover" />
                : <span className="w-6 h-6 rounded-full text-white text-[11px] font-semibold flex items-center justify-center uppercase" style={{ background: themeColor }}>{(outboundChat.sender?.name || look.brandName).charAt(0)}</span>}
              <span className="text-xs text-slate-500">{outboundChat.sender?.name || look.brandName}</span>
            </span>
            <span className="block text-sm text-slate-800 dark:text-slate-100 line-clamp-4">{formatMarkdown(outboundChat.body)}</span>
          </button>
        </div>
      )}

      {/* Page banner: drawn here in the demo; embedded, the host page draws it (messenger.js) */}
      {!embedded && !fullscreen && banner && typeof document !== 'undefined' && createPortal(
        <div className={`fixed top-0 inset-x-0 z-[60] px-4 py-2.5 flex items-center gap-3 text-sm shadow ${banner.bannerStyle === 'promo' ? 'text-white' : 'bg-white text-slate-800 border-b border-slate-200'}`}
          style={banner.bannerStyle === 'promo' ? { background: themeColor } : undefined} role="status">
          <span className="flex-1 min-w-0 text-center">{formatMarkdown(banner.body)}</span>
          {banner.link && (
            <a href={banner.link.url} target="_blank" rel="noreferrer" onClick={() => outboundEventRef.current(banner.id, 'opened')} className="shrink-0 font-semibold underline">{banner.link.label}</a>
          )}
          <button onClick={() => { outboundEventRef.current(banner.id, 'dismissed'); setBanner(null); }} aria-label="Dismiss banner" className="shrink-0 opacity-70 hover:opacity-100"><X className="w-4 h-4" /></button>
        </div>,
        document.body,
      )}

      {/* Floating launcher bubble — uses themeColor (hidden in mobile apps or when turned off) */}
      {launcherShown && (
      <motion.button
        ref={launcherRef}
        whileHover={{ scale: 1.05 }}
        whileTap={{ scale: 0.95 }}
        onClick={() => setIsOpen(!isOpen)}
        aria-label={isOpen ? 'Close the Messenger' : launcherLabel || 'Open the Messenger'}
        className={`relative text-white rounded-full shadow-2xl transition-all flex items-center justify-center gap-2 border-none ${launcherSmall ? 'h-12 min-w-12' : 'h-14 min-w-14'} ${launcherLabel && !isOpen ? (launcherSmall ? 'px-3.5' : 'px-4') : ''}`}
        style={{ background: themeColor }}
      >
        {isOpen ? <X className={`${launcherSmall ? 'w-5 h-5' : 'w-6 h-6'} animate-fade-in`} />
          : m.launcherLogoUrl ? <img src={m.launcherLogoUrl} alt="" className={`${launcherSmall ? 'w-6 h-6' : 'w-7 h-7'} object-contain animate-fade-in`} />
          : <LauncherIcon className={`${launcherSmall ? 'w-5 h-5' : 'w-6 h-6'} animate-fade-in`} />}
        {launcherLabel && !isOpen && <span className={`font-semibold whitespace-nowrap ${launcherSmall ? 'text-[13px]' : 'text-sm'}`}>{launcherLabel}</span>}
        {m.unreadBadge && !isOpen && unreadTotal > 0 && (
          <span className="absolute -top-1 -right-1 min-w-5 h-5 px-1 rounded-full bg-red-500 text-white text-[11px] font-bold flex items-center justify-center ring-2 ring-white">
            {unreadTotal > 9 ? '9+' : unreadTotal}
          </span>
        )}
      </motion.button>
      )}
    </div>
    </MessengerTextProvider>
  );
};

export default MessengerWidget;
