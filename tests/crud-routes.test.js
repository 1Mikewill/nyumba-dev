import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

async function makeListing(agentId) {
  const [{ id }] = await db('listings').insert({
    slug: 'test-' + Date.now() + Math.random(), title: 'CRUD Test Listing', type: 'buy',
    county: 'Nairobi', town: 'CBD', price: 1000000, agent_id: agentId, status: 'live',
  }).returning('id');
  return id;
}

describe('saved-properties', () => {
  it('requires auth on every route', async () => {
    expect((await request(app).get('/api/saved-properties')).status).toBe(401);
    expect((await request(app).post('/api/saved-properties').send({ listing_id: 1 })).status).toBe(401);
  });

  it('saves, lists, and un-saves a real listing', async () => {
    const { user, token } = await makeAuthedUser();
    const listingId = await makeListing(user.id);

    const save = await request(app).post('/api/saved-properties').set('Authorization', `Bearer ${token}`).send({ listing_id: listingId });
    expect(save.status).toBe(201);

    const list = await request(app).get('/api/saved-properties').set('Authorization', `Bearer ${token}`);
    expect(list.status).toBe(200);
    expect(list.body.map(r => r.id)).toContain(listingId);

    const del = await request(app).delete(`/api/saved-properties/${listingId}`).set('Authorization', `Bearer ${token}`);
    expect(del.status).toBe(200);
    const listAfter = await request(app).get('/api/saved-properties').set('Authorization', `Bearer ${token}`);
    expect(listAfter.body.map(r => r.id)).not.toContain(listingId);
  });

  it('saving the same listing twice is idempotent, not a duplicate/error', async () => {
    const { user, token } = await makeAuthedUser();
    const listingId = await makeListing(user.id);
    await request(app).post('/api/saved-properties').set('Authorization', `Bearer ${token}`).send({ listing_id: listingId });
    const second = await request(app).post('/api/saved-properties').set('Authorization', `Bearer ${token}`).send({ listing_id: listingId });
    expect(second.status).toBe(201);
    const count = await db('saved_properties').where({ user_id: user.id, listing_id: listingId }).count('* as n').first();
    expect(Number(count.n)).toBe(1);
  });
});

describe('recently-viewed', () => {
  it('tracking a view is an upsert, not a growing list of duplicates', async () => {
    const { user, token } = await makeAuthedUser();
    const listingId = await makeListing(user.id);
    await request(app).post('/api/recently-viewed').set('Authorization', `Bearer ${token}`).send({ listing_id: listingId });
    await request(app).post('/api/recently-viewed').set('Authorization', `Bearer ${token}`).send({ listing_id: listingId });
    const count = await db('recently_viewed').where({ user_id: user.id, listing_id: listingId }).count('* as n').first();
    expect(Number(count.n)).toBe(1);
  });
});

describe('requests', () => {
  // Used to be a public feed with no auth, exposing every requester's real
  // name and phone to anyone. Requests are meant for agents to act on, not
  // a public directory -- GET now requires auth and row-filters by caller.
  it('GET requires auth', async () => {
    const res = await request(app).get('/api/requests');
    expect(res.status).toBe(401);
  });

  it('POST requires auth', async () => {
    const res = await request(app).post('/api/requests').send({ req_type: 'buy', contact_name: 'A', contact_phone: '0700000000' });
    expect(res.status).toBe(401);
  });

  it('an agent sees every open request, including other people\'s contact info', async () => {
    const { token: buyerToken } = await makeAuthedUser({ role: 'buyer' });
    const { token: agentToken } = await makeAuthedUser({ role: 'agent' });
    const post = await request(app).post('/api/requests').set('Authorization', `Bearer ${buyerToken}`)
      .send({ req_type: 'buy', contact_name: 'Test Requester', contact_phone: '0700000000', location: 'Kilimani' });
    expect(post.status).toBe(201);
    const list = await request(app).get('/api/requests').set('Authorization', `Bearer ${agentToken}`);
    expect(list.body.some(r => r.contact_name === 'Test Requester')).toBe(true);
  });

  it('a non-agent only sees their own requests, never a stranger\'s contact info', async () => {
    const { token: aliceToken } = await makeAuthedUser({ role: 'buyer' });
    const { token: bobToken } = await makeAuthedUser({ role: 'buyer' });
    await request(app).post('/api/requests').set('Authorization', `Bearer ${aliceToken}`)
      .send({ req_type: 'buy', contact_name: 'Alice', contact_phone: '0700000001', location: 'Kilimani' });
    const bobsList = await request(app).get('/api/requests').set('Authorization', `Bearer ${bobToken}`);
    expect(bobsList.body.some(r => r.contact_name === 'Alice')).toBe(false);
    const alicesList = await request(app).get('/api/requests').set('Authorization', `Bearer ${aliceToken}`);
    expect(alicesList.body.some(r => r.contact_name === 'Alice')).toBe(true);
  });
});

describe('alerts', () => {
  it('creating an alert with a property_type does not crash (regression test for the schema bug found this session)', async () => {
    const { token } = await makeAuthedUser();
    const res = await request(app).post('/api/alerts').set('Authorization', `Bearer ${token}`)
      .send({ name: 'Test Alert', transaction_type: 'buy', property_type: 'Apartment', min_price: 1000000 });
    expect(res.status).toBe(201);
  });

  it('pause toggles, and only affects the requesting user\'s own alert', async () => {
    const owner = await makeAuthedUser();
    const attacker = await makeAuthedUser();
    const created = await request(app).post('/api/alerts').set('Authorization', `Bearer ${owner.token}`)
      .send({ name: 'Owner Alert', transaction_type: 'buy' });
    const alertId = created.body.id;

    const attackerPause = await request(app).patch(`/api/alerts/${alertId}/pause`).set('Authorization', `Bearer ${attacker.token}`);
    // Scoped by user_id in the route -- an attacker's request simply finds no matching row.
    expect(attackerPause.status).toBe(404);

    const ownerPause = await request(app).patch(`/api/alerts/${alertId}/pause`).set('Authorization', `Bearer ${owner.token}`);
    expect(ownerPause.status).toBe(200);
    expect(ownerPause.body.paused).toBe(true);
  });
});
