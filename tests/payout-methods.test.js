import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import request from 'supertest';

// Payout details (owner request 2026-12-15): a user saves where withdrawals
// go -- an M-Pesa number (B2C), a Paybill with an account number, or a Till
// (both B2B). Changing them needs the account password and holds every
// withdrawal for an admin for 48 hours; the withdrawal request itself still
// never names a destination.

process.env.PAYOUTS_ENABLED = 'true';
process.env.LEDGER_PAYOUT_APPROVAL_THRESHOLD_KES = '10000';

vi.mock('../server/mpesaB2C.js', () => ({
  initiateB2C: vi.fn(async () => ({ ConversationID: 'AG_b2c', OriginatorConversationID: 'orig_b2c', ResponseCode: '0' })),
}));
vi.mock('../server/mpesaB2B.js', () => ({
  B2B_ACCOUNT_REFERENCE_MAX: 13,
  initiateB2B: vi.fn(async () => ({ ConversationID: 'AG_b2b', OriginatorConversationID: 'orig_b2b', ResponseCode: '0' })),
}));

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');
const { postLedgerTransaction } = await import('../server/ledger.js');
const mpesaB2C = await import('../server/mpesaB2C.js');
const mpesaB2B = await import('../server/mpesaB2B.js');
const { parsePayoutMethod, describeDestination } = await import('../server/payoutMethods.js');
const { payoutDestinationText } = await import('../src/js/admin-payouts.js');

const PASSWORD = 'Omari9!Falcon2'; // tests/helpers/auth.js sets every test user's password to this

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => {
  await truncateAll();
  mpesaB2C.initiateB2C.mockClear();
  mpesaB2B.initiateB2B.mockClear();
  delete process.env.PAYOUTS_B2B_ENABLED;
});
afterEach(() => { delete process.env.PAYOUTS_B2B_ENABLED; });

let seedCounter = 0;
async function fund(userId, amount) {
  seedCounter += 1;
  await postLedgerTransaction(db, {
    type: 'commission', sourceTable: 'test_seed', sourceId: seedCounter, amount,
    entries: [
      { ownerType: 'mpesa_suspense', ownerId: null, direction: 'debit', amount },
      { ownerType: 'user', ownerId: userId, direction: 'credit', amount },
    ],
  });
}

const auth = token => ({ Authorization: `Bearer ${token}` });
const save = (token, body) => request(app).put('/api/payouts/method').set(auth(token)).send(body);
const withdraw = (token, amount, extra = {}) => request(app).post('/api/payouts').set(auth(token)).send({ amount, ...extra });

async function endHold(userId) {
  await db('payout_methods').where({ user_id: userId }).update({ changed_at: new Date(Date.now() - 49 * 3600 * 1000) });
}

describe('parsePayoutMethod', () => {
  it('accepts the three kinds and normalises them', () => {
    expect(parsePayoutMethod({ method: 'mpesa', phone: '0712 345 678' })).toMatchObject({ method: 'mpesa', phone: '254712345678', business_number: null });
    expect(parsePayoutMethod({ method: 'paybill', business_number: '247 247', account_number: '0123456789' }))
      .toMatchObject({ method: 'paybill', business_number: '247247', account_number: '0123456789', phone: null });
    expect(parsePayoutMethod({ method: 'till', business_number: '123456', account_number: 'ignored' }))
      .toMatchObject({ method: 'till', business_number: '123456', account_number: null });
  });

  it('refuses what Safaricom would refuse', () => {
    for (const bad of [
      {}, { method: 'bank' },
      { method: 'mpesa', phone: '12345' },
      { method: 'paybill', business_number: '12', account_number: 'A1' },
      { method: 'paybill', business_number: '247247' },
      { method: 'paybill', business_number: '247247', account_number: '12345678901234' },
      { method: 'paybill', business_number: '247247', account_number: 'has space' },
      { method: 'till', business_number: 'abcdef' },
      { method: 'mpesa', phone: '0712345678', account_name: 'x'.repeat(61) },
    ]) expect(() => parsePayoutMethod(bad)).toThrow();
  });

  it('describes a destination the same way the admin queue does', () => {
    const paybill = { type: 'paybill', business_number: '247247', account_number: '0123' };
    expect(describeDestination(paybill)).toBe('Paybill 247247 · Acc 0123');
    expect(payoutDestinationText({ destination_type: 'paybill', destination_business_number: '247247', destination_account_number: '0123' })).toBe('Paybill 247247 · Acc 0123');
    expect(payoutDestinationText({ destination_type: 'till', destination_business_number: '555555' })).toBe('Till 555555');
    expect(payoutDestinationText({ destination_phone: '254722333444' })).toBe('254722333444');
  });
});

describe('GET /api/payouts/method', () => {
  it('falls back to the phone on the account until details are saved', async () => {
    const { token } = await makeAuthedUser({ role: 'host', phone: '0722333444' });
    const res = await request(app).get('/api/payouts/method').set(auth(token));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ saved: false, method: 'mpesa', phone: '254722333444', description: 'M-Pesa 254722333444', hold_until: null, needs_password: true });
  });
});

describe('PUT /api/payouts/method', () => {
  it('needs the account password', async () => {
    const { token } = await makeAuthedUser({ role: 'host' });
    expect((await save(token, { method: 'mpesa', phone: '0711222333' })).status).toBe(403);
    expect((await save(token, { method: 'mpesa', phone: '0711222333', password: 'wrong' })).status).toBe(403);
    expect(await db('payout_methods').first()).toBeUndefined();
  });

  it('rejects invalid details with a message a person can act on', async () => {
    const { token } = await makeAuthedUser({ role: 'host' });
    const res = await save(token, { method: 'paybill', business_number: '247247', password: PASSWORD });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Enter the account number to pay at this Paybill.');
  });

  it('saving the phone already on the account is not a change and holds nothing', async () => {
    const { user, token } = await makeAuthedUser({ role: 'host', phone: '0722333444' });
    const res = await save(token, { method: 'mpesa', phone: '+254 722 333 444', password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ saved: true, changed: false, hold_until: null });
    expect(await db('notifications').where({ user_id: user.id, type: 'payout_details_changed' }).first()).toBeUndefined();
  });

  it('a real change notifies the user and starts the 48-hour hold', async () => {
    const { user, token } = await makeAuthedUser({ role: 'host', phone: '0722333444' });
    const res = await save(token, { method: 'mpesa', phone: '0711222333', password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.changed).toBe(true);
    const until = new Date(res.body.hold_until).getTime();
    expect(until - Date.now()).toBeGreaterThan(47 * 3600 * 1000);
    expect(until - Date.now()).toBeLessThanOrEqual(48 * 3600 * 1000);
    const note = await db('notifications').where({ user_id: user.id, type: 'payout_details_changed' }).first();
    expect(note.text).toContain('M-Pesa 254711222333');
  });

  it('a Google account, which has no OMARI password, can save without one', async () => {
    const { user, token } = await makeAuthedUser({ role: 'host' });
    await db('users').where({ id: user.id }).update({ provider: 'google' });
    const res = await save(token, { method: 'till', business_number: '555555' });
    expect(res.status).toBe(200);
    expect((await request(app).get('/api/payouts/method').set(auth(token))).body.needs_password).toBe(false);
  });
});

describe('withdrawing to saved payout details', () => {
  it('waits for an admin during the hold, however small, and records why', async () => {
    const { user, token } = await makeAuthedUser({ role: 'host', phone: '0722333444' });
    await fund(user.id, 5000);
    await save(token, { method: 'mpesa', phone: '0711222333', password: PASSWORD });
    const res = await withdraw(token, 500, { destination_phone: '254799999999' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ status: 'pending_approval', hold_reason: 'new_payout_details' });
    expect(mpesaB2C.initiateB2C).not.toHaveBeenCalled();
    const payout = await db('payout_requests').where({ requested_by: user.id }).first();
    expect(payout).toMatchObject({ destination_type: 'mpesa', destination_phone: '254711222333', hold_reason: 'new_payout_details', requires_approval: true });
  });

  it('after the hold, sends straight to the saved number, never one in the request', async () => {
    const { user, token } = await makeAuthedUser({ role: 'host', phone: '0722333444' });
    await fund(user.id, 5000);
    await save(token, { method: 'mpesa', phone: '0711222333', password: PASSWORD });
    await endHold(user.id);
    const res = await withdraw(token, 500, { destination_phone: '254799999999' });
    expect(res.body.status).toBe('processing');
    expect(mpesaB2C.initiateB2C.mock.calls[0][0].phone).toBe('254711222333');
  });

  it('refuses a Paybill withdrawal while B2B payouts are switched off, touching nothing', async () => {
    const { user, token } = await makeAuthedUser({ role: 'host' });
    await fund(user.id, 5000);
    await save(token, { method: 'paybill', business_number: '247247', account_number: '0123456789', password: PASSWORD });
    await endHold(user.id);
    const res = await withdraw(token, 500);
    expect(res.status).toBe(503);
    expect(await db('payout_requests').first()).toBeUndefined();
    const account = await db('ledger_accounts').where({ owner_type: 'user', owner_id: user.id }).first();
    expect(Number(account.available_balance)).toBe(5000);
  });

  it('sends to a Paybill over B2B with the account number', async () => {
    process.env.PAYOUTS_B2B_ENABLED = 'true';
    const { user, token } = await makeAuthedUser({ role: 'host' });
    await fund(user.id, 5000);
    await save(token, { method: 'paybill', business_number: '247247', account_number: '0123456789', password: PASSWORD });
    await endHold(user.id);
    const res = await withdraw(token, 1200);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ status: 'processing', destination: 'Paybill 247247 · Acc 0123456789' });
    expect(mpesaB2C.initiateB2C).not.toHaveBeenCalled();
    expect(mpesaB2B.initiateB2B.mock.calls[0][0]).toMatchObject({ amount: '1200.00', kind: 'paybill', businessNumber: '247247', accountNumber: '0123456789' });
    const payout = await db('payout_requests').where({ requested_by: user.id }).first();
    expect(payout).toMatchObject({ destination_type: 'paybill', destination_phone: null, destination_business_number: '247247', destination_account_number: '0123456789', mpesa_originator_conversation_id: 'orig_b2b' });

    // A B2B result carries the receipt as the Result's TransactionID.
    const cb = await request(app).post('/api/payouts/b2c/result').send({
      Result: { ResultCode: 0, ResultDesc: 'OK', OriginatorConversationID: 'orig_b2b', TransactionID: 'B2BRECEIPT1', ResultParameters: { ResultParameter: [] } },
    });
    expect(cb.status).toBe(200);
    const done = await db('payout_requests').where({ id: payout.id }).first();
    expect(done).toMatchObject({ status: 'completed', mpesa_transaction_id: 'B2BRECEIPT1' });
  });

  it('an admin approving a held Till withdrawal sends it over B2B', async () => {
    process.env.PAYOUTS_B2B_ENABLED = 'true';
    const { user, token } = await makeAuthedUser({ role: 'host' });
    const admin = await makeAuthedUser({ role: 'admin' });
    await fund(user.id, 5000);
    await save(token, { method: 'till', business_number: '555555', password: PASSWORD });
    const res = await withdraw(token, 700);
    expect(res.body.status).toBe('pending_approval');
    const approve = await request(app).patch(`/api/admin/payouts/${res.body.id}/approve`).set(auth(admin.token));
    expect(approve.status).toBe(200);
    expect(mpesaB2B.initiateB2B.mock.calls[0][0]).toMatchObject({ kind: 'till', businessNumber: '555555' });
    const list = await request(app).get('/api/admin/payouts?status=processing').set(auth(admin.token));
    expect(list.body.data[0]).toMatchObject({ destination_type: 'till', hold_reason: 'new_payout_details' });
  });

  it('withdraws whole shillings only', async () => {
    const { user, token } = await makeAuthedUser({ role: 'host' });
    await fund(user.id, 5000);
    const res = await withdraw(token, 100.5);
    expect(res.status).toBe(400);
  });
});
