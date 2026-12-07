// /api/my-tenancy -- the claimed-tenant side of documents a landlord has
// shared. Deliberately NOT under server/routes/landlord.js: that whole
// router requires role landlord/admin (router.use(requireAuth,
// requireRole('landlord', 'admin'))), which a tenant (role buyer) can
// never satisfy. Authorization here is tenants.linked_user_id, set only by
// a claimed invite (server/tenantInvites.js) -- never the landlord's own
// say-so.
import { Router } from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { db } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { reportError } from '../errors.js';

const router = Router();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..', '..');

router.use(requireAuth);

// Only an explicit share grants access; uploading a landlord's private
// document or attaching it to a listing is not consent to share it.
router.get('/documents', async (req, res) => {
  try {
    const rows = await db('documents as d')
      .join('tenant_document_shares as s', 's.document_id', 'd.id')
      .join('tenants as t', 't.id', 's.tenant_id')
      .where('t.linked_user_id', req.user.id)
      .distinct('d.id', 'd.category', 'd.filename', 'd.file_size', 'd.listing_id', 'd.created_at')
      .orderBy('d.created_at', 'desc');
    res.json(rows);
  } catch (err) { reportError(err, { route: 'GET /api/my-tenancy/documents', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

router.get('/documents/:id/file', async (req, res) => {
  try {
    const doc = await db('documents').where({ id: req.params.id }).first();
    if (!doc) return res.status(404).json({ error: 'Document not found' });
    const owns = await db('tenant_document_shares as s')
      .join('tenants as t', 't.id', 's.tenant_id')
      .where({ 's.document_id': doc.id, 't.linked_user_id': req.user.id }).first('s.document_id');
    if (!owns) return res.status(404).json({ error: 'Document not found' });
    const absPath = path.join(ROOT, doc.file_path);
    if (!fs.existsSync(absPath)) return res.status(404).json({ error: 'File missing on server' });
    res.download(absPath, doc.filename);
  } catch (err) { reportError(err, { route: 'GET /api/my-tenancy/documents/:id/file', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

export default router;
