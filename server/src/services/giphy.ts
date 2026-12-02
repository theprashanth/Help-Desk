import { Workspace } from '../../../shared/src/types';

/**
 * The GIPHY key for GIF search: the one saved in Settings › Integrations (kept with the workspace, so it
 * survives deploys and server moves), else GIPHY_API_KEY from the server's environment.
 */
export function giphyKeyOf(ws?: Workspace | null): string {
  return ws?.integrations?.giphy?.apiKey?.trim() || process.env.GIPHY_API_KEY || '';
}

/** GIPHY's address (GIPHY_API_BASE points tests at a local stand-in). */
export const giphyBase = () => process.env.GIPHY_API_BASE || 'https://api.giphy.com';
