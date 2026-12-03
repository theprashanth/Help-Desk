import { MessengerAppearance } from '../../../shared/src/types';

/*
 * Settings › Messenger › Widget › Appearance: validation for the look options. Every option is optional;
 * unset means the Messenger looks exactly as it always did.
 */

export const MESSENGER_FONTS = ['system', 'inter', 'roboto', 'poppins', 'lato', 'open-sans', 'nunito', 'montserrat', 'noto-sans'] as const;
const HEX = /^#[0-9a-f]{6}$/i;
/** Logos must be files uploaded here (Settings › Widget), never an arbitrary outside address. */
const OWN_LOGO = /^(https?:\/\/[^/]+)?\/uploads\/logo-[a-z0-9-]+\.(png|jpe?g|gif|webp)$/i;

/** Copies the valid look fields from `input` onto `next`; returns an error message or null. */
export function applyLook(input: any, next: Partial<MessengerAppearance>): string | null {
  const oneOf = <K extends keyof MessengerAppearance>(k: K, allowed: readonly string[]) => {
    if (input[k] === undefined) return null;
    if (!allowed.includes(input[k])) return `${String(k)} must be one of ${allowed.join(', ')}`;
    (next as any)[k] = input[k];
    return null;
  };
  const bool = (k: keyof MessengerAppearance) => {
    if (input[k] === undefined) return null;
    if (typeof input[k] !== 'boolean') return `${String(k)} must be true or false`;
    (next as any)[k] = input[k];
    return null;
  };
  const px = (k: 'launcherSide' | 'launcherBottom') => {
    if (input[k] === undefined) return null;
    const n = Number(input[k]);
    if (!Number.isInteger(n) || n < 0 || n > 200) return `${k} must be between 0 and 200 pixels`;
    next[k] = n;
    return null;
  };
  const logo = (k: 'logoUrl' | 'launcherLogoUrl') => {
    if (input[k] === undefined) return null;
    if (input[k] === '' || input[k] === null) { delete next[k]; return null; }
    if (typeof input[k] !== 'string' || !OWN_LOGO.test(input[k])) return 'Upload the logo here (PNG, JPG, GIF or WebP)';
    next[k] = input[k];
    return null;
  };

  if (input.themeColorDark !== undefined) {
    if (input.themeColorDark === '' || input.themeColorDark === null) delete next.themeColorDark;
    else if (typeof input.themeColorDark !== 'string' || !HEX.test(input.themeColorDark)) return 'themeColorDark must be a hex color like #1E293B';
    else next.themeColorDark = input.themeColorDark;
  }
  if (input.homeColor !== undefined) {
    if (input.homeColor === '' || input.homeColor === null) delete next.homeColor;
    else if (typeof input.homeColor !== 'string' || !HEX.test(input.homeColor)) return 'homeColor must be a hex color like #000000';
    else next.homeColor = input.homeColor;
  }
  if (input.headerGradient !== undefined) {
    const g = input.headerGradient || {};
    if (g.to !== undefined && g.to !== '' && (typeof g.to !== 'string' || !HEX.test(g.to))) return 'The gradient colour must be a hex color like #1E293B';
    if (g.angle !== undefined && ![90, 135, 180].includes(g.angle)) return 'The gradient direction must be across, diagonal or down';
    next.headerGradient = { ...(g.to ? { to: g.to } : {}), ...(g.angle ? { angle: g.angle } : {}) };
  }
  if (input.launcherLabel !== undefined) {
    if (typeof input.launcherLabel !== 'string' || input.launcherLabel.trim().length > 30) return 'The launcher label can be at most 30 characters';
    next.launcherLabel = input.launcherLabel.trim();
  }
  if (input.avatars !== undefined) {
    const a = input.avatars;
    if (!a || !['online', 'chosen', 'none'].includes(a.mode)) return 'avatars.mode must be online, chosen or none';
    const ids = Array.isArray(a.ids) ? a.ids.filter((x: unknown) => typeof x === 'string').slice(0, 3) : [];
    if (a.mode === 'chosen' && !ids.length) return 'Choose at least one teammate to show';
    next.avatars = { mode: a.mode, ...(a.mode === 'chosen' ? { ids } : {}) };
  }
  if (input.home !== undefined) {
    const h = input.home;
    if (!h || typeof h !== 'object') return 'home must be an object';
    const CARDS = ['issues', 'start', 'tickets', 'help', 'recent', 'links'];
    const cards = Array.isArray(h.cards) ? h.cards.filter((c: unknown, i: number, a: unknown[]) => typeof c === 'string' && CARDS.includes(c) && a.indexOf(c) === i) : undefined;
    const str = (v: unknown, max: number, name: string) => {
      if (v === undefined || v === null) return undefined;
      if (typeof v !== 'string' || v.trim().length > max) throw new Error(`${name} can be at most ${max} characters`);
      return v.trim() || undefined;
    };
    try {
      const links = Array.isArray(h.links) ? h.links.slice(0, 5).map((l: any) => {
        const label = str(l?.label, 40, 'A link label');
        const url = String(l?.url || '').trim();
        if (!label) throw new Error('Every quick link needs a label');
        if (!/^https:\/\/[^\s<>"]{3,500}$/i.test(url)) throw new Error(`“${label}” needs a web address starting with https://`);
        return { label, url };
      }) : undefined;
      const heading = str(h.heading, 60, 'The heading'), subheading = str(h.subheading, 60, 'The second line'), startLabel = str(h.startLabel, 40, 'The button text');
      next.home = {
        ...(cards ? { cards } : {}),
        ...(heading ? { heading } : {}),
        ...(subheading ? { subheading } : {}),
        ...(typeof h.greetUser === 'boolean' ? { greetUser: h.greetUser } : {}),
        ...(typeof h.showHeading === 'boolean' ? { showHeading: h.showHeading } : {}),
        ...(startLabel ? { startLabel } : {}),
        ...(links ? { links } : {}),
      };
    } catch (e: any) { return e.message; }
  }
  if (input.conversation !== undefined) {
    const c = input.conversation || {};
    for (const k of ['showReplyTime', 'allowNewWhileOpen']) if (c[k] !== undefined && typeof c[k] !== 'boolean') return `conversation.${k} must be true or false`;
    next.conversation = {
      ...(typeof c.showReplyTime === 'boolean' ? { showReplyTime: c.showReplyTime } : {}),
      ...(typeof c.allowNewWhileOpen === 'boolean' ? { allowNewWhileOpen: c.allowNewWhileOpen } : {}),
    };
  }
  if (input.visibility !== undefined) {
    const v = input.visibility || {};
    const pick = (k: string, allowed: string[]) => (v[k] === undefined ? undefined : allowed.includes(v[k]) ? v[k] : null);
    const pages = pick('pages', ['all', 'only', 'except']), audience = pick('audience', ['everyone', 'users', 'visitors']);
    const schedule = pick('schedule', ['always', 'office', 'office-launcher']), devices = pick('devices', ['all', 'desktop', 'mobile']);
    if (pages === null || audience === null || schedule === null || devices === null) return 'visibility has an unknown option';
    const patterns: string[] = Array.isArray(v.patterns) ? v.patterns.filter((x: unknown) => typeof x === 'string').map((x: string) => x.trim()).filter(Boolean).slice(0, 20) : [];
    if (patterns.some(x => x.length > 200)) return 'Page rules can be at most 200 characters';
    if ((pages === 'only' || pages === 'except') && !patterns.length) return 'Add at least one page address';
    next.visibility = { ...(pages ? { pages } : {}), ...(patterns.length ? { patterns } : {}), ...(audience ? { audience } : {}), ...(schedule ? { schedule } : {}), ...(devices ? { devices } : {}) };
  }
  return oneOf('colorScheme', ['light', 'dark', 'system'])
    || oneOf('launcherIcon', ['chat', 'question', 'headset'])
    || oneOf('launcherSize', ['standard', 'small'])
    || oneOf('font', MESSENGER_FONTS)
    || oneOf('headerStyle', ['gradient', 'solid'])
    || oneOf('corners', ['rounded', 'soft', 'square'])
    || bool('unreadBadge')
    || px('launcherSide') || px('launcherBottom')
    || logo('logoUrl') || logo('launcherLogoUrl');
}
