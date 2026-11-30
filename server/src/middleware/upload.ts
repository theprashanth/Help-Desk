import { STANDARD_UPLOAD_EXTENSIONS, FORBIDDEN_UPLOAD_EXTENSIONS, attachmentPolicyOf } from '../services/securityPolicies';
import { workspaceForChecks } from '../services/security';
import crypto from 'crypto';
import multer from 'multer';
import path from 'path';
import fs from 'fs';

// UPLOAD_DIR keeps attachments outside the code folder (e.g. /var/lib/help-desk/uploads), so deploys never touch them
const uploadDir = path.resolve(process.env.UPLOAD_DIR || path.join(process.cwd(), 'uploads'));

try {
  if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
  }
} catch (err) {
  console.error('Failed to create upload directory:', err);
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    // Random, unguessable names; the extension is lower-cased and already checked against ALLOWED below
    cb(null, `${Date.now()}-${crypto.randomBytes(12).toString('hex')}${path.extname(file.originalname || '').toLowerCase()}`);
  }
});

/**
 * Files people may attach. Anything a browser would run when opened (HTML, SVG, JavaScript, XML) is
 * refused, because uploads are served from the API's own address.
 */
export const ALLOWED_UPLOAD_EXTENSIONS = new Set(STANDARD_UPLOAD_EXTENSIONS);

export const upload = multer({
  storage,
  limits: { fileSize: 20 * 1024 * 1024, files: 1 }, // 20 MB, one file per request
  fileFilter: (req: any, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    // The standard list, plus the extra types an admin allowed (Settings › Security › Attachments)
    workspaceForChecks(req.workspaceId || req.user?.workspaceId || 'default_workspace').then(ws => {
      const policy = attachmentPolicyOf(ws);
      if (!req.user && !policy.customerUploads) return cb(new Error('Sending files is turned off for this workspace.'));
      if (ALLOWED_UPLOAD_EXTENSIONS.has(ext) || (policy.extraTypes.includes(ext) && !FORBIDDEN_UPLOAD_EXTENSIONS.includes(ext))) return cb(null, true);
      return cb(new Error(`Files of type ${ext || '(none)'} can't be attached. Use an image, PDF, document, spreadsheet, ZIP, audio or video file.`));
    }, () => cb(new Error('Upload failed. Please try again.')));
  },
});

/** Images, PDFs, audio and video open in the browser; everything else downloads. */
const INLINE = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.pdf', '.mp4', '.mov', '.webm', '.mp3', '.m4a', '.wav', '.ogg']);
export function uploadHeaders(res: { setHeader: (k: string, v: string) => void }, filePath: string) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // Even if something unexpected were opened directly, it can't run scripts or reach the API
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; sandbox");
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  if (!INLINE.has(path.extname(filePath).toLowerCase())) res.setHeader('Content-Disposition', 'attachment');
}
export { uploadDir };
