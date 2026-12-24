import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';

// WI-20 -- cancelled-and-refund-owed bookings had no path to an actual M-Pesa
// refund.
//
// PATCH /api/bookings/:id/cancel already reversed the booking's ledger
// transaction (WI-16/H8), which stopped the agent being credited for a
// booking that never happened. But nothing ever sent the guest their money
// back, and nothing even recorded that the platform owed it: after the
// reversal mpesa_suspense is back to 0 while the cash is still sitting at
// Safaricom. Somebody had to notice and refund off-platform by hand.
//
// The fix wires refunds into the payout B2C machinery that already exists
// rather than building a second one, under the same approval threshold.

process.env.PAYOUTS_ENABLED = 'true';
process.env.REFUNDS_ENABLED = 'true';
process.env.LEDGER_PAYOUT_APPROVAL_THRESHOLD_KES = '10000';

vi.mock('../server/mpesaB2C.js', () => ({
  initiateB2C: vi.fn(async () => ({
    ConversationID: 'AG_refund_conv', OriginatorConversationID: 'orig_refund_conv',
    ResponseCode: '0', ResponseDescription: 'Accept the service request successfully.',
  })),
}));

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');
const mpesaB2C = await import('../server/mpesaB2C.js');

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); mpesaB2C.initiateB2C.mockReset(); mpesaB2C.initiateB2C.mockResolvedValue({
  ConversationID: 'AG_refund_conv', OriginatorConversationID: 'orig_refund_conv',
  ResponseCode: '0', ResponseDescription: 'Accept the service request successfully.',
}); });

// Well outside the 7-day line, so cancelling refunds in full
// (shared/stay-cancellation.js). Relative, so it never slips into the past.
const FAR_CHECK_IN = new Date(Date.now() + 60 * 86400000).toISOString().slice(0, 10);

let seq = 0;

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

// A guest who has paid for a stay and then cancelled it -- i.e. exactly the
// state the platform owes a refund from. Goes through the real STK callback
// and the real cancel route rather than hand-writing ledger rows, so these
// tests break if either of those paths changes shape.
async function makeCancelledPaidBooking({ amount = 5000, guestPhone = '0722333444' } = {}) {
  seq += 1;
  const checkoutId = `PEND_REFUND_${seq}`;
  const { user: agent } = await makeAuthedUser({ role: 'agent' });
  const { user: guest, token: guestToken } = await makeAuthedUser({ role: 'buyer', phone: guestPhone });

  const [{ id: listingId }] = await db('listings').insert({
    slug: `stay-refund-${seq}`, title: 'Stay Listing', type: 'stay', county: 'Nairobi',
    town: 'Kilimani', price: amount, nightly_rate: amount, agent_id: agent.id, status: 'live',
  }).returning('id');
  const [{ id: bookingId }] = await db('bookings').insert({
    reference: `NYM-RF-${seq}`, user_id: guest.id, listing_id: listingId, type: 'stay',
    total_amount: amount, status: 'pending', payment_status: 'unpaid', check_in: FAR_CHECK_IN,
  }).returning('id');
  await db('mpesa_transactions').insert({
    checkout_request_id: checkoutId, merchant_request_id: `m-${seq}`, phone: '254700000000',
    amount, description: 'stay', booking_id: bookingId, status: 'pending',
  });

  await request(app).post('/api/mpesa/callback').send(successCallback(checkoutId));
  const cancel = await request(app).patch(`/api/bookings/${bookingId}/cancel`)
    .set('Authorization', `Bearer ${guestToken}`).send();
  expect(cancel.body.ledger_reversed).toBe(true);

  return { agent, guest, guestToken, bookingId, amount };
}

async function balance(userId) {
  const row = await db('ledger_accounts').where({ owner_type: 'user', owner_id: userId }).first();
  return row ? { available: Number(row.available_balance), pending: Number(row.pending_balance) } : { available: 0, pending: 0 };
}

async function suspense() {
  const row = await db('ledger_accounts').where({ owner_type: 'mpesa_suspense' }).first();
  return { available: Number(row.available_balance), pending: Number(row.pending_balance) };
}

function requestRefund(token, body) {
  return request(app).post('/api/payouts/refunds').set('Authorization', `Bearer ${token}`).send(body);
}

describe('WI-20 -- the defect: a refund owed has no way to actually be sent', () => {
  it('cancelling alone sends nothing, and the guest now has a real path to being paid', async () => {
    const { guestToken, bookingId, guest, amount } = await makeCancelledPaidBooking();

    // The state the bug leaves behind: the ledger has stopped crediting the
    // agent, every account is square, and not one shilling has moved back to
    // the guest. This half passes both before and after the fix -- it is the
    // "and nothing happened" the fix is measured against.
    expect(mpesaB2C.initiateB2C).not.toHaveBeenCalled();
    expect(await balance(guest.id)).toEqual({ available: 0, pending: 0 });
    expect(await db('payout_requests').where({ booking_id: bookingId })).toHaveLength(0);

    // This half is the fix. Before it, there was no refund route at all and
    // this 404'd: a refund owed was simply unreachable from the platform.
    const res = await requestRefund(guestToken, { booking_id: bookingId });
    expect(res.status).toBe(201);
    expect(res.body.amount).toBe(amount);
    expect(mpesaB2C.initiateB2C).toHaveBeenCalledTimes(1);
  });
});

describe('WI-20 -- below the approval threshold, the refund fires immediately', () => {
  it('sends the reversed amount to the guest\'s own phone and nets the ledger to zero', async () => {
    const { guestToken, guest, bookingId } = await makeCancelledPaidBooking({ amount: 5000 });

    const res = await requestRefund(guestToken, { booking_id: bookingId });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('processing');

    const call = mpesaB2C.initiateB2C.mock.calls[0][0];
    expect(call.amount).toBe(5000);
    expect(call.phone).toBe('254722333444');
    expect(call.remarks).toBe('OMARI refund');

    const refund = await db('payout_requests').where({ booking_id: bookingId }).first();
    expect(refund.kind).toBe('refund');
    expect(refund.status).toBe('processing');
    expect(refund.requires_approval).toBe(false);
    expect(refund.destination_phone).toBe('254722333444');
    expect(Number(refund.amount)).toBe(5000);

    // Both legs exist and are wired to the right rows.
    const claim = await db('ledger_transactions')
      .where({ source_table: 'bookings', source_id: bookingId, type: 'refund_payable' }).first();
    expect(claim).toBeTruthy();
    const send = await db('ledger_transactions')
      .where({ source_table: 'payout_requests', source_id: refund.id, type: 'payout' }).first();
    expect(send).toBeTruthy();
    expect(refund.ledger_transaction_id).toBe(send.id);

    // Claim raised then spent: the guest holds nothing, and the suspense
    // account is square because the cash really left for them.
    expect(await balance(guest.id)).toEqual({ available: 0, pending: 0 });
    expect(await suspense()).toEqual({ available: 0, pending: 0 });
  });

  it('never lets the caller redirect the refund to another handset', async () => {
    const { guestToken, bookingId } = await makeCancelledPaidBooking();

    const res = await requestRefund(guestToken, {
      booking_id: bookingId,
      destination_phone: '254799999999', // attacker-style override attempt
      amount: 999999,                    // and an amount override for good measure
    });
    expect(res.status).toBe(201);

    const call = mpesaB2C.initiateB2C.mock.calls[0][0];
    expect(call.phone).toBe('254722333444'); // the booking owner's own phone on file
    expect(call.amount).toBe(5000);          // the reversed transaction's own amount
    const refund = await db('payout_requests').where({ booking_id: bookingId }).first();
    expect(refund.destination_phone).toBe('254722333444');
    expect(Number(refund.amount)).toBe(5000);
  });

  it('refuses a guest with no verified phone on file rather than guessing one', async () => {
    const { guestToken, guest, bookingId } = await makeCancelledPaidBooking();
    await db('users').where({ id: guest.id }).update({ phone: null });

    const res = await requestRefund(guestToken, { booking_id: bookingId });
    expect(res.status).toBe(400);
    expect(mpesaB2C.initiateB2C).not.toHaveBeenCalled();
    expect(await db('payout_requests').where({ booking_id: bookingId })).toHaveLength(0);
  });
});

describe('WI-20 -- the approval threshold boundary (KES 10,000)', () => {
  it('just under the threshold fires B2C without an admin', async () => {
    const { guestToken, bookingId } = await makeCancelledPaidBooking({ amount: 9999 });

    const res = await requestRefund(guestToken, { booking_id: bookingId });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('processing');
    expect(mpesaB2C.initiateB2C).toHaveBeenCalledTimes(1);

    const refund = await db('payout_requests').where({ booking_id: bookingId }).first();
    expect(refund.requires_approval).toBe(false);
  });

  it('exactly at the threshold queues for approval and sends nothing yet', async () => {
    const { guestToken, guest, bookingId } = await makeCancelledPaidBooking({ amount: 10000 });

    const res = await requestRefund(guestToken, { booking_id: bookingId });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('pending_approval');
    expect(mpesaB2C.initiateB2C).not.toHaveBeenCalled();

    const refund = await db('payout_requests').where({ booking_id: bookingId }).first();
    expect(refund.status).toBe('pending_approval');
    expect(refund.requires_approval).toBe(true);
    expect(refund.mpesa_conversation_id).toBeNull();

    // Reserved up front all the same -- approval can never create a
    // double-spend, exactly as for an agent withdrawal.
    expect(await balance(guest.id)).toEqual({ available: 0, pending: 0 });
    expect(await suspense()).toEqual({ available: 0, pending: 0 });
  });

  it('above the threshold queues for approval', async () => {
    const { guestToken, bookingId } = await makeCancelledPaidBooking({ amount: 25000 });

    const res = await requestRefund(guestToken, { booking_id: bookingId });
    expect(res.body.status).toBe('pending_approval');
    expect(mpesaB2C.initiateB2C).not.toHaveBeenCalled();
  });
});

describe('WI-20 -- a queued refund flows through the existing admin approval queue', () => {
  it('appears in the same queue as payouts and approving it fires the B2C refund', async () => {
    const { guestToken, bookingId } = await makeCancelledPaidBooking({ amount: 15000 });
    const admin = await makeAuthedUser({ role: 'admin' });
    await requestRefund(guestToken, { booking_id: bookingId });
    const refund = await db('payout_requests').where({ booking_id: bookingId }).first();

    const list = await request(app).get('/api/admin/payouts?status=pending_approval&kind=refund')
      .set('Authorization', `Bearer ${admin.token}`);
    expect(list.status).toBe(200);
    expect(list.body.data.map(r => r.id)).toContain(refund.id);

    const approve = await request(app).patch(`/api/admin/payouts/${refund.id}/approve`)
      .set('Authorization', `Bearer ${admin.token}`);
    expect(approve.status).toBe(200);

    const call = mpesaB2C.initiateB2C.mock.calls[0][0];
    expect(call.amount).toBe('15000.00');
    expect(call.phone).toBe('254722333444');
    expect(call.remarks).toBe('OMARI refund'); // the guest must not see "payout"

    const updated = await db('payout_requests').where({ id: refund.id }).first();
    expect(updated.status).toBe('processing');
    expect(updated.approved_by).toBe(admin.user.id);
    expect(await db('admin_audit_log').where({ action: 'payout.approve', target_id: refund.id })).toHaveLength(1);
  });

  it('rejecting returns the money to the guest as a standing claim, not into thin air', async () => {
    const { guestToken, guest, bookingId, amount } = await makeCancelledPaidBooking({ amount: 15000 });
    const admin = await makeAuthedUser({ role: 'admin' });
    await requestRefund(guestToken, { booking_id: bookingId });
    const refund = await db('payout_requests').where({ booking_id: bookingId }).first();

    const res = await request(app).patch(`/api/admin/payouts/${refund.id}/reject`)
      .set('Authorization', `Bearer ${admin.token}`).send({ reason: 'Verifying the guest first' });
    expect(res.status).toBe(200);
    expect((await db('payout_requests').where({ id: refund.id }).first()).status).toBe('rejected');

    // The platform still owes this money -- rejecting the transfer must not
    // erase the debt, or the guest is quietly out of pocket again.
    expect(await balance(guest.id)).toEqual({ available: amount, pending: 0 });
    expect((await suspense()).available).toBe(-amount);
  });
});

describe('WI-20 -- the ledger stays honest across failure and retry', () => {
  it('reverses only the send leg when B2C fails, leaving the guest\'s claim standing', async () => {
    const { guestToken, guest, bookingId, amount } = await makeCancelledPaidBooking();
    mpesaB2C.initiateB2C.mockRejectedValueOnce(new Error('Sandbox unreachable'));

    const res = await requestRefund(guestToken, { booking_id: bookingId });
    expect(res.status).toBe(502);

    const refund = await db('payout_requests').where({ booking_id: bookingId }).first();
    expect(refund.status).toBe('failed');
    const send = await db('ledger_transactions')
      .where({ source_table: 'payout_requests', source_id: refund.id, type: 'payout' }).first();
    expect(send.status).toBe('reversed');
    // The claim is NOT reversed -- the guest is still owed the money.
    const claim = await db('ledger_transactions')
      .where({ source_table: 'bookings', source_id: bookingId, type: 'refund_payable' }).first();
    expect(claim.status).toBe('posted');
    expect(await balance(guest.id)).toEqual({ available: amount, pending: 0 });
  });

  it('a retry after a failed send pays once, never twice', async () => {
    const { guestToken, guest, bookingId, amount } = await makeCancelledPaidBooking();
    mpesaB2C.initiateB2C.mockRejectedValueOnce(new Error('Sandbox unreachable'));
    expect((await requestRefund(guestToken, { booking_id: bookingId })).status).toBe(502);

    const retry = await requestRefund(guestToken, { booking_id: bookingId });
    expect(retry.status).toBe(201);

    // The claim must be raised once per booking for all time. If the retry
    // had re-credited it, the guest would end on +amount here with a real
    // B2C payment already sent -- paid twice for one cancelled booking.
    expect(await db('ledger_transactions')
      .where({ source_table: 'bookings', source_id: bookingId, type: 'refund_payable' })).toHaveLength(1);
    expect(await balance(guest.id)).toEqual({ available: 0, pending: 0 });
    expect(await suspense()).toEqual({ available: 0, pending: 0 });
    expect(mpesaB2C.initiateB2C.mock.calls.filter(c => c[0].amount === amount)).toHaveLength(2);
  });

  it('does not collide with the cancellation reversal\'s own refund transaction', async () => {
    // reverseLedgerTransaction records the cancellation as type 'refund' under
    // ('bookings', id). Keying the guest's claim on that same triple would hit
    // postLedgerTransaction's idempotency check, silently credit nobody, and
    // still fire a real B2C payment -- money out with no ledger entry at all.
    const { guestToken, bookingId } = await makeCancelledPaidBooking();
    await requestRefund(guestToken, { booking_id: bookingId });

    const reversal = await db('ledger_transactions')
      .where({ source_table: 'bookings', source_id: bookingId, type: 'refund' }).first();
    const claim = await db('ledger_transactions')
      .where({ source_table: 'bookings', source_id: bookingId, type: 'refund_payable' }).first();
    expect(reversal).toBeTruthy();
    expect(claim).toBeTruthy();
    expect(claim.id).not.toBe(reversal.id);
    // The claim really moved money, i.e. it was not a silent no-op.
    expect(await db('ledger_entries').where({ transaction_id: claim.id })).toHaveLength(2);
  });

  it('refuses a second refund while one is already in flight', async () => {
    const { guestToken, bookingId } = await makeCancelledPaidBooking();
    expect((await requestRefund(guestToken, { booking_id: bookingId })).status).toBe(201);

    const second = await requestRefund(guestToken, { booking_id: bookingId });
    expect(second.status).toBe(409);
    expect(mpesaB2C.initiateB2C).toHaveBeenCalledTimes(1);
    expect(await db('payout_requests').where({ booking_id: bookingId })).toHaveLength(1);
  });

  it('will not pay a refund the guest has already withdrawn through the payouts route', async () => {
    // After a failed send the claim sits in the guest's available balance,
    // where POST /api/payouts can legitimately spend it. A retry must then
    // find nothing to send rather than driving the account negative and
    // paying the same money a second time.
    const { guestToken, guest, bookingId, amount } = await makeCancelledPaidBooking();
    mpesaB2C.initiateB2C.mockRejectedValueOnce(new Error('Sandbox unreachable'));
    await requestRefund(guestToken, { booking_id: bookingId });
    expect(await balance(guest.id)).toEqual({ available: amount, pending: 0 });

    const withdrawal = await request(app).post('/api/payouts')
      .set('Authorization', `Bearer ${guestToken}`).send({ amount });
    expect(withdrawal.status).toBe(201);
    expect(await balance(guest.id)).toEqual({ available: 0, pending: 0 });

    const retry = await requestRefund(guestToken, { booking_id: bookingId });
    expect(retry.status).toBe(409);
    expect((await balance(guest.id)).available).toBe(0); // never negative
  });
});

describe('WI-20 -- what may not be refunded', () => {
  it('refuses a booking that was never cancelled', async () => {
    seq += 1;
    const { user: agent } = await makeAuthedUser({ role: 'agent' });
    const { user: guest, token } = await makeAuthedUser({ role: 'buyer', phone: '0722333444' });
    const [{ id: listingId }] = await db('listings').insert({
      slug: `stay-live-${seq}`, title: 'Live Stay', type: 'stay', county: 'Nairobi',
      town: 'Kilimani', price: 5000, nightly_rate: 5000, agent_id: agent.id, status: 'live',
    }).returning('id');
    const [{ id: bookingId }] = await db('bookings').insert({
      reference: `NYM-LIVE-${seq}`, user_id: guest.id, listing_id: listingId, type: 'stay',
      total_amount: 5000, status: 'confirmed', payment_status: 'paid', check_in: FAR_CHECK_IN,
    }).returning('id');

    const res = await requestRefund(token, { booking_id: bookingId });
    expect(res.status).toBe(409);
    expect(mpesaB2C.initiateB2C).not.toHaveBeenCalled();
  });

  it('refuses a cancelled booking that was never paid', async () => {
    seq += 1;
    const { user: agent } = await makeAuthedUser({ role: 'agent' });
    const { user: guest, token } = await makeAuthedUser({ role: 'buyer', phone: '0722333444' });
    const [{ id: listingId }] = await db('listings').insert({
      slug: `stay-unpaid-${seq}`, title: 'Unpaid Stay', type: 'stay', county: 'Nairobi',
      town: 'Kilimani', price: 5000, nightly_rate: 5000, agent_id: agent.id, status: 'live',
    }).returning('id');
    const [{ id: bookingId }] = await db('bookings').insert({
      reference: `NYM-UNPAID-${seq}`, user_id: guest.id, listing_id: listingId, type: 'stay',
      total_amount: 5000, status: 'cancelled', payment_status: 'unpaid', check_in: FAR_CHECK_IN,
    }).returning('id');

    const res = await requestRefund(token, { booking_id: bookingId });
    expect(res.status).toBe(409);
    expect(mpesaB2C.initiateB2C).not.toHaveBeenCalled();
  });

  it('refuses somebody else\'s cancelled booking', async () => {
    const { bookingId } = await makeCancelledPaidBooking();
    const { token: stranger } = await makeAuthedUser({ role: 'buyer', phone: '0711222333' });

    const res = await requestRefund(stranger, { booking_id: bookingId });
    expect(res.status).toBe(404); // not 403 -- no confirmation the booking exists
    expect(mpesaB2C.initiateB2C).not.toHaveBeenCalled();
    expect(await db('payout_requests').where({ booking_id: bookingId })).toHaveLength(0);
  });

  it('rejects a missing or malformed booking_id', async () => {
    const { guestToken } = await makeCancelledPaidBooking();
    expect((await requestRefund(guestToken, {})).status).toBe(400);
    expect((await requestRefund(guestToken, { booking_id: 'abc' })).status).toBe(400);
    expect((await requestRefund(guestToken, { booking_id: -1 })).status).toBe(400);
    expect(mpesaB2C.initiateB2C).not.toHaveBeenCalled();
  });

  it('requires authentication', async () => {
    const { bookingId } = await makeCancelledPaidBooking();
    const res = await request(app).post('/api/payouts/refunds').send({ booking_id: bookingId });
    expect(res.status).toBe(401);
  });
});

describe('WI-20 -- the guest can see where their refund is', () => {
  it('lists only the caller\'s own refunds', async () => {
    const { guestToken, bookingId } = await makeCancelledPaidBooking();
    await requestRefund(guestToken, { booking_id: bookingId });
    const { token: stranger } = await makeAuthedUser({ role: 'buyer', phone: '0711222333' });

    const mine = await request(app).get('/api/payouts/refunds').set('Authorization', `Bearer ${guestToken}`);
    expect(mine.status).toBe(200);
    expect(mine.body).toHaveLength(1);
    expect(mine.body[0].booking_id).toBe(bookingId);
    expect(mine.body[0].status).toBe('processing');

    const theirs = await request(app).get('/api/payouts/refunds').set('Authorization', `Bearer ${stranger}`);
    expect(theirs.body).toHaveLength(0);
  });
});

describe('WI-20 -- Safaricom\'s async result applies to refunds unchanged', () => {
  it('marks a successful refund completed and leaves the money gone', async () => {
    const { guestToken, guest, bookingId } = await makeCancelledPaidBooking();
    await requestRefund(guestToken, { booking_id: bookingId });
    const refund = await db('payout_requests').where({ booking_id: bookingId }).first();

    const res = await request(app).post('/api/payouts/b2c/result').send({
      Result: { OriginatorConversationID: refund.mpesa_originator_conversation_id, ResultCode: 0,
        ResultParameters: { ResultParameter: [{ Key: 'TransactionReceipt', Value: 'REFUNDRCPT1' }] } },
    });
    expect(res.status).toBe(200);

    const updated = await db('payout_requests').where({ id: refund.id }).first();
    expect(updated.status).toBe('completed');
    expect(updated.mpesa_transaction_id).toBe('REFUNDRCPT1');
    expect(await balance(guest.id)).toEqual({ available: 0, pending: 0 });
    expect(await suspense()).toEqual({ available: 0, pending: 0 });
  });

  it('returns the claim to the guest when Safaricom reports the refund failed', async () => {
    const { guestToken, guest, bookingId, amount } = await makeCancelledPaidBooking();
    await requestRefund(guestToken, { booking_id: bookingId });
    const refund = await db('payout_requests').where({ booking_id: bookingId }).first();

    await request(app).post('/api/payouts/b2c/result').send({
      Result: { OriginatorConversationID: refund.mpesa_originator_conversation_id,
        ResultCode: 1, ResultDesc: 'Insufficient funds in the B2C shortcode' },
    });

    expect((await db('payout_requests').where({ id: refund.id }).first()).status).toBe('failed');
    expect(await balance(guest.id)).toEqual({ available: amount, pending: 0 });
  });
});
