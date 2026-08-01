import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';

// Mock axios before importing anything that transitively imports it, so the
// real Safaricom API is never hit -- these tests are about the app's own
// money-safety logic, not Safaricom's sandbox availability.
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

describe('POST /api/mpesa/stk -- money safety', () => {
  it('charges the amount stored on the booking, ignoring a lower client-supplied amount', async () => {
    const { user, token } = await makeAuthedUser();
    const [{ id: listingId }] = await db('listings').insert({
      slug: 'test-listing', title: 'Test Listing', type: 'buy', county: 'Nairobi', town: 'CBD', price: 1000000, agent_id: user.id, status: 'live',
    }).returning('id');
    const [{ id: bookingId }] = await db('bookings').insert({
      reference: 'NYM-TEST1', user_id: user.id, listing_id: listingId, type: 'stay', total_amount: 50000, status: 'pending', payment_status: 'unpaid',
    }).returning('id');

    // Attacker-style client trying to pay KES 1 instead of the real KES 50,000 due.
    const res = await request(app).post('/api/mpesa/stk')
      .set('Authorization', `Bearer ${token}`)
      .send({ phone: '254708374149', amount: 1, description: 'tampered amount attempt', booking_id: bookingId });

    expect(res.status).toBe(200);
    // The STK push payload sent to Safaricom must reflect the REAL booking total, not the tampered "1".
    const stkCall = axios.post.mock.calls.find(c => c[0].includes('stkpush/v1/processrequest'));
    expect(stkCall).toBeTruthy();
    expect(stkCall[1].Amount).toBe(50000);

    const savedTxn = await db('mpesa_transactions').where({ checkout_request_id: 'ws_CO_test123' }).first();
    expect(Number(savedTxn.amount)).toBe(50000);
  });

  it('rejects a payment attempt against a booking that is already paid', async () => {
    const { user, token } = await makeAuthedUser();
    const [{ id: listingId }] = await db('listings').insert({
      slug: 'test-listing-2', title: 'Test Listing 2', type: 'buy', county: 'Nairobi', town: 'CBD', price: 1000000, agent_id: user.id, status: 'live',
    }).returning('id');
    const [{ id: bookingId }] = await db('bookings').insert({
      reference: 'NYM-TEST2', user_id: user.id, listing_id: listingId, type: 'stay', total_amount: 50000, status: 'confirmed', payment_status: 'paid',
    }).returning('id');

    const res = await request(app).post('/api/mpesa/stk')
      .set('Authorization', `Bearer ${token}`)
      .send({ phone: '254708374149', amount: 50000, booking_id: bookingId });

    expect(res.status).toBe(409);
  });

  it('rejects a booking_id that does not exist', async () => {
    const { token } = await makeAuthedUser();
    const res = await request(app).post('/api/mpesa/stk')
      .set('Authorization', `Bearer ${token}`)
      .send({ phone: '254708374149', amount: 5000, booking_id: 999999 });
    expect(res.status).toBe(404);
  });
});

describe('POST /api/mpesa/callback -- forgery resistance', () => {
  it('ignores a callback for an unknown checkout_request_id (no transaction created or modified)', async () => {
    const res = await request(app).post('/api/mpesa/callback').send({
      Body: { stkCallback: { CheckoutRequestID: 'NEVER_ISSUED', ResultCode: 0, ResultDesc: 'Success',
        CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: 'FORGED1' }] } } },
    });
    expect(res.status).toBe(200); // still acks, so Safaricom stops retrying
    const txn = await db('mpesa_transactions').where({ checkout_request_id: 'NEVER_ISSUED' }).first();
    expect(txn).toBeUndefined();
  });

  it('ignores a replayed callback against an already-resolved transaction', async () => {
    await db('mpesa_transactions').insert({
      checkout_request_id: 'ALREADY_DONE', merchant_request_id: 'm1', phone: '254700000000',
      amount: 1000, description: 'test', status: 'success', mpesa_receipt: 'REAL_RECEIPT',
    });
    const res = await request(app).post('/api/mpesa/callback').send({
      Body: { stkCallback: { CheckoutRequestID: 'ALREADY_DONE', ResultCode: 0, ResultDesc: 'Success',
        CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: 'FORGED_REPLAY' }] } } },
    });
    expect(res.status).toBe(200);
    const txn = await db('mpesa_transactions').where({ checkout_request_id: 'ALREADY_DONE' }).first();
    expect(txn.mpesa_receipt).toBe('REAL_RECEIPT'); // unchanged, not overwritten by the replay
  });

  it('marks a genuinely pending transaction and its linked booking as paid on a real-shaped success callback', async () => {
    const { user } = await makeAuthedUser();
    const [{ id: listingId }] = await db('listings').insert({
      slug: 'test-listing-3', title: 'Test Listing 3', type: 'buy', county: 'Nairobi', town: 'CBD', price: 1000000, agent_id: user.id, status: 'live',
    }).returning('id');
    const [{ id: bookingId }] = await db('bookings').insert({
      reference: 'NYM-TEST3', user_id: user.id, listing_id: listingId, type: 'stay', total_amount: 5000, status: 'pending', payment_status: 'unpaid',
    }).returning('id');
    await db('mpesa_transactions').insert({
      checkout_request_id: 'GENUINE_PENDING', merchant_request_id: 'm2', phone: '254700000000',
      amount: 5000, description: 'test', booking_id: bookingId, status: 'pending',
    });

    const res = await request(app).post('/api/mpesa/callback').send({
      Body: { stkCallback: { CheckoutRequestID: 'GENUINE_PENDING', ResultCode: 0, ResultDesc: 'Success',
        CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: 'REAL123' }, { Name: 'Amount', Value: 5000 }, { Name: 'PhoneNumber', Value: '254700000000' }] } } },
    });
    expect(res.status).toBe(200);

    const booking = await db('bookings').where({ id: bookingId }).first();
    expect(booking.payment_status).toBe('paid');
    expect(booking.status).toBe('confirmed');
    expect(booking.mpesa_ref).toBe('REAL123');
  });
});
