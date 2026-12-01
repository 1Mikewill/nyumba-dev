import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';

// Mock axios so the final end-to-end test's real /api/mpesa/stk call never
// hits the real Safaricom API -- same convention as tests/mpesa.test.js.
vi.mock('axios', () => ({
  default: {
    get: vi.fn(async () => ({ data: { access_token: 'fake-token' } })),
    post: vi.fn(async (url) => {
      if (url.includes('stkpush/v1/processrequest')) {
        return { data: { CheckoutRequestID: 'ws_CO_wi16amt', MerchantRequestID: 'merchant-wi16', CustomerMessage: 'ok' } };
      }
      return { data: {} };
    }),
  },
}));

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');
const axios = (await import('axios')).default;

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); axios.post.mockClear(); });

// WI-16 / audit finding C1: POST /api/bookings re-derived total_amount
// server-side for 'rent' (see tests/rent-deposit-ledger.test.js) but trusted
// whatever the client sent outright for every other type -- 'stay', 'buy',
// 'land'. Since /api/mpesa/stk charges exactly whatever is sitting in
// bookings.total_amount, anyone could book a real listing with a fabricated
// total_amount (e.g. 1 KES for an 80,000 KES stay) and have it charged for
// real. These tests would all have FAILED before the fix (the persisted
// total_amount would have been the tampered "1") and pass after it.
describe('POST /api/bookings -- stay/buy/land amount re-derivation (WI-16 / audit C1)', () => {
  it('re-derives a stay booking\'s total from nightly_rate x nights + cleaning fee + the 4% guest service fee, ignoring a tampered total_amount', async () => {
    const { user: agent } = await makeAuthedUser({ role: 'agent' });
    const { token: guestToken } = await makeAuthedUser({ role: 'buyer' });
    const [{ id: listingId }] = await db('listings').insert({
      slug: 'wi16-stay-listing', title: 'WI-16 Stay Listing', type: 'stay', county: 'Mombasa', town: 'Nyali',
      price: 5000, nightly_rate: 5000, cleaning_fee: 1000, agent_id: agent.id, status: 'live',
    }).returning('id');

    // 3 nights: 2026-10-01 -> 2026-10-04. Real total: 5000*3 + 1000 = 16000,
    // + the 4% guest service fee (round(16000*0.04)=640) = 16640.
    const res = await request(app).post('/api/bookings')
      .set('Authorization', `Bearer ${guestToken}`)
      .send({ listing_id: listingId, type: 'stay', check_in: '2026-10-01', check_out: '2026-10-04', guests: 2, total_amount: 1 });
    expect(res.status).toBe(201);

    const booking = await db('bookings').where({ id: res.body.id }).first();
    expect(Number(booking.total_amount)).toBe(16640); // server's own figure, not the tampered "1"
  });

  it('falls back to the listing\'s own price when a stay listing has no separate nightly_rate, and 0 cleaning fee when unset', async () => {
    const { user: agent } = await makeAuthedUser({ role: 'agent' });
    const { token: guestToken } = await makeAuthedUser({ role: 'buyer' });
    const [{ id: listingId }] = await db('listings').insert({
      slug: 'wi16-stay-no-rate', title: 'WI-16 Stay No Rate', type: 'stay', county: 'Mombasa', town: 'Nyali',
      price: 3000, agent_id: agent.id, status: 'live',
    }).returning('id');

    // 2 nights: 2026-11-01 -> 2026-11-03. Real total: 3000*2 = 6000, + 4% (240) = 6240.
    const res = await request(app).post('/api/bookings')
      .set('Authorization', `Bearer ${guestToken}`)
      .send({ listing_id: listingId, type: 'stay', check_in: '2026-11-01', check_out: '2026-11-03', total_amount: 1 });
    expect(res.status).toBe(201);

    const booking = await db('bookings').where({ id: res.body.id }).first();
    expect(Number(booking.total_amount)).toBe(6240);
  });

  it('rejects a stay booking with no check_in/check_out (no dates to price it from)', async () => {
    const { user: agent } = await makeAuthedUser({ role: 'agent' });
    const { token: guestToken } = await makeAuthedUser({ role: 'buyer' });
    const [{ id: listingId }] = await db('listings').insert({
      slug: 'wi16-stay-nodates', title: 'WI-16 Stay No Dates', type: 'stay', county: 'Mombasa', town: 'Nyali',
      price: 4000, nightly_rate: 4000, agent_id: agent.id, status: 'live',
    }).returning('id');

    const res = await request(app).post('/api/bookings')
      .set('Authorization', `Bearer ${guestToken}`)
      .send({ listing_id: listingId, type: 'stay', total_amount: 1 });
    expect(res.status).toBe(400);
  });

  it('re-derives a buy (viewing) booking\'s total from the listing\'s own price, ignoring a tampered total_amount', async () => {
    const { user: agent } = await makeAuthedUser({ role: 'agent' });
    const { token: buyerToken } = await makeAuthedUser({ role: 'buyer' });
    const [{ id: listingId }] = await db('listings').insert({
      slug: 'wi16-buy-listing', title: 'WI-16 Buy Listing', type: 'buy', county: 'Nairobi', town: 'Kilimani',
      price: 12500000, agent_id: agent.id, status: 'live',
    }).returning('id');

    const res = await request(app).post('/api/bookings')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ listing_id: listingId, type: 'buy', check_in: '2026-10-05', total_amount: 1, notes: 'Preferred time: Morning · Phone: 0700000000' });
    expect(res.status).toBe(201);

    const booking = await db('bookings').where({ id: res.body.id }).first();
    expect(Number(booking.total_amount)).toBe(12500000); // the real listing price, not the tampered "1"
  });

  it('returns 404 for a buy booking against a listing that does not exist', async () => {
    const { token: buyerToken } = await makeAuthedUser({ role: 'buyer' });
    const res = await request(app).post('/api/bookings')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ listing_id: 999999999, type: 'buy', total_amount: 1 });
    expect(res.status).toBe(404);
  });

  it('re-derives a land enquiry booking\'s total from the listing\'s own price, ignoring a tampered total_amount', async () => {
    const { user: agent } = await makeAuthedUser({ role: 'agent' });
    const { token: buyerToken } = await makeAuthedUser({ role: 'buyer' });
    const [{ id: listingId }] = await db('listings').insert({
      slug: 'wi16-land-listing', title: 'WI-16 Land Listing', type: 'land', county: 'Kiambu', town: 'Ruaka',
      price: 8000000, agent_id: agent.id, status: 'live',
    }).returning('id');

    const res = await request(app).post('/api/bookings')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ listing_id: listingId, type: 'land', total_amount: 1, notes: 'Purpose: Residential' });
    expect(res.status).toBe(201);

    const booking = await db('bookings').where({ id: res.body.id }).first();
    expect(Number(booking.total_amount)).toBe(8000000); // the real listing price, not the tampered "1"
  });

  it('end-to-end: the tampered total_amount can no longer be used to underpay via /api/mpesa/stk', async () => {
    // Full exploit chain the audit described: fabricate a booking with a
    // 1 KES total, then try to actually pay it via the STK endpoint (already
    // hardened for auth/ownership in Phase 1 -- this proves Phase 2 closes
    // the remaining gap, since /stk trusts whatever total_amount it finds).
    const { user: agent } = await makeAuthedUser({ role: 'agent' });
    const { token: buyerToken } = await makeAuthedUser({ role: 'buyer' });
    const [{ id: listingId }] = await db('listings').insert({
      slug: 'wi16-e2e-stay', title: 'WI-16 E2E Stay', type: 'stay', county: 'Mombasa', town: 'Nyali',
      price: 10000, nightly_rate: 10000, agent_id: agent.id, status: 'live',
    }).returning('id');

    const bookingRes = await request(app).post('/api/bookings')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ listing_id: listingId, type: 'stay', check_in: '2026-12-01', check_out: '2026-12-02', total_amount: 1 });
    expect(bookingRes.status).toBe(201);
    const bookingId = bookingRes.body.id;

    // 1 night * 10000 + 0 cleaning = 10000, + 4% (400) = 10400 -- not the submitted "1".
    const booking = await db('bookings').where({ id: bookingId }).first();
    expect(Number(booking.total_amount)).toBe(10400);

    // Now actually try to pay it (the buyer owns this booking, so Phase 1's
    // ownership check passes -- Phase 2 is the only thing standing between
    // the attacker and a real 1 KES charge here).
    const stkRes = await request(app).post('/api/mpesa/stk')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ phone: '254708374149', booking_id: bookingId });
    expect(stkRes.status).toBe(200);
    const stkCall = axios.post.mock.calls.find(c => c[0].includes('stkpush/v1/processrequest'));
    expect(stkCall[1].Amount).toBe(10400); // real STK push charges the real total, never the tampered "1"
  });
});
