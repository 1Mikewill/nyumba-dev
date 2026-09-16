import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';

// Deliberately sets neither REFUNDS_ENABLED nor PAYOUTS_ENABLED -- this proves
// the real shipped default leaves the refund path completely inert, the same
// discipline PAYOUTS_ENABLED already ships under (tests/payouts-disabled.test.js).
// Refunds are a brand-new direction for money to leave the platform and must
// not go live on green unit tests alone: a real Safaricom sandbox run with
// real B2C credentials gates flipping this flag.
const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

// A guest with a genuinely refundable booking -- cancelled, paid, and with the
// booking_payment transaction already reversed. Built directly rather than via
// the HTTP routes so this file never has to import a flag-sensitive module.
async function makeRefundableBooking() {
  const { user: agent } = await makeAuthedUser({ role: 'agent' });
  const { user: guest, token } = await makeAuthedUser({ role: 'buyer', phone: '0722333444' });
  const [{ id: listingId }] = await db('listings').insert({
    slug: 'stay-flag-off', title: 'Stay Listing', type: 'stay', county: 'Nairobi',
    town: 'Kilimani', price: 5000, nightly_rate: 5000, agent_id: agent.id, status: 'live',
  }).returning('id');
  const [{ id: bookingId }] = await db('bookings').insert({
    reference: 'NYM-FLAGOFF', user_id: guest.id, listing_id: listingId, type: 'stay',
    total_amount: 5000, status: 'cancelled', payment_status: 'paid', check_in: '2026-12-01',
  }).returning('id');

  const { postLedgerTransaction, reverseLedgerTransaction } = await import('../server/ledger.js');
  const { transactionId } = await postLedgerTransaction(db, {
    type: 'booking_payment', sourceTable: 'bookings', sourceId: bookingId, amount: 5000,
    entries: [
      { ownerType: 'mpesa_suspense', ownerId: null, direction: 'debit', amount: 5000 },
      { ownerType: 'user', ownerId: agent.id, direction: 'credit', amount: 5000 },
    ],
  });
  await reverseLedgerTransaction(db, transactionId, { notes: 'cancelled' });
  return { guest, token, bookingId };
}

describe('refunds with REFUNDS_ENABLED unset (the real default)', () => {
  it('refuses to create a refund even for a genuinely refund-owed booking', async () => {
    const { guest, token, bookingId } = await makeRefundableBooking();

    const res = await request(app).post('/api/payouts/refunds')
      .set('Authorization', `Bearer ${token}`).send({ booking_id: bookingId });
    expect(res.status).toBe(503);

    // Nothing reserved, nothing recorded, no claim raised against the guest.
    expect(await db('payout_requests')).toHaveLength(0);
    expect(await db('ledger_transactions')
      .where({ source_table: 'bookings', source_id: bookingId, type: 'refund_payable' })).toHaveLength(0);
    const account = await db('ledger_accounts').where({ owner_type: 'user', owner_id: guest.id }).first();
    expect(account).toBeUndefined();
  });

  it('still lets a guest list their own (empty) refunds', async () => {
    const { token } = await makeRefundableBooking();
    const res = await request(app).get('/api/payouts/refunds').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });
});
