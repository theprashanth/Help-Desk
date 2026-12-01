import crypto from 'crypto';
import { Request } from 'express';
import { Brand, MessengerAppearance, Workspace } from '../../../shared/src/types';
import { normaliseDomain } from './messenger';

/*
 * Settings › Brands: extra brands served from one workspace. The Messenger settings are the default
 * brand; each extra brand overrides its name, colour, logo and texts for the websites it's on.
 */

export const MAX_BRANDS = 20;
const HEX = /^#[0-9a-f]{6}$/i;
const OWN_LOGO = /^(https?:\/\/[^/]+)?\/uploads\/logo-[a-z0-9-]+\.(png|jpe?g|gif|webp)$/i;

export const brandsOf = (ws?: Workspace | null): Brand[] => (Array.isArray(ws?.brands) ? ws!.brands! : []);

/** Validate the whole list sent by Settings › Brands. Keeps ids and creation dates of existing brands. */
export function cleanBrands(input: unknown, before: Brand[]): { value?: Brand[]; error?: string } {
  if (!Array.isArray(input)) return { error: 'brands must be a list' };
  if (input.length > MAX_BRANDS) return { error: `At most ${MAX_BRANDS} brands` };
  const out: Brand[] = [];
  const seenDomains = new Map<string, string>();
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') return { error: 'Every brand must be an object' };
    const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 60) : '';
    if (!name) return { error: 'Every brand needs a name' };
    if (out.some(b => b.name.toLowerCase() === name.toLowerCase())) return { error: `There are two brands called “${name}”` };
    const old = typeof raw.id === 'string' ? before.find(b => b.id === raw.id) : undefined;
    const text = (v: unknown, max: number, label: string): string | undefined | Error => {
      if (v === undefined || v === null || v === '') return undefined;
      if (typeof v !== 'string' || v.trim().length > max) return new Error(`${label} for “${name}” can be at most ${max} characters`);
      return v.trim() || undefined;
    };
    const greeting = text(raw.greeting, 80, 'The greeting');
    const welcome = text(raw.welcome, 300, 'The welcome message');
    if (greeting instanceof Error) return { error: greeting.message };
    if (welcome instanceof Error) return { error: welcome.message };
    if (raw.themeColor && (typeof raw.themeColor !== 'string' || !HEX.test(raw.themeColor))) return { error: `The colour for “${name}” must be a hex colour like #1E293B` };
    if (raw.logoUrl && (typeof raw.logoUrl !== 'string' || !OWN_LOGO.test(raw.logoUrl))) return { error: `Upload the logo for “${name}” here (PNG, JPG, GIF or WebP)` };
    const domains: string[] = [];
    for (const d of Array.isArray(raw.domains) ? raw.domains.slice(0, 20) : []) {
      if (typeof d !== 'string' || !d.trim()) continue;
      const n = normaliseDomain(d);
      if (!n) return { error: `“${d}” isn’t a valid domain (for “${name}”)` };
      const bare = n.replace(/^\*\./, '');
      if (seenDomains.has(bare) && seenDomains.get(bare) !== name) return { error: `${bare} is used by both “${seenDomains.get(bare)}” and “${name}”` };
      seenDomains.set(bare, name);
      if (!domains.includes(bare)) domains.push(bare);
    }
    out.push({
      id: old?.id || `brand_${crypto.randomBytes(5).toString('hex')}`,
      name,
      ...(raw.themeColor ? { themeColor: raw.themeColor } : {}),
      ...(raw.logoUrl ? { logoUrl: raw.logoUrl } : {}),
      ...(greeting ? { greeting } : {}),
      ...(welcome ? { welcome } : {}),
      domains,
      createdAt: old?.createdAt || new Date().toISOString(),
    });
  }
  return { value: out };
}

/** The brand a domain belongs to: an exact match first, then the nearest parent domain. */
function brandForHost(brands: Brand[], host: string): Brand | undefined {
  const h = host.toLowerCase().replace(/:\d+$/, '');
  if (!h) return undefined;
  return brands.find(b => b.domains.includes(h))
    || brands.find(b => b.domains.some(d => h.endsWith(`.${d}`)));
}

/**
 * Which brand a Messenger request is for: the X-Brand-Id header (ChaiShots('boot', { brand_id })),
 * then the website the Messenger is on (X-Host). null = the default brand (the Messenger settings).
 */
export function brandForRequest(ws: Workspace | null | undefined, req: Request): Brand | null {
  const brands = brandsOf(ws);
  if (!brands.length) return null;
  const id = String(req.headers['x-brand-id'] || req.query.brand || '').trim();
  if (id) {
    const byId = brands.find(b => b.id === id);
    if (byId) return byId;
  }
  const host = String(req.headers['x-host'] || '').trim();
  return (host && brandForHost(brands, host)) || null;
}

/** The Messenger look with a brand's overrides on top. */
export function brandedLook(look: MessengerAppearance, brand: Brand | null): MessengerAppearance {
  if (!brand) return look;
  return {
    ...look,
    brandName: brand.name,
    ...(brand.themeColor ? { themeColor: brand.themeColor, themeColorDark: undefined } : {}),
    // Never another brand's logo: no logo of its own = the first letter of its name
    logoUrl: brand.logoUrl, launcherLogoUrl: undefined,
    ...(brand.greeting ? { greeting: brand.greeting } : {}),
    ...(brand.welcome !== undefined ? { welcome: brand.welcome } : {}),
  };
}

/**
 * The workspace as a conversation's customer should see it: a branded conversation uses the brand's
 * name wherever the workspace's customer-facing name appears (auto-replies, emails).
 */
export function brandedWorkspace<T extends Workspace | null | undefined>(ws: T, conv?: { brandId?: string } | null): T {
  if (!ws || !conv?.brandId) return ws;
  const brand = brandsOf(ws).find(b => b.id === conv.brandId);
  return brand ? { ...ws, customerFacingName: brand.name } : ws;
}
