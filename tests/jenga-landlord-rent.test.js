// Rent paid into a landlord's own Equity account, told to OMARI by Jenga. The
// notices here follow a third-party description of Jenga's format, so these
// prove OMARI's handling of it, not what Equity really sends.
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';
import { processQueuedPaybillReceipts } from '../server/routes/mpesa-c2b.js';
import { parseEquityNotice } from '../server/jengaNotices.js';

const saved = process.env.JENGA_LANDLORD_ENABLED;
beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { process.env.JENGA_LANDLORD_ENABLED = 'true'; await truncateAll(); });
afterAll(() => { if (saved === undefined) delete process.env.JENGA_LANDLORD_ENABLED; else process.env.JENGA_LANDLORD_ENABLED = saved; });

const notice = ({ code = 'B4', amount = 8000, reference = 'TXN100', status = 'SUCCESS', currency } = {}) => ({
  callbackType: 'IPN',
  customer: { name: 'Jane Tenant', mobileNumber: '254708374149', reference: '' },
  transaction: { date: '2026-12-15T08:00:00Z', reference, paymentMode: 'MPESA', amount, billNumber: code, status, ...(currency ? { currency } : {}) },
  bank: { reference: 'BNK1', transactionType: 'C' },
});

async function setup() {
  const landlord = await makeAuthedUser({ role: 'landlord' });
  const admin = await makeAuthedUser({ role: 'admin' });
  const auth = { Authorization: `Bearer ${landlord.token}` };
  const adminAuth = { Authorization: `Bearer ${admin.token}` };
  const [{ id: listingId }] = await db('listings').insert({
    title: 'Block A', slug: `block-a-${Date.now()}`, type: 'rent', county: 'Nairobi', town: 'Westlands',
    price: 8000, agent_id: landlord.user.id, status: 'live', unit_count: 1,
  }).returning('id');
  const tenant = (await request(app).post('/api/landlord/tenants').set(auth)
    .send({ listing_id: listingId, name: 'John', phone: '0700000000', monthly_rent: 8000, unit_label: 'B4' })).body;
  const [{ id: rentId }] = await db('rent_payments').insert({
    tenant_id: tenant.id, landlord_id: landlord.user.id, amount: 8000, period: '2026-12', due_date: '2026-12-05',
    payment_reference: `RPT${tenant.id}12`,
  }).returning('id');
  const created = await request(app).post('/api/landlord/equity/account').set(auth).send({});
  const key = created.body.account.url.split('/').pop();
  const send = (body, password = created.body.password) =>
    request(app).post(`/api/jenga/ipn/${key}`).auth(created.body.account.username, password).send(body);
  const verifyAccount = () => request(app).post(`/api/landlord/equity/admin/accounts/${landlord.user.id}/verify`)
    .set(adminAuth).send({ evidence: 'Seen on the bank statement' });
  const verifyReceipt = (id, amount) => request(app).post(`/api/landlord/mpesa/admin/receipts/${id}/verify`)
    .set(adminAuth).send({ evidence: 'Seen on the bank statement', confirmed_amount: amount });
  return { landlord, auth, adminAuth, created, key, send, verifyAccount, verifyReceipt, rentId };
}

const receipts = () => db('landlord_mpesa_receipts').orderBy('id');

describe('reading a notice', () => {
  it('takes the reference, amount and typed code from a successful incoming payment', () => {
    expect(parseEquityNotice(JSON.stringify(notice()))).toMatchObject({
      reference: 'TXN100', amount: 8000, codes: ['B4'], phone: '••••4149',
    });
  });

  it('ignores failed payments, money going out and things that are not payments', () => {
    for (const bad of [
      notice({ status: 'FAILED' }),
      { ...notice(), bank: { transactionType: 'D' } },
      { ...notice(), callbackType: 'REFUND' },
      notice({ amount: 0 }),
      { ...notice({ reference: '' }), bank: { transactionType: 'C' } },
      { hello: 'world' },
    ]) expect(parseEquityNotice(JSON.stringify(bad))).toBeNull();
    expect(parseEquityNotice('')).toBeNull();
  });
});

describe('setting up', () => {
  it('gives the address and password once, keeps only a digest, and asks for no bank keys', async () => {
    const { created, auth, key } = await setup();
    expect(created.status).toBe(201);
    expect(created.body.password.length).toBeGreaterThanOrEqual(20);
    const row = await db('landlord_equity_accounts').first();
    expect(row.password_hash).not.toContain(created.body.password);
    const again = await request(app).get('/api/landlord/equity/account').set(auth);
    expect(again.body.account.url.endsWith(key)).toBe(true);
    expect(JSON.stringify(again.body)).not.toContain(created.body.password);
    expect(JSON.stringify(again.body)).not.toContain(row.password_hash);
  });

  it('stays hidden and closed until switched on', async () => {
    const { auth, send } = await setup();
    delete process.env.JENGA_LANDLORD_ENABLED;
    expect((await request(app).get('/api/landlord/equity/account').set(auth)).body).toEqual({ enabled: false, account: null });
    expect((await request(app).post('/api/landlord/equity/account').set(auth).send({})).status).toBe(404);
    expect((await send(notice())).status).toBe(404);
    expect(await receipts()).toHaveLength(0);
  });

  it('is for landlords only, and only an admin can verify', async () => {
    const { auth, landlord } = await setup();
    const buyer = await makeAuthedUser({ role: 'buyer' });
    expect((await request(app).get('/api/landlord/equity/account').set('Authorization', `Bearer ${buyer.token}`)).status).toBe(403);
    expect((await request(app).post(`/api/landlord/equity/admin/accounts/${landlord.user.id}/verify`)
      .set(auth).send({ evidence: 'I checked it myself' })).status).toBe(403);
  });
});

describe('a notice arriving', () => {
  it('waits for an admin like a Paybill payment, then pays the tenant\'s rent', async () => {
    const { send, verifyAccount, verifyReceipt, auth, rentId } = await setup();
    expect((await verifyAccount()).status).toBe(200);
    expect((await request(app).post('/api/landlord/equity/account/auto-allocate').set(auth).send({ enabled: true })).status).toBe(200);

    expect((await send(notice())).status).toBe(200);
    await processQueuedPaybillReceipts();
    let [receipt] = await receipts();
    expect(receipt).toMatchObject({ shortcode: 'EQUITY', bill_ref_raw: 'B4', verification_state: 'unverified', status: 'review', phone_masked: '••••4149' });
    expect(Number(receipt.amount)).toBe(8000);
    // Nothing is paid on the notice alone.
    expect((await db('rent_payments').where({ id: rentId }).first()).status).not.toBe('paid');

    expect((await verifyReceipt(receipt.id, 8000)).status).toBe(200);
    [receipt] = await receipts();
    expect(receipt.status).toBe('allocated');
    expect((await db('rent_payments').where({ id: rentId }).first()).status).toBe('paid');
  });

  it('leaves it for the landlord to match when automatic matching is off', async () => {
    const { send, verifyReceipt, auth, rentId } = await setup();
    await send(notice());
    const [{ id }] = await receipts();
    await verifyReceipt(id, 8000);
    expect((await db('rent_payments').where({ id: rentId }).first()).status).not.toBe('paid');
    const manual = await request(app).post(`/api/landlord/mpesa/receipts/${id}/allocate`).set(auth).send({ rent_payment_id: rentId, amount: 8000 });
    expect(manual.status).toBe(200);
    expect((await db('rent_payments').where({ id: rentId }).first()).status).toBe('paid');
  });

  it('counts once when sent twice, and flags a changed amount', async () => {
    const { send } = await setup();
    await send(notice());
    await send(notice());
    expect(await receipts()).toHaveLength(1);
    await send(notice({ amount: 80000 }));
    const [receipt] = await receipts();
    expect(Number(receipt.amount)).toBe(8000);
    expect(receipt).toMatchObject({ status: 'review', review_reason: 'conflicting_duplicate_receipt' });
  });

  it('holds money that is not in shillings', async () => {
    const { send } = await setup();
    await send(notice({ currency: 'USD' }));
    expect((await receipts())[0]).toMatchObject({ status: 'review', review_reason: 'not_in_shillings' });
  });

  it('finds the code even when it is not in the first field', async () => {
    const { send } = await setup();
    const body = notice({ code: 'INV-0009' });
    body.customer.reference = 'b 4';
    await send(body);
    expect((await receipts())[0].bill_ref_raw).toBe('b 4');
  });

  it('refuses a wrong password or an unknown address, and records no payment', async () => {
    const { send, created } = await setup();
    expect((await send(notice(), 'not-the-password-at-all')).status).toBe(401);
    expect((await request(app).post('/api/jenga/ipn/no-such-address')
      .auth(created.body.account.username, created.body.password).send(notice())).status).toBe(401);
    expect(await receipts()).toHaveLength(0);
  });

  it('keeps a notice it does not understand, without creating a payment', async () => {
    const { send } = await setup();
    expect((await send({ something: 'else' })).status).toBe(200);
    expect(await receipts()).toHaveLength(0);
    expect((await db('bank_notices').first()).body).toContain('something');
  });

  it('stops accepting once turned off', async () => {
    const { send, auth } = await setup();
    await request(app).delete('/api/landlord/equity/account').set(auth);
    expect((await send(notice())).status).toBe(401);
  });
});

describe('collecting by M-Pesa prompt', () => {
  it('is refused for a landlord whose checked Equity account takes the rent', async () => {
    const { auth, verifyAccount, rentId } = await setup();
    await verifyAccount();
    const res = await request(app).post('/api/mpesa/stk').set(auth).send({ source_table: 'rent_payments', source_id: rentId });
    expect(res.status).toBe(409);
    expect(res.body.error).toContain('Equity');
  });
});
