import { Router } from 'express';
import { db } from '../../db.js';
import { computeListSummary, logAdminAction } from './helpers.js';
import { reportError } from '../../errors.js';
import { hideContacts } from '../../mask.js';
import { can } from '../../owner.js';
import { cancelBooking, notifyCancellation } from '../../stayCancellation.js';
import { refundOwed, postRefund } from '../../refunds.js';
import { getOrCreateAccount } from '../../ledger.js';
import { notifyUser } from '../../notify.js';

const router = Router();

// GET /api/admin/bookings?status=&payment_status=&search=&limit=&offset= — cross-user oversight.
// Admins can cancel a stay and record a refund (below), but never set
// payment_status: marking a booking "paid" without an M-Pesa transaction
// would be a real fraud lever.
router.get('/bookings', async (req, res) => {
  try {
    const { status, payment_status, search, limit = 50, offset = 0 } = req.query;
    let query = db('bookings as b')
      .leftJoin('users as u', 'b.user_id', 'u.id')
      .leftJoin('listings as l', 'b.listing_id', 'l.id');
    if (status) query = query.where('b.status', status);
    if (payment_status) query = query.where('b.payment_status', payment_status);
    if (search) {
      const s = `%${search}%`;
      query = query.where(w => w.whereILike('b.reference', s).orWhereILike('u.email', s).orWhereILike('u.name', s).orWhereILike('l.title', s));
    }
    const total = await query.clone().count('b.id as count').first();
    const rows = await query.clone()
      .orderBy('b.created_at', 'desc').limit(Math.min(Number(limit) || 50, 100)).offset(Number(offset) || 0)
      .select('b.*', 'u.name as user_name', 'u.email as user_email', 'u.phone as user_phone', 'l.title as listing_title',
        db.raw(`(select p.status from payout_requests p where p.kind = 'refund' and p.booking_id = b.id
          and p.status not in ('failed', 'rejected') order by p.id desc limit 1) as refund_status`));
    const summary = await computeListSummary(query, {
      breakdowns: [{ column: 'b.status', label: 'status' }, { column: 'b.payment_status', label: 'payment_status' }],
      revenue: { column: 'b.total_amount', apply: q => q.where('b.payment_status', 'paid') },
      dateColumn: 'b.created_at',
    });
    res.json({ total: Number(total.count), data: hideContacts(req.user, rows), summary });
  } catch (err) { reportError(err, { route: 'GET /api/admin/bookings', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

const text = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

// PATCH /api/admin/bookings/:id/cancel {reason} — OMARI cancels a stay. The
// guest gets back everything they paid.
router.patch('/bookings/:id/cancel', async (req, res) => {
  try {
    const reason = text(req.body?.reason, 300);
    if (reason.length < 5) return res.status(400).json({ error: 'Give a reason for cancelling' });
    let result, send;
    await db.transaction(async trx => {
      const row = await trx('bookings').where({ id: req.params.id }).forUpdate().first();
      if (!row || row.type !== 'stay') throw Object.assign(new Error('Stay booking not found'), { status: 404 });
      // Cancelling a booking someone has paid for creates a refund owed, so it also needs the refunds permission.
      if (row.payment_status && row.payment_status !== 'unpaid' && !can(req.user, 'money.refunds')) {
        throw Object.assign(new Error('Not available'), { status: 403, code: 'no_permission' });
      }
      result = await cancelBooking(trx, row, { by: 'admin', actorId: req.user.id, reason });
      if (result.already) return;
      await logAdminAction(trx, req.user.id, 'booking.cancel', 'booking', row.id, { reason, refund: result.refund });
      send = await notifyCancellation(trx, row, { by: 'admin', reason, ...result });
    });
    await send?.();
    res.json({ message: 'Booking cancelled', refund_amount: result.refund });
  } catch (err) { if (!err.status) reportError(err, { route: 'PATCH /api/admin/bookings/:id/cancel', userId: req.user.id }); res.status(err.status || 500).json({ error: err.message, code: err.code }); }
});

// POST /api/admin/bookings/:id/refund-sent {mpesa_ref} — records a refund an
// admin already sent by hand. Sends no money. It closes the refund, so the
// guest can't also claim it through the app.
router.post('/bookings/:id/refund-sent', async (req, res) => {
  try {
    const ref = text(req.body?.mpesa_ref, 40).toUpperCase();
    if (!/^[A-Z0-9]{8,20}$/.test(ref)) return res.status(400).json({ error: 'Enter the M-Pesa code of the refund you sent' });
    let amount, send;
    await db.transaction(async trx => {
      const booking = await trx('bookings').where({ id: req.params.id }).forUpdate().first();
      if (!booking) throw Object.assign(new Error('Booking not found'), { status: 404 });
      amount = await refundOwed(trx, booking);
      if (await trx('payout_requests').where({ mpesa_transaction_id: ref }).first('id')) {
        throw Object.assign(new Error('That M-Pesa code is already recorded on another payment'), { status: 409 });
      }
      const account = await getOrCreateAccount(trx, 'user', booking.user_id);
      const guest = await trx('users').where({ id: booking.user_id }).first('phone');
      const [{ id: refundId }] = await trx('payout_requests').insert({
        reference: `RF-${Date.now().toString(36).toUpperCase()}-${booking.id}`, kind: 'refund', booking_id: booking.id,
        account_id: account.id, requested_by: booking.user_id, amount, destination_phone: guest?.phone || 'sent by hand',
        status: 'completed', requires_approval: true, approved_by: req.user.id, approved_at: new Date(),
        mpesa_transaction_id: ref, completed_at: new Date(),
      }).returning('id');
      await postRefund(trx, booking, { amount, refundId, createdBy: req.user.id });
      await logAdminAction(trx, req.user.id, 'booking.refund_sent', 'booking', booking.id, { amount, mpesa_ref: ref });
      send = await notifyUser(trx, {
        userId: booking.user_id, type: 'refund_sent', link: 'bookings',
        text: `Your KES ${amount.toLocaleString('en-KE')} refund for booking ${booking.reference} was sent. M-Pesa code ${ref}.`,
      });
    });
    await send?.();
    res.json({ message: 'Refund recorded', amount });
  } catch (err) { if (!err.status) reportError(err, { route: 'POST /api/admin/bookings/:id/refund-sent', userId: req.user.id }); res.status(err.status || 500).json({ error: err.message }); }
});

export default router;
