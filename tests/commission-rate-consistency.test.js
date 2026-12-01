import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';
import { postLedgerTransaction } from '../server/ledger.js';
import {
  DEFAULT_STAY_COMMISSION_RATE, STAY_GUEST_SERVICE_FEE_RATE, AIRBNB_BENCHMARK_RATE, commissionRateByBooking,
} from '../server/commissionRates.js';

// M6 (backend architecture audit): four places disagreed about OMARI's cut of
// a stay booking. Only the ledger moved real money (3%); the host dashboard
// and the KRA tax report both reported 9%, and the pricing advisor implied
// 10%. A host was credited 97% and told they netted 91% -- on the KRA report,
// that understates the rental income they file tax on.
//
// These tests pin the reports to what the LEDGER actually did, which is the
// only number that reflects reality.

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

async function makeHostWithPaidStay({ rate = null, amount = 100000 } = {}) {
  const { user: host, token: hostToken } = await makeAuthedUser({ role: 'agent' });
  const { user: guest } = await makeAuthedUser({ role: 'buyer' });
  const [{ id: listingId }] = await db('listings').insert({
    slug: `stay-m6-${Date.now()}-${Math.random()}`, title: 'Host Stay', type: 'stay',
    county: 'Nairobi', town: 'Kilimani', price: amount, nightly_rate: amount,
    agent_id: host.id, status: 'live',
  }).returning('id');
  if (rate !== null) {
    await db('stays_listings').insert({ listing_id: listingId, direct_booking_rate: rate });
  }
  const today = new Date().toISOString().slice(0, 10);
  const [{ id: bookingId }] = await db('bookings').insert({
    reference: `NYM-M6-${Date.now()}-${Math.random()}`, user_id: guest.id, listing_id: listingId,
    type: 'stay', total_amount: amount, status: 'confirmed', payment_status: 'paid',
    check_in: today, check_out: today,
  }).returning('id');
  return { host, hostToken, guest, listingId, bookingId, amount };
}

describe('commissionRateByBooking -- the ledger is the source of truth', () => {
  it('returns the rate the ledger actually froze, not a config default', async () => {
    const { host, listingId, bookingId } = await makeHostWithPaidStay({ rate: 0.03 });
    // Post at a deliberately unusual rate: if the report re-derived from config
    // instead of reading what really happened, it would not produce this.
    await postLedgerTransaction(db, {
      type: 'booking_payment', sourceTable: 'bookings', sourceId: bookingId,
      amount: 100000, commissionRate: 0.055,
      entries: [
        { ownerType: 'mpesa_suspense', ownerId: null, direction: 'debit', amount: 100000 },
        { ownerType: 'platform', ownerId: null, direction: 'credit', amount: 5500 },
        { ownerType: 'user', ownerId: host.id, direction: 'credit', amount: 94500 },
      ],
    });

    const rates = await commissionRateByBooking(db, [{ id: bookingId, listing_id: listingId }]);
    expect(rates.get(bookingId)).toBe(0.055);
  });

  it("falls back to the listing's own configured rate when nothing was posted", async () => {
    const { listingId, bookingId } = await makeHostWithPaidStay({ rate: 0.07 });
    const rates = await commissionRateByBooking(db, [{ id: bookingId, listing_id: listingId }]);
    expect(rates.get(bookingId)).toBe(0.07);
  });

  it('falls back to the default for a stay listing with no stays_listings row', async () => {
    const { listingId, bookingId } = await makeHostWithPaidStay({ rate: null });
    const rates = await commissionRateByBooking(db, [{ id: bookingId, listing_id: listingId }]);
    expect(rates.get(bookingId)).toBe(DEFAULT_STAY_COMMISSION_RATE);
  });
});

describe('host dashboard net earnings agree with the ledger', () => {
  it('reports net at the real 3% rate, not the old hardcoded 9%', async () => {
    const { hostToken, amount } = await makeHostWithPaidStay({ rate: DEFAULT_STAY_COMMISSION_RATE });

    const res = await request(app).get('/api/stays/ext/host-dashboard')
      .set('Authorization', `Bearer ${hostToken}`);
    expect(res.status).toBe(200);
    expect(res.body.stats.gross_ytd).toBe(amount);
    // 3% commission -> host nets 97%, i.e. 97000 of 100000.
    expect(res.body.stats.net_ytd).toBe(Math.round(amount * (1 - DEFAULT_STAY_COMMISSION_RATE)));
    // The specific wrong answer this bug produced. Stated explicitly so a
    // regression to any 0.91-style constant fails loudly rather than subtly.
    expect(res.body.stats.net_ytd).not.toBe(Math.round(amount * 0.91));
  });

  it("honours a listing's own non-default rate rather than one blended figure", async () => {
    const { hostToken, amount } = await makeHostWithPaidStay({ rate: 0.10 });
    const res = await request(app).get('/api/stays/ext/host-dashboard')
      .set('Authorization', `Bearer ${hostToken}`);
    expect(res.status).toBe(200);
    expect(res.body.stats.net_ytd).toBe(Math.round(amount * 0.90));
  });
});

describe('pricing advisor quotes a saving the host actually gets', () => {
  it('derives savings vs Airbnb from the real OMARI rates, not a hardcoded figure', async () => {
    const { hostToken, listingId } = await makeHostWithPaidStay({ rate: DEFAULT_STAY_COMMISSION_RATE });

    const res = await request(app).get(`/api/stays/ext/pricing-suggestion/${listingId}`)
      .set('Authorization', `Bearer ${hostToken}`);
    expect(res.status).toBe(200);

    // AIRBNB_BENCHMARK_RATE is Airbnb's combined host + guest take, so it is
    // compared with OMARI's combined take: the listing's commission plus the
    // guest service fee OMARI keeps.
    const monthlyPotential = res.body.suggested_rate * 30 * 0.42;
    const expected = Math.round(monthlyPotential * 12
      * (AIRBNB_BENCHMARK_RATE - (DEFAULT_STAY_COMMISSION_RATE + STAY_GUEST_SERVICE_FEE_RATE)));
    expect(res.body.savings_vs_airbnb_annual).toBe(expected);
    // The commission alone would overstate the saving now that OMARI keeps
    // the guest fee.
    expect(res.body.savings_vs_airbnb_annual)
      .not.toBe(Math.round(monthlyPotential * 12 * (AIRBNB_BENCHMARK_RATE - DEFAULT_STAY_COMMISSION_RATE)));
  });
});
