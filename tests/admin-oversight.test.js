import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

async function makeListingAndBooking(buyerId, overrides = {}) {
  const agent = await makeAuthedUser({ role: 'agent' });
  const [{ id: listingId }] = await db('listings').insert({
    slug: 'ov-' + Date.now() + Math.random(), title: 'Oversight Test Listing', type: 'buy',
    county: 'Nairobi', town: 'CBD', price: 1000000, agent_id: agent.user.id, status: 'live',
  }).returning('id');
  const [{ id: bookingId }] = await db('bookings').insert({
    reference: 'OV-' + Date.now() + Math.random(), user_id: buyerId, listing_id: listingId,
    type: 'stay', status: 'pending', payment_status: 'unpaid', total_amount: 5000, ...overrides,
  }).returning('id');
  return { listingId, bookingId };
}

describe('GET /api/admin/bookings', () => {
  it('rejects a non-admin', async () => {
    const { token } = await makeAuthedUser({ role: 'buyer' });
    const res = await request(app).get('/api/admin/bookings').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
  });

  it('lists bookings across every user, not just the caller\'s own', async () => {
    const { token: adminToken } = await makeAuthedUser({ role: 'admin', owner: true });
    const buyer1 = await makeAuthedUser({ role: 'buyer' });
    const buyer2 = await makeAuthedUser({ role: 'buyer' });
    await makeListingAndBooking(buyer1.user.id);
    await makeListingAndBooking(buyer2.user.id);

    const res = await request(app).get('/api/admin/bookings').set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(2);
    const buyerIds = new Set(res.body.data.map(b => b.user_email));
    expect(buyerIds.has(buyer1.user.email)).toBe(true);
    expect(buyerIds.has(buyer2.user.email)).toBe(true);
  });

  it('filters by status and payment_status', async () => {
    const { token: adminToken } = await makeAuthedUser({ role: 'admin', owner: true });
    const buyer = await makeAuthedUser({ role: 'buyer' });
    await makeListingAndBooking(buyer.user.id, { status: 'confirmed', payment_status: 'paid' });
    await makeListingAndBooking(buyer.user.id, { status: 'pending', payment_status: 'unpaid' });

    const paid = await request(app).get('/api/admin/bookings?payment_status=paid').set('Authorization', `Bearer ${adminToken}`);
    expect(paid.body.data.every(b => b.payment_status === 'paid')).toBe(true);
    expect(paid.body.total).toBe(1);
  });

  it('has no PATCH route -- oversight is read-only', async () => {
    const { token: adminToken } = await makeAuthedUser({ role: 'admin', owner: true });
    const buyer = await makeAuthedUser({ role: 'buyer' });
    const { bookingId } = await makeListingAndBooking(buyer.user.id);
    const res = await request(app).patch(`/api/admin/bookings/${bookingId}`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'confirmed' });
    expect(res.status).toBe(404); // no such route registered
  });
});

describe('GET /api/admin/mpesa-transactions', () => {
  it('rejects a non-admin', async () => {
    const { token } = await makeAuthedUser({ role: 'buyer' });
    const res = await request(app).get('/api/admin/mpesa-transactions').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
  });

  it('lists transactions across every user, filters by status, and links back to the booking reference', async () => {
    const { token: adminToken } = await makeAuthedUser({ role: 'admin', owner: true });
    const buyer = await makeAuthedUser({ role: 'buyer' });
    const { bookingId } = await makeListingAndBooking(buyer.user.id);
    const booking = await db('bookings').where({ id: bookingId }).first();

    await db('mpesa_transactions').insert([
      { checkout_request_id: 'OV_CO_1_' + Date.now(), phone: '254700000001', amount: 5000, status: 'success', mpesa_receipt: 'REC1', booking_id: bookingId },
      { checkout_request_id: 'OV_CO_2_' + Date.now(), phone: '254700000002', amount: 3000, status: 'failed' },
    ]);

    const all = await request(app).get('/api/admin/mpesa-transactions').set('Authorization', `Bearer ${adminToken}`);
    expect(all.body.total).toBe(2);

    const success = await request(app).get('/api/admin/mpesa-transactions?status=success').set('Authorization', `Bearer ${adminToken}`);
    expect(success.body.data).toHaveLength(1);
    expect(success.body.data[0].booking_reference).toBe(booking.reference);
    expect(success.body.data[0].mpesa_receipt).toBe('REC1');
  });

  it('searches by phone and receipt', async () => {
    const { token: adminToken } = await makeAuthedUser({ role: 'admin', owner: true });
    await db('mpesa_transactions').insert({ checkout_request_id: 'OV_SEARCH_' + Date.now(), phone: '254799888777', amount: 1000, status: 'success', mpesa_receipt: 'UNIQUERECEIPT1' });

    const byPhone = await request(app).get('/api/admin/mpesa-transactions?search=254799888777').set('Authorization', `Bearer ${adminToken}`);
    expect(byPhone.body.total).toBe(1);

    const byReceipt = await request(app).get('/api/admin/mpesa-transactions?search=UNIQUERECEIPT1').set('Authorization', `Bearer ${adminToken}`);
    expect(byReceipt.body.total).toBe(1);
  });
});
