// Cancelling, expiring and completing stay bookings. The policy itself is in
// shared/stay-cancellation.js; this file applies it to the booking and the
// ledger.
import { db } from './db.js';
import { postLedgerTransaction, reverseLedgerTransaction } from './ledger.js';
import { notifyUser } from './notify.js';
import { ymdOf } from './billing.js';
import { nairobiDateString } from '../shared/stay-pricing.js';
import { guestCancellationTier, splitCancelledStay } from '../shared/stay-cancellation.js';

const kes = n => `KES ${Number(n).toLocaleString('en-KE')}`;
const fail = (status, message) => Object.assign(new Error(message), { status });

// What the guest would get back if they cancelled now, for their bookings
// list. Null when there is nothing left to cancel.
export function cancellationQuote(row, now = new Date()) {
  if (row.type !== 'stay' || ['cancelled', 'completed'].includes(row.status)) return null;
  const tier = guestCancellationTier(ymdOf(row.check_in), now);
  const paid = row.payment_status === 'paid'
    ? Number(row.upfront_amount ?? row.total_amount ?? 0) + (row.balance_status === 'paid' ? Number(row.balance_amount || 0) : 0)
    : 0;
  const { refund } = splitCancelledStay({
    paid, serviceFee: row.service_fee_amount, commissionRate: row.commission_rate, percent: tier.percent, byGuest: true,
  });
  return {
    can_cancel: paid === 0 || !tier.started, paid, refund, percent: tier.percent,
    service_fee: Number(row.service_fee_amount || 0),
    full_until: tier.fullUntil, half_until: tier.halfUntil,
    paid_to_host: row.balance_status === 'paid_to_host' ? Number(row.balance_amount || 0) : 0,
  };
}

// Cancels one booking. `row` must be locked by the caller's transaction.
// by: 'guest' | 'host' | 'admin' | 'expired'.
// Every payment is reversed in full first, then whatever the policy lets the
// host and OMARI keep is posted as its own transaction, so the original
// entries are never edited. The guest's refund is recorded on the booking and
// sent separately (server/refunds.js).
export async function cancelBooking(trx, row, { by, actorId = null, reason = null, now = new Date() }) {
  if (row.status === 'cancelled') return { reversed: false, refund: row.refund_amount == null ? null : Number(row.refund_amount), already: true };
  if (row.status === 'completed') throw fail(400, 'Cannot cancel completed booking');

  const isStay = row.type === 'stay';
  const paid = row.payment_status === 'paid';
  const tier = guestCancellationTier(ymdOf(row.check_in), now);
  if (isStay && paid && by === 'guest' && tier.started) {
    throw fail(409, 'This stay has already started, so it can’t be cancelled here. Contact your host or OMARI support.');
  }
  // The host's money becomes available on the check-in date, so from then on
  // only OMARI can cancel.
  if (isStay && by === 'host' && row.check_in && nairobiDateString(now) >= ymdOf(row.check_in)) {
    throw fail(409, 'This stay starts today or has already started. Contact OMARI support to cancel it.');
  }

  const posted = await trx('ledger_transactions').where({ status: 'posted' }).andWhere(q => q
    .where({ source_table: 'bookings', source_id: row.id, type: 'booking_payment' })
    .orWhere({ source_table: 'booking_balances', source_id: row.id, type: 'booking_balance' }));
  for (const txn of posted) {
    await reverseLedgerTransaction(trx, txn.id, {
      createdBy: actorId, notes: `Booking ${row.reference} cancelled by ${by}${txn.type === 'booking_balance' ? ' (balance)' : ''}`,
    });
  }

  const update = {
    status: 'cancelled', cancelled_by: by, cancelled_at: now, updated_at: now,
    cancel_reason: reason ? String(reason).slice(0, 500) : null,
  };
  let refund = null;
  if (isStay && posted.length) {
    const listing = row.listing_id ? await trx('listings').where({ id: row.listing_id }).first('agent_id') : null;
    const amount = posted.reduce((sum, t) => sum + Number(t.amount), 0);
    const rate = row.commission_rate ?? posted.find(t => t.type === 'booking_payment')?.commission_rate ?? 0;
    const split = splitCancelledStay({
      paid: amount, serviceFee: row.service_fee_amount, commissionRate: rate, percent: tier.percent, byGuest: by === 'guest',
    });
    const hostShare = listing?.agent_id ? split.host : 0;
    const platformShare = +(split.platform + split.host - hostShare).toFixed(2);
    const kept = +(hostShare + platformShare).toFixed(2);
    if (kept > 0) {
      const entries = [{ ownerType: 'mpesa_suspense', ownerId: null, direction: 'debit', amount: kept }];
      if (hostShare > 0) entries.push({ ownerType: 'user', ownerId: listing.agent_id, direction: 'credit', amount: hostShare });
      if (platformShare > 0) entries.push({ ownerType: 'platform', ownerId: null, direction: 'credit', amount: platformShare });
      await postLedgerTransaction(trx, {
        type: 'cancellation_fee', sourceTable: 'bookings', sourceId: row.id, amount: kept, commissionRate: Number(rate),
        createdBy: actorId, notes: `Kept from cancelled booking ${row.reference}`, entries,
      });
    }
    refund = split.refund;
    Object.assign(update, { refund_amount: refund, cancellation_host_amount: hostShare });
  }
  await trx('bookings').where({ id: row.id }).update(update);
  return { reversed: posted.length > 0, refund, hostShare: Number(update.cancellation_host_amount || 0), already: false };
}

// Tells whoever didn't cancel. Returns a deferred push, like notifyUser().
export async function notifyCancellation(trx, row, { by, refund, hostShare, reason }) {
  const listing = row.listing_id ? await trx('listings').where({ id: row.listing_id }).first('agent_id', 'title') : null;
  const stay = listing?.title || 'your stay';
  const sends = [];
  if (by !== 'guest') {
    const who = by === 'host' ? 'Your host' : 'OMARI';
    sends.push(await notifyUser(trx, {
      userId: row.user_id, type: 'booking_cancelled', link: 'bookings',
      text: `${who} cancelled booking ${row.reference} (${stay})${reason ? `: ${reason}` : ''}.`
        + (refund > 0 ? ` ${kes(refund)} is owed back to you.` : '')
        + (row.balance_status === 'paid_to_host' ? ` Ask your host for the ${kes(row.balance_amount)} you paid them directly.` : ''),
    }));
  }
  if (by !== 'host' && listing?.agent_id && row.payment_status === 'paid') {
    sends.push(await notifyUser(trx, {
      userId: listing.agent_id, type: 'booking_cancelled', link: 'my-dashboard',
      text: `Booking ${row.reference} (${stay}) was cancelled by ${by === 'guest' ? 'the guest' : 'OMARI'}.`
        + (hostShare > 0 ? ` ${kes(hostShare)} was added to your balance.` : ' Those dates are open again.')
        + (row.balance_status === 'paid_to_host' ? ` You marked ${kes(row.balance_amount)} as received from the guest directly; settle that with them.` : ''),
    }));
  }
  return async () => { for (const send of sends) await send?.(); };
}

// Frees the dates of stays nobody paid for in time. A prompt sent in the last
// five minutes may still be paid, so those wait for the next run. A payment
// that lands after this is dealt with in applyPaymentSuccess (routes/mpesa.js).
export async function expireUnpaidStays(now = new Date()) {
  const due = await db('bookings')
    .where({ type: 'stay', status: 'pending', payment_status: 'unpaid' })
    .where('hold_expires_at', '<=', now)
    .whereNotExists(q => q.select(db.raw('1')).from('mpesa_transactions as t')
      .whereRaw("(t.booking_id = bookings.id or (t.source_table = 'bookings' and t.source_id = bookings.id))")
      .where('t.status', 'pending').where('t.created_at', '>', new Date(now.getTime() - 5 * 60 * 1000)))
    .orderBy('id').limit(100).pluck('id');
  let expired = 0;
  for (const id of due) {
    const send = await db.transaction(async trx => {
      const row = await trx('bookings').where({ id }).forUpdate().first();
      if (row?.status !== 'pending' || row.payment_status !== 'unpaid') return null;
      await cancelBooking(trx, row, { by: 'expired', now });
      expired += 1;
      return notifyUser(trx, {
        userId: row.user_id, type: 'booking_expired', link: 'bookings',
        text: `Booking ${row.reference} wasn't paid in time, so its dates were released. Book again if you still want them.`,
      });
    });
    await send?.();
  }
  return expired;
}

// A paid stay is completed the day after check-out. After that it can't be
// cancelled.
export async function completeFinishedStays(now = new Date()) {
  return db('bookings')
    .where({ type: 'stay', status: 'confirmed', payment_status: 'paid' })
    .where('check_out', '<', nairobiDateString(now))
    .update({ status: 'completed', completed_at: now, updated_at: now });
}

// A payment that arrives for a stay already released as unpaid: take the
// booking back if its dates are still free. False if someone else has them.
export async function reviveExpiredStay(trx, row, now = new Date()) {
  if (row.type !== 'stay' || row.cancelled_by !== 'expired') return false;
  if (guestCancellationTier(ymdOf(row.check_in), now).started) return false;
  try {
    await trx.transaction(sp => sp('bookings').where({ id: row.id }).update({
      status: 'pending', cancelled_by: null, cancelled_at: null, updated_at: now,
    }));
    return true;
  } catch (err) {
    if (err.code === '23P01') return false; // bookings_no_overlapping_stay_dates
    throw err;
  }
}
