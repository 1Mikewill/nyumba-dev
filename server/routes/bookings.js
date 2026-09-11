import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { createLeadForAgent } from '../leads.js';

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
    let rentListing = null;
    // Fetched for any type that should file a real CRM lead below (rent
    // already did; land joins it as part of wiring the real Land Enquiry
    // flow -- see the P1 report's Finding B). Kept as a separate variable
    // from rentListing rather than reusing it, since land has no deposit/
    // agency-fee pricing math and shouldn't run through that block at all.
    let leadListing = null;
    if (type === 'rent') {
      rentListing = await db('listings').where({ id: listing_id }).first();
      if (!rentListing) return res.status(404).json({ error: 'Listing not found' });
      const deposit_amount = rentListing.deposit_amount != null ? Number(rentListing.deposit_amount) : Number(rentListing.price) * 2;
      let agency_fee_amount = 0;
      if (rentListing.agent_id) {
        const owner = await db('users').where({ id: rentListing.agent_id }).select('role').first();
        if (owner && owner.role === 'agent') agency_fee_amount = Number(rentListing.price);
      }
      insert.deposit_amount = deposit_amount;
      insert.agency_fee_amount = agency_fee_amount;
      insert.total_amount = deposit_amount + agency_fee_amount;
      leadListing = rentListing;
    } else {
      insert.total_amount = total_amount;
      if (type === 'land') {
        leadListing = await db('listings').where({ id: listing_id }).first();
        if (!leadListing) return res.status(404).json({ error: 'Listing not found' });
      }
    }

    const [{ id }] = await db('bookings').insert(insert).returning('id');

    // An "Enquire" is a real buyer-interest signal for that listing's agent --
    // file it as a real Pipeline lead (New Inquiry stage) rather than leaving
    // it as just a booking row only the buyer and admin ever see. Awaited
    // (not fire-and-forget) so there's no dangling async work left running
    // past the response -- createLeadForAgent still fails silently on its
    // own terms (see server/leads.js), this just makes sure that failure (or
    // success) is fully settled before we respond, not orphaned afterward.
    // Originally rent-only; extended to land the same way once Land Enquiry
    // got wired to real listings instead of the mock PROPS array.
    if ((type === 'rent' || type === 'land') && leadListing && leadListing.agent_id) {
      await createLeadForAgent(db, {
        agentId: leadListing.agent_id, buyerId: req.user.id, source: 'listing',
        propertyType: leadListing.property_type, preferredLocation: leadListing.county,
        budgetMin: Number(leadListing.price), budgetMax: Number(leadListing.price),
        matchedListingId: leadListing.id,
        notes: type === 'land'
          ? `Land enquiry about "${leadListing.title}" via the website.${notes ? ' Notes: ' + notes : ''}`
          : `Enquired about "${leadListing.title}" via the website.`,
      }).catch(err => console.error(`Failed to create lead from ${type} enquiry:`, err.message || err));
    }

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
