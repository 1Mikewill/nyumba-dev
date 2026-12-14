// Admin review of agents' identity documents (Admin -> Moderation -> Agent
// IDs). Same shape as listing and provider verifications: a queue by status,
// approve or reject with a reason, the agent notified, every decision in the
// audit log, and files streamed only through this admin-only router.

import { Router } from 'express';
import { db } from '../../db.js';
import { notifyUser } from '../../notify.js';
import { computeListSummary, logAdminAction } from './helpers.js';
import { reportError } from '../../errors.js';
import { parseIdentityFiles, publicFileList, sendIdentityFile } from '../../identityDocs.js';

const router = Router();
const STATUSES = ['pending', 'verified', 'rejected'];

// GET /api/admin/agent-id-documents?status=pending
router.get('/agent-id-documents', async (req, res) => {
  try {
    const status = STATUSES.includes(req.query.status) ? req.query.status : 'pending';
    const limit = Math.min(Number(req.query.limit) || 20, 100);
    const offset = Number(req.query.offset) || 0;
    const query = db('agent_id_documents as d').join('users as u', 'd.user_id', 'u.id').where('d.status', status);
    const total = await query.clone().count('d.id as count').first();
    const rows = await query.clone().orderBy('d.updated_at', 'asc').limit(limit).offset(offset)
      .select('d.id', 'd.document_type', 'd.files', 'd.status', 'd.rejection_reason', 'd.created_at', 'd.updated_at',
        'd.reviewed_at', 'u.id as user_id', 'u.name as agent_name', 'u.email as agent_email', 'u.phone as agent_phone');
    const summary = await computeListSummary(db('agent_id_documents'), {
      breakdowns: [{ column: 'status', label: 'status' }], dateColumn: 'created_at',
    });
    res.json({
      total: Number(total.count),
      data: rows.map(r => ({ ...r, files: publicFileList(r.files) })),
      summary,
    });
  } catch (err) {
    reportError(err, { route: 'GET /api/admin/agent-id-documents', userId: req.user.id });
    res.status(500).json({ error: 'Could not load agent IDs' });
  }
});

// PATCH /api/admin/agent-id-documents/:id — { status, rejection_reason }
router.patch('/agent-id-documents/:id', async (req, res) => {
  try {
    const { status } = req.body;
    const reason = String(req.body.rejection_reason || '').trim().slice(0, 500);
    if (!STATUSES.includes(status)) return res.status(400).json({ error: `status must be one of: ${STATUSES.join(', ')}` });
    if (status === 'rejected' && !reason) return res.status(400).json({ error: 'Say why it was rejected. The agent sees this.' });
    const doc = await db('agent_id_documents').where({ id: req.params.id }).first();
    if (!doc) return res.status(404).json({ error: 'ID document not found' });
    let sendPush;
    await db.transaction(async trx => {
      await trx('agent_id_documents').where({ id: doc.id }).update({
        status, rejection_reason: status === 'rejected' ? reason : null,
        reviewed_by: req.user.id, reviewed_at: new Date(), updated_at: new Date(),
      });
      await logAdminAction(trx, req.user.id, 'agent_id.status', 'agent_id_document', doc.id, { from: doc.status, to: status, rejection_reason: status === 'rejected' ? reason : null });
      if (doc.status !== status && status !== 'pending') {
        sendPush = await notifyUser(trx, {
          userId: doc.user_id, type: 'agent_id_status', link: 'agent-dashboard',
          text: status === 'verified'
            ? 'Your ID has been verified.'
            : `Your ID wasn't accepted: ${reason}. Upload a new one in your Agent CRM to keep listing.`,
        });
      }
    });
    await sendPush?.();
    res.json({ message: status === 'verified' ? 'ID verified' : status === 'rejected' ? 'ID rejected' : 'Moved back to waiting' });
  } catch (err) {
    reportError(err, { route: 'PATCH /api/admin/agent-id-documents/:id', userId: req.user.id });
    res.status(500).json({ error: 'Could not update this ID' });
  }
});

// GET /api/admin/agent-id-documents/:id/files/:index
router.get('/agent-id-documents/:id/files/:index', async (req, res) => {
  try {
    const doc = await db('agent_id_documents').where({ id: req.params.id }).first('files');
    const file = doc ? parseIdentityFiles(doc.files)[Number(req.params.index)] : null;
    return sendIdentityFile(res, file);
  } catch (err) {
    reportError(err, { route: 'GET /api/admin/agent-id-documents/:id/files/:index', userId: req.user.id });
    res.status(500).json({ error: 'Could not open the file' });
  }
});

export default router;
