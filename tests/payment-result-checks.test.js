// A result message is only believed once Safaricom agrees (payment prompts), or
// when it carries OMARI's own secret (withdrawals). The shared test setup
// stands in for both; this file uses the real checks.
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';

vi.unmock('../server/mpesaVerify.js');
vi.unmock('../server/payoutCallback.js');

// What Safaricom's status check will answer. `null` means it can't be reached.
let safaricomSays;
vi.mock('axios', () => ({
  default: {
    get: vi.fn(async () => ({ data: { access_token: 'token' } })),
    post: vi.fn(async url => {
      if (url.includes('stkpushquery')) {
        if (safaricomSays === null) throw new Error('not reachable');
        return { data: safaricomSays };
      }
      return { data: {} };
    }),
  },
}));

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');
const { reconcilePendingStk } = await import('../server/routes/mpesa.js');
const { getOrCreateAccount } = await import('../server/ledger.js');
const { payoutCallbackUrl } = await import('../server/payoutCallback.js');
const { kcbConfigured, kcbCallbackAllowed } = await import('../server/kcbBuni.js');
const axios = (await import('axios')).default;

const PAID = { ResultCode: '0', ResultDesc: 'The service request is processed successfully.' };
const CANCELLED = { ResultCode: '1032', ResultDesc: 'Request cancelled by user' };
const PROCESSING = { ResultCode: '4999', ResultDesc: 'The transaction is still under processing' };

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); safaricomSays = PAID; axios.post.mockClear(); });

async function waitingBooking() {
  const { user, token } = await makeAuthedUser();
  const [{ id: listingId }] = await db('listings').insert({
    slug: `checked-${Date.now()}-${Math.random()}`, title: 'Checked Stay', type: 'stay', county: 'Nairobi', town: 'CBD', price: 500, agent_id: user.id, status: 'live',
  }).returning('id');
  const [{ id: bookingId }] = await db('bookings').insert({
    reference: `NYM-${Date.now()}`, user_id: user.id, listing_id: listingId, type: 'stay', total_amount: 500, status: 'pending', payment_status: 'unpaid',
  }).returning('id');
  const checkoutId = `ws_CO_check_${bookingId}`;
  await db('mpesa_transactions').insert({
    checkout_request_id: checkoutId, merchant_request_id: 'm1', phone: '254708374149', amount: 500,
    source_table: 'bookings', source_id: bookingId, booking_id: bookingId, status: 'pending',
  });
  return { user, token, bookingId, checkoutId };
}

const message = (checkoutId, code = 0) => ({
  Body: { stkCallback: { CheckoutRequestID: checkoutId, ResultCode: code, ResultDesc: 'x',
    CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: 'MADEUP123' }] } } },
});
const send = (checkoutId, code) => request(app).post('/api/mpesa/callback').send(message(checkoutId, code));
const txnStatus = checkoutId => db('mpesa_transactions').where({ checkout_request_id: checkoutId }).first().then(r => r.status);
const booking = id => db('bookings').where({ id }).first();
const posted = id => db('ledger_transactions').where({ source_table: 'bookings', source_id: id });
const age = checkoutId => db('mpesa_transactions').where({ checkout_request_id: checkoutId })
  .update({ created_at: new Date(Date.now() - 5 * 60 * 1000) });

describe('a "paid" message is checked with Safaricom', () => {
  it('changes nothing into paid when Safaricom says it was cancelled', async () => {
    safaricomSays = CANCELLED;
    const { bookingId, checkoutId } = await waitingBooking();
    expect((await send(checkoutId)).status).toBe(200);
    expect((await booking(bookingId)).payment_status).not.toBe('paid');
    expect(await txnStatus(checkoutId)).toBe('failed');
    expect(await posted(bookingId)).toHaveLength(0);
  });

  it.each([['still processing', PROCESSING], ['not reachable', null]])('leaves the payment waiting when Safaricom is %s', async (_name, answer) => {
    safaricomSays = answer;
    const { bookingId, checkoutId } = await waitingBooking();
    await send(checkoutId);
    expect(await txnStatus(checkoutId)).toBe('pending');
    expect((await booking(bookingId)).payment_status).toBe('unpaid');
    expect(await posted(bookingId)).toHaveLength(0);
  });

  it('applies a payment Safaricom confirms, once, however often it is sent', async () => {
    const { bookingId, checkoutId } = await waitingBooking();
    await Promise.all([send(checkoutId), send(checkoutId)]);
    await send(checkoutId);
    expect((await booking(bookingId)).payment_status).toBe('paid');
    expect(await posted(bookingId)).toHaveLength(1);
  });

  it('records the payment when a "failed" message is wrong', async () => {
    const { bookingId, checkoutId } = await waitingBooking();
    await send(checkoutId, 1032);
    expect((await booking(bookingId)).payment_status).toBe('paid');
  });
});

describe('payments whose result is lost or could not be confirmed', () => {
  it('are picked up later by the sweep', async () => {
    safaricomSays = null;
    const { bookingId, checkoutId } = await waitingBooking();
    await send(checkoutId);
    await age(checkoutId);
    safaricomSays = PAID;
    await reconcilePendingStk();
    expect((await booking(bookingId)).payment_status).toBe('paid');
    expect(await posted(bookingId)).toHaveLength(1);
  });

  it('are left alone while brand new or still processing', async () => {
    const { checkoutId } = await waitingBooking();
    await reconcilePendingStk();
    expect(await txnStatus(checkoutId)).toBe('pending');
    await age(checkoutId);
    safaricomSays = PROCESSING;
    await reconcilePendingStk();
    expect(await txnStatus(checkoutId)).toBe('pending');
  });
});

describe('the payment pop-up asking for the status', () => {
  const ask = (token, checkoutId) => request(app).post('/api/mpesa/query').set('Authorization', `Bearer ${token}`).send({ checkout_request_id: checkoutId });

  it('does not fail a payment that is still processing', async () => {
    safaricomSays = PROCESSING;
    const { token, checkoutId } = await waitingBooking();
    const res = await ask(token, checkoutId);
    expect(res.body.result_desc).toMatch(/process/i);
    expect(await txnStatus(checkoutId)).toBe('pending');
  });

  it('does not apply a settled payment a second time', async () => {
    const { token, bookingId, checkoutId } = await waitingBooking();
    await send(checkoutId);
    axios.post.mockClear();
    expect((await ask(token, checkoutId)).body.result_code).toBe('0');
    expect(axios.post).not.toHaveBeenCalled();
    expect(await posted(bookingId)).toHaveLength(1);
  });
});

describe('the payment pop-up checking an old failed attempt for rent or a landlord charge', () => {
  const ask = (token, checkoutId) => request(app).post('/api/mpesa/query').set('Authorization', `Bearer ${token}`).send({ checkout_request_id: checkoutId });
  const attempt = (checkoutId, sourceTable, sourceId, status) => db('mpesa_transactions').insert({
    checkout_request_id: checkoutId, merchant_request_id: 'm-old', phone: '254708374149', amount: 1500,
    source_table: sourceTable, source_id: sourceId, status,
  });

  async function rent(status) {
    const { user: landlord, token } = await makeAuthedUser({ role: 'landlord' });
    const [{ id: listingId }] = await db('listings').insert({
      slug: `rent-old-${Date.now()}-${Math.random()}`, title: 'Old Attempt Rent', type: 'rent', county: 'Nairobi', town: 'Kilimani', price: 1500, agent_id: landlord.id, status: 'live',
    }).returning('id');
    const [{ id: tenantId }] = await db('tenants').insert({
      landlord_id: landlord.id, listing_id: listingId, name: 'Old Attempt Tenant', phone: '0722999888', monthly_rent: 1500,
    }).returning('id');
    const [{ id }] = await db('rent_payments').insert({
      tenant_id: tenantId, landlord_id: landlord.id, amount: 1500, due_date: '2026-08-01', status,
    }).returning('id');
    return { token, id };
  }

  async function charge(status) {
    const { user: landlord, token } = await makeAuthedUser({ role: 'landlord' });
    const [{ id: subscriptionId }] = await db('landlord_subscriptions').insert({ landlord_id: landlord.id, amount: 1500, status: 'active' }).returning('id');
    const [{ id }] = await db('landlord_subscription_charges').insert({
      subscription_id: subscriptionId, landlord_id: landlord.id, amount: 1500, period: '2026-08', status,
    }).returning('id');
    return { token, id };
  }

  it.each([['failed'], ['pending']])('leaves rent another attempt paid alone, when the old attempt is %s', async oldStatus => {
    safaricomSays = CANCELLED;
    const { token, id } = await rent('paid');
    await attempt('ws_CO_old_rent', 'rent_payments', id, oldStatus);
    await ask(token, 'ws_CO_old_rent');
    expect((await db('rent_payments').where({ id }).first()).status).toBe('paid');
  });

  it.each([['failed'], ['pending']])('leaves a landlord charge another attempt paid alone, when the old attempt is %s', async oldStatus => {
    safaricomSays = CANCELLED;
    const { token, id } = await charge('paid');
    await attempt('ws_CO_old_charge', 'landlord_subscription_charges', id, oldStatus);
    await ask(token, 'ws_CO_old_charge');
    expect((await db('landlord_subscription_charges').where({ id }).first()).status).toBe('paid');
  });

  it('still puts unpaid rent back to pending when its waiting attempt fails', async () => {
    safaricomSays = CANCELLED;
    const { token, id } = await rent('overdue');
    await attempt('ws_CO_live_rent', 'rent_payments', id, 'pending');
    await ask(token, 'ws_CO_live_rent');
    expect(await txnStatus('ws_CO_live_rent')).toBe('failed');
    expect((await db('rent_payments').where({ id }).first()).status).toBe('pending');
  });

  it('still marks an unpaid landlord charge failed when its waiting attempt fails', async () => {
    safaricomSays = CANCELLED;
    const { token, id } = await charge('pending');
    await attempt('ws_CO_live_charge', 'landlord_subscription_charges', id, 'pending');
    await ask(token, 'ws_CO_live_charge');
    expect(await txnStatus('ws_CO_live_charge')).toBe('failed');
    expect((await db('landlord_subscription_charges').where({ id }).first()).status).toBe('failed');
  });

  it('still records rent when an attempt marked failed is later confirmed paid by Safaricom', async () => {
    safaricomSays = PAID;
    const { token, id } = await rent('pending');
    await attempt('ws_CO_late_rent', 'rent_payments', id, 'failed');
    await ask(token, 'ws_CO_late_rent');
    expect(await txnStatus('ws_CO_late_rent')).toBe('success');
    expect((await db('rent_payments').where({ id }).first()).status).toBe('paid');
    expect(await db('ledger_transactions').where({ source_table: 'rent_payments', source_id: id, type: 'rent_payment' })).toHaveLength(1);
  });

  it('still records a landlord charge when an attempt marked failed is later confirmed paid', async () => {
    safaricomSays = PAID;
    const { token, id } = await charge('failed');
    await attempt('ws_CO_late_charge', 'landlord_subscription_charges', id, 'failed');
    await ask(token, 'ws_CO_late_charge');
    expect(await txnStatus('ws_CO_late_charge')).toBe('success');
    expect((await db('landlord_subscription_charges').where({ id }).first()).status).toBe('paid');
  });

  it('does not process an attempt already marked failed a second time', async () => {
    safaricomSays = CANCELLED;
    const { token, id } = await rent('pending');
    await attempt('ws_CO_twice', 'rent_payments', id, 'failed');
    await db('rent_payments').where({ id }).update({ status: 'overdue' });
    await ask(token, 'ws_CO_twice');
    expect((await db('rent_payments').where({ id }).first()).status).toBe('overdue');
  });
});

describe('a withdrawal result', () => {
  async function processingPayout() {
    const { user } = await makeAuthedUser({ role: 'landlord' });
    const account = await db.transaction(trx => getOrCreateAccount(trx, 'user', user.id));
    await db('payout_requests').insert({
      reference: `PO-${Date.now()}`, account_id: account.id, requested_by: user.id, amount: 100,
      destination_phone: '254708374149', status: 'processing', mpesa_originator_conversation_id: 'conv-1',
    });
  }
  const status = () => db('payout_requests').first().then(r => r.status);
  const result = { Result: { OriginatorConversationID: 'conv-1', ResultCode: 0, TransactionID: 'T1' } };
  const path = route => { const u = new URL(payoutCallbackUrl(`https://omari.test/api/payouts/b2c/${route}`)); return u.pathname + u.search; };

  it.each(['result', 'timeout'])('is refused on the %s address without the secret', async route => {
    await processingPayout();
    expect((await request(app).post(`/api/payouts/b2c/${route}`).send(result)).status).toBe(403);
    expect((await request(app).post(`/api/payouts/b2c/${route}?k=wrong`).send(result)).status).toBe(403);
    expect(await status()).toBe('processing');
  });

  it('is accepted on the address OMARI gave Safaricom', async () => {
    await processingPayout();
    expect((await request(app).post(path('result')).send(result)).status).toBe(200);
    expect(await status()).toBe('completed');
  });
});

describe('KCB without a secret', () => {
  it('neither starts a payment nor accepts a result', () => {
    const saved = { ...process.env };
    Object.assign(process.env, { KCB_BUNI_BASE_URL: 'https://kcb.test', KCB_CONSUMER_KEY: 'k', KCB_CONSUMER_SECRET: 's', KCB_ACCOUNT_NUMBER: '1', KCB_CALLBACK_URL: 'https://omari.test/x' });
    delete process.env.KCB_CALLBACK_SECRET;
    expect(kcbConfigured()).toBe(false);
    expect(kcbCallbackAllowed('anything')).toBe(false);
    expect(kcbCallbackAllowed(undefined)).toBe(false);
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  });
});
