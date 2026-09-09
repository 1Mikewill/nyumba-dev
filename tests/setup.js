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
