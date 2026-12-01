import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest';
import request from 'supertest';

vi.mock('axios', () => ({
  default: {
    get: vi.fn(async () => ({ data: { access_token: 'test-access-token' } })),
    post: vi.fn(async () => ({ data: { ResponseCode: '0' } })),
  },
}));

import axios from 'axios';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db, verifyTestDatabase } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';
import { decryptSecret, encryptSecret, setKmsProvider } from '../server/mpesaCredentials.js';
import { processQueuedPaybillReceipts } from '../server/routes/mpesa-c2b.js';
import { initExtendedDB } from '../server/db.js';

let restoreKeyProvider;
let sequence = 0;
const masterKey = Buffer.alloc(32, 7);

beforeAll(async () => {
  process.env.PAYBILL_KMS_MASTER_KEY_ID = 'vitest-paybill-key';
  process.env.PAYBILL_PUBLIC_ORIGIN = 'https://omari.test';
  restoreKeyProvider = setKmsProvider({ getKey: async () => masterKey });
  await verifyTestDatabase();
  await ensureTestSchema();
});
beforeEach(async () => {
  await truncateAll();
  axios.get.mockClear();
  axios.post.mockClear();
});
afterAll(() => restoreKeyProvider?.());

async function landlordAndRent(amount = 20000) {
  const { user, token } = await makeAuthedUser({ role: 'landlord' });
  sequence += 1;
  const [{ id: listingId }] = await db('listings').insert({
    slug: `paybill-${Date.now()}-${sequence}`, title: 'Paybill Rental', type: 'rent',
    county: 'Nairobi', town: 'Kilimani', price: amount, agent_id: user.id, status: 'live',
  }).returning('id');
  const [{ id: tenantId }] = await db('tenants').insert({
    landlord_id: user.id, listing_id: listingId, name: 'Paybill Tenant',
    phone: '0712345678', monthly_rent: amount, unit_label: 'A1',
  }).returning('id');
  const [{ id: rentId }] = await db('rent_payments').insert({
    tenant_id: tenantId, landlord_id: user.id, amount, due_date: '2026-07-01',
    period: '2026-07', status: 'pending', payment_reference: `RPTEST${sequence}`,
  }).returning('id');
  return { landlord: user, token, rentId, paymentReference: `RPTEST${sequence}` };
}

async function insertAccount(landlordId, overrides = {}) {
  return db('landlord_mpesa_accounts').insert({
    landlord_id: landlordId,
    shortcode: '123456',
    encrypted_consumer_key: '{}',
    encrypted_consumer_secret: '{}',
    callback_secret: 'test-callback-secret',
    ...overrides,
  }).returning('*').then(rows => rows[0]);
}

describe('Paybill credential encryption', () => {
  it('encrypts credentials with an authenticated envelope and rejects tampering', async () => {
    const secret = 'consumer-secret-test-value';
    const envelope = await encryptSecret(secret);
    expect(JSON.stringify(envelope)).not.toContain(secret);
    expect(await decryptSecret(envelope)).toBe(secret);
    await expect(decryptSecret({ ...envelope, ciphertext: Buffer.from('tampered').toString('base64') }))
      .rejects.toThrow();
  });
});

describe('Paybill setup and callback ingestion', () => {
  it('stores encrypted credentials and registers both C2B callback URLs', async () => {
    const { landlord, token } = await landlordAndRent();
    const response = await request(app).post('/api/landlord/mpesa/account')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shortcode: '123456',
        consumer_key: 'consumer-key-test',
        consumer_secret: 'consumer-secret-test',
        account_type: 'paybill',
      });

    expect(response.status).toBe(201);
    expect(response.body.account).toMatchObject({ shortcode: '123456', account_type: 'paybill', registration_status: 'registered' });
    expect(JSON.stringify(response.body.account)).not.toContain('consumer-key-test');
    expect(JSON.stringify(response.body.account)).not.toContain('consumer-secret-test');
    const stored = await db('landlord_mpesa_accounts').where({ landlord_id: landlord.id }).first();
    expect(stored.encrypted_consumer_key).not.toContain('consumer-key-test');
    expect(stored.encrypted_consumer_secret).not.toContain('consumer-secret-test');
    const registration = axios.post.mock.calls.find(([url]) => url.includes('/c2b/v1/registerurl'));
    expect(registration[1].ShortCode).toBe('123456');
    // The secret in the path is what actually stops a forged callback (see
    // server/routes/mpesa-c2b.js) -- each account gets its own, so these
    // can no longer be the same fixed URL for every landlord.
    expect(registration[1].ConfirmationURL).toMatch(/^https:\/\/omari\.test\/api\/paybill\/confirm\/[0-9a-f]{48}$/);
    expect(registration[1].ValidationURL).toMatch(/^https:\/\/omari\.test\/api\/paybill\/validate\/[0-9a-f]{48}$/);
    const secretInUrl = registration[1].ConfirmationURL.split('/').pop();
    expect(stored.callback_secret).toBe(secretInUrl);
  });

  it('masks phone data and queues a legitimate, secret-authenticated receipt for review', async () => {
    const { landlord } = await landlordAndRent();
    const account = await insertAccount(landlord.id);
    const callback = {
      BusinessShortCode: '123456', TransID: 'QWERTY123', TransAmount: 12000,
      BillRefNumber: 'RPTEST1', MSISDN: '254712345678', TransTime: '20260701091530',
    };

    expect((await request(app).post(`/api/paybill/confirm/${account.callback_secret}`).send(callback)).status).toBe(200);
    await processQueuedPaybillReceipts();
    const receipt = await db('landlord_mpesa_receipts').where({ receipt_number: 'QWERTY123' }).first();
    expect(Number(receipt.amount)).toBe(12000);
    expect(receipt.status).toBe('review');
    expect(receipt.review_reason).toBe('awaiting_admin_verification');
    expect(receipt.phone_masked).toBe('••••5678');
    expect(receipt.raw_payload_sanitized.MSISDN).toBe('••••5678');
    expect(JSON.stringify(receipt.raw_payload_sanitized)).not.toContain('254712345678');
  });

  it('flags a second callback for the same receipt number for review when its details differ, instead of silently keeping whichever arrived first', async () => {
    // This is the exact shape a forged "actually my payment was bigger"
    // callback would take: the real one and a fake one both claiming the
    // same receipt number (a tenant gets the real one by SMS the instant
    // they pay). Before this fix, onConflict(...).ignore() always kept
    // whichever arrived first, real or not, with no sign anything was
    // ever disputed.
    const { landlord } = await landlordAndRent();
    const account = await insertAccount(landlord.id);
    const callback = {
      BusinessShortCode: '123456', TransID: 'RACE123', TransAmount: 12000,
      BillRefNumber: 'RPTEST1', MSISDN: '254712345678', TransTime: '20260701091530',
    };

    await request(app).post(`/api/paybill/confirm/${account.callback_secret}`).send(callback);
    await request(app).post(`/api/paybill/confirm/${account.callback_secret}`).send({ ...callback, TransAmount: 99999 });

    const receipt = await db('landlord_mpesa_receipts').where({ receipt_number: 'RACE123' }).first();
    expect(Number(receipt.amount)).toBe(12000); // the first-stored amount is kept, not overwritten
    expect(receipt.status).toBe('review');
    expect(receipt.review_reason).toBe('conflicting_duplicate_receipt');
  });

  it('leaves a genuine repeat (identical details) untouched, not flagged', async () => {
    const { landlord } = await landlordAndRent();
    const account = await insertAccount(landlord.id);
    const callback = {
      BusinessShortCode: '123456', TransID: 'RETRY123', TransAmount: 12000,
      BillRefNumber: 'RPTEST1', MSISDN: '254712345678', TransTime: '20260701091530',
    };

    await request(app).post(`/api/paybill/confirm/${account.callback_secret}`).send(callback);
    await request(app).post(`/api/paybill/confirm/${account.callback_secret}`).send(callback); // Safaricom-style retry

    const receipt = await db('landlord_mpesa_receipts').where({ receipt_number: 'RETRY123' }).first();
    expect(receipt.status).toBe('received');
    expect(receipt.review_reason).toBeNull();
  });

  it('silently rejects a callback with no matching account/secret pair instead of storing it', async () => {
    const callback = {
      BusinessShortCode: '654321', TransID: 'UNKNOWN123', TransAmount: 1000,
      BillRefNumber: 'RP1', MSISDN: '254712345678',
    };
    // No account exists for this shortcode at all -- any secret is wrong.
    const receivedNoAccount = await request(app).post('/api/paybill/confirm/whatever-secret').send(callback);
    expect(receivedNoAccount.status).toBe(200); // same shape as a malformed payload -- nothing to signal to an attacker
    expect(await db('landlord_mpesa_receipts').where({ receipt_number: 'UNKNOWN123' }).first()).toBeFalsy();

    // A real account exists, but the secret in the path is wrong.
    const { landlord } = await landlordAndRent();
    const account = await insertAccount(landlord.id);
    const wrongSecret = await request(app).post('/api/paybill/confirm/not-the-real-secret')
      .send({ ...callback, BusinessShortCode: account.shortcode, TransID: 'WRONGSECRET1' });
    expect(wrongSecret.status).toBe(200);
    expect(await db('landlord_mpesa_receipts').where({ receipt_number: 'WRONGSECRET1' }).first()).toBeFalsy();

    expect((await request(app).post(`/api/paybill/validate/${account.callback_secret}`).send({})).body.ResultCode).toBe(0);
  });
});

describe('Paybill receipt verification and allocation', () => {
  it('requires statement evidence and auto-allocates only an exact reference after account verification', async () => {
    const { landlord, paymentReference } = await landlordAndRent(15000);
    const { user: admin, token: adminToken } = await makeAuthedUser({ role: 'admin' });
    await insertAccount(landlord.id, { auto_allocate_enabled: true, verification_state: 'verified' });
    const [{ id: receiptId }] = await db('landlord_mpesa_receipts').insert({
      landlord_id: landlord.id, shortcode: '123456', receipt_number: 'MATCH123',
      amount: 15000, bill_ref_raw: paymentReference, bill_ref_normalized: paymentReference,
      status: 'review', verification_state: 'unverified', review_reason: 'awaiting_admin_verification',
    }).returning('id');

    const missingEvidence = await request(app).post(`/api/landlord/mpesa/admin/receipts/${receiptId}/verify`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ evidence: 'short', confirmed_amount: 15000 });
    expect(missingEvidence.status).toBe(400);

    const missingAmount = await request(app).post(`/api/landlord/mpesa/admin/receipts/${receiptId}/verify`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ evidence: 'Matched against landlord statement dated 2026-07-01' });
    expect(missingAmount.status).toBe(400);

    const wrongAmount = await request(app).post(`/api/landlord/mpesa/admin/receipts/${receiptId}/verify`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ evidence: 'Matched against landlord statement dated 2026-07-01', confirmed_amount: 99999 });
    expect(wrongAmount.status).toBe(409);
    expect(await db('landlord_receipt_allocations').where({ receipt_id: receiptId }).first()).toBeFalsy();

    const verified = await request(app).post(`/api/landlord/mpesa/admin/receipts/${receiptId}/verify`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ evidence: 'Matched against landlord statement dated 2026-07-01', confirmed_amount: 15000 });
    expect(verified.status).toBe(200);
    const allocation = await db('landlord_receipt_allocations').where({ receipt_id: receiptId }).first();
    expect(Number(allocation.amount)).toBe(15000);
    expect(allocation.allocated_by).toBe(admin.id);
    expect((await db('rent_payments').where({ landlord_id: landlord.id }).first()).status).toBe('paid');
  });

  it.each([0, 4000])('keeps overpayment unallocated after a prior allocation of %i', async (previousAmount) => {
    const { landlord, token, rentId, paymentReference } = await landlordAndRent(15000);
    const { token: adminToken } = await makeAuthedUser({ role: 'admin' });
    await insertAccount(landlord.id, { auto_allocate_enabled: true, verification_state: 'verified' });
    if (previousAmount) {
      const [{ id }] = await db('landlord_mpesa_receipts').insert({
        landlord_id: landlord.id, shortcode: '123456', receipt_number: 'PREVIOUS123',
        amount: previousAmount, status: 'review', verification_state: 'verified',
      }).returning('id');
      const allocated = await request(app).post(`/api/landlord/mpesa/receipts/${id}/allocate`)
        .set('Authorization', `Bearer ${token}`)
        .send({ rent_payment_id: rentId, amount: previousAmount });
      expect(allocated.status).toBe(200);
    }
    const [{ id: receiptId }] = await db('landlord_mpesa_receipts').insert({
      landlord_id: landlord.id, shortcode: '123456', receipt_number: 'OVERPAY123',
      amount: 20000, bill_ref_raw: paymentReference, bill_ref_normalized: paymentReference,
      status: 'review', verification_state: 'unverified', review_reason: 'awaiting_admin_verification',
    }).returning('id');

    const verified = await request(app).post(`/api/landlord/mpesa/admin/receipts/${receiptId}/verify`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ evidence: 'Matched against landlord statement dated 2026-07-01', confirmed_amount: 20000 });
    expect(verified.status).toBe(200);
    const receipt = await db('landlord_mpesa_receipts').where({ id: receiptId }).first();
    expect(receipt).toMatchObject({
      verification_state: 'verified', status: 'partially_allocated', review_reason: 'excess_unallocated_balance',
    });
    const allocation = await db('landlord_receipt_allocations').where({ receipt_id: receiptId }).first();
    expect(Number(allocation.amount)).toBe(15000 - previousAmount);
    expect((await db('rent_payments').where({ id: rentId }).first()).status).toBe('paid');
    const listed = await request(app).get('/api/landlord/mpesa/receipts').set('Authorization', `Bearer ${token}`);
    expect(listed.body.receipts.find(row => row.id === receiptId)).toMatchObject({
      allocated_amount: 15000 - previousAmount, unallocated_amount: 5000 + previousAmount,
    });
  });

  it('enforces landlord isolation, verification before allocation, and partial balance limits', async () => {
    const { landlord, token, rentId } = await landlordAndRent(20000);
    const { token: otherToken } = await makeAuthedUser({ role: 'landlord' });
    const [{ id: receiptId }] = await db('landlord_mpesa_receipts').insert({
      landlord_id: landlord.id, shortcode: '123456', receipt_number: 'PARTIAL456',
      amount: 10000, status: 'review', verification_state: 'verified',
    }).returning('id');

    const hidden = await request(app).get('/api/landlord/mpesa/receipts').set('Authorization', `Bearer ${otherToken}`);
    expect(hidden.body.receipts).toEqual([]);
    const unverifiedReceipt = await db('landlord_mpesa_receipts').where({ id: receiptId }).update({ verification_state: 'unverified' });
    expect(unverifiedReceipt).toBe(1);
    const notVerified = await request(app).post(`/api/landlord/mpesa/receipts/${receiptId}/allocate`)
      .set('Authorization', `Bearer ${token}`)
      .send({ rent_payment_id: rentId, amount: 5000 });
    expect(notVerified.status).toBe(409);

    await db('landlord_mpesa_receipts').where({ id: receiptId }).update({ verification_state: 'verified' });
    const partial = await request(app).post(`/api/landlord/mpesa/receipts/${receiptId}/allocate`)
      .set('Authorization', `Bearer ${token}`)
      .send({ rent_payment_id: rentId, amount: 5000 });
    expect(partial.status).toBe(200);
    const overInvoiceBalance = await request(app).post(`/api/landlord/mpesa/receipts/${receiptId}/allocate`)
      .set('Authorization', `Bearer ${token}`)
      .send({ rent_payment_id: rentId, amount: 16000 });
    expect(overInvoiceBalance.status).toBe(409);

    const rent = await request(app).get('/api/landlord/rent').set('Authorization', `Bearer ${token}`);
    expect(rent.body[0]).toMatchObject({
      allocated_amount: 5000, remaining_balance: 15000, display_status: 'partial',
    });
    const stk = await request(app).post('/api/mpesa/stk')
      .set('Authorization', `Bearer ${token}`)
      .send({ source_table: 'rent_payments', source_id: rentId });
    expect(stk.status).toBe(409);
    const markedPaid = await request(app).patch(`/api/landlord/rent/${rentId}/paid`)
      .set('Authorization', `Bearer ${token}`)
      .send({ mpesa_ref: 'CASH-RECEIPT-1' });
    expect(markedPaid.status).toBe(409);
    const forbidden = await request(app).post(`/api/landlord/mpesa/receipts/${receiptId}/allocate`)
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ rent_payment_id: rentId, amount: 1000 });
    expect(forbidden.status).toBe(404);
    expect((await db('ledger_transactions').count('id as count').first()).count).toBe('0');
  });
});

describe('callback_secret migration backfill', () => {
  it('backfills a secret and resets registration_status for a pre-existing account with none', async () => {
    const { landlord } = await landlordAndRent();
    // Simulates a row from before this column existed -- insertAccount's
    // own default always sets one, so this bypasses it on purpose.
    const [{ id }] = await db('landlord_mpesa_accounts').insert({
      landlord_id: landlord.id, shortcode: '999999',
      encrypted_consumer_key: '{}', encrypted_consumer_secret: '{}',
      callback_secret: null, registration_status: 'registered', registered_at: new Date(),
    }).returning('id');

    await initExtendedDB(); // idempotent -- re-running it is what the migration actually is

    const row = await db('landlord_mpesa_accounts').where({ id }).first();
    expect(row.callback_secret).toBeTruthy();
    expect(row.callback_secret).toHaveLength(48);
    expect(row.registration_status).toBe('pending');
    expect(row.registered_at).toBeNull();
  });

  it('leaves an account that already has a secret untouched', async () => {
    const { landlord } = await landlordAndRent();
    const account = await insertAccount(landlord.id, { registration_status: 'registered', registered_at: new Date() });

    await initExtendedDB();

    const row = await db('landlord_mpesa_accounts').where({ id: account.id }).first();
    expect(row.callback_secret).toBe(account.callback_secret);
    expect(row.registration_status).toBe('registered'); // untouched -- it already had a real secret
  });
});
