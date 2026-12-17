import { Router } from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { db } from '../../db.js';
import { notifyUser } from '../../notify.js';
import { computeListSummary, logAdminAction } from './helpers.js';
import { reportError } from '../../errors.js';
import { emitAdminDecision } from './realtime.js';
import { sendIdentityFile, publicFileList } from '../../identityDocs.js';
import { providerVerificationFiles } from '../services_market.js';
import { providerDocSlot, providerDocsComplete, PROVIDER_DOC_TYPES } from '../../../shared/provider-documents.js';

const router = Router();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..', '..', '..');

const PROVIDER_VERIFICATION_STATUSES = ['pending', 'verified', 'rejected'];

// GET /api/admin/service-providers?verified=&search=&limit=&offset= — full
// provider directory, for the manual override below. The real review path is
// now GET/PATCH /provider-verifications (further down this file), which
// mirrors listing_verifications' submission-and-review pipeline -- see that
// file's comment. This straight boolean toggle is kept alongside it
// deliberately, as an edge-case override, the same way an admin can still
// force listings.status directly via the isAdmin branch of
// PUT /api/listings/:id even though the normal path for a listing's
// verified/verification_tier is its own review queue.
router.get('/service-providers', async (req, res) => {
  try {
    const { search, verified, limit = 50, offset = 0 } = req.query;
    let query = db('service_providers as sp').join('users as u', 'sp.user_id', 'u.id');
    if (search) {
      const s = `%${search}%`;
      query = query.where(b => b.whereILike('sp.name', s).orWhereILike('u.email', s).orWhereILike('sp.location', s));
    }
    if (verified === 'true' || verified === 'false') query = query.where('sp.verified', verified === 'true');

    const total = await query.clone().count('sp.id as count').first();
    const rows = await query.clone()
      .orderBy('sp.created_at', 'asc').limit(Math.min(Number(limit) || 50, 100)).offset(Number(offset) || 0)
      .select('sp.*', 'u.email as user_email');
    const summary = await computeListSummary(query, {
      breakdowns: [{ column: 'sp.verified', label: 'verified' }],
      dateColumn: 'sp.created_at',
    });
    res.json({ total: Number(total.count), data: rows, summary });
  } catch (err) { reportError(err, { route: 'GET /api/admin/service-providers', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// PATCH /api/admin/service-providers/:id/verify — body: { verified: boolean }
// Manual override -- see the GET /service-providers comment above for why
// this stays alongside the document-review queue below instead of being
// removed.
router.patch('/service-providers/:id/verify', async (req, res) => {
  try {
    const { verified } = req.body;
    if (typeof verified !== 'boolean') return res.status(400).json({ error: 'verified must be a boolean' });
    const provider = await db('service_providers').where({ id: req.params.id }).first();
    if (!provider) return res.status(404).json({ error: 'Service provider not found' });
    await db('service_providers').where({ id: req.params.id }).update({ verified });
    await logAdminAction(db, req.user.id, 'service_provider.verify', 'service_provider', provider.id, { from: provider.verified, to: verified });
    if (!!provider.verified !== verified) {
      emitAdminDecision(provider.user_id, 'service_provider', provider.id, verified ? 'verified' : 'unverified');
    }
    await notifyUser(db, {
      userId: provider.user_id, type: 'service_provider_verify', link: 'provider-dashboard',
      text: verified ? 'You are now a verified provider and visible in the marketplace.' : 'Your provider verification was revoked.',
    });
    res.json({ message: verified ? 'Provider verified' : 'Provider verification revoked' });
  } catch (err) { reportError(err, { route: 'PATCH /api/admin/service-providers/:id/verify', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// GET /api/admin/provider-verifications?status=pending — service-provider
// document review queue. Same shape as GET /listing-verifications.
router.get('/provider-verifications', async (req, res) => {
  try {
    const status = PROVIDER_VERIFICATION_STATUSES.includes(req.query.status) ? req.query.status : 'pending';
    const { limit = 50, offset = 0 } = req.query;
    let query = db('provider_verifications as pv')
      .join('service_providers as sp', 'pv.provider_id', 'sp.id')
      .join('users as u', 'sp.user_id', 'u.id')
      .where('pv.status', status);
    const total = await query.clone().count('pv.id as count').first();
    const rows = await query.clone()
      .orderBy('pv.created_at', 'asc').limit(Math.min(Number(limit) || 50, 100)).offset(Number(offset) || 0)
      .select('pv.*', 'sp.name as provider_name', 'sp.location', 'sp.phone as provider_phone',
        'u.name as user_name', 'u.email as user_email');
    const summary = await computeListSummary(db('provider_verifications'), {
      breakdowns: [{ column: 'status', label: 'status' }], dateColumn: 'created_at',
    });
    const providerIds = [...new Set(rows.map(r => r.provider_id))];
    const all = providerIds.length ? await db('provider_verifications').whereIn('provider_id', providerIds) : [];
    res.json({
      total: Number(total.count),
      data: rows.map(r => {
        const { file_path, files, ...rest } = r;
        const own = all.filter(o => o.provider_id === r.provider_id);
        const other = own.find(o => o.id !== r.id && (o.slot || providerDocSlot(o.document_type)) !== (r.slot || providerDocSlot(r.document_type)));
        return {
          ...rest, slot: r.slot || providerDocSlot(r.document_type),
          document_label: PROVIDER_DOC_TYPES[r.document_type]?.label || r.document_type,
          files: publicFileList(providerVerificationFiles(r)),
          other_document: other ? { slot: other.slot || providerDocSlot(other.document_type), status: other.status } : null,
        };
      }),
      summary,
    });
  } catch (err) { reportError(err, { route: 'GET /api/admin/provider-verifications', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// PATCH /api/admin/provider-verifications/:id/status — approve or reject a
// provider's identity/compliance document. Extends the
// agent_licences/listing_verifications lockstep pattern: the submission row
// and service_providers.verified flip together in one transaction, so a
// crash between the two writes can never leave them inconsistent.
router.patch('/provider-verifications/:id/status', async (req, res) => {
  try {
    const { status, rejection_reason } = req.body;
    if (!PROVIDER_VERIFICATION_STATUSES.includes(status)) {
      return res.status(400).json({ error: `status must be one of: ${PROVIDER_VERIFICATION_STATUSES.join(', ')}` });
    }
    const verification = await db('provider_verifications').where({ id: req.params.id }).first();
    if (!verification) return res.status(404).json({ error: 'Verification submission not found' });

    // sendPush is deferred out of the transaction on purpose -- see the block
    // comment in server/notify.js. Sending it inline asked the pool for a
    // second connection while this one was still held, which deadlocked the
    // whole API under concurrent approvals.
    let sendPush;
    let providerUserId;
    let providerNowVerified = false;
    await db.transaction(async trx => {
      await trx('provider_verifications').where({ id: req.params.id }).update({
        status,
        rejection_reason: status === 'rejected' ? (rejection_reason || null) : null,
        reviewed_by: req.user.id,
        reviewed_at: new Date(),
        updated_at: new Date(),
      });
      // Verified only while both documents are: an ID, and a trade permit
      // or accredited certificate (shared/provider-documents.js).
      const docs = await trx('provider_verifications').where({ provider_id: verification.provider_id });
      providerNowVerified = providerDocsComplete(docs);
      await trx('service_providers').where({ id: verification.provider_id }).update({ verified: providerNowVerified });
      await logAdminAction(trx, req.user.id, 'provider_verification.status', 'provider_verification', verification.id, { from: verification.status, to: status, rejection_reason: rejection_reason || null });
      const provider = await trx('service_providers').where({ id: verification.provider_id }).first();
      providerUserId = provider?.user_id;
      sendPush = await notifyUser(trx, {
        userId: providerUserId, type: 'provider_verification_status', link: 'provider-dashboard',
        text: status === 'rejected'
          ? `Your ${verification.slot === 'trade' ? 'trade permit or certificate' : 'ID'} wasn't accepted${rejection_reason ? `: ${rejection_reason}` : ''}. Upload a new one from your dashboard.`
          : providerNowVerified ? 'Your documents are verified. Customers can now find and book you.'
          : `Your ${verification.slot === 'trade' ? 'trade permit or certificate' : 'ID'} was marked ${status}.`,
      });
    });
    await sendPush?.();
    if (verification.status !== status) {
      emitAdminDecision(providerUserId, 'provider_verification', verification.provider_id, status);
    }
    res.json({ message: `Verification marked ${status}` });
  } catch (err) { reportError(err, { route: 'PATCH /api/admin/provider-verifications/:id/status', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// GET /api/admin/provider-verifications/:id/file — admin document download.
// Deliberately no submitted_by filter on the query -- same reasoning as
// GET /listing-verifications/:id/file above: this router is already
// admin-only via the router-level requireRole('admin') in
// server/routes/admin/index.js, so filtering by the caller's own id would
// only ever break an admin opening someone else's document.
router.get('/provider-verifications/:id/file', async (req, res) => {
  try {
    const doc = await db('provider_verifications').where({ id: req.params.id }).first();
    if (!doc) return res.status(404).json({ error: 'Document not found' });
    return sendIdentityFile(res, providerVerificationFiles(doc)[0]);
  } catch (err) { reportError(err, { route: 'GET /api/admin/provider-verifications/:id/file', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// GET /api/admin/provider-verifications/:id/files/:index — one of up to 3 files.
router.get('/provider-verifications/:id/files/:index', async (req, res) => {
  try {
    const doc = await db('provider_verifications').where({ id: req.params.id }).first();
    if (!doc) return res.status(404).json({ error: 'Document not found' });
    return sendIdentityFile(res, providerVerificationFiles(doc)[Number(req.params.index)]);
  } catch (err) { reportError(err, { route: 'GET /api/admin/provider-verifications/:id/files/:index', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

export default router;
