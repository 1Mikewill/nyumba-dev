import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';

// LANDLORD_MONTHLY_PREMIUM_KES is read once at module load time (same
// "safe default, configure later" pattern as the commission rate env vars),
// so it must be set before mpesa.js -- and anything that transitively
// imports it -- is ever imported.
process.env.LANDLORD_MONTHLY_PREMIUM_KES = '500';

vi.mock('axios', () => ({
  default: {
    get: vi.fn(async () => ({ data: { access_token: 'fake-token' } })),
    post: vi.fn(async (url) => {
      if (url.includes('stkpush/v1/processrequest')) {
        return { data: { CheckoutRequestID: 'ws_CO_sub_test', MerchantRequestID: 'merchant-sub-test', CustomerMessage: 'ok' } };
      }
      return { data: {} };
    }),
  },
}));

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');
const { chargeLandlordSubscriptions } = await import('../server/routes/mpesa.js');
const axios = (await import('axios')).default;

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); axios.post.mockClear(); });

describe('landlord self-serve subscription', () => {
  it('reports no subscription for a landlord who has never subscribed', async () => {
    const { token } = await makeAuthedUser({ role: 'landlord' });
    const res = await request(app).get('/api/landlord/subscription').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.active).toBe(false);
  });

  it('lets a landlord subscribe, reflects it in GET, and lets them cancel', async () => {
    const { token } = await makeAuthedUser({ role: 'landlord' });
    const subscribe = await request(app).post('/api/landlord/subscription/subscribe').set('Authorization', `Bearer ${token}`);
    expect(subscribe.status).toBe(201);

    const status = await request(app).get('/api/landlord/subscription').set('Authorization', `Bearer ${token}`);
    expect(status.body.active).toBe(true);
    expect(status.body.amount).toBe(500);

    const dupe = await request(app).post('/api/landlord/subscription/subscribe').set('Authorization', `Bearer ${token}`);
    expect(dupe.status).toBe(409);

    const cancel = await request(app).post('/api/landlord/subscription/cancel').set('Authorization', `Bearer ${token}`);
    expect(cancel.status).toBe(200);
    const afterCancel = await request(app).get('/api/landlord/subscription').set('Authorization', `Bearer ${token}`);
    expect(afterCancel.body.active).toBe(false);
  });

  it('lets a previously-cancelled landlord re-subscribe', async () => {
    const { token } = await makeAuthedUser({ role: 'landlord' });
    await request(app).post('/api/landlord/subscription/subscribe').set('Authorization', `Bearer ${token}`);
    await request(app).post('/api/landlord/subscription/cancel').set('Authorization', `Bearer ${token}`);
    const resub = await request(app).post('/api/landlord/subscription/subscribe').set('Authorization', `Bearer ${token}`);
    expect(resub.status).toBe(201);
    const status = await request(app).get('/api/landlord/subscription').set('Authorization', `Bearer ${token}`);
    expect(status.body.active).toBe(true);
  });
});

describe('admin subscription activation', () => {
  it('rejects a non-admin', async () => {
    const { token } = await makeAuthedUser({ role: 'landlord' });
    const res = await request(app).patch('/api/admin/landlords/1/subscription')
      .set('Authorization', `Bearer ${token}`).send({ active: true });
    expect(res.status).toBe(403);
  });

  it('activates a landlord\'s subscription, writes an audit log entry, and the landlord sees it via self-serve GET', async () => {
    const { user: landlord } = await makeAuthedUser({ role: 'landlord' });
    const admin = await makeAuthedUser({ role: 'admin', owner: true });

    const res = await request(app).patch(`/api/admin/landlords/${landlord.id}/subscription`)
      .set('Authorization', `Bearer ${admin.token}`).send({ active: true });
    expect(res.status).toBe(200);

    const sub = await db('landlord_subscriptions').where({ landlord_id: landlord.id }).first();
    expect(sub.status).toBe('active');
    expect(Number(sub.amount)).toBe(500);

    const log = await db('admin_audit_log').where({ action: 'landlord_subscription.set', target_id: landlord.id }).first();
    expect(log).toBeTruthy();

    const landlordToken = (await import('./helpers/auth.js')).tokenFor(landlord);
    const status = await request(app).get('/api/landlord/subscription').set('Authorization', `Bearer ${landlordToken}`);
    expect(status.body.active).toBe(true);
  });

  it('deactivates a landlord\'s subscription', async () => {
    const { user: landlord } = await makeAuthedUser({ role: 'landlord' });
    const admin = await makeAuthedUser({ role: 'admin', owner: true });
    await db('landlord_subscriptions').insert({ landlord_id: landlord.id, amount: 500, status: 'active' });

    const res = await request(app).patch(`/api/admin/landlords/${landlord.id}/subscription`)
      .set('Authorization', `Bearer ${admin.token}`).send({ active: false });
    expect(res.status).toBe(200);
    const sub = await db('landlord_subscriptions').where({ landlord_id: landlord.id }).first();
    expect(sub.status).toBe('lapsed');
  });

  it('rejects activation for a user who is not a landlord', async () => {
    const { user: buyer } = await makeAuthedUser({ role: 'buyer' });
    const admin = await makeAuthedUser({ role: 'admin', owner: true });
    const res = await request(app).patch(`/api/admin/landlords/${buyer.id}/subscription`)
      .set('Authorization', `Bearer ${admin.token}`).send({ active: true });
    expect(res.status).toBe(404);
  });
});

describe('chargeLandlordSubscriptions sweep', () => {
  it('fires an STK push for a subscription whose next_charge_at has arrived, and records the pending charge', async () => {
    const { user: landlord } = await makeAuthedUser({ role: 'landlord', phone: '0722111222' });
    const [{ id: subId }] = await db('landlord_subscriptions').insert({
      landlord_id: landlord.id, amount: 500, status: 'active', next_charge_at: db.raw("now() - interval '1 hour'"),
    }).returning('id');

    await chargeLandlordSubscriptions();

    const stkCall = axios.post.mock.calls.find(c => c[0].includes('stkpush/v1/processrequest'));
    expect(stkCall).toBeTruthy();
    expect(stkCall[1].Amount).toBe(500);
    expect(stkCall[1].PartyA).toBe('254722111222');

    const charge = await db('landlord_subscription_charges').where({ subscription_id: subId }).first();
    expect(charge.status).toBe('pending');
    expect(Number(charge.amount)).toBe(500);
    const txn = await db('mpesa_transactions').where({ source_table: 'landlord_subscription_charges', source_id: charge.id }).first();
    expect(txn).toBeTruthy();
  });

  it('does not bill a subscription whose next_charge_at is still in the future', async () => {
    const { user: landlord } = await makeAuthedUser({ role: 'landlord' });
    await db('landlord_subscriptions').insert({
      landlord_id: landlord.id, amount: 500, status: 'active', next_charge_at: db.raw("now() + interval '10 days'"),
    });
    await chargeLandlordSubscriptions();
    expect(axios.post.mock.calls.find(c => c[0].includes('stkpush/v1/processrequest'))).toBeFalsy();
  });

  it('does not bill a lapsed subscription', async () => {
    const { user: landlord } = await makeAuthedUser({ role: 'landlord' });
    await db('landlord_subscriptions').insert({
      landlord_id: landlord.id, amount: 500, status: 'lapsed', next_charge_at: db.raw("now() - interval '1 hour'"),
    });
    await chargeLandlordSubscriptions();
    expect(axios.post.mock.calls.find(c => c[0].includes('stkpush/v1/processrequest'))).toBeFalsy();
  });

  it('does not double-bill the same subscription twice in the same billing period', async () => {
    const { user: landlord } = await makeAuthedUser({ role: 'landlord' });
    const [{ id: subId }] = await db('landlord_subscriptions').insert({
      landlord_id: landlord.id, amount: 500, status: 'active', next_charge_at: db.raw("now() - interval '1 hour'"),
    }).returning('id');

    await chargeLandlordSubscriptions();
    await chargeLandlordSubscriptions();

    expect(axios.post.mock.calls.filter(c => c[0].includes('stkpush/v1/processrequest'))).toHaveLength(1);
    expect(await db('landlord_subscription_charges').where({ subscription_id: subId })).toHaveLength(1);
  });
});

describe('landlord subscription callback -- ledger posting and rollover', () => {
  it('posts a landlord_subscription ledger transaction crediting the platform in full and advances next_charge_at', async () => {
    const { user: landlord } = await makeAuthedUser({ role: 'landlord' });
    const [{ id: subId }] = await db('landlord_subscriptions').insert({
      landlord_id: landlord.id, amount: 500, status: 'active', next_charge_at: db.raw("now() - interval '1 hour'"),
    }).returning('id');
    const [{ id: chargeId }] = await db('landlord_subscription_charges').insert({
      subscription_id: subId, landlord_id: landlord.id, amount: 500, period: '2026-08', status: 'pending',
    }).returning('id');
    await db('mpesa_transactions').insert({
      checkout_request_id: 'SUB_CB_1', merchant_request_id: 'msub1', phone: '254722111222',
      amount: 500, description: 'test', source_table: 'landlord_subscription_charges', source_id: chargeId, status: 'pending',
    });

    const res = await request(app).post('/api/mpesa/callback').send({
      Body: { stkCallback: { CheckoutRequestID: 'SUB_CB_1', ResultCode: 0, ResultDesc: 'Success',
        CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: 'SUBRCPT1' }, { Name: 'Amount', Value: 500 }, { Name: 'PhoneNumber', Value: '254722111222' }] } } },
    });
    expect(res.status).toBe(200);

    const charge = await db('landlord_subscription_charges').where({ id: chargeId }).first();
    expect(charge.status).toBe('paid');
    expect(charge.mpesa_ref).toBe('SUBRCPT1');

    const sub = await db('landlord_subscriptions').where({ id: subId }).first();
    expect(sub.status).toBe('active');
    expect(sub.last_charged_at).toBeTruthy();
    expect(new Date(sub.next_charge_at).getTime()).toBeGreaterThan(Date.now());

    const ledgerTxn = await db('ledger_transactions').where({ source_table: 'landlord_subscription_charges', source_id: chargeId, type: 'landlord_subscription' }).first();
    expect(ledgerTxn).toBeTruthy();
    const entries = await db('ledger_entries').where({ transaction_id: ledgerTxn.id });
    expect(entries).toHaveLength(2); // suspense debit + platform credit only
    const platformAccount = await db('ledger_accounts').where({ owner_type: 'platform' }).first();
    expect(Number(platformAccount.available_balance)).toBe(500); // landlord_subscription is an immediate-hold type
  });

  it('marks a failed subscription charge as failed via /query without touching the ledger', async () => {
    const { user: landlord, token } = await makeAuthedUser({ role: 'landlord' });
    const [{ id: subId }] = await db('landlord_subscriptions').insert({
      landlord_id: landlord.id, amount: 500, status: 'active', next_charge_at: db.raw("now() - interval '1 hour'"),
    }).returning('id');
    const [{ id: chargeId }] = await db('landlord_subscription_charges').insert({
      subscription_id: subId, landlord_id: landlord.id, amount: 500, period: '2026-08', status: 'pending',
    }).returning('id');
    await db('mpesa_transactions').insert({
      checkout_request_id: 'SUB_Q_FAIL', merchant_request_id: 'msubq1', phone: '254722111222',
      amount: 500, description: 'test', source_table: 'landlord_subscription_charges', source_id: chargeId, status: 'pending',
    });
    axios.post.mockImplementationOnce(async () => ({ data: { ResultCode: '1032', ResultDesc: 'Request cancelled by user.' } }));

    // /query now requires auth + ownership (WI-16) -- the landlord who owns
    // this subscription is the legitimate owner of the payment.
    const res = await request(app).post('/api/mpesa/query')
      .set('Authorization', `Bearer ${token}`)
      .send({ checkout_request_id: 'SUB_Q_FAIL' });
    expect(res.status).toBe(200);

    const charge = await db('landlord_subscription_charges').where({ id: chargeId }).first();
    expect(charge.status).toBe('failed');
    const ledgerTxn = await db('ledger_transactions').where({ source_table: 'landlord_subscription_charges', source_id: chargeId }).first();
    expect(ledgerTxn).toBeUndefined();
  });
});
