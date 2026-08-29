import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { initExtendedDB } from '../server/db.js';

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

const LEDGER_TABLES = ['ledger_accounts', 'ledger_transactions', 'ledger_entries', 'payout_requests', 'landlord_subscriptions'];

describe('payment ledger schema', () => {
  it('creates every new ledger table', async () => {
    for (const table of LEDGER_TABLES) {
      expect(await db.schema.hasTable(table)).toBe(true);
    }
  });

  it('widens mpesa_transactions with polymorphic source_table/source_id columns', async () => {
    expect(await db.schema.hasColumn('mpesa_transactions', 'source_table')).toBe(true);
    expect(await db.schema.hasColumn('mpesa_transactions', 'source_id')).toBe(true);
    // legacy booking_id is kept, not replaced
    expect(await db.schema.hasColumn('mpesa_transactions', 'booking_id')).toBe(true);
  });

  it('re-seeds the two singleton ledger accounts idempotently after data loss', async () => {
    // truncateAll() in beforeEach already wiped any rows seeded at boot --
    // re-running initExtendedDB() (as boot does every server start) must
    // recreate exactly one of each, not duplicate or skip them.
    expect(await db('ledger_accounts').count('id as n').first()).toMatchObject({ n: '0' });

    await initExtendedDB();

    const platform = await db('ledger_accounts').where({ owner_type: 'platform' });
    const suspense = await db('ledger_accounts').where({ owner_type: 'mpesa_suspense' });
    expect(platform).toHaveLength(1);
    expect(suspense).toHaveLength(1);
    expect(Number(platform[0].available_balance)).toBe(0);
    expect(Number(suspense[0].pending_balance)).toBe(0);
    expect(platform[0].owner_id).toBeNull();

    // running it again must not create duplicates
    await initExtendedDB();
    expect(await db('ledger_accounts').where({ owner_type: 'platform' })).toHaveLength(1);
    expect(await db('ledger_accounts').where({ owner_type: 'mpesa_suspense' })).toHaveLength(1);
  });

  it('enforces one account per (owner_type, owner_id) pair', async () => {
    await db('ledger_accounts').insert({ owner_type: 'user', owner_id: 1 });
    await expect(db('ledger_accounts').insert({ owner_type: 'user', owner_id: 1 })).rejects.toThrow();
  });

  it('enforces one ledger_transaction per (source_table, source_id, type)', async () => {
    await db('ledger_transactions').insert({ reference: 'LT-1', type: 'booking_payment', source_table: 'bookings', source_id: 42, amount: 1000 });
    await expect(
      db('ledger_transactions').insert({ reference: 'LT-2', type: 'booking_payment', source_table: 'bookings', source_id: 42, amount: 1000 })
    ).rejects.toThrow();
  });
});
