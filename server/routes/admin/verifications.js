import { Router } from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { db } from '../../db.js';
import { notifyUser } from '../../notify.js';
import { computeListSummary, logAdminAction } from './helpers.js';
import { reportError } from '../../errors.js';
import { emitAdminDecision } from './realtime.js';

const router = Router();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..', '..', '..');

const LISTING_VERIFICATION_STATUSES = ['pending', 'verified', 'rejected'];

// GET /api/admin/listing-verifications?status=pending — ownership-proof review queue
router.get('/listing-verifications', async (req, res) => {
  try {
    const status = LISTING_VERIFICATION_STATUSES.includes(req.query.status) ? req.query.status : 'pending';
    const { limit = 50, offset = 0 } = req.query;
    let query = db('listing_verifications as lv')
      .join('listings as l', 'lv.listing_id', 'l.id')
      .join('users as u', 'l.agent_id', 'u.id')
      .where('lv.status', status);
    const total = await query.clone().count('lv.id as count').first();
    const rows = await query.clone()
      .orderBy('lv.created_at', 'asc').limit(Math.min(Number(limit) || 50, 100)).offset(Number(offset) || 0)
      .select('lv.*', 'l.title as listing_title', 'l.county', 'l.town', 'l.price',
        'u.name as agent_name', 'u.email as agent_email', 'u.phone as agent_phone');
    const summary = await computeListSummary(db('listing_verifications'), {
      breakdowns: [{ column: 'status', label: 'status' }], dateColumn: 'created_at',
    });
    res.json({ total: Number(total.count), data: rows, summary });
  } catch (err) { reportError(err, { route: 'GET /api/admin/listing-verifications', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// PATCH /api/admin/listing-verifications/:id/status — approve or reject an
// ownership-document submission. Extends the agent_licences/agents.verified
// lockstep pattern to three columns: the verification row itself, plus
// listings.verified and listings.verification_tier, all in one transaction.
router.patch('/listing-verifications/:id/status', async (req, res) => {
  try {
    const { status, rejection_reason } = req.body;
    if (!LISTING_VERIFICATION_STATUSES.includes(status)) {
      return res.status(400).json({ error: `status must be one of: ${LISTING_VERIFICATION_STATUSES.join(', ')}` });
    }
    const verification = await db('listing_verifications').where({ id: req.params.id }).first();
    if (!verification) return res.status(404).json({ error: 'Verification submission not found' });

    // sendPush is deferred out of the transaction on purpose -- see the block
    // comment in server/notify.js. Sending it inline asked the pool for a
    // second connection while this one was still held, which deadlocked the
    // whole API under concurrent approvals.
    let sendPush;
    await db.transaction(async trx => {
      await trx('listing_verifications').where({ id: req.params.id }).update({
        status,
        rejection_reason: status === 'rejected' ? (rejection_reason || null) : null,
        reviewed_by: req.user.id,
        reviewed_at: new Date(),
        updated_at: new Date(),
      });
      await trx('listings').where({ id: verification.listing_id }).update({
        verified: status === 'verified',
        verification_tier: status,
      });
      await logAdminAction(trx, req.user.id, 'listing_verification.status', 'listing_verification', verification.id, { from: verification.status, to: status, rejection_reason: rejection_reason || null });
      sendPush = await notifyUser(trx, {
        userId: verification.submitted_by, type: 'listing_verification_status', link: 'my-dashboard',
        text: `Your ownership document submission was marked ${status}${status === 'rejected' ? ' — check it for details' : ''}.`,
      });
    });
    await sendPush?.();
    if (verification.status !== status) {
      emitAdminDecision(verification.submitted_by, 'listing_verification', verification.listing_id, status);
    }
    res.json({ message: `Verification marked ${status}` });
  } catch (err) { reportError(err, { route: 'PATCH /api/admin/listing-verifications/:id/status', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// GET /api/admin/listing-verifications/:id/file — admin document download.
// Deliberately no submitted_by/landlord_id filter on the query: this is the
// fix for a real bug found in server/routes/landlord.js's equivalent route,
// where filtering by the caller's own id means an admin can never open a
// document submitted by someone else. This route is already admin-only via
// the router-level requireRole('admin') above, so no such filter is needed.
router.get('/listing-verifications/:id/file', async (req, res) => {
  try {
    const doc = await db('listing_verifications').where({ id: req.params.id }).first();
    if (!doc) return res.status(404).json({ error: 'Document not found' });
    const absPath = path.join(ROOT, doc.file_path);
    if (!fs.existsSync(absPath)) return res.status(404).json({ error: 'File missing on server' });
    res.download(absPath, doc.filename);
  } catch (err) { reportError(err, { route: 'GET /api/admin/listing-verifications/:id/file', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

export default router;
