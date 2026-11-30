import crypto from 'crypto';
import dns from 'dns/promises';
import fs from 'fs';
import net from 'net';
import path from 'path';
import multer from 'multer';
import { Response } from 'express';
import { AuthenticatedRequest } from '../middleware/auth';
import { uploadDir } from '../middleware/upload';
import { uploadsUrl } from '../services/publicUrl';
import { logAudit } from '../services/audit';

/*
 * Settings › Messenger › Widget › Appearance: logo uploads and "Import your style" (brand colour and logo
 * read from your website).
 */

const admin = (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) { res.status(401).json({ error: 'Unauthenticated' }); return false; }
  if (req.user.role !== 'admin') { res.status(403).json({ error: 'Only admins can change the Messenger', code: 'admin_only' }); return false; }
  return true;
};

const LOGO_TYPES: Record<string, string> = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp' };
const LOGO_MAX = 1024 * 1024;
const logoName = (ext: string) => `logo-${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`;

const logoUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, uploadDir),
    filename: (_req, file, cb) => cb(null, logoName(LOGO_TYPES[file.mimetype] || '.png')),
  }),
  limits: { fileSize: LOGO_MAX, files: 1 },
  fileFilter: (_req, file, cb) => (LOGO_TYPES[file.mimetype] ? cb(null, true) : cb(new Error('Logos must be PNG, JPG, GIF or WebP images'))),
}).single('file');

/** POST /api/messenger/logo (multipart "file") — admins. Returns { url }. */
export function uploadMessengerLogo(req: AuthenticatedRequest, res: Response) {
  if (!admin(req, res)) return;
  logoUpload(req as any, res as any, (err: any) => {
    if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'The logo must be at most 1 MB' : err.message });
    const file = (req as any).file;
    if (!file) return res.status(400).json({ error: 'Choose an image' });
    return res.status(201).json({ url: `${uploadsUrl(req)}${file.filename}` });
  });
}

// ── Import your style ───────────────────────────────────────────────────────

/** Never fetch our own network: loopback, private, link-local, CGNAT, multicast or unspecified addresses. */
const blocked = new net.BlockList();
for (const [ip, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) blocked.addSubnet(ip, bits, 'ipv4');
for (const [ip, bits] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]] as const) blocked.addSubnet(ip, bits, 'ipv6');
// (IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1 are checked against the IPv4 rules by BlockList itself)

async function publicUrl(raw: string): Promise<URL> {
  let u: URL;
  try { u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`); } catch { throw new Error('Enter a website address, e.g. https://yourcompany.com'); }
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('Only http and https websites can be imported');
  if (u.username || u.password) throw new Error('Enter a plain website address');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const addrs = net.isIP(host) ? [{ address: host, family: net.isIP(host) }] : await dns.lookup(host, { all: true }).catch(() => []);
  if (!addrs.length) throw new Error(`Couldn’t find ${u.hostname}`);
  if (addrs.some(a => blocked.check(a.address, a.family === 6 ? 'ipv6' : 'ipv4'))) throw new Error('That address isn’t a public website');
  return u;
}

/** GET a public URL (redirects re-checked), at most `max` bytes. */
async function safeFetch(raw: string, max: number, accept = '*/*'): Promise<{ url: URL; type: string; body: Buffer }> {
  let url = await publicUrl(raw);
  for (let hop = 0; hop < 4; hop++) {
    const r = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ChaiShotsStyleImport/1.0)', Accept: accept } });
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { url = await publicUrl(new URL(r.headers.get('location')!, url).href); continue; }
    if (!r.ok) throw new Error(`${url.hostname} answered ${r.status}`);
    const reader = r.body?.getReader();
    const chunks: Buffer[] = [];
    let size = 0;
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > max) { reader.cancel().catch(() => {}); break; }
      chunks.push(Buffer.from(value));
    }
    return { url, type: (r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase(), body: Buffer.concat(chunks) };
  }
  throw new Error('Too many redirects');
}

/** "#abc" / "#AABBCC" / "rgb(1,2,3)" → "#AABBCC" */
function toHex(c: string): string | null {
  const s = c.trim().toLowerCase();
  let m = s.match(/^#([0-9a-f]{3})$/);
  if (m) return `#${m[1].split('').map(x => x + x).join('')}`.toUpperCase();
  m = s.match(/^#([0-9a-f]{6})$/);
  if (m) return `#${m[1]}`.toUpperCase();
  m = s.match(/^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})/);
  if (m) return `#${[m[1], m[2], m[3]].map(n => Math.min(255, +n).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
  return null;
}
/** Brand-like: not near white/black/grey. */
function colourful(hex: string): boolean {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const sat = max === min ? 0 : (max - min) / (1 - Math.abs(2 * l - 1));
  return sat > 0.25 && l > 0.12 && l < 0.88;
}
const attr = (tag: string, name: string) => tag.match(new RegExp(`${name}\\s*=\\s*["']([^"']*)["']`, 'i'))?.[1];

/** POST /api/messenger/import-style { url } — admins. Returns { themeColor, colors, logoUrl, site }. */
export async function importStyle(req: AuthenticatedRequest, res: Response) {
  if (!admin(req, res)) return;
  const raw = String(req.body?.url || '').trim();
  if (!raw || raw.length > 300) return res.status(400).json({ error: 'Enter your website address, e.g. https://yourcompany.com' });
  try {
    const page = await safeFetch(raw, 1_500_000, 'text/html');
    const html = page.body.toString('utf8');
    const base = page.url;
    const tags = html.match(/<(meta|link|img)\b[^>]*>/gi) || [];

    // Colours: the site's declared theme colour first, then the most used brand-like colours in its CSS
    const declared: string[] = [];
    for (const t of tags) {
      const name = (attr(t, 'name') || attr(t, 'property') || '').toLowerCase();
      if (/^<meta/i.test(t) && (name === 'theme-color' || name === 'msapplication-tilecolor')) { const h = toHex(attr(t, 'content') || ''); if (h) declared.push(h); }
    }
    const manifestHref = tags.find(t => /^<link/i.test(t) && /rel\s*=\s*["'][^"']*manifest/i.test(t));
    if (manifestHref && attr(manifestHref, 'href')) {
      try {
        const m = JSON.parse((await safeFetch(new URL(attr(manifestHref, 'href')!, base).href, 200_000, 'application/json')).body.toString('utf8'));
        for (const k of ['theme_color', 'background_color']) { const h = typeof m[k] === 'string' ? toHex(m[k]) : null; if (h) declared.push(h); }
      } catch { /* no manifest */ }
    }
    let css = (html.match(/<style\b[^>]*>[\s\S]*?<\/style>/gi) || []).join('\n') + '\n' + (html.match(/style\s*=\s*"[^"]*"/gi) || []).join('\n');
    const sheets = tags.filter(t => /^<link/i.test(t) && /rel\s*=\s*["']stylesheet/i.test(t)).map(t => attr(t, 'href')).filter(Boolean).slice(0, 2) as string[];
    for (const href of sheets) { try { css += '\n' + (await safeFetch(new URL(href, base).href, 1_000_000, 'text/css')).body.toString('utf8'); } catch { /* skip */ } }
    const counts = new Map<string, number>();
    for (const m of css.match(/#[0-9a-f]{6}\b|#[0-9a-f]{3}\b|rgba?\([^)]{5,40}\)/gi) || []) {
      const h = toHex(m);
      if (h && colourful(h)) counts.set(h, (counts.get(h) || 0) + 1);
    }
    const used = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([h]) => h);
    const colors = Array.from(new Set([...declared.filter(colourful), ...used])).slice(0, 6);

    // Logo: app icon (square, crisp) first, then large favicons, then an <img> that looks like the logo
    const icons = tags.filter(t => /^<link/i.test(t) && /rel\s*=\s*["'][^"']*(apple-touch-icon|icon)/i.test(t))
      .map(t => ({ href: attr(t, 'href') || '', apple: /apple-touch-icon/i.test(t), size: parseInt((attr(t, 'sizes') || '0').split('x')[0], 10) || 0 }))
      .filter(i => i.href && !/\.svg(\?|$)/i.test(i.href) && !/\.ico(\?|$)/i.test(i.href))
      .sort((a, b) => Number(b.apple) - Number(a.apple) || b.size - a.size);
    const imgs = tags.filter(t => /^<img/i.test(t) && /logo/i.test(t)).map(t => attr(t, 'src') || '').filter(h => h && !/\.svg(\?|$)/i.test(h) && !h.startsWith('data:'));
    let logoUrl: string | null = null;
    for (const href of [...icons.map(i => i.href), ...imgs].slice(0, 5)) {
      try {
        const img = await safeFetch(new URL(href, base).href, LOGO_MAX, 'image/*');
        const ext = LOGO_TYPES[img.type];
        if (!ext || img.body.length < 100) continue;
        const name = logoName(ext);
        await fs.promises.writeFile(path.join(uploadDir, name), img.body);
        logoUrl = `${uploadsUrl(req)}${name}`;
        break;
      } catch { /* try the next one */ }
    }

    await logAudit(req, 'settings.messenger', `Imported the Messenger style from ${base.hostname}`);
    return res.json({ site: base.hostname, themeColor: colors[0] || null, colors, logoUrl });
  } catch (e: any) {
    return res.status(400).json({ error: e.message || 'Couldn’t read that website' });
  }
}

export const _forTests = { toHex, colourful, publicUrl };
