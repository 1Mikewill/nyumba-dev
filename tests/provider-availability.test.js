import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

// A provider can't be booked while they've switched their availability off,
// or while they're on a job: from the moment a booking is confirmed (quote
// approved, or a catalog-item booking accepted) until it's completed or
// cancelled. They stay in the public list either way, marked as such.

let refSeq = 0;
async function makeProvider(overrides = {}) {
  const providerUser = await makeAuthedUser({ role: 'provider' });
  const [{ id }] = await db('service_providers').insert({
    user_id: providerUser.user.id, name: 'Wekesa Pumuwani', phone: '0712345678',
    skills: JSON.stringify(['plumbing']), hourly_rate: 1500, verified: true, available: true,
    ...overrides,
  }).returning('id');
  return { providerId: id, providerUser };
}

async function addBooking(providerId, customerId, status, extra = {}) {
  refSeq += 1;
  const [{ id }] = await db('service_bookings').insert({
    reference: `SVC-TEST-${refSeq}-${Date.now()}`, customer_id: customerId, provider_id: providerId,
    service_category: 'plumbing', location: 'Nairobi', scheduled_at: new Date(Date.now() + 86400000),
    status, ...extra,
  }).returning('id');
  return id;
}

function requestBooking(token, providerId) {
  return request(app).post('/api/services/market/bookings')
    .set('Authorization', `Bearer ${token}`)
    .send({ provider_id: providerId, service_category: 'plumbing', location: 'Nairobi', scheduled_at: new Date(Date.now() + 86400000).toISOString() });
}

describe('booking a provider who has switched availability off', () => {
  it('is refused with a clear reason', async () => {
    const { providerId } = await makeProvider({ available: false });
    const customer = await makeAuthedUser({ role: 'buyer' });
    const res = await requestBooking(customer.token, providerId);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('provider_unavailable');
    expect(res.body.error).toBe("Wekesa Pumuwani isn't taking new jobs right now.");
    expect(await db('service_bookings').count('* as n').first()).toEqual({ n: '0' });
  });

  it('works again once the provider switches back on', async () => {
    const { providerId, providerUser } = await makeProvider({ available: false });
    const customer = await makeAuthedUser({ role: 'buyer' });
    const on = await request(app).put(`/api/services/market/providers/${providerId}`)
      .set('Authorization', `Bearer ${providerUser.token}`).send({ available: true });
    expect(on.status).toBe(200);
    const res = await requestBooking(customer.token, providerId);
    expect(res.status).toBe(201);
  });

  it('only the provider (or an admin) can switch it', async () => {
    const { providerId } = await makeProvider();
    const stranger = await makeAuthedUser({ role: 'buyer' });
    const res = await request(app).put(`/api/services/market/providers/${providerId}`)
      .set('Authorization', `Bearer ${stranger.token}`).send({ available: false });
    expect(res.status).toBe(403);
    expect((await db('service_providers').where({ id: providerId }).first()).available).toBe(true);
  });
});

describe('booking a provider who is already on a job', () => {
  for (const status of ['confirmed', 'in_progress']) {
    it(`is refused while another booking is ${status}`, async () => {
      const { providerId } = await makeProvider();
      const first = await makeAuthedUser({ role: 'buyer' });
      const second = await makeAuthedUser({ role: 'buyer' });
      await addBooking(providerId, first.user.id, status);
      const res = await requestBooking(second.token, providerId);
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('provider_busy');
      expect(res.body.error).toBe("Wekesa Pumuwani is on another job and can be booked once it's complete.");
    });
  }

  for (const status of ['pending', 'quoted', 'completed', 'cancelled']) {
    it(`is allowed when the provider's other booking is only ${status}`, async () => {
      const { providerId } = await makeProvider();
      const first = await makeAuthedUser({ role: 'buyer' });
      const second = await makeAuthedUser({ role: 'buyer' });
      await addBooking(providerId, first.user.id, status);
      const res = await requestBooking(second.token, providerId);
      expect(res.status).toBe(201);
    });
  }

  it('applies to catalog-item bookings too, since the item belongs to the busy provider', async () => {
    const { providerId } = await makeProvider();
    const [{ id: itemId }] = await db('provider_services').insert({ provider_id: providerId, name: 'Deep Cleaning', price: 3000, rate_unit: 'event', status: 'live' }).returning('id');
    const first = await makeAuthedUser({ role: 'buyer' });
    const second = await makeAuthedUser({ role: 'buyer' });
    await addBooking(providerId, first.user.id, 'in_progress');
    const res = await request(app).post('/api/services/market/bookings')
      .set('Authorization', `Bearer ${second.token}`)
      .send({ service_item_id: itemId, location: 'Nairobi', scheduled_at: new Date(Date.now() + 86400000).toISOString() });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('provider_busy');
  });

  it('rejects an unknown or malformed provider id instead of creating an orphan booking', async () => {
    const customer = await makeAuthedUser({ role: 'buyer' });
    expect((await requestBooking(customer.token, 999999)).status).toBe(404);
    expect((await requestBooking(customer.token, 'abc')).status).toBe(400);
  });
});

describe('confirming a second booking while the provider is on a job', () => {
  it('blocks approving a quote until the other job is complete, then allows it', async () => {
    const { providerId } = await makeProvider();
    const first = await makeAuthedUser({ role: 'buyer' });
    const second = await makeAuthedUser({ role: 'buyer' });
    const activeId = await addBooking(providerId, first.user.id, 'confirmed', { confirmed_at: new Date() });
    const quotedId = await addBooking(providerId, second.user.id, 'quoted', { deposit_amount: 500, quoted_amount: 3000 });

    const blocked = await request(app).patch(`/api/services/market/bookings/${quotedId}/approve-quote`)
      .set('Authorization', `Bearer ${second.token}`).send();
    expect(blocked.status).toBe(409);
    expect(blocked.body.error).toBe('This provider is on another job right now. You can approve this quote once that job is complete.');
    expect((await db('service_bookings').where({ id: quotedId }).first()).status).toBe('quoted');

    await db('service_bookings').where({ id: activeId }).update({ status: 'completed' });
    const approved = await request(app).patch(`/api/services/market/bookings/${quotedId}/approve-quote`)
      .set('Authorization', `Bearer ${second.token}`).send();
    expect(approved.status).toBe(200);
    expect((await db('service_bookings').where({ id: quotedId }).first()).status).toBe('confirmed');
  });

  it('blocks a provider from accepting a second catalog-item booking while on a job', async () => {
    const { providerId, providerUser } = await makeProvider();
    const [{ id: itemId }] = await db('provider_services').insert({ provider_id: providerId, name: 'Deep Cleaning', price: 3000, rate_unit: 'event', status: 'live' }).returning('id');
    const first = await makeAuthedUser({ role: 'buyer' });
    const second = await makeAuthedUser({ role: 'buyer' });
    await addBooking(providerId, first.user.id, 'in_progress', { service_item_id: itemId });
    const pendingId = await addBooking(providerId, second.user.id, 'pending', { service_item_id: itemId, quoted_amount: 3000 });

    const res = await request(app).patch(`/api/services/market/bookings/${pendingId}/status`)
      .set('Authorization', `Bearer ${providerUser.token}`).send({ status: 'confirmed' });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('This provider is already on another job. This booking can be confirmed once that job is complete.');
    expect((await db('service_bookings').where({ id: pendingId }).first()).status).toBe('pending');
  });

  it('still lets the provider move their active job along', async () => {
    const { providerId, providerUser } = await makeProvider();
    const [{ id: itemId }] = await db('provider_services').insert({ provider_id: providerId, name: 'Deep Cleaning', price: 3000, rate_unit: 'event', status: 'live' }).returning('id');
    const customer = await makeAuthedUser({ role: 'buyer' });
    const pendingId = await addBooking(providerId, customer.user.id, 'pending', { service_item_id: itemId, quoted_amount: 3000 });
    const confirm = await request(app).patch(`/api/services/market/bookings/${pendingId}/status`)
      .set('Authorization', `Bearer ${providerUser.token}`).send({ status: 'confirmed' });
    expect(confirm.status).toBe(200);
    const start = await request(app).patch(`/api/services/market/bookings/${pendingId}/status`)
      .set('Authorization', `Bearer ${providerUser.token}`).send({ status: 'in_progress' });
    expect(start.status).toBe(200);
  });
});

describe('what customers and the provider see', () => {
  it('lists verified providers whether or not they can be booked, bookable ones first, with flags', async () => {
    const off = await makeProvider({ name: 'Switched Off', available: false, rating: 5 });
    const busy = await makeProvider({ name: 'On A Job', rating: 4 });
    const free = await makeProvider({ name: 'Free Now', rating: 1 });
    await makeProvider({ name: 'Unverified', verified: false });
    const customer = await makeAuthedUser({ role: 'buyer' });
    await addBooking(busy.providerId, customer.user.id, 'in_progress');

    const res = await request(app).get('/api/services/market/providers');
    expect(res.status).toBe(200);
    expect(res.body.map(p => [p.name, p.available, p.busy])).toEqual([
      ['Free Now', true, false],
      ['On A Job', true, true],
      ['Switched Off', false, false],
    ]);
    expect(res.body.find(p => p.id === free.providerId)).toBeTruthy();
    expect(res.body.find(p => p.id === off.providerId).available).toBe(false);
  });

  it("flags busy on a provider's public profile without revealing the job", async () => {
    const { providerId } = await makeProvider();
    const customer = await makeAuthedUser({ role: 'buyer' });
    await addBooking(providerId, customer.user.id, 'confirmed');
    const res = await request(app).get(`/api/services/market/providers/${providerId}`);
    expect(res.status).toBe(200);
    expect(res.body.busy).toBe(true);
    expect(res.body.active_job).toBeUndefined();
  });

  it("tells the provider which job is keeping them booked", async () => {
    const { providerId, providerUser } = await makeProvider();
    const customer = await makeAuthedUser({ role: 'buyer' });
    const id = await addBooking(providerId, customer.user.id, 'in_progress');
    const res = await request(app).get('/api/services/market/providers/me').set('Authorization', `Bearer ${providerUser.token}`);
    expect(res.status).toBe(200);
    expect(res.body.busy).toBe(true);
    expect(res.body.active_job).toMatchObject({ id, status: 'in_progress', service_category: 'plumbing' });

    await db('service_bookings').where({ id }).update({ status: 'completed' });
    const after = await request(app).get('/api/services/market/providers/me').set('Authorization', `Bearer ${providerUser.token}`);
    expect(after.body.busy).toBe(false);
    expect(after.body.active_job).toBeNull();
  });
});
