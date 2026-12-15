import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';

// 2026-12-15: the owner paused host commission on stays for OMARI's launch
// free period, the same platform_settings.free_until date that already made
// agent and landlord plans free. A stay booked inside the period is frozen at
// 0% commission (the host is credited the whole stay price); the guest still
// pays the 4% service fee. Once the period ends, new bookings pay the
// listing's own rate or the standard 4% again.

let checkoutSeq = 0;
vi.mock('axios', () => ({
  default: {
    get: vi.fn(async () => ({ data: { access_token: 'fake-token' } })),
    post: vi.fn(async (url) => {
      if (url.includes('stkpush/v1/processrequest')) {
        checkoutSeq += 1;
        return { data: { CheckoutRequestID: `ws_CO_free_${Date.now()}_${checkoutSeq}`, MerchantRequestID: `m-${checkoutSeq}`, CustomerMessage: 'ok' } };
      }
      return { data: {} };
    }),
  },
}));

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');
const { setFreeUntil } = await import('../server/billing.js');
const { nairobiDateString, bookingFeeSharePercent, STAY_BOOKING_FEE_SHARE_PERCENT } = await import('../shared/stay-pricing.js');
const { stayCommissionRateOn, DEFAULT_STAY_COMMISSION_RATE } = await import('../shared/commission-rates.js');
const { staysCommissionBanner } = await import('../src/js/pages/stays.js');

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

function ymdPlus(days) {
  const [y, m, d] = nairobiDateString().split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

let seq = 0;
// 3 nights at 5,000 + 1,000 cleaning: a stay price of 16,000, a 640 guest fee.
async function makeStay({ rate = null } = {}) {
  seq += 1;
  const host = await makeAuthedUser({ role: 'host' });
  const guest = await makeAuthedUser({ role: 'buyer', phone: '0722333444' });
  const [{ id: listingId }] = await db('listings').insert({
    slug: `free-stay-${seq}-${Date.now()}`, title: `Free Period Stay ${seq}`, type: 'stay', county: 'Nairobi', town: 'Kilimani',
    price: 5000, nightly_rate: 5000, cleaning_fee: 1000, agent_id: host.user.id, status: 'live',
  }).returning('id');
  if (rate !== null) await db('stays_listings').insert({ listing_id: listingId, direct_booking_rate: rate });
  return { host, guest, listingId };
}

async function book(ctx) {
  const res = await request(app).post('/api/bookings')
    .set('Authorization', `Bearer ${ctx.guest.token}`)
    .send({ listing_id: ctx.listingId, type: 'stay', check_in: ymdPlus(30), check_out: ymdPlus(33), guests: 2, total_amount: 1 });
  expect(res.status).toBe(201);
  return db('bookings').where({ id: res.body.id }).first();
}

async function pay(ctx, booking, receipt) {
  const stk = await request(app).post('/api/mpesa/stk').set('Authorization', `Bearer ${ctx.guest.token}`)
    .send({ phone: '254708374149', booking_id: booking.id });
  expect(stk.status).toBe(200);
  const cb = await request(app).post('/api/mpesa/callback').send({
    Body: { stkCallback: { CheckoutRequestID: stk.body.checkout_request_id, ResultCode: 0, ResultDesc: 'Success',
      CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: receipt }, { Name: 'PhoneNumber', Value: '254708374149' }] } } },
  });
  expect(cb.status).toBe(200);
}

async function balance(ownerType, ownerId = null) {
  const row = await db('ledger_accounts').where({ owner_type: ownerType, owner_id: ownerId }).first();
  return row ? Number(row.available_balance) + Number(row.pending_balance) : 0;
}

describe('stayCommissionRateOn', () => {
  it('is 0 up to and including the last free day', () => {
    expect(stayCommissionRateOn('2026-12-15', '2027-02-28')).toBe(0);
    expect(stayCommissionRateOn('2027-02-28', '2027-02-28')).toBe(0);
    expect(stayCommissionRateOn('2027-02-28', '2027-02-28', 0.1)).toBe(0);
  });

  it('is the listing rate, or the standard one, outside the free period', () => {
    expect(stayCommissionRateOn('2027-03-01', '2027-02-28')).toBe(DEFAULT_STAY_COMMISSION_RATE);
    expect(stayCommissionRateOn('2027-03-01', '2027-02-28', '0.05')).toBe(0.05);
    expect(stayCommissionRateOn('2026-12-15', null)).toBe(DEFAULT_STAY_COMMISSION_RATE);
    expect(stayCommissionRateOn('2026-12-15', 'not-a-date', 0.06)).toBe(0.06);
    expect(stayCommissionRateOn('2026-12-15', null, null)).toBe(DEFAULT_STAY_COMMISSION_RATE);
    expect(stayCommissionRateOn('2026-12-15', null, 0)).toBe(0);
  });

  it('shrinks the booking fee share to the guest fee alone at 0% commission', () => {
    expect(STAY_BOOKING_FEE_SHARE_PERCENT).toBe(8);
    expect(bookingFeeSharePercent(0)).toBe(4);
  });
});

describe('a stay booked during the free period', () => {
  it('freezes 0% commission and credits the host the whole stay price', async () => {
    await setFreeUntil(db, ymdPlus(60));
    const ctx = await makeStay();
    const booking = await book(ctx);
    expect(Number(booking.commission_rate)).toBe(0);
    expect(Number(booking.commission_amount)).toBe(0);
    expect(Number(booking.service_fee_amount)).toBe(640);
    expect(Number(booking.total_amount)).toBe(16640);

    await pay(ctx, booking, 'FREE1');
    expect(await balance('user', ctx.host.user.id)).toBe(16000);
    expect(await balance('platform')).toBe(640);
  });

  it('overrides a listing\'s own rate too', async () => {
    await setFreeUntil(db, ymdPlus(60));
    const ctx = await makeStay({ rate: 0.1 });
    const booking = await book(ctx);
    expect(Number(booking.commission_rate)).toBe(0);
  });

  it('keeps 0% after the period ends, because the rate was frozen at booking', async () => {
    await setFreeUntil(db, ymdPlus(60));
    const ctx = await makeStay();
    const booking = await book(ctx);
    await setFreeUntil(db, ymdPlus(-1));
    await pay(ctx, booking, 'FREE2');
    expect(await balance('user', ctx.host.user.id)).toBe(16000);
  });
});

describe('a stay booked after the free period', () => {
  it('pays the standard 4% again', async () => {
    await setFreeUntil(db, ymdPlus(-1));
    const ctx = await makeStay();
    const booking = await book(ctx);
    expect(Number(booking.commission_rate)).toBe(0.04);
    expect(Number(booking.commission_amount)).toBe(640);
    await pay(ctx, booking, 'PAID1');
    expect(await balance('user', ctx.host.user.id)).toBe(15360);
  });
});

describe('what hosts and guests are told', () => {
  it('host booking settings report the paused commission and when it ends', async () => {
    const until = ymdPlus(60);
    await setFreeUntil(db, until);
    const host = await makeAuthedUser({ role: 'host' });
    const res = await request(app).get('/api/stays/ext/host-dashboard/booking-settings').set('Authorization', `Bearer ${host.token}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      commission_rate: 0, standard_commission_rate: 0.04, commission_free_until: until, booking_fee_share_percent: 4,
    });
  });

  it('host booking settings report the standard rate with no free period', async () => {
    const host = await makeAuthedUser({ role: 'host' });
    const res = await request(app).get('/api/stays/ext/host-dashboard/booking-settings').set('Authorization', `Bearer ${host.token}`);
    expect(res.body).toMatchObject({ commission_rate: 0.04, standard_commission_rate: 0.04, commission_free_until: null, booking_fee_share_percent: 8 });
  });

  it('booking terms give the guest preview the rate the booking will freeze', async () => {
    const ctx = await makeStay();
    let terms = await request(app).get(`/api/stays/ext/booking-terms/${ctx.listingId}`);
    expect(terms.body.commission_rate).toBe(0.04);
    await setFreeUntil(db, ymdPlus(60));
    terms = await request(app).get(`/api/stays/ext/booking-terms/${ctx.listingId}`);
    expect(terms.body.commission_rate).toBe(0);
  });

  it('the Stays page banner says no commission until the date, or the standard rate', () => {
    const free = staysCommissionBanner({ today: '2026-12-15', free_until: '2027-02-28', active: true });
    expect(free.rate).toBe('0%');
    expect(free.commission).toMatch(/^No commission until .*2027, then 4%$/);
    const ended = staysCommissionBanner({ today: '2027-03-01', free_until: '2027-02-28', active: false });
    expect(ended).toMatchObject({ rate: '4%', commission: '4% commission', keep: 'Keep 96% of every booking' });
    expect(staysCommissionBanner(null).rate).toBe('4%');
  });
});
