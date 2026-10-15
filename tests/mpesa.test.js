import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';

// Mock axios before importing anything that transitively imports it, so the
// real Safaricom API is never hit -- these tests are about the app's own
// money-safety logic, not Safaricom's sandbox availability.
vi.mock('axios', () => ({
  default: {
    get: vi.fn(async () => ({ data: { access_token: 'fake-token' } })),
    post: vi.fn(async (url) => {
      if (url.includes('stkpush/v1/processrequest')) {
        return { data: { CheckoutRequestID: 'ws_CO_test123', MerchantRequestID: 'merchant-test', CustomerMessage: 'ok' } };
      }
      return { data: {} };
    }),
  },
}));

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');
const axios = (await import('axios')).default;

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); axios.post.mockClear(); });

describe('POST /api/mpesa/stk -- money safety', () => {
  it('charges the amount stored on the booking, ignoring a lower client-supplied amount', async () => {
    const { user, token } = await makeAuthedUser();
    const [{ id: listingId }] = await db('listings').insert({
      slug: 'test-listing', title: 'Test Listing', type: 'buy', county: 'Nairobi', town: 'CBD', price: 1000000, agent_id: user.id, status: 'live',
    }).returning('id');
    const [{ id: bookingId }] = await db('bookings').insert({
      reference: 'NYM-TEST1', user_id: user.id, listing_id: listingId, type: 'stay', total_amount: 50000, status: 'pending', payment_status: 'unpaid',
    }).returning('id');

    // Attacker-style client trying to pay KES 1 instead of the real KES 50,000 due.
    const res = await request(app).post('/api/mpesa/stk')
      .set('Authorization', `Bearer ${token}`)
      .send({ phone: '254708374149', amount: 1, description: 'tampered amount attempt', booking_id: bookingId });

    expect(res.status).toBe(200);
    // The STK push payload sent to Safaricom must reflect the REAL booking total, not the tampered "1".
    const stkCall = axios.post.mock.calls.find(c => c[0].includes('stkpush/v1/processrequest'));
    expect(stkCall).toBeTruthy();
    expect(stkCall[1].Amount).toBe(50000);

    const savedTxn = await db('mpesa_transactions').where({ checkout_request_id: 'ws_CO_test123' }).first();
    expect(Number(savedTxn.amount)).toBe(50000);
  });

  it('rejects a payment attempt against a booking that is already paid', async () => {
    const { user, token } = await makeAuthedUser();
    const [{ id: listingId }] = await db('listings').insert({
      slug: 'test-listing-2', title: 'Test Listing 2', type: 'buy', county: 'Nairobi', town: 'CBD', price: 1000000, agent_id: user.id, status: 'live',
    }).returning('id');
    const [{ id: bookingId }] = await db('bookings').insert({
      reference: 'NYM-TEST2', user_id: user.id, listing_id: listingId, type: 'stay', total_amount: 50000, status: 'confirmed', payment_status: 'paid',
    }).returning('id');

    const res = await request(app).post('/api/mpesa/stk')
      .set('Authorization', `Bearer ${token}`)
      .send({ phone: '254708374149', amount: 50000, booking_id: bookingId });

    expect(res.status).toBe(409);
  });

  it('rejects a booking_id that does not exist', async () => {
    const { token } = await makeAuthedUser();
    const res = await request(app).post('/api/mpesa/stk')
      .set('Authorization', `Bearer ${token}`)
      .send({ phone: '254708374149', amount: 5000, booking_id: 999999 });
    expect(res.status).toBe(404);
  });
});

describe('POST /api/mpesa/callback -- forgery resistance', () => {
  it('ignores a callback for an unknown checkout_request_id (no transaction created or modified)', async () => {
    const res = await request(app).post('/api/mpesa/callback').send({
      Body: { stkCallback: { CheckoutRequestID: 'NEVER_ISSUED', ResultCode: 0, ResultDesc: 'Success',
        CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: 'FORGED1' }] } } },
    });
    expect(res.status).toBe(200); // still acks, so Safaricom stops retrying
    const txn = await db('mpesa_transactions').where({ checkout_request_id: 'NEVER_ISSUED' }).first();
    expect(txn).toBeUndefined();
  });

  it('ignores a replayed callback against an already-resolved transaction', async () => {
    await db('mpesa_transactions').insert({
      checkout_request_id: 'ALREADY_DONE', merchant_request_id: 'm1', phone: '254700000000',
      amount: 1000, description: 'test', status: 'success', mpesa_receipt: 'REAL_RECEIPT',
    });
    const res = await request(app).post('/api/mpesa/callback').send({
      Body: { stkCallback: { CheckoutRequestID: 'ALREADY_DONE', ResultCode: 0, ResultDesc: 'Success',
        CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: 'FORGED_REPLAY' }] } } },
    });
    expect(res.status).toBe(200);
    const txn = await db('mpesa_transactions').where({ checkout_request_id: 'ALREADY_DONE' }).first();
    expect(txn.mpesa_receipt).toBe('REAL_RECEIPT'); // unchanged, not overwritten by the replay
  });

  it('marks a genuinely pending transaction and its linked booking as paid on a real-shaped success callback', async () => {
    const { user } = await makeAuthedUser();
    const [{ id: listingId }] = await db('listings').insert({
      slug: 'test-listing-3', title: 'Test Listing 3', type: 'buy', county: 'Nairobi', town: 'CBD', price: 1000000, agent_id: user.id, status: 'live',
    }).returning('id');
    const [{ id: bookingId }] = await db('bookings').insert({
      reference: 'NYM-TEST3', user_id: user.id, listing_id: listingId, type: 'stay', total_amount: 5000, status: 'pending', payment_status: 'unpaid',
    }).returning('id');
    await db('mpesa_transactions').insert({
      checkout_request_id: 'GENUINE_PENDING', merchant_request_id: 'm2', phone: '254700000000',
      amount: 5000, description: 'test', booking_id: bookingId, status: 'pending',
    });

    const res = await request(app).post('/api/mpesa/callback').send({
      Body: { stkCallback: { CheckoutRequestID: 'GENUINE_PENDING', ResultCode: 0, ResultDesc: 'Success',
        CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: 'REAL123' }, { Name: 'Amount', Value: 5000 }, { Name: 'PhoneNumber', Value: '254700000000' }] } } },
    });
    expect(res.status).toBe(200);

    const booking = await db('bookings').where({ id: bookingId }).first();
    expect(booking.payment_status).toBe('paid');
    expect(booking.status).toBe('confirmed');
    expect(booking.mpesa_ref).toBe('REAL123');

    // This listing is type 'buy' (a viewing deposit, not a stay booking), so
    // there's no stays_listings commission precedent -- LEDGER_COMMISSION_RATE_BOOKING
    // defaults to 0%, meaning the agent is credited the full amount.
    const ledgerTxn = await db('ledger_transactions').where({ source_table: 'bookings', source_id: bookingId, type: 'booking_payment' }).first();
    expect(ledgerTxn).toBeTruthy();
    expect(Number(ledgerTxn.amount)).toBe(5000);
    const entries = await db('ledger_entries').where({ transaction_id: ledgerTxn.id });
    expect(entries).toHaveLength(2);
    const agentAccount = await db('ledger_accounts').where({ owner_type: 'user', owner_id: user.id }).first();
    expect(Number(agentAccount.pending_balance) + Number(agentAccount.available_balance)).toBe(5000);
  });

  it('splits a real stay booking payment using the listing\'s own direct_booking_rate, credits the agent the remainder', async () => {
    const { user } = await makeAuthedUser({ role: 'agent' });
    const [{ id: listingId }] = await db('listings').insert({
      slug: 'test-stay-listing', title: 'Test Stay Listing', type: 'stay', county: 'Mombasa', town: 'Nyali', price: 15000, agent_id: user.id, status: 'live',
    }).returning('id');
    await db('stays_listings').insert({ listing_id: listingId, direct_booking_rate: 0.03 });
    const [{ id: bookingId }] = await db('bookings').insert({
      reference: 'NYM-STAY1', user_id: user.id, listing_id: listingId, type: 'stay', total_amount: 15000, status: 'pending', payment_status: 'unpaid',
    }).returning('id');
    await db('mpesa_transactions').insert({
      checkout_request_id: 'STAY_PENDING', merchant_request_id: 'm3', phone: '254700000000',
      amount: 15000, description: 'test', booking_id: bookingId, status: 'pending',
    });

    const res = await request(app).post('/api/mpesa/callback').send({
      Body: { stkCallback: { CheckoutRequestID: 'STAY_PENDING', ResultCode: 0, ResultDesc: 'Success',
        CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: 'STAYRCPT1' }, { Name: 'Amount', Value: 15000 }, { Name: 'PhoneNumber', Value: '254700000000' }] } } },
    });
    expect(res.status).toBe(200);

    const ledgerTxn = await db('ledger_transactions').where({ source_table: 'bookings', source_id: bookingId, type: 'booking_payment' }).first();
    expect(Number(ledgerTxn.commission_rate)).toBe(0.03);
    const platformAccount = await db('ledger_accounts').where({ owner_type: 'platform' }).first();
    const agentAccount = await db('ledger_accounts').where({ owner_type: 'user', owner_id: user.id }).first();
    expect(Number(platformAccount.available_balance) + Number(platformAccount.pending_balance)).toBe(450); // 3% of 15,000
    expect(Number(agentAccount.available_balance) + Number(agentAccount.pending_balance)).toBe(14550); // remainder
  });

  it('credits the platform in full when a paid booking\'s listing has no agent', async () => {
    const { user } = await makeAuthedUser();
    const [{ id: listingId }] = await db('listings').insert({
      slug: 'test-no-agent', title: 'No Agent Listing', type: 'buy', county: 'Nairobi', town: 'CBD', price: 1000000, agent_id: null, status: 'live',
    }).returning('id');
    const [{ id: bookingId }] = await db('bookings').insert({
      reference: 'NYM-NOAGENT', user_id: user.id, listing_id: listingId, type: 'buy', total_amount: 2000, status: 'pending', payment_status: 'unpaid',
    }).returning('id');
    await db('mpesa_transactions').insert({
      checkout_request_id: 'NOAGENT_PENDING', merchant_request_id: 'm4', phone: '254700000000',
      amount: 2000, description: 'test', booking_id: bookingId, status: 'pending',
    });

    await request(app).post('/api/mpesa/callback').send({
      Body: { stkCallback: { CheckoutRequestID: 'NOAGENT_PENDING', ResultCode: 0, ResultDesc: 'Success',
        CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: 'NOAGENTRCPT' }, { Name: 'Amount', Value: 2000 }, { Name: 'PhoneNumber', Value: '254700000000' }] } } },
    });

    const ledgerTxn = await db('ledger_transactions').where({ source_table: 'bookings', source_id: bookingId, type: 'booking_payment' }).first();
    const entries = await db('ledger_entries').where({ transaction_id: ledgerTxn.id });
    expect(entries).toHaveLength(2); // suspense debit + platform credit only, no agent entry
    const platformAccount = await db('ledger_accounts').where({ owner_type: 'platform' }).first();
    // booking_payment is a 'check_in'-hold type -- it lands in pending_balance
    // until the stay's check-in date, not available_balance immediately.
    expect(Number(platformAccount.pending_balance)).toBe(2000);
  });

  it('does not double-post the ledger if the callback is somehow triggered twice for the same booking', async () => {
    const { user } = await makeAuthedUser();
    const [{ id: listingId }] = await db('listings').insert({
      slug: 'test-double', title: 'Double Post Test', type: 'buy', county: 'Nairobi', town: 'CBD', price: 1000000, agent_id: user.id, status: 'live',
    }).returning('id');
    const [{ id: bookingId }] = await db('bookings').insert({
      reference: 'NYM-DBL', user_id: user.id, listing_id: listingId, type: 'buy', total_amount: 3000, status: 'pending', payment_status: 'unpaid',
    }).returning('id');
    await db('mpesa_transactions').insert({
      checkout_request_id: 'DBL_PENDING', merchant_request_id: 'm5', phone: '254700000000',
      amount: 3000, description: 'test', booking_id: bookingId, status: 'pending',
    });
    const callbackPayload = {
      Body: { stkCallback: { CheckoutRequestID: 'DBL_PENDING', ResultCode: 0, ResultDesc: 'Success',
        CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: 'DBLRCPT' }, { Name: 'Amount', Value: 3000 }, { Name: 'PhoneNumber', Value: '254700000000' }] } } },
    };
    await request(app).post('/api/mpesa/callback').send(callbackPayload);
    // A real replay would be ignored earlier (transaction is no longer
    // 'pending'), but even if postBookingPaymentLedger were somehow invoked
    // a second time directly, postLedgerTransaction's own idempotency must hold.
    await request(app).post('/api/mpesa/callback').send(callbackPayload);

    const agentAccount = await db('ledger_accounts').where({ owner_type: 'user', owner_id: user.id }).first();
    expect(Number(agentAccount.pending_balance)).toBe(3000); // not 6000
    expect(await db('ledger_transactions').where({ source_table: 'bookings', source_id: bookingId })).toHaveLength(1);
  });
});

describe('POST /api/mpesa/stk -- service_bookings and rent_payments money safety', () => {
  it('charges the amount stored on a service booking, ignoring a lower client-supplied amount', async () => {
    const { user: provider, token } = await makeAuthedUser();
    const [{ id: providerId }] = await db('service_providers').insert({
      user_id: provider.id, name: 'Test Provider', phone: '0712345678', skills: JSON.stringify(['plumbing']),
    }).returning('id');
    const [{ id: serviceBookingId }] = await db('service_bookings').insert({
      reference: 'SVC-TEST-1', provider_id: providerId, service_item_id: 1, service_category: 'plumbing', quoted_amount: 4000, payment_status: 'unpaid',
    }).returning('id');

    const res = await request(app).post('/api/mpesa/stk')
      .set('Authorization', `Bearer ${token}`)
      .send({ phone: '254708374149', amount: 1, source_table: 'service_bookings', source_id: serviceBookingId });

    expect(res.status).toBe(200);
    const stkCall = axios.post.mock.calls.find(c => c[0].includes('stkpush/v1/processrequest'));
    expect(stkCall[1].Amount).toBe(4000);
    const savedTxn = await db('mpesa_transactions').where({ checkout_request_id: 'ws_CO_test123' }).first();
    expect(Number(savedTxn.amount)).toBe(4000);
    expect(savedTxn.source_table).toBe('service_bookings');
    expect(savedTxn.source_id).toBe(serviceBookingId);
  });

  it('rejects an STK request against a service booking that is already paid', async () => {
    // customer_id must match the caller -- otherwise the new ownership check
    // (added alongside requireAuth in WI-16) would correctly reject this as
    // 403 before ever reaching the already-paid check this test is about.
    const { user, token } = await makeAuthedUser();
    const [{ id: serviceBookingId }] = await db('service_bookings').insert({
      reference: 'SVC-TEST-2', customer_id: user.id, service_category: 'plumbing', quoted_amount: 4000, payment_status: 'paid',
    }).returning('id');
    const res = await request(app).post('/api/mpesa/stk')
      .set('Authorization', `Bearer ${token}`)
      .send({ phone: '254708374149', amount: 4000, source_table: 'service_bookings', source_id: serviceBookingId });
    expect(res.status).toBe(409);
  });

  it('rejects an unknown source_table', async () => {
    const { token } = await makeAuthedUser();
    const res = await request(app).post('/api/mpesa/stk')
      .set('Authorization', `Bearer ${token}`)
      .send({ phone: '254708374149', amount: 1000, source_table: 'not_a_real_table', source_id: 1 });
    expect(res.status).toBe(400);
  });

  it('overrides a client-supplied phone with the tenant\'s own phone for a rent payment, since the landlord is requesting payment FROM the tenant', async () => {
    const { user: landlord, token } = await makeAuthedUser({ role: 'landlord' });
    const [{ id: listingId }] = await db('listings').insert({
      slug: 'test-rent-listing', title: 'Test Rent Listing', type: 'rent', county: 'Nairobi', town: 'Kilimani', price: 30000, agent_id: landlord.id, status: 'live',
    }).returning('id');
    const [{ id: tenantId }] = await db('tenants').insert({
      landlord_id: landlord.id, listing_id: listingId, name: 'Test Tenant', phone: '0722999888', monthly_rent: 30000,
    }).returning('id');
    const [{ id: rentPaymentId }] = await db('rent_payments').insert({
      tenant_id: tenantId, landlord_id: landlord.id, amount: 30000, due_date: '2026-08-01', status: 'pending',
    }).returning('id');

    // The landlord's own phone is sent by the client -- the server must ignore
    // it and derive the tenant's phone instead, since it's the tenant who
    // needs to approve the STK prompt.
    const res = await request(app).post('/api/mpesa/stk')
      .set('Authorization', `Bearer ${token}`)
      .send({ phone: '254700000000', source_table: 'rent_payments', source_id: rentPaymentId });

    expect(res.status).toBe(200);
    const stkCall = axios.post.mock.calls.find(c => c[0].includes('stkpush/v1/processrequest'));
    expect(stkCall[1].PartyA).toBe('254722999888');
    const savedTxn = await db('mpesa_transactions').where({ checkout_request_id: 'ws_CO_test123' }).first();
    expect(savedTxn.phone).toBe('254722999888');
    expect(Number(savedTxn.amount)).toBe(30000);
  });

  it('rejects a rent_payments source_id that does not exist', async () => {
    const { token } = await makeAuthedUser();
    const res = await request(app).post('/api/mpesa/stk')
      .set('Authorization', `Bearer ${token}`)
      .send({ phone: '254700000000', source_table: 'rent_payments', source_id: 999999 });
    expect(res.status).toBe(404);
  });
});

describe('POST /api/mpesa/callback -- service_bookings and rent_payments ledger posting', () => {
  it('marks a service booking paid and credits the provider in full (0% default commission)', async () => {
    const { user: provider } = await makeAuthedUser();
    const [{ id: providerId }] = await db('service_providers').insert({
      user_id: provider.id, name: 'Test Provider', phone: '0712345678', skills: JSON.stringify(['plumbing']),
    }).returning('id');
    const [{ id: serviceBookingId }] = await db('service_bookings').insert({
      reference: 'SVC-CB-1', provider_id: providerId, service_item_id: 1, service_category: 'plumbing', quoted_amount: 4000, payment_status: 'unpaid',
    }).returning('id');
    await db('mpesa_transactions').insert({
      checkout_request_id: 'SVC_PENDING', merchant_request_id: 'ms1', phone: '254708374149',
      amount: 4000, description: 'test', source_table: 'service_bookings', source_id: serviceBookingId, status: 'pending',
    });

    const res = await request(app).post('/api/mpesa/callback').send({
      Body: { stkCallback: { CheckoutRequestID: 'SVC_PENDING', ResultCode: 0, ResultDesc: 'Success',
        CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: 'SVCRCPT1' }, { Name: 'Amount', Value: 4000 }, { Name: 'PhoneNumber', Value: '254708374149' }] } } },
    });
    expect(res.status).toBe(200);

    const booking = await db('service_bookings').where({ id: serviceBookingId }).first();
    expect(booking.payment_status).toBe('paid');
    expect(booking.mpesa_ref).toBe('SVCRCPT1');

    const ledgerTxn = await db('ledger_transactions').where({ source_table: 'service_bookings', source_id: serviceBookingId, type: 'service_payment' }).first();
    expect(ledgerTxn).toBeTruthy();
    const entries = await db('ledger_entries').where({ transaction_id: ledgerTxn.id });
    expect(entries).toHaveLength(2); // suspense debit + provider credit only, 0% commission
    const providerAccount = await db('ledger_accounts').where({ owner_type: 'user', owner_id: provider.id }).first();
    expect(Number(providerAccount.pending_balance)).toBe(4000); // service_payment is a job_completed-hold type
  });

  it('credits a service payment straight to available (not pending) when the job was already completed before payment arrived', async () => {
    // service_payment's one release trigger is the in_progress -> completed
    // transition, which only fires once. A customer paying *after* the
    // provider already marked the job completed (a legitimate pay-on-
    // completion ordering) must not get stuck in pending_balance forever
    // with no release event left to ever fire.
    const { user: provider } = await makeAuthedUser();
    const [{ id: providerId }] = await db('service_providers').insert({
      user_id: provider.id, name: 'Test Provider', phone: '0712345678', skills: JSON.stringify(['plumbing']),
    }).returning('id');
    const [{ id: serviceBookingId }] = await db('service_bookings').insert({
      reference: 'SVC-CB-COMPLETED', provider_id: providerId, service_item_id: 1, service_category: 'plumbing',
      quoted_amount: 5000, payment_status: 'unpaid', status: 'completed',
    }).returning('id');
    await db('mpesa_transactions').insert({
      checkout_request_id: 'SVC_COMPLETED_PAY', merchant_request_id: 'ms1', phone: '254708374149',
      amount: 5000, description: 'test', source_table: 'service_bookings', source_id: serviceBookingId, status: 'pending',
    });

    const res = await request(app).post('/api/mpesa/callback').send({
      Body: { stkCallback: { CheckoutRequestID: 'SVC_COMPLETED_PAY', ResultCode: 0, ResultDesc: 'Success',
        CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: 'SVCRCPT2' }, { Name: 'Amount', Value: 5000 }, { Name: 'PhoneNumber', Value: '254708374149' }] } } },
    });
    expect(res.status).toBe(200);

    const providerAccount = await db('ledger_accounts').where({ owner_type: 'user', owner_id: provider.id }).first();
    expect(Number(providerAccount.available_balance)).toBe(5000);
    expect(Number(providerAccount.pending_balance)).toBe(0);
    const entries = await db('ledger_entries')
      .join('ledger_transactions', 'ledger_entries.transaction_id', 'ledger_transactions.id')
      .where({ source_table: 'service_bookings', source_id: serviceBookingId, type: 'service_payment' });
    expect(entries.every(e => e.balance_state === 'available')).toBe(true);
    expect(entries.every(e => e.released_at !== null)).toBe(true);
  });

  it('credits the platform in full when a paid service booking has no linked provider', async () => {
    const [{ id: serviceBookingId }] = await db('service_bookings').insert({
      reference: 'SVC-CB-2', provider_id: null, service_category: 'plumbing', quoted_amount: 2500, payment_status: 'unpaid',
    }).returning('id');
    await db('mpesa_transactions').insert({
      checkout_request_id: 'SVC_NOPROVIDER', merchant_request_id: 'ms2', phone: '254708374149',
      amount: 2500, description: 'test', source_table: 'service_bookings', source_id: serviceBookingId, status: 'pending',
    });

    await request(app).post('/api/mpesa/callback').send({
      Body: { stkCallback: { CheckoutRequestID: 'SVC_NOPROVIDER', ResultCode: 0, ResultDesc: 'Success',
        CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: 'SVCRCPT2' }, { Name: 'Amount', Value: 2500 }, { Name: 'PhoneNumber', Value: '254708374149' }] } } },
    });

    const platformAccount = await db('ledger_accounts').where({ owner_type: 'platform' }).first();
    expect(Number(platformAccount.pending_balance)).toBe(2500);
  });

  it('marks a rent payment paid and credits the landlord the full amount, with no commission entry at all', async () => {
    const { user: landlord } = await makeAuthedUser({ role: 'landlord' });
    const [{ id: listingId }] = await db('listings').insert({
      slug: 'test-rent-cb-listing', title: 'Test Rent CB Listing', type: 'rent', county: 'Nairobi', town: 'Kilimani', price: 30000, agent_id: landlord.id, status: 'live',
    }).returning('id');
    const [{ id: tenantId }] = await db('tenants').insert({
      landlord_id: landlord.id, listing_id: listingId, name: 'Test Tenant', phone: '0722999888', monthly_rent: 30000,
    }).returning('id');
    const [{ id: rentPaymentId }] = await db('rent_payments').insert({
      tenant_id: tenantId, landlord_id: landlord.id, amount: 30000, due_date: '2026-08-01', status: 'pending',
    }).returning('id');
    await db('mpesa_transactions').insert({
      checkout_request_id: 'RENT_PENDING', merchant_request_id: 'mr1', phone: '254722999888',
      amount: 30000, description: 'test', source_table: 'rent_payments', source_id: rentPaymentId, status: 'pending',
    });

    const res = await request(app).post('/api/mpesa/callback').send({
      Body: { stkCallback: { CheckoutRequestID: 'RENT_PENDING', ResultCode: 0, ResultDesc: 'Success',
        CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: 'RENTRCPT1' }, { Name: 'Amount', Value: 30000 }, { Name: 'PhoneNumber', Value: '254722999888' }] } } },
    });
    expect(res.status).toBe(200);

    const rent = await db('rent_payments').where({ id: rentPaymentId }).first();
    expect(rent.status).toBe('paid');
    expect(rent.mpesa_ref).toBe('RENTRCPT1');
    expect(rent.paid_date).toBeTruthy();

    const ledgerTxn = await db('ledger_transactions').where({ source_table: 'rent_payments', source_id: rentPaymentId, type: 'rent_payment' }).first();
    expect(Number(ledgerTxn.commission_rate)).toBe(0);
    const entries = await db('ledger_entries').where({ transaction_id: ledgerTxn.id });
    expect(entries).toHaveLength(2); // suspense debit + landlord credit only, never a platform cut
    const landlordAccount = await db('ledger_accounts').where({ owner_type: 'user', owner_id: landlord.id }).first();
    expect(Number(landlordAccount.pending_balance)).toBe(30000); // rent_payment is a net_t_plus_1-hold type
  });

  it('does not double-post the ledger if a service booking callback is somehow triggered twice', async () => {
    const { user: provider } = await makeAuthedUser();
    const [{ id: providerId }] = await db('service_providers').insert({
      user_id: provider.id, name: 'Test Provider', phone: '0712345678', skills: JSON.stringify(['plumbing']),
    }).returning('id');
    const [{ id: serviceBookingId }] = await db('service_bookings').insert({
      reference: 'SVC-CB-DBL', provider_id: providerId, service_item_id: 1, service_category: 'plumbing', quoted_amount: 1200, payment_status: 'unpaid',
    }).returning('id');
    await db('mpesa_transactions').insert({
      checkout_request_id: 'SVC_DBL_PENDING', merchant_request_id: 'ms3', phone: '254708374149',
      amount: 1200, description: 'test', source_table: 'service_bookings', source_id: serviceBookingId, status: 'pending',
    });
    const callbackPayload = {
      Body: { stkCallback: { CheckoutRequestID: 'SVC_DBL_PENDING', ResultCode: 0, ResultDesc: 'Success',
        CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: 'SVCDBLRCPT' }, { Name: 'Amount', Value: 1200 }, { Name: 'PhoneNumber', Value: '254708374149' }] } } },
    };
    await request(app).post('/api/mpesa/callback').send(callbackPayload);
    await request(app).post('/api/mpesa/callback').send(callbackPayload);

    const providerAccount = await db('ledger_accounts').where({ owner_type: 'user', owner_id: provider.id }).first();
    expect(Number(providerAccount.pending_balance)).toBe(1200); // not 2400
    expect(await db('ledger_transactions').where({ source_table: 'service_bookings', source_id: serviceBookingId })).toHaveLength(1);
  });
});

describe('POST /api/mpesa/query -- generalized across source tables', () => {
  it('marks a resolved service booking paid and posts its ledger transaction, using the amount stored at STK time', async () => {
    const { user: provider, token } = await makeAuthedUser();
    const [{ id: providerId }] = await db('service_providers').insert({
      user_id: provider.id, name: 'Test Provider', phone: '0712345678', skills: JSON.stringify(['plumbing']),
    }).returning('id');
    const [{ id: serviceBookingId }] = await db('service_bookings').insert({
      reference: 'SVC-Q-1', provider_id: providerId, service_item_id: 1, service_category: 'plumbing', quoted_amount: 3300, payment_status: 'unpaid',
    }).returning('id');
    await db('mpesa_transactions').insert({
      checkout_request_id: 'SVC_QUERY_1', merchant_request_id: 'msq1', phone: '254708374149',
      amount: 3300, description: 'test', source_table: 'service_bookings', source_id: serviceBookingId, status: 'pending',
    });
    axios.post.mockImplementationOnce(async () => ({ data: { ResultCode: '0', ResultDesc: 'The service request is processed successfully.' } }));

    // /query now requires auth + ownership (WI-16) -- the provider on this
    // job is a legitimate owner of the payment, same as the customer would be.
    const res = await request(app).post('/api/mpesa/query')
      .set('Authorization', `Bearer ${token}`)
      .send({ checkout_request_id: 'SVC_QUERY_1' });
    expect(res.status).toBe(200);

    const booking = await db('service_bookings').where({ id: serviceBookingId }).first();
    expect(booking.payment_status).toBe('paid');
    const ledgerTxn = await db('ledger_transactions').where({ source_table: 'service_bookings', source_id: serviceBookingId, type: 'service_payment' }).first();
    expect(ledgerTxn).toBeTruthy();
    expect(Number(ledgerTxn.amount)).toBe(3300);
  });

  it('resets a failed rent payment back to pending without touching the ledger', async () => {
    const { user: landlord, token } = await makeAuthedUser({ role: 'landlord' });
    const [{ id: listingId }] = await db('listings').insert({
      slug: 'test-rent-q-listing', title: 'Test Rent Query Listing', type: 'rent', county: 'Nairobi', town: 'Kilimani', price: 20000, agent_id: landlord.id, status: 'live',
    }).returning('id');
    const [{ id: tenantId }] = await db('tenants').insert({
      landlord_id: landlord.id, listing_id: listingId, name: 'Test Tenant Q', phone: '0722999777', monthly_rent: 20000,
    }).returning('id');
    const [{ id: rentPaymentId }] = await db('rent_payments').insert({
      tenant_id: tenantId, landlord_id: landlord.id, amount: 20000, due_date: '2026-08-01', status: 'pending',
    }).returning('id');
    await db('mpesa_transactions').insert({
      checkout_request_id: 'RENT_QUERY_FAIL', merchant_request_id: 'mrq1', phone: '254722999777',
      amount: 20000, description: 'test', source_table: 'rent_payments', source_id: rentPaymentId, status: 'pending',
    });
    axios.post.mockImplementationOnce(async () => ({ data: { ResultCode: '1032', ResultDesc: 'Request cancelled by user.' } }));

    // /query now requires auth + ownership (WI-16) -- the landlord who
    // requested this rent collection is the legitimate owner of the payment.
    const res = await request(app).post('/api/mpesa/query')
      .set('Authorization', `Bearer ${token}`)
      .send({ checkout_request_id: 'RENT_QUERY_FAIL' });
    expect(res.status).toBe(200);

    const rent = await db('rent_payments').where({ id: rentPaymentId }).first();
    expect(rent.status).toBe('pending');
    const ledgerTxn = await db('ledger_transactions').where({ source_table: 'rent_payments', source_id: rentPaymentId }).first();
    expect(ledgerTxn).toBeUndefined();
  });
});
