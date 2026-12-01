import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { createLeadForAgent } from '../leads.js';
import { reverseLedgerTransaction } from '../ledger.js';
import { reportError } from '../errors.js';
import { notifyUser } from '../notify.js';
import { shouldNotify } from '../notificationPreferences.js';
import { DEFAULT_STAY_COMMISSION_RATE } from '../commissionRates.js';
import { stayPriceBreakdown, stayLodging, daysBetween, nairobiDateString } from '../../shared/stay-pricing.js';
import { isYmd, addDays } from '../../shared/plans.js';
import { dealsForListing } from '../stayExtras.js';
import { hostDepositPercent } from '../stayPayments.js';

const router = Router();

// Timestamp alone collides under real concurrency -- two requests landing in
// the same millisecond (proven while testing WI-15's booking-conflict fix:
// two simultaneous bookings can both reach this point) would otherwise both
// generate an identical reference and the loser would fail on
// bookings_reference_unique with a raw 500, masking the real 409 conflict
// response below. The random suffix makes that collision astronomically
// unlikely without changing the reference's format.
function ref() {
  return 'NYM-' + Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 6).toUpperCase();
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
  } catch (err) { reportError(err, { route: 'GET /api/bookings', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// POST /api/bookings
router.post('/', requireAuth, async (req, res) => {
  try {
    // `total_amount` is deliberately never read from req.body here -- every
    // type below re-derives it server-side (see the big comment further down).
    const { listing_id, type, check_in, check_out, guests, notes, facility_ids } = req.body;
    if (!listing_id || !type) return res.status(400).json({ error: 'listing_id and type required' });

    // guests is an integer column -- rounded once here, not per use site, so
    // a fractional value from a buggy or malicious client never reaches it
    // (this was a real, pre-existing gap: ANY stay booking with a fractional
    // guest count already 500'd on this insert, facilities or not -- found
    // while fixing a related OMARI REVIEWER finding about guests feeding a
    // facility's quantity unrounded). Left undefined/null for a type that
    // never collects guests at all (buy/rent/land).
    const guestCount = guests != null ? Math.max(1, Math.floor(Number(guests)) || 1) : undefined;

    const insert = {
      reference: ref(), user_id: req.user.id,
      listing_id, type, check_in, check_out,
      guests: guestCount, notes, status: 'pending',
    };

    // A booking's amount is money -- never trust the client for it, for ANY
    // type, the same principle /api/mpesa/stk already applies to whatever it
    // finds sitting in this column (it re-derives from a listing/tenant
    // record for some sources, but for bookings it just trusts total_amount
    // outright -- so this column has to be trustworthy the moment it's
    // written, not just at STK time). Every branch below re-derives the real
    // figure server-side from the listing (and, for stay, the requested
    // dates) and freezes it on the booking row; `total_amount` from the
    // client is never assigned to anything.
    let rentListing = null;
    // Fetched for any type that should file a real CRM lead below (rent
    // already did; land joins it as part of wiring the real Land Enquiry
    // flow -- see the P1 report's Finding B). Kept as a separate variable
    // from rentListing rather than reusing it, since land has no deposit/
    // agency-fee pricing math and shouldn't run through that block at all.
    let leadListing = null;
    // Hoisted out of the 'stay' branch below the same way rentListing/
    // leadListing are, so the host-notification block further down (WI-42)
    // can reach it without a second fetch.
    let stayListing = null;
    // Hoisted the same way, so the booking_facilities insert after the main
    // booking insert below can reach what was actually booked and charged.
    let bookedFacilities = [];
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
    } else if (type === 'stay') {
      // Priced by shared/stay-pricing.js, the same function calcBookStay()
      // (src/js/booking-payment.js) runs for the live preview the guest sees
      // before submitting: nightly_rate (falling back to the listing's own
      // price for a stay listing that hasn't set one) times nights, plus an
      // optional cleaning fee and facilities, plus OMARI's guest service fee.
      // Never the client's own arithmetic on the same inputs -- a client can
      // misreport the total even if it reports genuine check_in/check_out
      // dates.
      stayListing = await db('listings').where({ id: listing_id }).first();
      if (!stayListing) return res.status(404).json({ error: 'Listing not found' });
      if (!check_in || !check_out) return res.status(400).json({ error: 'check_in and check_out are required for a stay booking' });
      const nights = Math.max(1, Math.round((new Date(check_out) - new Date(check_in)) / 86400000));
      if (!Number.isFinite(nights)) return res.status(400).json({ error: 'Invalid check_in/check_out dates' });
      const nightlyRate = Number(stayListing.nightly_rate || stayListing.price);
      const cleaningFee = Number(stayListing.cleaning_fee || 0);

      // Facilities (Spa, Go-Karting, a Conference Room) are optional add-ons
      // scoped to this listing's own property (or the listing itself, for a
      // standalone stay) -- re-fetched and re-validated here rather than
      // trusting facility_ids' prices from the client, same "never trust the
      // client for money" principle the rest of this route already follows.
      // An id that doesn't resolve to a live facility actually belonging to
      // this listing is silently dropped, not charged for and not an error:
      // a facility could have gone hidden between the booking modal loading
      // and this submit, which isn't the guest's fault.
      if (Array.isArray(facility_ids) && facility_ids.length) {
        const candidates = stayListing.property_id
          ? await db('listing_facilities').where({ property_id: stayListing.property_id, status: 'live' })
          : await db('listing_facilities').where({ listing_id: stayListing.id, status: 'live' });
        const byId = new Map(candidates.map(f => [f.id, f]));
        // De-duplicated (OMARI REVIEWER nit): a repeated id -- [5,5,5] from a
        // double-click or a retried request -- is a real facility picked
        // once, not three separate bookable extras, so it's charged and
        // snapshotted once.
        const uniqueIds = [...new Set(facility_ids.map(Number))];
        // Reuses the same guestCount rounded above -- a per_guest facility's
        // quantity (OMARI REVIEWER finding, Medium) and the booking's own
        // guests column must agree, not be rounded independently in two
        // places. Wrapping both inserts in one transaction below closes the
        // "orphaned booking" gap structurally, on top of this.
        bookedFacilities = uniqueIds
          .map(id => byId.get(id))
          .filter(Boolean)
          .map(f => ({
            facility_id: f.id, name: f.name, price: Number(f.price),
            quantity: f.rate_unit === 'per_night' ? nights : f.rate_unit === 'per_guest' ? (guestCount || 1) : 1,
          }));
      }
      const facilitiesTotal = bookedFacilities.reduce((sum, f) => sum + f.price * f.quantity, 0);

      // facilitiesTotal is part of the stay price, the same as cleaningFee, so
      // it carries the guest fee and the host commission like everything
      // else the guest is paying the host for.
      //
      // The host's commission comes from this listing's own rate, or the
      // standard rate for a stay listing nobody has configured (at payment
      // time that case used to fall through to a 0% commission). The deposit
      // comes from the host's own setting. Every figure is frozen onto the
      // booking: the ledger splits payments from what's stored here, so a
      // later rate or setting change never alters this booking.
      const staysRow = await db('stays_listings').where({ listing_id: stayListing.id }).first('direct_booking_rate');
      const commissionRate = staysRow?.direct_booking_rate != null
        ? Number(staysRow.direct_booking_rate)
        : DEFAULT_STAY_COMMISSION_RATE;
      // The host's seasonal deals price the nights one by one: a deal that
      // covers only some of the stay discounts only those nights.
      const checkInYmd = String(check_in).slice(0, 10);
      const deals = isYmd(checkInYmd)
        ? await dealsForListing(db, stayListing, checkInYmd, addDays(checkInYmd, nights - 1))
        : [];
      const lodging = stayLodging({ baseRate: nightlyRate, checkIn: checkInYmd, nights, deals });
      insert.discount_amount = lodging.discount;
      insert.deal_summary = lodging.deals.map(d => d.name).join(', ').slice(0, 200) || null;
      const price = stayPriceBreakdown({
        nightlyRate, nights, cleaningFee, facilitiesTotal, commissionRate,
        lodgingTotal: lodging.lodging,
        depositPercent: await hostDepositPercent(db, stayListing.agent_id),
        daysUntilCheckIn: daysBetween(nairobiDateString(), check_in),
      });
      Object.assign(insert, {
        total_amount: price.total,
        subtotal_amount: price.subtotal,
        service_fee_amount: price.serviceFee,
        service_fee_rate: price.serviceFeeRate,
        commission_amount: price.commission,
        commission_rate: price.commissionRate,
        deposit_percent: price.depositPercent,
        upfront_amount: price.deposit,
        balance_amount: price.balance,
        balance_status: price.balance > 0 ? 'due' : 'none',
      });
    } else if (type === 'land') {
      // Land has no separate deposit/agency-fee concept the way rent does --
      // the listing's own asking price is the only trustworthy figure.
      leadListing = await db('listings').where({ id: listing_id }).first();
      if (!leadListing) return res.status(404).json({ error: 'Listing not found' });
      insert.total_amount = Number(leadListing.price);
    } else {
      // 'buy' (a plain enquiry, same as rent/land -- no payment at this
      // step) and any other type not otherwise handled above: same
      // principle -- the listing's own asking price, never a
      // client-supplied figure. Assigned to leadListing (not just a local
      // const) so the createLeadForAgent call below can see it for 'buy'
      // the same way it already does for rent/land.
      leadListing = await db('listings').where({ id: listing_id }).first();
      if (!leadListing) return res.status(404).json({ error: 'Listing not found' });
      insert.total_amount = Number(leadListing.price);
    }

    // One transaction (OMARI REVIEWER finding, Medium): the booking row and
    // its facilities snapshot must succeed or fail together. Previously a
    // failure on the second insert (a fractional guest count was the one
    // proven way to trigger it, now rounded away above, but this closes the
    // gap structurally rather than for just that one cause) left a real,
    // payable booking behind with no record of which facilities were on it
    // or what it was actually charged for -- unexplainable and unrefundable
    // line by line.
    const id = await db.transaction(async trx => {
      const [{ id: bookingId }] = await trx('bookings').insert(insert).returning('id');
      if (bookedFacilities.length) {
        await trx('booking_facilities').insert(
          bookedFacilities.map(f => ({ booking_id: bookingId, ...f }))
        );
      }
      return bookingId;
    });

    // An "Enquire" is a real buyer-interest signal for that listing's agent --
    // file it as a real Pipeline lead (New Inquiry stage) rather than leaving
    // it as just a booking row only the buyer and admin ever see. Awaited
    // (not fire-and-forget) so there's no dangling async work left running
    // past the response -- createLeadForAgent still fails silently on its
    // own terms (see server/leads.js), this just makes sure that failure (or
    // success) is fully settled before we respond, not orphaned afterward.
    // Originally rent-only; extended to land the same way once Land Enquiry
    // got wired to real listings instead of the mock PROPS array; extended
    // again to buy once "Schedule Viewing" was replaced with the same plain
    // Enquire pattern rent/land already used -- buy falls into the same
    // default notes wording as rent below, since they're now the same kind
    // of plain enquiry (land is the only type with extra notes to fold in).
    if ((type === 'rent' || type === 'land' || type === 'buy') && leadListing && leadListing.agent_id) {
      await createLeadForAgent(db, {
        agentId: leadListing.agent_id, buyerId: req.user.id, source: 'listing',
        propertyType: leadListing.property_type, preferredLocation: leadListing.county,
        budgetMin: Number(leadListing.price), budgetMax: Number(leadListing.price),
        matchedListingId: leadListing.id,
        notes: type === 'land'
          ? `Land enquiry about "${leadListing.title}" via the website.${notes ? ' Notes: ' + notes : ''}`
          : type === 'buy'
          ? `Scheduled a viewing for "${leadListing.title}" via the website.${notes ? ' Notes: ' + notes : ''}`
          : `Enquired about "${leadListing.title}" via the website.`,
      }).catch(err => console.error(`Failed to create lead from ${type} enquiry:`, err.message || err));
    }

    // A stay booking has no equivalent lead/pipeline surface (Agent CRM is
    // agent-only; a host has no Pipeline tab) -- the host's own signal is a
    // real notification instead, same as rent_payment_received already is
    // for a landlord. Fired on creation (status 'pending'), not on payment,
    // since "someone requested my place" is the thing a host needs to know
    // about, not just confirmation money landed (WI-42).
    if (type === 'stay' && stayListing && stayListing.agent_id
        && await shouldNotify(db, stayListing.agent_id, 'new_booking_received')) {
      await notifyUser(db, {
        userId: stayListing.agent_id, type: 'new_booking_received', link: 'my-dashboard',
        text: `New booking request for "${stayListing.title}".`,
      }).catch(err => console.error('Failed to notify host of new stay booking:', err.message || err));
    }

    // The amounts come back so the client charges the deposit the server
    // actually stored, even if the host changed their setting after the
    // booking modal opened.
    const created = await db('bookings').where({ id }).first();
    const num = v => (v == null ? null : Number(v));
    res.status(201).json({
      id, reference: created.reference,
      total_amount: num(created.total_amount),
      upfront_amount: num(created.upfront_amount),
      balance_amount: num(created.balance_amount),
      deposit_percent: created.deposit_percent ?? null,
      discount_amount: num(created.discount_amount),
      deal_summary: created.deal_summary ?? null,
    });
  } catch (err) {
    reportError(err, { route: 'POST /api/bookings', userId: req.user.id });
    // 23P01 = exclusion_violation -- the bookings_no_overlapping_stay_dates
    // constraint (server/db.js) rejected this insert because it overlaps an
    // existing, non-cancelled 'stay' booking for the same listing. This is
    // the expected, correct outcome of a real double-booking attempt, not a
    // server error -- surfaced as a real conflict response, not a 500.
    if (err.code === '23P01') {
      return res.status(409).json({ error: 'Those dates are no longer available for this listing.' });
    }
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/bookings/:id/cancel
//
// Cancelling a PAID booking has to unwind its ledger transaction, not just
// flip a status column (H8 in the backend architecture audit). Previously it
// did only the latter, which left the agent credited for a booking that never
// happened -- and worse, releaseMaturedHolds() (server/ledger.js) had no
// status filter, so once check_in arrived those held earnings were released
// into available_balance and became withdrawable via a real B2C payout.
//
// The reversal unwinds the collection: the agent's held credit goes away and
// mpesa_suspense returns to where it stood before the booking was paid.
//
// NOTE: it deliberately does not *send* the guest's money back, and it does
// not by itself record that the platform owes it -- after the reversal every
// account is square again while the cash is still sitting at Safaricom. The
// guest's claim and the actual M-Pesa B2C refund are raised explicitly by
// POST /api/payouts/refunds (see the long comment there), which is gated by
// REFUNDS_ENABLED and runs through the same approval threshold as an agent
// withdrawal. Cancelling is therefore still not, on its own, a refund.
router.patch('/:id/cancel', requireAuth, async (req, res) => {
  try {
    let reversed = false;
    await db.transaction(async trx => {
      // Locked for the whole decision so two concurrent cancels can't both
      // see 'paid' and post two reversals against the same transaction.
      const row = await trx('bookings').where({ id: req.params.id, user_id: req.user.id }).forUpdate().first();
      if (!row) { const e = new Error('Booking not found'); e.status = 404; throw e; }
      if (row.status === 'completed') { const e = new Error('Cannot cancel completed booking'); e.status = 400; throw e; }
      if (row.status === 'cancelled') return; // already cancelled -- idempotent no-op, never a second reversal

      await trx('bookings').where({ id: row.id }).update({ status: 'cancelled', updated_at: new Date() });

      if (row.payment_status === 'paid') {
        const txn = await trx('ledger_transactions')
          .where({ source_table: 'bookings', source_id: row.id, type: 'booking_payment', status: 'posted' })
          .first();
        if (txn) {
          await reverseLedgerTransaction(trx, txn.id, {
            createdBy: req.user.id,
            notes: `Booking ${row.reference} cancelled by guest`,
          });
          reversed = true;
        }
      }

      // A balance the guest already paid in the app is OMARI-held money too,
      // posted under its own source (see postBookingBalanceLedger in
      // server/routes/mpesa.js), so it has to be unwound the same way. A
      // balance paid to the host in person never touched the ledger, so
      // there is nothing to reverse for it here.
      const balanceTxn = await trx('ledger_transactions')
        .where({ source_table: 'booking_balances', source_id: row.id, type: 'booking_balance', status: 'posted' })
        .first();
      if (balanceTxn) {
        await reverseLedgerTransaction(trx, balanceTxn.id, {
          createdBy: req.user.id,
          notes: `Booking ${row.reference} cancelled by guest (balance)`,
        });
        reversed = true;
      }
    });
    res.json({ message: 'Booking cancelled', ledger_reversed: reversed });
  } catch (err) { reportError(err, { route: 'PATCH /api/bookings/:id/cancel', userId: req.user.id }); res.status(err.status || 500).json({ error: err.message }); }
});

export default router;
