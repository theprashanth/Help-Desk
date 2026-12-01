import React from 'react';
import { MessageSquare, HelpCircle, Headset } from 'lucide-react';
import { MessengerAppearance, MessengerFont, MessengerHomeCard } from '../../../../shared/src/types';

/** Home screen cards shown when none are chosen (today's home screen), in order. */
export const DEFAULT_HOME_CARDS: MessengerHomeCard[] = ['issues', 'start', 'tickets', 'help', 'recent'];

/*
 * Settings › Messenger › Widget › Appearance: everything both the real Messenger and the settings preview
 * need to draw the chosen look. Unset options mean the Messenger looks exactly as it always did.
 */

export const MESSENGER_FONTS: { id: MessengerFont; label: string; google?: string }[] = [
  { id: 'system', label: 'System default' },
  { id: 'inter', label: 'Inter', google: 'Inter' },
  { id: 'roboto', label: 'Roboto', google: 'Roboto' },
  { id: 'open-sans', label: 'Open Sans', google: 'Open Sans' },
  { id: 'lato', label: 'Lato', google: 'Lato' },
  { id: 'poppins', label: 'Poppins', google: 'Poppins' },
  { id: 'nunito', label: 'Nunito', google: 'Nunito' },
  { id: 'montserrat', label: 'Montserrat', google: 'Montserrat' },
  { id: 'noto-sans', label: 'Noto Sans', google: 'Noto Sans' },
];

/** CSS font-family for a font choice (undefined = keep the page's font). */
export function fontFamily(font?: MessengerFont): string | undefined {
  const f = MESSENGER_FONTS.find(x => x.id === font);
  return f?.google ? `'${f.google}', ui-sans-serif, system-ui, sans-serif` : undefined;
}

/** Adds the Google Fonts stylesheet for a font once per page. */
export function loadFont(font?: MessengerFont) {
  const f = MESSENGER_FONTS.find(x => x.id === font);
  if (!f?.google || typeof document === 'undefined') return;
  const id = `messenger-font-${f.id}`;
  if (document.getElementById(id)) return;
  const link = document.createElement('link');
  link.id = id;
  link.rel = 'stylesheet';
  link.href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(f.google)}:wght@400;500;600;700&display=swap`;
  document.head.appendChild(link);
}

export const CORNER_RADIUS: Record<NonNullable<MessengerAppearance['corners']>, number> = { rounded: 24, soft: 12, square: 0 };

export const LAUNCHER_ICONS: { id: NonNullable<MessengerAppearance['launcherIcon']>; label: string; Icon: React.FC<{ className?: string }> }[] = [
  { id: 'chat', label: 'Chat bubble', Icon: MessageSquare },
  { id: 'question', label: 'Question mark', Icon: HelpCircle },
  { id: 'headset', label: 'Headset', Icon: Headset },
];
export const launcherIcon = (id?: MessengerAppearance['launcherIcon']) => (LAUNCHER_ICONS.find(i => i.id === id) || LAUNCHER_ICONS[0]).Icon;

/** Header background: a soft gradient (today's look) or one solid colour. */
export const headerBackground = (color: string, style?: MessengerAppearance['headerStyle'], gradient?: MessengerAppearance['headerGradient']) =>
  style === 'solid' ? color
    : gradient?.to ? `linear-gradient(${gradient.angle || 135}deg, ${color}, ${gradient.to})`
    : `linear-gradient(${gradient?.angle || 135}deg, ${color}ee, ${color})`;

/** Follows the visitor's device light/dark setting. */
export function usePrefersDark(): boolean {
  const media = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null);
  const [dark, setDark] = React.useState(() => !!media()?.matches);
  React.useEffect(() => {
    const query = media();
    if (!query) return;
    const on = (e: MediaQueryListEvent) => setDark(e.matches);
    query.addEventListener?.('change', on);
    return () => query.removeEventListener?.('change', on);
  }, []);
  return dark;
}
