import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';

vi.mock('axios', () => ({
  default: {
    get: vi.fn(async () => ({ data: { access_token: 'fake-token' } })),
    post: vi.fn(async () => ({ data: {} })),
  },
}));

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

describe('POST /api/bookings -- rent deposit/agency-fee re-derivation', () => {
  it('defaults the deposit to 2x rent and charges no agency fee when the listing has no real agent', async () => {
    const { user: landlord } = await makeAuthedUser({ role: 'landlord' });
    const { token: tenantToken } = await makeAuthedUser({ role: 'buyer' });
    const [{ id: listingId }] = await db('listings').insert({
      slug: 'rent-no-agent', title: 'Self-Listed Rental', type: 'rent', county: 'Nairobi', town: 'Kilimani',
      price: 30000, agent_id: landlord.id, status: 'live',
    }).returning('id');

    const res = await request(app).post('/api/bookings').set('Authorization', `Bearer ${tenantToken}`)
      .send({ listing_id: listingId, type: 'rent', check_in: '2026-10-01', total_amount: 1 }); // tampered total_amount
    expect(res.status).toBe(201);

    const booking = await db('bookings').where({ id: res.body.id }).first();
    expect(Number(booking.deposit_amount)).toBe(60000); // 2x rent default
    expect(Number(booking.agency_fee_amount)).toBe(0);
    expect(Number(booking.total_amount)).toBe(60000); // server's own figure, not the tampered "1"
  });

  it('uses the listing\'s own landlord-set deposit_amount instead of the 2x-rent default', async () => {
    const { user: landlord } = await makeAuthedUser({ role: 'landlord' });
    const { token: tenantToken } = await makeAuthedUser({ role: 'buyer' });
    const [{ id: listingId }] = await db('listings').insert({
      slug: 'rent-custom-deposit', title: 'Custom Deposit Rental', type: 'rent', county: 'Nairobi', town: 'Kilimani',
      price: 30000, deposit_amount: 45000, agent_id: landlord.id, status: 'live',
    }).returning('id');

    const res = await request(app).post('/api/bookings').set('Authorization', `Bearer ${tenantToken}`)
      .send({ listing_id: listingId, type: 'rent', check_in: '2026-10-01' });
    expect(res.status).toBe(201);

    const booking = await db('bookings').where({ id: res.body.id }).first();
    expect(Number(booking.deposit_amount)).toBe(45000);
    expect(Number(booking.total_amount)).toBe(45000);
  });

  it('adds a 1-month agency fee only when the listing\'s owner is a real agent', async () => {
    const { user: agent } = await makeAuthedUser({ role: 'agent' });
    const { token: tenantToken } = await makeAuthedUser({ role: 'buyer' });
    const [{ id: listingId }] = await db('listings').insert({
      slug: 'rent-with-agent', title: 'Agent-Managed Rental', type: 'rent', county: 'Nairobi', town: 'Kilimani',
      price: 30000, agent_id: agent.id, status: 'live',
    }).returning('id');

    const res = await request(app).post('/api/bookings').set('Authorization', `Bearer ${tenantToken}`)
      .send({ listing_id: listingId, type: 'rent', check_in: '2026-10-01' });
    expect(res.status).toBe(201);

    const booking = await db('bookings').where({ id: res.body.id }).first();
    expect(Number(booking.deposit_amount)).toBe(60000);
    expect(Number(booking.agency_fee_amount)).toBe(30000);
    expect(Number(booking.total_amount)).toBe(90000);
  });
});

describe('POST /api/mpesa/callback -- rent deposit ledger split', () => {
  it('credits the full deposit to a self-listing landlord, with no agency-fee entries at all', async () => {
    const { user: landlord } = await makeAuthedUser({ role: 'landlord' });
    const [{ id: listingId }] = await db('listings').insert({
      slug: 'rent-ledger-no-agent', title: 'Self-Listed Rental', type: 'rent', county: 'Nairobi', town: 'Kilimani',
      price: 30000, agent_id: landlord.id, status: 'live',
    }).returning('id');
    const [{ id: bookingId }] = await db('bookings').insert({
      reference: 'NYM-RENT1', user_id: landlord.id, listing_id: listingId, type: 'rent',
      deposit_amount: 60000, agency_fee_amount: 0, total_amount: 60000, status: 'pending', payment_status: 'unpaid',
    }).returning('id');
    await db('mpesa_transactions').insert({
      checkout_request_id: 'RENT_NOAGENT', merchant_request_id: 'm1', phone: '254700000000',
      amount: 60000, description: 'test', booking_id: bookingId, status: 'pending',
    });

    const res = await request(app).post('/api/mpesa/callback').send({
      Body: { stkCallback: { CheckoutRequestID: 'RENT_NOAGENT', ResultCode: 0, ResultDesc: 'Success',
        CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: 'RENTRCPT1' }, { Name: 'Amount', Value: 60000 }, { Name: 'PhoneNumber', Value: '254700000000' }] } } },
    });
    expect(res.status).toBe(200);

    const ledgerTxn = await db('ledger_transactions').where({ source_table: 'bookings', source_id: bookingId, type: 'booking_payment' }).first();
    expect(ledgerTxn).toBeTruthy();
    const entries = await db('ledger_entries').where({ transaction_id: ledgerTxn.id });
    expect(entries).toHaveLength(2); // debit mpesa_suspense + credit landlord -- no platform commission entry at all
    const landlordAccount = await db('ledger_accounts').where({ owner_type: 'user', owner_id: landlord.id }).first();
    expect(Number(landlordAccount.pending_balance) + Number(landlordAccount.available_balance)).toBe(60000);
  });

  it('splits an agent-managed rental: the deposit passes through in full, the agency fee goes through the commission split', async () => {
    const { user: agent } = await makeAuthedUser({ role: 'agent' });
    const [{ id: listingId }] = await db('listings').insert({
      slug: 'rent-ledger-agent', title: 'Agent-Managed Rental', type: 'rent', county: 'Nairobi', town: 'Kilimani',
      price: 30000, agent_id: agent.id, status: 'live',
    }).returning('id');
    const [{ id: bookingId }] = await db('bookings').insert({
      reference: 'NYM-RENT2', user_id: agent.id, listing_id: listingId, type: 'rent',
      deposit_amount: 60000, agency_fee_amount: 30000, total_amount: 90000, status: 'pending', payment_status: 'unpaid',
    }).returning('id');
    await db('mpesa_transactions').insert({
      checkout_request_id: 'RENT_AGENT', merchant_request_id: 'm2', phone: '254700000000',
      amount: 90000, description: 'test', booking_id: bookingId, status: 'pending',
    });

    const res = await request(app).post('/api/mpesa/callback').send({
      Body: { stkCallback: { CheckoutRequestID: 'RENT_AGENT', ResultCode: 0, ResultDesc: 'Success',
        CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: 'RENTRCPT2' }, { Name: 'Amount', Value: 90000 }, { Name: 'PhoneNumber', Value: '254700000000' }] } } },
    });
    expect(res.status).toBe(200);

    const ledgerTxn = await db('ledger_transactions').where({ source_table: 'bookings', source_id: bookingId, type: 'booking_payment' }).first();
    expect(ledgerTxn).toBeTruthy();
    const entries = await db('ledger_entries').where({ transaction_id: ledgerTxn.id });
    // debit(mpesa_suspense) + credit(agent, deposit) + credit(agent, fee-payable) --
    // no platform entry at the default 0% LEDGER_COMMISSION_RATE_BOOKING.
    expect(entries).toHaveLength(3);
    const agentAccount = await db('ledger_accounts').where({ owner_type: 'user', owner_id: agent.id }).first();
    expect(Number(agentAccount.pending_balance) + Number(agentAccount.available_balance)).toBe(90000); // deposit + fee, both to the same agent
    const platformAccount = await db('ledger_accounts').where({ owner_type: 'platform' }).first();
    expect(Number(platformAccount?.pending_balance || 0) + Number(platformAccount?.available_balance || 0)).toBe(0);
  });

  it('does not double-post a rent booking\'s ledger transaction on a duplicate callback', async () => {
    const { user: agent } = await makeAuthedUser({ role: 'agent' });
    const [{ id: listingId }] = await db('listings').insert({
      slug: 'rent-ledger-dup', title: 'Agent-Managed Rental', type: 'rent', county: 'Nairobi', town: 'Kilimani',
      price: 30000, agent_id: agent.id, status: 'live',
    }).returning('id');
    const [{ id: bookingId }] = await db('bookings').insert({
      reference: 'NYM-RENT3', user_id: agent.id, listing_id: listingId, type: 'rent',
      deposit_amount: 60000, agency_fee_amount: 30000, total_amount: 90000, status: 'pending', payment_status: 'unpaid',
    }).returning('id');
    await db('mpesa_transactions').insert({
      checkout_request_id: 'RENT_DUP', merchant_request_id: 'm3', phone: '254700000000',
      amount: 90000, description: 'test', booking_id: bookingId, status: 'pending',
    });
    const callbackPayload = {
      Body: { stkCallback: { CheckoutRequestID: 'RENT_DUP', ResultCode: 0, ResultDesc: 'Success',
        CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: 'RENTRCPT3' }, { Name: 'Amount', Value: 90000 }, { Name: 'PhoneNumber', Value: '254700000000' }] } } },
    };
    await request(app).post('/api/mpesa/callback').send(callbackPayload);
    await request(app).post('/api/mpesa/callback').send(callbackPayload);

    const agentAccount = await db('ledger_accounts').where({ owner_type: 'user', owner_id: agent.id }).first();
    expect(Number(agentAccount.pending_balance) + Number(agentAccount.available_balance)).toBe(90000); // not 180000
  });
});
