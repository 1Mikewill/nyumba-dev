import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

async function makeListing(overrides = {}) {
  const agent = await makeAuthedUser({ role: 'agent' });
  const [{ id }] = await db('listings').insert({
    slug: 'featured-test-' + Date.now() + Math.random(), title: 'Featured Test Listing',
    type: 'buy', county: 'Nairobi', town: 'Kilimani', price: 8000000,
    agent_id: agent.user.id, status: 'live', ...overrides,
  }).returning('id');
  return id;
}

describe('PATCH /api/admin/listings/:id/featured', () => {
  it('rejects a non-admin', async () => {
    const { token } = await makeAuthedUser({ role: 'agent' });
    const listingId = await makeListing();
    const res = await request(app).patch(`/api/admin/listings/${listingId}/featured`)
      .set('Authorization', `Bearer ${token}`).send({ featured: true });
    expect(res.status).toBe(403);
  });

  it('marks a listing featured and it now appears in ?featured=true', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const listingId = await makeListing();

    const patch = await request(app).patch(`/api/admin/listings/${listingId}/featured`)
      .set('Authorization', `Bearer ${admin.token}`).send({ featured: true });
    expect(patch.status).toBe(200);
    expect(patch.body.message).toMatch(/featured/i);

    const listing = await db('listings').where({ id: listingId }).first();
    expect(listing.featured).toBe(true);

    const publicRes = await request(app).get('/api/listings?featured=true');
    expect(publicRes.status).toBe(200);
    expect(publicRes.body.data.some(l => l.id === listingId)).toBe(true);
  });

  it('unmarks a featured listing', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const listingId = await makeListing({ featured: true });

    const res = await request(app).patch(`/api/admin/listings/${listingId}/featured`)
      .set('Authorization', `Bearer ${admin.token}`).send({ featured: false });
    expect(res.status).toBe(200);

    const listing = await db('listings').where({ id: listingId }).first();
    expect(listing.featured).toBe(false);
  });

  it('rejects a non-boolean featured value', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const listingId = await makeListing();
    const res = await request(app).patch(`/api/admin/listings/${listingId}/featured`)
      .set('Authorization', `Bearer ${admin.token}`).send({ featured: 'yes' });
    expect(res.status).toBe(400);
  });

  it('404s for a non-existent listing', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const res = await request(app).patch('/api/admin/listings/999999/featured')
      .set('Authorization', `Bearer ${admin.token}`).send({ featured: true });
    expect(res.status).toBe(404);
  });

  it('records the change in the audit log', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const listingId = await makeListing();
    await request(app).patch(`/api/admin/listings/${listingId}/featured`)
      .set('Authorization', `Bearer ${admin.token}`).send({ featured: true });

    const log = await request(app).get('/api/admin/audit-log').set('Authorization', `Bearer ${admin.token}`);
    const entry = log.body.data.find(e => e.action === 'listing.featured');
    expect(entry).toBeTruthy();
    expect(entry.target_id).toBe(listingId);
    expect(entry.details).toEqual({ from: false, to: true });
  });
});

describe('any property can be featured', () => {
  it('features a rental, a stay, land and a landlord-owned listing, and the featured list returns them all', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const landlord = await makeAuthedUser({ role: 'landlord' });
    const ids = [
      await makeListing({ type: 'rent', title: 'Featured rental' }),
      await makeListing({ type: 'stay', title: 'Featured stay' }),
      await makeListing({ type: 'land', title: 'Featured land' }),
      await makeListing({ type: 'buy', title: 'Landlord house', agent_id: landlord.user.id }),
    ];
    for (const id of ids) {
      const res = await request(app).patch(`/api/admin/listings/${id}/featured`)
        .set('Authorization', `Bearer ${admin.token}`).send({ featured: true });
      expect(res.status).toBe(200);
    }
    await makeListing({ type: 'buy', title: 'Not featured' });

    const list = await request(app).get('/api/listings?featured=true&limit=6');
    expect(list.status).toBe(200);
    expect(list.body.data.map(l => l.title).sort()).toEqual(['Featured land', 'Featured rental', 'Featured stay', 'Landlord house']);
  });

  it('shows the admin whether an agent owner has a verified EARB licence, and nothing for a landlord', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const verifiedAgent = await makeAuthedUser({ role: 'agent' });
    const landlord = await makeAuthedUser({ role: 'landlord' });
    const [{ id: agentRowId }] = await db('agents').insert({ user_id: verifiedAgent.user.id, verified: true }).returning('id');
    await db('agent_licences').insert({ agent_id: agentRowId, earb_number: 'EARB/1234', status: 'verified' });
    await makeListing({ title: 'Verified agent listing', agent_id: verifiedAgent.user.id });
    await makeListing({ title: 'Unlicensed agent listing' });
    await makeListing({ title: 'Landlord listing', agent_id: landlord.user.id });

    const res = await request(app).get('/api/admin/listings?status=live').set('Authorization', `Bearer ${admin.token}`);
    expect(res.status).toBe(200);
    const byTitle = Object.fromEntries(res.body.data.map(l => [l.title, l]));
    expect(byTitle['Verified agent listing'].agent_earb_status).toBe('verified');
    expect(byTitle['Unlicensed agent listing'].agent_earb_status).toBe('none');
    expect(byTitle['Landlord listing'].agent_earb_status).toBeUndefined();
  });
});
