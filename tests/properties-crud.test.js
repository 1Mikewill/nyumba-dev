// Covers the new /api/properties routes (a building that can group several
// unit-type listings under it, e.g. Bedsitter vs Single Room at different
// prices) and the additive property_id/unit_type/unit_count wiring on
// /api/listings. Every existing listings-ownership test keeps covering the
// standalone-listing path unchanged; this file is specifically the new,
// grouped path.
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';
import { landlordBillableUnits } from '../server/billing.js';

// Cloudinary is replaced with a stub (same shape as profile-photos.test.js's):
// no real uploads happen in tests, and the listings photo route only ever
// reads secure_url off the result.
vi.mock('cloudinary', () => ({
  v2: {
    config: () => {},
    uploader: {
      upload_stream: (_opts, cb) => ({
        end: () => cb(null, { secure_url: 'https://res.cloudinary.com/demo/image/upload/omari/listings/photo.jpg' }),
      }),
    },
  },
}));

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

async function makeProperty(agentId, overrides = {}) {
  const [{ id }] = await db('properties').insert({
    title: 'Test Building', county: 'Nairobi', town: 'Westlands',
    agent_id: agentId, status: 'pending', ...overrides,
  }).returning('id');
  return id;
}

async function makeListing(agentId, overrides = {}) {
  const [{ id }] = await db('listings').insert({
    slug: 'test-' + Date.now() + Math.random(), title: 'Test Unit', type: 'rent',
    county: 'Nairobi', town: 'Westlands', price: 8000, agent_id: agentId, status: 'live', ...overrides,
  }).returning('id');
  return id;
}

describe('POST /api/properties', () => {
  it('lets a landlord create a property', async () => {
    const { user, token } = await makeAuthedUser({ role: 'landlord' });
    const res = await request(app).post('/api/properties').set('Authorization', `Bearer ${token}`)
      .send({ title: 'Greenview Apartments', county: 'Nairobi', town: 'Kilimani' });
    expect(res.status).toBe(201);
    const row = await db('properties').where({ id: res.body.id }).first();
    expect(row.agent_id).toBe(user.id);
    expect(row.status).toBe('pending'); // not auto-live, same review gate as a listing
  });

  it('lets a landlord save a property privately as a draft', async () => {
    const { user, token } = await makeAuthedUser({ role: 'landlord' });
    const res = await request(app).post('/api/properties').set('Authorization', `Bearer ${token}`)
      .send({ title: 'Private Home', county: 'Nairobi', town: 'Kilimani', save_as_draft: true });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('draft');
    const row = await db('properties').where({ id: res.body.id }).first();
    expect(row.agent_id).toBe(user.id);
    expect(row.status).toBe('draft');
  });

  it('also lets an agent create a property', async () => {
    const { token } = await makeAuthedUser({ role: 'agent' });
    const res = await request(app).post('/api/properties').set('Authorization', `Bearer ${token}`)
      .send({ title: 'New Development', county: 'Nairobi', town: 'Kilimani' });
    expect(res.status).toBe(201);
  });

  it('blocks a buyer from creating a property', async () => {
    const { token } = await makeAuthedUser({ role: 'buyer' });
    const res = await request(app).post('/api/properties').set('Authorization', `Bearer ${token}`)
      .send({ title: 'Greenview Apartments', county: 'Nairobi', town: 'Kilimani' });
    expect(res.status).toBe(403);
  });

  it('requires title, county and town', async () => {
    const { token } = await makeAuthedUser({ role: 'landlord' });
    const res = await request(app).post('/api/properties').set('Authorization', `Bearer ${token}`).send({ title: 'No location' });
    expect(res.status).toBe(400);
  });
});

describe('GET /api/properties/mine', () => {
  it('returns only the caller\'s own properties', async () => {
    const mine = await makeAuthedUser({ role: 'landlord' });
    const other = await makeAuthedUser({ role: 'landlord' });
    await makeProperty(mine.user.id, { title: 'Mine' });
    await makeProperty(other.user.id, { title: 'Not mine' });
    const res = await request(app).get('/api/properties/mine').set('Authorization', `Bearer ${mine.token}`);
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].title).toBe('Mine');
  });
});

describe('GET /api/properties/:id', () => {
  it('is public and includes only its LIVE unit-type listings, not pending ones', async () => {
    const { user } = await makeAuthedUser({ role: 'landlord' });
    const propertyId = await makeProperty(user.id, { status: 'live' });
    await makeListing(user.id, { property_id: propertyId, unit_type: 'Bedsitter', price: 8000, status: 'live' });
    await makeListing(user.id, { property_id: propertyId, unit_type: 'Single Room', price: 5000, status: 'pending' });

    const res = await request(app).get(`/api/properties/${propertyId}`); // no auth header -- public
    expect(res.status).toBe(200);
    expect(res.body.unit_types).toHaveLength(1);
    expect(res.body.unit_types[0].unit_type).toBe('Bedsitter');
  });

  it('404s for a property that doesn\'t exist', async () => {
    const res = await request(app).get('/api/properties/999999');
    expect(res.status).toBe(404);
  });

  it('keeps listings hidden until their parent property is live', async () => {
    const { user } = await makeAuthedUser({ role: 'landlord' });
    const propertyId = await makeProperty(user.id, { status: 'draft' });
    const listingId = await makeListing(user.id, { property_id: propertyId, status: 'pending' });

    expect((await request(app).get(`/api/properties/${propertyId}`)).status).toBe(404);
    expect((await request(app).get(`/api/listings/${listingId}`)).status).toBe(404);
    const hidden = await request(app).get('/api/listings');
    expect(hidden.body.data.some(listing => listing.id === listingId)).toBe(false);

    await db('properties').where({ id: propertyId }).update({ status: 'pending' });
    expect((await request(app).get(`/api/listings/${listingId}`)).status).toBe(404);
    const pending = await request(app).get('/api/listings');
    expect(pending.body.data.some(listing => listing.id === listingId)).toBe(false);

    await db('properties').where({ id: propertyId }).update({ status: 'live' });
    expect((await request(app).get(`/api/properties/${propertyId}`)).status).toBe(404);
    expect((await request(app).get(`/api/listings/${listingId}`)).status).toBe(404);
    const unapproved = await request(app).get('/api/listings');
    expect(unapproved.body.data.some(listing => listing.id === listingId)).toBe(false);

    await db('listings').where({ id: listingId }).update({ status: 'live' });
    expect((await request(app).get(`/api/properties/${propertyId}`)).status).toBe(200);
    expect((await request(app).get(`/api/listings/${listingId}`)).status).toBe(200);
    const visible = await request(app).get('/api/listings');
    expect(visible.body.data.some(listing => listing.id === listingId)).toBe(true);
  });
});

describe('POST /api/properties/:id/submit', () => {
  it('requires an owned draft and at least one unit type before submitting', async () => {
    const owner = await makeAuthedUser({ role: 'landlord' });
    const other = await makeAuthedUser({ role: 'landlord' });
    const propertyId = await makeProperty(owner.user.id, { status: 'draft' });

    const notOwner = await request(app).post(`/api/properties/${propertyId}/submit`)
      .set('Authorization', `Bearer ${other.token}`).send({});
    expect(notOwner.status).toBe(403);

    const noUnits = await request(app).post(`/api/properties/${propertyId}/submit`)
      .set('Authorization', `Bearer ${owner.token}`).send({});
    expect(noUnits.status).toBe(409);
    expect((await db('properties').where({ id: propertyId }).first()).status).toBe('draft');

    await makeListing(owner.user.id, { property_id: propertyId, status: 'pending' });
    const submitted = await request(app).post(`/api/properties/${propertyId}/submit`)
      .set('Authorization', `Bearer ${owner.token}`).send({});
    expect(submitted.status).toBe(200);
    expect(submitted.body.status).toBe('pending');
    expect((await db('properties').where({ id: propertyId }).first()).status).toBe('pending');
  });
});

describe('PUT /api/properties/:id -- ownership', () => {
  it('lets the owner edit their own property', async () => {
    const { user, token } = await makeAuthedUser({ role: 'landlord' });
    const propertyId = await makeProperty(user.id);
    const res = await request(app).put(`/api/properties/${propertyId}`).set('Authorization', `Bearer ${token}`)
      .send({ title: 'Renamed' });
    expect(res.status).toBe(200);
    const row = await db('properties').where({ id: propertyId }).first();
    expect(row.title).toBe('Renamed');
  });

  it('blocks a different user from editing someone else\'s property', async () => {
    const owner = await makeAuthedUser({ role: 'landlord' });
    const attacker = await makeAuthedUser({ role: 'landlord' });
    const propertyId = await makeProperty(owner.user.id);
    const res = await request(app).put(`/api/properties/${propertyId}`).set('Authorization', `Bearer ${attacker.token}`)
      .send({ title: 'Hijacked' });
    expect(res.status).toBe(403);
  });

  it('lets an admin edit any property, including its status', async () => {
    const owner = await makeAuthedUser({ role: 'landlord' });
    const admin = await makeAuthedUser({ role: 'admin' });
    const propertyId = await makeProperty(owner.user.id);
    const res = await request(app).put(`/api/properties/${propertyId}`).set('Authorization', `Bearer ${admin.token}`)
      .send({ status: 'live' });
    expect(res.status).toBe(200);
    const row = await db('properties').where({ id: propertyId }).first();
    expect(row.status).toBe('live');
  });
});

describe('POST /api/properties/:id/photos -- ownership', () => {
  it('blocks a different user from uploading photos to someone else\'s property', async () => {
    const owner = await makeAuthedUser({ role: 'landlord' });
    const attacker = await makeAuthedUser({ role: 'landlord' });
    const propertyId = await makeProperty(owner.user.id);
    const res = await request(app).post(`/api/properties/${propertyId}/photos`)
      .set('Authorization', `Bearer ${attacker.token}`)
      .attach('photos', Buffer.from('not-a-real-image'), 'test.jpg');
    expect(res.status).toBe(403);
  });
});

describe('POST /api/listings with property_id -- grouping a unit type under a building', () => {
  it('lets a landlord save a unit type privately without making it public or sending it for review', async () => {
    const owner = await makeAuthedUser({ role: 'landlord' });
    const admin = await makeAuthedUser({ role: 'admin' });
    const propertyId = await makeProperty(owner.user.id, { status: 'live' });
    const created = await request(app).post('/api/listings')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ title: 'Private Bedsitter', type: 'rent', county: 'Nairobi', town: 'Westlands',
        price: 8000, property_id: propertyId, unit_type: 'Bedsitter', save_as_draft: true });
    expect(created.status).toBe(201);
    expect((await db('listings').where({ id: created.body.id }).first()).status).toBe('draft');
    expect((await request(app).get(`/api/listings/${created.body.id}`)).status).toBe(404);
    const adminChange = await request(app).patch(`/api/admin/listings/${created.body.id}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'live' });
    expect(adminChange.status).toBe(409);
    // A private draft is still only visible to its owner, but photos are a
    // real part of "editing" a unit type before it's ever submitted -- the
    // 404 above already keeps them from the public either way.
    const upload = await request(app).post(`/api/listings/${created.body.id}/photos`)
      .set('Authorization', `Bearer ${owner.token}`)
      .attach('photos', Buffer.from('not a real image'), 'private.jpg');
    expect(upload.status).toBe(200);
    expect((await db('listings').where({ id: created.body.id }).first()).photos[0]).toContain('res.cloudinary.com');
  });

  it('blocks photo uploads and edits to an archived unit type until it is restored', async () => {
    const owner = await makeAuthedUser({ role: 'landlord' });
    const propertyId = await makeProperty(owner.user.id, { status: 'live' });
    const listingId = await makeListing(owner.user.id, { property_id: propertyId, status: 'live' });
    await request(app).post(`/api/listings/${listingId}/archive`).set('Authorization', `Bearer ${owner.token}`);

    const upload = await request(app).post(`/api/listings/${listingId}/photos`)
      .set('Authorization', `Bearer ${owner.token}`)
      .attach('photos', Buffer.from('not a real image'), 'photo.jpg');
    expect(upload.status).toBe(409);

    const edit = await request(app).put(`/api/listings/${listingId}`)
      .set('Authorization', `Bearer ${owner.token}`).send({ price: 9000 });
    expect(edit.status).toBe(409);
  });

  it('does not expose a private unit through moderation duplicate flags', async () => {
    const owner = await makeAuthedUser({ role: 'landlord' });
    const other = await makeAuthedUser({ role: 'landlord' });
    const admin = await makeAuthedUser({ role: 'admin' });
    const description = 'A distinctive private description with enough matching words for the duplicate check';
    await makeListing(owner.user.id, { status: 'draft', title: 'Private unit', description });
    const pending = await makeListing(other.user.id, { status: 'pending', description });
    const res = await request(app).get('/api/admin/listings?status=pending')
      .set('Authorization', `Bearer ${admin.token}`);
    expect(res.status).toBe(200);
    expect(res.body.data.find(row => row.id === pending).flags.duplicateDescription).toBeNull();
  });

  it('submits only the selected private unit for review', async () => {
    const owner = await makeAuthedUser({ role: 'landlord' });
    const other = await makeAuthedUser({ role: 'landlord' });
    const propertyId = await makeProperty(owner.user.id, { status: 'draft' });
    const first = await makeListing(owner.user.id, { property_id: propertyId, status: 'draft' });
    const second = await makeListing(owner.user.id, { property_id: propertyId, status: 'draft' });

    expect((await request(app).post(`/api/listings/${first}/submit`)
      .set('Authorization', `Bearer ${other.token}`)).status).toBe(403);
    expect((await request(app).post(`/api/listings/${first}/submit`)
      .set('Authorization', `Bearer ${owner.token}`)).status).toBe(200);
    expect((await db('properties').where({ id: propertyId }).first()).status).toBe('pending');
    expect((await db('listings').where({ id: first }).first()).status).toBe('pending');
    expect((await db('listings').where({ id: second }).first()).status).toBe('draft');
    expect((await request(app).get(`/api/listings/${first}`)).status).toBe(404);
    expect((await request(app).post(`/api/listings/${first}/submit`)
      .set('Authorization', `Bearer ${owner.token}`)).status).toBe(409);
  });

  it('unlists, archives and restores a unit without losing its tenant or rent records', async () => {
    const owner = await makeAuthedUser({ role: 'landlord' });
    const other = await makeAuthedUser({ role: 'landlord' });
    const admin = await makeAuthedUser({ role: 'admin' });
    const propertyId = await makeProperty(owner.user.id, { status: 'live' });
    const listingId = await makeListing(owner.user.id, { property_id: propertyId, status: 'live', unit_count: 2 });
    const [{ id: tenantId }] = await db('tenants').insert({
      landlord_id: owner.user.id, listing_id: listingId, name: 'Test Tenant', phone: '0700000000', monthly_rent: 8000,
    }).returning('id');
    const [{ id: rentId }] = await db('rent_payments').insert({
      landlord_id: owner.user.id, tenant_id: tenantId, amount: 8000, due_date: '2026-01-01', period: '2026-01',
    }).returning('id');
    const post = (who, action) => request(app).post(`/api/listings/${listingId}/${action}`)
      .set('Authorization', `Bearer ${who.token}`);
    expect(await landlordBillableUnits(db, owner.user.id)).toBe(2);
    expect((await post(other, 'unlist')).status).toBe(403);
    expect((await post(owner, 'unlist')).status).toBe(200);
    expect((await request(app).get(`/api/listings/${listingId}`)).status).toBe(404);
    expect(await landlordBillableUnits(db, owner.user.id)).toBe(0);
    expect((await request(app).patch(`/api/admin/listings/${listingId}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'live' })).status).toBe(409);
    expect((await post(owner, 'archive')).status).toBe(200);
    expect((await request(app).get('/api/landlord/tenants').set('Authorization', `Bearer ${owner.token}`)).body
      .some(row => row.id === tenantId && row.listing_id === listingId && row.status === 'active')).toBe(true);
    expect((await request(app).get('/api/landlord/rent').set('Authorization', `Bearer ${owner.token}`)).body
      .some(row => row.id === rentId && row.tenant_id === tenantId)).toBe(true);
    expect((await post(owner, 'restore')).body.status).toBe('draft');
    expect((await post(owner, 'submit')).status).toBe(200);
    expect(await landlordBillableUnits(db, owner.user.id)).toBe(2);
    expect((await db('listings').where({ id: listingId }).first()).status).toBe('pending');
  });

  it('archives a property and cascades to its unit types, preserving tenant and rent records', async () => {
    const owner = await makeAuthedUser({ role: 'landlord' });
    const other = await makeAuthedUser({ role: 'landlord' });
    const propertyId = await makeProperty(owner.user.id, { status: 'live' });
    const listingId = await makeListing(owner.user.id, { property_id: propertyId, status: 'live', unit_count: 2 });
    const [{ id: tenantId }] = await db('tenants').insert({
      landlord_id: owner.user.id, listing_id: listingId, name: 'Test Tenant', phone: '0700000001', monthly_rent: 8000,
    }).returning('id');
    expect(await landlordBillableUnits(db, owner.user.id)).toBe(2);

    expect((await request(app).post(`/api/properties/${propertyId}/archive`)
      .set('Authorization', `Bearer ${other.token}`)).status).toBe(403);
    expect((await request(app).post(`/api/properties/${propertyId}/archive`)
      .set('Authorization', `Bearer ${owner.token}`)).status).toBe(200);
    expect((await db('properties').where({ id: propertyId }).first()).status).toBe('archived');
    expect((await db('listings').where({ id: listingId }).first()).status).toBe('archived');
    expect(await landlordBillableUnits(db, owner.user.id)).toBe(0);
    expect((await request(app).get('/api/landlord/tenants').set('Authorization', `Bearer ${owner.token}`)).body
      .some(row => row.id === tenantId && row.status === 'active')).toBe(true);

    expect((await request(app).post(`/api/properties/${propertyId}/archive`)
      .set('Authorization', `Bearer ${owner.token}`)).status).toBe(409);
    expect((await request(app).put(`/api/properties/${propertyId}`)
      .set('Authorization', `Bearer ${owner.token}`).send({ title: 'New Title' })).status).toBe(409);
    expect((await request(app).post('/api/listings').set('Authorization', `Bearer ${owner.token}`).send({
      title: 'New Unit', type: 'rent', county: 'Nairobi', town: 'Westlands', price: 5000, property_id: propertyId,
    })).status).toBe(409);

    expect((await request(app).post(`/api/properties/${propertyId}/restore`)
      .set('Authorization', `Bearer ${owner.token}`)).status).toBe(200);
    expect((await db('properties').where({ id: propertyId }).first()).status).toBe('draft');
    // Restoring the property doesn't reach back into its already-archived
    // unit types -- each one is restored individually when the landlord is
    // ready to relist it.
    expect((await db('listings').where({ id: listingId }).first()).status).toBe('archived');
    expect((await request(app).post(`/api/properties/${propertyId}/restore`)
      .set('Authorization', `Bearer ${owner.token}`)).status).toBe(409);
  });

  it('lets the owner add a unit-type listing to their own property', async () => {
    const { user, token } = await makeAuthedUser({ role: 'landlord' });
    const propertyId = await makeProperty(user.id);
    const res = await request(app).post('/api/listings').set('Authorization', `Bearer ${token}`).send({
      title: 'Bedsitter', type: 'rent', county: 'Nairobi', town: 'Westlands', price: 8000,
      property_id: propertyId, unit_type: 'Bedsitter', unit_count: 5,
    });
    expect(res.status).toBe(201);
    const row = await db('listings').where({ id: res.body.id }).first();
    expect(row.property_id).toBe(propertyId);
    expect(row.unit_type).toBe('Bedsitter');
    expect(row.unit_count).toBe(5);
  });

  it('blocks adding a unit-type listing to a property owned by someone else', async () => {
    const owner = await makeAuthedUser({ role: 'landlord' });
    const attacker = await makeAuthedUser({ role: 'landlord' });
    const propertyId = await makeProperty(owner.user.id);
    const res = await request(app).post('/api/listings').set('Authorization', `Bearer ${attacker.token}`).send({
      title: 'Bedsitter', type: 'rent', county: 'Nairobi', town: 'Westlands', price: 8000, property_id: propertyId,
    });
    expect(res.status).toBe(403);
  });

  it('leaves property_id/unit_type/unit_count null for a plain standalone listing', async () => {
    const { token } = await makeAuthedUser({ role: 'landlord' });
    const res = await request(app).post('/api/listings').set('Authorization', `Bearer ${token}`).send({
      title: 'Standalone House', type: 'rent', county: 'Nairobi', town: 'Westlands', price: 30000,
    });
    expect(res.status).toBe(201);
    const row = await db('listings').where({ id: res.body.id }).first();
    expect(row.property_id).toBeNull();
    expect(row.unit_type).toBeNull();
    expect(row.unit_count).toBeNull();
  });
});

describe('GET /api/listings -- building_id filter and standalone listings stay unaffected', () => {
  it('a standalone listing (no property_id) still appears in plain search results', async () => {
    const { user } = await makeAuthedUser({ role: 'agent' });
    await makeListing(user.id, { status: 'live' });
    const res = await request(app).get('/api/listings');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].building_title).toBeNull(); // left join, no building
  });

  it('building_id filters to only that building\'s live unit-type listings', async () => {
    const { user } = await makeAuthedUser({ role: 'landlord' });
    const propertyId = await makeProperty(user.id, { title: 'Greenview', status: 'live' });
    await makeListing(user.id, { property_id: propertyId, unit_type: 'Bedsitter', status: 'live' });
    await makeListing(user.id, { status: 'live' }); // unrelated standalone listing

    const res = await request(app).get(`/api/listings?building_id=${propertyId}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].building_title).toBe('Greenview');
  });
});

describe('GET /api/listings -- zoning filter (Land & Plots page)', () => {
  it('zoning filters to only listings with that exact Land Use/Zoning value', async () => {
    const { user } = await makeAuthedUser({ role: 'agent' });
    await makeListing(user.id, { type: 'land', zoning: 'Residential' });
    await makeListing(user.id, { type: 'land', zoning: 'Agricultural' });

    const res = await request(app).get('/api/listings?type=land&zoning=Residential');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].zoning).toBe('Residential');
  });

  it('with no zoning filter, listings of every zoning value come back', async () => {
    const { user } = await makeAuthedUser({ role: 'agent' });
    await makeListing(user.id, { type: 'land', zoning: 'Residential' });
    await makeListing(user.id, { type: 'land', zoning: 'Commercial' });

    const res = await request(app).get('/api/listings?type=land');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(2);
  });
});

// The Add a Stay form now shows the host which Stays category their listing
// will appear under (pre-picked from the county by this same derivation) and
// lets them correct it, so a valid category sent by the client is honoured
// and an unknown one is rejected (tests/listing-form-filters.test.js). With
// none sent, the county derivation below still applies unchanged.
describe('POST /api/listings -- stay_vibe defaults to the county derivation, and only a valid category can override it', () => {
  it('derives stay_vibe from county for a stay listing', async () => {
    const { token } = await makeAuthedUser({ role: 'host' });
    const res = await request(app).post('/api/listings').set('Authorization', `Bearer ${token}`)
      .send({ title: 'Diani Beach House', type: 'stay', county: 'Kwale', town: 'Diani', price: 8000, nightly_rate: 8000 });
    expect(res.status).toBe(201);
    const row = await db('listings').where({ id: res.body.id }).first();
    expect(row.stay_vibe).toBe('beachfront');
  });

  it('honours a valid host-picked stay_vibe over the county default', async () => {
    const { token } = await makeAuthedUser({ role: 'host' });
    const res = await request(app).post('/api/listings').set('Authorization', `Bearer ${token}`)
      .send({ title: 'Shimba Hills Lodge', type: 'stay', county: 'Kwale', town: 'Kwale Town', price: 8000, stay_vibe: 'mountain' });
    expect(res.status).toBe(201);
    const row = await db('listings').where({ id: res.body.id }).first();
    expect(row.stay_vibe).toBe('mountain');
  });

  it('rejects a stay_vibe no Stays filter pill uses, instead of storing it', async () => {
    const { token } = await makeAuthedUser({ role: 'host' });
    const res = await request(app).post('/api/listings').set('Authorization', `Bearer ${token}`)
      .send({ title: 'Spoofed Vibe', type: 'stay', county: 'Kwale', town: 'Diani', price: 8000, stay_vibe: 'luxury-paradise' });
    expect(res.status).toBe(400);
  });

  it('leaves stay_vibe null for a non-stay listing even in a vibe-mapped county', async () => {
    const { token } = await makeAuthedUser({ role: 'agent' });
    const res = await request(app).post('/api/listings').set('Authorization', `Bearer ${token}`)
      .send({ title: 'Mombasa Apartment', type: 'rent', county: 'Mombasa', town: 'Nyali', price: 40000 });
    expect(res.status).toBe(201);
    const row = await db('listings').where({ id: res.body.id }).first();
    expect(row.stay_vibe).toBeNull();
  });
});

describe('GET /api/listings -- stay_vibe filter (Browse Stays mood pills)', () => {
  it('stay_vibe filters to only listings with that exact derived vibe', async () => {
    const { user } = await makeAuthedUser({ role: 'host' });
    await makeListing(user.id, { type: 'stay', county: 'Mombasa', stay_vibe: 'beachfront' });
    await makeListing(user.id, { type: 'stay', county: 'Narok', stay_vibe: 'safari' });

    const res = await request(app).get('/api/listings?type=stay&stay_vibe=beachfront');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].stay_vibe).toBe('beachfront');
  });

  it('with no stay_vibe filter, stays of every vibe come back', async () => {
    const { user } = await makeAuthedUser({ role: 'host' });
    await makeListing(user.id, { type: 'stay', county: 'Mombasa', stay_vibe: 'beachfront' });
    await makeListing(user.id, { type: 'stay', county: 'Narok', stay_vibe: 'safari' });

    const res = await request(app).get('/api/listings?type=stay');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(2);
  });
});

describe('GET /api/listings -- property_type, verified and off_plan filters (Properties page)', () => {
  it('property_type filters to only listings with that exact value', async () => {
    const { user } = await makeAuthedUser({ role: 'agent' });
    await makeListing(user.id, { type: 'buy', property_type: 'Apartment' });
    await makeListing(user.id, { type: 'buy', property_type: 'Villa' });

    const res = await request(app).get('/api/listings?type=buy&property_type=Apartment');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].property_type).toBe('Apartment');
  });

  it('verified=true filters to only verified listings', async () => {
    const { user } = await makeAuthedUser({ role: 'agent' });
    await makeListing(user.id, { type: 'buy', verified: true });
    await makeListing(user.id, { type: 'buy', verified: false });

    const res = await request(app).get('/api/listings?type=buy&verified=true');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].verified).toBe(true);
  });

  it('off_plan=true filters to only off-plan listings', async () => {
    const { user } = await makeAuthedUser({ role: 'agent' });
    await makeListing(user.id, { type: 'buy', off_plan: true });
    await makeListing(user.id, { type: 'buy', off_plan: false });

    const res = await request(app).get('/api/listings?type=buy&off_plan=true');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].off_plan).toBe(true);
  });
});

describe('POST /api/listings -- property_type and off_plan are actually stored', () => {
  it('stores property_type when creating a buy listing', async () => {
    const { token } = await makeAuthedUser({ role: 'agent' });
    const res = await request(app).post('/api/listings').set('Authorization', `Bearer ${token}`)
      .send({ title: 'Garden Villa', type: 'buy', county: 'Nairobi', town: 'Karen', price: 20000000, property_type: 'Villa' });
    expect(res.status).toBe(201);
    const row = await db('listings').where({ id: res.body.id }).first();
    expect(row.property_type).toBe('Villa');
  });

  it('stores off_plan=true for a buy listing that opts in', async () => {
    const { token } = await makeAuthedUser({ role: 'agent' });
    const res = await request(app).post('/api/listings').set('Authorization', `Bearer ${token}`)
      .send({ title: 'New Development', type: 'buy', county: 'Nairobi', town: 'Karen', price: 20000000, off_plan: true });
    expect(res.status).toBe(201);
    const row = await db('listings').where({ id: res.body.id }).first();
    expect(row.off_plan).toBe(true);
  });

  it('ignores off_plan for a non-buy listing type -- the concept only applies to for-sale', async () => {
    const { token } = await makeAuthedUser({ role: 'landlord' });
    const res = await request(app).post('/api/listings').set('Authorization', `Bearer ${token}`)
      .send({ title: 'Rental Unit', type: 'rent', county: 'Nairobi', town: 'Karen', price: 50000, off_plan: true });
    expect(res.status).toBe(201);
    const row = await db('listings').where({ id: res.body.id }).first();
    expect(row.off_plan).toBe(false);
  });
});
