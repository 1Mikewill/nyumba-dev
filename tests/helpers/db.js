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

// Wipes every app table between tests so one test's data can't leak into the
// next. Reads the table list from Postgres itself rather than hardcoding it,
// since this app adds new tables fairly often and a hardcoded list would
// silently go stale.
export async function truncateAll() {
  const rows = await db('pg_tables').where({ schemaname: 'public' }).select('tablename');
  const tables = rows.map(r => `"${r.tablename}"`).join(', ');
  if (tables) await db.raw(`TRUNCATE TABLE ${tables} RESTART IDENTITY CASCADE`);
}

export { db };
