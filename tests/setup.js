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
