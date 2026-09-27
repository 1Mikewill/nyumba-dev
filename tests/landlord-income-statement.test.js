import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';

// WI-35: a landlord had no way to produce anything resembling a P&L from this
// platform. GET /api/landlord/income-statement and its .csv sibling are
// modeled directly on GET /api/stays/ext/kra-report's shape and rigor (see
// tests/kra-tax-report.test.js) -- the same year-scoped
// { summary, monthly_breakdown } envelope -- plus a per_property split that
// report doesn't need (it rolls every stay listing into one number; a
// landlord genuinely wants to know which building is or isn't paying for
// itself).
//
// Two things make this genuinely different from the KRA report, not just a
// copy of it:
//   - rent_payments carries zero commission split (a landlord keeps 100% of
//     every rent payment), so income has no rate to derive -- gross is net.
//   - there is a real expense side (maintenance.cost, and the landlord's own
//     OMARI subscription premium) that the KRA report has no equivalent of.

const YEAR = 2026;

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

let seq = 0;

async function makeLandlord() {
  const { user, token } = await makeAuthedUser({ role: 'landlord' });
  return { landlord: user, token };
}

async function makeListing(ownerId, title) {
  seq += 1;
  const [{ id }] = await db('listings').insert({
    slug: `is-listing-${Date.now()}-${seq}`, title: title || `Rental ${seq}`, type: 'rent',
    county: 'Nairobi', town: 'Kilimani', price: 50000, agent_id: ownerId, status: 'live',
  }).returning('id');
  return id;
}

async function makeTenant(landlordId, listingId, overrides = {}) {
  seq += 1;
  const [{ id }] = await db('tenants').insert({
    landlord_id: landlordId, listing_id: listingId, name: `Tenant ${seq}`,
    phone: `07000000${String(seq).padStart(2, '0')}`, monthly_rent: 50000,
    status: 'active', ...overrides,
  }).returning('id');
  return id;
}

async function makeRentPayment(landlordId, tenantId, { amount, period, status = 'paid' }) {
  const [{ id }] = await db('rent_payments').insert({
    tenant_id: tenantId, landlord_id: landlordId, amount, due_date: `${period}-01`,
    period, status,
  }).returning('id');
  return id;
}

async function makeMaintenance(landlordId, listingId, { cost, createdAt } = {}) {
  seq += 1;
  const row = {
    landlord_id: landlordId, listing_id: listingId, title: `Repair ${seq}`,
    status: 'completed', cost: cost === undefined ? null : cost,
  };
  if (createdAt) row.created_at = createdAt;
  const [{ id }] = await db('maintenance').insert(row).returning('id');
  return id;
}

async function ensureSubscription(landlordId, amount = 1500) {
  const existing = await db('landlord_subscriptions').where({ landlord_id: landlordId }).first();
  if (existing) return existing.id;
  const [{ id }] = await db('landlord_subscriptions').insert({
    landlord_id: landlordId, amount, status: 'active',
  }).returning('id');
  return id;
}

async function makeSubscriptionCharge(landlordId, { amount = 1500, period, status = 'paid' }) {
  const subscriptionId = await ensureSubscription(landlordId, amount);
  const [{ id }] = await db('landlord_subscription_charges').insert({
    subscription_id: subscriptionId, landlord_id: landlordId, amount, period, status,
  }).returning('id');
  return id;
}

describe('landlord income statement -- role gate', () => {
  it('refuses an unauthenticated caller and a non-landlord', async () => {
    expect((await request(app).get(`/api/landlord/income-statement?year=${YEAR}`)).status).toBe(401);
    const { token } = await makeAuthedUser({ role: 'buyer' });
    expect((await request(app).get(`/api/landlord/income-statement?year=${YEAR}`)
      .set('Authorization', `Bearer ${token}`)).status).toBe(403);
  });
});

describe('GET /api/landlord/income-statement -- income side', () => {
  it('reports paid rent as income at its full amount -- no commission split, unlike a Stays booking', async () => {
    const { landlord, token } = await makeLandlord();
    const listingId = await makeListing(landlord.id);
    const tenantId = await makeTenant(landlord.id, listingId);
    await makeRentPayment(landlord.id, tenantId, { amount: 50000, period: `${YEAR}-03` });

    const res = await request(app).get(`/api/landlord/income-statement?year=${YEAR}`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.summary.income).toBe(50000);
    expect(res.body.summary.expenses).toBe(0);
    expect(res.body.summary.net).toBe(50000); // gross === net: rent is never cut
    expect(res.body.monthly_breakdown[`${YEAR}-03`].income).toBe(50000);
  });

  it('does not count a pending or overdue rent charge as income', async () => {
    const { landlord, token } = await makeLandlord();
    const listingId = await makeListing(landlord.id);
    const tenantId = await makeTenant(landlord.id, listingId);
    await makeRentPayment(landlord.id, tenantId, { amount: 50000, period: `${YEAR}-05`, status: 'pending' });
    await makeRentPayment(landlord.id, tenantId, { amount: 30000, period: `${YEAR}-06`, status: 'overdue' });

    const res = await request(app).get(`/api/landlord/income-statement?year=${YEAR}`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.summary.income).toBe(0);
  });
});

describe('GET /api/landlord/income-statement -- expense side', () => {
  it('sums a costed maintenance request as an expense, attributed to the month it was logged', async () => {
    const { landlord, token } = await makeLandlord();
    const listingId = await makeListing(landlord.id);
    await makeMaintenance(landlord.id, listingId, { cost: 12000, createdAt: `${YEAR}-06-15 10:00:00` });

    const res = await request(app).get(`/api/landlord/income-statement?year=${YEAR}`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.summary.maintenance_expense).toBe(12000);
    expect(res.body.summary.expenses).toBe(12000);
    expect(res.body.summary.net).toBe(-12000);
    expect(res.body.monthly_breakdown[`${YEAR}-06`].maintenance_expense).toBe(12000);
  });

  it('does not count a maintenance request with no cost recorded yet', async () => {
    const { landlord, token } = await makeLandlord();
    const listingId = await makeListing(landlord.id);
    await makeMaintenance(landlord.id, listingId); // cost left null, e.g. still open

    const res = await request(app).get(`/api/landlord/income-statement?year=${YEAR}`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.summary.maintenance_expense).toBe(0);
    expect(res.body.summary.expenses).toBe(0);
  });

  // maintenance.created_at is a TIMESTAMP WITHOUT TIME ZONE column (knex's
  // `t.timestamps(true, true)`), not a DATE column like bookings.check_in in
  // the KRA report -- but node-postgres parses both the same way (see
  // postgres-date: it only takes the UTC-offset branch when the source text
  // itself carries a timezone, which a bare `timestamp` column's text never
  // does), so the same local-getter fix applies here too. This pins the exact
  // boundary the KRA report's own test pins for check_in: a record stamped at
  // local midnight on the 1st must file under that month, not the one before.
  it('files a maintenance cost logged at local midnight on the 1st under that month, not the one before', async () => {
    const { landlord, token } = await makeLandlord();
    const listingId = await makeListing(landlord.id);
    await makeMaintenance(landlord.id, listingId, { cost: 5000, createdAt: `${YEAR}-03-01 00:15:00` });

    const res = await request(app).get(`/api/landlord/income-statement?year=${YEAR}`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.monthly_breakdown[`${YEAR}-03`].maintenance_expense).toBe(5000);
    expect(res.body.monthly_breakdown[`${YEAR}-02`].maintenance_expense).toBe(0);
  });

  it('surfaces the OMARI subscription premium as its own labeled line, not folded into maintenance', async () => {
    const { landlord, token } = await makeLandlord();
    const listingId = await makeListing(landlord.id);
    await makeMaintenance(landlord.id, listingId, { cost: 2000, createdAt: `${YEAR}-04-10 08:00:00` });
    await makeSubscriptionCharge(landlord.id, { amount: 1500, period: `${YEAR}-04` });

    const res = await request(app).get(`/api/landlord/income-statement?year=${YEAR}`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.summary.maintenance_expense).toBe(2000);
    expect(res.body.summary.subscription_expense).toBe(1500);
    expect(res.body.summary.expenses).toBe(3500);
    expect(res.body.monthly_breakdown[`${YEAR}-04`].subscription_expense).toBe(1500);
  });

  it('does not count a subscription charge that was never actually paid', async () => {
    const { landlord, token } = await makeLandlord();
    await makeSubscriptionCharge(landlord.id, { period: `${YEAR}-04`, status: 'pending' });

    const res = await request(app).get(`/api/landlord/income-statement?year=${YEAR}`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.summary.subscription_expense).toBe(0);
  });
});

describe('GET /api/landlord/income-statement -- per-property attribution', () => {
  it('attributes rent income (via tenants.listing_id) and maintenance cost to the right property', async () => {
    const { landlord, token } = await makeLandlord();
    const listingA = await makeListing(landlord.id, 'Kilimani Heights');
    const listingB = await makeListing(landlord.id, 'Westlands Court');
    const tenantA = await makeTenant(landlord.id, listingA);
    const tenantB = await makeTenant(landlord.id, listingB);
    await makeRentPayment(landlord.id, tenantA, { amount: 60000, period: `${YEAR}-02` });
    await makeRentPayment(landlord.id, tenantB, { amount: 40000, period: `${YEAR}-02` });
    await makeMaintenance(landlord.id, listingA, { cost: 10000, createdAt: `${YEAR}-02-05 09:00:00` });

    const res = await request(app).get(`/api/landlord/income-statement?year=${YEAR}`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    const byTitle = Object.fromEntries(res.body.per_property.map(p => [p.title, p]));
    expect(byTitle['Kilimani Heights'].income).toBe(60000);
    expect(byTitle['Kilimani Heights'].maintenance_expense).toBe(10000);
    expect(byTitle['Kilimani Heights'].net).toBe(50000);
    expect(byTitle['Westlands Court'].income).toBe(40000);
    expect(byTitle['Westlands Court'].maintenance_expense).toBe(0);
    expect(byTitle['Westlands Court'].net).toBe(40000);
  });

  it('excludes the subscription premium from every per-property row -- it is billed once per landlord, not per property', async () => {
    const { landlord, token } = await makeLandlord();
    const listingId = await makeListing(landlord.id, 'Only Property');
    const tenantId = await makeTenant(landlord.id, listingId);
    await makeRentPayment(landlord.id, tenantId, { amount: 50000, period: `${YEAR}-07` });
    await makeSubscriptionCharge(landlord.id, { amount: 1500, period: `${YEAR}-07` });

    const res = await request(app).get(`/api/landlord/income-statement?year=${YEAR}`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.per_property).toHaveLength(1);
    // The property's own net has nothing to do with the subscription charge...
    expect(res.body.per_property[0].net).toBe(50000);
    // ...while the landlord-level summary net does subtract it.
    expect(res.body.summary.net).toBe(50000 - 1500);
    expect(JSON.stringify(res.body.per_property)).not.toMatch(/1500/);
  });
});

describe('GET /api/landlord/income-statement -- isolation, scoping, empty state', () => {
  it("never includes another landlord's rent, maintenance or subscription", async () => {
    const { landlord: alice, token: aliceToken } = await makeLandlord();
    const { landlord: bob, token: bobToken } = await makeLandlord();
    const bobListing = await makeListing(bob.id, "Bob's Building");
    const bobTenant = await makeTenant(bob.id, bobListing);
    await makeRentPayment(bob.id, bobTenant, { amount: 999000, period: `${YEAR}-01` });
    await makeMaintenance(bob.id, bobListing, { cost: 88000, createdAt: `${YEAR}-01-10 10:00:00` });
    await makeSubscriptionCharge(bob.id, { amount: 7000, period: `${YEAR}-01` });

    const aliceListing = await makeListing(alice.id, "Alice's Building");
    const aliceTenant = await makeTenant(alice.id, aliceListing);
    await makeRentPayment(alice.id, aliceTenant, { amount: 20000, period: `${YEAR}-01` });

    const res = await request(app).get(`/api/landlord/income-statement?year=${YEAR}`)
      .set('Authorization', `Bearer ${aliceToken}`);
    expect(res.status).toBe(200);
    expect(res.body.summary.income).toBe(20000);
    expect(res.body.summary.maintenance_expense).toBe(0);
    expect(res.body.summary.subscription_expense).toBe(0);
    expect(res.body.per_property.map(p => p.title)).toEqual(["Alice's Building"]);
  });

  it('returns a clean, zeroed report for a landlord with nothing yet -- not an error', async () => {
    const { token } = await makeLandlord();
    const res = await request(app).get(`/api/landlord/income-statement?year=${YEAR}`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.summary).toEqual({ income: 0, maintenance_expense: 0, subscription_expense: 0, expenses: 0, net: 0 });
    expect(Object.keys(res.body.monthly_breakdown)).toHaveLength(12);
    expect(Object.values(res.body.monthly_breakdown).every(m =>
      m.income === 0 && m.maintenance_expense === 0 && m.subscription_expense === 0 && m.expenses === 0 && m.net === 0
    )).toBe(true);
    expect(res.body.per_property).toEqual([]);
  });

  it('scopes strictly to the requested year', async () => {
    const { landlord, token } = await makeLandlord();
    const listingId = await makeListing(landlord.id);
    const tenantId = await makeTenant(landlord.id, listingId);
    await makeRentPayment(landlord.id, tenantId, { amount: 50000, period: `${YEAR}-07` });
    await makeRentPayment(landlord.id, tenantId, { amount: 999000, period: `${YEAR - 1}-07` });
    await makeMaintenance(landlord.id, listingId, { cost: 5000, createdAt: `${YEAR}-07-01 00:00:00` });
    await makeMaintenance(landlord.id, listingId, { cost: 777000, createdAt: `${YEAR - 1}-12-31 23:59:59` });

    const res = await request(app).get(`/api/landlord/income-statement?year=${YEAR}`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.year).toBe(YEAR);
    expect(res.body.summary.income).toBe(50000);
    expect(res.body.summary.maintenance_expense).toBe(5000);
  });

  it('filters to a single property when property_id is given, and drops the subscription premium entirely (it has no per-property share)', async () => {
    const { landlord, token } = await makeLandlord();
    const listingA = await makeListing(landlord.id, 'Property A');
    const listingB = await makeListing(landlord.id, 'Property B');
    const tenantA = await makeTenant(landlord.id, listingA);
    const tenantB = await makeTenant(landlord.id, listingB);
    await makeRentPayment(landlord.id, tenantA, { amount: 60000, period: `${YEAR}-02` });
    await makeRentPayment(landlord.id, tenantB, { amount: 40000, period: `${YEAR}-02` });
    await makeSubscriptionCharge(landlord.id, { amount: 1500, period: `${YEAR}-02` });

    const res = await request(app).get(`/api/landlord/income-statement?year=${YEAR}&property_id=${listingA}`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.summary.income).toBe(60000);
    expect(res.body.summary.subscription_expense).toBe(0);
    expect(res.body.monthly_breakdown[`${YEAR}-02`].subscription_expense).toBe(0);
  });

  it("refuses a property_id the caller does not own", async () => {
    const { token: aliceToken } = await makeLandlord();
    const { landlord: bob } = await makeLandlord();
    const bobListing = await makeListing(bob.id);

    const res = await request(app).get(`/api/landlord/income-statement?year=${YEAR}&property_id=${bobListing}`)
      .set('Authorization', `Bearer ${aliceToken}`);
    expect(res.status).toBe(404);
  });

  it('rejects a malformed property_id rather than silently ignoring it', async () => {
    const { token } = await makeLandlord();
    const res = await request(app).get(`/api/landlord/income-statement?year=${YEAR}&property_id=not-a-number`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(400);
  });
});

describe('GET /api/landlord/income-statement.csv', () => {
  it('serves a real CSV with the right headers and totals', async () => {
    const { landlord, token } = await makeLandlord();
    const listingId = await makeListing(landlord.id, 'Riverside, Block B'); // comma on purpose
    const tenantId = await makeTenant(landlord.id, listingId);
    await makeRentPayment(landlord.id, tenantId, { amount: 50000, period: `${YEAR}-03` });
    await makeMaintenance(landlord.id, listingId, { cost: 8000, createdAt: `${YEAR}-03-10 12:00:00` });

    const res = await request(app).get(`/api/landlord/income-statement.csv?year=${YEAR}`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.headers['content-disposition']).toMatch(/attachment/);
    expect(res.headers['content-disposition']).toMatch(/\.csv/);

    const body = res.text;
    expect(body).toMatch(/Month,Income,Maintenance Expense,Subscription Expense,Total Expenses,Net/);
    expect(body).toMatch(/2026-03,50000,8000,0,8000,42000/);
    expect(body).toMatch(/TOTAL,50000,8000,0,8000,42000/);
    // A property title containing a comma must be quoted, not split the row.
    expect(body).toMatch(/"Riverside, Block B",50000,8000,42000/);
  });

  it("never leaks another landlord's figures into the CSV", async () => {
    const { landlord: alice, token: aliceToken } = await makeLandlord();
    const { landlord: bob } = await makeLandlord();
    const bobListing = await makeListing(bob.id, 'Bob Secret Property');
    const bobTenant = await makeTenant(bob.id, bobListing);
    await makeRentPayment(bob.id, bobTenant, { amount: 999000, period: `${YEAR}-01` });

    await makeListing(alice.id, 'Alice Property');

    const res = await request(app).get(`/api/landlord/income-statement.csv?year=${YEAR}`)
      .set('Authorization', `Bearer ${aliceToken}`);
    expect(res.status).toBe(200);
    expect(res.text).not.toMatch(/999000/);
    expect(res.text).not.toMatch(/Bob Secret Property/);
  });

  it('produces a clean zeroed CSV for a landlord with nothing yet', async () => {
    const { token } = await makeLandlord();
    const res = await request(app).get(`/api/landlord/income-statement.csv?year=${YEAR}`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.text).toMatch(/TOTAL,0,0,0,0,0/);
  });
});
