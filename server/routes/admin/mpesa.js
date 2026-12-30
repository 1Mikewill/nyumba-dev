import { Router } from 'express';
import { db } from '../../db.js';
import { computeListSummary } from './helpers.js';
import { reportError } from '../../errors.js';
import { hideContacts } from '../../mask.js';

const router = Router();

// GET /api/admin/mpesa-transactions?status=&search=&limit=&offset= — cross-user oversight.
// Also read-only -- same reasoning as bookings above, and mpesa_transactions
// is meant to mirror Safaricom's own record of what happened, which an admin
// editing it would undermine.
router.get('/mpesa-transactions', async (req, res) => {
  try {
    const { status, search, limit = 50, offset = 0 } = req.query;
    let query = db('mpesa_transactions as m').leftJoin('bookings as b', 'm.booking_id', 'b.id');
    if (status) query = query.where('m.status', status);
    if (search) {
      const s = `%${search}%`;
      query = query.where(w => w.whereILike('m.phone', s).orWhereILike('m.mpesa_receipt', s).orWhereILike('m.checkout_request_id', s).orWhereILike('b.reference', s));
    }
    const total = await query.clone().count('m.id as count').first();
    const rows = await query.clone()
      .orderBy('m.created_at', 'desc').limit(Math.min(Number(limit) || 50, 100)).offset(Number(offset) || 0)
      .select('m.*', 'b.reference as booking_reference');
    const summary = await computeListSummary(query, {
      breakdowns: [{ column: 'm.status', label: 'status' }],
      revenue: { column: 'm.amount', apply: q => q.where('m.status', 'success') },
      dateColumn: 'm.created_at',
    });
    res.json({ total: Number(total.count), data: hideContacts(req.user, rows), summary });
  } catch (err) { reportError(err, { route: 'GET /api/admin/mpesa-transactions', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

export default router;
