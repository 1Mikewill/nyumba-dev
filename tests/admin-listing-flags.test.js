import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

let slugCounter = 0;
async function makeListing(agentId, overrides = {}) {
  slugCounter += 1;
  const [{ id }] = await db('listings').insert({
    slug: 'flag-test-' + Date.now() + '-' + slugCounter, title: 'Flag Test Listing',
    type: 'buy', county: 'Nairobi', town: 'Kilimani', price: 10000000, price_unit: 'KES',
    agent_id: agentId, status: 'pending', ...overrides,
  }).returning('id');
  return id;
}

async function getPendingQueue(adminToken) {
  const res = await request(app).get('/api/admin/listings?status=pending')
    .set('Authorization', `Bearer ${adminToken}`);
  expect(res.status).toBe(200);
  return res.body.data;
}

describe('admin listing moderation-queue fraud/plausibility flags', () => {
  it('flags a price far above the median of 5+ real comparable live listings', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const agent = await makeAuthedUser({ role: 'agent' });
    for (let i = 0; i < 5; i++) {
      await makeListing(agent.user.id, { status: 'live', price: 10000000, title: `Comparable ${i}` });
    }
    const pendingId = await makeListing(agent.user.id, { price: 50000000, title: 'Overpriced Listing' });

    const rows = await getPendingQueue(admin.token);
    const row = rows.find(r => r.id === pendingId);
    expect(row.flags.price).toMatchObject({ comparableMedian: 10000000, comparableCount: 5, direction: 'high' });
    expect(row.flags.price.ratio).toBe(5);
  });

  it('does not flag price with fewer than 5 comparables, even at an extreme ratio', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const agent = await makeAuthedUser({ role: 'agent' });
    for (let i = 0; i < 4; i++) {
      await makeListing(agent.user.id, { status: 'live', price: 10000000, title: `Comparable ${i}` });
    }
    const pendingId = await makeListing(agent.user.id, { price: 50000000 });

    const rows = await getPendingQueue(admin.token);
    expect(rows.find(r => r.id === pendingId).flags.price).toBeNull();
  });

  it('does not flag a price within the plausible range', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const agent = await makeAuthedUser({ role: 'agent' });
    for (let i = 0; i < 5; i++) {
      await makeListing(agent.user.id, { status: 'live', price: 10000000, title: `Comparable ${i}` });
    }
    const pendingId = await makeListing(agent.user.id, { price: 12000000 });

    const rows = await getPendingQueue(admin.token);
    expect(rows.find(r => r.id === pendingId).flags.price).toBeNull();
  });

  it('flags a shared photo copied from a DIFFERENT agent\'s listing', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const agentA = await makeAuthedUser({ role: 'agent' });
    const agentB = await makeAuthedUser({ role: 'agent' });
    const sharedPhoto = 'https://res.cloudinary.com/demo/image/upload/shared-photo.jpg';

    await makeListing(agentB.user.id, { status: 'live', title: 'Original Listing', cover_photo: sharedPhoto });
    const crossAgentCopy = await makeListing(agentA.user.id, { title: 'Copied Listing', cover_photo: sharedPhoto });

    const rows = await getPendingQueue(admin.token);
    expect(rows.find(r => r.id === crossAgentCopy).flags.duplicatePhotos).toMatchObject({ listingTitle: 'Original Listing', sharedCount: 1 });
  });

  it('does not flag the same agent reusing their own photo across their own listings, when no other agent is involved', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const agent = await makeAuthedUser({ role: 'agent' });
    const ownPhoto = 'https://res.cloudinary.com/demo/image/upload/my-building.jpg';

    await makeListing(agent.user.id, { status: 'live', title: 'Unit A', cover_photo: ownPhoto });
    const relistId = await makeListing(agent.user.id, { title: 'Unit B (same building)', cover_photo: ownPhoto });

    const rows = await getPendingQueue(admin.token);
    expect(rows.find(r => r.id === relistId).flags.duplicatePhotos).toBeNull();
  });

  it('flags a near-identical description from a different agent, respecting the short-text guard', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const agentA = await makeAuthedUser({ role: 'agent' });
    const agentB = await makeAuthedUser({ role: 'agent' });
    const longDesc = 'Spacious modern three bedroom family home located in a quiet gated community with a large garden, parking for two cars, and a fitted kitchen with modern appliances.';

    await makeListing(agentB.user.id, { status: 'live', title: 'Source Listing', description: longDesc });
    const copiedDescId = await makeListing(agentA.user.id, { description: longDesc });
    const shortDescId = await makeListing(agentA.user.id, { description: 'Nice house' });

    const rows = await getPendingQueue(admin.token);
    expect(rows.find(r => r.id === copiedDescId).flags.duplicateDescription).toMatchObject({ listingTitle: 'Source Listing' });
    expect(rows.find(r => r.id === shortDescId).flags.duplicateDescription).toBeNull();
  });

  it('omits flags entirely for non-pending queues', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const agent = await makeAuthedUser({ role: 'agent' });
    await makeListing(agent.user.id, { status: 'live', price: 999999999 });

    const res = await request(app).get('/api/admin/listings?status=live')
      .set('Authorization', `Bearer ${admin.token}`);
    expect(res.status).toBe(200);
    expect(res.body.data[0].flags).toBeUndefined();
  });
});
