import { Response } from 'express';
import { AuthenticatedRequest } from '../middleware/auth';

/**
 * GIF search for the reply box (⋯ › GIFs) and the Messenger, through GIPHY. The key is saved in
 * Settings › Integrations (or GIPHY_API_KEY on the server); without one the picker still lets a
 * teammate paste a GIF link.
 */
type Gif = { id: string; title: string; preview: string; url: string; width: number; height: number };

const cache = new Map<string, { at: number; gifs: Gif[] }>();

/** GET /api/gifs?q=thanks — trending when q is empty. */
export async function searchGifs(req: AuthenticatedRequest, res: Response) {
  return gifSearch(req, res);
}

/**
 * GET /api/messenger/gifs?q= — the same search for customers (Messenger and SDK composer), when
 * Settings › Security › Attachments › GIFs is on.
 */
export async function messengerGifs(req: AuthenticatedRequest, res: Response) {
  const { attachmentPolicyOf } = await import('../services/securityPolicies');
  const { RepositoryFactory } = await import('../repositories/factory');
  const { getActiveWorkspaceId } = await import('../context/tenant.context');
  const ws = await RepositoryFactory.getWorkspaceRepository().findById(getActiveWorkspaceId());
  if (attachmentPolicyOf(ws).inputs.gifs === false) return res.json({ enabled: false, gifs: [] });
  return gifSearch(req, res);
}

async function gifSearch(req: AuthenticatedRequest, res: Response) {
  const { RepositoryFactory } = await import('../repositories/factory');
  const { getActiveWorkspaceId } = await import('../context/tenant.context');
  const { giphyKeyOf, giphyBase } = await import('../services/giphy');
  const key = giphyKeyOf(await RepositoryFactory.getWorkspaceRepository().findById(getActiveWorkspaceId()));
  if (!key) return res.json({ enabled: false, gifs: [] });
  const q = String(req.query.q || '').trim().slice(0, 100);
  const cacheKey = `${key.slice(-6)}:${q}`;
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < 10 * 60_000) return res.json({ enabled: true, gifs: hit.gifs });
  const params = new URLSearchParams({ api_key: key, limit: '24', rating: 'g' });
  if (q) params.set('q', q);
  try {
    const r = await fetch(`${giphyBase()}/v1/gifs/${q ? 'search' : 'trending'}?${params}`, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) return res.status(502).json({ error: `GIPHY answered ${r.status}. Check the GIPHY key in Settings › Integrations.` });
    const data: any = await r.json();
    const gifs: Gif[] = (data?.data || []).map((g: any) => {
      const full = g.images?.downsized || g.images?.original || {};
      const small = g.images?.fixed_width || full;
      return { id: String(g.id), title: String(g.title || 'GIF'), preview: small.url, url: full.url, width: Number(full.width) || 0, height: Number(full.height) || 0 };
    }).filter((g: Gif) => g.url && g.preview);
    cache.set(cacheKey, { at: Date.now(), gifs });
    if (cache.size > 200) cache.delete(cache.keys().next().value!);
    return res.json({ enabled: true, gifs });
  } catch (e: any) {
    return res.status(502).json({ error: `Couldn't reach GIPHY: ${e.message}` });
  }
}
