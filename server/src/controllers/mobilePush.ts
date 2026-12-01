import crypto from 'crypto';
import { Response } from 'express';
import { AuthenticatedRequest } from '../middleware/auth';
import { RepositoryFactory } from '../repositories/factory';
import { logAudit } from '../services/audit';
import { workspaceIdOf } from './workspace';
import { apnsOf, fcmOf, isApnsToken, isFcmToken, registerCustomerDevice, removeCustomerDevice, pushToCustomer, customerDevicesRepo } from '../services/customerPush';

/**
 * POST /api/messenger/push-token (public, from the iOS SDK) { customerId, token, bundleId, sandbox, remove? }
 * The X-Customer-Id header must be the same person: a device can only be added to the caller's own contact.
 */
export async function registerPushToken(req: AuthenticatedRequest, res: Response) {
  const { customerId, token, bundleId, sandbox, remove } = req.body || {};
  const platform = req.body?.platform === 'android' ? 'android' : 'ios';
  if (typeof customerId !== 'string' || !customerId || req.headers['x-customer-id'] !== customerId) {
    return res.status(403).json({ error: 'Not allowed' });
  }
  if (platform === 'ios' ? !isApnsToken(token) : !isFcmToken(token)) {
    return res.status(400).json({ error: platform === 'ios' ? 'token must be an APNs device token (hex)' : 'token must be an FCM registration token' });
  }
  try {
    if (remove === true || remove === 'true') {
      await removeCustomerDevice(customerId, token);
      return res.json({ ok: true, removed: true });
    }
    // Only real contacts get devices (a brand-new visitor registers again after their first message)
    if (!(await RepositoryFactory.getCustomerRepository().findById(customerId))) return res.json({ ok: true, pending: true });
    const bundle = typeof bundleId === 'string' ? bundleId.trim().slice(0, 200) : undefined;
    await registerCustomerDevice(customerId, token, { platform, bundleId: bundle, sandbox: platform === 'ios' && sandbox === true });
    return res.json({ ok: true });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
}

const view = (a: ReturnType<typeof apnsOf>, devices: number) => ({
  configured: !!(a?.key && a.keyId && a.teamId),
  enabled: !!a?.enabled,
  teamId: a?.teamId || '',
  keyId: a?.keyId || '',
  bundleId: a?.bundleId || '',
  hasKey: !!a?.key,
  updatedAt: a?.updatedAt || null,
  lastError: a?.lastError || null,
  lastSentAt: a?.lastSentAt || null,
  devices,
});

/** GET /api/messenger/push — admins: the APNs settings (never the key). */
export async function getMobilePush(req: AuthenticatedRequest, res: Response) {
  const ws = await RepositoryFactory.getWorkspaceRepository().findById(workspaceIdOf(req));
  const devices = (await customerDevicesRepo.list()).length;
  return res.json(view(apnsOf(ws), devices));
}

const ID_RE = /^[A-Z0-9]{10}$/;
const BUNDLE_RE = /^[A-Za-z0-9][A-Za-z0-9.-]{1,199}$/;

/** PUT /api/messenger/push — admins: { teamId, keyId, bundleId, key?, enabled } (key only when replacing it). */
export async function saveMobilePush(req: AuthenticatedRequest, res: Response) {
  const repo = RepositoryFactory.getWorkspaceRepository();
  const ws = await repo.findById(workspaceIdOf(req));
  if (!ws) return res.status(404).json({ error: 'Workspace not found' });
  const current = apnsOf(ws);
  const b = req.body || {};
  const teamId = String(b.teamId ?? current?.teamId ?? '').trim().toUpperCase();
  const keyId = String(b.keyId ?? current?.keyId ?? '').trim().toUpperCase();
  const bundleId = String(b.bundleId ?? current?.bundleId ?? '').trim();
  if (!ID_RE.test(teamId)) return res.status(400).json({ error: 'Team ID is the 10-character id from your Apple Developer account' });
  if (!ID_RE.test(keyId)) return res.status(400).json({ error: 'Key ID is the 10-character id of your APNs key' });
  if (!BUNDLE_RE.test(bundleId)) return res.status(400).json({ error: 'Bundle ID looks like com.example.app' });
  let key = current?.key || '';
  if (typeof b.key === 'string' && b.key.trim()) {
    key = b.key.trim();
    try { crypto.createPrivateKey(key); } catch { return res.status(400).json({ error: 'That isn’t a valid .p8 key. Paste the whole file, including the BEGIN and END lines.' }); }
  }
  if (!key) return res.status(400).json({ error: 'Add your APNs key (.p8 file)' });
  const enabled = b.enabled === undefined ? (current?.enabled ?? true) : b.enabled === true;
  const apns = { teamId, keyId, bundleId, key, enabled, updatedAt: new Date().toISOString(), lastError: null, lastSentAt: current?.lastSentAt };
  await repo.update(ws.id, { mobilePush: { ...(ws.mobilePush || {}), apns } });
  await logAudit(req, 'messenger.push_settings', `${current ? 'Changed' : 'Set up'} iOS push notifications (${bundleId})${typeof b.key === 'string' && b.key.trim() ? ', new key' : ''}`);
  return res.json(view(apns, (await customerDevicesRepo.list()).length));
}

/** DELETE /api/messenger/push — admins: forget the APNs key. */
export async function deleteMobilePush(req: AuthenticatedRequest, res: Response) {
  const repo = RepositoryFactory.getWorkspaceRepository();
  const ws = await repo.findById(workspaceIdOf(req));
  if (!ws) return res.status(404).json({ error: 'Workspace not found' });
  const { apns: _gone, ...rest } = ws.mobilePush || {};
  await repo.update(ws.id, { mobilePush: rest });
  await logAudit(req, 'messenger.push_settings', 'Removed the iOS push notification key');
  return res.json(view(null, (await customerDevicesRepo.list()).length));
}

/** POST /api/messenger/push/test { customerId } — admins: send a test notification to one contact's phones. */
export async function testMobilePush(req: AuthenticatedRequest, res: Response) {
  const ws = await RepositoryFactory.getWorkspaceRepository().findById(workspaceIdOf(req));
  if (!ws) return res.status(404).json({ error: 'Workspace not found' });
  const customerId = String(req.body?.customerId || '');
  if (!customerId) return res.status(400).json({ error: 'customerId is required' });
  const delivered = await pushToCustomer(ws, customerId, { title: ws.name, body: 'Test notification from your help desk' }, { test: 'true' });
  const after = apnsOf(await RepositoryFactory.getWorkspaceRepository().findById(ws.id));
  return res.json({ delivered, error: delivered ? null : after?.lastError || 'This contact has no iOS devices registered' });
}

// ── Android (Firebase Cloud Messaging) ──

const fcmView = (f: ReturnType<typeof fcmOf>, devices: number) => ({
  configured: !!(f?.privateKey && f.clientEmail && f.projectId),
  enabled: !!f?.enabled,
  projectId: f?.projectId || '',
  clientEmail: f?.clientEmail || '',
  updatedAt: f?.updatedAt || null,
  lastError: f?.lastError || null,
  lastSentAt: f?.lastSentAt || null,
  devices,
});
const androidDevices = async () => (await customerDevicesRepo.list()).filter(d => d.platform === 'android').length;

/** GET /api/messenger/push/android — admins: the FCM settings (never the private key). */
export async function getAndroidPush(req: AuthenticatedRequest, res: Response) {
  const ws = await RepositoryFactory.getWorkspaceRepository().findById(workspaceIdOf(req));
  return res.json(fcmView(fcmOf(ws), await androidDevices()));
}

/**
 * PUT /api/messenger/push/android — admins: { serviceAccount?: <the JSON file's text>, enabled? }.
 * The service account comes from Firebase console › Project settings › Service accounts › Generate new private key.
 */
export async function saveAndroidPush(req: AuthenticatedRequest, res: Response) {
  const repo = RepositoryFactory.getWorkspaceRepository();
  const ws = await repo.findById(workspaceIdOf(req));
  if (!ws) return res.status(404).json({ error: 'Workspace not found' });
  const current = fcmOf(ws);
  let next = current ? { ...current } : null;
  const raw = req.body?.serviceAccount;
  if (typeof raw === 'string' && raw.trim()) {
    let sa: any;
    try { sa = JSON.parse(raw); } catch { return res.status(400).json({ error: 'That isn’t a service account file. Upload the JSON file Firebase gave you.' }); }
    if (sa?.type !== 'service_account' || typeof sa.project_id !== 'string' || typeof sa.client_email !== 'string' || typeof sa.private_key !== 'string') {
      return res.status(400).json({ error: 'That JSON isn’t a Firebase service account (it needs project_id, client_email and private_key).' });
    }
    try { crypto.createPrivateKey(sa.private_key); } catch { return res.status(400).json({ error: 'The private key in that file isn’t valid.' }); }
    next = { projectId: sa.project_id, clientEmail: sa.client_email, privateKey: sa.private_key, enabled: true };
  }
  if (!next) return res.status(400).json({ error: 'Upload your Firebase service account file' });
  if (typeof req.body?.enabled === 'boolean') next.enabled = req.body.enabled;
  const fcm = { ...next, updatedAt: new Date().toISOString(), lastError: null };
  await repo.update(ws.id, { mobilePush: { ...(ws.mobilePush || {}), fcm } });
  await logAudit(req, 'messenger.push_settings', `${current ? 'Changed' : 'Set up'} Android push notifications (${fcm.projectId})${typeof raw === 'string' && raw.trim() ? ', new service account' : ''}`);
  return res.json(fcmView(fcm, await androidDevices()));
}

/** DELETE /api/messenger/push/android — admins: forget the service account. */
export async function deleteAndroidPush(req: AuthenticatedRequest, res: Response) {
  const repo = RepositoryFactory.getWorkspaceRepository();
  const ws = await repo.findById(workspaceIdOf(req));
  if (!ws) return res.status(404).json({ error: 'Workspace not found' });
  const { fcm: _gone, ...rest } = ws.mobilePush || {};
  await repo.update(ws.id, { mobilePush: rest });
  await logAudit(req, 'messenger.push_settings', 'Removed the Android push notification service account');
  return res.json(fcmView(null, await androidDevices()));
}
