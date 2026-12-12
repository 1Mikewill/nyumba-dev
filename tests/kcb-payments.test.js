import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest';
import request from 'supertest';

// KCB Buni payment prompts. KCB itself is replaced by a stand-in built from
// third-party guides, so these tests prove OMARI's own handling (right
// amount, right provider, result applied once, forged results refused), not
// that KCB behaves this way. That has to be checked against KCB's UAT.
let stkCounter = 0;
vi.mock('axios', () => ({
  default: {
    get: vi.fn(async () => ({ data: { access_token: 'safaricom-token' } })),
    post: vi.fn(async (url) => {
      if (url.endsWith('/token')) return { data: { access_token: 'kcb-token', expires_in: 3599 } };
      if (url.endsWith('/mm/api/request/1.0.0/stkpush')) {
        stkCounter += 1;
        return { data: { header: { statusCode: '0' }, response: { MerchantRequestID: `mr-${stkCounter}`, CheckoutRequestID: `ws_CO_kcb_${stkCounter}` } } };
      }
      return { data: {} };
    }),
  },
}));

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');
const { kcbConfigured, resetKcbTokenCache } = await import('../server/kcbBuni.js');
const axios = (await import('axios')).default;

const SETTINGS = {
  PAYMENT_PROVIDER: 'kcb',
  KCB_BUNI_BASE_URL: 'https://uat.kcb.test',
  KCB_CONSUMER_KEY: 'key',
  KCB_CONSUMER_SECRET: 'secret',
  KCB_ACCOUNT_NUMBER: '1234567890',
  KCB_CALLBACK_URL: 'https://omari.test/api/mpesa/kcb/callback',
  KCB_CALLBACK_SECRET: 'shared-secret',
};
const saved = {};

beforeAll(async () => {
  for (const k of [...Object.keys(SETTINGS), 'NODE_ENV']) saved[k] = process.env[k];
  await ensureTestSchema();
});
afterAll(() => {
  for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
});
beforeEach(async () => {
  Object.assign(process.env, SETTINGS);
  resetKcbTokenCache();
  stkCounter = 0;
  axios.post.mockClear();
  axios.get.mockClear();
  await truncateAll();
});

async function openServiceBooking() {
  const customer = await makeAuthedUser({ role: 'buyer' });
  const providerUser = await makeAuthedUser({ role: 'provider' });
  const [{ id: providerId }] = await db('service_providers').insert({
    user_id: providerUser.user.id, name: 'Test Plumber', phone: '0712345678',
    skills: JSON.stringify(['plumbing']), hourly_rate: 1500,
  }).returning('id');
  const res = await request(app).post('/api/services/market/bookings')
    .set('Authorization', `Bearer ${customer.token}`)
    .send({ provider_id: providerId, service_category: 'plumbing', location: 'Nairobi', scheduled_at: new Date(Date.now() + 86400000).toISOString() });
  return { customer, bookingId: res.body.id, deposit: Number(res.body.deposit_amount) };
}

function pay(token, bookingId, extra = {}) {
  return request(app).post('/api/mpesa/stk').set('Authorization', `Bearer ${token}`)
    .send({ phone: '254708374149', source_table: 'service_bookings', source_id: bookingId, ...extra });
}

function resultMessage(checkoutId, { code = 0, receipt = 'KCBRECEIPT1' } = {}) {
  return {
    Body: {
      stkCallback: {
        MerchantRequestID: 'mr-1', CheckoutRequestID: checkoutId, ResultCode: code,
        ResultDesc: code === 0 ? 'The service request is processed successfully.' : 'Request cancelled by user',
        ...(code === 0 ? { CallbackMetadata: { Item: [
          { Name: 'Amount', Value: 1 }, { Name: 'MpesaReceiptNumber', Value: receipt }, { Name: 'PhoneNumber', Value: 254708374149 },
        ] } } : {}),
      },
    },
  };
}

describe('KCB payment prompt', () => {
  it('sends the prompt to KCB for the amount OMARI holds, not the amount the customer claims', async () => {
    const { customer, bookingId, deposit } = await openServiceBooking();

    const res = await pay(customer.token, bookingId, { amount: 1 });

    expect(res.status).toBe(200);
    expect(res.body.checkout_request_id).toBe('ws_CO_kcb_1');
    const stk = axios.post.mock.calls.find(c => c[0].endsWith('/mm/api/request/1.0.0/stkpush'));
    expect(stk[0]).toBe('https://uat.kcb.test/mm/api/request/1.0.0/stkpush');
    expect(stk[1]).toMatchObject({ phoneNumber: '254708374149', amount: String(deposit), invoiceNumber: '1234567890', sharedShortCode: true });
    expect(stk[1].callbackUrl).toBe('https://omari.test/api/mpesa/kcb/callback?k=shared-secret');
    expect(stk[1].transactionDescription.length).toBeLessThanOrEqual(13);
    expect(stk[2].headers.Authorization).toBe('Bearer kcb-token');
    // Nothing went to Safaricom.
    expect(axios.post.mock.calls.some(c => String(c[0]).includes('safaricom'))).toBe(false);

    const txn = await db('mpesa_transactions').where({ checkout_request_id: 'ws_CO_kcb_1' }).first();
    expect(txn).toMatchObject({ provider: 'kcb', status: 'pending', merchant_request_id: 'mr-1' });
    expect(Number(txn.amount)).toBe(deposit);
  });

  it('asks KCB for a token once and reuses it', async () => {
    const { customer, bookingId } = await openServiceBooking();
    await pay(customer.token, bookingId);
    await db('service_bookings').where({ id: bookingId }).update({ payment_status: 'unpaid' });
    await pay(customer.token, bookingId);
    expect(axios.post.mock.calls.filter(c => c[0].endsWith('/token'))).toHaveLength(1);
  });

  it('refuses, and records nothing, when KCB settings are missing', async () => {
    delete process.env.KCB_CONSUMER_SECRET;
    const { customer, bookingId } = await openServiceBooking();

    const res = await pay(customer.token, bookingId);

    expect(res.status).toBe(503);
    expect(await db('mpesa_transactions')).toHaveLength(0);
    expect(axios.post).not.toHaveBeenCalled();
  });

  it('never defaults to KCB\'s test system in production', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.KCB_BUNI_BASE_URL;
    expect(kcbConfigured()).toBe(false);
    process.env.KCB_BUNI_BASE_URL = 'https://api.kcb.test';
    expect(kcbConfigured()).toBe(true);
  });

  it('does not let another customer start a payment for this booking', async () => {
    const { bookingId } = await openServiceBooking();
    const stranger = await makeAuthedUser({ role: 'buyer' });
    const res = await pay(stranger.token, bookingId);
    expect(res.status).toBe(403);
    expect(await db('mpesa_transactions')).toHaveLength(0);
  });
});

describe('KCB result message', () => {
  async function started() {
    const ctx = await openServiceBooking();
    await pay(ctx.customer.token, ctx.bookingId);
    return { ...ctx, checkoutId: 'ws_CO_kcb_1' };
  }
  const send = (checkoutId, opts, key = 'shared-secret') =>
    request(app).post(`/api/mpesa/kcb/callback${key ? `?k=${key}` : ''}`).send(resultMessage(checkoutId, opts));

  it('marks the booking paid and holds the deposit in the ledger, once', async () => {
    const { bookingId, deposit, checkoutId } = await started();

    expect((await send(checkoutId)).status).toBe(200);

    expect((await db('mpesa_transactions').where({ checkout_request_id: checkoutId }).first())
      .status).toBe('success');
    expect((await db('service_bookings').where({ id: bookingId }).first()).payment_status).toBe('paid');
    const posted = await db('ledger_transactions').where({ source_table: 'service_bookings', source_id: bookingId, type: 'service_deposit' });
    expect(posted).toHaveLength(1);
    expect(Number(posted[0].amount)).toBe(deposit);

    // KCB sending it again changes nothing.
    await send(checkoutId);
    expect(await db('ledger_transactions').where({ source_table: 'service_bookings', source_id: bookingId, type: 'service_deposit' })).toHaveLength(1);
  });

  it('marks the payment failed, and the booking unpaid, when the customer cancels', async () => {
    const { bookingId, checkoutId } = await started();
    await send(checkoutId, { code: 1032 });
    expect((await db('mpesa_transactions').where({ checkout_request_id: checkoutId }).first()).status).toBe('failed');
    expect((await db('service_bookings').where({ id: bookingId }).first()).payment_status).not.toBe('paid');
  });

  it('refuses a message without the shared secret', async () => {
    const { bookingId, checkoutId } = await started();
    expect((await send(checkoutId, {}, null)).status).toBe(403);
    expect((await send(checkoutId, {}, 'wrong')).status).toBe(403);
    expect((await db('mpesa_transactions').where({ checkout_request_id: checkoutId }).first()).status).toBe('pending');
    expect((await db('service_bookings').where({ id: bookingId }).first()).payment_status).not.toBe('paid');
  });

  it('ignores a message about a payment it never started', async () => {
    const { checkoutId } = await started();
    const res = await send('ws_CO_unknown');
    expect(res.status).toBe(200);
    expect((await db('mpesa_transactions').where({ checkout_request_id: checkoutId }).first()).status).toBe('pending');
  });

  it('still finds a payment when KCB only ever gave one id', async () => {
    const ctx = await openServiceBooking();
    axios.post
      .mockImplementationOnce(async () => ({ data: { access_token: 'kcb-token', expires_in: 3599 } }))
      .mockImplementationOnce(async () => ({ data: { header: { statusCode: '0' }, response: { MerchantRequestID: 'only-id-1' } } }));
    const res = await pay(ctx.customer.token, ctx.bookingId);
    expect(res.body.checkout_request_id).toBe('only-id-1');

    await request(app).post('/api/mpesa/kcb/callback?k=shared-secret').send({
      Body: { stkCallback: { MerchantRequestID: 'only-id-1', CheckoutRequestID: 'ws_CO_from_result', ResultCode: 0, ResultDesc: 'ok' } },
    });

    expect((await db('mpesa_transactions').where({ checkout_request_id: 'only-id-1' }).first()).status).toBe('success');
  });

  it('rejects a body that is not a payment result', async () => {
    const res = await request(app).post('/api/mpesa/kcb/callback?k=shared-secret').send({ hello: 'world' });
    expect(res.status).toBe(400);
  });

  it('cannot be settled through the Safaricom callback', async () => {
    const { bookingId, checkoutId } = await started();
    const res = await request(app).post('/api/mpesa/callback').send(resultMessage(checkoutId));
    expect(res.status).toBe(200);
    expect((await db('mpesa_transactions').where({ checkout_request_id: checkoutId }).first()).status).toBe('pending');
    expect((await db('service_bookings').where({ id: bookingId }).first()).payment_status).not.toBe('paid');
  });
});

describe('the payment pop-up polling a KCB payment', () => {
  const ask = (token, checkoutId) => request(app).post('/api/mpesa/query').set('Authorization', `Bearer ${token}`).send({ checkout_request_id: checkoutId });

  it('keeps waiting while pending, then reports paid once KCB has confirmed', async () => {
    const { customer, bookingId } = await openServiceBooking();
    await pay(customer.token, bookingId);
    axios.post.mockClear();

    const waiting = await ask(customer.token, 'ws_CO_kcb_1');
    expect(waiting.status).toBe(200);
    expect(waiting.body.result_code).not.toBe('0');
    expect(waiting.body.result_desc).toMatch(/process/i); // the pop-up treats this as "keep waiting"
    expect((await db('mpesa_transactions').where({ checkout_request_id: 'ws_CO_kcb_1' }).first()).status).toBe('pending');

    await request(app).post('/api/mpesa/kcb/callback?k=shared-secret').send(resultMessage('ws_CO_kcb_1'));
    const done = await ask(customer.token, 'ws_CO_kcb_1');
    expect(done.body.result_code).toBe('0');
    // Never asks Safaricom about a KCB payment.
    expect(axios.post).not.toHaveBeenCalled();
  });

  it('only answers the customer who owns the payment', async () => {
    const { customer, bookingId } = await openServiceBooking();
    await pay(customer.token, bookingId);
    const stranger = await makeAuthedUser({ role: 'buyer' });
    expect((await ask(stranger.token, 'ws_CO_kcb_1')).status).toBe(403);
  });
});
