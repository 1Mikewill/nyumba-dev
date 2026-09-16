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
export const DEFAULT_STAY_COMMISSION_RATE = 0.03;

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
