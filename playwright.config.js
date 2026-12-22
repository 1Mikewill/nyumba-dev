import 'dotenv/config';
import { defineConfig } from '@playwright/test';

// Same "refuse to guess and risk running against the real database" guard
// tests/setup.js uses for vitest. Without it, a local Playwright run that
// starts its own backend falls through to .env's real DATABASE_URL -- which
// is exactly what was happening here before this file existed: every e2e
// run on this machine was quietly accumulating real rows (test users,
// providers, listings) in the actual dev database, never a disposable one.
// CI never hit this because its DATABASE_URL is set at the job level before
// anything runs; nothing locally did the equivalent until now.
if (!process.env.CI && !process.env.TEST_DATABASE_URL) {
  throw new Error('TEST_DATABASE_URL must be set to run Playwright locally (see .env.example) -- refusing to guess and risk running e2e tests against the real database.');
}
// The webServer env override below only repoints the SPAWNED BACKEND's own
// DATABASE_URL -- it has no effect on the spec files themselves, which each
// do their own `import 'dotenv/config'` + `knex({ connection:
// process.env.DATABASE_URL })` for direct seeding/lookups, running in this
// test-runner process (and its workers, which inherit process.env at spawn
// time) rather than the spawned backend's. Without this, the real server
// correctly talks to the test database while every spec's own queries keep
// hitting the real one -- a split-brain that surfaced as `Cannot
// destructure property 'id' of undefined` (a user registered via the API,
// in the test DB, looked up via the test's own connection, in the dev DB)
// and a wide spread of unrelated-looking failures with the same shape.
// Same swap tests/setup.js already does for vitest, same reasoning: set
// before any other module's import resolves, so dotenv's "don't override an
// already-set var" behavior makes every later `process.env.DATABASE_URL`
// read -- here, in the spawned server, and in every worker -- resolve to
// the same test database.
if (!process.env.CI) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;

// Same split-brain class as DATABASE_URL above, different symptom: a dev
// machine's own .env can carry real SMTP credentials (for trying the
// feature by hand), which every mail-related spec file's own `const
// MAIL_CONFIGURED = !!(process.env.SMTP_USER && process.env.SMTP_PASS)`
// (its own process.env, via its own `import 'dotenv/config'`, independent
// of the webServer.env below) would then also see as true -- while a fix
// that only blanks the SPAWNED BACKEND's copy makes the server actually
// send real email, several real, unpredictable seconds slower than any
// fixed UI-assertion timeout can reliably cover (confirmed: ~7s to >10s for
// the same call), AND leaves the spec expecting "emailed" text the
// now-real send may not even produce in time. Blanking it here, before any
// spec file's own dotenv/config import resolves, makes both sides agree:
// MAIL_CONFIGURED is false everywhere, the same fast, deterministic
// logged-only path every e2e run (including CI, which never has real SMTP
// secrets) already relies on.
if (!process.env.CI) { process.env.SMTP_USER = ''; process.env.SMTP_PASS = ''; }

export default defineConfig({
  testDir: './tests/e2e',
  globalSetup: './tests/e2e/global-setup.js',
  timeout: 30000,
  fullyParallel: false,
  // CI's shared runners can get genuinely loaded enough to tip an otherwise-
  // passing test over (proven this session via a byte-identical-tree
  // comparison between a push-triggered and a pull_request-triggered run of
  // the exact same commit that got different results) -- one automatic retry
  // there is cheap insurance against that specific class of flake. Local runs
  // stay at 0: a real local failure should surface immediately, not be masked
  // by a silent retry.
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  use: {
    // WI-58 candidate fix: 127.0.0.1, not the ambiguous 'localhost' -- see
    // the matching comment on vite.config.js's server.host/proxy and
    // server/index.js's listen call, which now consistently bind/target
    // the same literal address this points at.
    baseURL: 'http://127.0.0.1:5173',
    trace: 'retain-on-failure',
  },
  // Two separate entries, not one `npm run dev` -- Vite (5173) boots almost
  // instantly, but the API (3001) awaits initDB()/initExtendedDB() (real
  // schema-guard round trips) before it ever calls app.listen(). A single
  // webServer pointed at 5173 only proves Vite is up; Playwright then fires
  // the first test's request through Vite's own /api proxy (vite.config.js)
  // straight at a backend that may not be listening yet, which the proxy
  // turns into a response with an empty body -- surfacing as a flaky
  // "SyntaxError: Unexpected end of JSON input" on whichever request happens
  // to land first, unrelated to whatever that test is actually about.
  // /api/health only ever answers once the server is actually listening
  // (and 503s if the DB itself isn't reachable), so gating on it instead of
  // the frontend closes the race at its source.
  webServer: [
    {
      command: 'npm run dev:backend',
      url: 'http://127.0.0.1:3001/api/health',
      // The Playwright backend needs the DNS fixture env below. Reusing an
      // already-running dev backend would silently bypass those settings.
      reuseExistingServer: false,
      timeout: 60000,
      // Rate limits: same reasoning and same values as tests/setup.js's
      // identical override for the vitest-run server -- dozens of specs each
      // registering/logging in their own users shares one real
      // 20-per-15-minutes budget (server/index.js's authRateLimit) and
      // exhausts it well before the suite finishes -- a false "Too many
      // requests" on /api/auth/register, not a real bug.
      //
      // DATABASE_URL: already swapped to the test database by the top-of-file
      // assignment outside CI; CI sets it itself at the job level. Just
      // forwarding the already-correct value here, not re-deciding it.
      env: {
        NODE_ENV: 'test',
        // The one owner account the admin Users spec signs in as; only the
        // owner sees Invite admin and can hand out admin access.
        OWNER_EMAIL: 'owner-playwright@example.com',
        EMAIL_DOMAIN_DNS_MODE: 'playwright',
        API_RATE_LIMIT_MAX: process.env.API_RATE_LIMIT_MAX || '100000',
        AUTH_RATE_LIMIT_MAX: process.env.AUTH_RATE_LIMIT_MAX || '100000',
        MPESA_RATE_LIMIT_MAX: process.env.MPESA_RATE_LIMIT_MAX || '100000',
        TENANT_MESSAGE_RATE_LIMIT_MAX: process.env.TENANT_MESSAGE_RATE_LIMIT_MAX || '100000',
        // Already blanked above, before any spec file's own dotenv/config
        // import -- just forwarding the now-correct value, same as
        // DATABASE_URL below.
        SMTP_USER: process.env.SMTP_USER,
        SMTP_PASS: process.env.SMTP_PASS,
        DATABASE_URL: process.env.DATABASE_URL,
        // Meta lead ads (tests/e2e/meta-leads.spec.js): test-only values, and a
        // local fake Graph API the spec starts itself, so no run ever talks
        // to Meta. Production reads its real values from the host's env, and
        // ignores META_GRAPH_BASE_URL entirely.
        META_APP_SECRET: 'playwright-meta-app-secret',
        META_WEBHOOK_VERIFY_TOKEN: 'playwright-meta-verify-token',
        META_LOGIN_CONFIG_ID: '424242',
        META_TOKEN_KEY: 'b'.repeat(64),
        META_GRAPH_BASE_URL: 'http://127.0.0.1:5198',
        WHATSAPP_ES_CONFIG_ID: '434343',
      },
    },
    {
      command: 'npm run dev:frontend',
      url: 'http://127.0.0.1:5173',
      reuseExistingServer: true,
      timeout: 60000,
    },
  ],
});
