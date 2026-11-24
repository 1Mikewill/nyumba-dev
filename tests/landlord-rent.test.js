import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db, verifyTestDatabase } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';

// server/routes/landlord.js -- tenants, rent collection and the landlord
// overview -- had no integration coverage. Rent is real money owed by real
// tenants, and every route here is scoped by req.user.id, so the thing most
// worth pinning is that one landlord can never read or move another's rent.

beforeAll(async () => { await verifyTestDatabase(); await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

let seq = 0;
async function makeLandlord() {
  const { user, token } = await makeAuthedUser({ role: 'landlord' });
  return { landlord: user, token };
}

async function makeListing(ownerId, overrides = {}) {
  seq += 1;
  const [{ id }] = await db('listings').insert({
    slug: `ll-listing-${Date.now()}-${seq}`, title: `Rental ${seq}`, type: 'rent',
    county: 'Nairobi', town: 'Kilimani', price: 50000, agent_id: ownerId, status: 'live', ...overrides,
  }).returning('id');
  return id;
}

async function addTenant(token, listingId, overrides = {}) {
  seq += 1;
  return request(app).post('/api/landlord/tenants').set('Authorization', `Bearer ${token}`)
    .send({ listing_id: listingId, name: `Tenant ${seq}`, phone: `07110000${String(seq).padStart(2, '0')}`,
      monthly_rent: 50000, ...overrides });
}

describe('landlord routes -- role gate', () => {
  it('refuses an unauthenticated caller and a non-landlord', async () => {
    expect((await request(app).get('/api/landlord/tenants')).status).toBe(401);
    const { token } = await makeAuthedUser({ role: 'buyer' });
    expect((await request(app).get('/api/landlord/tenants').set('Authorization', `Bearer ${token}`)).status).toBe(403);
  });
});

describe('tenants', () => {
  it('adds a tenant only against a listing the landlord actually owns', async () => {
    const { landlord, token } = await makeLandlord();
    const { landlord: other } = await makeLandlord();
    const ownListing = await makeListing(landlord.id);
    const foreignListing = await makeListing(other.id);

    const ok = await addTenant(token, ownListing, { name: 'Real Tenant' });
    expect(ok.status).toBe(201);

    // Attaching a tenant to someone else's property would let a landlord
    // invent rent obligations against a building that isn't theirs.
    const bad = await addTenant(token, foreignListing, { name: 'Should Not Exist' });
    expect(bad.status).toBe(404);
    expect(await db('tenants').where({ name: 'Should Not Exist' }).first()).toBeFalsy();
  });

  it('requires the identifying fields', async () => {
    const { landlord, token } = await makeLandlord();
    const listingId = await makeListing(landlord.id);
    const res = await request(app).post('/api/landlord/tenants').set('Authorization', `Bearer ${token}`)
      .send({ listing_id: listingId, name: 'No Rent Given' });
    expect(res.status).toBe(400);
  });

  it("lists only the caller's own tenants", async () => {
    const { landlord: alice, token: aliceToken } = await makeLandlord();
    const { landlord: bob, token: bobToken } = await makeLandlord();
    await addTenant(aliceToken, await makeListing(alice.id), { name: 'Alice Tenant' });
    await addTenant(bobToken, await makeListing(bob.id), { name: 'Bob Tenant' });

    const res = await request(app).get('/api/landlord/tenants').set('Authorization', `Bearer ${aliceToken}`);
    expect(res.body.map(t => t.name)).toEqual(['Alice Tenant']);
  });

  it("cannot update or end another landlord's tenant", async () => {
    const { token: aliceToken } = await makeLandlord();
    const { landlord: bob, token: bobToken } = await makeLandlord();
    const { body } = await addTenant(bobToken, await makeListing(bob.id), { name: 'Bob Tenant' });

    expect((await request(app).put(`/api/landlord/tenants/${body.id}`)
      .set('Authorization', `Bearer ${aliceToken}`).send({ monthly_rent: 1 })).status).toBe(404);
    expect((await request(app).delete(`/api/landlord/tenants/${body.id}`)
      .set('Authorization', `Bearer ${aliceToken}`)).status).toBe(404);

    const row = await db('tenants').where({ id: body.id }).first();
    expect(Number(row.monthly_rent)).toBe(50000);
    expect(row.status).toBe('active');
  });

  it('ends a tenancy by status rather than deleting the row', async () => {
    const { landlord, token } = await makeLandlord();
    const { body } = await addTenant(token, await makeListing(landlord.id));

    const res = await request(app).delete(`/api/landlord/tenants/${body.id}`).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    // The row survives -- rent history must stay attributable to a real tenant.
    const row = await db('tenants').where({ id: body.id }).first();
    expect(row).toBeTruthy();
    expect(row.status).toBe('ended');
  });
});

describe('rent generation', () => {
  it('creates one charge per active tenant at their own rent', async () => {
    const { landlord, token } = await makeLandlord();
    const listingId = await makeListing(landlord.id);
    await addTenant(token, listingId, { name: 'A', monthly_rent: 50000 });
    await addTenant(token, listingId, { name: 'B', monthly_rent: 75000 });

    const res = await request(app).post('/api/landlord/rent/generate')
      .set('Authorization', `Bearer ${token}`).send({ period: '2026-07' });
    expect(res.status).toBe(201);
    expect(res.body.created).toBe(2);

    const charges = await db('rent_payments').where({ landlord_id: landlord.id }).orderBy('amount');
    expect(charges.map(c => Number(c.amount))).toEqual([50000, 75000]);
    expect(charges.every(c => c.status === 'pending')).toBe(true);
    expect(charges.every(c => c.period === '2026-07')).toBe(true);
    expect(charges.every(c => /^RP[A-Z0-9]+$/.test(c.payment_reference))).toBe(true);
  });

  it('is idempotent -- running it twice for the same period double-charges nobody', async () => {
    const { landlord, token } = await makeLandlord();
    await addTenant(token, await makeListing(landlord.id));

    const first = await request(app).post('/api/landlord/rent/generate')
      .set('Authorization', `Bearer ${token}`).send({ period: '2026-07' });
    const second = await request(app).post('/api/landlord/rent/generate')
      .set('Authorization', `Bearer ${token}`).send({ period: '2026-07' });

    expect(first.body.created).toBe(1);
    expect(second.body.created).toBe(0); // the whole point: a real tenant billed once
    expect(await db('rent_payments').count('id as n').first().then(r => Number(r.n))).toBe(1);
  });

  it('skips tenants whose tenancy has ended', async () => {
    const { landlord, token } = await makeLandlord();
    const listingId = await makeListing(landlord.id);
    const { body: staying } = await addTenant(token, listingId, { name: 'Staying' });
    const { body: leaving } = await addTenant(token, listingId, { name: 'Leaving' });
    await request(app).delete(`/api/landlord/tenants/${leaving.id}`).set('Authorization', `Bearer ${token}`);

    const res = await request(app).post('/api/landlord/rent/generate')
      .set('Authorization', `Bearer ${token}`).send({ period: '2026-08' });
    expect(res.body.created).toBe(1);
    const charge = await db('rent_payments').first();
    expect(charge.tenant_id).toBe(staying.id);
  });

  it('requires a period', async () => {
    const { token } = await makeLandlord();
    const res = await request(app).post('/api/landlord/rent/generate').set('Authorization', `Bearer ${token}`).send({});
    expect(res.status).toBe(400);
  });
});

describe('rent collection', () => {
  it('marks a charge paid and stamps the date', async () => {
    const { landlord, token } = await makeLandlord();
    await addTenant(token, await makeListing(landlord.id));
    await request(app).post('/api/landlord/rent/generate').set('Authorization', `Bearer ${token}`).send({ period: '2026-07' });
    const charge = await db('rent_payments').first();

    const res = await request(app).patch(`/api/landlord/rent/${charge.id}/paid`)
      .set('Authorization', `Bearer ${token}`).send({ mpesa_ref: 'CASH-RECEIPT-1' });
    expect(res.status).toBe(200);

    const updated = await db('rent_payments').where({ id: charge.id }).first();
    expect(updated.status).toBe('paid');
    expect(updated.paid_date).toBeTruthy();
    expect(updated.mpesa_ref).toBe('CASH-RECEIPT-1');
  });

  it("cannot mark another landlord's rent as paid", async () => {
    const { token: aliceToken } = await makeLandlord();
    const { landlord: bob, token: bobToken } = await makeLandlord();
    await addTenant(bobToken, await makeListing(bob.id));
    await request(app).post('/api/landlord/rent/generate').set('Authorization', `Bearer ${bobToken}`).send({ period: '2026-07' });
    const charge = await db('rent_payments').first();

    const res = await request(app).patch(`/api/landlord/rent/${charge.id}/paid`)
      .set('Authorization', `Bearer ${aliceToken}`).send({});
    expect(res.status).toBe(404);
    expect((await db('rent_payments').where({ id: charge.id }).first()).status).toBe('pending');
  });

  it("lists only the caller's rent, joined to the tenant it belongs to", async () => {
    const { landlord: alice, token: aliceToken } = await makeLandlord();
    const { landlord: bob, token: bobToken } = await makeLandlord();
    await addTenant(aliceToken, await makeListing(alice.id), { name: 'Alice Tenant', unit_label: 'A1' });
    await addTenant(bobToken, await makeListing(bob.id), { name: 'Bob Tenant' });
    await request(app).post('/api/landlord/rent/generate').set('Authorization', `Bearer ${aliceToken}`).send({ period: '2026-07' });
    await request(app).post('/api/landlord/rent/generate').set('Authorization', `Bearer ${bobToken}`).send({ period: '2026-07' });

    const res = await request(app).get('/api/landlord/rent').set('Authorization', `Bearer ${aliceToken}`);
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].tenant_name).toBe('Alice Tenant');
    expect(res.body[0].unit_label).toBe('A1');
  });

  it('returns Paybill allocations as partial invoice balances without exposing another landlord’s receipts', async () => {
    const { landlord, token } = await makeLandlord();
    const { landlord: other, token: otherToken } = await makeLandlord();
    const { body: tenant } = await addTenant(token, await makeListing(landlord.id), { monthly_rent: 20000 });
    const { body: otherTenant } = await addTenant(otherToken, await makeListing(other.id), { monthly_rent: 20000 });
    await request(app).post('/api/landlord/rent/generate').set('Authorization', `Bearer ${token}`).send({ period: '2026-07' });
    await request(app).post('/api/landlord/rent/generate').set('Authorization', `Bearer ${otherToken}`).send({ period: '2026-07' });
    const ownRent = await db('rent_payments').where({ tenant_id: tenant.id }).first();
    const foreignRent = await db('rent_payments').where({ tenant_id: otherTenant.id }).first();
    const [{ id: receiptId }] = await db('landlord_mpesa_receipts').insert({
      landlord_id: landlord.id, shortcode: '123456', receipt_number: 'PARTIAL123',
      amount: 8000, status: 'partially_allocated', verification_state: 'verified',
    }).returning('id');
    const [{ id: otherReceiptId }] = await db('landlord_mpesa_receipts').insert({
      landlord_id: other.id, shortcode: '654321', receipt_number: 'FOREIGN123',
      amount: 8000, status: 'partially_allocated', verification_state: 'verified',
    }).returning('id');
    await db('landlord_receipt_allocations').insert({
      receipt_id: receiptId, rent_payment_id: ownRent.id, landlord_id: landlord.id,
      amount: 5000, allocation_type: 'manual',
    });
    await db('landlord_receipt_allocations').insert({
      receipt_id: otherReceiptId, rent_payment_id: foreignRent.id, landlord_id: other.id,
      amount: 5000, allocation_type: 'manual',
    });

    const ownRentResponse = await request(app).get('/api/landlord/rent').set('Authorization', `Bearer ${token}`);
    expect(ownRentResponse.body).toHaveLength(1);
    expect(ownRentResponse.body[0]).toMatchObject({
      allocated_amount: 5000, remaining_balance: 15000, display_status: 'partial',
    });
    const otherReceipts = await request(app).get('/api/landlord/mpesa/receipts').set('Authorization', `Bearer ${otherToken}`);
    expect(otherReceipts.body.receipts.map(receipt => receipt.receipt_number)).toEqual(['FOREIGN123']);
    expect(otherReceipts.body.receipts.some(receipt => receipt.receipt_number === 'PARTIAL123')).toBe(false);
  });
});

describe('GET /api/landlord/overview', () => {
  it('reports this landlord\'s properties, occupancy, income and arrears', async () => {
    const { landlord, token } = await makeLandlord();
    const listingId = await makeListing(landlord.id);
    await addTenant(token, listingId, { name: 'Paying', monthly_rent: 50000 });
    await addTenant(token, listingId, { name: 'Owing', monthly_rent: 30000 });

    const period = new Date().toISOString().slice(0, 7);
    await request(app).post('/api/landlord/rent/generate').set('Authorization', `Bearer ${token}`).send({ period });
    const paid = await db('rent_payments').where({ amount: 50000 }).first();
    await request(app).patch(`/api/landlord/rent/${paid.id}/paid`).set('Authorization', `Bearer ${token}`).send({});

    const res = await request(app).get('/api/landlord/overview').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.total_properties).toBe(1);
    expect(res.body.occupied_units).toBe(2);
    expect(res.body.monthly_income).toBe(50000);   // only what was actually paid
    expect(res.body.outstanding).toBe(30000);      // the still-pending charge
  });

  it('returns zeroes rather than erroring for a landlord with nothing yet', async () => {
    const { token } = await makeLandlord();
    const res = await request(app).get('/api/landlord/overview').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      total_properties: 0, total_units: 0, occupied_units: 0, monthly_income: 0, outstanding: 0,
    });
    expect(res.body.income_trend).toEqual([]);
  });

  it('counts total_units from unit_count, not just a row per listing', async () => {
    const { landlord, token } = await makeLandlord();
    await makeListing(landlord.id); // standalone, no unit_count -> counts as 1
    await makeListing(landlord.id, { unit_type: 'Bedsitter', unit_count: 5 });
    await makeListing(landlord.id, { unit_type: 'Single Room', unit_count: 3 });

    const res = await request(app).get('/api/landlord/overview').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.total_properties).toBe(3); // row count, unchanged meaning
    expect(res.body.total_units).toBe(9);       // 1 + 5 + 3
  });

  it("never counts another landlord's income", async () => {
    const { landlord: alice, token: aliceToken } = await makeLandlord();
    const { landlord: bob, token: bobToken } = await makeLandlord();
    await addTenant(bobToken, await makeListing(bob.id), { monthly_rent: 999000 });
    const period = new Date().toISOString().slice(0, 7);
    await request(app).post('/api/landlord/rent/generate').set('Authorization', `Bearer ${bobToken}`).send({ period });
    const bobCharge = await db('rent_payments').where({ landlord_id: bob.id }).first();
    await request(app).patch(`/api/landlord/rent/${bobCharge.id}/paid`).set('Authorization', `Bearer ${bobToken}`).send({});

    const res = await request(app).get('/api/landlord/overview').set('Authorization', `Bearer ${aliceToken}`);
    expect(res.body.monthly_income).toBe(0);
    expect(res.body.outstanding).toBe(0);
  });
});
