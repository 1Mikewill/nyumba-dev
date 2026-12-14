// Identity documents (ID card, passport, permits, certificates) uploaded for
// verification. These are sensitive personal data, so they are never put on
// Cloudinary or anywhere publicly served: files are written under
// data/uploads/identity/ (outside dist/, so express.static never serves
// them) and only ever streamed back through routes that check the caller is
// the owner or an admin.
//
// Files are held in memory first and their real type is checked from their
// bytes before anything touches the disk, so a renamed file can't slip in.

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import multer from 'multer';
import { fileURLToPath } from 'url';
import { sniffImageType } from './routes/avatars.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
export const IDENTITY_UPLOAD_DIR = path.join(ROOT, 'data', 'uploads', 'identity');
// Provider documents uploaded before this module existed live here; they can
// still be opened by the same owner/admin-only routes.
const LEGACY_PRIVATE_DIRS = [path.join(ROOT, 'data', 'uploads', 'provider-verifications')];
const isPrivatePath = abs => [IDENTITY_UPLOAD_DIR, ...LEGACY_PRIVATE_DIRS].some(dir => abs.startsWith(dir + path.sep));

export const IDENTITY_MAX_FILE_BYTES = 8 * 1024 * 1024;
export const IDENTITY_MAX_FILES = 3;

const MIME = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', pdf: 'application/pdf' };
const EXT = { jpeg: 'jpg', png: 'png', webp: 'webp', pdf: 'pdf' };

// JPG, PNG and WebP photos of a document, or a PDF scan.
export function sniffDocumentType(buf) {
  const image = sniffImageType(buf);
  if (image) return image;
  if (buf.length > 4 && buf.subarray(0, 5).toString('ascii') === '%PDF-') return 'pdf';
  return null;
}

const multerUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: IDENTITY_MAX_FILE_BYTES, files: IDENTITY_MAX_FILES },
});

// Middleware for a multipart field of up to IDENTITY_MAX_FILES files, with
// errors a person can act on instead of multer's own wording.
export function identityUpload(field) {
  const handler = multerUpload.array(field, IDENTITY_MAX_FILES);
  return (req, res, next) => handler(req, res, err => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: `Each file must be ${IDENTITY_MAX_FILE_BYTES / 1024 / 1024} MB or smaller.` });
    if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') {
      return res.status(400).json({ error: `Upload up to ${IDENTITY_MAX_FILES} files: a photo of each side of the document, or one PDF.` });
    }
    return res.status(400).json({ error: 'The upload could not be read. Please try again.' });
  });
}

// Checks every uploaded file is a real image or PDF. Returns an error
// message, or null when they're all fine.
export function checkIdentityFiles(files) {
  if (!files || !files.length) return 'Choose at least one file: a clear photo or scan of the document.';
  if (files.some(f => !sniffDocumentType(f.buffer))) return 'Every file must be a JPG, PNG or WebP photo, or a PDF.';
  return null;
}

// Writes checked files to disk under <scope>/<ownerId>/ and returns what to
// store: original name, path relative to the repo root, size and type.
export function saveIdentityFiles(scope, ownerId, files) {
  const dir = path.join(IDENTITY_UPLOAD_DIR, scope, String(Number(ownerId)));
  fs.mkdirSync(dir, { recursive: true });
  return files.map(f => {
    const kind = sniffDocumentType(f.buffer);
    const name = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}.${EXT[kind]}`;
    const abs = path.join(dir, name);
    fs.writeFileSync(abs, f.buffer, { mode: 0o600 });
    return {
      filename: String(f.originalname || `document.${EXT[kind]}`).slice(0, 200),
      file_path: path.relative(ROOT, abs),
      file_size: f.size,
      mime: MIME[kind],
    };
  });
}

export function parseIdentityFiles(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  try { return JSON.parse(value); } catch { return []; }
}

export function removeIdentityFiles(files) {
  for (const f of parseIdentityFiles(files)) {
    const abs = path.join(ROOT, f.file_path);
    if (abs.startsWith(IDENTITY_UPLOAD_DIR + path.sep)) fs.unlink(abs, () => {});
  }
}

// Streams one stored file back. The caller has already checked who may see it.
export function sendIdentityFile(res, file) {
  if (!file) return res.status(404).json({ error: 'File not found' });
  const abs = path.join(ROOT, file.file_path);
  if (!isPrivatePath(abs) || !fs.existsSync(abs)) return res.status(404).json({ error: 'File missing on server' });
  res.set('Cache-Control', 'private, no-store');
  res.set('X-Content-Type-Options', 'nosniff');
  res.type(file.mime || path.extname(abs) || 'application/octet-stream');
  res.set('Content-Disposition', `inline; filename="${String(file.filename).replace(/[^\w.\- ]/g, '_')}"`);
  return res.sendFile(abs);
}

// What the owner sees about their files: never the stored path.
export function publicFileList(files) {
  return parseIdentityFiles(files).map((f, index) => ({ index, filename: f.filename, file_size: f.file_size, mime: f.mime }));
}
