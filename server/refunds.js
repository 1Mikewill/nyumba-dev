// Refunds owed on cancelled, paid bookings: how much, and the ledger entries.
// Shared by the guest's own M-Pesa refund (routes/payouts.js) and an admin
// recording one sent by hand (routes/admin/bookings.js), so a booking can
// never be refunded once each way.
import { getOrCreateAccount, postLedgerTransaction } from './ledger.js';

const fail = (status, message) => Object.assign(new Error(message), { status });

// `booking` must be locked by the caller. Throws when nothing can be refunded.
export async function refundOwed(trx, booking) {
  if (booking.status !== 'cancelled') throw fail(409, 'Only a cancelled booking can be refunded');
  if (booking.payment_status !== 'paid') throw fail(409, 'This booking was never paid');

  // The reversal is the proof a refund is genuinely owed.
  const original = await trx('ledger_transactions')
    .where({ source_table: 'bookings', source_id: booking.id, type: 'booking_payment' }).first();
  if (!original) throw fail(409, 'This booking has no payment ledger transaction to refund');
  if (original.status !== 'reversed') throw fail(409, 'This booking payment has not been reversed');
  let amount = Number(original.amount);
  // A stay booked with a deposit may also have had its balance paid in the
  // app, posted under its own source (routes/mpesa.js).
  const balancePayment = await trx('ledger_transactions')
    .where({ source_table: 'booking_balances', source_id: booking.id, type: 'booking_balance' }).first();
  if (balancePayment) {
    if (balancePayment.status !== 'reversed') throw fail(409, 'This booking\'s balance payment has not been reversed');
    amount = +(amount + Number(balancePayment.amount)).toFixed(2);
  }
  // A cancelled stay refunds what the policy worked out when it was cancelled
  // (server/stayCancellation.js), never more than was paid. Other bookings,
  // and stays cancelled before the policy, refund everything.
  if (booking.refund_amount != null) amount = Math.min(amount, Number(booking.refund_amount));
  if (!(amount > 0)) throw fail(409, 'Nothing to refund on this booking');

  // A failed or rejected attempt may be retried; anything else means a refund
  // is already in flight or already paid.
  const inFlight = await trx('payout_requests')
    .where({ kind: 'refund', booking_id: booking.id })
    .whereNotIn('status', ['failed', 'rejected']).first();
  if (inFlight) throw fail(409, `A refund for this booking is already ${inFlight.status}`);
  return amount;
}

// Records the guest's claim, then the money leaving for them. Returns the
// send transaction's id, which a failed M-Pesa transfer reverses.
export async function postRefund(trx, booking, { amount, refundId, createdBy }) {
  const account = await getOrCreateAccount(trx, 'user', booking.user_id);
  // Leg 1 -- the guest's claim. Keyed on the BOOKING, not on this refund
  // request, which makes it post at most once per booking for all time via
  // ledger_transactions' unique(source_table, source_id, type): a retry after
  // a failed send finds it already posted and credits nothing a second time.
  // The type must be 'refund_payable' rather than 'refund' because
  // reverseLedgerTransaction already used ('bookings', id, 'refund') on the
  // cancellation -- reusing it would silently no-op and money would leave
  // backed by no ledger entry at all.
  await postLedgerTransaction(trx, {
    type: 'refund_payable', sourceTable: 'bookings', sourceId: booking.id, amount,
    createdBy, notes: `Refund owed to guest on cancelled booking ${booking.reference}`,
    entries: [
      { ownerType: 'mpesa_suspense', ownerId: null, direction: 'debit', amount },
      { ownerType: 'user', ownerId: booking.user_id, direction: 'credit', amount },
    ],
  });
  // Because leg 1 is once-per-booking, a retry does NOT re-credit -- so the
  // claim must still be there to spend. It won't be if the guest already
  // withdrew it through POST /api/payouts after an earlier attempt failed.
  // The account row is locked, so no one can spend it before leg 2.
  const funded = await trx('ledger_accounts').where({ id: account.id }).first();
  if (Number(funded.available_balance) < amount) throw fail(409, 'The refund balance for this booking is no longer available');
  // Leg 2 -- the send, the same shape as an ordinary payout.
  const posted = await postLedgerTransaction(trx, {
    type: 'payout', sourceTable: 'payout_requests', sourceId: refundId, amount,
    createdBy, notes: `Refund of booking ${booking.reference}`,
    entries: [
      { ownerType: 'user', ownerId: booking.user_id, direction: 'debit', amount },
      { ownerType: 'mpesa_suspense', ownerId: null, direction: 'credit', amount },
    ],
  });
  await trx('payout_requests').where({ id: refundId }).update({ ledger_transaction_id: posted.transactionId });
  return posted.transactionId;
}
