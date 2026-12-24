import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import request from 'supertest';

// H4 + H8 (backend architecture audit).
//
// H4: applying a successful payment used to be several independent writes on
// the shared `db` -- mark mpesa_transactions 'success', mark the source record
// paid, post the ledger transaction. A failure partway through left the
// booking marked paid with nothing ever credited, and because /callback only
// acts on a still-'pending' transaction, Safaricom's own retry then refused to
// touch it. Money collected, nobody credited, unrepairable.
//
// H8: cancelling a paid booking flipped a status column and nothing else, so
// the agent kept the credit for a booking that never happened.

// Lets a single test force the ledger post to blow up at exactly the moment
// H4 is about, without disturbing any other test in the file.
const ledgerControl = vi.hoisted(() => ({ failNextPost: false }));
vi.mock('../server/ledger.js', async importOriginal => {
  const actual = await importOriginal();
  return {
    ...actual,
    postLedgerTransaction: async (...args) => {
      if (ledgerControl.failNextPost) {
        ledgerControl.failNextPost = false;
        throw new Error('simulated ledger failure (crash/connection loss mid-post)');
      }
      return actual.postLedgerTransaction(...args);
    },
  };
});

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');
const { releaseMaturedHolds, postLedgerTransaction } = await import('../server/ledger.js');

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); ledgerControl.failNextPost = false; });

function successCallback(checkoutId, receipt = 'REAL123') {
  return {
    Body: {
      stkCallback: {
        CheckoutRequestID: checkoutId, ResultCode: 0, ResultDesc: 'Success',
        CallbackMetadata: { Item: [
          { Name: 'MpesaReceiptNumber', Value: receipt },
          { Name: 'PhoneNumber', Value: '254700000000' },
        ] },
      },
    },
  };
}

// A paid-stay setup: guest books an agent's stay listing for 5000.
async function makePaidStaySetup({ checkIn = new Date(Date.now() + 60 * 86400000).toISOString().slice(0, 10), checkoutId = 'PEND_1' } = {}) {
  const { user: agent } = await makeAuthedUser({ role: 'agent' });
  const { user: guest, token: guestToken } = await makeAuthedUser({ role: 'buyer' });
  const [{ id: listingId }] = await db('listings').insert({
    slug: `stay-${checkoutId}`, title: 'Stay Listing', type: 'stay', county: 'Nairobi',
    town: 'Kilimani', price: 5000, nightly_rate: 5000, agent_id: agent.id, status: 'live',
  }).returning('id');
  const [{ id: bookingId }] = await db('bookings').insert({
    reference: `NYM-${checkoutId}`, user_id: guest.id, listing_id: listingId, type: 'stay',
    total_amount: 5000, status: 'pending', payment_status: 'unpaid', check_in: checkIn,
  }).returning('id');
  await db('mpesa_transactions').insert({
    checkout_request_id: checkoutId, merchant_request_id: 'm1', phone: '254700000000',
    amount: 5000, description: 'stay', booking_id: bookingId, status: 'pending',
  });
  return { agent, guest, guestToken, listingId, bookingId, checkoutId };
}

describe('H4 -- payment application is atomic', () => {
  it('rolls the whole payment back (booking AND transaction) when the ledger post fails, so a retry can still repair it', async () => {
    const { bookingId, checkoutId } = await makePaidStaySetup({ checkoutId: 'PEND_ATOMIC' });

    ledgerControl.failNextPost = true;
    await request(app).post('/api/mpesa/callback').send(successCallback(checkoutId));

    // Nothing may be left half-applied. The booking must NOT claim to be paid...
    const booking = await db('bookings').where({ id: bookingId }).first();
    expect(booking.payment_status).toBe('unpaid');
    expect(booking.status).toBe('pending');
    // ...and crucially the collection must still be 'pending', because
    // /callback refuses to act on anything else. If this were left 'success'
    // (the old behaviour) the retry below would be silently ignored forever
    // and the money would never reach anyone's ledger.
    const txn = await db('mpesa_transactions').where({ checkout_request_id: checkoutId }).first();
    expect(txn.status).toBe('pending');
    expect(await db('ledger_transactions').where({ source_id: bookingId })).toHaveLength(0);

    // The retry Safaricom would really send. This is the whole point of the fix.
    const retry = await request(app).post('/api/mpesa/callback').send(successCallback(checkoutId));
    expect(retry.status).toBe(200);

    const afterRetry = await db('bookings').where({ id: bookingId }).first();
    expect(afterRetry.payment_status).toBe('paid');
    expect(afterRetry.status).toBe('confirmed');
    const posted = await db('ledger_transactions')
      .where({ source_table: 'bookings', source_id: bookingId, type: 'booking_payment' }).first();
    expect(posted).toBeTruthy();
    expect(Number(posted.amount)).toBe(5000);
  });

  it('applies the payment and posts the ledger together on a clean callback', async () => {
    const { agent, bookingId, checkoutId } = await makePaidStaySetup({ checkoutId: 'PEND_CLEAN' });

    const res = await request(app).post('/api/mpesa/callback').send(successCallback(checkoutId));
    expect(res.status).toBe(200);

    const booking = await db('bookings').where({ id: bookingId }).first();
    expect(booking.payment_status).toBe('paid');
    const posted = await db('ledger_transactions')
      .where({ source_table: 'bookings', source_id: bookingId, type: 'booking_payment' }).first();
    expect(posted).toBeTruthy();
    // The agent really was credited -- held, since a stay releases at check-in.
    const account = await db('ledger_accounts').where({ owner_type: 'user', owner_id: agent.id }).first();
    expect(Number(account.pending_balance)).toBeGreaterThan(0);
  });
});

describe('H8 -- cancelling a paid booking unwinds its ledger transaction', () => {
  it('reverses the posted transaction and takes the credit back off the agent', async () => {
    const { agent, guestToken, bookingId, checkoutId } = await makePaidStaySetup({ checkoutId: 'PEND_CANCEL' });
    await request(app).post('/api/mpesa/callback').send(successCallback(checkoutId));

    const before = await db('ledger_accounts').where({ owner_type: 'user', owner_id: agent.id }).first();
    expect(Number(before.pending_balance)).toBeGreaterThan(0);

    const res = await request(app).patch(`/api/bookings/${bookingId}/cancel`)
      .set('Authorization', `Bearer ${guestToken}`).send();
    expect(res.status).toBe(200);
    expect(res.body.ledger_reversed).toBe(true);

    const original = await db('ledger_transactions')
      .where({ source_table: 'bookings', source_id: bookingId, type: 'booking_payment' }).first();
    expect(original.status).toBe('reversed');
    expect(original.reversed_transaction_id).toBeTruthy();

    // The money is genuinely off the agent again, not just flagged somewhere.
    const after = await db('ledger_accounts').where({ owner_type: 'user', owner_id: agent.id }).first();
    expect(Number(after.pending_balance)).toBe(0);
  });

  it('does not reverse twice when the same booking is cancelled again', async () => {
    const { guestToken, bookingId, checkoutId } = await makePaidStaySetup({ checkoutId: 'PEND_TWICE' });
    await request(app).post('/api/mpesa/callback').send(successCallback(checkoutId));

    const cancel = () => request(app).patch(`/api/bookings/${bookingId}/cancel`)
      .set('Authorization', `Bearer ${guestToken}`).send();
    const first = await cancel();
    expect(first.body.ledger_reversed).toBe(true);
    const second = await cancel();
    expect(second.status).toBe(200);
    expect(second.body.ledger_reversed).toBe(false); // idempotent -- no second reversal

    const refunds = await db('ledger_transactions').where({ source_id: bookingId, type: 'refund' });
    expect(refunds).toHaveLength(1);
  });

  it('leaves an unpaid booking alone -- nothing to reverse', async () => {
    const { guestToken, bookingId } = await makePaidStaySetup({ checkoutId: 'PEND_UNPAID' });
    const res = await request(app).patch(`/api/bookings/${bookingId}/cancel`)
      .set('Authorization', `Bearer ${guestToken}`).send();
    expect(res.status).toBe(200);
    expect(res.body.ledger_reversed).toBe(false);
    expect(await db('ledger_transactions').where({ source_id: bookingId })).toHaveLength(0);
  });
});

describe('H8 -- the maturity sweep never releases a cancelled booking', () => {
  it('skips a cancelled booking whose hold would otherwise have matured', async () => {
    // A booking cancelled by some path that did not reverse the ledger (legacy
    // rows, or a future admin-side cancel). The sweep must still refuse it:
    // releasing here would move the agent's held credit into available_balance,
    // where a real B2C payout could withdraw it.
    const { agent, bookingId } = await makePaidStaySetup({ checkIn: '2020-01-01', checkoutId: 'PEND_SWEEP' });
    await postLedgerTransaction(db, {
      type: 'booking_payment', sourceTable: 'bookings', sourceId: bookingId, amount: 5000,
      entries: [
        { ownerType: 'mpesa_suspense', ownerId: null, direction: 'debit', amount: 5000 },
        { ownerType: 'user', ownerId: agent.id, direction: 'credit', amount: 5000 },
      ],
    });
    await db('bookings').where({ id: bookingId }).update({ status: 'cancelled', payment_status: 'paid' });

    await releaseMaturedHolds();

    const account = await db('ledger_accounts').where({ owner_type: 'user', owner_id: agent.id }).first();
    expect(Number(account.available_balance)).toBe(0); // never released
    expect(Number(account.pending_balance)).toBe(5000); // still held
  });

  it('still releases a normal, non-cancelled matured booking', async () => {
    const { agent, bookingId } = await makePaidStaySetup({ checkIn: '2020-01-01', checkoutId: 'PEND_OK' });
    await postLedgerTransaction(db, {
      type: 'booking_payment', sourceTable: 'bookings', sourceId: bookingId, amount: 5000,
      entries: [
        { ownerType: 'mpesa_suspense', ownerId: null, direction: 'debit', amount: 5000 },
        { ownerType: 'user', ownerId: agent.id, direction: 'credit', amount: 5000 },
      ],
    });
    await db('bookings').where({ id: bookingId }).update({ payment_status: 'paid' });

    await releaseMaturedHolds();

    const account = await db('ledger_accounts').where({ owner_type: 'user', owner_id: agent.id }).first();
    expect(Number(account.available_balance)).toBe(5000); // the filter did not break the happy path
  });
});
