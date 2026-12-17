// Commission constants shared by the server and the browser bundle.
//
// These used to live only in server/commissionRates.js, which remains the
// server's entry point and simply re-exports them, so no server-side import
// path changed. They were lifted here (WI-22) because the Stays page needed
// the real rate too, and there were only two ways to give it one:
//
//   * import server/commissionRates.js from the client -- it happens to be
//     dependency-free today, but the moment anyone adds `import { db }` to it
//     (entirely reasonable, it already has db-taking helpers) the browser
//     bundle would start pulling in knex and pg.
//   * duplicate the number in the frontend -- which is the exact bug being
//     fixed here.
//
// So: one definition, no dependencies, importable from either side. Nothing in
// this file may ever import anything.
//
// Background (M6 in the backend architecture audit): four places once
// disagreed about OMARI's stay commission and only one of them moved real
// money. A host was credited 97% of a booking but told they had netted 91%,
// and the KRA report -- a document hosts file tax from -- understated their
// real rental income as a result. The Stays page was a fifth disagreeing copy:
// it advertised "8-10% commission" and a bare "8%" while the ledger charged 3%,
// then elsewhere on the same page told hosts they pay "only 3% (vs 8-10%
// standard)" -- presenting OMARI's real rate as a discount off a rate OMARI
// never charged.

// Mirrors stays_listings.direct_booking_rate's column default (server/db.js
// imports this, so the column default and this constant cannot drift).
// Individual listings may carry their own rate; this is the standard one, and
// the only rate a public page with no specific listing in hand can honestly
// quote.
//
// December 2026: raised from 3% to 4%, alongside a separate 4% guest service
// fee (below). Before this, the guest paid an 8% "service fee" that the ledger
// split like the rest of the booking, so 97% of it went to the host and OMARI
// kept 3% of the whole total. Now the host's commission is taken from the
// stay price alone and the guest fee is OMARI's in full. See
// shared/stay-pricing.js for how a booking is priced.
export const DEFAULT_STAY_COMMISSION_RATE = 0.04;

// What the guest pays OMARI on top of the stay price (nights, cleaning,
// facilities). Kept by OMARI in full; never part of the host's earnings.
export const STAY_GUEST_SERVICE_FEE_RATE = 0.04;

// The commission a host pays on a stay booked on `today` (YYYY-MM-DD, Nairobi
// time). Hosts pay none while OMARI's launch free period runs: the same
// platform_settings.free_until date that makes agent and landlord plans free,
// so one admin setting moves all three. The owner paused stay commission this
// way on 2026-12-15 so hosts pay nothing during the launch period. After it, a
// listing's own rate applies, or the standard one when the listing has none.
//
// The rate is frozen onto each booking when it is made (POST /api/bookings),
// so a booking made inside the free period stays commission-free even if the
// guest pays the balance after the period ends.
export function stayCommissionRateOn(today, freeUntil, listingRate = null) {
  if (isYmdString(today) && isYmdString(freeUntil) && today <= freeUntil) return 0;
  const rate = Number(listingRate);
  return listingRate !== null && listingRate !== undefined && listingRate !== '' && Number.isFinite(rate)
    ? rate
    : DEFAULT_STAY_COMMISSION_RATE;
}

function isYmdString(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

// Airbnb's own combined host+guest take, used only as a comparison figure.
// Not a rate OMARI charges.
export const AIRBNB_BENCHMARK_RATE = 0.18;

// "3%" for 0.03 — formats a rate for display without any caller re-deriving
// the percentage by hand (which is how the hardcoded copies appeared in the
// first place).
export function formatRatePct(rate) {
  const pct = Number(rate) * 100;
  if (!Number.isFinite(pct)) return '';
  // Whole numbers render as "3%", not "3.0%"; fractional rates keep one place.
  return (Number.isInteger(pct) ? String(pct) : pct.toFixed(1)) + '%';
}
