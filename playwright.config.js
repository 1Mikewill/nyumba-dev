import { defineConfig } from '@playwright/test';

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
      reuseExistingServer: true,
      timeout: 60000,
      // Same reasoning and same values as tests/setup.js's identical override
      // for the vitest-run server: this server is started fresh from the real
      // .env (no equivalent env-swap step exists for e2e), so without this,
      // dozens of specs each registering/logging in their own users shares
      // one real 20-per-15-minutes budget (server/index.js's authRateLimit)
      // and exhausts it well before the suite finishes -- a false
      // "Too many requests" on /api/auth/register, not a real bug.
      env: {
        API_RATE_LIMIT_MAX: process.env.API_RATE_LIMIT_MAX || '100000',
        AUTH_RATE_LIMIT_MAX: process.env.AUTH_RATE_LIMIT_MAX || '100000',
        MPESA_RATE_LIMIT_MAX: process.env.MPESA_RATE_LIMIT_MAX || '100000',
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
