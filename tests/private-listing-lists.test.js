// Saved and recently viewed take a guessable listing number, so neither may
// hand back a listing its owner has not made public.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

async function makeListing(agentId, status) {
  const [{ id }] = await db('listings').insert({
    title: `Unit ${status}`, slug: `unit-${status}-${Date.now()}-${Math.random()}`, type: 'rent',
    county: 'Nairobi', town: 'Westlands', price: 8000, agent_id: agentId, status,
  }).returning('id');
  return id;
}

describe.each(['saved-properties', 'recently-viewed'])('%s', route => {
  it('refuses another owner\'s unpublished listing', async () => {
    const owner = await makeAuthedUser({ role: 'landlord' });
    const stranger = await makeAuthedUser({ role: 'buyer' });
    for (const status of ['draft', 'unlisted', 'archived', 'pending', 'rejected']) {
      const listing_id = await makeListing(owner.user.id, status);
      const res = await request(app).post(`/api/${route}`).set('Authorization', `Bearer ${stranger.token}`).send({ listing_id });
      expect(res.status).toBe(404);
    }
  });

  it('stops showing a listing once its owner takes it private, but not to the owner', async () => {
    const owner = await makeAuthedUser({ role: 'landlord' });
    const viewer = await makeAuthedUser({ role: 'buyer' });
    const listing_id = await makeListing(owner.user.id, 'live');
    for (const who of [viewer, owner]) {
      await request(app).post(`/api/${route}`).set('Authorization', `Bearer ${who.token}`).send({ listing_id });
    }
    await db('listings').where({ id: listing_id }).update({ status: 'archived' });
    const list = who => request(app).get(`/api/${route}`).set('Authorization', `Bearer ${who.token}`);
    expect((await list(viewer)).body).toEqual([]);
    expect((await list(owner)).body).toHaveLength(1);
  });
});
