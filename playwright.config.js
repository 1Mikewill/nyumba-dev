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
    baseURL: 'http://localhost:5173',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'npm run dev',
    url: 'http://localhost:5173',
    reuseExistingServer: true,
    timeout: 60000,
    // Same reasoning and same values as tests/setup.js's identical override for
    // the vitest-run server: this server is started fresh from the real .env
    // (no equivalent env-swap step exists for e2e), so without this, dozens of
    // specs each registering/logging in their own users shares one real
    // 20-per-15-minutes budget (server/index.js's authRateLimit) and exhausts
    // it well before the suite finishes -- a false "SyntaxError: Unexpected
    // end of JSON input" on /api/auth/register, not a real bug.
    env: {
      API_RATE_LIMIT_MAX: process.env.API_RATE_LIMIT_MAX || '100000',
      AUTH_RATE_LIMIT_MAX: process.env.AUTH_RATE_LIMIT_MAX || '100000',
      MPESA_RATE_LIMIT_MAX: process.env.MPESA_RATE_LIMIT_MAX || '100000',
    },
  },
});
