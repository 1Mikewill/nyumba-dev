import { db } from './db.js';

// Fixed hold/release policies per transaction type -- a lookup object rather
// than a DB table, since the type list is small and this is auditable via
// git blame/tests just as well as a runtime-editable config would be.
//   immediate      -- entries post straight to 'available', no separate release step
//   check_in       -- released by the maturity sweep once bookings.check_in arrives
//   job_completed  -- released by services_market.js's completed-job transition
//   net_t_plus_1   -- released by the maturity sweep, 1 day after posting
export const HOLD_POLICY = {
  booking_payment:     'check_in',
  // The balance of a stay booked with a deposit, when the guest pays it in
  // the app. Held to check-in exactly like the deposit's host share.
  booking_balance:     'check_in',
  // Money that arrived for a stay balance nobody owed any more (already paid
  // to the host in person, or the booking was cancelled mid-payment). It is
  // the guest's own money, credited straight to them -- there is nothing to
  // wait for. See applyPaymentSuccess in server/routes/mpesa.js.
  booking_overpayment: 'immediate',
  // What the host and OMARI keep when a guest cancels a paid stay late
  // (server/stayCancellation.js). The cancellation is final, so no wait.
  cancellation_fee:    'immediate',
  service_payment:     'job_completed',
  rent_payment:        'net_t_plus_1',
  landlord_subscription:'immediate',
  // An agent's or landlord's plan payment (shared/plans.js): OMARI's own
  // revenue the moment it's paid, with nothing to wait for.
  subscription_payment: 'immediate',
  commission:           'immediate',
  payout:               'immediate',
  refund:               'immediate',
  // The guest's claim on a cancelled-and-reversed booking: money the platform
  // is holding at Safaricom and owes back. 'immediate' because it is not
  // earnings waiting on a maturity event -- it is already owed the moment the
  // cancellation reversal lands, and the refund payout leg has to be able to
  // spend it in the same request. See POST /api/payouts/refunds.
  refund_payable:       'immediate',
  // WI-46: the open-booking deposit's own hold, separate from service_payment
  // (which still covers catalog-item bookings) so the two release paths never
  // collide on the same {source_table, source_id, type} key.
  service_deposit:       'job_completed',
  // WI-46: the commission true-up posted when a provider's quote is approved
  // (total now known) -- nets the flat deposit against the real commission on
  // the provider's own ledger balance, never against the customer.
  service_commission_trueup: 'job_completed',
  // WI-46: an admin-approved deposit-refund dispute credits the customer's
  // own ledger account, withdrawable immediately through the existing
  // POST /api/payouts -- by the time this posts, an admin has already
  // decided the money is owed, there is no further event to wait on.
  service_deposit_refund: 'immediate',
  // A commitment deposit credited to the provider: the job was completed, or
  // the client cancelled late or didn't turn up (server/serviceDeposits.js).
  service_deposit_payout: 'immediate',
};

function reference(prefix) {
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
}

// Locks (or creates) a single ledger_accounts row for the life of the
// caller's transaction. Must always be called from inside a db.transaction --
// it never opens its own, since the lock is only meaningful for the
// transaction that's about to read-then-write the balance columns.
export async function getOrCreateAccount(trx, ownerType, ownerId = null) {
  let account = await trx('ledger_accounts').where({ owner_type: ownerType, owner_id: ownerId }).forUpdate().first();
  if (!account) {
    const [{ id }] = await trx('ledger_accounts').insert({ owner_type: ownerType, owner_id: ownerId }).returning('id');
    account = await trx('ledger_accounts').where({ id }).forUpdate().first();
  }
  return account;
}

// The core posting primitive. entries: [{ ownerType, ownerId, direction: 'debit'|'credit', amount, balanceState? }, ...]
// Debits and credits must sum to the same total (double-entry: money is only
// ever moved between named accounts, never created or destroyed). Idempotent
// against a retried Safaricom webhook or a duplicate trigger firing twice for
// the same source event, via ledger_transactions' unique(source_table,
// source_id, type) constraint -- a second attempt is a safe no-op, not an error.
export async function postLedgerTransaction(dbOrTrx, {
  type, sourceTable, sourceId, amount, commissionRate = null, createdBy = null, notes = null, entries,
}) {
  const debits = entries.filter(e => e.direction === 'debit').reduce((s, e) => s + Number(e.amount), 0);
  const credits = entries.filter(e => e.direction === 'credit').reduce((s, e) => s + Number(e.amount), 0);
  if (Math.abs(debits - credits) > 0.005) {
    throw Object.assign(new Error('Ledger entries do not balance'), { status: 500 });
  }

  return dbOrTrx.transaction(async trx => {
    const existing = await trx('ledger_transactions')
      .where({ source_table: sourceTable, source_id: sourceId, type }).first();
    if (existing) return { transactionId: existing.id, alreadyPosted: true };

    const [{ id: transactionId }] = await trx('ledger_transactions').insert({
      reference: reference('LT'), type, source_table: sourceTable, source_id: sourceId,
      amount, commission_rate: commissionRate, created_by: createdBy, notes,
    }).returning('id');

    // Lock accounts in a stable order (owner_type then owner_id) so a
    // concurrently-posting transaction touching the same two accounts in the
    // opposite order can't deadlock against this one.
    const sorted = [...entries].sort((a, b) =>
      `${a.ownerType}:${a.ownerId ?? ''}`.localeCompare(`${b.ownerType}:${b.ownerId ?? ''}`));

    for (const e of sorted) {
      const account = await getOrCreateAccount(trx, e.ownerType, e.ownerId ?? null);
      const balanceState = e.balanceState || (HOLD_POLICY[type] === 'immediate' ? 'available' : 'pending');
      await trx('ledger_entries').insert({
        transaction_id: transactionId, account_id: account.id,
        direction: e.direction, amount: e.amount, balance_state: balanceState,
        released_at: balanceState === 'available' ? new Date() : null,
      });
      const column = balanceState === 'available' ? 'available_balance' : 'pending_balance';
      const signedAmount = e.direction === 'credit' ? Number(e.amount) : -Number(e.amount);
      await trx('ledger_accounts').where({ id: account.id }).update({ [column]: trx.raw(`${column} + ?`, [signedAmount]) });
    }
    return { transactionId, alreadyPosted: false };
  });
}

// Flips every still-pending entry for one already-posted transaction to
// available, moving the cached amount from pending_balance to
// available_balance on each affected account atomically. A no-op if the
// transaction doesn't exist or was already fully released/reversed.
export async function releaseEntriesForSource(dbOrTrx, sourceTable, sourceId, type) {
  return dbOrTrx.transaction(async trx => {
    const txn = await trx('ledger_transactions')
      .where({ source_table: sourceTable, source_id: sourceId, type, status: 'posted' }).first();
    if (!txn) return;
    const pendingEntries = await trx('ledger_entries')
      .where({ transaction_id: txn.id, balance_state: 'pending' }).forUpdate();
    for (const entry of pendingEntries) {
      await trx('ledger_entries').where({ id: entry.id }).update({ balance_state: 'available', released_at: new Date() });
      // Move this entry's amount from pending_balance to available_balance,
      // respecting the sign its direction originally applied -- a credit
      // (money earned, held) flips from -pending/+available; a debit (money
      // leaving) flips the other way. Keeps this correct regardless of
      // whether the entry was a credit or a debit, not just the common case.
      const signedAmount = entry.direction === 'credit' ? Number(entry.amount) : -Number(entry.amount);
      await trx('ledger_accounts').where({ id: entry.account_id }).update({
        pending_balance: trx.raw('pending_balance - ?', [signedAmount]),
        available_balance: trx.raw('available_balance + ?', [signedAmount]),
      });
    }
  });
}

// Posts an equal-and-opposite entry set against the original transaction and
// marks the original 'reversed' -- used for failed/rejected B2C payouts
// (credit the reserved money back) and refunds. Never mutates the original
// entries in place, so the ledger stays a true, append-only history.
export async function reverseLedgerTransaction(dbOrTrx, originalTransactionId, { createdBy = null, notes = null } = {}) {
  return dbOrTrx.transaction(async trx => {
    const original = await trx('ledger_transactions').where({ id: originalTransactionId }).forUpdate().first();
    if (!original || original.status === 'reversed') return null;
    const originalEntries = await trx('ledger_entries').where({ transaction_id: originalTransactionId });

    const [{ id: reversalId }] = await trx('ledger_transactions').insert({
      reference: reference('LT'), type: 'refund', source_table: original.source_table, source_id: original.source_id,
      amount: original.amount, created_by: createdBy, notes,
    }).returning('id');

    for (const e of originalEntries) {
      // The reversal entry lives in whichever bucket the original did --
      // undoing a still-pending credit removes it from pending_balance, it
      // never touches available_balance, since that money was never counted
      // there in the first place. Only entries that had already settled to
      // 'available' get undone against 'available_balance'. This is what
      // keeps the two materialized columns correct for every case: a
      // straightforward available-for-available reversal (e.g. a failed
      // payout, which only ever debits from available_balance) and a
      // still-held one (e.g. refunding a stay booking before check-in).
      const flippedDirection = e.direction === 'debit' ? 'credit' : 'debit';
      await trx('ledger_entries').insert({
        transaction_id: reversalId, account_id: e.account_id, direction: flippedDirection,
        amount: e.amount, balance_state: e.balance_state, released_at: e.balance_state === 'available' ? new Date() : null,
      });
      const column = e.balance_state === 'available' ? 'available_balance' : 'pending_balance';
      const reversalSign = flippedDirection === 'credit' ? Number(e.amount) : -Number(e.amount);
      await trx('ledger_accounts').where({ id: e.account_id }).update({ [column]: trx.raw(`${column} + ?`, [reversalSign]) });
    }

    await trx('ledger_transactions').where({ id: originalTransactionId })
      .update({ status: 'reversed', reversed_transaction_id: reversalId });
    return reversalId;
  });
}

// Finds transactions whose hold period has matured (check_in date arrived, or
// net_t_plus_1's 1-day window passed) and releases them. Run on an hourly
// setInterval from server/index.js -- there's no cron dependency in this repo,
// and an hourly in-process sweep is simple and sufficient given hold periods
// are measured in days, not seconds.
export async function releaseMaturedHolds() {
  const maturedRent = await db('ledger_transactions')
    .where({ type: 'rent_payment', status: 'posted' })
    .where('created_at', '<=', db.raw("now() - interval '1 day'"));
  for (const t of maturedRent) await releaseEntriesForSource(db, t.source_table, t.source_id, t.type);

  // A cancelled booking must never mature: its ledger transaction has been
  // reversed (server/routes/bookings.js) and releasing it anyway would move
  // the agent's held credit into available_balance, where a real B2C payout
  // could withdraw money for a booking that never happened. Without this
  // filter the reversal alone was not enough -- the sweep raced it.
  const maturedStays = await db('ledger_transactions as lt')
    .join('bookings as b', 'lt.source_id', 'b.id')
    .where({ 'lt.type': 'booking_payment', 'lt.status': 'posted' })
    .whereNot('b.status', 'cancelled')
    .where('b.check_in', '<=', db.raw('CURRENT_DATE'))
    .select('lt.*');
  for (const t of maturedStays) await releaseEntriesForSource(db, t.source_table, t.source_id, t.type);

  // A balance paid in the app is posted under 'booking_balances' (see
  // postBookingBalanceLedger in server/routes/mpesa.js) and matures on the
  // same check-in date, with the same never-for-a-cancelled-booking rule.
  const maturedBalances = await db('ledger_transactions as lt')
    .join('bookings as b', 'lt.source_id', 'b.id')
    .where({ 'lt.type': 'booking_balance', 'lt.source_table': 'booking_balances', 'lt.status': 'posted' })
    .whereNot('b.status', 'cancelled')
    .where('b.check_in', '<=', db.raw('CURRENT_DATE'))
    .select('lt.*');
  for (const t of maturedBalances) await releaseEntriesForSource(db, t.source_table, t.source_id, t.type);
}
