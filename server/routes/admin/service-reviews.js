import { Router } from 'express';
import { db } from '../../db.js';
import { reportError } from '../../errors.js';
import { logAdminAction } from './helpers.js';
import { recalcProviderRating } from '../services_market.js';

// Service reviews are public (owner's decision 2026-12-19). Admin can hide
// an abusive or fake one, with a reason; hiding takes it off the provider's
// profile and out of their average. Unhiding puts it back.
const router = Router();

// GET /api/admin/service-reviews?hidden=true|false — latest rated jobs.
router.get('/service-reviews', async (req, res) => {
  try {
    let q = db('service_bookings as sb')
      .leftJoin('service_providers as sp', 'sb.provider_id', 'sp.id')
      .leftJoin('users as u', 'sb.customer_id', 'u.id')
      .whereNotNull('sb.rating');
    if (req.query.hidden === 'true') q = q.where('sb.review_hidden', true);
    if (req.query.hidden === 'false') q = q.where('sb.review_hidden', false);
    const rows = await q.orderByRaw('coalesce(sb.reviewed_at, sb.updated_at) desc').limit(100)
      .select('sb.id', 'sb.reference', 'sb.rating', 'sb.review', 'sb.review_reply', 'sb.review_hidden', 'sb.review_hidden_reason',
        'sb.service_category', db.raw('coalesce(sb.reviewed_at, sb.updated_at) as reviewed_at'),
        'sp.id as provider_id', 'sp.name as provider_name', 'u.name as reviewer_name', 'u.email as reviewer_email');
    res.json({ data: rows });
  } catch (err) { reportError(err, { route: 'GET /api/admin/service-reviews', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// PATCH /api/admin/service-reviews/:bookingId {hidden, reason}
router.patch('/service-reviews/:bookingId', async (req, res) => {
  try {
    const hidden = req.body?.hidden === true;
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 500) : '';
    if (req.body?.hidden !== true && req.body?.hidden !== false) return res.status(400).json({ error: 'hidden must be true or false' });
    if (hidden && !reason) return res.status(400).json({ error: 'Say why the review is hidden' });
    const booking = await db('service_bookings').where({ id: Number(req.params.bookingId) || 0 }).first();
    if (!booking || booking.rating == null) return res.status(404).json({ error: 'Review not found' });
    await db.transaction(async trx => {
      await trx('service_bookings').where({ id: booking.id }).update({
        review_hidden: hidden, review_hidden_reason: hidden ? reason : null, review_hidden_by: hidden ? req.user.id : null,
      });
      if (booking.provider_id) await recalcProviderRating(trx, booking.provider_id);
      await logAdminAction(trx, req.user.id, hidden ? 'service_review.hide' : 'service_review.unhide', 'service_booking', booking.id, { reason: reason || null });
    });
    res.json({ message: hidden ? 'Review hidden' : 'Review shown again' });
  } catch (err) { reportError(err, { route: 'PATCH /api/admin/service-reviews/:bookingId', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

export default router;
