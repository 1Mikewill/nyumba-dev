import { db, initDB, initExtendedDB } from '../../server/db.js';

let ready = false;

// initDB()/initExtendedDB() are idempotent (has()/hasColumn()-guarded), so
// calling this once per test file is cheap and safe even if it's already run.
export async function ensureTestSchema() {
  if (ready) return;
  await initDB();
  await initExtendedDB();
  ready = true;
}

export async function verifyTestDatabase() {
  const expectedName = decodeURIComponent(new URL(process.env.TEST_DATABASE_URL).pathname.replace(/^\/+/, ''));
  const result = await db.raw('SELECT current_database() AS database_name');
  const actualName = result.rows[0]?.database_name;
  console.info(`[test-db] Verified PostgreSQL database: ${actualName}`);
  if (!/test/i.test(expectedName) || actualName !== expectedName) {
    throw new Error(`Refusing database mutations: connected to '${actualName}', expected test database '${expectedName}'.`);
  }
}

// Wipes every app table between tests so one test's data can't leak into the
// next. Reads the table list from Postgres itself rather than hardcoding it,
// since this app adds new tables fairly often and a hardcoded list would
// silently go stale.
//
// This one statement needs an ACCESS EXCLUSIVE lock on every table at once
// (WI-32), so it blocks on ANY concurrent lock anywhere in the schema,
// however small -- confirmed by direct reproduction: a single row-level
// FOR UPDATE lock on one table was enough to stall it for the lock's entire
// duration. hookTimeout (vitest.config.js) is the safety net for that, but
// waiting patiently for however long isn't the fastest response to
// contention -- lock_timeout + a bounded retry is Postgres's own documented
// tool for this: bound the wait, fail fast on the specific "couldn't get the
// lock" error, try again shortly, rather than sit blocked for an unknown
// amount of time. Worst case (5 attempts, all genuinely contended) is
// ~11.5s, comfortably inside hookTimeout's 30s ceiling.
export async function truncateAll() {
  const rows = await db('pg_tables').where({ schemaname: 'public' }).select('tablename');
  const tables = rows.map(r => `"${r.tablename}"`).join(', ');
  if (!tables) return;

  const MAX_ATTEMPTS = 5;
  const LOCK_TIMEOUT_MS = 2000;
  const RETRY_DELAY_MS = 300;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      await db.transaction(async trx => {
        await trx.raw(`SET LOCAL lock_timeout = '${LOCK_TIMEOUT_MS}ms'`);
        await trx.raw(`TRUNCATE TABLE ${tables} RESTART IDENTITY CASCADE`);
      });
      return;
    } catch (err) {
      // 55P03 = lock_not_available -- Postgres's own code for "the
      // lock_timeout above fired", never anything else. Any other error
      // (a real schema problem, a permissions issue) surfaces immediately
      // rather than being silently retried.
      if (err.code === '55P03' && attempt < MAX_ATTEMPTS) {
        await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS));
        continue;
      }
      throw err;
    }
  }
}

export { db };
