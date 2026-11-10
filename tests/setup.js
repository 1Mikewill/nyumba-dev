// Runs before any test file's own imports resolve -- this is what makes it
// safe for every test file to `import { db } from '../server/db.js'` and get
// the test database, not the real one, since db.js reads DATABASE_URL at
// import time.
import 'dotenv/config';

if (!process.env.TEST_DATABASE_URL) {
  throw new Error('TEST_DATABASE_URL must be set to run tests (see .env.example) -- refusing to guess and risk running against the real database.');
}
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-jwt-secret-not-used-in-production';

const expectedDatabase = decodeURIComponent(new URL(process.env.TEST_DATABASE_URL).pathname.replace(/^\/+/, ''));
if (!/(^|[_-])test($|[_-])/i.test(expectedDatabase)) {
  throw new Error(`TEST_DATABASE_URL must point to a database with "test" in its name; refusing to run against "${expectedDatabase}".`);
}
const { db } = await import('../server/db.js');
const { rows: [{ database_name: actualDatabase }] } = await db.raw('SELECT current_database() AS database_name');
if (actualDatabase !== expectedDatabase) {
  throw new Error(`Connected database "${actualDatabase}" does not match TEST_DATABASE_URL database "${expectedDatabase}".`);
}
console.info(`[test-db] Verified PostgreSQL database: ${actualDatabase}`);

// server/index.js reads these at import time to size its rate limiters
// (default 300/15min general, 20/15min auth, 30/min M-Pesa). The whole
// suite runs hundreds of requests against the same in-process app within
// one 15-minute window, and auth.test.js alone exceeds the default auth
// limit on its own -- without this, a second run (or even one run, after
// enough earlier files have exercised login/register/reset) starts getting
// real 429s instead of the status codes each test actually asserts on.
// Only filled in when unset, so a test that deliberately wants to exercise
// real throttling behavior can still set a low value before this runs.
process.env.API_RATE_LIMIT_MAX = process.env.API_RATE_LIMIT_MAX || '100000';
process.env.AUTH_RATE_LIMIT_MAX = process.env.AUTH_RATE_LIMIT_MAX || '100000';
process.env.MPESA_RATE_LIMIT_MAX = process.env.MPESA_RATE_LIMIT_MAX || '100000';

// server/passwordStrength.js is the only server-side code that calls the
// real fetch() -- checking a password against Have I Been Pwned's live
// breach database. Without a default stub, every test that registers a user
// or resets a password (most of the auth suite) would make a real network
// call to a third party on every run -- slow, flaky under a bad connection,
// and liable to flag a common test password like "Passw0rd123!" as breached
// (which it almost certainly is) and fail tests that have nothing to do with
// password strength. Defaults to "not found" (not breached); any test that
// specifically wants to exercise the breach-detected path overrides this
// itself (see tests/passwordStrength.test.js).
if (typeof global.fetch === 'function') {
  const { vi } = await import('vitest');
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, text: async () => '' })));
}
