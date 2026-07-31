import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

function ref() {
  return 'NYM-' + Date.now().toString(36).toUpperCase();
}

// GET /api/bookings — my bookings
router.get('/', requireAuth, async (req, res) => {
  try {
    const rows = await db('bookings as b')
      .leftJoin('listings as l', 'b.listing_id', 'l.id')
      .where('b.user_id', req.user.id)
      .orderBy('b.created_at', 'desc')
      .select('b.*', 'l.title as listing_title', 'l.county as listing_county',
        'l.town as listing_town', 'l.cover_photo as listing_cover_photo');
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// POST /api/bookings
router.post('/', requireAuth, async (req, res) => {
  try {
    const { listing_id, type, check_in, check_out, guests, total_amount, notes } = req.body;
    if (!listing_id || !type) return res.status(400).json({ error: 'listing_id and type required' });
    const [{ id }] = await db('bookings').insert({
      reference: ref(), user_id: req.user.id,
      listing_id, type, check_in, check_out,
      guests, total_amount, notes, status: 'pending',
    }).returning('id');
    res.status(201).json({ id, reference: (await db('bookings').where({ id }).first()).reference });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// PATCH /api/bookings/:id/cancel
router.patch('/:id/cancel', requireAuth, async (req, res) => {
  try {
    const row = await db('bookings').where({ id: req.params.id, user_id: req.user.id }).first();
    if (!row) return res.status(404).json({ error: 'Booking not found' });
    if (row.status === 'completed') return res.status(400).json({ error: 'Cannot cancel completed booking' });
    await db('bookings').where({ id: req.params.id }).update({ status: 'cancelled' });
    res.json({ message: 'Booking cancelled' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

export default router;
