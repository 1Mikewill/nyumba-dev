import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';

// Covers the parts of server/routes/stays_ext.js not already pinned by
// tests/kra-tax-report.test.js and tests/commission-rate-consistency.test.js:
// the public stays search, and the route that turns an ordinary listing into
// a stay listing (which is ownership-gated and mutates listings.type).

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

let seq = 0;
async function makeListing(ownerId, overrides = {}) {
  seq += 1;
  const [{ id }] = await db('listings').insert({
    slug: `stay-ext-${Date.now()}-${seq}`, title: `Stay ${seq}`, type: 'stay',
    county: 'Nairobi', town: 'Kilimani', price: 8000, nightly_rate: 8000,
    agent_id: ownerId, status: 'live', ...overrides,
  }).returning('id');
  return id;
}

async function makeStayMeta(listingId, overrides = {}) {
  await db('stays_listings').insert({ listing_id: listingId, stay_category: 'short', min_nights: 1, ...overrides });
}

describe('GET /api/stays/ext/listings', () => {
  it('is public and returns only live listings that have stay metadata', async () => {
    const { user: host } = await makeAuthedUser({ role: 'agent' });
    const live = await makeListing(host.id, { title: 'Live Stay' });
    await makeStayMeta(live);
    const draft = await makeListing(host.id, { title: 'Pending Stay', status: 'pending' });
    await makeStayMeta(draft);
    // A live listing with no stays_listings row is not a stay -- the route
    // inner-joins, so it must not appear.
    await makeListing(host.id, { title: 'Plain Listing' });

    const res = await request(app).get('/api/stays/ext/listings'); // no auth header at all
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(1);
    expect(res.body.data.map(l => l.title)).toEqual(['Live Stay']);
  });

  it('filters by category, target guest, min_nights and max_price', async () => {
    const { user: host } = await makeAuthedUser({ role: 'agent' });
    const cheapShort = await makeListing(host.id, { title: 'Cheap Short', nightly_rate: 3000 });
    await makeStayMeta(cheapShort, { stay_category: 'short', target_guest: 'tourist', min_nights: 2 });
    const pricyLong = await makeListing(host.id, { title: 'Pricy Long', nightly_rate: 20000 });
    await makeStayMeta(pricyLong, { stay_category: 'long', target_guest: 'corporate', min_nights: 30 });

    const byCategory = await request(app).get('/api/stays/ext/listings?category=long');
    expect(byCategory.body.data.map(l => l.title)).toEqual(['Pricy Long']);

    const byGuest = await request(app).get('/api/stays/ext/listings?target_guest=tourist');
    expect(byGuest.body.data.map(l => l.title)).toEqual(['Cheap Short']);

    // min_nights is a "I want to stay N nights" filter: it returns listings
    // whose own minimum is at most N, not listings whose minimum equals N.
    const byNights = await request(app).get('/api/stays/ext/listings?min_nights=3');
    expect(byNights.body.data.map(l => l.title)).toEqual(['Cheap Short']);

    const byPrice = await request(app).get('/api/stays/ext/listings?max_price=5000');
    expect(byPrice.body.data.map(l => l.title)).toEqual(['Cheap Short']);
  });

  it('matches a location against town, area or county', async () => {
    const { user: host } = await makeAuthedUser({ role: 'agent' });
    const nairobi = await makeListing(host.id, { title: 'Nairobi Flat', town: 'Kilimani', county: 'Nairobi' });
    await makeStayMeta(nairobi);
    const coast = await makeListing(host.id, { title: 'Diani House', town: 'Diani', county: 'Kwale' });
    await makeStayMeta(coast);

    expect((await request(app).get('/api/stays/ext/listings?location=Diani')).body.data.map(l => l.title)).toEqual(['Diani House']);
    expect((await request(app).get('/api/stays/ext/listings?location=Kwale')).body.data.map(l => l.title)).toEqual(['Diani House']);
    expect((await request(app).get('/api/stays/ext/listings?location=Kilimani')).body.data.map(l => l.title)).toEqual(['Nairobi Flat']);
  });
});

describe('POST /api/stays/ext/listings/:listing_id', () => {
  it("lets the owner configure their own listing, and flips it to type 'stay'", async () => {
    const { user: host, token } = await makeAuthedUser({ role: 'agent' });
    const listingId = await makeListing(host.id, { type: 'rent' });

    const res = await request(app).post(`/api/stays/ext/listings/${listingId}`)
      .set('Authorization', `Bearer ${token}`)
      // stay_category is derived from max_nights, not accepted directly --
      // 20 nights falls in the "medium" (7-30) bucket.
      .send({ max_nights: 20, monthly_rate: 90000, target_guest: 'digital_nomad', wifi_speed_mbps: 40 });
    expect(res.status).toBe(200);
    expect(res.body.direct_booking_link).toContain(String(listingId));

    const meta = await db('stays_listings').where({ listing_id: listingId }).first();
    expect(meta.stay_category).toBe('medium');
    expect(Number(meta.monthly_rate)).toBe(90000);
    // The listing itself is retyped, which is what makes it visible to the
    // stays search above.
    expect((await db('listings').where({ id: listingId }).first()).type).toBe('stay');
  });

  it("refuses to let one host configure another host's listing", async () => {
    const { user: owner } = await makeAuthedUser({ role: 'agent' });
    const { token: intruderToken } = await makeAuthedUser({ role: 'agent' });
    const listingId = await makeListing(owner.id, { type: 'rent' });

    const res = await request(app).post(`/api/stays/ext/listings/${listingId}`)
      .set('Authorization', `Bearer ${intruderToken}`).send({ stay_category: 'short' });
    expect(res.status).toBe(403);
    expect(await db('stays_listings').where({ listing_id: listingId }).first()).toBeFalsy();
    expect((await db('listings').where({ id: listingId }).first()).type).toBe('rent'); // untouched
  });

  it('lets an admin configure any listing', async () => {
    const { user: owner } = await makeAuthedUser({ role: 'agent' });
    const { token: adminToken } = await makeAuthedUser({ role: 'admin' });
    const listingId = await makeListing(owner.id, { type: 'rent' });

    const res = await request(app).post(`/api/stays/ext/listings/${listingId}`)
      .set('Authorization', `Bearer ${adminToken}`).send({ stay_category: 'short' });
    expect(res.status).toBe(200);
  });

  it('updates in place rather than creating a second metadata row', async () => {
    const { user: host, token } = await makeAuthedUser({ role: 'agent' });
    const listingId = await makeListing(host.id);
    const configure = body => request(app).post(`/api/stays/ext/listings/${listingId}`)
      .set('Authorization', `Bearer ${token}`).send(body);

    await configure({ max_nights: 5, wifi_speed_mbps: 10 });
    await configure({ max_nights: 60, wifi_speed_mbps: 100 });

    const rows = await db('stays_listings').where({ listing_id: listingId });
    expect(rows).toHaveLength(1);
    expect(rows[0].stay_category).toBe('long');
    expect(rows[0].wifi_speed_mbps).toBe(100);
  });

  it('rejects an unauthenticated caller, a buyer, and an unknown listing', async () => {
    const { user: host, token: hostToken } = await makeAuthedUser({ role: 'agent' });
    const { token: buyerToken } = await makeAuthedUser({ role: 'buyer' });
    const listingId = await makeListing(host.id);

    expect((await request(app).post(`/api/stays/ext/listings/${listingId}`).send({})).status).toBe(401);
    expect((await request(app).post(`/api/stays/ext/listings/${listingId}`)
      .set('Authorization', `Bearer ${buyerToken}`).send({})).status).toBe(403);
    expect((await request(app).post('/api/stays/ext/listings/999999')
      .set('Authorization', `Bearer ${hostToken}`).send({})).status).toBe(404);
  });
});

describe('corporate accounts', () => {
  it('404s before registration, then returns the account and its bookings', async () => {
    const { user, token } = await makeAuthedUser({ role: 'buyer' });
    expect((await request(app).get('/api/stays/ext/corporate').set('Authorization', `Bearer ${token}`)).status).toBe(404);

    const created = await request(app).post('/api/stays/ext/corporate').set('Authorization', `Bearer ${token}`)
      .send({ company_name: 'Acme Kenya Ltd', kra_pin: 'A123456789Z' });
    expect(created.status).toBe(201);

    const listingId = await makeListing(user.id);
    await db('bookings').insert({
      reference: `NYM-CORP-${Date.now()}`, user_id: user.id, listing_id: listingId,
      type: 'stay', total_amount: 60000, status: 'confirmed', payment_status: 'paid',
    });

    const res = await request(app).get('/api/stays/ext/corporate').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.account.company_name).toBe('Acme Kenya Ltd');
    expect(res.body.bookings).toHaveLength(1);
  });

  it('requires a company name', async () => {
    const { token } = await makeAuthedUser({ role: 'buyer' });
    const res = await request(app).post('/api/stays/ext/corporate').set('Authorization', `Bearer ${token}`)
      .send({ kra_pin: 'A123456789Z' });
    expect(res.status).toBe(400);
  });

  it('requires authentication', async () => {
    expect((await request(app).get('/api/stays/ext/corporate')).status).toBe(401);
    expect((await request(app).post('/api/stays/ext/corporate').send({ company_name: 'X' })).status).toBe(401);
  });
});

describe('GET /api/stays/ext/destinations', () => {
  it('is public and returns the curated destination list', async () => {
    const res = await request(app).get('/api/stays/ext/destinations');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body.length).toBeGreaterThan(0);
    expect(res.body.every(d => d.id && d.name && d.county)).toBe(true);
  });
});
