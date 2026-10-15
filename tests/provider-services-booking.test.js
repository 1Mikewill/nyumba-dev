// Covers the real surgery: POST /api/services/market/bookings deriving
// price from a specific provider_services item instead of (or in addition
// to) the provider's single hourly_rate. The pre-existing, no-item path is
// NOT re-tested here -- that's tests/services-market-authorization.test.js's
// job, and it stays green unchanged (confirmed separately). This file is
// specifically the new service_item_id path.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

async function makeProviderWithItem(itemOverrides = {}) {
  const owner = await makeAuthedUser({ role: 'host' });
  const [{ id: providerId }] = await db('service_providers').insert({
    user_id: owner.user.id, name: 'Test Hotel Facilities', phone: '0700111222',
    skills: JSON.stringify(['facilities']), hourly_rate: 1500,
  }).returning('id');
  const [{ id: itemId }] = await db('provider_services').insert({
    provider_id: providerId, name: 'Boardroom', price: 2000, rate_unit: 'hour', status: 'live', ...itemOverrides,
  }).returning('id');
  return { owner, providerId, itemId };
}

describe('POST /api/services/market/bookings -- booking a specific catalog item', () => {
  it('derives provider_id from the item and prices it off the item, not the provider hourly_rate', async () => {
    const { providerId, itemId } = await makeProviderWithItem({ price: 2000, rate_unit: 'hour' });
    const { token } = await makeAuthedUser({ role: 'buyer' });

    const res = await request(app).post('/api/services/market/bookings').set('Authorization', `Bearer ${token}`).send({
      service_item_id: itemId, location: 'Westlands', scheduled_at: new Date(Date.now() + 86400000).toISOString(),
      estimated_hours: 3,
    });
    expect(res.status).toBe(201);
    expect(res.body.quoted_amount).toBe(6000); // 2000/hr * 3, NOT the provider's 1500/hr

    const row = await db('service_bookings').where({ id: res.body.id }).first();
    expect(row.provider_id).toBe(providerId);
    expect(row.service_item_id).toBe(itemId);
    expect(row.service_category).toBe('Boardroom'); // defaulted from the item's own name
  });

  it('prices a day/event-rate item flat, not multiplied by estimated_hours', async () => {
    const { itemId } = await makeProviderWithItem({ name: 'Event Garden', price: 15000, rate_unit: 'event' });
    const { token } = await makeAuthedUser({ role: 'buyer' });

    const res = await request(app).post('/api/services/market/bookings').set('Authorization', `Bearer ${token}`).send({
      service_item_id: itemId, location: 'Westlands', scheduled_at: new Date(Date.now() + 86400000).toISOString(),
      estimated_hours: 5, // should be ignored for a flat-rate item
    });
    expect(res.status).toBe(201);
    expect(res.body.quoted_amount).toBe(15000);
  });

  it('rejects booking an item that is not live', async () => {
    const { itemId } = await makeProviderWithItem({ status: 'pending' });
    const { token } = await makeAuthedUser({ role: 'buyer' });

    const res = await request(app).post('/api/services/market/bookings').set('Authorization', `Bearer ${token}`).send({
      service_item_id: itemId, location: 'Westlands', scheduled_at: new Date(Date.now() + 86400000).toISOString(),
    });
    expect(res.status).toBe(400);
  });

  it('404s for a service_item_id that does not exist', async () => {
    const { token } = await makeAuthedUser({ role: 'buyer' });
    const res = await request(app).post('/api/services/market/bookings').set('Authorization', `Bearer ${token}`).send({
      service_item_id: 999999, location: 'Westlands', scheduled_at: new Date(Date.now() + 86400000).toISOString(),
    });
    expect(res.status).toBe(404);
  });

  it('charges a flat deposit instead of a guessed price when no service_item_id is sent (WI-46)', async () => {
    const { user } = await makeAuthedUser({ role: 'host' });
    const [{ id: providerId }] = await db('service_providers').insert({
      user_id: user.id, name: 'Plain Provider', phone: '0700333444',
      skills: JSON.stringify(['plumbing']), hourly_rate: 1000,
    }).returning('id');
    const { token } = await makeAuthedUser({ role: 'buyer' });

    const res = await request(app).post('/api/services/market/bookings').set('Authorization', `Bearer ${token}`).send({
      provider_id: providerId, service_category: 'plumbing', location: 'Westlands',
      scheduled_at: new Date(Date.now() + 86400000).toISOString(), estimated_hours: 2,
    });
    expect(res.status).toBe(201);
    expect(res.body.quoted_amount).toBeNull(); // no price until the provider actually quotes it
    expect(res.body.deposit_amount).toBeGreaterThan(0);
  });
});

describe('GET /api/services/market/bookings/:id -- service_item included', () => {
  it('includes the booked item\'s own details, not just the generic category string', async () => {
    const { itemId } = await makeProviderWithItem({ name: 'Training Room', price: 1500, rate_unit: 'hour' });
    const { token } = await makeAuthedUser({ role: 'buyer' });
    const create = await request(app).post('/api/services/market/bookings').set('Authorization', `Bearer ${token}`).send({
      service_item_id: itemId, location: 'Westlands', scheduled_at: new Date(Date.now() + 86400000).toISOString(),
    });

    const res = await request(app).get(`/api/services/market/bookings/${create.body.id}`).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.service_item.name).toBe('Training Room');
    expect(Number(res.body.service_item.price)).toBe(1500);
  });
});
