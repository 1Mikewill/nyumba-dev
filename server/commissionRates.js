// Single source of truth for what OMARI actually takes on a stay booking.
//
// M6 in the backend architecture audit: four different places disagreed about
// this number, and only one of them moved real money.
//   * the ledger (server/routes/mpesa.js) split at stays_listings
//     .direct_booking_rate -- 3% by default. This is the real one.
//   * the KRA tax report hardcoded 0.09 ("avg 9%") and a 0.91 net multiplier
//   * the host dashboard hardcoded the same 0.91 net multiplier
//   * the pricing advisor's "savings vs Airbnb" used 0.08 against an 18%
//     Airbnb rate, implying OMARI takes 10%
// So a host was credited 97% of a booking but told they had netted 91%. On the
// KRA report -- a document a host files tax from -- that understated their real
// rental income. Everything that reports a commission now derives it from here
// or, better, from what the ledger actually recorded.

// The two constants now live in shared/commission-rates.js so the browser
// bundle can import the same definition instead of hardcoding its own copy
// (WI-22 -- the Stays page was advertising 8-10% while the ledger charged 3%).
// Re-exported here so every existing server-side import path keeps working and
// this file remains the server's single entry point for commission facts.
export { DEFAULT_STAY_COMMISSION_RATE, STAY_GUEST_SERVICE_FEE_RATE, AIRBNB_BENCHMARK_RATE } from '../shared/commission-rates.js';
import { DEFAULT_STAY_COMMISSION_RATE } from '../shared/commission-rates.js';

// The effective commission rate for each of `bookings`, as a Map of
// booking id -> rate.
//
// Prefers ledger_transactions.commission_rate, which is frozen at posting time
// (server/ledger.js) and is therefore the rate that was genuinely applied to
// that specific booking's money -- not a rate re-derived later from config
// that may since have changed. Falls back to the listing's own configured rate
// for a booking with no posted ledger transaction (paid before the ledger
// existed, or not yet paid), and to the default for a stay listing with no
// stays_listings row at all.
export async function commissionRateByBooking(dbOrTrx, bookings) {
  const rates = new Map();
  if (!bookings?.length) return rates;

  const posted = await dbOrTrx('ledger_transactions')
    .where({ source_table: 'bookings', type: 'booking_payment', status: 'posted' })
    .whereIn('source_id', bookings.map(b => b.id))
    .select('source_id', 'commission_rate');
  for (const t of posted) {
    if (t.commission_rate !== null && t.commission_rate !== undefined) {
      rates.set(t.source_id, Number(t.commission_rate));
    }
  }

  const missing = bookings.filter(b => !rates.has(b.id));
  if (missing.length) {
    const listingIds = [...new Set(missing.map(b => b.listing_id).filter(Boolean))];
    const staysRows = listingIds.length
      ? await dbOrTrx('stays_listings').whereIn('listing_id', listingIds).select('listing_id', 'direct_booking_rate')
      : [];
    const byListing = new Map(staysRows.map(r => [r.listing_id, Number(r.direct_booking_rate)]));
    for (const b of missing) {
      const rate = byListing.get(b.listing_id);
      rates.set(b.id, Number.isFinite(rate) ? rate : DEFAULT_STAY_COMMISSION_RATE);
    }
  }
  return rates;
}

// What the host earned from a booking before OMARI's commission. A stay
// priced by shared/stay-pricing.js stores its stay price separately from the
// guest service fee, which is OMARI's and not the host's rental income. A
// booking made before that had no separate fee: the ledger credited the host
// a share of the whole total, so the whole total is what they earned from.
// A cancelled booking earned only what the host kept of it (the policy in
// shared/stay-cancellation.js), already net of commission.
export function bookingHostGross(b) {
  if (b.status === 'cancelled') return Number(b.cancellation_host_amount || 0);
  return b.subtotal_amount != null ? Number(b.subtotal_amount) : Number(b.total_amount || 0);
}

// OMARI's commission on one booking: the amount frozen on the booking when
// it was priced, or, for an older booking, its total at its own real rate.
export function bookingCommission(b, rates) {
  if (b.status === 'cancelled') return 0;
  if (b.commission_amount != null) return Number(b.commission_amount);
  const rate = rates?.get(b.id) ?? DEFAULT_STAY_COMMISSION_RATE;
  return Number(b.total_amount || 0) * rate;
}

// Cancelled bookings the host kept nothing from aren't income at all.
export function countsAsHostIncome(b) {
  return b.status !== 'cancelled' || Number(b.cancellation_host_amount) > 0;
}

// Total commission across `bookings`, charged per booking at its own real
// rate -- never one blended rate applied to the whole portfolio, since two
// listings can legitimately carry different rates.
export function totalCommission(bookings, rates) {
  return bookings.reduce((sum, b) => sum + bookingCommission(b, rates), 0);
}
