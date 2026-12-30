// Runs before any test file's own imports resolve -- this is what makes it
// safe for every test file to `import { db } from '../server/db.js'` and get
// the test database, not the real one, since db.js reads DATABASE_URL at
// import time.
import { vi, afterEach } from 'vitest';
import 'dotenv/config';

if (!process.env.TEST_DATABASE_URL) {
  throw new Error('TEST_DATABASE_URL must be set to run tests (see .env.example) -- refusing to guess and risk running against the real database.');
}
const testDatabaseUrl = new URL(process.env.TEST_DATABASE_URL);
const configuredDatabaseUrl = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : null;
const testDatabaseName = decodeURIComponent(testDatabaseUrl.pathname.replace(/^\/+/, ''));
if (!/test/i.test(testDatabaseName)) {
  throw new Error(`TEST_DATABASE_URL must name a test database; refusing to run against '${testDatabaseName}'.`);
}
// Local development commonly has DATABASE_URL pointed at the real database,
// so keep refusing identical targets there. CI provisions an isolated
// omari_test database and intentionally uses it for both URLs.
//
// The __OMARI_TEST_DB_SWAPPED guard: this file reruns once per test file,
// but under vitest.config.js's poolOptions.forks.singleFork (added to work
// around a tinypool/Node24 bug, see that file's own comment), every file
// now shares one real OS process -- and process.env is real process-level
// state, not something vitest's per-file isolation resets. Without this
// flag, file 1's own DATABASE_URL swap below leaks into file 2's run, file
// 2 sees DATABASE_URL already equal to TEST_DATABASE_URL, and mistakes its
// own prior work for the exact misconfiguration this check exists to catch
// -- confirmed by direct reproduction: every file after the first failed
// with this same throw the moment singleFork shipped.
if (!process.env.__OMARI_TEST_DB_SWAPPED) {
  if (process.env.CI !== 'true' && configuredDatabaseUrl &&
    configuredDatabaseUrl.host === testDatabaseUrl.host &&
    configuredDatabaseUrl.pathname === testDatabaseUrl.pathname) {
    throw new Error('DATABASE_URL and TEST_DATABASE_URL point to the same database; refusing to run destructive tests.');
  }
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  process.env.__OMARI_TEST_DB_SWAPPED = '1';
}
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-jwt-secret-not-used-in-production';

const { db } = await import('../server/db.js');
const currentDatabase = await db.raw('SELECT current_database() AS database_name');
const actualDatabaseName = currentDatabase.rows[0]?.database_name;
console.info(`[test-db] Verified PostgreSQL database: ${actualDatabaseName}`);
if (actualDatabaseName !== testDatabaseName) {
  await db.destroy();
  throw new Error(`Connected database '${actualDatabaseName}' does not match TEST_DATABASE_URL database '${testDatabaseName}'.`);
}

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
// Same reason, for the per-landlord tenant-message limiter
// (server/routes/tenant-messages.js): user ids restart at 1 after every
// truncateAll(), so every test's landlord shares one limiter key.
process.env.TENANT_MESSAGE_RATE_LIMIT_MAX = process.env.TENANT_MESSAGE_RATE_LIMIT_MAX || '100000';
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

// Snapshot process.env right after this file's own setup above, and restore
// it once this test file's own suite finishes. Needed for the same reason as
// __OMARI_TEST_DB_SWAPPED above: under singleFork, every test file shares one
// real OS process, so process.env is real, persistent state -- several test
// files set their own feature flag at module scope assuming "I get my own
// fresh process" (e.g. tests/payouts.test.js, tests/booking-refunds.test.js,
// and tests/notifications.test.js all set PAYOUTS_ENABLED/REFUNDS_ENABLED =
// 'true' at import time), which would otherwise leak into every file that
// runs afterward. Confirmed by direct reproduction: tests/payouts-disabled.
// test.js and tests/refunds-disabled.test.js -- which specifically assert
// the real shipped default (those flags left unset) -- failed once a file
// that sets them ran earlier in the same process. Restoring in afterAll
// (registered last here, so it runs last -- afterAll hooks unwind in
// reverse registration order) undoes exactly what this one file's own tests
// changed, without touching the DATABASE_URL/JWT_SECRET/rate-limit baseline
// this same setup already established above.
const envSnapshotForThisFile = { ...process.env };
const { afterAll } = await import('vitest');
afterAll(() => {
  for (const key of Object.keys(process.env)) {
    if (!(key in envSnapshotForThisFile)) delete process.env[key];
  }
  Object.assign(process.env, envSnapshotForThisFile);
});

// Payment and withdrawal result messages are checked with Safaricom (or carry a
// secret) before they count. Tests that post such messages stand in for a
// genuine one here; tests/payment-result-checks.test.js turns these off.
vi.mock('../server/mpesaVerify.js', async importOriginal => ({
  ...await importOriginal(),
  confirmResult: async (_checkoutRequestId, claimed) => (Number(claimed) === 0 ? 'paid' : 'failed'),
}));
vi.mock('../server/payoutCallback.js', async importOriginal => ({
  ...await importOriginal(),
  payoutCallbackAllowed: () => true,
}));

// The owner setting is real process state, shared by every test file under singleFork:
// a test that makes someone the owner must never leave them the owner for the next one.
afterEach(() => { delete process.env.OWNER_EMAIL; });
