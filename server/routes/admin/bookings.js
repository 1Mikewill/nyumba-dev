import { Router } from 'express';
import { db } from '../../db.js';
import { computeListSummary } from './helpers.js';
import { reportError } from '../../errors.js';

const router = Router();

// GET /api/admin/bookings?status=&payment_status=&search=&limit=&offset= — cross-user oversight.
// Deliberately read-only: no PATCH here. Letting admins directly flip
// payment_status/status would be a real fraud lever (fake a "paid" booking
// without an actual M-Pesa transaction); the safe primitives already exist
// (mpesa.js's /callback and /query), so this is visibility only for now.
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
      .select('b.*', 'u.name as user_name', 'u.email as user_email', 'l.title as listing_title');
    const summary = await computeListSummary(query, {
      breakdowns: [{ column: 'b.status', label: 'status' }, { column: 'b.payment_status', label: 'payment_status' }],
      revenue: { column: 'b.total_amount', apply: q => q.where('b.payment_status', 'paid') },
      dateColumn: 'b.created_at',
    });
    res.json({ total: Number(total.count), data: rows, summary });
  } catch (err) { reportError(err, { route: 'GET /api/admin/bookings', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

export default router;
