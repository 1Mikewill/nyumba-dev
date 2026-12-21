// 2026-12-19: new open requests take no deposit (see
// tests/service-range-agree-flow.test.js). This file now covers bookings
// made before that change, which still carry a WI-46 deposit and keep its
// quote / approve / refund path; makeOpenBooking seeds that deposit.
//
// WI-46: an open service booking (no service_item_id) no longer guesses a
// price at request time. The customer pays a flat, category-based deposit
// immediately; the provider visits and submits a real quote; the customer
// approves it (which is also where OMARI's true commission gets worked out
// and netted against the PROVIDER's own ledger balance, never a second
// charge to the customer); both sides independently confirm the job is
// done, which is what actually completes it and releases the held ledger
// entries. Catalog-item bookings (service_item_id set) are untouched by any
// of this -- covered separately in tests/provider-services-booking.test.js.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';
import { postLedgerTransaction } from '../server/ledger.js';

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

// The flat deposits bookings carried before 2026-12-19.
const LEGACY_DEPOSITS = { plumbing: 200, cleaning: 150 };

async function makeOpenBooking({ category = 'plumbing' } = {}) {
  const customer = await makeAuthedUser({ role: 'buyer' });
  const providerUser = await makeAuthedUser({ role: 'provider' });
  const [{ id: providerId }] = await db('service_providers').insert({
    user_id: providerUser.user.id, name: 'Test Plumber', phone: '0712345678',
    skills: JSON.stringify([category]), hourly_rate: 1500,
  }).returning('id');
  const res = await request(app).post('/api/services/market/bookings')
    .set('Authorization', `Bearer ${customer.token}`)
    .send({
      provider_id: providerId, service_category: category, location: 'Nairobi',
      scheduled_at: new Date(Date.now() + 86400000).toISOString(),
    });
  const depositAmount = LEGACY_DEPOSITS[category] || 200;
  await db('service_bookings').where({ id: res.body.id }).update({ deposit_amount: depositAmount });
  return { customer, providerUser, providerId, bookingId: res.body.id, depositAmount };
}

// Simulates the deposit having actually cleared via M-Pesa, the same way
// mpesa.js's postServicePaymentLedger would -- the whole deposit held as a
// platform credit until the job completes, exactly as server/routes/mpesa.js
// does it (not re-tested here; that machinery has its own coverage).
async function payDeposit(bookingId, amount) {
  await db('service_bookings').where({ id: bookingId }).update({ payment_status: 'paid' });
  await postLedgerTransaction(db, {
    type: 'service_deposit', sourceTable: 'service_bookings', sourceId: bookingId, amount,
    commissionRate: 1,
    entries: [
      { ownerType: 'mpesa_suspense', ownerId: null, direction: 'debit', amount },
      { ownerType: 'platform', ownerId: null, direction: 'credit', amount },
    ],
  });
}

describe('POST /api/services/market/bookings -- no deposit since 2026-12-19', () => {
  it('takes no deposit and sets no price on a new open request', async () => {
    const customer = await makeAuthedUser({ role: 'buyer' });
    const providerUser = await makeAuthedUser({ role: 'provider' });
    const [{ id: providerId }] = await db('service_providers').insert({
      user_id: providerUser.user.id, name: 'Test Plumber', phone: '0712345678', skills: JSON.stringify(['plumbing']),
    }).returning('id');
    const res = await request(app).post('/api/services/market/bookings').set('Authorization', `Bearer ${customer.token}`)
      .send({ provider_id: providerId, service_category: 'plumbing', location: 'Nairobi', scheduled_at: new Date(Date.now() + 86400000).toISOString() });
    expect(res.status).toBe(201);
    const row = await db('service_bookings').where({ id: res.body.id }).first();
    expect(row.deposit_amount).toBeNull();
    expect(row.quoted_amount).toBeNull();
    expect(row.status).toBe('pending');
  });
});

describe('PATCH /api/services/market/bookings/:id/quote', () => {
  it('lets the assigned provider submit a quote once the deposit is paid', async () => {
    const { providerUser, bookingId, depositAmount } = await makeOpenBooking();
    await payDeposit(bookingId, depositAmount);

    const res = await request(app).patch(`/api/services/market/bookings/${bookingId}/quote`)
      .set('Authorization', `Bearer ${providerUser.token}`).send({ remaining_amount: 4700 });
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(depositAmount + 4700);

    const row = await db('service_bookings').where({ id: bookingId }).first();
    expect(row.status).toBe('quoted');
    expect(Number(row.quoted_amount)).toBe(4700);
  });

  it('rejects a quote before the deposit is paid', async () => {
    const { providerUser, bookingId } = await makeOpenBooking();
    const res = await request(app).patch(`/api/services/market/bookings/${bookingId}/quote`)
      .set('Authorization', `Bearer ${providerUser.token}`).send({ remaining_amount: 4700 });
    expect(res.status).toBe(409);
  });

  it('rejects a quote from someone other than the assigned provider', async () => {
    const { bookingId, depositAmount } = await makeOpenBooking();
    await payDeposit(bookingId, depositAmount);
    const other = await makeAuthedUser({ role: 'provider' });
    const res = await request(app).patch(`/api/services/market/bookings/${bookingId}/quote`)
      .set('Authorization', `Bearer ${other.token}`).send({ remaining_amount: 4700 });
    expect(res.status).toBe(403);
  });

  it('rejects a zero or negative remaining_amount', async () => {
    const { providerUser, bookingId, depositAmount } = await makeOpenBooking();
    await payDeposit(bookingId, depositAmount);
    const res = await request(app).patch(`/api/services/market/bookings/${bookingId}/quote`)
      .set('Authorization', `Bearer ${providerUser.token}`).send({ remaining_amount: 0 });
    expect(res.status).toBe(400);
  });
});

describe('PATCH /api/services/market/bookings/:id/approve-quote -- commission true-up', () => {
  const RATE = Number(process.env.LEDGER_COMMISSION_RATE_SERVICE || 0);

  async function quotedBooking(remaining) {
    const b = await makeOpenBooking();
    await payDeposit(b.bookingId, b.depositAmount);
    await request(app).patch(`/api/services/market/bookings/${b.bookingId}/quote`)
      .set('Authorization', `Bearer ${b.providerUser.token}`).send({ remaining_amount: remaining });
    return b;
  }

  it("only the customer who made the request can approve", async () => {
    const { bookingId, providerUser } = await quotedBooking(4700);
    const res = await request(app).patch(`/api/services/market/bookings/${bookingId}/approve-quote`)
      .set('Authorization', `Bearer ${providerUser.token}`).send();
    expect(res.status).toBe(403);
  });

  it('rejects approving a booking that has no quote yet', async () => {
    const { customer, bookingId, depositAmount } = await makeOpenBooking();
    await payDeposit(bookingId, depositAmount);
    const res = await request(app).patch(`/api/services/market/bookings/${bookingId}/approve-quote`)
      .set('Authorization', `Bearer ${customer.token}`).send();
    expect(res.status).toBe(409);
  });

  it('debits the shortfall from the provider when the flat deposit undershoots the real commission', async () => {
    if (RATE <= 0) return; // true-up is a no-op at 0% commission -- nothing to assert
    const { customer, providerUser, bookingId, depositAmount } = await quotedBooking(4700);
    const total = depositAmount + 4700;
    const trueCommission = +(total * RATE).toFixed(2);
    const diff = +(trueCommission - depositAmount).toFixed(2);
    expect(diff).toBeGreaterThan(0); // this test only makes sense when the flat deposit undershoots

    const res = await request(app).patch(`/api/services/market/bookings/${bookingId}/approve-quote`)
      .set('Authorization', `Bearer ${customer.token}`).send();
    expect(res.status).toBe(200);
    expect((await db('service_bookings').where({ id: bookingId }).first()).status).toBe('confirmed');

    const providerAccount = await db('ledger_accounts').where({ owner_type: 'user', owner_id: providerUser.user.id }).first();
    expect(Number(providerAccount.pending_balance)).toBe(-diff);
  });

  it('credits the excess to the provider when the flat deposit overshoots a small job', async () => {
    // A tiny remaining amount makes the flat deposit bigger than any
    // realistic commission rate's share of the (small) total.
    const { customer, providerUser, bookingId, depositAmount } = await quotedBooking(1);
    const total = depositAmount + 1;
    const trueCommission = +(total * RATE).toFixed(2);
    const diff = +(trueCommission - depositAmount).toFixed(2);
    expect(diff).toBeLessThan(0); // this test only makes sense when the flat deposit overshoots

    const res = await request(app).patch(`/api/services/market/bookings/${bookingId}/approve-quote`)
      .set('Authorization', `Bearer ${customer.token}`).send();
    expect(res.status).toBe(200);

    const providerAccount = await db('ledger_accounts').where({ owner_type: 'user', owner_id: providerUser.user.id }).first();
    expect(Number(providerAccount.pending_balance)).toBe(-diff); // diff is negative -> a positive credit
  });
});

describe('PATCH /api/services/market/bookings/:id/confirm-done -- dual confirmation', () => {
  async function inProgressBooking() {
    const b = await makeOpenBooking();
    await payDeposit(b.bookingId, b.depositAmount);
    await request(app).patch(`/api/services/market/bookings/${b.bookingId}/quote`)
      .set('Authorization', `Bearer ${b.providerUser.token}`).send({ remaining_amount: 4700 });
    await request(app).patch(`/api/services/market/bookings/${b.bookingId}/approve-quote`)
      .set('Authorization', `Bearer ${b.customer.token}`).send();
    await request(app).patch(`/api/services/market/bookings/${b.bookingId}/status`)
      .set('Authorization', `Bearer ${b.providerUser.token}`).send({ status: 'in_progress' });
    return b;
  }

  it('stays in_progress after only one side confirms, completes once both have', async () => {
    const { customer, providerUser, providerId, bookingId } = await inProgressBooking();

    const first = await request(app).patch(`/api/services/market/bookings/${bookingId}/confirm-done`)
      .set('Authorization', `Bearer ${providerUser.token}`).send();
    expect(first.status).toBe(200);
    expect(first.body.completed).toBe(false);
    expect((await db('service_bookings').where({ id: bookingId }).first()).status).toBe('in_progress');

    const second = await request(app).patch(`/api/services/market/bookings/${bookingId}/confirm-done`)
      .set('Authorization', `Bearer ${customer.token}`).send();
    expect(second.status).toBe(200);
    expect(second.body.completed).toBe(true);

    const row = await db('service_bookings').where({ id: bookingId }).first();
    expect(row.status).toBe('completed');
    expect(row.provider_confirmed_at).toBeTruthy();
    expect(row.customer_confirmed_at).toBeTruthy();

    const provider = await db('service_providers').where({ id: providerId }).first();
    expect(provider.jobs_completed).toBe(1);

    const providerAccount = await db('ledger_accounts').where({ owner_type: 'user', owner_id: providerUser.user.id }).first();
    expect(Number(providerAccount.pending_balance)).toBe(0); // everything released
  });

  it('completes the same way regardless of which side confirms first', async () => {
    const { customer, providerUser, bookingId } = await inProgressBooking();
    await request(app).patch(`/api/services/market/bookings/${bookingId}/confirm-done`)
      .set('Authorization', `Bearer ${customer.token}`).send();
    const res = await request(app).patch(`/api/services/market/bookings/${bookingId}/confirm-done`)
      .set('Authorization', `Bearer ${providerUser.token}`).send();
    expect(res.body.completed).toBe(true);
  });

  it('rejects a catalog-item booking -- that path completes through the generic status route instead', async () => {
    const owner = await makeAuthedUser({ role: 'provider' });
    const [{ id: providerId }] = await db('service_providers').insert({
      user_id: owner.user.id, name: 'Item Provider', phone: '0712345678', skills: JSON.stringify(['cleaning']),
    }).returning('id');
    const [{ id: itemId }] = await db('provider_services').insert({
      provider_id: providerId, name: 'Deep Clean', price: 3000, rate_unit: 'hour', status: 'live',
    }).returning('id');
    const { token } = await makeAuthedUser({ role: 'buyer' });
    const booking = await request(app).post('/api/services/market/bookings').set('Authorization', `Bearer ${token}`).send({
      service_item_id: itemId, location: 'Nairobi', scheduled_at: new Date(Date.now() + 86400000).toISOString(),
    });
    const res = await request(app).patch(`/api/services/market/bookings/${booking.body.id}/confirm-done`)
      .set('Authorization', `Bearer ${owner.token}`).send();
    expect(res.status).toBe(400);
  });

  it('rejects confirming a booking that is not yet in_progress', async () => {
    const { providerUser, bookingId } = await makeOpenBooking();
    const res = await request(app).patch(`/api/services/market/bookings/${bookingId}/confirm-done`)
      .set('Authorization', `Bearer ${providerUser.token}`).send();
    expect(res.status).toBe(409);
  });
});

describe('the generic status route no longer skips the quote step for an open booking', () => {
  it('rejects pending -> confirmed directly, pointing at the range and agree routes instead', async () => {
    const { providerUser, bookingId } = await makeOpenBooking();
    const res = await request(app).patch(`/api/services/market/bookings/${bookingId}/status`)
      .set('Authorization', `Bearer ${providerUser.token}`).send({ status: 'confirmed' });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/range/i);
  });

  it('rejects completing an open booking directly, pointing at confirm-done instead', async () => {
    const { providerUser, bookingId } = await makeOpenBooking();
    const res = await request(app).patch(`/api/services/market/bookings/${bookingId}/status`)
      .set('Authorization', `Bearer ${providerUser.token}`).send({ status: 'completed' });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/confirm-done/);
  });
});

// WI-47: GET /providers/me's monthly_revenue/outstanding aggregation --
// nothing computed either of these for a provider before this.
describe('GET /api/services/market/providers/me -- monthly_revenue and outstanding', () => {
  it('sums deposit+quoted for bookings confirmed this month, excludes other months and un-confirmed bookings', async () => {
    const providerUser = await makeAuthedUser({ role: 'provider' });
    const [{ id: providerId }] = await db('service_providers').insert({
      user_id: providerUser.user.id, name: 'Revenue Test Provider', phone: '0712345678', skills: JSON.stringify(['plumbing']),
    }).returning('id');
    const customer = await makeAuthedUser({ role: 'buyer' });
    const now = new Date();
    const lastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 15);

    // Confirmed this month -- counts.
    await db('service_bookings').insert({
      reference: 'REV-THIS-MONTH', customer_id: customer.user.id, provider_id: providerId, service_category: 'plumbing',
      location: 'Nairobi', scheduled_at: new Date(), deposit_amount: 200, quoted_amount: 4700,
      status: 'confirmed', confirmed_at: now,
    });
    // Confirmed last month -- excluded.
    await db('service_bookings').insert({
      reference: 'REV-LAST-MONTH', customer_id: customer.user.id, provider_id: providerId, service_category: 'plumbing',
      location: 'Nairobi', scheduled_at: lastMonth, deposit_amount: 200, quoted_amount: 9000,
      status: 'confirmed', confirmed_at: lastMonth,
    });
    // Still pending, never confirmed -- excluded (confirmed_at is null).
    await db('service_bookings').insert({
      reference: 'REV-PENDING', customer_id: customer.user.id, provider_id: providerId, service_category: 'plumbing',
      location: 'Nairobi', scheduled_at: new Date(), deposit_amount: 200, payment_status: 'paid', status: 'pending',
    });

    const res = await request(app).get('/api/services/market/providers/me').set('Authorization', `Bearer ${providerUser.token}`);
    expect(res.status).toBe(200);
    expect(res.body.monthly_revenue).toBe(4900); // 200 + 4700, this month only
  });

  it('sums deposit_amount for bookings still waiting on their deposit, excludes paid or non-pending ones', async () => {
    const providerUser = await makeAuthedUser({ role: 'provider' });
    const [{ id: providerId }] = await db('service_providers').insert({
      user_id: providerUser.user.id, name: 'Outstanding Test Provider', phone: '0712345678', skills: JSON.stringify(['plumbing']),
    }).returning('id');
    const customer = await makeAuthedUser({ role: 'buyer' });

    // Pending, deposit unpaid -- counts.
    await db('service_bookings').insert({
      reference: 'OUT-UNPAID', customer_id: customer.user.id, provider_id: providerId, service_category: 'plumbing',
      location: 'Nairobi', scheduled_at: new Date(), deposit_amount: 200, payment_status: 'unpaid', status: 'pending',
    });
    // Pending, deposit already paid -- excluded.
    await db('service_bookings').insert({
      reference: 'OUT-PAID', customer_id: customer.user.id, provider_id: providerId, service_category: 'plumbing',
      location: 'Nairobi', scheduled_at: new Date(), deposit_amount: 300, payment_status: 'paid', status: 'pending',
    });
    // Already confirmed -- excluded, not pending any more.
    await db('service_bookings').insert({
      reference: 'OUT-CONFIRMED', customer_id: customer.user.id, provider_id: providerId, service_category: 'plumbing',
      location: 'Nairobi', scheduled_at: new Date(), deposit_amount: 400, payment_status: 'paid', status: 'confirmed', confirmed_at: new Date(),
    });

    const res = await request(app).get('/api/services/market/providers/me').set('Authorization', `Bearer ${providerUser.token}`);
    expect(res.status).toBe(200);
    expect(res.body.outstanding).toBe(200);
  });
});
