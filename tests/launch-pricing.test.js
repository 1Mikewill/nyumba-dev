import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';

// December 2026 pricing: Agent Pro (KES 2,500 a month or 25,000 a year after
// 60 free days), landlords per unit (first unit free, KES 150 for units 2 to
// 20, KES 100 above 20, after 30 free days), and a launch free period during
// which OMARI charges nothing at all -- no plans, no stay commission, no
// guest fee. Tests start with no free period (the test database is never
// seeded with one) and set it themselves where it matters.

let checkoutSeq = 0;
vi.mock('axios', () => ({
  default: {
    get: vi.fn(async () => ({ data: { access_token: 'fake-token' } })),
    post: vi.fn(async (url) => {
      if (url.includes('stkpush/v1/processrequest')) {
        checkoutSeq += 1;
        return { data: { CheckoutRequestID: `ws_CO_plan_${Date.now()}_${checkoutSeq}`, MerchantRequestID: `m-${checkoutSeq}`, CustomerMessage: 'ok' } };
      }
      return { data: {} };
    }),
  },
}));

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');
const axios = (await import('axios')).default;
const plans = await import('../shared/plans.js');
const { nairobiDateString } = await import('../shared/stay-pricing.js');
const { planSummary } = await import('../src/js/plan-state.js');
const { initExtendedDB } = await import('../server/db.js');

const {
  landlordMonthlyPrice, agentProPrice, addDays, addMonths, freePeriodEnd, planStatus, isYmd,
} = plans;

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); axios.post.mockClear(); });

const today = () => nairobiDateString();

async function userCreatedDaysAgo(role, days) {
  const u = await makeAuthedUser({ role });
  if (days) await db('users').where({ id: u.user.id }).update({ created_at: db.raw(`now() - interval '${Number(days)} days'`) });
  // Claiming a Property Request requires a verified agent_licences row
  // (server/routes/requests.js's requireVerifiedAgent) -- agent_licences.
  // agent_id is a foreign key to agents.id, not users.id, so the agent
  // profile row has to exist first. Every test here that claims as an
  // agent needs this, not just the free-vs-Pro reply-limit ones.
  if (role === 'agent') {
    const [{ id: agentId }] = await db('agents').insert({ user_id: u.user.id }).returning('id');
    await db('agent_licences').insert({ agent_id: agentId, status: 'verified' });
  }
  return u;
}

async function setFreeUntil(ymd) {
  const admin = await makeAuthedUser({ role: 'admin', owner: true });
  const res = await request(app).put('/api/admin/billing/free-period').set('Authorization', `Bearer ${admin.token}`).send({ free_until: ymd });
  expect(res.status).toBe(200);
  return admin;
}

async function addRentUnits(landlordId, units) {
  await db('listings').insert({
    slug: `units-${landlordId}-${Date.now()}-${Math.random()}`, title: 'Block A', type: 'rent', county: 'Nairobi', town: 'Kasarani',
    price: 15000, agent_id: landlordId, status: 'live', unit_count: units,
  });
}

function getPlan(token) {
  return request(app).get('/api/billing/plan').set('Authorization', `Bearer ${token}`);
}

async function payPlan(token, interval = 'month', receipt = 'PLAN1') {
  const start = await request(app).post('/api/billing/payments').set('Authorization', `Bearer ${token}`).send({ interval });
  expect(start.status).toBe(201);
  const stk = await request(app).post('/api/mpesa/stk').set('Authorization', `Bearer ${token}`)
    .send({ phone: '254708374149', source_table: 'subscription_payments', source_id: start.body.id });
  expect(stk.status).toBe(200);
  const cb = await request(app).post('/api/mpesa/callback').send({
    Body: { stkCallback: { CheckoutRequestID: stk.body.checkout_request_id, ResultCode: 0, ResultDesc: 'Success',
      CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: receipt }] } } },
  });
  expect(cb.status).toBe(200);
  return start.body;
}

describe('prices and dates (shared/plans.js)', () => {
  it('prices landlords per unit with no cliff at 21', () => {
    const table = { 0: 0, 1: 0, 2: 150, 5: 600, 10: 1350, 20: 2850, 21: 2950, 30: 3850, 50: 5850 };
    for (const [units, kes] of Object.entries(table)) expect(landlordMonthlyPrice(Number(units))).toBe(kes);
  });

  it('prices Agent Pro by the month or the year', () => {
    expect(agentProPrice('month')).toBe(2500);
    expect(agentProPrice('year')).toBe(25000);
  });

  it('counts calendar months without overflowing short ones', () => {
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2026-12-15', 2)).toBe('2027-02-15');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(freePeriodEnd('2026-12-01')).toBe('2027-01-31');
    expect(isYmd('2027-02-30')).toBe(false);
    expect(isYmd('2027-02-28')).toBe(true);
  });

  it('works out where a plan stands, inclusive of every end date', () => {
    const base = { plan: 'agent_pro', accountStart: '2026-12-01', price: 2500 };
    expect(planStatus({ ...base, today: '2027-01-31', freeUntil: '2027-01-31', paidThrough: null })).toMatchObject({ status: 'launch', active: true, next_period_start: '2027-02-01' });
    expect(planStatus({ ...base, today: '2027-01-29', freeUntil: null, paidThrough: null })).toMatchObject({ status: 'trial', trial_ends: '2027-01-29' });
    expect(planStatus({ ...base, today: '2027-01-30', freeUntil: null, paidThrough: null })).toMatchObject({ status: 'due', active: false, next_period_start: '2027-01-30' });
    expect(planStatus({ ...base, today: '2027-03-01', freeUntil: '2027-01-31', paidThrough: '2027-03-10' })).toMatchObject({ status: 'paid', next_period_start: '2027-03-11' });
    expect(planStatus({ plan: 'landlord', accountStart: '2026-01-01', today: '2027-03-01', freeUntil: null, paidThrough: null, price: 0 }).status).toBe('free_tier');
    expect(planStatus({ plan: 'landlord', accountStart: '2026-12-01', today: '2026-12-30', freeUntil: null, paidThrough: null, price: 600 }).trial_ends).toBe('2026-12-30');
  });
});

describe('GET /api/billing/plan', () => {
  it('a new agent is on a 60-day trial at KES 2,500 a month', async () => {
    const agent = await userCreatedDaysAgo('agent', 0);
    const res = await getPlan(agent.token);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ plan: 'agent_pro', status: 'trial', active: true, price_month: 2500, price_year: 25000, free_until: null, trial_ends: addDays(today(), 59), request_replies_used: 0, request_replies_limit: null });
  });

  it('the launch free period covers everyone, and its date comes from the admin setting', async () => {
    await setFreeUntil(addDays(today(), 45));
    const agent = await userCreatedDaysAgo('agent', 200);
    const res = await getPlan(agent.token);
    expect(res.body).toMatchObject({ status: 'launch', active: true, free_until: addDays(today(), 45), next_period_start: addDays(today(), 46) });
    const pub = await request(app).get('/api/platform/free-period');
    expect(pub.body).toMatchObject({ free_until: addDays(today(), 45), active: true });
  });

  it('an agent past their trial with nothing paid is due, with 3 replies a month', async () => {
    const agent = await userCreatedDaysAgo('agent', 90);
    const res = await getPlan(agent.token);
    expect(res.body).toMatchObject({ status: 'due', active: false, request_replies_limit: 3 });
    expect(planSummary(res.body).tone).toBe('due');
  });

  it('a landlord with one unit is free for good; more units are priced per unit', async () => {
    const landlord = await userCreatedDaysAgo('landlord', 400);
    await addRentUnits(landlord.user.id, 1);
    expect((await getPlan(landlord.token)).body).toMatchObject({ plan: 'landlord', status: 'free_tier', active: true, units: 1, price_month: 0 });

    await addRentUnits(landlord.user.id, 4);
    // Drafts, rejected listings and stays aren't billed.
    await db('listings').insert([
      { slug: `d-${Date.now()}`, title: 'Draft', type: 'rent', county: 'Nairobi', town: 'X', price: 1, agent_id: landlord.user.id, status: 'draft', unit_count: 9 },
      { slug: `s-${Date.now()}`, title: 'Stay', type: 'stay', county: 'Nairobi', town: 'X', price: 1, agent_id: landlord.user.id, status: 'live' },
    ]);
    expect((await getPlan(landlord.token)).body).toMatchObject({ status: 'due', units: 5, price_month: 600 });
  });

  it('has no plan for buyers, hosts or providers', async () => {
    const buyer = await makeAuthedUser({ role: 'buyer' });
    expect((await getPlan(buyer.token)).status).toBe(404);
  });
});

describe('paying for a plan', () => {
  it('charges Agent Pro by M-Pesa, credits OMARI and extends from the end of the trial', async () => {
    const agent = await userCreatedDaysAgo('agent', 10);
    const trialEnd = addDays(today(), 49);
    const started = await payPlan(agent.token, 'month');
    expect(started).toMatchObject({ amount: 2500, billing_interval: 'month', period_start: addDays(trialEnd, 1) });
    const calls = axios.post.mock.calls.filter(c => c[0].includes('stkpush'));
    expect(calls[calls.length - 1][1].Amount).toBe(2500);

    const pay = await db('subscription_payments').where({ id: started.id }).first();
    expect(pay.status).toBe('paid');
    const sub = await db('subscriptions').where({ user_id: agent.user.id }).first();
    const end = addDays(addMonths(addDays(trialEnd, 1), 1), -1);
    expect(nairobiYmd(sub.paid_through)).toBe(end);

    const platform = await db('ledger_accounts').where({ owner_type: 'platform' }).first();
    expect(Number(platform.available_balance)).toBe(2500);
    expect(await db('notifications').where({ user_id: agent.user.id, type: 'plan_payment' }).first()).toBeTruthy();

    // A second payment buys the next month, not the same one again.
    await payPlan(agent.token, 'month', 'PLAN2');
    const after = await db('subscriptions').where({ user_id: agent.user.id }).first();
    expect(nairobiYmd(after.paid_through)).toBe(addDays(addMonths(addDays(end, 1), 1), -1));
  });

  it('a year of Agent Pro costs KES 25,000', async () => {
    const agent = await userCreatedDaysAgo('agent', 90);
    const started = await payPlan(agent.token, 'year');
    expect(started).toMatchObject({ amount: 25000, period_start: today(), period_end: addDays(addMonths(today(), 12), -1) });
    expect((await getPlan(agent.token)).body).toMatchObject({ status: 'paid', is_paying: true, paid_through: addDays(addMonths(today(), 12), -1) });
  });

  it('a landlord pays monthly for their units; a one-unit landlord has nothing to pay', async () => {
    const landlord = await userCreatedDaysAgo('landlord', 60);
    await addRentUnits(landlord.user.id, 1);
    const free = await request(app).post('/api/billing/payments').set('Authorization', `Bearer ${landlord.token}`).send({ interval: 'month' });
    expect(free.status).toBe(400);

    await addRentUnits(landlord.user.id, 21);
    const yearly = await request(app).post('/api/billing/payments').set('Authorization', `Bearer ${landlord.token}`).send({ interval: 'year' });
    expect(yearly.status).toBe(400);
    const started = await payPlan(landlord.token, 'month');
    expect(started.amount).toBe(landlordMonthlyPrice(22)); // 2,850 + 2 × 100
    expect(started.amount).toBe(3050);
    expect((await getPlan(landlord.token)).body.status).toBe('paid');
  });

  it('only agents and landlords can start a payment, and only for themselves', async () => {
    const buyer = await makeAuthedUser({ role: 'buyer' });
    expect((await request(app).post('/api/billing/payments').set('Authorization', `Bearer ${buyer.token}`).send({})).status).toBe(403);
    const agent = await userCreatedDaysAgo('agent', 90);
    expect((await request(app).post('/api/billing/payments').set('Authorization', `Bearer ${agent.token}`).send({ interval: 'week' })).status).toBe(400);
    const started = await request(app).post('/api/billing/payments').set('Authorization', `Bearer ${agent.token}`).send({ interval: 'month' });
    const other = await userCreatedDaysAgo('agent', 90);
    const stk = await request(app).post('/api/mpesa/stk').set('Authorization', `Bearer ${other.token}`)
      .send({ phone: '254708374149', source_table: 'subscription_payments', source_id: started.body.id });
    expect(stk.status).toBe(403);
  });
});

function nairobiYmd(value) {
  if (value instanceof Date) {
    const pad = n => String(n).padStart(2, '0');
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
  }
  return String(value).slice(0, 10);
}

describe('what a free agent can do once the free period is over', () => {
  async function openRequest(n) {
    const buyer = await makeAuthedUser({ role: 'buyer' });
    const [{ id }] = await db('requests').insert({
      user_id: buyer.user.id, req_type: 'rent', contact_name: `Buyer ${n}`, contact_phone: '0712345678', status: 'open',
    }).returning('id');
    return id;
  }
  const claim = (token, id) => request(app).post(`/api/requests/${id}/claim`).set('Authorization', `Bearer ${token}`).send();
  const release = (token, id) => request(app).delete(`/api/requests/${id}/claim`).set('Authorization', `Bearer ${token}`).send();

  it('replies to 3 Property Requests a month, and releasing doesn\'t give one back', async () => {
    const agent = await userCreatedDaysAgo('agent', 90);
    const ids = [await openRequest(1), await openRequest(2), await openRequest(3), await openRequest(4)];
    for (const id of ids.slice(0, 3)) expect((await claim(agent.token, id)).status).toBe(200);
    const fourth = await claim(agent.token, ids[3]);
    expect(fourth.status).toBe(402);
    expect(fourth.body.code).toBe('agent_pro_required');

    // Release one and reclaim it: still counted once, still at the limit.
    expect((await release(agent.token, ids[0])).status).toBe(200);
    expect((await claim(agent.token, ids[0])).status).toBe(200);
    expect((await claim(agent.token, ids[3])).status).toBe(402);
    expect((await getPlan(agent.token)).body.request_replies_used).toBe(3);
  });

  it('Agent Pro, a trial or the free period lifts the limit', async () => {
    const pro = await userCreatedDaysAgo('agent', 90);
    await payPlan(pro.token, 'month');
    const trial = await userCreatedDaysAgo('agent', 5);
    for (const agent of [pro, trial]) {
      for (let i = 0; i < 4; i += 1) expect((await claim(agent.token, await openRequest(i))).status).toBe(200);
    }
  });

  it('can read the CRM but not change it, and listing stats are locked', async () => {
    const agent = await userCreatedDaysAgo('agent', 90);
    const auth = { Authorization: `Bearer ${agent.token}` };
    const create = await request(app).post('/api/crm/leads').set(auth).send({ name: 'Wanjiku', phone: '0712345678' });
    expect(create.status).toBe(402);
    expect(create.body.code).toBe('agent_pro_required');
    expect((await request(app).get('/api/crm/leads').set(auth)).status).toBe(200);
    expect((await request(app).get('/api/crm/viewings').set(auth)).status).toBe(200);
    expect((await request(app).post('/api/crm/viewings').set(auth).send({})).status).toBe(402);
    expect((await request(app).get('/api/crm/performance').set(auth)).status).toBe(402);

    await payPlan(agent.token, 'month');
    expect((await request(app).post('/api/crm/leads').set(auth).send({ name: 'Wanjiku', phone: '0712345678' })).status).toBe(201);
    expect((await request(app).get('/api/crm/performance').set(auth)).status).toBe(200);
  });

  it('nothing is locked while the free period runs, whatever the account\'s age', async () => {
    await setFreeUntil(addDays(today(), 10));
    const agent = await userCreatedDaysAgo('agent', 300);
    const created = await request(app).post('/api/crm/leads').set('Authorization', `Bearer ${agent.token}`).send({ name: 'Otieno', phone: '0712345678' });
    expect(created.status).toBe(201);
  });
});

describe('Pro placement in Find an Agent', () => {
  it('lists paying Agent Pro members first, with a badge flag', async () => {
    const plain = await userCreatedDaysAgo('agent', 90);
    const pro = await userCreatedDaysAgo('agent', 90);
    await db('agents').insert([
      { user_id: plain.user.id, verified: true, rating: 4.9 },
      { user_id: pro.user.id, verified: true, rating: 3.0 },
    ]);
    await payPlan(pro.token, 'month');
    const res = await request(app).get('/api/agents');
    expect(res.status).toBe(200);
    expect(res.body.map(a => [a.user_id, a.is_pro])).toEqual([[pro.user.id, true], [plain.user.id, false]]);
  });
});

describe('landlords whose plan is due', () => {
  it('keep their tenants but can\'t add new ones until they pay; one unit is always free', async () => {
    const landlord = await userCreatedDaysAgo('landlord', 60);
    await addRentUnits(landlord.user.id, 5);
    const listing = await db('listings').where({ agent_id: landlord.user.id }).first();
    const add = () => request(app).post('/api/landlord/tenants').set('Authorization', `Bearer ${landlord.token}`)
      .send({ listing_id: listing.id, name: 'Tenant', phone: '0712345678', monthly_rent: 15000 });
    const blocked = await add();
    expect(blocked.status).toBe(402);
    expect(blocked.body.code).toBe('landlord_plan_due');
    expect(blocked.body.error).toMatch(/5 units at KES 600 a month/);
    expect((await request(app).get('/api/landlord/tenants').set('Authorization', `Bearer ${landlord.token}`)).status).toBe(200);
    await payPlan(landlord.token, 'month');
    expect((await add()).status).toBe(201);

    const small = await userCreatedDaysAgo('landlord', 60);
    await addRentUnits(small.user.id, 1);
    const smallListing = await db('listings').where({ agent_id: small.user.id }).first();
    const ok = await request(app).post('/api/landlord/tenants').set('Authorization', `Bearer ${small.token}`)
      .send({ listing_id: smallListing.id, name: 'Tenant', phone: '0712345678', monthly_rent: 9000 });
    expect(ok.status).toBe(201);
  });
});

describe('stays during the launch free period', () => {
  // Until 2026-12-15 the free period covered plans only and stays paid 4%
  // commission throughout. The owner then paused host commission for the
  // same period (stay-commission-free-period.test.js has the full cases).
  it('pay no host commission, but the guest still pays the 4% service fee', async () => {
    await setFreeUntil(addDays(today(), 30));
    const host = await makeAuthedUser({ role: 'host' });
    const guest = await makeAuthedUser({ role: 'buyer' });
    const [{ id: listingId }] = await db('listings').insert({
      slug: `paid-stay-${Date.now()}`, title: 'Paid Stay', type: 'stay', county: 'Kwale', town: 'Diani',
      price: 5000, nightly_rate: 5000, cleaning_fee: 1000, agent_id: host.user.id, status: 'live',
    }).returning('id');
    const res = await request(app).post('/api/bookings').set('Authorization', `Bearer ${guest.token}`)
      .send({ listing_id: listingId, type: 'stay', check_in: addDays(today(), 10), check_out: addDays(today(), 13), guests: 2 });
    expect(res.status).toBe(201);
    const booking = await db('bookings').where({ id: res.body.id }).first();
    expect([Number(booking.total_amount), Number(booking.service_fee_amount), Number(booking.commission_amount)]).toEqual([16640, 640, 0]);
    const terms = await request(app).get(`/api/stays/ext/booking-terms/${listingId}`);
    expect(terms.body.service_fee_rate).toBe(0.04);
    expect(terms.body.commission_rate).toBe(0);
  });
});

describe('admin control of the free period', () => {
  it('shows it, validates and audits changes, and is admin-only', async () => {
    const admin = await setFreeUntil('2027-01-31');
    const get = await request(app).get('/api/admin/billing').set('Authorization', `Bearer ${admin.token}`);
    expect(get.status).toBe(200);
    expect(get.body).toMatchObject({ free_until: '2027-01-31', paying: {}, collected_this_month: 0 });

    for (const bad of ['2027-02-30', 'soon', '', null]) {
      const res = await request(app).put('/api/admin/billing/free-period').set('Authorization', `Bearer ${admin.token}`).send({ free_until: bad });
      expect(res.status).toBe(400);
    }
    const log = await db('admin_audit_log').where({ action: 'free_period_updated' }).first();
    expect(JSON.parse(typeof log.details === 'string' ? log.details : JSON.stringify(log.details))).toMatchObject({ to: '2027-01-31' });

    const agent = await makeAuthedUser({ role: 'agent' });
    expect((await request(app).put('/api/admin/billing/free-period').set('Authorization', `Bearer ${agent.token}`).send({ free_until: '2027-03-01' })).status).toBe(403);
  });

  it('is never seeded in tests, so other tests see standard pricing', async () => {
    await initExtendedDB();
    expect(await db('platform_settings').where({ key: 'free_until' }).first()).toBeUndefined();
  });
});

describe('plan cards (plan-state.js)', () => {
  it('word every stage', () => {
    expect(planSummary({ plan: 'agent_pro', status: 'launch', free_until: '2027-01-31', price_month: 2500, price_year: 25000 }))
      .toMatchObject({ tone: 'free', title: 'Agent Pro is free until 31 Jan 2027' });
    expect(planSummary({ plan: 'landlord', status: 'free_tier', units: 1, price_month: 0 }).pay).toEqual([]);
    const due = planSummary({ plan: 'landlord', status: 'due', units: 5, price_month: 600 });
    expect(due.detail).toMatch(/You manage 5 units, so your plan is KES 600 a month\./);
    expect(due.pay).toEqual([{ interval: 'month', amount: 600, label: 'Pay KES 600 for a month' }]);
    expect(planSummary({ plan: 'agent_pro', status: 'paid', paid_through: '2027-03-31', price_month: 2500, price_year: 25000 }).pay.map(p => p.interval)).toEqual(['month', 'year']);
  });
});
