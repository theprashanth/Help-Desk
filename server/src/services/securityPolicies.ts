import { AttachmentPolicy, IdentitySecretKey, Workspace } from '../../../shared/src/types';

/** Identity verification keys (Settings › Security › Messenger); a workspace's older single secret counts as one key. */
export function identityKeysOf(ws?: Workspace | null): IdentitySecretKey[] {
  if (Array.isArray(ws?.identitySecrets)) return ws!.identitySecrets!;
  return ws?.identitySecret ? [{ id: 'key_default', name: 'Default key', secret: ws.identitySecret, createdAt: ws.createdAt || new Date(0).toISOString() }] : [];
}

/** Files anyone may attach (images, documents, archives, audio, video). */
export const STANDARD_UPLOAD_EXTENSIONS = [
  '.jpg', '.jpeg', '.png', '.gif', '.webp', '.heic', '.heif', '.bmp',
  '.pdf', '.txt', '.csv', '.rtf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.odt', '.ods', '.odp',
  '.zip', '.mp4', '.mov', '.webm', '.mp3', '.m4a', '.wav', '.ogg', '.log', '.json',
];

/** Never allowed, even as an extra type: they run in the browser or on a computer. */
export const FORBIDDEN_UPLOAD_EXTENSIONS = [
  '.html', '.htm', '.xhtml', '.svg', '.xml', '.js', '.mjs', '.cjs', '.css', '.php', '.asp', '.aspx', '.jsp',
  '.exe', '.msi', '.bat', '.cmd', '.com', '.scr', '.ps1', '.vbs', '.sh', '.jar', '.app', '.dmg', '.pkg', '.dll', '.apk',
];

/** Settings › Security › Attachments (everything on by default). */
export function attachmentPolicyOf(ws?: Workspace | null): AttachmentPolicy {
  const p = ws?.attachmentPolicy;
  return {
    customerUploads: p?.customerUploads !== false,
    extraTypes: Array.isArray(p?.extraTypes) ? p!.extraTypes.filter(x => !FORBIDDEN_UPLOAD_EXTENSIONS.includes(x)) : [],
    inputs: { files: p?.inputs?.files !== false, mic: p?.inputs?.mic !== false, gifs: p?.inputs?.gifs !== false },
  };
}
