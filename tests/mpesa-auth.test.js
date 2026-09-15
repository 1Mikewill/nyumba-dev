import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';

// Mock axios before importing anything that transitively imports it, so the
// real Safaricom API is never hit -- same convention as tests/mpesa.test.js.
vi.mock('axios', () => ({
  default: {
    get: vi.fn(async () => ({ data: { access_token: 'fake-token' } })),
    post: vi.fn(async (url) => {
      if (url.includes('stkpush/v1/processrequest')) {
        return { data: { CheckoutRequestID: 'ws_CO_test123', MerchantRequestID: 'merchant-test', CustomerMessage: 'ok' } };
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

// WI-16 / audit finding C2: /stk, /status/:checkoutId and /query had NO auth
// middleware at all. /stk additionally had a second, bare {phone, amount}
// code path (no source_table/booking_id) that let anyone fire a real STK
// push at any Kenyan phone number for any amount, with no booking reference
// or ownership check whatsoever. These tests would all have FAILED before
// the fix (the "exploit" cases below returned 200 and actually called
// axios.post) and pass after it.
//
// Kept in its own file (rather than appended to tests/mpesa.test.js) so it
// gets its own fresh `/api/mpesa/` rate-limiter instance (server/index.js
// caps that prefix at 30 req/60s by default, overridable via
// MPESA_RATE_LIMIT_MAX like the two general-purpose limiters above it, but
// CI doesn't currently set that override) instead of sharing mpesa.test.js's
// own ~23-request budget within the same 60-second window.
describe('M-Pesa endpoints — Phase 1 auth + ownership (WI-16 / audit C2)', () => {
  it('POST /stk: the previously-open exploit -- a bare {phone, amount}, no source_table/booking_id, no auth -- is now blocked before ever reaching Safaricom', async () => {
    const res = await request(app).post('/api/mpesa/stk')
      .send({ phone: '254700000000', amount: 1, description: 'spam exploit attempt' });
    expect(res.status).toBe(401);
    expect(axios.post).not.toHaveBeenCalled();
  });

  it('POST /stk: even a logged-in caller can no longer use the bare phone+amount shape -- it has no real resource to authorize against', async () => {
    const { token } = await makeAuthedUser();
    const res = await request(app).post('/api/mpesa/stk')
      .set('Authorization', `Bearer ${token}`)
      .send({ phone: '254700000000', amount: 1, description: 'no source reference' });
    expect(res.status).toBe(400);
    expect(axios.post).not.toHaveBeenCalled();
  });

  it('POST /stk: a wrong-owner authenticated caller gets 403 and is never charged', async () => {
    const { user: owner } = await makeAuthedUser();
    const { token: strangerToken } = await makeAuthedUser();
    const [{ id: listingId }] = await db('listings').insert({
      slug: 'wi16-stk-403', title: 'WI-16 STK Listing', type: 'buy', county: 'Nairobi', town: 'CBD', price: 1000000, agent_id: owner.id, status: 'live',
    }).returning('id');
    const [{ id: bookingId }] = await db('bookings').insert({
      reference: 'NYM-WI16-STK403', user_id: owner.id, listing_id: listingId, type: 'buy', total_amount: 20000, status: 'pending', payment_status: 'unpaid',
    }).returning('id');

    const res = await request(app).post('/api/mpesa/stk')
      .set('Authorization', `Bearer ${strangerToken}`)
      .send({ phone: '254700000000', booking_id: bookingId });
    expect(res.status).toBe(403);
    expect(axios.post).not.toHaveBeenCalled();
  });

  it('POST /stk: the real owner still completes a normal STK push', async () => {
    const { user: owner, token } = await makeAuthedUser();
    const [{ id: listingId }] = await db('listings').insert({
      slug: 'wi16-stk-200', title: 'WI-16 STK Listing 2', type: 'buy', county: 'Nairobi', town: 'CBD', price: 1000000, agent_id: owner.id, status: 'live',
    }).returning('id');
    const [{ id: bookingId }] = await db('bookings').insert({
      reference: 'NYM-WI16-STK200', user_id: owner.id, listing_id: listingId, type: 'buy', total_amount: 20000, status: 'pending', payment_status: 'unpaid',
    }).returning('id');

    const res = await request(app).post('/api/mpesa/stk')
      .set('Authorization', `Bearer ${token}`)
      .send({ phone: '254700000000', booking_id: bookingId });
    expect(res.status).toBe(200);
    const stkCall = axios.post.mock.calls.find(c => c[0].includes('stkpush/v1/processrequest'));
    expect(stkCall[1].Amount).toBe(20000);
  });

  it('POST /stk: an admin can initiate payment on a record they do not own', async () => {
    const { user: owner } = await makeAuthedUser();
    const { token: adminToken } = await makeAuthedUser({ role: 'admin' });
    const [{ id: listingId }] = await db('listings').insert({
      slug: 'wi16-stk-admin', title: 'WI-16 STK Admin Listing', type: 'buy', county: 'Nairobi', town: 'CBD', price: 1000000, agent_id: owner.id, status: 'live',
    }).returning('id');
    const [{ id: bookingId }] = await db('bookings').insert({
      reference: 'NYM-WI16-STKADMIN', user_id: owner.id, listing_id: listingId, type: 'buy', total_amount: 20000, status: 'pending', payment_status: 'unpaid',
    }).returning('id');

    const res = await request(app).post('/api/mpesa/stk')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ phone: '254700000000', booking_id: bookingId });
    expect(res.status).toBe(200);
  });

  it('GET /status/:checkoutId: unauthenticated request is rejected -- previously returned phone/amount/description to anyone who guessed a checkout id', async () => {
    await db('mpesa_transactions').insert({
      checkout_request_id: 'WI16_STATUS_1', merchant_request_id: 'm', phone: '254700000000',
      amount: 5000, description: 'test', status: 'pending',
    });
    const res = await request(app).get('/api/mpesa/status/WI16_STATUS_1');
    expect(res.status).toBe(401);
  });

  it('GET /status/:checkoutId: a wrong-owner authenticated caller gets 403, not the underlying phone/amount', async () => {
    const { user: owner } = await makeAuthedUser();
    const { token: strangerToken } = await makeAuthedUser();
    const [{ id: listingId }] = await db('listings').insert({
      slug: 'wi16-status-403', title: 'WI-16 Status Listing', type: 'buy', county: 'Nairobi', town: 'CBD', price: 1000000, agent_id: owner.id, status: 'live',
    }).returning('id');
    const [{ id: bookingId }] = await db('bookings').insert({
      reference: 'NYM-WI16-ST403', user_id: owner.id, listing_id: listingId, type: 'buy', total_amount: 15000, status: 'pending', payment_status: 'unpaid',
    }).returning('id');
    await db('mpesa_transactions').insert({
      checkout_request_id: 'WI16_STATUS_2', merchant_request_id: 'm', phone: '254711222333',
      amount: 15000, description: 'test', booking_id: bookingId, source_table: 'bookings', source_id: bookingId, status: 'pending',
    });

    const res = await request(app).get('/api/mpesa/status/WI16_STATUS_2')
      .set('Authorization', `Bearer ${strangerToken}`);
    expect(res.status).toBe(403);
    expect(res.body.phone).toBeUndefined();
  });

  it('GET /status/:checkoutId: the real owner sees their own transaction status; an admin can too', async () => {
    const { user: owner, token } = await makeAuthedUser();
    const { token: adminToken } = await makeAuthedUser({ role: 'admin' });
    const [{ id: listingId }] = await db('listings').insert({
      slug: 'wi16-status-200', title: 'WI-16 Status Listing 2', type: 'buy', county: 'Nairobi', town: 'CBD', price: 1000000, agent_id: owner.id, status: 'live',
    }).returning('id');
    const [{ id: bookingId }] = await db('bookings').insert({
      reference: 'NYM-WI16-ST200', user_id: owner.id, listing_id: listingId, type: 'buy', total_amount: 15000, status: 'pending', payment_status: 'unpaid',
    }).returning('id');
    await db('mpesa_transactions').insert({
      checkout_request_id: 'WI16_STATUS_3', merchant_request_id: 'm', phone: '254711222333',
      amount: 15000, description: 'test', booking_id: bookingId, source_table: 'bookings', source_id: bookingId, status: 'pending',
    });

    const ownerRes = await request(app).get('/api/mpesa/status/WI16_STATUS_3')
      .set('Authorization', `Bearer ${token}`);
    expect(ownerRes.status).toBe(200);
    expect(Number(ownerRes.body.amount)).toBe(15000);

    const adminRes = await request(app).get('/api/mpesa/status/WI16_STATUS_3')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminRes.status).toBe(200);
  });

  it('POST /query: unauthenticated request is rejected -- previously could trigger a real Safaricom call and mutate records for anyone', async () => {
    await db('mpesa_transactions').insert({
      checkout_request_id: 'WI16_QUERY_1', merchant_request_id: 'm', phone: '254700000000',
      amount: 5000, description: 'test', status: 'pending',
    });
    const res = await request(app).post('/api/mpesa/query').send({ checkout_request_id: 'WI16_QUERY_1' });
    expect(res.status).toBe(401);
    expect(axios.post).not.toHaveBeenCalled();
  });

  it('POST /query: a wrong-owner authenticated caller gets 403 and never reaches Safaricom', async () => {
    const { user: owner } = await makeAuthedUser();
    const { token: strangerToken } = await makeAuthedUser();
    const [{ id: listingId }] = await db('listings').insert({
      slug: 'wi16-query-403', title: 'WI-16 Query Listing', type: 'buy', county: 'Nairobi', town: 'CBD', price: 1000000, agent_id: owner.id, status: 'live',
    }).returning('id');
    const [{ id: bookingId }] = await db('bookings').insert({
      reference: 'NYM-WI16-Q403', user_id: owner.id, listing_id: listingId, type: 'buy', total_amount: 15000, status: 'pending', payment_status: 'unpaid',
    }).returning('id');
    await db('mpesa_transactions').insert({
      checkout_request_id: 'WI16_QUERY_2', merchant_request_id: 'm', phone: '254711222333',
      amount: 15000, description: 'test', booking_id: bookingId, source_table: 'bookings', source_id: bookingId, status: 'pending',
    });

    const res = await request(app).post('/api/mpesa/query')
      .set('Authorization', `Bearer ${strangerToken}`)
      .send({ checkout_request_id: 'WI16_QUERY_2' });
    expect(res.status).toBe(403);
    expect(axios.post).not.toHaveBeenCalled();
  });

  it('POST /query: the real owner can still poll their own payment status', async () => {
    const { user: owner, token } = await makeAuthedUser();
    const [{ id: listingId }] = await db('listings').insert({
      slug: 'wi16-query-200', title: 'WI-16 Query Listing 2', type: 'buy', county: 'Nairobi', town: 'CBD', price: 1000000, agent_id: owner.id, status: 'live',
    }).returning('id');
    const [{ id: bookingId }] = await db('bookings').insert({
      reference: 'NYM-WI16-Q200', user_id: owner.id, listing_id: listingId, type: 'buy', total_amount: 15000, status: 'pending', payment_status: 'unpaid',
    }).returning('id');
    await db('mpesa_transactions').insert({
      checkout_request_id: 'WI16_QUERY_3', merchant_request_id: 'm', phone: '254711222333',
      amount: 15000, description: 'test', booking_id: bookingId, source_table: 'bookings', source_id: bookingId, status: 'pending',
    });
    axios.post.mockImplementationOnce(async () => ({ data: { ResultCode: '1032', ResultDesc: 'Request cancelled by user.' } }));

    const res = await request(app).post('/api/mpesa/query')
      .set('Authorization', `Bearer ${token}`)
      .send({ checkout_request_id: 'WI16_QUERY_3' });
    expect(res.status).toBe(200);
  });
});
