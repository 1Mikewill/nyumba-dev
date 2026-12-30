// Rent paid into a landlord's own bank account (Equity through Jenga, KCB
// through Buni), told to OMARI by the bank. The notices here follow third-party
// descriptions of each bank's format, so these prove OMARI's handling of them,
// not what either bank really sends.
import crypto from 'node:crypto';
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';
import { processQueuedPaybillReceipts } from '../server/routes/mpesa-c2b.js';
import { initExtendedDB } from '../server/db.js';
import { parseEquityNotice, parseKcbNotice, kcbSignatureOk } from '../server/bankNotices.js';

const FLAGS = ['JENGA_LANDLORD_ENABLED', 'KCB_LANDLORD_ENABLED', 'KCB_IPN_PUBLIC_KEY'];
const saved = Object.fromEntries(FLAGS.map(name => [name, process.env[name]]));
beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => {
  process.env.JENGA_LANDLORD_ENABLED = 'true';
  process.env.KCB_LANDLORD_ENABLED = 'true';
  delete process.env.KCB_IPN_PUBLIC_KEY;
  await truncateAll();
});
afterAll(() => {
  for (const [name, value] of Object.entries(saved)) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
});

// One notice per bank, in the shape third parties describe.
const equityNotice = ({ code = 'B4', amount = 8000, reference = 'TXN100', status = 'SUCCESS', currency } = {}) => ({
  callbackType: 'IPN',
  customer: { name: 'Jane Tenant', mobileNumber: '254708374149', reference: '' },
  transaction: { date: '2026-12-15T08:00:00Z', reference, paymentMode: 'MPESA', amount, billNumber: code, status, ...(currency ? { currency } : {}) },
  bank: { reference: 'BNK1', transactionType: 'C' },
});
const kcbNotice = ({ code = 'B4', amount = 8000, reference = 'KCB100', currency = 'KES' } = {}) => ({
  transactionReference: reference, requestId: 'req-1', channelCode: '1', timestamp: '2026-12-15T08:00:00Z',
  transactionAmount: amount, currency, customerReference: code, customerName: 'Jane Tenant',
  customerMobileNumber: '254708374149', narration: 'Rent', creditAccountIdentifier: '1234567890',
});
const NOTICES = { equity: equityNotice, kcb: kcbNotice };

async function setup(provider) {
  const landlord = await makeAuthedUser({ role: 'landlord' });
  const admin = await makeAuthedUser({ role: 'admin', owner: true });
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

  const set = await request(app).post(`/api/landlord/bank/${provider}/account`).set(auth).send({});
  const key = set.body.account.url.split('/').pop();
  const path = `${provider === 'kcb' ? '/api/kcb' : '/api/jenga'}/ipn/${key}`;
  // Equity signs in with the username and password it was given; KCB with a signature, if set.
  const send = (body, { password = set.body.password, signature, address = path } = {}) => {
    const req = request(app).post(address);
    if (provider === 'equity') req.auth(set.body.account.username, password);
    if (signature) req.set('Signature', signature);
    return req.set('Content-Type', 'application/json').send(typeof body === 'string' ? body : JSON.stringify(body));
  };
  const verifyAccount = () => request(app).post(`/api/landlord/bank/admin/accounts/${landlord.user.id}/${provider}/verify`)
    .set(adminAuth).send({ evidence: 'Seen on the bank statement' });
  const verifyReceipt = (id, amount) => request(app).post(`/api/landlord/mpesa/admin/receipts/${id}/verify`)
    .set(adminAuth).send({ evidence: 'Seen on the bank statement', confirmed_amount: amount });
  return { landlord, auth, adminAuth, set, key, path, send, verifyAccount, verifyReceipt, rentId, notice: NOTICES[provider] };
}

const receipts = () => db('landlord_mpesa_receipts').orderBy('id');
const rentStatus = rentId => db('rent_payments').where({ id: rentId }).first().then(row => row.status);

describe('reading a notice', () => {
  it('Equity: takes the reference, amount and typed code from a successful incoming payment', () => {
    expect(parseEquityNotice(JSON.stringify(equityNotice()))).toMatchObject({ reference: 'TXN100', amount: 8000, codes: ['B4'], phone: '••••4149' });
  });

  it('Equity: ignores failed payments, money going out and things that are not payments', () => {
    for (const bad of [
      equityNotice({ status: 'FAILED' }),
      { ...equityNotice(), bank: { transactionType: 'D' } },
      { ...equityNotice(), callbackType: 'REFUND' },
      equityNotice({ amount: 0 }),
      { ...equityNotice({ reference: '' }), bank: { transactionType: 'C' } },
      { hello: 'world' },
    ]) expect(parseEquityNotice(JSON.stringify(bad))).toBeNull();
    expect(parseEquityNotice('')).toBeNull();
  });

  it('KCB: reads the flat account notice, trying the typed reference before the narration', () => {
    expect(parseKcbNotice(JSON.stringify(kcbNotice()))).toMatchObject({
      reference: 'KCB100', amount: 8000, currency: 'KES', phone: '••••4149', codes: ['B4', 'Rent'],
    });
  });

  it('KCB: reads the same fields nested under requestPayload, and the till callback shape', () => {
    const nested = { requestPayload: { additionalData: { notificationData: kcbNotice({ reference: 'NEST1' }) } } };
    expect(parseKcbNotice(JSON.stringify(nested))).toMatchObject({ reference: 'NEST1', amount: 8000 });
    const till = { Body: { stkCallback: { CheckoutRequestID: 'ws_1', ResultCode: 0, CallbackMetadata: { Item: [
      { Name: 'Amount', Value: 500 }, { Name: 'MpesaReceiptNumber', Value: 'TILL123' }, { Name: 'PhoneNumber', Value: 254708374149 }, { Name: 'TransactionDate', Value: 20261215080000 },
    ] } } } };
    expect(parseKcbNotice(JSON.stringify(till))).toMatchObject({ reference: 'TILL123', amount: 500, codes: [], currency: 'KES' });
  });

  it('KCB: ignores a failed till payment, a zero amount and things that are not payments', () => {
    expect(parseKcbNotice(JSON.stringify({ Body: { stkCallback: { CheckoutRequestID: 'x', ResultCode: 1032 } } }))).toBeNull();
    expect(parseKcbNotice(JSON.stringify(kcbNotice({ amount: 0 })))).toBeNull();
    expect(parseKcbNotice(JSON.stringify({ hello: 'world' }))).toBeNull();
    expect(parseKcbNotice('not json')).toBeNull();
  });
});

describe.each(['equity', 'kcb'])('%s: setting up', provider => {
  it('gives the address once, keeps no bank keys, and never shows a stored password back', async () => {
    const { set, auth, key } = await setup(provider);
    expect(set.status).toBe(201);
    const row = await db('landlord_bank_accounts').where({ provider }).first();
    if (provider === 'equity') {
      expect(set.body.password.length).toBeGreaterThanOrEqual(20);
      expect(row.password_hash).not.toContain(set.body.password);
    } else {
      expect(set.body.password).toBeUndefined();
      expect(row.password_hash).toBeNull();
    }
    const again = await request(app).get('/api/landlord/bank/accounts').set(auth);
    const bank = again.body.banks.find(b => b.provider === provider);
    expect(bank.account.url.endsWith(key)).toBe(true);
    expect(JSON.stringify(again.body)).not.toContain(set.body.password || 'no-password');
    expect(JSON.stringify(again.body)).not.toContain(row.password_hash || 'no-hash');
  });

  it('stays hidden and closed until switched on', async () => {
    const { auth, send } = await setup(provider);
    delete process.env[provider === 'kcb' ? 'KCB_LANDLORD_ENABLED' : 'JENGA_LANDLORD_ENABLED'];
    const list = await request(app).get('/api/landlord/bank/accounts').set(auth);
    expect(list.body.banks.map(b => b.provider)).not.toContain(provider);
    expect((await request(app).post(`/api/landlord/bank/${provider}/account`).set(auth).send({})).status).toBe(404);
    expect((await send(NOTICES[provider]())).status).toBe(404);
    expect(await receipts()).toHaveLength(0);
  });

  it('is for landlords only, and only an admin can verify', async () => {
    const { auth, landlord } = await setup(provider);
    const buyer = await makeAuthedUser({ role: 'buyer' });
    expect((await request(app).get('/api/landlord/bank/accounts').set('Authorization', `Bearer ${buyer.token}`)).status).toBe(403);
    expect((await request(app).post(`/api/landlord/bank/admin/accounts/${landlord.user.id}/${provider}/verify`)
      .set(auth).send({ evidence: 'I checked it myself' })).status).toBe(403);
  });
});

describe.each(['equity', 'kcb'])('%s: a notice arriving', provider => {
  it("waits for an admin like a Paybill payment, then pays the tenant's rent", async () => {
    const { send, notice, verifyAccount, verifyReceipt, auth, rentId } = await setup(provider);
    expect((await verifyAccount()).status).toBe(200);
    expect((await request(app).post(`/api/landlord/bank/${provider}/account/auto-allocate`).set(auth).send({ enabled: true })).status).toBe(200);

    expect((await send(notice())).status).toBe(200);
    await processQueuedPaybillReceipts();
    let [receipt] = await receipts();
    expect(receipt).toMatchObject({ shortcode: provider.toUpperCase(), bill_ref_raw: 'B4', verification_state: 'unverified', status: 'review', phone_masked: '••••4149' });
    expect(Number(receipt.amount)).toBe(8000);
    expect(await rentStatus(rentId)).not.toBe('paid'); // nothing is paid on the notice alone

    expect((await verifyReceipt(receipt.id, 8000)).status).toBe(200);
    [receipt] = await receipts();
    expect(receipt.status).toBe('allocated');
    expect(await rentStatus(rentId)).toBe('paid');
  });

  it('leaves it for the landlord to match when automatic matching is off', async () => {
    const { send, notice, verifyReceipt, auth, rentId } = await setup(provider);
    await send(notice());
    const [{ id }] = await receipts();
    await verifyReceipt(id, 8000);
    expect(await rentStatus(rentId)).not.toBe('paid');
    const manual = await request(app).post(`/api/landlord/mpesa/receipts/${id}/allocate`).set(auth).send({ rent_payment_id: rentId, amount: 8000 });
    expect(manual.status).toBe(200);
    expect(await rentStatus(rentId)).toBe('paid');
  });

  it('counts once when sent twice, and flags a changed amount', async () => {
    const { send, notice } = await setup(provider);
    await send(notice());
    await send(notice());
    expect(await receipts()).toHaveLength(1);
    await send(notice({ amount: 80000 }));
    const [receipt] = await receipts();
    expect(Number(receipt.amount)).toBe(8000);
    expect(receipt).toMatchObject({ status: 'review', review_reason: 'conflicting_duplicate_receipt' });
  });

  it('holds money that is not in shillings', async () => {
    const { send, notice } = await setup(provider);
    await send(notice({ currency: 'USD' }));
    expect((await receipts())[0]).toMatchObject({ status: 'review', review_reason: 'not_in_shillings' });
  });

  it('keeps a notice it does not understand, without creating a payment', async () => {
    const { send } = await setup(provider);
    expect((await send({ something: 'else' })).status).toBe(200);
    expect(await receipts()).toHaveLength(0);
    expect((await db('bank_notices').where({ source: provider === 'kcb' ? 'kcb' : 'jenga' }).first()).body).toContain('something');
  });

  it('stops accepting once turned off', async () => {
    const { send, notice, auth } = await setup(provider);
    await request(app).delete(`/api/landlord/bank/${provider}/account`).set(auth);
    expect((await send(notice())).status).toBe(401);
  });

  it('is refused the M-Pesa prompt for rent once the account is checked', async () => {
    const { auth, verifyAccount, rentId } = await setup(provider);
    await verifyAccount();
    const res = await request(app).post('/api/mpesa/stk').set(auth).send({ source_table: 'rent_payments', source_id: rentId });
    expect(res.status).toBe(409);
    expect(res.body.error).toContain(provider === 'kcb' ? 'KCB' : 'Equity');
  });
});

describe('Equity sign-in', () => {
  it('refuses a wrong password or an unknown address, and records no payment', async () => {
    const { send, notice, set } = await setup('equity');
    expect((await send(notice(), { password: 'not-the-password-at-all' })).status).toBe(401);
    expect((await request(app).post('/api/jenga/ipn/no-such-address').auth(set.body.account.username, set.body.password).send(notice())).status).toBe(401);
    expect(await receipts()).toHaveLength(0);
  });

  it('finds the code even when it is not in the first field', async () => {
    const { send } = await setup('equity');
    const body = equityNotice({ code: 'INV-0009' });
    body.customer.reference = 'b 4';
    await send(body);
    expect((await receipts())[0].bill_ref_raw).toBe('b 4');
  });
});

describe('KCB notices', () => {
  it('answers in the shape KCB expects, and refuses an unknown address', async () => {
    const { send, notice } = await setup('kcb');
    const ok = await send(notice());
    expect(ok.body).toEqual({ transactionID: 'KCB100', statusCode: 0, statusMessage: 'Received' });
    const unknown = await request(app).post('/api/kcb/ipn/no-such-address').send(notice());
    expect(unknown.status).toBe(401);
    expect(unknown.body.statusCode).toBe(1);
    expect(await receipts()).toHaveLength(1);
  });

  it('finds the code in the narration when the reference field is empty', async () => {
    const { send } = await setup('kcb');
    const body = kcbNotice({ code: '' });
    body.narration = 'RENT FOR B4';
    await send(body);
    expect((await receipts())[0].bill_ref_raw).toBe('B4');
  });

  it('checks the signature once KCB\'s public key is set, and refuses anything else', async () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    process.env.KCB_IPN_PUBLIC_KEY = publicKey.export({ type: 'spki', format: 'pem' }).replace(/\n/g, '\\n');
    const { send, notice } = await setup('kcb');
    const raw = JSON.stringify(notice());
    const signature = crypto.sign('RSA-SHA256', Buffer.from(raw), privateKey).toString('base64');

    expect((await send(raw, { signature })).status).toBe(200);
    expect((await send(raw)).status).toBe(401);
    expect((await send(raw, { signature: 'bm90LWEtc2lnbmF0dXJl' })).status).toBe(401);
    expect((await send(JSON.stringify(notice({ amount: 1 })), { signature })).status).toBe(401); // body changed after signing
    expect(await receipts()).toHaveLength(1);
    expect((await db('bank_notices').where({ source: 'kcb', accepted: false })).every(row => row.body === null)).toBe(true);
  });

  it('accepts unsigned notices only while no key is set', () => {
    expect(kcbSignatureOk('{}', undefined)).toBe(true);
    process.env.KCB_IPN_PUBLIC_KEY = 'not a key';
    expect(kcbSignatureOk('{}', 'AAAA')).toBe(false);
  });
});

describe('both banks together', () => {
  it('lets one landlord use both, and a check on one does not unlock automatic matching on the other', async () => {
    const eq = await setup('equity');
    await request(app).post('/api/landlord/bank/kcb/account').set(eq.auth).send({});
    const list = await request(app).get('/api/landlord/bank/accounts').set(eq.auth);
    expect(list.body.banks.map(b => b.provider).sort()).toEqual(['equity', 'kcb']);

    await eq.verifyAccount();
    const kcbOn = await request(app).post('/api/landlord/bank/kcb/account/auto-allocate').set(eq.auth).send({ enabled: true });
    expect(kcbOn.status).toBe(409);
  });
});

describe('upgrading a database that had the Equity-only table', () => {
  it('keeps the account and its login, as an Equity one', async () => {
    const landlord = await makeAuthedUser({ role: 'landlord' });
    await db.raw('DROP TABLE landlord_bank_accounts CASCADE');
    await db.raw(`CREATE TABLE landlord_equity_accounts (
      id serial PRIMARY KEY,
      landlord_id integer NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      public_key varchar(255) NOT NULL UNIQUE, username varchar(255) NOT NULL, password_hash varchar(255) NOT NULL,
      auto_allocate_enabled boolean NOT NULL DEFAULT false, verification_state varchar(255) NOT NULL DEFAULT 'unverified',
      verification_admin_id integer, verification_note text, last_notice_at timestamptz,
      created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now())`);
    await db('landlord_equity_accounts').insert({ landlord_id: landlord.user.id, public_key: 'oldkey', username: 'omari-old', password_hash: 'x' });

    await initExtendedDB();

    const [row] = await db('landlord_bank_accounts');
    expect(row).toMatchObject({ landlord_id: landlord.user.id, provider: 'equity', public_key: 'oldkey', username: 'omari-old' });
    // KCB can now be added beside it.
    await db('landlord_bank_accounts').insert({ landlord_id: landlord.user.id, provider: 'kcb', public_key: 'kcbkey' });
    expect(await db('landlord_bank_accounts')).toHaveLength(2);
  });
});
