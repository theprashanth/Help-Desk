/**
 * City and country from an IP address, for a customer's session when their Messenger didn't send one
 * (e.g. an app on a phone whose network blocks the lookup). Uses ipapi.co, like the website Messenger.
 * Results are kept in memory for a day; lookups never hold a request up for more than 3 seconds.
 */
const cache = new Map<string, { at: number; geo: { country: string; ip?: string } | null }>();
const DAY = 24 * 3600_000;

const isPrivate = (ip: string) =>
  !ip || ip === '::1' || /^(::ffff:)?(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(ip) || /^f[cd]/i.test(ip);

async function lookup(ip: string) {
  const key = isPrivate(ip) ? 'self' : ip;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < DAY) return hit.geo;
  let geo: { country: string; ip?: string } | null = null;
  try {
    // A private address (this server on your own network, in development): look up the network's public IP
    const url = key === 'self' ? 'https://ipapi.co/json/' : `https://ipapi.co/${encodeURIComponent(ip.replace(/^::ffff:/, ''))}/json/`;
    const r = await fetch(url, { headers: { 'User-Agent': 'HelpDesk-Server/1.0' }, signal: AbortSignal.timeout(3000) });
    const d: any = await r.json();
    if (d?.country_name) geo = { country: d.city ? `${d.city}, ${d.country_name}` : d.country_name, ip: d.ip };
  } catch { /* no location this time */ }
  cache.set(key, { at: Date.now(), geo });
  return geo;
}

/** The session with country (and ip) filled in from the request's IP, if it had none. */
export async function withLocation<T extends Record<string, any> | undefined | null>(session: T, ip?: string): Promise<T> {
  if (!session || typeof session !== 'object' || session.country) return session;
  const geo = await lookup(ip || '');
  return geo ? ({ ...session, country: geo.country, ip: session.ip || geo.ip } as T) : session;
}
