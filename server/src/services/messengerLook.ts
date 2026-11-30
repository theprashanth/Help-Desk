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
