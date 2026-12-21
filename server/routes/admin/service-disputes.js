import { Router } from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { db } from '../../db.js';
import { notifyUser } from '../../notify.js';
import { computeListSummary, logAdminAction } from './helpers.js';
import { postLedgerTransaction, reverseLedgerTransaction } from '../../ledger.js';
import { applyBookingConfirmation } from '../services_market.js';
import { reportError } from '../../errors.js';
import { onBookingCancelled } from '../../maintenanceBookings.js';

const router = Router();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..', '..', '..');

const DISPUTE_STATUSES = ['pending', 'approved', 'rejected'];

// GET /api/admin/service-disputes?status=pending — WI-46's one admin queue
// for both a customer's deposit-refund request and a provider's disputed
// completion. Same shape as GET /provider-verifications.
router.get('/service-disputes', async (req, res) => {
  try {
    const status = DISPUTE_STATUSES.includes(req.query.status) ? req.query.status : 'pending';
    const { limit = 50, offset = 0 } = req.query;
    let query = db('service_booking_disputes as d')
      .join('service_bookings as b', 'd.booking_id', 'b.id')
      .join('users as u', 'd.raised_by', 'u.id')
      .where('d.status', status);
    const total = await query.clone().count('d.id as count').first();
    const rows = await query.clone()
      .orderBy('d.created_at', 'asc').limit(Math.min(Number(limit) || 50, 100)).offset(Number(offset) || 0)
      .select('d.*', 'b.reference as booking_reference', 'b.service_category', 'b.deposit_amount', 'b.quoted_amount', 'b.status as booking_status',
        'u.name as raised_by_name', 'u.email as raised_by_email');
    const summary = await computeListSummary(db('service_booking_disputes'), {
      breakdowns: [{ column: 'kind', label: 'kind' }, { column: 'status', label: 'status' }], dateColumn: 'created_at',
    });
    res.json({ total: Number(total.count), data: rows, summary });
  } catch (err) { reportError(err, { route: 'GET /api/admin/service-disputes', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// PATCH /api/admin/service-disputes/:id/status — approve or reject. Approving
// triggers the real money/completion effect for that dispute's kind:
//   deposit_refund       -> reverse the deposit hold, credit the customer,
//                            booking -> cancelled.
//   completion_dispute   -> set customer_confirmed_at on the customer's
//                            behalf (the provider's proof is accepted),
//                            which completes the booking the same way a real
//                            customer confirmation would.
// Rejecting just records the decision -- the booking is left exactly as it was.
router.patch('/service-disputes/:id/status', async (req, res) => {
  try {
    const { status, admin_notes } = req.body;
    if (!DISPUTE_STATUSES.includes(status) || status === 'pending') {
      return res.status(400).json({ error: "status must be 'approved' or 'rejected'" });
    }
    const dispute = await db('service_booking_disputes').where({ id: req.params.id }).first();
    if (!dispute) return res.status(404).json({ error: 'Dispute not found' });
    if (dispute.status !== 'pending') return res.status(409).json({ error: `This dispute was already ${dispute.status}` });

    let sendPush;
    await db.transaction(async trx => {
      const booking = await trx('service_bookings').where({ id: dispute.booking_id }).forUpdate().first();
      if (!booking) { const err = new Error('The booking behind this dispute no longer exists'); err.status = 409; throw err; }

      if (status === 'approved' && dispute.kind === 'deposit_refund') {
        const original = await trx('ledger_transactions')
          .where({ source_table: 'service_bookings', source_id: booking.id, type: 'service_deposit' }).first();
        if (original && original.status !== 'reversed') {
          await reverseLedgerTransaction(trx, original.id, { createdBy: req.user.id, notes: `Deposit refund approved on dispute #${dispute.id}` });
        }
        const amount = Number(booking.deposit_amount || 0);
        if (amount > 0) {
          await postLedgerTransaction(trx, {
            type: 'service_deposit_refund', sourceTable: 'service_bookings', sourceId: booking.id, amount,
            createdBy: req.user.id, notes: `Refund owed to customer on dispute #${dispute.id}`,
            entries: [
              { ownerType: 'mpesa_suspense', ownerId: null, direction: 'debit', amount },
              { ownerType: 'user', ownerId: booking.customer_id, direction: 'credit', amount },
            ],
          });
        }
        await trx('service_bookings').where({ id: booking.id }).update({ status: 'cancelled', updated_at: new Date() });
        await onBookingCancelled(trx, booking);
      } else if (status === 'approved' && dispute.kind === 'completion_dispute') {
        await applyBookingConfirmation(trx, booking, { asCustomer: true });
      }

      await trx('service_booking_disputes').where({ id: dispute.id }).update({
        status, admin_notes: admin_notes || null, resolved_by: req.user.id, updated_at: new Date(),
      });
      await logAdminAction(trx, req.user.id, 'service_dispute.status', 'service_booking_dispute', dispute.id, { from: 'pending', to: status, kind: dispute.kind });

      sendPush = await notifyUser(trx, {
        userId: dispute.raised_by, type: 'service_dispute_status', link: 'services',
        text: `Your ${dispute.kind === 'deposit_refund' ? 'refund request' : 'completion dispute'} was marked ${status}.`,
      });
    });
    await sendPush?.();
    res.json({ message: `Dispute marked ${status}` });
  } catch (err) { reportError(err, { route: 'PATCH /api/admin/service-disputes/:id/status', userId: req.user.id }); res.status(err.status || 500).json({ error: err.message }); }
});

// GET /api/admin/service-disputes/:id/evidence/:index — admin download of
// one of a dispute's evidence files. Private disk storage (see
// uploadDisputeEvidence in services_market.js), same reasoning as
// GET /provider-verifications/:id/file -- this router is already admin-only,
// so no submitted_by filter is needed here either.
router.get('/service-disputes/:id/evidence/:index', async (req, res) => {
  try {
    const dispute = await db('service_booking_disputes').where({ id: req.params.id }).first();
    if (!dispute) return res.status(404).json({ error: 'Dispute not found' });
    const urls = Array.isArray(dispute.evidence_urls) ? dispute.evidence_urls : JSON.parse(dispute.evidence_urls || '[]');
    const url = urls[Number(req.params.index)];
    if (!url) return res.status(404).json({ error: 'No evidence file at that index' });
    const absPath = path.join(ROOT, url.replace(/^\//, ''));
    if (!fs.existsSync(absPath)) return res.status(404).json({ error: 'File missing on server' });
    res.download(absPath);
  } catch (err) { reportError(err, { route: 'GET /api/admin/service-disputes/:id/evidence/:index', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

export default router;
