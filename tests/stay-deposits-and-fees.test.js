import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';

// December 2026 stay fee change and deposits.
//
// Before: the guest paid an 8% "service fee" that the ledger split like the
// rest of the booking, so the host was credited 97% of it and OMARI kept 3%
// of the whole total -- and a stay listing nobody had configured fell through
// to a 0% commission at payment time.
//
// After: the guest pays a 4% service fee that OMARI keeps in full, the host
// pays a 4% commission on the stay price, and every figure is frozen on the
// booking when it's made. A host can also let guests book with a deposit
// (50%, 30% or 20%) and pay the rest at check-in, in the app or to the host
// in person. OMARI's fees always come out of the deposit.

process.env.PAYOUTS_ENABLED = 'true';
process.env.REFUNDS_ENABLED = 'true';
process.env.LEDGER_PAYOUT_APPROVAL_THRESHOLD_KES = '1000000';

let checkoutSeq = 0;
vi.mock('axios', () => ({
  default: {
    get: vi.fn(async () => ({ data: { access_token: 'fake-token' } })),
    post: vi.fn(async (url) => {
      if (url.includes('stkpush/v1/processrequest')) {
        checkoutSeq += 1;
        return { data: { CheckoutRequestID: `ws_CO_dep_${Date.now()}_${checkoutSeq}`, MerchantRequestID: `m-${checkoutSeq}`, CustomerMessage: 'ok' } };
      }
      return { data: {} };
    }),
  },
}));
vi.mock('../server/mpesaB2C.js', () => ({
  initiateB2C: vi.fn(async () => ({ ConversationID: 'AG_dep_conv', OriginatorConversationID: 'orig_dep_conv', ResponseCode: '0' })),
}));

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');
const { releaseMaturedHolds } = await import('../server/ledger.js');
const { initDB, initExtendedDB } = await import('../server/db.js');
const axios = (await import('axios')).default;
const {
  stayPriceBreakdown, daysBetween, nairobiDateString, isStayDepositPercent,
  STAY_DEPOSIT_PERCENT_OPTIONS, MIN_STAY_DEPOSIT_PERCENT, STAY_BOOKING_FEE_SHARE_PERCENT,
} = await import('../shared/stay-pricing.js');
const { DEFAULT_STAY_COMMISSION_RATE, STAY_GUEST_SERVICE_FEE_RATE } = await import('../shared/commission-rates.js');
const { stayPaymentState, guestStayMoneyFields, hostStayPaymentSummary } = await import('../src/js/stay-payment-state.js');

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); axios.post.mockClear(); });

function ymdPlus(days) {
  const [y, m, d] = nairobiDateString().split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

let seq = 0;

// 3 nights at 5,000 + 1,000 cleaning: a stay price of 16,000. The guest pays
// 16,000 + 640 (4% fee) = 16,640. The host's commission is 640. OMARI keeps
// 1,280; the host earns 15,360.
async function bookStay({ depositPercent = null, checkInInDays = 30, rate = null, nightly = 5000, cleaning = 1000 } = {}) {
  seq += 1;
  const host = await makeAuthedUser({ role: 'host' });
  const guest = await makeAuthedUser({ role: 'buyer', phone: '0722333444' });
  const [{ id: listingId }] = await db('listings').insert({
    slug: `dep-stay-${seq}-${Date.now()}`, title: `Deposit Stay ${seq}`, type: 'stay', county: 'Nairobi', town: 'Kilimani',
    price: nightly, nightly_rate: nightly, cleaning_fee: cleaning, agent_id: host.user.id, status: 'live',
  }).returning('id');
  if (rate !== null) await db('stays_listings').insert({ listing_id: listingId, direct_booking_rate: rate });
  if (depositPercent !== null) {
    const put = await request(app).put('/api/stays/ext/host-dashboard/booking-settings')
      .set('Authorization', `Bearer ${host.token}`).send({ deposit_percent: depositPercent });
    expect(put.status).toBe(200);
  }
  const res = await request(app).post('/api/bookings')
    .set('Authorization', `Bearer ${guest.token}`)
    .send({ listing_id: listingId, type: 'stay', check_in: ymdPlus(checkInInDays), check_out: ymdPlus(checkInInDays + 3), guests: 2, total_amount: 1 });
  expect(res.status).toBe(201);
  return { host, guest, listingId, bookingId: res.body.id, created: res.body };
}

async function stk(token, body) {
  return request(app).post('/api/mpesa/stk').set('Authorization', `Bearer ${token}`).send({ phone: '254708374149', ...body });
}

function lastStkAmount() {
  const calls = axios.post.mock.calls.filter(c => c[0].includes('stkpush/v1/processrequest'));
  return calls[calls.length - 1][1].Amount;
}

async function confirmPayment(checkoutId, receipt) {
  const res = await request(app).post('/api/mpesa/callback').send({
    Body: { stkCallback: { CheckoutRequestID: checkoutId, ResultCode: 0, ResultDesc: 'Success',
      CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: receipt }, { Name: 'PhoneNumber', Value: '254708374149' }] } } },
  });
  expect(res.status).toBe(200);
}

async function payDeposit(ctx, receipt = 'DEP1') {
  const res = await stk(ctx.guest.token, { booking_id: ctx.bookingId });
  expect(res.status).toBe(200);
  await confirmPayment(res.body.checkout_request_id, receipt);
}

async function balances(ownerType, ownerId = null) {
  const row = await db('ledger_accounts').where({ owner_type: ownerType, owner_id: ownerId }).first();
  return row ? { available: Number(row.available_balance), pending: Number(row.pending_balance) } : { available: 0, pending: 0 };
}

describe('stayPriceBreakdown', () => {
  const base = { nightlyRate: 5000, nights: 3, cleaningFee: 1000 };

  it('charges the guest a 4% fee and the host a 4% commission on the stay price', () => {
    expect(DEFAULT_STAY_COMMISSION_RATE).toBe(0.04);
    expect(STAY_GUEST_SERVICE_FEE_RATE).toBe(0.04);
    const p = stayPriceBreakdown(base);
    expect(p).toMatchObject({
      lodging: 15000, subtotal: 16000, serviceFee: 640, commission: 640, total: 16640,
      platformFees: 1280, hostEarnings: 15360, depositPercent: 100, deposit: 16640, balance: 0,
    });
  });

  it('includes facilities in the stay price, so they carry the fee and commission', () => {
    const p = stayPriceBreakdown({ nightlyRate: 10000, nights: 1, facilitiesTotal: 7000 });
    expect([p.subtotal, p.serviceFee, p.total]).toEqual([17000, 680, 17680]);
  });

  it('splits a deposit booking into whole-shilling deposit and exact balance', () => {
    expect(stayPriceBreakdown({ ...base, depositPercent: 30 })).toMatchObject({ depositPercent: 30, deposit: 4992, balance: 11648 });
    expect(stayPriceBreakdown({ ...base, depositPercent: 20 })).toMatchObject({ deposit: 3328, balance: 13312 });
    expect(stayPriceBreakdown({ ...base, depositPercent: 50 })).toMatchObject({ deposit: 8320, balance: 8320 });
    // Rounds the deposit up, never down.
    expect(stayPriceBreakdown({ nightlyRate: 3333, nights: 1, depositPercent: 30 }).deposit).toBe(1040); // 30% of 3,466 is 1,039.8
  });

  it('never lets the deposit fall below OMARI\'s fees', () => {
    // A listing an admin put on a 25% commission: fees are 400 + 2,500 =
    // 2,900, more than 20% of the 10,400 total.
    const p = stayPriceBreakdown({ nightlyRate: 10000, nights: 1, commissionRate: 0.25, depositPercent: 20 });
    expect(p.platformFees).toBe(2900);
    expect(p.deposit).toBe(2900);
    expect(p.balance).toBe(7500);
  });

  it('applies the host\'s deposit however soon the stay starts', () => {
    // There used to be a rule forcing full payment within 7 days of check-in.
    const p = stayPriceBreakdown({ ...base, depositPercent: 30 });
    expect(p).toMatchObject({ depositPercent: 30, deposit: 4992, balance: 11648 });
    expect(p).not.toHaveProperty('shortNotice');
  });

  it('accepts any whole deposit from 0 to 100, and treats anything else as full payment', () => {
    expect(STAY_DEPOSIT_PERCENT_OPTIONS).toEqual([100, 50, 30, 20, 0]);
    expect(MIN_STAY_DEPOSIT_PERCENT).toBe(0);
    for (const good of [0, 10, 37, 99, '45']) expect(isStayDepositPercent(good)).toBe(true);
    for (const bad of [-30, 101, 2.5, 'abc', null, '', undefined, true]) {
      expect(isStayDepositPercent(bad)).toBe(false);
      expect(stayPriceBreakdown({ ...base, depositPercent: bad })).toMatchObject({ depositPercent: 100, balance: 0 });
    }
    expect(stayPriceBreakdown({ ...base, depositPercent: 37 })).toMatchObject({ depositPercent: 37, deposit: 6157, balance: 10483, feesOnly: false });
  });

  it('at 0%, or below OMARI\'s fees, the guest pays just the booking fee and the host\'s share at check-in', () => {
    // OMARI's fees: 4% service fee + 4% commission on 16,000 = 1,280, about 8% of 16,640.
    expect(STAY_BOOKING_FEE_SHARE_PERCENT).toBe(8);
    for (const pct of [0, 5, 7]) {
      expect(stayPriceBreakdown({ ...base, depositPercent: pct }))
        .toMatchObject({ depositPercent: pct, deposit: 1280, balance: 15360, hostEarnings: 15360, feesOnly: true });
    }
    expect(stayPriceBreakdown({ ...base, depositPercent: 8 }).feesOnly).toBe(false);
  });

  it('counts days in Kenyan dates whatever the machine\'s time zone', () => {
    // 22:30 UTC on 1 December is already 2 December in Nairobi (UTC+3).
    expect(nairobiDateString(new Date('2026-12-01T22:30:00Z'))).toBe('2026-12-02');
    expect(daysBetween('2026-12-02', '2026-12-09')).toBe(7);
    expect(daysBetween('2026-12-02', '2026-12-01')).toBe(-1);
    expect(daysBetween('nope', '2026-12-01')).toBeNull();
  });
});

describe('POST /api/bookings freezes the price split on a stay', () => {
  it('a host who never changed the setting gets full payment, at the standard 4% commission', async () => {
    const { bookingId, created } = await bookStay();
    const b = await db('bookings').where({ id: bookingId }).first();
    expect({
      total: Number(b.total_amount), subtotal: Number(b.subtotal_amount), fee: Number(b.service_fee_amount),
      feeRate: Number(b.service_fee_rate), commission: Number(b.commission_amount), rate: Number(b.commission_rate),
      pct: b.deposit_percent, upfront: Number(b.upfront_amount), balance: Number(b.balance_amount), status: b.balance_status,
    }).toEqual({ total: 16640, subtotal: 16000, fee: 640, feeRate: 0.04, commission: 640, rate: 0.04, pct: 100, upfront: 16640, balance: 0, status: 'none' });
    expect(created).toMatchObject({ total_amount: 16640, upfront_amount: 16640, balance_amount: 0, deposit_percent: 100 });
  });

  it('a host on a 30% deposit gets a deposit and a balance due at check-in', async () => {
    const { bookingId, created } = await bookStay({ depositPercent: 30 });
    const b = await db('bookings').where({ id: bookingId }).first();
    expect([b.deposit_percent, Number(b.upfront_amount), Number(b.balance_amount), b.balance_status]).toEqual([30, 4992, 11648, 'due']);
    expect(created).toMatchObject({ upfront_amount: 4992, balance_amount: 11648, deposit_percent: 30 });
  });

  it('a host on 0% takes only OMARI\'s booking fee up front; the host\'s whole share is due at check-in', async () => {
    const { bookingId, created } = await bookStay({ depositPercent: 0 });
    const b = await db('bookings').where({ id: bookingId }).first();
    // 15,000 nights + 1,000 cleaning = 16,000; fees 640 + 640.
    expect([b.deposit_percent, Number(b.upfront_amount), Number(b.balance_amount), b.balance_status]).toEqual([0, 1280, 15360, 'due']);
    expect(created).toMatchObject({ upfront_amount: 1280, balance_amount: 15360, deposit_percent: 0 });
  });

  it('a stay starting soon still takes the host\'s deposit', async () => {
    for (const checkInInDays of [0, 3]) {
      const { bookingId } = await bookStay({ depositPercent: 30, checkInInDays });
      const b = await db('bookings').where({ id: bookingId }).first();
      expect([b.deposit_percent, Number(b.upfront_amount), Number(b.balance_amount), b.balance_status]).toEqual([30, 4992, 11648, 'due']);
    }
  });

  it('uses the listing\'s own commission rate when it has one', async () => {
    const { bookingId } = await bookStay({ rate: 0.05 });
    const b = await db('bookings').where({ id: bookingId }).first();
    expect([Number(b.commission_rate), Number(b.commission_amount)]).toEqual([0.05, 800]);
    // The guest's side is unaffected by the host's rate.
    expect(Number(b.total_amount)).toBe(16640);
  });

  it('a newly configured stay listing starts on the 4% standard rate', async () => {
    const { listingId } = await bookStay();
    await db('stays_listings').insert({ listing_id: listingId });
    const row = await db('stays_listings').where({ listing_id: listingId }).first();
    expect(Number(row.direct_booking_rate)).toBe(0.04);
  });
});

describe('paying a stay booked in full', () => {
  it('credits OMARI the fee and commission and the host the rest, held to check-in', async () => {
    const ctx = await bookStay();
    await payDeposit(ctx);
    expect(lastStkAmount()).toBe(16640);
    const b = await db('bookings').where({ id: ctx.bookingId }).first();
    expect([b.payment_status, b.status]).toEqual(['paid', 'confirmed']);

    const txn = await db('ledger_transactions').where({ source_table: 'bookings', source_id: ctx.bookingId, type: 'booking_payment' }).first();
    expect([Number(txn.amount), Number(txn.commission_rate)]).toEqual([16640, 0.04]);
    expect(await balances('platform')).toEqual({ available: 0, pending: 1280 });
    expect(await balances('user', ctx.host.user.id)).toEqual({ available: 0, pending: 15360 });
  });
});

describe('paying a stay booked with a deposit', () => {
  it('charges only the deposit first, with all of OMARI\'s fees taken from it', async () => {
    const ctx = await bookStay({ depositPercent: 30 });
    await payDeposit(ctx);
    expect(lastStkAmount()).toBe(4992);
    const b = await db('bookings').where({ id: ctx.bookingId }).first();
    expect([b.payment_status, b.status, b.balance_status]).toEqual(['paid', 'confirmed', 'due']);
    expect(await balances('platform')).toEqual({ available: 0, pending: 1280 });
    expect(await balances('user', ctx.host.user.id)).toEqual({ available: 0, pending: 3712 });
  });

  it('on 0%, charges just OMARI\'s fees to confirm, and nothing reaches the host yet', async () => {
    const ctx = await bookStay({ depositPercent: 0 });
    await payDeposit(ctx);
    expect(lastStkAmount()).toBe(1280);
    const b = await db('bookings').where({ id: ctx.bookingId }).first();
    expect([b.payment_status, b.status, b.balance_status]).toEqual(['paid', 'confirmed', 'due']);
    expect(await balances('platform')).toEqual({ available: 0, pending: 1280 });
    expect(await balances('user', ctx.host.user.id)).toEqual({ available: 0, pending: 0 });
  });

  it('refuses a balance payment before the deposit is paid', async () => {
    const ctx = await bookStay({ depositPercent: 30 });
    const res = await stk(ctx.guest.token, { source_table: 'booking_balances', source_id: ctx.bookingId });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('Pay the deposit first');
  });

  it('only lets the guest who booked pay the balance', async () => {
    const ctx = await bookStay({ depositPercent: 30 });
    await payDeposit(ctx);
    const stranger = await makeAuthedUser({ role: 'buyer' });
    const res = await stk(stranger.token, { source_table: 'booking_balances', source_id: ctx.bookingId });
    expect(res.status).toBe(403);
  });

  it('collects the balance in the app, credits it all to the host and tells both sides', async () => {
    const ctx = await bookStay({ depositPercent: 30 });
    await payDeposit(ctx);
    const res = await stk(ctx.guest.token, { source_table: 'booking_balances', source_id: ctx.bookingId });
    expect(res.status).toBe(200);
    expect(lastStkAmount()).toBe(11648);
    const mtx = await db('mpesa_transactions').where({ checkout_request_id: res.body.checkout_request_id }).first();
    expect([mtx.source_table, mtx.source_id, mtx.booking_id, Number(mtx.amount)]).toEqual(['booking_balances', ctx.bookingId, null, 11648]);

    await confirmPayment(res.body.checkout_request_id, 'BAL1');
    const b = await db('bookings').where({ id: ctx.bookingId }).first();
    expect([b.balance_status, b.balance_mpesa_ref]).toEqual(['paid', 'BAL1']);
    expect(b.balance_paid_at).toBeTruthy();

    const txn = await db('ledger_transactions').where({ source_table: 'booking_balances', source_id: ctx.bookingId, type: 'booking_balance' }).first();
    expect(Number(txn.amount)).toBe(11648);
    expect(await balances('platform')).toEqual({ available: 0, pending: 1280 });
    expect(await balances('user', ctx.host.user.id)).toEqual({ available: 0, pending: 15360 });

    const hostNote = await db('notifications').where({ user_id: ctx.host.user.id, type: 'booking_balance_paid' }).first();
    expect(hostNote.text).toMatch(/Don't collect it at check-in/);
    expect(await db('notifications').where({ user_id: ctx.guest.user.id, type: 'booking_balance_paid' }).first()).toBeTruthy();

    // Nothing left to pay.
    const again = await stk(ctx.guest.token, { source_table: 'booking_balances', source_id: ctx.bookingId });
    expect(again.status).toBe(409);
  });

  it('releases the deposit share and the in-app balance together once check-in arrives', async () => {
    const ctx = await bookStay({ depositPercent: 30 });
    await payDeposit(ctx);
    const res = await stk(ctx.guest.token, { source_table: 'booking_balances', source_id: ctx.bookingId });
    await confirmPayment(res.body.checkout_request_id, 'BAL2');

    await releaseMaturedHolds();
    expect(await balances('user', ctx.host.user.id)).toEqual({ available: 0, pending: 15360 }); // check-in still a month away

    await db('bookings').where({ id: ctx.bookingId }).update({ check_in: '2020-01-01' });
    await releaseMaturedHolds();
    expect(await balances('user', ctx.host.user.id)).toEqual({ available: 15360, pending: 0 });
    expect(await balances('platform')).toEqual({ available: 1280, pending: 0 });
  });

  it('a cancellation unwinds both payments and the guest\'s refund covers both', async () => {
    const ctx = await bookStay({ depositPercent: 30 });
    await payDeposit(ctx);
    const res = await stk(ctx.guest.token, { source_table: 'booking_balances', source_id: ctx.bookingId });
    await confirmPayment(res.body.checkout_request_id, 'BAL3');

    const cancel = await request(app).patch(`/api/bookings/${ctx.bookingId}/cancel`).set('Authorization', `Bearer ${ctx.guest.token}`).send();
    expect(cancel.status).toBe(200);
    expect(cancel.body.ledger_reversed).toBe(true);
    expect(await balances('user', ctx.host.user.id)).toEqual({ available: 0, pending: 0 });
    // 30 days ahead: everything back except OMARI's 640 service fee
    // (shared/stay-cancellation.js).
    expect(await balances('platform')).toEqual({ available: 640, pending: 0 });

    const refund = await request(app).post('/api/payouts/refunds').set('Authorization', `Bearer ${ctx.guest.token}`).send({ booking_id: ctx.bookingId });
    expect(refund.status).toBe(201);
    const row = await db('payout_requests').where({ id: refund.body.id }).first();
    expect(Number(row.amount)).toBe(16000);

    // A released balance must never mature for a cancelled booking.
    await db('bookings').where({ id: ctx.bookingId }).update({ check_in: '2020-01-01' });
    await releaseMaturedHolds();
    expect(await balances('user', ctx.host.user.id)).toEqual({ available: 0, pending: 0 });
  });

  it('a cancelled booking can\'t be paid at all', async () => {
    const ctx = await bookStay({ depositPercent: 30 });
    await request(app).patch(`/api/bookings/${ctx.bookingId}/cancel`).set('Authorization', `Bearer ${ctx.guest.token}`).send();
    const res = await stk(ctx.guest.token, { booking_id: ctx.bookingId });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('This booking was cancelled');
  });

  it('there is no balance to pay on a stay booked in full', async () => {
    const ctx = await bookStay();
    await payDeposit(ctx);
    const res = await stk(ctx.guest.token, { source_table: 'booking_balances', source_id: ctx.bookingId });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Nothing due on this record');
  });
});

describe('the host marks a balance paid in person', () => {
  async function depositPaid() {
    const ctx = await bookStay({ depositPercent: 30 });
    await payDeposit(ctx);
    return ctx;
  }
  const mark = (ctx, token) => request(app)
    .patch(`/api/stays/ext/host-dashboard/bookings/${ctx.bookingId}/balance-received`)
    .set('Authorization', `Bearer ${token}`).send();

  it('settles the balance without touching the ledger and tells the guest', async () => {
    const ctx = await depositPaid();
    const res = await mark(ctx, ctx.host.token);
    expect(res.status).toBe(200);
    const b = await db('bookings').where({ id: ctx.bookingId }).first();
    expect([b.balance_status, b.balance_marked_by]).toEqual(['paid_to_host', ctx.host.user.id]);
    expect(await db('ledger_transactions').where({ source_table: 'booking_balances' }).first()).toBeUndefined();
    expect(await balances('user', ctx.host.user.id)).toEqual({ available: 0, pending: 3712 });
    expect(await db('notifications').where({ user_id: ctx.guest.user.id, type: 'booking_balance_received' }).first()).toBeTruthy();

    // The guest is no longer asked to pay it in the app.
    const stkRes = await stk(ctx.guest.token, { source_table: 'booking_balances', source_id: ctx.bookingId });
    expect(stkRes.status).toBe(409);
  });

  it('is only open to the listing\'s own host', async () => {
    const ctx = await depositPaid();
    const otherHost = await makeAuthedUser({ role: 'host' });
    expect((await mark(ctx, otherHost.token)).status).toBe(404);
    expect((await mark(ctx, ctx.guest.token)).status).toBe(404);
  });

  it('refuses before the deposit, after an in-app payment, on a cancelled booking, and with no balance', async () => {
    const unpaid = await bookStay({ depositPercent: 30 });
    expect((await mark(unpaid, unpaid.host.token)).body.error).toBe('The guest has not paid the deposit yet');

    const inApp = await depositPaid();
    const res = await stk(inApp.guest.token, { source_table: 'booking_balances', source_id: inApp.bookingId });
    await confirmPayment(res.body.checkout_request_id, 'BAL4');
    expect((await mark(inApp, inApp.host.token)).body.error).toBe('The guest already paid the balance in the app');

    const cancelled = await depositPaid();
    await request(app).patch(`/api/bookings/${cancelled.bookingId}/cancel`).set('Authorization', `Bearer ${cancelled.guest.token}`).send();
    expect((await mark(cancelled, cancelled.host.token)).body.error).toBe('This booking was cancelled');

    const full = await bookStay();
    await payDeposit(full);
    expect((await mark(full, full.host.token)).body.error).toBe('There is no balance due on this booking');
  });

  it('waits while the guest has a balance prompt open on their phone', async () => {
    const ctx = await depositPaid();
    const res = await stk(ctx.guest.token, { source_table: 'booking_balances', source_id: ctx.bookingId });
    expect(res.status).toBe(200);
    const marked = await mark(ctx, ctx.host.token);
    expect(marked.status).toBe(409);
    expect(marked.body.error).toMatch(/paying the balance in the app right now/);
  });

  it('a balance payment that lands after the host marked it is credited back to the guest', async () => {
    const ctx = await depositPaid();
    const res = await stk(ctx.guest.token, { source_table: 'booking_balances', source_id: ctx.bookingId });
    // The host marks it after the in-app window has passed.
    await db('mpesa_transactions').where({ checkout_request_id: res.body.checkout_request_id })
      .update({ created_at: db.raw("now() - interval '10 minutes'") });
    expect((await mark(ctx, ctx.host.token)).status).toBe(200);

    await confirmPayment(res.body.checkout_request_id, 'LATE1');
    const b = await db('bookings').where({ id: ctx.bookingId }).first();
    expect(b.balance_status).toBe('paid_to_host');
    expect(await balances('user', ctx.host.user.id)).toEqual({ available: 0, pending: 3712 });
    expect(await balances('user', ctx.guest.user.id)).toEqual({ available: 11648, pending: 0 });
    const mtx = await db('mpesa_transactions').where({ checkout_request_id: res.body.checkout_request_id }).first();
    const over = await db('ledger_transactions').where({ type: 'booking_overpayment', source_table: 'mpesa_transactions', source_id: mtx.id }).first();
    expect(Number(over.amount)).toBe(11648);
    expect(await db('notifications').where({ user_id: ctx.guest.user.id, type: 'booking_balance_overpaid' }).first()).toBeTruthy();
  });
});

describe('host booking settings', () => {
  it('default to full payment and accept any whole percentage from 0 to 100', async () => {
    const host = await makeAuthedUser({ role: 'host' });
    const get = await request(app).get('/api/stays/ext/host-dashboard/booking-settings').set('Authorization', `Bearer ${host.token}`);
    expect(get.status).toBe(200);
    expect(get.body).toMatchObject({ deposit_percent: 100, options: [100, 50, 30, 20, 0], min_deposit_percent: 0, booking_fee_share_percent: 8, commission_rate: 0.04, service_fee_rate: 0.04 });

    for (const bad of [-1, 101, 12.5, 'abc', null]) {
      const res = await request(app).put('/api/stays/ext/host-dashboard/booking-settings').set('Authorization', `Bearer ${host.token}`).send({ deposit_percent: bad });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Choose a deposit from 0% to 100%, in whole numbers.');
    }
    for (const pct of [0, 75, 20]) {
      const ok = await request(app).put('/api/stays/ext/host-dashboard/booking-settings').set('Authorization', `Bearer ${host.token}`).send({ deposit_percent: pct });
      expect(ok.status).toBe(200);
      const after = await request(app).get('/api/stays/ext/host-dashboard/booking-settings').set('Authorization', `Bearer ${host.token}`);
      expect(after.body.deposit_percent).toBe(pct);
    }
    expect((await request(app).get('/api/stays/ext/host-dashboard/booking-settings')).status).toBe(401);
  });

  it('changing the setting leaves bookings already made alone', async () => {
    const ctx = await bookStay({ depositPercent: 30 });
    await request(app).put('/api/stays/ext/host-dashboard/booking-settings').set('Authorization', `Bearer ${ctx.host.token}`).send({ deposit_percent: 100 });
    await payDeposit(ctx);
    expect(lastStkAmount()).toBe(4992);
  });

  it('are public per listing as booking terms', async () => {
    const ctx = await bookStay({ depositPercent: 50 });
    const res = await request(app).get(`/api/stays/ext/booking-terms/${ctx.listingId}`);
    expect(res.status).toBe(200);
    // commission_rate: the rate this booking would freeze today, so the
    // preview's smallest deposit matches (0 during the launch free period,
    // see stay-commission-free-period.test.js).
    expect(res.body).toEqual({ deposit_percent: 50, service_fee_rate: 0.04, commission_rate: 0.04, deals: [] });
    expect((await request(app).get('/api/stays/ext/booking-terms/999999')).status).toBe(404);
  });
});

describe('host reports count the stay price, not the guest fee', () => {
  it('the KRA report, dashboard stats and bookings list use the frozen figures', async () => {
    const ctx = await bookStay({ depositPercent: 30 });
    await payDeposit(ctx);
    const year = Number(ymdPlus(30).slice(0, 4));

    const kra = await request(app).get(`/api/stays/ext/kra-report?year=${year}`).set('Authorization', `Bearer ${ctx.host.token}`);
    expect(kra.status).toBe(200);
    expect(kra.body.summary).toMatchObject({ total_bookings: 1, gross_income: 16000, platform_commission: 640, net_income: 15360 });
    const month = ymdPlus(30).slice(0, 7);
    expect(kra.body.monthly_breakdown[month]).toEqual({ bookings: 1, gross: 16000, net: 15360 });

    const list = await request(app).get('/api/stays/ext/host-dashboard/bookings').set('Authorization', `Bearer ${ctx.host.token}`);
    expect(list.status).toBe(200);
    expect(list.body[0]).toMatchObject({ balance_status: 'due', deposit_percent: 30 });
    expect(Number(list.body[0].upfront_amount)).toBe(4992);
    expect(Number(list.body[0].balance_amount)).toBe(11648);
  });
});

describe('the December 2026 commission migration', () => {
  it('moves listings on the old 3% standard to 4% once, and leaves other rates alone', async () => {
    const host = await makeAuthedUser({ role: 'host' });
    const ids = [];
    for (const n of [1, 2]) {
      const [{ id }] = await db('listings').insert({
        slug: `mig-${n}-${Date.now()}`, title: `Mig ${n}`, type: 'stay', county: 'Nairobi', town: 'Kilimani',
        price: 1000, agent_id: host.user.id, status: 'live',
      }).returning('id');
      ids.push(id);
    }
    await db('stays_listings').insert([{ listing_id: ids[0], direct_booking_rate: 0.03 }, { listing_id: ids[1], direct_booking_rate: 0.05 }]);

    // The migration is tied to creating host_booking_settings, so recreate
    // that condition: a database from before this change.
    await db.schema.dropTableIfExists('host_booking_settings');
    await initDB();
    await initExtendedDB();
    const rows = Object.fromEntries((await db('stays_listings').select('listing_id', 'direct_booking_rate')).map(r => [r.listing_id, Number(r.direct_booking_rate)]));
    expect(rows).toEqual({ [ids[0]]: 0.04, [ids[1]]: 0.05 });
    expect(await db.schema.hasTable('host_booking_settings')).toBe(true);

    // A later boot never touches a rate someone sets back to 3% on purpose.
    await db('stays_listings').where({ listing_id: ids[1] }).update({ direct_booking_rate: 0.03 });
    await initExtendedDB();
    expect(Number((await db('stays_listings').where({ listing_id: ids[1] }).first()).direct_booking_rate)).toBe(0.03);
  });
});

describe('stay-payment-state (what the guest and host views show)', () => {
  const row = over => ({ type: 'stay', status: 'confirmed', payment_status: 'paid', total_amount: '16640.00', ...over });

  it('a stay paid in full up front has no balance', () => {
    const s = stayPaymentState(row({ upfront_amount: '16640.00', balance_amount: '0.00', balance_status: 'none' }));
    expect([s.stage, s.hasDeposit, s.amountDue]).toEqual(['paid', false, 0]);
    expect(guestStayMoneyFields(row({}))).toEqual([['Total Paid', 'KES 16,640']]);
  });

  it('walks a deposit booking from deposit due to paid in full', () => {
    const dep = { upfront_amount: '4992.00', balance_amount: '11648.00', deposit_percent: 30 };
    const due = stayPaymentState(row({ ...dep, payment_status: 'unpaid', status: 'pending', balance_status: 'due' }));
    expect([due.stage, due.amountDue]).toEqual(['deposit_due', 4992]);
    const balanceDue = stayPaymentState(row({ ...dep, balance_status: 'due' }));
    expect([balanceDue.stage, balanceDue.amountDue]).toEqual(['balance_due', 11648]);
    expect(guestStayMoneyFields(row({ ...dep, balance_status: 'due' })))
      .toEqual([['Deposit Paid', 'KES 4,992'], ['Balance Due at Check-in', 'KES 11,648']]);
    expect(guestStayMoneyFields(row({ ...dep, balance_status: 'paid_to_host' })))
      .toEqual([['Deposit Paid', 'KES 4,992'], ['Balance', 'Paid to your host']]);
    expect(stayPaymentState(row({ ...dep, balance_status: 'paid' })).balancePaidHow).toBe('app');
  });

  it('calls a fee-only upfront payment a booking fee, not a deposit', () => {
    const fee = { upfront_amount: '1280.00', balance_amount: '15360.00', deposit_percent: 0, balance_status: 'due' };
    expect(stayPaymentState(row(fee)).feesOnly).toBe(true);
    expect(guestStayMoneyFields(row(fee))).toEqual([['Booking Fee Paid', 'KES 1,280'], ['Balance Due at Check-in', 'KES 15,360']]);
    const host = hostStayPaymentSummary(row(fee));
    expect(host.pill.label).toBe('Booking Fee Paid');
    expect(host.lines[0]).toBe('Booking fee paid KES 1,280');
    expect(stayPaymentState(row({ upfront_amount: '4992.00', balance_amount: '11648.00', deposit_percent: 30, balance_status: 'due' })).feesOnly).toBe(false);
  });

  it('a booking made before deposits existed still reads as before', () => {
    expect(stayPaymentState(row({ payment_status: 'unpaid', status: 'pending' }))).toMatchObject({ stage: 'payment_due', amountDue: 16640, hasDeposit: false });
    expect(stayPaymentState(row({ status: 'cancelled' })).stage).toBe('cancelled');
  });

  it('gives the host a status, the money lines and whether they can mark the balance received', () => {
    const summary = hostStayPaymentSummary(row({
      upfront_amount: '4992.00', balance_amount: '11648.00', balance_status: 'due',
      subtotal_amount: '16000.00', commission_amount: '640.00',
    }));
    expect(summary.pill).toEqual({ cls: 'mid', label: 'Deposit Paid' });
    expect(summary.lines).toEqual(['Deposit paid KES 4,992', 'KES 11,648 due at check-in', 'You earn KES 15,360']);
    expect(summary.canMarkBalanceReceived).toBe(true);
    const settled = hostStayPaymentSummary(row({ upfront_amount: '4992', balance_amount: '11648', balance_status: 'paid_to_host' }));
    expect([settled.pill.label, settled.lines[1], settled.canMarkBalanceReceived]).toEqual(['Paid in Full', 'Balance paid to you', false]);
    expect(hostStayPaymentSummary(row({})).pill.label).toBe('Paid');
  });
});
