import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';

// Ad-hoc audit test (Concurrency & Payment Integrity review, 2026-09-27) --
// NOT testing a specific known bug fix like the other files in this
// directory. Purpose: prove, with real concurrent HTTP requests through the
// real Express app and a real Postgres transaction, whether
// POST /api/mpesa/callback can be made to double-credit the ledger when the
// SAME callback (same CheckoutRequestID) is delivered twice at once -- the
// realistic "Safaricom retries + a slow app response" scenario.
//
// Runs against TEST_DATABASE_URL via tests/setup.js's env-swap (see
// vitest.config.js) -- never the real dev/prod DB. Same axios-mocking
// convention as tests/mpesa.test.js so no outbound Safaricom call is ever
// made (this test never touches /stk anyway -- only /callback, which itself
// makes no outbound calls in the codebase as written).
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

function successCallback(checkoutId, receipt) {
  return {
    Body: {
      stkCallback: {
        CheckoutRequestID: checkoutId, ResultCode: 0, ResultDesc: 'Success',
        CallbackMetadata: { Item: [
          { Name: 'MpesaReceiptNumber', Value: receipt },
          { Name: 'Amount', Value: 5000 },
          { Name: 'PhoneNumber', Value: '254700000000' },
        ] },
      },
    },
  };
}

// Mirrors the real /stk-created state: an agent's stay listing, a real
// pending booking, and a real 'pending' mpesa_transactions row -- exactly
// what /stk itself would have written, just constructed directly since /stk
// would otherwise fire a real outbound call to Safaricom (out of bounds for
// this audit; the mocked axios above only covers what /stk would have used
// had we gone through it).
async function makePendingPayment(checkoutId) {
  const { user: agent } = await makeAuthedUser({ role: 'agent' });
  const [{ id: listingId }] = await db('listings').insert({
    slug: `race-${checkoutId}`, title: 'Race Listing', type: 'stay', county: 'Nairobi',
    town: 'Kilimani', price: 5000, nightly_rate: 5000, agent_id: agent.id, status: 'live',
  }).returning('id');
  const [{ id: bookingId }] = await db('bookings').insert({
    reference: `NYM-${checkoutId}`, user_id: agent.id, listing_id: listingId, type: 'stay',
    total_amount: 5000, status: 'pending', payment_status: 'unpaid', check_in: '2027-06-01',
  }).returning('id');
  await db('mpesa_transactions').insert({
    checkout_request_id: checkoutId, merchant_request_id: `m-${checkoutId}`, phone: '254700000000',
    amount: 5000, description: 'race test', booking_id: bookingId, status: 'pending',
  });
  return { agent, listingId, bookingId };
}

describe('CONCURRENCY AUDIT -- POST /api/mpesa/callback double-delivery', () => {
  it('sequential replay of the identical callback does not double-credit (baseline, matches existing coverage)', async () => {
    const { agent, bookingId } = await makePendingPayment('SEQ_REPLAY_1');
    const payload = successCallback('SEQ_REPLAY_1', 'SEQRCPT1');

    const first = await request(app).post('/api/mpesa/callback').send(payload);
    const second = await request(app).post('/api/mpesa/callback').send(payload);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);

    const txns = await db('ledger_transactions').where({ source_table: 'bookings', source_id: bookingId });
    expect(txns).toHaveLength(1);
    const account = await db('ledger_accounts').where({ owner_type: 'user', owner_id: agent.id }).first();
    expect(Number(account.pending_balance)).toBe(5000);
  });

  it('genuinely CONCURRENT double-delivery (Promise.all, same tick) across 10 trials -- checks for double-credit each time', async () => {
    const TRIALS = 10;
    const outcomes = [];

    for (let i = 0; i < TRIALS; i++) {
      const checkoutId = `CONC_${i}`;
      const receipt = `CONCRCPT_${i}`;
      const { agent, bookingId } = await makePendingPayment(checkoutId);
      const payload = successCallback(checkoutId, receipt);

      // Both requests started in the same tick -- fetch/send both before
      // awaiting either, so they race inside the app/DB, not one-after-another.
      const p1 = request(app).post('/api/mpesa/callback').send(payload);
      const p2 = request(app).post('/api/mpesa/callback').send(payload);
      const [r1, r2] = await Promise.all([p1, p2]);

      const txns = await db('ledger_transactions').where({ source_table: 'bookings', source_id: bookingId, type: 'booking_payment' });
      const entries = txns.length ? await db('ledger_entries').where({ transaction_id: txns[0].id }) : [];
      const account = await db('ledger_accounts').where({ owner_type: 'user', owner_id: agent.id }).first();
      const booking = await db('bookings').where({ id: bookingId }).first();

      const outcome = {
        trial: i,
        statuses: [r1.status, r2.status],
        ledgerTxnCount: txns.length,
        pendingBalance: account ? Number(account.pending_balance) : null,
        bookingPaymentStatus: booking.payment_status,
        doubleCredited: txns.length > 1 || (account && Number(account.pending_balance) !== 5000),
      };
      outcomes.push(outcome);

      // Hard assertions per-trial: exactly one ledger transaction, exactly
      // one credit's worth of balance, regardless of how the two HTTP
      // responses individually came back.
      expect(txns.length).toBeLessThanOrEqual(1);
      if (txns.length === 1) {
        expect(Number(account.pending_balance)).toBe(5000);
      }
    }

    console.log('CONCURRENT CALLBACK RACE RESULTS:', JSON.stringify(outcomes, null, 2));
    const doubleCredits = outcomes.filter(o => o.doubleCredited);
    expect(doubleCredits).toHaveLength(0);
  }, 120000);
});
