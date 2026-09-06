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

    const insert = {
      reference: ref(), user_id: req.user.id,
      listing_id, type, check_in, check_out,
      guests, notes, status: 'pending',
    };

    // A rent booking's amount is money -- never trust the client for it, the
    // same principle /api/mpesa/stk already applies. Re-derive the deposit
    // (the listing's own landlord-set amount, or a 2x-rent estimate for a
    // listing that hasn't set one) and the agency fee (1 month, only when the
    // listing's owner is a real agent) fresh from the listing here, and freeze
    // both on the booking row so the ledger split at payment time can't drift
    // from what was actually charged.
    if (type === 'rent') {
      const listing = await db('listings').where({ id: listing_id }).first();
      if (!listing) return res.status(404).json({ error: 'Listing not found' });
      const deposit_amount = listing.deposit_amount != null ? Number(listing.deposit_amount) : Number(listing.price) * 2;
      let agency_fee_amount = 0;
      if (listing.agent_id) {
        const owner = await db('users').where({ id: listing.agent_id }).select('role').first();
        if (owner && owner.role === 'agent') agency_fee_amount = Number(listing.price);
      }
      insert.deposit_amount = deposit_amount;
      insert.agency_fee_amount = agency_fee_amount;
      insert.total_amount = deposit_amount + agency_fee_amount;
    } else {
      insert.total_amount = total_amount;
    }

    const [{ id }] = await db('bookings').insert(insert).returning('id');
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
