import { defineConfig } from 'vite';

export default defineConfig({
  test: {
    environment: 'node',
    globalSetup: ['./tests/global-test-lock.js'],
    setupFiles: ['./tests/setup.js'],
    include: ['tests/**/*.test.js'],
    // Backend tests share one real test Postgres DB -- run test files
    // sequentially so table-truncation between files doesn't race.
    fileParallelism: false,
    testTimeout: 15000,
    // Left at Vitest's 10s default for a long time, which is shorter than
    // testTimeout above -- so a beforeEach/beforeAll doing real DB work
    // (ensureTestSchema(), truncateAll()) could time out under load while an
    // equally slow test body would not. That's not theoretical: it produced
    // real "N failed" runs whose only common trait was a hook, not an
    // assertion, timing out on a contended shared TEST_DATABASE_URL. Matching
    // it to (double) testTimeout gives setup/teardown the same real-world
    // headroom as the tests they wrap, while still failing fast on an
    // actually-hung hook rather than never.
    hookTimeout: 30000,
  },
});
