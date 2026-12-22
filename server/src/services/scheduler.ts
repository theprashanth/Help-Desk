import { RepositoryFactory } from '../repositories/factory';
import { tenantStorage } from '../context/tenant.context';
import { SocketService, AGENTS_ROOM } from './socket';
import { recordUpdateEvents } from './events';
import { checkSlas } from './sla';
import { reassignOnUnsnooze, autoAwayOffline } from './assignment';
import { checkEmail } from './email';
import { learnDaily } from './aiLearning';
import { alertBrowsers } from './webPush';

/**
 * Background jobs, every 30 seconds. SLA clocks are refreshed and breaches recorded (services/sla.ts).
 * Conversations whose snooze has ended wake up — the snooze is
 * cleared, an "unsnoozed" event is recorded, and agents get `conversation:unsnoozed` so the
 * dashboard can alert the assignee and refresh counts.
 */
async function wakeSnoozed() {
  const workspaces = await RepositoryFactory.getWorkspaceRepository().findAll();
  const now = new Date().toISOString();
  for (const ws of workspaces) {
    await tenantStorage.run(ws.id, async () => {
      const repo = RepositoryFactory.getConversationRepository();
      const due = await repo.query({ snoozeEndedBy: now });
      for (const before of due) {
        const after = await repo.update(before.id, { snoozedUntil: null });
        if (!after) continue;
        await recordUpdateEvents(before, after); // "System unsnoozed this conversation"
        SocketService.broadcastConversationUpdate(after);
        try { SocketService.emitToRoom(AGENTS_ROOM, 'conversation:unsnoozed', after); } catch { /* sockets not ready */ }
        await alertBrowsers(after, `Snooze ended · ${after.ticketNumber}`, `${after.customer?.name || 'Conversation'} is back in your inbox`, `snooze-${after.id}`);
        await reassignOnUnsnooze(after); // Settings › Inbox › Assignments › Reassignment
      }
    });
  }
}

/** Settings › Inbox › Assignments › Automatic away: teammates whose dashboard has been closed too long. */
async function autoAway() {
  for (const ws of await RepositoryFactory.getWorkspaceRepository().findAll()) {
    if (!ws.assignment?.autoAway?.enabled) continue;
    await tenantStorage.run(ws.id, () => autoAwayOffline());
  }
}

let running = false;
export function startScheduler() {
  const tick = async () => {
    if (running) return;
    running = true;
    try { await wakeSnoozed(); } catch (err: any) { console.error('[Scheduler] Snooze wake-up failed:', err.message); }
    try { await autoAway(); } catch (err: any) { console.error('[Scheduler] Automatic away failed:', err.message); }
    try { await checkSlas(); } catch (err: any) { console.error('[Scheduler] SLA check failed:', err.message); }
    try { await learnDaily(); } catch (err: any) { console.error('[Scheduler] Learning from chats failed:', err.message); }
    try { await checkEmail(); } catch (err: any) { console.error('[Scheduler] Email check failed:', err.message); }
    finally { running = false; }
  };
  setTimeout(tick, 5000);
  setInterval(tick, 30_000).unref?.();
}
