import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { db, initDB, initExtendedDB } from '../server/db.js';
import { ensureTestSchema } from './helpers/db.js';

// H3 (backend architecture audit): a guarded ALTER that added
// service_providers' location-tracking columns lived in initDB(), but the
// table itself is created in initExtendedDB() -- and server/index.js runs
// initDB() FIRST. On a fresh database the hasTable() guard was therefore
// false, the ALTER was skipped, and the table was then created without the
// columns. Permanently: the guard never fires on a later boot either.
//
// This bug is invisible to every other test in this suite, and to production.
// The shared test database (and the live one) already have these columns
// because their service_providers table predates the ALTER, so the guard
// passed there once and the damage never showed. It only bites a genuinely
// NEW environment -- staging, a DB rebuild, CI from scratch, a fresh clone.
//
// So this test has to manufacture that fresh-database condition rather than
// assume it: drop the table, then run the two init functions in exactly the
// order server/index.js:162-163 runs them. That is the real code path a new
// deploy takes, not an approximation of it.
//
// Safe to drop: service_bookings.provider_id is a plain integer column with
// no foreign key (server/db.js), so nothing references this table, and
// initExtendedDB() recreates it before the test ends.

const LOCATION_COLUMNS = ['current_lat', 'current_lng', 'last_location_update'];

beforeAll(async () => { await ensureTestSchema(); });

// Leave the shared database exactly as the rest of the suite expects it.
//
// The DROP is essential, not belt-and-braces: initExtendedDB()'s createTable
// is guarded by `if (!await has('service_providers'))`, so simply re-running
// the init functions over a table that already exists can NEVER restore a
// table whose shape is wrong -- the guard skips the create and only the
// ALTERs run. Dropping first is the only way to force the canonical
// createTable to execute. (Learned the hard way: an earlier version of this
// file left behind the stripped-down table built in the backfill test below
// and broke 28 tests across five other files, all of which depend on columns
// like skills/verified/hourly_rate that the stripped table never had.)
async function restoreCanonicalSchema() {
  await db.schema.dropTableIfExists('service_providers');
  await initDB();
  await initExtendedDB();
}
afterAll(restoreCanonicalSchema);

describe('fresh-database schema ordering', () => {
  it('gives a brand-new database the provider location-tracking columns', async () => {
    await db.schema.dropTableIfExists('service_providers');
    expect(await db.schema.hasTable('service_providers')).toBe(false);

    // Exactly what a new deploy does (server/index.js).
    await initDB();
    await initExtendedDB();

    expect(await db.schema.hasTable('service_providers')).toBe(true);
    for (const column of LOCATION_COLUMNS) {
      // Before the fix, every one of these was false on a fresh database --
      // provider location tracking could never work in a new environment.
      expect(await db.schema.hasColumn('service_providers', column)).toBe(true);
    }
  });

  it('is idempotent -- a second boot against the same database changes nothing', async () => {
    await initDB();
    await initExtendedDB();
    for (const column of LOCATION_COLUMNS) {
      expect(await db.schema.hasColumn('service_providers', column)).toBe(true);
    }
  });

  it('still backfills an existing table that predates the columns', async () => {
    // The other half of the contract: a database whose service_providers was
    // created before these columns existed must still get them added. This is
    // the case production itself relied on, and it must not regress.
    await db.schema.dropTableIfExists('service_providers');
    await db.schema.createTable('service_providers', t => {
      t.increments('id');
      t.integer('user_id');
      t.string('name').notNullable();
      t.string('phone').notNullable();
      t.timestamps(true, true);
    });
    for (const column of LOCATION_COLUMNS) {
      expect(await db.schema.hasColumn('service_providers', column)).toBe(false);
    }

    await initDB();
    await initExtendedDB();

    for (const column of LOCATION_COLUMNS) {
      expect(await db.schema.hasColumn('service_providers', column)).toBe(true);
    }

    // Restore immediately rather than relying on afterAll: the table built
    // above is deliberately missing most of its real columns, and the very
    // next test in this file inserts a row into it.
    await restoreCanonicalSchema();
  });

  it('writes and reads a real provider position through the restored columns', async () => {
    // Proves the columns are genuinely usable, not merely present with the
    // right names -- the feature these exist for is storing a live position.
    const [{ id }] = await db('service_providers').insert({
      name: 'Fresh Schema Provider', phone: '254700000000',
      current_lat: -1.2921, current_lng: 36.8219, last_location_update: new Date(),
    }).returning('id');
    const row = await db('service_providers').where({ id }).first();
    expect(Number(row.current_lat)).toBeCloseTo(-1.2921, 4);
    expect(Number(row.current_lng)).toBeCloseTo(36.8219, 4);
    expect(row.last_location_update).toBeTruthy();
    await db('service_providers').where({ id }).delete();
  });
});
