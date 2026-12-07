// Permanent tenant payment codes. Every money case goes through the real admin
// verification route, which is what triggers automatic matching.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { initExtendedDB } from '../server/db.js';
import { makeAuthedUser } from './helpers/auth.js';
import { cleanRentCode, rentCodeKey } from '../server/rentCodes.js';

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

const DAY = 24 * 60 * 60 * 1000;
let receiptSeq = 0;

async function setup() {
  const landlord = await makeAuthedUser({ role: 'landlord' });
  const admin = await makeAuthedUser({ role: 'admin' });
  const [{ id: listingId }] = await db('listings').insert({
    title: 'Block A', slug: `block-a-${Date.now()}`, type: 'rent', county: 'Nairobi', town: 'Westlands',
    price: 8000, agent_id: landlord.user.id, status: 'live', unit_count: 1,
  }).returning('id');
  await db('landlord_mpesa_accounts').insert({
    landlord_id: landlord.user.id, shortcode: '123456', encrypted_consumer_key: '{}', encrypted_consumer_secret: '{}',
    registration_status: 'registered', verification_state: 'verified', auto_allocate_enabled: true,
  });
  const auth = { Authorization: `Bearer ${landlord.token}` };
  const addTenant = (fields = {}) => request(app).post('/api/landlord/tenants').set(auth)
    .send({ listing_id: listingId, name: 'John', phone: '0700000000', monthly_rent: 8000, unit_label: 'B4', ...fields });
  const owe = async (tenantId, period, amount = 8000) => {
    const [{ id }] = await db('rent_payments').insert({
      tenant_id: tenantId, landlord_id: landlord.user.id, amount, period, due_date: `${period}-05`,
      payment_reference: `RPT${tenantId}${period.slice(5)}`,
    }).returning('id');
    return id;
  };
  const pay = async (typed, amount, extra = {}) => {
    receiptSeq += 1;
    const [{ id }] = await db('landlord_mpesa_receipts').insert({
      landlord_id: landlord.user.id, shortcode: '123456', receipt_number: `CODE${receiptSeq}`, amount,
      bill_ref_raw: typed, bill_ref_normalized: typed.toUpperCase(),
      status: 'review', verification_state: 'unverified', ...extra,
    }).returning('id');
    const res = await request(app).post(`/api/landlord/mpesa/admin/receipts/${id}/verify`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ evidence: 'Checked on the statement', confirmed_amount: amount });
    expect(res.status).toBe(200);
    return db('landlord_mpesa_receipts').where({ id }).first();
  };
  const paidTo = async rentId => {
    const row = await db('landlord_receipt_allocations').where({ rent_payment_id: rentId }).sum('amount as total').first();
    return Number(row.total || 0);
  };
  return { landlord, auth, addTenant, owe, pay, paidTo };
}

describe('payment code format', () => {
  it('treats spacing, dashes and letter case as the same code', () => {
    expect(['b4', 'B 4', 'B-4', ' b-4 '].map(rentCodeKey)).toEqual(['B4', 'B4', 'B4', 'B4']);
    expect(cleanRentCode(' a-b4 ')).toMatchObject({ ok: true, code: 'A-B4', key: 'AB4' });
  });

  it('rejects codes that are empty, too long, oddly spelled or look like a month code', () => {
    for (const bad of ['', '---', 'ABCDEFGHIJKLM', 'B4!', 'RP1A']) expect(cleanRentCode(bad).ok).toBe(false);
  });
});

describe('giving tenants a code', () => {
  it('uses the house number, and leaves a clash blank instead of renaming it', async () => {
    const { addTenant } = await setup();
    expect((await addTenant()).body.rent_code).toBe('B4');
    expect((await addTenant({ name: 'Mary', unit_label: 'b 4' })).body.rent_code).toBeNull();
  });

  it('refuses a code another current tenant holds, on add and on edit', async () => {
    const { addTenant, auth } = await setup();
    await addTenant();
    expect((await addTenant({ name: 'Mary', unit_label: 'C1', rent_code: 'b-4' })).status).toBe(409);
    const mary = (await addTenant({ name: 'Mary', unit_label: 'C1' })).body.id;
    expect((await request(app).put(`/api/landlord/tenants/${mary}`).set(auth).send({ rent_code: 'B4' })).status).toBe(409);
    expect((await request(app).put(`/api/landlord/tenants/${mary}`).set(auth).send({ rent_code: 'A-C1' })).status).toBe(200);
  });

  it("does not let one landlord's codes block another's", async () => {
    const first = await setup();
    await first.addTenant();
    const other = await makeAuthedUser({ role: 'landlord' });
    const [{ id }] = await db('listings').insert({
      title: 'Other', slug: `other-${Date.now()}`, type: 'rent', county: 'Nairobi', town: 'Kilimani',
      price: 8000, agent_id: other.user.id, status: 'live', unit_count: 1,
    }).returning('id');
    const res = await request(app).post('/api/landlord/tenants').set('Authorization', `Bearer ${other.token}`)
      .send({ listing_id: id, name: 'Zed', phone: '0700000001', monthly_rent: 8000, unit_label: 'B4' });
    expect(res.body.rent_code).toBe('B4');
  });
});

describe('matching a payment by code', () => {
  it('clears the oldest month first and carries the rest to the next', async () => {
    const { addTenant, owe, pay, paidTo } = await setup();
    const john = (await addTenant()).body.id;
    const november = await owe(john, '2026-11');
    const october = await owe(john, '2026-10');

    const receipt = await pay('b 4', 10000);
    expect(receipt.status).toBe('allocated');
    expect(await paidTo(october)).toBe(8000);
    expect(await paidTo(november)).toBe(2000);
    expect((await db('rent_payments').where({ id: october }).first()).status).toBe('paid');
    expect((await db('rent_payments').where({ id: november }).first()).status).not.toBe('paid');
  });

  it('leaves money beyond what is owed for the landlord', async () => {
    const { addTenant, owe, pay, paidTo } = await setup();
    const john = (await addTenant()).body.id;
    const october = await owe(john, '2026-10');

    const receipt = await pay('B4', 12000);
    expect(receipt).toMatchObject({ status: 'partially_allocated', review_reason: 'excess_unallocated_balance' });
    expect(await paidTo(october)).toBe(8000);
  });

  it('only finishes what is still owed on a part-paid month', async () => {
    const { addTenant, owe, pay, paidTo } = await setup();
    const john = (await addTenant()).body.id;
    const october = await owe(john, '2026-10');
    const november = await owe(john, '2026-11');
    await pay('B4', 3000);
    await pay('B4', 8000);
    expect(await paidTo(october)).toBe(8000);
    expect(await paidTo(november)).toBe(3000);
  });

  it('still lets a single month code pay that exact month, not the oldest', async () => {
    const { addTenant, owe, pay, paidTo } = await setup();
    const john = (await addTenant()).body.id;
    const october = await owe(john, '2026-10');
    const november = await owe(john, '2026-11');
    await pay(`RPT${john}11`, 8000);
    expect(await paidTo(november)).toBe(8000);
    expect(await paidTo(october)).toBe(0);
  });

  it('holds a payment when nothing is owed', async () => {
    const { addTenant, pay } = await setup();
    await addTenant();
    expect(await pay('B4', 8000)).toMatchObject({ status: 'review', review_reason: 'no_unpaid_rent' });
  });

  it('holds a payment when the code matches nobody', async () => {
    const { addTenant, owe, pay } = await setup();
    await owe((await addTenant()).body.id, '2026-10');
    expect(await pay('Z9', 8000)).toMatchObject({ status: 'review', review_reason: 'no_exact_invoice_reference' });
  });
});

describe('never crediting the wrong person', () => {
  it('holds a payment when two current tenants could both mean that house', async () => {
    const { addTenant, owe, pay, paidTo } = await setup();
    const john = (await addTenant()).body.id;
    await addTenant({ name: 'Mary', rent_code: 'C-B4' });
    const johnRent = await owe(john, '2026-10');

    expect(await pay('B4', 8000)).toMatchObject({ status: 'review', review_reason: 'shared_house_code' });
    expect(await paidTo(johnRent)).toBe(0);
  });

  it('holds a payment when a tenant kept their code but another now lives in that house', async () => {
    const { addTenant, owe, pay, auth } = await setup();
    const john = (await addTenant()).body.id;
    await request(app).put(`/api/landlord/tenants/${john}`).set(auth).send({ unit_label: 'C7' });
    await addTenant({ name: 'Mary' });
    await owe(john, '2026-10');
    expect(await pay('B4', 8000)).toMatchObject({ review_reason: 'shared_house_code' });
  });

  it('holds payments for 30 days after the house changes tenant, then matches again', async () => {
    const { addTenant, owe, pay, paidTo, auth } = await setup();
    const john = (await addTenant()).body.id;
    await request(app).delete(`/api/landlord/tenants/${john}`).set(auth);
    const mary = (await addTenant({ name: 'Mary' })).body;
    expect(mary.rent_code).toBe('B4');
    const maryRent = await owe(mary.id, '2026-12');

    expect(await pay('B4', 8000)).toMatchObject({ status: 'review', review_reason: 'recent_tenant_change' });
    expect(await paidTo(maryRent)).toBe(0);

    await db('rent_code_releases').update({ released_at: new Date(Date.now() - 31 * DAY) });
    expect((await pay('B4', 8000)).status).toBe('allocated');
    expect(await paidTo(maryRent)).toBe(8000);
  });

  it('judges the 30 days from when the money was paid, not when it was checked', async () => {
    const { addTenant, owe, pay, auth } = await setup();
    const john = (await addTenant()).body.id;
    await request(app).delete(`/api/landlord/tenants/${john}`).set(auth);
    await db('rent_code_releases').update({ released_at: new Date(Date.now() - 40 * DAY) });
    await owe((await addTenant({ name: 'Mary' })).body.id, '2026-12');

    const paidBeforeTheMove = { trans_time: new Date(Date.now() - 45 * DAY) };
    expect(await pay('B4', 8000, paidBeforeTheMove)).toMatchObject({ review_reason: 'recent_tenant_change' });
  });

  it('does not hold a tenant whose own code was re-saved', async () => {
    const { addTenant, owe, pay, auth } = await setup();
    const john = (await addTenant()).body.id;
    await request(app).put(`/api/landlord/tenants/${john}`).set(auth).send({ rent_code: 'A-B4' });
    await request(app).put(`/api/landlord/tenants/${john}`).set(auth).send({ rent_code: 'B4' });
    await owe(john, '2026-10');
    expect((await pay('B4', 8000)).status).toBe('allocated');
  });

  it('does nothing automatically when the landlord has automatic matching off', async () => {
    const { addTenant, owe, pay, paidTo, landlord } = await setup();
    const rent = await owe((await addTenant()).body.id, '2026-10');
    await db('landlord_mpesa_accounts').where({ landlord_id: landlord.user.id }).update({ auto_allocate_enabled: false });
    await pay('B4', 8000);
    expect(await paidTo(rent)).toBe(0);
  });
});

describe('first start after the upgrade, with tenants already on file', () => {
  it('codes only the current tenants whose house is theirs alone, and remembers recent move-outs', async () => {
    await db.raw('ALTER TABLE tenants DROP COLUMN rent_code, DROP COLUMN rent_code_key');
    const add = async (unit_label, extra = {}) => (await db('tenants').insert({
      landlord_id: 1, listing_id: 1, name: unit_label, phone: '0700000000', monthly_rent: 8000, unit_label, ...extra,
    }).returning('id'))[0].id;
    const alone = await add('c1');
    const shared = [await add('B4'), await add('b-4')];
    const otherLandlord = await add('B4', { landlord_id: 2 });
    const gone = await add('D2', { status: 'ended' });

    await initExtendedDB();
    await initExtendedDB();

    const codes = Object.fromEntries((await db('tenants').select('id', 'rent_code')).map(row => [row.id, row.rent_code]));
    expect(codes[alone]).toBe('C1');
    expect(shared.map(id => codes[id])).toEqual([null, null]);
    expect(codes[otherLandlord]).toBe('B4');
    expect(codes[gone]).toBeNull();
    expect(await db('rent_code_releases').select('tenant_id', 'code_key')).toEqual([{ tenant_id: gone, code_key: 'D2' }]);
  });
});
