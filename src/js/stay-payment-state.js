// Where a stay booking's money stands, worked out once from a booking row
// (GET /api/bookings or the host dashboard's bookings list) so the guest's
// Bookings page, the guest dashboard and the host dashboard all agree on
// what is paid and what is still owed. Pure: no DOM, no fetch.
//
// A stay booked with a deposit is paid in two parts: the deposit when the
// guest books (upfront_amount), and the balance at check-in
// (balance_amount), which the guest pays in the app or to the host in
// person. A stay paid in full up front, or booked before deposits existed,
// has no balance and works exactly as before.

import { STAY_BOOKING_FEE_SHARE_PERCENT } from '../../shared/stay-pricing.js';

export function kes(n) {
  const v = Number(n);
  return 'KES ' + (Number.isFinite(v) ? Math.round(v).toLocaleString('en-KE') : '0');
}

// stage is one of:
//   cancelled     -- nothing to pay
//   payment_due   -- the full amount is due to confirm the booking
//   deposit_due   -- the deposit is due to confirm the booking
//   balance_due   -- confirmed; the balance is due by check-in
//   paid          -- nothing left to pay
export function stayPaymentState(row) {
  const total = Number(row?.total_amount) || 0;
  const balance = Number(row?.balance_amount) || 0;
  const hasDeposit = balance > 0 && !!row?.balance_status && row.balance_status !== 'none';
  const upfront = hasDeposit && row?.upfront_amount != null ? Number(row.upfront_amount) : total;
  const depositPaid = row?.payment_status === 'paid';
  let stage;
  if (row?.status === 'cancelled') stage = 'cancelled';
  else if (!depositPaid) stage = hasDeposit ? 'deposit_due' : 'payment_due';
  else if (hasDeposit && row.balance_status === 'due') stage = 'balance_due';
  else stage = 'paid';
  const balancePaidHow = row?.balance_status === 'paid' ? 'app'
    : row?.balance_status === 'paid_to_host' ? 'host' : null;
  const amountDue = stage === 'payment_due' || stage === 'deposit_due' ? upfront
    : stage === 'balance_due' ? balance : 0;
  // The host asked for less than OMARI's fees (0% included), so what was
  // paid up front is just OMARI's booking fee, not a deposit to the host.
  // Worked out from the fee amounts when the row has them, otherwise from the
  // percentage the host had set (below OMARI's share of the total).
  const fees = Number(row?.service_fee_amount) + Number(row?.commission_amount);
  const pct = row?.deposit_percent != null ? Number(row.deposit_percent) : null;
  const feesOnly = hasDeposit && (Number.isFinite(fees) && fees > 0
    ? upfront <= fees
    : pct !== null && pct < STAY_BOOKING_FEE_SHARE_PERCENT);
  return {
    stage, total, upfront, balance, hasDeposit, depositPaid, balancePaidHow, amountDue, feesOnly,
    depositPercent: row?.deposit_percent != null ? Number(row.deposit_percent) : null,
  };
}

// The guest's own view: label/value pairs for the money part of a booking
// card, in the order they should appear.
export function guestStayMoneyFields(row) {
  const s = stayPaymentState(row);
  if (!s.hasDeposit) {
    return [[s.depositPaid ? 'Total Paid' : 'Total Due', s.total ? kes(s.total) : '—']];
  }
  const what = s.feesOnly ? 'Booking Fee' : 'Deposit';
  const fields = [[what + (s.depositPaid ? ' Paid' : ' Due'), kes(s.upfront)]];
  if (s.stage === 'balance_due') fields.push(['Balance Due at Check-in', kes(s.balance)]);
  else if (s.balancePaidHow === 'app') fields.push(['Balance', 'Paid in the app']);
  else if (s.balancePaidHow === 'host') fields.push(['Balance', 'Paid to your host']);
  else fields.push(['Balance at Check-in', kes(s.balance)]);
  return fields;
}

// The host's view of one booking: a short status pill and the money lines
// shown under the total.
export function hostStayPaymentSummary(row) {
  const s = stayPaymentState(row);
  const earnings = row?.subtotal_amount != null && row?.commission_amount != null
    ? Number(row.subtotal_amount) - Number(row.commission_amount) : null;
  let pill;
  if (s.stage === 'cancelled') pill = { cls: 'low', label: row.cancelled_by === 'expired' ? 'Not Paid in Time' : 'Cancelled' };
  else if (s.stage === 'payment_due' || s.stage === 'deposit_due') pill = { cls: 'mid', label: 'Pending Payment' };
  else if (s.stage === 'balance_due') pill = { cls: 'mid', label: s.feesOnly ? 'Booking Fee Paid' : 'Deposit Paid' };
  else pill = { cls: 'high', label: s.hasDeposit ? 'Paid in Full' : 'Paid' };

  const lines = [];
  if (s.hasDeposit) {
    const what = s.feesOnly ? 'Booking fee' : 'Deposit';
    lines.push(what + (s.depositPaid ? ' paid ' : ' due ') + kes(s.upfront));
    if (s.stage === 'balance_due') lines.push(kes(s.balance) + ' due at check-in');
    else if (s.balancePaidHow === 'app') lines.push('Balance paid in the app');
    else if (s.balancePaidHow === 'host') lines.push('Balance paid to you');
  }
  if (Number(row?.discount_amount) > 0) lines.push((row.deal_summary || 'Deal') + ': guest saved ' + kes(row.discount_amount));
  if (s.stage === 'cancelled' && s.depositPaid && row.cancelled_by) {
    lines.push('Cancelled by ' + ({ guest: 'the guest', host: 'you' }[row.cancelled_by] || 'OMARI'));
    lines.push(Number(row.cancellation_host_amount) > 0 ? 'You keep ' + kes(row.cancellation_host_amount) : 'Refunded to the guest');
  }
  if (earnings !== null && s.stage !== 'cancelled') lines.push('You earn ' + kes(earnings));
  return { pill, lines, canMarkBalanceReceived: s.stage === 'balance_due', state: s };
}
