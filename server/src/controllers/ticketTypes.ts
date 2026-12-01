import { Response } from 'express';
import { AuthenticatedRequest } from '../middleware/auth';
import { RepositoryFactory } from '../repositories/factory';
import { getActiveWorkspaceId } from '../context/tenant.context';
import { logAudit } from '../services/audit';
import { SocketService } from '../services/socket';
import { cleanTicketTypes, customerTicketTypes, ticketTypesOf } from '../services/ticketTypes';

/** GET /api/ticket-types — every teammate (archived ones included, so old tickets still show their type). */
export async function getTicketTypes(_req: AuthenticatedRequest, res: Response) {
  try { return res.json(await ticketTypesOf()); }
  catch (err: any) { return res.status(500).json({ error: err.message }); }
}

/** PUT /api/ticket-types { types } — admins: replace the list. */
export async function saveTicketTypes(req: AuthenticatedRequest, res: Response) {
  try {
    const before = await ticketTypesOf();
    const checked = cleanTicketTypes(req.body?.types, before);
    if (checked.error) return res.status(400).json({ error: checked.error });
    const types = checked.value!;
    // Types with tickets can be archived but not deleted, so those tickets keep their fields
    const removed = before.filter(b => !types.some(t => t.id === b.id));
    if (removed.length) {
      const used = new Set((await RepositoryFactory.getConversationRepository().findAll()).map(c => c.ticketTypeId).filter(Boolean));
      const inUse = removed.find(r => used.has(r.id));
      if (inUse) return res.status(400).json({ error: `“${inUse.name}” has tickets, so it can be archived but not deleted` });
    }
    await RepositoryFactory.getWorkspaceRepository().update(getActiveWorkspaceId(), { ticketTypes: types });
    const added = types.filter(t => !before.some(b => b.id === t.id)).map(t => t.name);
    await logAudit(req, 'settings.ticket_types', [
      added.length ? `Added ${added.join(', ')}` : '',
      removed.length ? `Deleted ${removed.map(r => r.name).join(', ')}` : '',
    ].filter(Boolean).join('; ') || 'Changed ticket types', { details: { count: types.length } });
    SocketService.emitGlobal('ticketTypes:changed', {});
    return res.json(types);
  } catch (err: any) { return res.status(500).json({ error: err.message }); }
}

/** GET /api/messenger/ticket-types — public: forms customers can submit from the Messenger. */
export async function messengerTicketTypes(_req: AuthenticatedRequest, res: Response) {
  try { return res.json(customerTicketTypes(await ticketTypesOf())); }
  catch (err: any) { return res.status(500).json({ error: err.message }); }
}
