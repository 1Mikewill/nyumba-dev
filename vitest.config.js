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
    // fileParallelism already runs files one at a time, but without this,
    // Vitest still forks a brand-new worker process per file (~87 times a
    // full run) and tears down the last one each time. Each of those
    // handoffs turned out to be a chance to hit a known, still-open tinypool
    // bug on Node 24 (github.com/tinylibs/tinypool/issues/130): a worker's
    // IPC channel closes mid-teardown and the run dies with "Unhandled
    // Rejection -- Error: Channel closed" / ERR_IPC_CHANNEL_CLOSED, at an
    // unpredictable file, unrelated to memory level (confirmed: hit this
    // repeatedly in the same session with 1.5-2.5GB free alike, never
    // leaving a zombie process behind -- a teardown race, not a real
    // resource kill).
    //
    // Tried singleFork: true first (one process for the entire run) --
    // confirmed it does dodge the tinypool race, but this suite's test files
    // were written assuming each one gets its own disposable process (a
    // DB-safety-guard env var, a couple of feature-flag env vars set at
    // module scope, and a fresh DB connection pool per file that was never
    // explicitly closed), so cramming 87 files into one process surfaced
    // three separate "nothing resets between files anymore" bugs, the last
    // of which (Postgres: "too many clients already" -- each file's own
    // never-closed connection pool piling up for the whole run) was deep
    // enough to step back from rather than keep patching blind.
    //
    // maxForks below is the compromise: a small, capped number of forked
    // processes, each one still reused across several files (not a fresh
    // fork per file, so still far fewer of the handoffs the tinypool bug
    // needs) but still periodically torn down and replaced (so anything a
    // file leaves behind -- env vars, DB connections -- gets cleared out
    // when its fork is eventually recycled, unlike singleFork's one process
    // for the whole run). Lower confidence than singleFork that it fully
    // eliminates the original race, but doesn't require auditing this whole
    // suite's resource-lifecycle assumptions to find out what else breaks.
    poolOptions: {
      forks: {
        maxForks: 2,
      },
    },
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
