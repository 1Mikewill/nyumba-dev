import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';

// Owner request 2026-12-15: when someone likes (saves) a property, the
// listing's agent sees how many likes and views it has. Before this, views
// were counted only when GET /api/listings/:id ran, which the app does only
// for a shared link opened with nothing cached; opening a listing from search
// never counted.

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');
const { listingInterestText } = await import('../src/js/listing-interest.js');
const { shouldCountListingView } = await import('../src/js/listings.js');

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

let seq = 0;
async function makeListing(agentId, status = 'live') {
  seq += 1;
  const [{ id }] = await db('listings').insert({
    slug: `likes-${seq}-${Date.now()}`, title: `Listing ${seq}`, type: 'rent', county: 'Nairobi', town: 'Kilimani',
    price: 50000, agent_id: agentId, status,
  }).returning('id');
  return id;
}
const auth = token => ({ Authorization: `Bearer ${token}` });
const views = async id => Number((await db('listings').where({ id }).first('views')).views);

describe('POST /api/listings/:id/view', () => {
  it('counts a visitor, signed in or not', async () => {
    const agent = await makeAuthedUser({ role: 'agent' });
    const buyer = await makeAuthedUser({ role: 'buyer' });
    const id = await makeListing(agent.user.id);
    expect((await request(app).post(`/api/listings/${id}/view`)).status).toBe(204);
    expect((await request(app).post(`/api/listings/${id}/view`).set(auth(buyer.token))).status).toBe(204);
    expect(await views(id)).toBe(2);
  });

  it('does not count the owner looking at their own listing', async () => {
    const agent = await makeAuthedUser({ role: 'agent' });
    const id = await makeListing(agent.user.id);
    expect((await request(app).post(`/api/listings/${id}/view`).set(auth(agent.token))).status).toBe(204);
    expect(await views(id)).toBe(0);
  });

  it('a bad token is just an anonymous visitor', async () => {
    const agent = await makeAuthedUser({ role: 'agent' });
    const id = await makeListing(agent.user.id);
    await request(app).post(`/api/listings/${id}/view`).set('Authorization', 'Bearer not-a-token');
    expect(await views(id)).toBe(1);
  });

  it('ignores listings that are not live, and nonsense ids', async () => {
    const agent = await makeAuthedUser({ role: 'agent' });
    const id = await makeListing(agent.user.id, 'pending');
    expect((await request(app).post(`/api/listings/${id}/view`)).status).toBe(404);
    expect(await views(id)).toBe(0);
    expect((await request(app).post('/api/listings/abc/view')).status).toBe(404);
  });

  it('opening the public detail no longer counts on its own (the quick view does)', async () => {
    const agent = await makeAuthedUser({ role: 'agent' });
    const id = await makeListing(agent.user.id);
    expect((await request(app).get(`/api/listings/${id}`)).status).toBe(200);
    expect(await views(id)).toBe(0);
  });
});

describe('GET /api/listings/mine', () => {
  it('gives the owner each listing\'s likes and views', async () => {
    const agent = await makeAuthedUser({ role: 'agent' });
    const a = await makeAuthedUser({ role: 'buyer' });
    const b = await makeAuthedUser({ role: 'buyer' });
    const liked = await makeListing(agent.user.id);
    const quiet = await makeListing(agent.user.id);
    for (const u of [a, b]) {
      expect((await request(app).post('/api/saved-properties').set(auth(u.token)).send({ listing_id: liked })).status).toBe(201);
    }
    await request(app).post(`/api/listings/${liked}/view`);

    const res = await request(app).get('/api/listings/mine').set(auth(agent.token));
    expect(res.status).toBe(200);
    const byId = Object.fromEntries(res.body.map(r => [r.id, r]));
    expect(byId[liked]).toMatchObject({ saves_count: 2, views: 1 });
    expect(byId[quiet]).toMatchObject({ saves_count: 0, views: 0 });

    // An unlike takes it back off.
    await request(app).delete(`/api/saved-properties/${liked}`).set(auth(a.token));
    const after = await request(app).get('/api/listings/mine').set(auth(agent.token));
    expect(after.body.find(r => r.id === liked).saves_count).toBe(1);
  });
});

describe('what the owner reads', () => {
  it('words views and likes, singular and plural', () => {
    expect(listingInterestText({ views: 1, saves_count: 1 })).toBe('👁 1 view · ♥ 1 like');
    expect(listingInterestText({ views: 1200, saves_count: 0 })).toBe('👁 1,200 views · ♥ 0 likes');
    expect(listingInterestText({})).toBe('👁 0 views · ♥ 0 likes');
  });

  it('counts a listing once per browser session', () => {
    const store = new Map();
    const session = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
    expect(shouldCountListingView(5, session)).toBe(true);
    expect(shouldCountListingView(5, session)).toBe(false);
    expect(shouldCountListingView(6, session)).toBe(true);
    const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => {} };
    expect(shouldCountListingView(5, broken)).toBe(true);
  });
});
