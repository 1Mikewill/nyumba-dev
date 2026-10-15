import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';

// WI-34. landlord_activity feeds the Landlord Portal's real "Recent Activity"
// card, which previously just said "Activity feed coming soon" no matter what
// a landlord had actually done. Shape mirrors work_item_events exactly (see
// that table's comment in server/db.js): these tests pin logLandlordActivity()
// being called from the rent/maintenance/tenant write paths that already
// mutate a landlord's data -- not new endpoints, one extra insert each -- and
// the read side, GET /api/landlord/activity. They're deliberately separate
// from tests/landlord-rent.test.js, which this work must not change the
// behavior of.

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

let seq = 0;
async function makeLandlord() {
  const { user, token } = await makeAuthedUser({ role: 'landlord' });
  return { landlord: user, token };
}

async function makeListing(ownerId) {
  seq += 1;
  const [{ id }] = await db('listings').insert({
    slug: `la-listing-${Date.now()}-${seq}`, title: `Rental ${seq}`, type: 'rent',
    county: 'Nairobi', town: 'Kilimani', price: 50000, agent_id: ownerId, status: 'live',
  }).returning('id');
  return id;
}

async function addTenant(token, listingId, overrides = {}) {
  seq += 1;
  return request(app).post('/api/landlord/tenants').set('Authorization', `Bearer ${token}`)
    .send({ listing_id: listingId, name: `Tenant ${seq}`, phone: `07110001${String(seq).padStart(2, '0')}`,
      monthly_rent: 40000, ...overrides });
}

describe('rent activity', () => {
  it('logs rent_charged only when a charge is actually created', async () => {
    const { landlord, token } = await makeLandlord();
    const listingId = await makeListing(landlord.id);
    await addTenant(token, listingId);

    const first = await request(app).post('/api/landlord/rent/generate').set('Authorization', `Bearer ${token}`).send({ period: '2026-07' });
    expect(first.status).toBe(201);
    let rows = await db('landlord_activity').where({ landlord_id: landlord.id, type: 'rent_charged' });
    expect(rows).toHaveLength(1);
    expect(rows[0].payload).toMatchObject({ period: '2026-07', created: 1 });

    // Re-running for the same, already-fully-generated period creates zero
    // charges -- must not pad the feed with a no-op "generated 0" entry.
    const second = await request(app).post('/api/landlord/rent/generate').set('Authorization', `Bearer ${token}`).send({ period: '2026-07' });
    expect(second.body.created).toBe(0);
    rows = await db('landlord_activity').where({ landlord_id: landlord.id, type: 'rent_charged' });
    expect(rows).toHaveLength(1);
  });

  it('logs rent_paid with the real tenant, amount and period', async () => {
    const { landlord, token } = await makeLandlord();
    const listingId = await makeListing(landlord.id);
    const { body: tenant } = await addTenant(token, listingId, { monthly_rent: 42000 });
    await request(app).post('/api/landlord/rent/generate').set('Authorization', `Bearer ${token}`).send({ period: '2026-07' });
    const charge = await db('rent_payments').where({ tenant_id: tenant.id }).first();

    const res = await request(app).patch(`/api/landlord/rent/${charge.id}/paid`)
      .set('Authorization', `Bearer ${token}`).send({ mpesa_ref: 'CASH-1' });
    expect(res.status).toBe(200);

    const rows = await db('landlord_activity').where({ landlord_id: landlord.id, type: 'rent_paid' });
    expect(rows).toHaveLength(1);
    expect(rows[0].payload).toMatchObject({
      rent_payment_id: charge.id, tenant_id: tenant.id, amount: 42000, period: '2026-07', mpesa_ref: 'CASH-1', listing_id: listingId,
    });
  });

  it("never logs another landlord's rent activity", async () => {
    const { landlord: alice, token: aliceToken } = await makeLandlord();
    const { landlord: bob, token: bobToken } = await makeLandlord();
    await addTenant(bobToken, await makeListing(bob.id));
    await request(app).post('/api/landlord/rent/generate').set('Authorization', `Bearer ${bobToken}`).send({ period: '2026-07' });

    expect(await db('landlord_activity').where({ landlord_id: alice.id }).count('id as n').first().then(r => Number(r.n))).toBe(0);
  });
});

describe('tenant activity', () => {
  it('logs tenant_added, tenant_updated and tenant_ended', async () => {
    const { landlord, token } = await makeLandlord();
    const listingId = await makeListing(landlord.id);
    const { body: tenant } = await addTenant(token, listingId, { name: 'Grace' });

    let rows = await db('landlord_activity').where({ landlord_id: landlord.id, type: 'tenant_added' });
    expect(rows).toHaveLength(1);
    expect(rows[0].payload).toMatchObject({ tenant_id: tenant.id, name: 'Grace', listing_id: listingId });

    await request(app).put(`/api/landlord/tenants/${tenant.id}`).set('Authorization', `Bearer ${token}`).send({ monthly_rent: 55000 });
    rows = await db('landlord_activity').where({ landlord_id: landlord.id, type: 'tenant_updated' });
    expect(rows).toHaveLength(1);
    expect(rows[0].payload.tenant_id).toBe(tenant.id);
    expect(rows[0].payload.changed_fields).toContain('monthly_rent');
    expect(rows[0].payload.listing_id).toBe(listingId);

    await request(app).delete(`/api/landlord/tenants/${tenant.id}`).set('Authorization', `Bearer ${token}`);
    rows = await db('landlord_activity').where({ landlord_id: landlord.id, type: 'tenant_ended' });
    expect(rows).toHaveLength(1);
    expect(rows[0].payload).toMatchObject({ tenant_id: tenant.id, name: 'Grace', listing_id: listingId });
  });

  it('never logs activity for a tenant added against a listing the caller does not own', async () => {
    const { token } = await makeLandlord();
    const { landlord: other } = await makeLandlord();
    const foreignListing = await makeListing(other.id);
    const res = await addTenant(token, foreignListing, { name: 'Should Not Exist' });
    expect(res.status).toBe(404);
    expect(await db('landlord_activity').count('id as n').first().then(r => Number(r.n))).toBe(0);
  });
});

describe('maintenance activity', () => {
  it('logs maintenance_created against the real listing owner, not the caller', async () => {
    const { landlord } = await makeLandlord();
    const listingId = await makeListing(landlord.id);
    const { token: tenantToken } = await makeAuthedUser({ role: 'buyer' });

    const res = await request(app).post('/api/maintenance').set('Authorization', `Bearer ${tenantToken}`)
      .send({ listing_id: listingId, title: 'Leaking tap', priority: 'high' });
    expect(res.status).toBe(201);

    const rows = await db('landlord_activity').where({ landlord_id: landlord.id, type: 'maintenance_created' });
    expect(rows).toHaveLength(1);
    expect(rows[0].payload).toMatchObject({ maintenance_id: res.body.id, title: 'Leaking tap', priority: 'high', listing_id: listingId });
  });

  it('logs nothing when no real landlord can be resolved', async () => {
    const { token } = await makeAuthedUser({ role: 'buyer' });
    const res = await request(app).post('/api/maintenance').set('Authorization', `Bearer ${token}`).send({ title: 'No listing attached' });
    expect(res.status).toBe(201);
    expect(await db('landlord_activity').count('id as n').first().then(r => Number(r.n))).toBe(0);
  });

  it('logs maintenance_status_change only when status is actually part of the update', async () => {
    const { landlord, token } = await makeLandlord();
    const listingId = await makeListing(landlord.id);
    const created = await request(app).post('/api/maintenance').set('Authorization', `Bearer ${token}`)
      .send({ listing_id: listingId, title: 'Broken gate' });
    const maintId = created.body.id;

    // A cost-only update is not a status change -- must not log one.
    await request(app).patch(`/api/maintenance/${maintId}`).set('Authorization', `Bearer ${token}`).send({ cost: 500 });
    expect(await db('landlord_activity').where({ type: 'maintenance_status_change' }).count('id as n').first().then(r => Number(r.n))).toBe(0);

    const res = await request(app).patch(`/api/maintenance/${maintId}`).set('Authorization', `Bearer ${token}`).send({ status: 'completed' });
    expect(res.status).toBe(200);
    const rows = await db('landlord_activity').where({ landlord_id: landlord.id, type: 'maintenance_status_change' });
    expect(rows).toHaveLength(1);
    expect(rows[0].payload).toMatchObject({ maintenance_id: maintId, from: 'new', to: 'completed', listing_id: listingId });
  });
});

describe('GET /api/landlord/activity', () => {
  it("returns only the caller's own activity, most recent first, paginated", async () => {
    const { landlord: alice, token: aliceToken } = await makeLandlord();
    const { token: bobToken, landlord: bob } = await makeLandlord();
    const aliceListing = await makeListing(alice.id);
    const bobListing = await makeListing(bob.id);
    await addTenant(aliceToken, aliceListing, { name: 'A1' });
    await addTenant(aliceToken, aliceListing, { name: 'A2' });
    await addTenant(bobToken, bobListing, { name: 'B1' });

    const res = await request(app).get('/api/landlord/activity').set('Authorization', `Bearer ${aliceToken}`);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(2);
    expect(res.body.data.map(r => r.payload.name)).toEqual(['A2', 'A1']); // most recent first

    const paged = await request(app).get('/api/landlord/activity?limit=1&offset=1').set('Authorization', `Bearer ${aliceToken}`);
    expect(paged.body.data).toHaveLength(1);
    expect(paged.body.data[0].payload.name).toBe('A1');
  });

  it('requires authentication and the landlord role', async () => {
    expect((await request(app).get('/api/landlord/activity')).status).toBe(401);
    const { token } = await makeAuthedUser({ role: 'buyer' });
    expect((await request(app).get('/api/landlord/activity').set('Authorization', `Bearer ${token}`)).status).toBe(403);
  });
});
