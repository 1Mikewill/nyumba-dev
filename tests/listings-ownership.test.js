import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

async function makeListing(agentId, overrides = {}) {
  const [{ id }] = await db('listings').insert({
    slug: 'test-' + Date.now() + Math.random(), title: 'Owned Listing', type: 'buy',
    county: 'Nairobi', town: 'CBD', price: 1000000, agent_id: agentId, status: 'live', ...overrides,
  }).returning('id');
  return id;
}

describe('listing ownership -- PUT/DELETE/photos', () => {
  it('lets the owning agent edit their own listing', async () => {
    const { user, token } = await makeAuthedUser({ role: 'agent' });
    const listingId = await makeListing(user.id);
    const res = await request(app).put(`/api/listings/${listingId}`).set('Authorization', `Bearer ${token}`).send({ title: 'Updated Title' });
    expect(res.status).toBe(200);
    const row = await db('listings').where({ id: listingId }).first();
    expect(row.title).toBe('Updated Title');
  });

  it('blocks a different user from editing someone else\'s listing', async () => {
    const owner = await makeAuthedUser({ role: 'agent' });
    const attacker = await makeAuthedUser({ role: 'agent' });
    const listingId = await makeListing(owner.user.id);
    const res = await request(app).put(`/api/listings/${listingId}`).set('Authorization', `Bearer ${attacker.token}`).send({ title: 'Hijacked' });
    expect(res.status).toBe(403);
    const row = await db('listings').where({ id: listingId }).first();
    expect(row.title).toBe('Owned Listing'); // unchanged
  });

  it('lets an admin edit any listing regardless of ownership', async () => {
    const owner = await makeAuthedUser({ role: 'agent' });
    const admin = await makeAuthedUser({ role: 'admin' });
    const listingId = await makeListing(owner.user.id);
    const res = await request(app).put(`/api/listings/${listingId}`).set('Authorization', `Bearer ${admin.token}`).send({ title: 'Admin Edit' });
    expect(res.status).toBe(200);
  });

  it('blocks a different user from deleting someone else\'s listing', async () => {
    const owner = await makeAuthedUser({ role: 'agent' });
    const attacker = await makeAuthedUser({ role: 'agent' });
    const listingId = await makeListing(owner.user.id);
    const res = await request(app).delete(`/api/listings/${listingId}`).set('Authorization', `Bearer ${attacker.token}`);
    expect(res.status).toBe(403);
    const row = await db('listings').where({ id: listingId }).first();
    expect(row).toBeTruthy(); // still exists
  });

  it('blocks a different user from uploading photos to someone else\'s listing', async () => {
    const owner = await makeAuthedUser({ role: 'agent' });
    const attacker = await makeAuthedUser({ role: 'agent' });
    const listingId = await makeListing(owner.user.id);
    const res = await request(app).post(`/api/listings/${listingId}/photos`)
      .set('Authorization', `Bearer ${attacker.token}`)
      .attach('photos', Buffer.from('not-a-real-image'), 'test.jpg');
    expect(res.status).toBe(403);
  });
});
