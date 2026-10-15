import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';

// WI-9. "Find Provider" on a maintenance request already linked to the real
// verified provider directory (GET /api/services/market/providers) but only
// as a one-way navigation -- picking a provider there never wrote anything
// back onto the maintenance record. assigned_to (a loose string column) was
// never actually settable through any UI either, confirmed before this work
// started. These tests cover the real write-back: PATCH /api/maintenance/:id
// now accepts a real provider_id, validated against service_providers, and
// GET /api/maintenance joins it back in for display.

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
    slug: `mpa-listing-${Date.now()}-${seq}`, title: `Rental ${seq}`, type: 'rent',
    county: 'Nairobi', town: 'Kilimani', price: 50000, agent_id: ownerId, status: 'live',
  }).returning('id');
  return id;
}

async function makeProvider(overrides = {}) {
  seq += 1;
  const [{ id }] = await db('service_providers').insert({
    name: `Provider ${seq}`, phone: `07000001${String(seq).padStart(2, '0')}`,
    skills: JSON.stringify(['plumbing']), location: 'Nairobi', verified: true, available: true, ...overrides,
  }).returning('id');
  return id;
}

async function makeMaintenance(landlordToken, listingId) {
  const res = await request(app).post('/api/maintenance').set('Authorization', `Bearer ${landlordToken}`)
    .send({ listing_id: listingId, title: 'Leaking tap', priority: 'medium' });
  return res.body.id;
}

describe('PATCH /api/maintenance/:id -- real provider assignment', () => {
  it('assigns a real provider and the id persists', async () => {
    const { landlord, token } = await makeLandlord();
    const listingId = await makeListing(landlord.id);
    const maintId = await makeMaintenance(token, listingId);
    const providerId = await makeProvider();

    const res = await request(app).patch(`/api/maintenance/${maintId}`).set('Authorization', `Bearer ${token}`)
      .send({ provider_id: providerId });
    expect(res.status).toBe(200);

    const row = await db('maintenance').where({ id: maintId }).first();
    expect(row.provider_id).toBe(providerId);
  });

  it('rejects a provider_id that is not a real service_providers row', async () => {
    const { landlord, token } = await makeLandlord();
    const listingId = await makeListing(landlord.id);
    const maintId = await makeMaintenance(token, listingId);

    const res = await request(app).patch(`/api/maintenance/${maintId}`).set('Authorization', `Bearer ${token}`)
      .send({ provider_id: 999999 });
    expect(res.status).toBe(400);
    expect((await db('maintenance').where({ id: maintId }).first()).provider_id).toBeFalsy();
  });

  it('clears an assignment when provider_id is sent as null', async () => {
    const { landlord, token } = await makeLandlord();
    const listingId = await makeListing(landlord.id);
    const maintId = await makeMaintenance(token, listingId);
    const providerId = await makeProvider();
    await request(app).patch(`/api/maintenance/${maintId}`).set('Authorization', `Bearer ${token}`).send({ provider_id: providerId });

    const res = await request(app).patch(`/api/maintenance/${maintId}`).set('Authorization', `Bearer ${token}`).send({ provider_id: null });
    expect(res.status).toBe(200);
    expect((await db('maintenance').where({ id: maintId }).first()).provider_id).toBeFalsy();
  });

  it("never lets someone assign a provider to another landlord's maintenance request", async () => {
    const { landlord, token } = await makeLandlord();
    const { token: otherToken } = await makeLandlord();
    const listingId = await makeListing(landlord.id);
    const maintId = await makeMaintenance(token, listingId);
    const providerId = await makeProvider();

    const res = await request(app).patch(`/api/maintenance/${maintId}`).set('Authorization', `Bearer ${otherToken}`)
      .send({ provider_id: providerId });
    expect(res.status).toBe(403);
  });

  it('logs a real maintenance_provider_assigned activity entry, separate from a status change', async () => {
    const { landlord, token } = await makeLandlord();
    const listingId = await makeListing(landlord.id);
    const maintId = await makeMaintenance(token, listingId);
    const providerId = await makeProvider({ name: 'Real Plumber Co' });

    await request(app).patch(`/api/maintenance/${maintId}`).set('Authorization', `Bearer ${token}`).send({ provider_id: providerId });

    const rows = await db('landlord_activity').where({ landlord_id: landlord.id, type: 'maintenance_provider_assigned' });
    expect(rows).toHaveLength(1);
    expect(rows[0].payload).toMatchObject({ maintenance_id: maintId, provider_name: 'Real Plumber Co', listing_id: listingId });
    // The existing status-change logging must not fire just because
    // provider_id was the only thing sent.
    expect(await db('landlord_activity').where({ type: 'maintenance_status_change' }).count('id as n').first().then(r => Number(r.n))).toBe(0);
  });
});

describe('GET /api/maintenance -- real provider joined in', () => {
  it('includes the assigned provider\'s real name and phone', async () => {
    const { landlord, token } = await makeLandlord();
    const listingId = await makeListing(landlord.id);
    const maintId = await makeMaintenance(token, listingId);
    const providerId = await makeProvider({ name: 'Joined Provider', phone: '0711222333' });
    await request(app).patch(`/api/maintenance/${maintId}`).set('Authorization', `Bearer ${token}`).send({ provider_id: providerId });

    const res = await request(app).get('/api/maintenance').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    const row = res.body.find(r => r.id === maintId);
    expect(row).toMatchObject({ provider_name: 'Joined Provider', provider_phone: '0711222333' });
  });

  it('an unassigned request still appears, with no provider fields set', async () => {
    const { landlord, token } = await makeLandlord();
    const listingId = await makeListing(landlord.id);
    const maintId = await makeMaintenance(token, listingId);

    const res = await request(app).get('/api/maintenance').set('Authorization', `Bearer ${token}`);
    const row = res.body.find(r => r.id === maintId);
    expect(row).toBeTruthy();
    expect(row.provider_name).toBeFalsy();
  });
});
