import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { postLedgerTransaction, releaseEntriesForSource, reverseLedgerTransaction, getOrCreateAccount, releaseMaturedHolds } from '../server/ledger.js';

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

async function balances(ownerType, ownerId = null) {
  const row = await db('ledger_accounts').where({ owner_type: ownerType, owner_id: ownerId }).first();
  return row ? { available: Number(row.available_balance), pending: Number(row.pending_balance) } : { available: 0, pending: 0 };
}

describe('postLedgerTransaction', () => {
  it('posts a balanced set of entries and updates both accounts correctly', async () => {
    const { transactionId, alreadyPosted } = await postLedgerTransaction(db, {
      type: 'commission', sourceTable: 'bookings', sourceId: 1, amount: 1500,
      entries: [
        { ownerType: 'mpesa_suspense', ownerId: null, direction: 'debit', amount: 1500 },
        { ownerType: 'platform', ownerId: null, direction: 'credit', amount: 1500 },
      ],
    });
    expect(alreadyPosted).toBe(false);
    expect(await balances('mpesa_suspense')).toEqual({ available: -1500, pending: 0 });
    expect(await balances('platform')).toEqual({ available: 1500, pending: 0 });

    const entries = await db('ledger_entries').where({ transaction_id: transactionId });
    expect(entries).toHaveLength(2);
    expect(entries.every(e => e.balance_state === 'available')).toBe(true); // 'commission' is an immediate-hold type
  });

  it('defaults non-immediate types to a pending balance_state', async () => {
    await postLedgerTransaction(db, {
      type: 'booking_payment', sourceTable: 'bookings', sourceId: 2, amount: 15000,
      entries: [
        { ownerType: 'mpesa_suspense', ownerId: null, direction: 'debit', amount: 15000 },
        { ownerType: 'user', ownerId: 42, direction: 'credit', amount: 15000 },
      ],
    });
    expect(await balances('user', 42)).toEqual({ available: 0, pending: 15000 });
    const entries = await db('ledger_entries');
    expect(entries.every(e => e.balance_state === 'pending')).toBe(true);
  });

  it('rejects an unbalanced entry set and posts nothing', async () => {
    await expect(postLedgerTransaction(db, {
      type: 'commission', sourceTable: 'bookings', sourceId: 3, amount: 1000,
      entries: [
        { ownerType: 'mpesa_suspense', ownerId: null, direction: 'debit', amount: 1000 },
        { ownerType: 'platform', ownerId: null, direction: 'credit', amount: 999 }, // deliberately mismatched
      ],
    })).rejects.toThrow('do not balance');
    expect(await db('ledger_transactions').count('id as n').first()).toMatchObject({ n: '0' });
    expect(await db('ledger_entries').count('id as n').first()).toMatchObject({ n: '0' });
  });

  it('is idempotent for a duplicate (source_table, source_id, type) -- a retried webhook is a safe no-op', async () => {
    const first = await postLedgerTransaction(db, {
      type: 'commission', sourceTable: 'bookings', sourceId: 4, amount: 500,
      entries: [
        { ownerType: 'mpesa_suspense', ownerId: null, direction: 'debit', amount: 500 },
        { ownerType: 'platform', ownerId: null, direction: 'credit', amount: 500 },
      ],
    });
    const second = await postLedgerTransaction(db, {
      type: 'commission', sourceTable: 'bookings', sourceId: 4, amount: 500,
      entries: [
        { ownerType: 'mpesa_suspense', ownerId: null, direction: 'debit', amount: 500 },
        { ownerType: 'platform', ownerId: null, direction: 'credit', amount: 500 },
      ],
    });
    expect(second.alreadyPosted).toBe(true);
    expect(second.transactionId).toBe(first.transactionId);
    // balances must not have doubled
    expect(await balances('platform')).toEqual({ available: 500, pending: 0 });
    expect(await db('ledger_transactions').count('id as n').first()).toMatchObject({ n: '1' });
  });

  it('getOrCreateAccount reuses an existing account rather than creating a second one', async () => {
    await db.transaction(async trx => {
      const a = await getOrCreateAccount(trx, 'user', 7);
      const b = await getOrCreateAccount(trx, 'user', 7);
      expect(a.id).toBe(b.id);
    });
    expect(await db('ledger_accounts').where({ owner_type: 'user', owner_id: 7 })).toHaveLength(1);
  });
});

describe('releaseEntriesForSource', () => {
  it('moves a pending credit to available, on both the entry and the account', async () => {
    const { transactionId } = await postLedgerTransaction(db, {
      type: 'service_payment', sourceTable: 'service_bookings', sourceId: 10, amount: 4000,
      entries: [
        { ownerType: 'mpesa_suspense', ownerId: null, direction: 'debit', amount: 4000 },
        { ownerType: 'user', ownerId: 55, direction: 'credit', amount: 4000 },
      ],
    });
    expect(await balances('user', 55)).toEqual({ available: 0, pending: 4000 });

    await releaseEntriesForSource(db, 'service_bookings', 10, 'service_payment');

    expect(await balances('user', 55)).toEqual({ available: 4000, pending: 0 });
    const entries = await db('ledger_entries').where({ transaction_id: transactionId });
    expect(entries.every(e => e.balance_state === 'available')).toBe(true);
    expect(entries.every(e => e.released_at !== null)).toBe(true);
  });

  it('is a silent no-op for a source event that has no posted transaction', async () => {
    await expect(releaseEntriesForSource(db, 'service_bookings', 999, 'service_payment')).resolves.toBeUndefined();
  });
});

describe('reverseLedgerTransaction', () => {
  it('nets every touched account back to its pre-posting balance for an all-available transaction (e.g. a failed payout)', async () => {
    const before = { user: await balances('user', 8), suspense: await balances('mpesa_suspense') };
    const { transactionId } = await postLedgerTransaction(db, {
      type: 'payout', sourceTable: 'payout_requests', sourceId: 1, amount: 2000,
      entries: [
        { ownerType: 'user', ownerId: 8, direction: 'debit', amount: 2000 },
        { ownerType: 'mpesa_suspense', ownerId: null, direction: 'credit', amount: 2000 },
      ],
    });
    expect(await balances('user', 8)).toEqual({ available: -2000, pending: 0 });

    await reverseLedgerTransaction(db, transactionId);

    expect(await balances('user', 8)).toEqual(before.user);
    expect(await balances('mpesa_suspense')).toEqual(before.suspense);
    const original = await db('ledger_transactions').where({ id: transactionId }).first();
    expect(original.status).toBe('reversed');
    expect(original.reversed_transaction_id).not.toBeNull();
  });

  it('nets every touched account back to its pre-posting balance for a still-pending transaction, never touching available_balance', async () => {
    const { transactionId } = await postLedgerTransaction(db, {
      type: 'booking_payment', sourceTable: 'bookings', sourceId: 20, amount: 15000,
      entries: [
        { ownerType: 'mpesa_suspense', ownerId: null, direction: 'debit', amount: 15000 },
        { ownerType: 'platform', ownerId: null, direction: 'credit', amount: 1500 },
        { ownerType: 'user', ownerId: 9, direction: 'credit', amount: 13500 },
      ],
    });
    expect(await balances('user', 9)).toEqual({ available: 0, pending: 13500 });

    await reverseLedgerTransaction(db, transactionId);

    // fully net to zero, and never leaked into available_balance since none
    // of this had matured out of 'pending' yet
    expect(await balances('user', 9)).toEqual({ available: 0, pending: 0 });
    expect(await balances('platform')).toEqual({ available: 0, pending: 0 });
    expect(await balances('mpesa_suspense')).toEqual({ available: 0, pending: 0 });
  });

  it('is a no-op the second time -- a transaction cannot be reversed twice', async () => {
    const { transactionId } = await postLedgerTransaction(db, {
      type: 'commission', sourceTable: 'bookings', sourceId: 30, amount: 300,
      entries: [
        { ownerType: 'mpesa_suspense', ownerId: null, direction: 'debit', amount: 300 },
        { ownerType: 'platform', ownerId: null, direction: 'credit', amount: 300 },
      ],
    });
    const first = await reverseLedgerTransaction(db, transactionId);
    expect(first).not.toBeNull();
    const second = await reverseLedgerTransaction(db, transactionId);
    expect(second).toBeNull();
    // only one reversal transaction was created, not two
    expect(await db('ledger_transactions').where({ type: 'refund' })).toHaveLength(1);
  });
});

describe('releaseMaturedHolds', () => {
  it('releases a rent_payment once its 1-day hold has passed, and leaves a fresh one alone', async () => {
    const { transactionId: matured } = await postLedgerTransaction(db, {
      type: 'rent_payment', sourceTable: 'rent_payments', sourceId: 1, amount: 40000,
      entries: [
        { ownerType: 'mpesa_suspense', ownerId: null, direction: 'debit', amount: 40000 },
        { ownerType: 'user', ownerId: 11, direction: 'credit', amount: 40000 },
      ],
    });
    await db('ledger_transactions').where({ id: matured }).update({ created_at: db.raw("now() - interval '2 days'") });

    const { transactionId: fresh } = await postLedgerTransaction(db, {
      type: 'rent_payment', sourceTable: 'rent_payments', sourceId: 2, amount: 30000,
      entries: [
        { ownerType: 'mpesa_suspense', ownerId: null, direction: 'debit', amount: 30000 },
        { ownerType: 'user', ownerId: 12, direction: 'credit', amount: 30000 },
      ],
    });

    await releaseMaturedHolds();

    expect((await db('ledger_entries').where({ transaction_id: matured })).every(e => e.balance_state === 'available')).toBe(true);
    expect((await db('ledger_entries').where({ transaction_id: fresh })).every(e => e.balance_state === 'pending')).toBe(true);
  });

  it('releases a booking_payment once the linked booking\'s check_in date has arrived', async () => {
    const [{ id: bookingId }] = await db('bookings').insert({
      reference: 'BK-TEST-1', type: 'stay', status: 'confirmed',
      check_in: db.raw("CURRENT_DATE - interval '1 day'"), total_amount: 15000, payment_status: 'paid',
    }).returning('id');

    const { transactionId } = await postLedgerTransaction(db, {
      type: 'booking_payment', sourceTable: 'bookings', sourceId: bookingId, amount: 15000,
      entries: [
        { ownerType: 'mpesa_suspense', ownerId: null, direction: 'debit', amount: 15000 },
        { ownerType: 'user', ownerId: 13, direction: 'credit', amount: 15000 },
      ],
    });

    await releaseMaturedHolds();

    expect((await db('ledger_entries').where({ transaction_id: transactionId })).every(e => e.balance_state === 'available')).toBe(true);
  });
});
