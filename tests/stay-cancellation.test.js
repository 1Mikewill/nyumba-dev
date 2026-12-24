// Stay cancellation policy, unpaid expiry and completion (2026-12-25).
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';

process.env.PAYOUTS_ENABLED = 'true';
process.env.REFUNDS_ENABLED = 'true';
process.env.LEDGER_PAYOUT_APPROVAL_THRESHOLD_KES = '1000000';

let checkoutSeq = 0;
vi.mock('axios', () => ({
  default: {
    get: vi.fn(async () => ({ data: { access_token: 'fake-token' } })),
    post: vi.fn(async url => (url.includes('stkpush/v1/processrequest')
      ? { data: { CheckoutRequestID: `ws_CO_cx_${Date.now()}_${checkoutSeq += 1}`, MerchantRequestID: `m-${checkoutSeq}`, CustomerMessage: 'ok' } }
      : { data: { ResultCode: '1032', ResultDesc: 'Request cancelled by user' } })),
  },
}));
vi.mock('../server/mpesaB2C.js', () => ({
  initiateB2C: vi.fn(async () => ({ ConversationID: 'AG_cx', OriginatorConversationID: 'orig_cx', ResponseCode: '0' })),
}));

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');
const { releaseMaturedHolds } = await import('../server/ledger.js');
const { expireUnpaidStays, completeFinishedStays } = await import('../server/stayCancellation.js');
const { nairobiDateString } = await import('../shared/stay-pricing.js');
const { guestCancellationTier, splitCancelledStay } = await import('../shared/stay-cancellation.js');
const { initiateB2C } = await import('../server/mpesaB2C.js');

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); initiateB2C.mockClear(); });

const ymdPlus = days => new Date(Date.parse(`${nairobiDateString()}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
const as = (method, path, token, body = {}) => request(app)[method](path).set('Authorization', `Bearer ${token}`).send(body);

// 2 nights at 5,000: the guest pays 10,400 (400 is OMARI's fee), the host's
// commission is 400.
let seq = 0;
async function book({ inDays = 30, depositPercent = null, listing = null } = {}) {
  seq += 1;
  const host = listing?.host || await makeAuthedUser({ role: 'host' });
  const guest = await makeAuthedUser({ role: 'buyer', phone: '0722333444' });
  const listingId = listing?.listingId || (await db('listings').insert({
    slug: `cx-${seq}-${Date.now()}`, title: `Stay ${seq}`, type: 'stay', county: 'Nairobi', town: 'Kilimani',
    price: 5000, nightly_rate: 5000, agent_id: host.user.id, status: 'live',
  }).returning('id'))[0].id;
  if (depositPercent !== null) await as('put', '/api/stays/ext/host-dashboard/booking-settings', host.token, { deposit_percent: depositPercent });
  const res = await as('post', '/api/bookings', guest.token, { listing_id: listingId, type: 'stay', check_in: ymdPlus(inDays), check_out: ymdPlus(inDays + 2), guests: 2 });
  expect(res.status).toBe(201);
  return { host, guest, listingId, bookingId: res.body.id };
}
async function prompt(ctx, body = { booking_id: ctx.bookingId }) {
  const res = await as('post', '/api/mpesa/stk', ctx.guest.token, { phone: '254708374149', ...body });
  expect(res.status).toBe(200);
  return res.body.checkout_request_id;
}
async function confirm(checkoutId, receipt = `R${Date.now()}`) {
  const res = await request(app).post('/api/mpesa/callback').send({ Body: { stkCallback: { CheckoutRequestID: checkoutId, ResultCode: 0, ResultDesc: 'ok',
    CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: receipt }] } } } });
  expect(res.status).toBe(200);
}
const pay = async (ctx, body) => confirm(await prompt(ctx, body));
async function paidStay(opts) { const ctx = await book(opts); await pay(ctx); return ctx; }
const row = id => db('bookings').where({ id }).first();
async function balance(ownerType, ownerId = null) {
  const a = await db('ledger_accounts').where({ owner_type: ownerType, owner_id: ownerId }).first();
  return a ? { available: Number(a.available_balance), pending: Number(a.pending_balance) } : { available: 0, pending: 0 };
}
const cancel = (ctx, who = ctx.guest) => as('patch', `/api/bookings/${ctx.bookingId}/cancel`, who.token);
// Every shilling is accounted for: all accounts together sum to zero.
async function expectBalanced() {
  const [{ s }] = await db('ledger_accounts').select(db.raw('coalesce(sum(available_balance + pending_balance), 0)::float as s'));
  expect(s).toBe(0);
}

describe('the policy', () => {
  const at = iso => new Date(iso);
  it('moves at exactly 7 days, 48 hours and 2 pm on the day', () => {
    const p = iso => guestCancellationTier('2027-03-10', at(iso));
    expect(p('2027-03-03T14:00:00+03:00').percent).toBe(100);
    expect(p('2027-03-03T14:00:01+03:00').percent).toBe(50);
    expect(p('2027-03-08T14:00:00+03:00').percent).toBe(50);
    expect(p('2027-03-08T14:00:01+03:00').percent).toBe(0);
    expect(p('2027-03-10T13:59:59+03:00').started).toBe(false);
    expect(p('2027-03-10T14:00:00+03:00').started).toBe(true);
  });
  it('always splits into parts that add up to what was paid', () => {
    for (const paid of [400, 801, 3120, 10400, 99999]) for (const percent of [100, 50, 0]) for (const commissionRate of [0, 0.04]) {
      const s = splitCancelledStay({ paid, serviceFee: 400, commissionRate, percent, byGuest: true });
      expect(s.refund + s.host + s.platform).toBe(paid);
      expect(Math.min(s.refund, s.host, s.platform)).toBeGreaterThanOrEqual(0);
      expect(s.platform).toBeGreaterThanOrEqual(400);
    }
    expect(splitCancelledStay({ paid: 10400, serviceFee: 400, commissionRate: 0.04, percent: 0, byGuest: false })).toEqual({ refund: 10400, host: 0, platform: 0 });
  });
});

describe('a guest cancels a paid stay', () => {
  it.each([
    [30, 10000, 0, 400],
    [5, 5000, 4800, 600],
    [1, 0, 9600, 800],
  ])('%i days ahead refunds %i, host keeps %i, OMARI keeps %i', async (inDays, refund, host, platform) => {
    const ctx = await paidStay({ inDays });
    const listed = (await request(app).get('/api/bookings').set('Authorization', `Bearer ${ctx.guest.token}`)).body[0];
    expect(listed.cancellation).toMatchObject({ can_cancel: true, refund, paid: 10400 });
    const res = await cancel(ctx);
    expect(res.status).toBe(200);
    expect(res.body.refund_amount).toBe(refund);
    expect(await balance('user', ctx.host.user.id)).toEqual({ available: host, pending: 0 });
    expect(await balance('platform')).toEqual({ available: platform, pending: 0 });

    const claim = await as('post', '/api/payouts/refunds', ctx.guest.token, { booking_id: ctx.bookingId });
    if (refund) {
      expect(claim.status).toBe(201);
      expect(initiateB2C.mock.calls[0][0].amount).toBe(refund);
      expect((await as('post', '/api/payouts/refunds', ctx.guest.token, { booking_id: ctx.bookingId })).status).toBe(409);
    } else {
      expect(claim.status).toBe(409);
      expect(initiateB2C).not.toHaveBeenCalled();
    }
    await expectBalanced();
    // Later sweeps never pay the host a second time.
    await db('bookings').where({ id: ctx.bookingId }).update({ check_in: '2020-01-01' });
    await releaseMaturedHolds();
    expect((await balance('user', ctx.host.user.id)).available).toBe(host);
  });

  it('covers a balance paid in the app too', async () => {
    const ctx = await paidStay({ inDays: 5, depositPercent: 30 });
    await pay(ctx, { source_table: 'booking_balances', source_id: ctx.bookingId });
    expect((await cancel(ctx)).body.refund_amount).toBe(5000);
    expect(await balance('user', ctx.host.user.id)).toEqual({ available: 4800, pending: 0 });
    await expectBalanced();
  });

  it('can’t cancel once the stay has started or finished, so can’t take the money back afterwards', async () => {
    const ctx = await paidStay();
    await db('bookings').where({ id: ctx.bookingId }).update({ check_in: ymdPlus(-3), check_out: ymdPlus(-1) });
    expect((await cancel(ctx)).status).toBe(409);
    await releaseMaturedHolds();
    expect(await completeFinishedStays()).toBe(1);
    expect((await row(ctx.bookingId)).status).toBe('completed');
    expect((await cancel(ctx)).status).toBe(400);
    expect((await as('post', '/api/payouts/refunds', ctx.guest.token, { booking_id: ctx.bookingId })).status).toBe(409);
    expect((await balance('user', ctx.host.user.id)).available).toBe(9600);
  });

  it('two cancels at once settle it once', async () => {
    const ctx = await paidStay({ inDays: 5 });
    await Promise.all([cancel(ctx), cancel(ctx)]);
    expect(await balance('user', ctx.host.user.id)).toEqual({ available: 4800, pending: 0 });
    await expectBalanced();
  });

  it('counts what the host kept, and only that, as income', async () => {
    const full = await paidStay({ inDays: 30 });
    await cancel(full);
    const listing = { host: full.host, listingId: full.listingId };
    const late = await book({ inDays: 5, listing }); await pay(late); await cancel(late);
    const year = Number(ymdPlus(5).slice(0, 4));
    const report = await request(app).get(`/api/stays/ext/kra-report?year=${year}`).set('Authorization', `Bearer ${full.host.token}`);
    expect(report.status).toBe(200);
    expect(report.body.summary).toMatchObject({ total_bookings: 1, gross_income: 4800, platform_commission: 0, net_income: 4800 });
  });
});

describe('the host or OMARI cancels', () => {
  const hostCancel = (ctx, token = ctx.host.token, reason = 'The house flooded') => as('patch', `/api/stays/ext/host-dashboard/bookings/${ctx.bookingId}/cancel`, token, { reason });

  it('refunds everything, OMARI’s fee included, however late', async () => {
    const ctx = await paidStay({ inDays: 1 });
    const res = await hostCancel(ctx);
    expect(res.status).toBe(200);
    expect(res.body.refund_amount).toBe(10400);
    expect(await balance('user', ctx.host.user.id)).toEqual({ available: 0, pending: 0 });
    expect(await balance('platform')).toEqual({ available: 0, pending: 0 });
    const note = await db('notifications').where({ user_id: ctx.guest.user.id, type: 'booking_cancelled' }).first();
    expect(note.text).toContain('The house flooded');
    // The dates are free again.
    await book({ inDays: 1, listing: { host: ctx.host, listingId: ctx.listingId } });
  });

  it('refuses another host, a missing reason, and a stay that starts today', async () => {
    const ctx = await paidStay({ inDays: 3 });
    const other = await makeAuthedUser({ role: 'host' });
    expect((await hostCancel(ctx, other.token)).status).toBe(404);
    expect((await hostCancel(ctx, ctx.guest.token)).status).toBe(404);
    expect((await hostCancel(ctx, ctx.host.token, '')).status).toBe(400);
    await db('bookings').where({ id: ctx.bookingId }).update({ check_in: ymdPlus(0) });
    expect((await hostCancel(ctx)).status).toBe(409);
    expect((await row(ctx.bookingId)).status).toBe('confirmed');
  });

  it('lets an admin cancel during a stay and record a refund sent by hand, once', async () => {
    const ctx = await paidStay();
    const admin = await makeAuthedUser({ role: 'admin' });
    await db('bookings').where({ id: ctx.bookingId }).update({ check_in: ymdPlus(-1), check_out: ymdPlus(2) });
    expect((await as('patch', `/api/admin/bookings/${ctx.bookingId}/cancel`, ctx.guest.token, { reason: 'I am not admin' })).status).toBe(403);
    expect((await as('post', `/api/admin/bookings/${ctx.bookingId}/refund-sent`, admin.token, { mpesa_ref: 'SLP1234567' })).status).toBe(409);
    const res = await as('patch', `/api/admin/bookings/${ctx.bookingId}/cancel`, admin.token, { reason: 'Unsafe property' });
    expect(res.body.refund_amount).toBe(10400);
    const sent = () => as('post', `/api/admin/bookings/${ctx.bookingId}/refund-sent`, admin.token, { mpesa_ref: 'SLP1234567' });
    expect((await as('post', `/api/admin/bookings/${ctx.bookingId}/refund-sent`, admin.token, { mpesa_ref: 'x' })).status).toBe(400);
    expect((await sent()).body.amount).toBe(10400);
    expect((await sent()).status).toBe(409);
    // The guest can't be paid again through the app.
    expect((await as('post', '/api/payouts/refunds', ctx.guest.token, { booking_id: ctx.bookingId })).status).toBe(409);
    expect(initiateB2C).not.toHaveBeenCalled();
    expect(await balance('user', ctx.guest.user.id)).toEqual({ available: 0, pending: 0 });
    await expectBalanced();
    expect(await db('admin_audit_log').whereIn('action', ['booking.cancel', 'booking.refund_sent'])).toHaveLength(2);
  });
});

describe('an unpaid stay gives its dates up', () => {
  const later = min => new Date(Date.now() + min * 60000);

  it('after 30 minutes, not before, and never a paid one', async () => {
    const ctx = await book();
    const paid = await paidStay();
    expect(await expireUnpaidStays(later(29))).toBe(0);
    expect(await expireUnpaidStays(later(31))).toBe(1);
    expect(await row(ctx.bookingId)).toMatchObject({ status: 'cancelled', cancelled_by: 'expired' });
    expect((await row(paid.bookingId)).status).toBe('confirmed');
    await book({ listing: { host: ctx.host, listingId: ctx.listingId } });
  });

  it('waits for a prompt that was just sent', async () => {
    const ctx = await book();
    await prompt(ctx);
    await db('bookings').where({ id: ctx.bookingId }).update({ hold_expires_at: new Date(Date.now() - 1000) });
    expect(await expireUnpaidStays()).toBe(0);
    expect(await expireUnpaidStays(later(6))).toBe(1);
  });

  it('takes the booking back if a late payment lands and the dates are free', async () => {
    const ctx = await book();
    const id = await prompt(ctx);
    await expireUnpaidStays(later(40));
    await confirm(id);
    expect(await row(ctx.bookingId)).toMatchObject({ status: 'confirmed', payment_status: 'paid', cancelled_by: null });
    expect((await balance('user', ctx.host.user.id)).pending).toBe(9600);
  });

  it('holds a late payment for the guest if someone else has the dates', async () => {
    const ctx = await book();
    const id = await prompt(ctx);
    await expireUnpaidStays(later(40));
    const winner = await book({ listing: { host: ctx.host, listingId: ctx.listingId } });
    await pay(winner);
    await confirm(id);
    expect((await row(ctx.bookingId)).status).toBe('cancelled');
    expect((await row(winner.bookingId)).status).toBe('confirmed');
    expect((await balance('user', ctx.guest.user.id)).available).toBe(10400);
    await expectBalanced();
  });

  it('credits a payment for a stay the guest cancelled mid-prompt, or paid twice', async () => {
    const ctx = await book();
    const id = await prompt(ctx);
    await cancel(ctx);
    await confirm(id);
    expect((await row(ctx.bookingId)).status).toBe('cancelled');
    expect((await balance('user', ctx.guest.user.id)).available).toBe(10400);

    const twice = await book();
    const [a, b] = [await prompt(twice), await prompt(twice)];
    await confirm(a); await confirm(b);
    expect((await balance('user', twice.guest.user.id)).available).toBe(10400);
    expect((await balance('user', twice.host.user.id)).pending).toBe(9600);
    await expectBalanced();
  });

  it('a failed second prompt never undoes a paid or released booking', async () => {
    const ctx = await book();
    const [good, bad] = [await prompt(ctx), await prompt(ctx)];
    await confirm(good);
    await as('post', '/api/mpesa/query', ctx.guest.token, { checkout_request_id: bad });
    expect(await row(ctx.bookingId)).toMatchObject({ status: 'confirmed', payment_status: 'paid' });

    const gone = await book();
    const p = await prompt(gone);
    await expireUnpaidStays(later(40));
    await as('post', '/api/mpesa/query', gone.guest.token, { checkout_request_id: p });
    expect((await row(gone.bookingId)).status).toBe('cancelled');
  });
});
