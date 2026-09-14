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
  },
});
