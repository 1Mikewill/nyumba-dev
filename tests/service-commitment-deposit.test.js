// The commitment deposit on open service requests (2026-12-25), off unless
// SERVICE_DEPOSITS_ENABLED=true, and the provider plan's billing period.
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';

let checkoutSeq = 0;
vi.mock('axios', () => ({
  default: {
    get: vi.fn(async () => ({ data: { access_token: 'fake-token' } })),
    post: vi.fn(async () => ({ data: { CheckoutRequestID: `ws_CO_sd_${Date.now()}_${checkoutSeq += 1}`, MerchantRequestID: `m-${checkoutSeq}`, CustomerMessage: 'ok' } })),
  },
}));

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');
const { nairobiDateString } = await import('../shared/stay-pricing.js');
const { addDays, addMonths } = await import('../shared/plans.js');
const axios = (await import('axios')).default;

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); process.env.SERVICE_DEPOSITS_ENABLED = 'true'; axios.post.mockClear(); });

const BASE = '/api/services/market';
const HOUR = 3600000;
const as = (method, path, token, body = {}) => request(app)[method](path).set('Authorization', `Bearer ${token}`).send(body);
const patch = (b, path, token, body) => as('patch', `${BASE}/bookings/${b.bookingId}/${path}`, token, body);
const job = b => db('service_bookings').where({ id: b.bookingId }).first();
async function balance(userId) {
  const a = await db('ledger_accounts').where({ owner_type: 'user', owner_id: userId }).first();
  return a ? Number(a.available_balance) : 0;
}
async function expectSettled(b, { provider, client }) {
  expect(await balance(b.providerUser.user.id)).toBe(provider);
  expect(await balance(b.customer.user.id)).toBe(client);
  const [{ s }] = await db('ledger_accounts').select(db.raw('coalesce(sum(available_balance + pending_balance), 0)::float as s'));
  expect(s).toBe(0);
  const platform = await db('ledger_accounts').where({ owner_type: 'platform' }).first();
  expect(Number(platform.available_balance) + Number(platform.pending_balance)).toBe(0);
}

async function accepted({ hours = 72 } = {}) {
  const customer = await makeAuthedUser({ role: 'buyer', phone: '0711222333' });
  const providerUser = await makeAuthedUser({ role: 'provider' });
  const [{ id: providerId }] = await db('service_providers').insert({
    user_id: providerUser.user.id, name: 'Wanjiru Plumbing', phone: '0712345678', skills: JSON.stringify(['plumbing']),
  }).returning('id');
  const res = await as('post', `${BASE}/bookings`, customer.token, {
    provider_id: providerId, service_category: 'plumbing', location: 'Kilimani', scheduled_at: new Date(Date.now() + hours * HOUR).toISOString(),
  });
  const b = { customer, providerUser, providerId, bookingId: res.body.id };
  expect((await patch(b, 'range', providerUser.token, { min: 2000, max: 5000 })).status).toBe(200);
  b.accept = await patch(b, 'accept-range', customer.token);
  expect(b.accept.status).toBe(200);
  return b;
}
const stk = (b, who = b.customer) => as('post', '/api/mpesa/stk', who.token, { phone: '254711222333', source_table: 'service_bookings', source_id: b.bookingId });
async function confirm(checkoutId) {
  await request(app).post('/api/mpesa/callback').send({ Body: { stkCallback: { CheckoutRequestID: checkoutId, ResultCode: 0, ResultDesc: 'ok',
    CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: `R${checkoutId}` }] } } } });
}
async function booked(opts) {
  const b = await accepted(opts);
  const res = await stk(b);
  expect(res.status).toBe(200);
  await confirm(res.body.checkout_request_id);
  expect(await job(b)).toMatchObject({ status: 'accepted', payment_status: 'paid' });
  return b;
}
const cancel = (b, who) => patch(b, 'status', who.token, { status: 'cancelled' });
async function agree(b, amount) {
  await patch(b, 'agree', b.customer.token, { amount });
  return patch(b, 'agree', b.providerUser.token, { amount });
}

describe('while deposits are off (the default)', () => {
  it('changes nothing: no deposit is asked for, and none can be paid', async () => {
    delete process.env.SERVICE_DEPOSITS_ENABLED;
    const b = await accepted();
    expect(b.accept.body.status).toBe('accepted');
    expect((await job(b)).deposit_amount).toBeNull();
    expect((await stk(b)).status).toBe(410);
    const cats = await request(app).get(`${BASE}/categories`);
    expect(cats.body.every(c => c.commitment_deposit === null)).toBe(true);
  });
});

describe('paying the deposit books the visit', () => {
  it('asks for the category’s deposit after the range is accepted, and tells the provider once it is paid', async () => {
    const b = await accepted();
    expect(b.accept.body).toMatchObject({ status: 'deposit_due', deposit_amount: 200 });
    expect((await agree(b, 3000)).status).toBe(409);
    expect((await stk(b, b.providerUser)).status).toBe(403);
    const res = await stk(b);
    expect(axios.post.mock.calls.find(c => c[0].includes('processrequest'))[1].Amount).toBe(200);
    await confirm(res.body.checkout_request_id);
    expect((await job(b)).status).toBe('accepted');
    expect((await stk(b)).status).toBe(409);
    expect((await db('notifications').where({ user_id: b.providerUser.user.id, type: 'service_range_accepted' }).first()).text).toContain('200');
  });

  it('credits the client if they cancelled while the prompt was open', async () => {
    const b = await accepted();
    const res = await stk(b);
    await cancel(b, b.customer);
    await confirm(res.body.checkout_request_id);
    expect((await job(b)).status).toBe('cancelled');
    expect(await balance(b.customer.user.id)).toBe(200);
  });

  it('can’t be used through the old quote route', async () => {
    const b = await booked();
    expect((await patch(b, 'quote', b.providerUser.token, { remaining_amount: 1000 })).status).toBe(409);
  });
});

describe('where the deposit goes', () => {
  async function finish(b, amount) {
    expect((await agree(b, amount)).body.status).toBe('confirmed');
    await patch(b, 'status', b.providerUser.token, { status: 'in_progress' });
    await patch(b, 'confirm-done', b.providerUser.token);
    expect((await patch(b, 'confirm-done', b.customer.token)).body.completed).toBe(true);
  }
  it('to the provider when the job is done', async () => {
    const b = await booked();
    await finish(b, 3000);
    expect((await job(b)).deposit_outcome).toBe('to_provider');
    await expectSettled(b, { provider: 200, client: 0 });
  });
  it('never more than the price: the rest goes back', async () => {
    const b = await booked();
    await finish(b, 150);
    expect((await job(b)).deposit_outcome).toBe('split');
    await expectSettled(b, { provider: 150, client: 50 });
  });
  it('back to the client who cancels 24 hours or more ahead', async () => {
    const b = await booked({ hours: 25 });
    expect((await cancel(b, b.customer)).status).toBe(200);
    await expectSettled(b, { provider: 0, client: 200 });
  });
  it('to the provider when the client cancels later than that', async () => {
    const b = await booked({ hours: 23 });
    await cancel(b, b.customer);
    await expectSettled(b, { provider: 200, client: 0 });
  });
  it('back to the client whenever the provider cancels', async () => {
    const b = await booked({ hours: 1 });
    await cancel(b, b.providerUser);
    await expectSettled(b, { provider: 0, client: 200 });
    // Cancelling again changes nothing.
    expect((await cancel(b, b.providerUser)).status).toBe(409);
    await expectSettled(b, { provider: 0, client: 200 });
  });
});

describe('missed visits', () => {
  const report = (b, who, kind) => as('post', `${BASE}/bookings/${b.bookingId}/disputes`, who.token, { kind, reason: 'Nobody came' });
  const past = b => db('service_bookings').where({ id: b.bookingId }).update({ scheduled_at: new Date(Date.now() - HOUR) });
  const decide = async (id, status = 'approved') => {
    const admin = await makeAuthedUser({ role: 'admin' });
    return as('patch', `/api/admin/service-disputes/${id}/status`, admin.token, { status });
  };

  it.each([
    ['provider_no_show', 'customer', { provider: 0, client: 200 }],
    ['client_no_show', 'providerUser', { provider: 200, client: 0 }],
  ])('%s: OMARI decides, and whoever was let down gets the deposit', async (kind, side, outcome) => {
    const b = await booked();
    expect((await report(b, b[side], kind)).status).toBe(409); // the visit time hasn't come
    await past(b);
    expect((await report(b, side === 'customer' ? b.providerUser : b.customer, kind)).status).toBe(403);
    const res = await report(b, b[side], kind);
    expect(res.status).toBe(201);
    expect((await report(b, b[side], kind)).status).toBe(409);
    if (kind === 'provider_no_show') expect((await cancel(b, b.customer)).status).toBe(409);
    expect((await decide(res.body.id)).status).toBe(200);
    expect((await job(b)).status).toBe('cancelled');
    await expectSettled(b, outcome);
  });

  it('can’t settle twice when both sides report each other', async () => {
    const b = await booked();
    await past(b);
    const one = await report(b, b.customer, 'provider_no_show');
    const two = await report(b, b.providerUser, 'client_no_show');
    await decide(one.body.id);
    expect((await decide(two.body.id)).status).toBe(409);
    expect((await decide(two.body.id, 'rejected')).status).toBe(200);
    await expectSettled(b, { provider: 0, client: 200 });
  });
});

describe('a provider’s plan payment', () => {
  it('starts after the provider’s own 30-day trial, not the agent’s 60', async () => {
    const { user, token } = await makeAuthedUser({ role: 'provider' });
    await db('users').where({ id: user.id }).update({ created_at: new Date(Date.now() - 40 * 24 * HOUR) });
    const started = await as('post', '/api/billing/payments', token, { interval: 'month' });
    expect(started.body.amount).toBe(500);
    const res = await as('post', '/api/mpesa/stk', token, { phone: '254711222333', source_table: 'subscription_payments', source_id: started.body.id });
    await confirm(res.body.checkout_request_id);
    const today = nairobiDateString();
    const paid = (await request(app).get('/api/billing/plan').set('Authorization', `Bearer ${token}`)).body;
    expect(paid.paid_through).toBe(addDays(addMonths(today, 1), -1));
    expect((await db('notifications').where({ user_id: user.id, type: 'plan_payment' }).first()).text).toContain('provider plan');
  });
});
