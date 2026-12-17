// Covers the new provider_services routes -- a provider's bookable catalog
// items (POST/PUT /api/services/market/providers/:id/items[/:itemId]),
// mirroring properties-crud.test.js's own conventions closely since the
// routes themselves mirror properties.js. Every existing service-provider
// test keeps covering the single-hourly_rate path unchanged (no schema
// column was removed or renamed); this file is specifically the new,
// multi-item path.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

async function makeProvider(userId, overrides = {}) {
  const [{ id }] = await db('service_providers').insert({
    user_id: userId, name: 'Test Provider', phone: '0700111222',
    skills: JSON.stringify(['facilities']), hourly_rate: 1500, ...overrides,
  }).returning('id');
  return id;
}

describe('POST /api/services/market/providers/:id/items', () => {
  it('lets the owner add a catalog item to their own provider profile', async () => {
    const { user, token } = await makeAuthedUser({ role: 'host' });
    const providerId = await makeProvider(user.id);
    const res = await request(app).post(`/api/services/market/providers/${providerId}/items`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Boardroom', price: 2000, rate_unit: 'hour', capacity: 12 });
    expect(res.status).toBe(201);
    const row = await db('provider_services').where({ id: res.body.id }).first();
    expect(row.provider_id).toBe(providerId);
    expect(row.name).toBe('Boardroom');
    expect(Number(row.price)).toBe(2000);
    expect(row.status).toBe('pending'); // not auto-live, same review gate as a listing
  });

  it('blocks adding an item to a profile owned by someone else', async () => {
    const owner = await makeAuthedUser({ role: 'host' });
    const attacker = await makeAuthedUser({ role: 'host' });
    const providerId = await makeProvider(owner.user.id);
    const res = await request(app).post(`/api/services/market/providers/${providerId}/items`)
      .set('Authorization', `Bearer ${attacker.token}`)
      .send({ name: 'Boardroom', price: 2000 });
    expect(res.status).toBe(403);
  });

  it('requires name and price', async () => {
    const { user, token } = await makeAuthedUser({ role: 'host' });
    const providerId = await makeProvider(user.id);
    const res = await request(app).post(`/api/services/market/providers/${providerId}/items`)
      .set('Authorization', `Bearer ${token}`).send({ name: 'No price' });
    expect(res.status).toBe(400);
  });

  it('404s for a provider that does not exist', async () => {
    const { token } = await makeAuthedUser({ role: 'host' });
    const res = await request(app).post('/api/services/market/providers/999999/items')
      .set('Authorization', `Bearer ${token}`).send({ name: 'Boardroom', price: 2000 });
    expect(res.status).toBe(404);
  });
});

describe('GET /api/services/market/providers/:id -- items', () => {
  it('is public and includes only LIVE items, not pending ones', async () => {
    const { user } = await makeAuthedUser({ role: 'host' });
    const providerId = await makeProvider(user.id);
    await db('provider_services').insert([
      { provider_id: providerId, name: 'Boardroom', price: 2000, status: 'live' },
      { provider_id: providerId, name: 'Training Room', price: 1500, status: 'pending' },
    ]);

    const res = await request(app).get(`/api/services/market/providers/${providerId}`); // no auth -- public
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0].name).toBe('Boardroom');
  });
});

describe('GET /api/services/market/providers/me -- items', () => {
  it("includes the caller's own items at every status", async () => {
    const { user, token } = await makeAuthedUser({ role: 'host' });
    const providerId = await makeProvider(user.id);
    await db('provider_services').insert([
      { provider_id: providerId, name: 'Boardroom', price: 2000, status: 'live' },
      { provider_id: providerId, name: 'Training Room', price: 1500, status: 'pending' },
    ]);

    const res = await request(app).get('/api/services/market/providers/me').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(2);
  });
});

describe('PUT /api/services/market/providers/:id/items/:itemId -- ownership', () => {
  it('lets the owner edit their own item', async () => {
    const { user, token } = await makeAuthedUser({ role: 'host' });
    const providerId = await makeProvider(user.id);
    const [{ id: itemId }] = await db('provider_services').insert({ provider_id: providerId, name: 'Boardroom', price: 2000 }).returning('id');

    const res = await request(app).put(`/api/services/market/providers/${providerId}/items/${itemId}`)
      .set('Authorization', `Bearer ${token}`).send({ price: 2500 });
    expect(res.status).toBe(200);
    const row = await db('provider_services').where({ id: itemId }).first();
    expect(Number(row.price)).toBe(2500);
  });

  it('blocks a different user from editing someone else\'s item', async () => {
    const owner = await makeAuthedUser({ role: 'host' });
    const attacker = await makeAuthedUser({ role: 'host' });
    const providerId = await makeProvider(owner.user.id);
    const [{ id: itemId }] = await db('provider_services').insert({ provider_id: providerId, name: 'Boardroom', price: 2000 }).returning('id');

    const res = await request(app).put(`/api/services/market/providers/${providerId}/items/${itemId}`)
      .set('Authorization', `Bearer ${attacker.token}`).send({ price: 1 });
    expect(res.status).toBe(403);
  });

  it('lets an admin edit any item, including its status', async () => {
    const owner = await makeAuthedUser({ role: 'host' });
    const admin = await makeAuthedUser({ role: 'admin' });
    const providerId = await makeProvider(owner.user.id);
    const [{ id: itemId }] = await db('provider_services').insert({ provider_id: providerId, name: 'Boardroom', price: 2000 }).returning('id');
    // Going live needs a verified ID and trade document (shared/provider-documents.js).
    await db('provider_verifications').insert([
      { provider_id: providerId, submitted_by: owner.user.id, document_type: 'id_document', slot: 'identity', filename: 'id.pdf', file_path: 'data/uploads/identity/providers/x/id.pdf', status: 'verified' },
      { provider_id: providerId, submitted_by: owner.user.id, document_type: 'business_permit', slot: 'trade', filename: 'p.pdf', file_path: 'data/uploads/identity/providers/x/p.pdf', status: 'verified' },
    ]);

    const res = await request(app).put(`/api/services/market/providers/${providerId}/items/${itemId}`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'live' });
    expect(res.status).toBe(200);
    const row = await db('provider_services').where({ id: itemId }).first();
    expect(row.status).toBe('live');
  });

  it('404s for an item that does not belong to the named provider', async () => {
    const { user, token } = await makeAuthedUser({ role: 'host' });
    const providerId = await makeProvider(user.id);
    const otherProviderId = await makeProvider((await makeAuthedUser({ role: 'host' })).user.id);
    const [{ id: itemId }] = await db('provider_services').insert({ provider_id: otherProviderId, name: 'Boardroom', price: 2000 }).returning('id');

    const res = await request(app).put(`/api/services/market/providers/${providerId}/items/${itemId}`)
      .set('Authorization', `Bearer ${token}`).send({ price: 1 });
    expect(res.status).toBe(404);
  });
});

describe('POST /api/services/market/providers/:id/items/:itemId/photos -- ownership', () => {
  it('blocks a different user from uploading photos to someone else\'s item', async () => {
    const owner = await makeAuthedUser({ role: 'host' });
    const attacker = await makeAuthedUser({ role: 'host' });
    const providerId = await makeProvider(owner.user.id);
    const [{ id: itemId }] = await db('provider_services').insert({ provider_id: providerId, name: 'Boardroom', price: 2000 }).returning('id');

    const res = await request(app).post(`/api/services/market/providers/${providerId}/items/${itemId}/photos`)
      .set('Authorization', `Bearer ${attacker.token}`)
      .attach('photos', Buffer.from('not-a-real-image'), 'test.jpg');
    expect(res.status).toBe(403);
  });
});
