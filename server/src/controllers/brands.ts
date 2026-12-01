import { Response } from 'express';
import { AuthenticatedRequest } from '../middleware/auth';
import { RepositoryFactory } from '../repositories/factory';
import { getActiveWorkspaceId } from '../context/tenant.context';
import { logAudit } from '../services/audit';
import { SocketService } from '../services/socket';
import { brandsOf, cleanBrands } from '../services/brands';

const wsRepo = () => RepositoryFactory.getWorkspaceRepository();

/** GET /api/brands — every teammate (the inbox shows each conversation's brand). */
export async function getBrands(_req: AuthenticatedRequest, res: Response) {
  try { return res.json(brandsOf(await wsRepo().findById(getActiveWorkspaceId()))); }
  catch (err: any) { return res.status(500).json({ error: err.message }); }
}

/** PUT /api/brands { brands } — admins: replace the list. Conversations of a deleted brand go back to the default brand. */
export async function saveBrands(req: AuthenticatedRequest, res: Response) {
  try {
    const wsId = getActiveWorkspaceId();
    const before = brandsOf(await wsRepo().findById(wsId));
    const checked = cleanBrands(req.body?.brands, before);
    if (checked.error) return res.status(400).json({ error: checked.error });
    const brands = checked.value!;
    await wsRepo().update(wsId, { brands });
    const added = brands.filter(b => !before.some(o => o.id === b.id)).map(b => b.name);
    const removedBrands = before.filter(o => !brands.some(b => b.id === o.id));
    const removed = removedBrands.map(b => b.name);
    // A deleted brand's conversations go back to the default brand
    if (removedBrands.length) {
      const ids = new Set(removedBrands.map(b => b.id));
      const convRepo = RepositoryFactory.getConversationRepository();
      for (const c of (await convRepo.findAll()).filter(c => c.brandId && ids.has(c.brandId))) {
        const updated = await convRepo.update(c.id, { brandId: undefined }, { touch: false });
        if (updated) SocketService.broadcastConversationUpdate(updated);
      }
    }
    await logAudit(req, 'settings.brands', [
      added.length ? `Added ${added.join(', ')}` : '',
      removed.length ? `Deleted ${removed.join(', ')}` : '',
    ].filter(Boolean).join('; ') || 'Changed brands', { details: { count: brands.length } });
    SocketService.emitGlobal('brands:changed', {});
    return res.json(brands);
  } catch (err: any) { return res.status(500).json({ error: err.message }); }
}
