import fs from 'fs';
import os from 'os';
import path from 'path';

// Every test file shares one real Postgres DB and truncates all tables in
// beforeEach (tests/helpers/db.js's truncateAll()). vitest.config.js's
// fileParallelism:false only serializes files *within* one `vitest run`
// process -- it does nothing to stop two separate agents each running
// `npm test` at the same time from truncating out from under each other.
// That exact collision produced several false "failures" during agent-driven
// work on this repo (concurrent runs, same machine, same TEST_DATABASE_URL)
// before being traced back here. This is a plain directory-based mutex --
// fs.mkdirSync is atomic (EEXIST if another process already holds it), so no
// extra dependency is needed for what's just a same-machine, same-developer
// coordination problem.

const LOCK_DIR = path.join(os.tmpdir(), 'omari-vitest.lock');
const STALE_MS = 15 * 60 * 1000; // longer than any observed real suite run, generous headroom for a crashed holder
const POLL_MS = 2000;
const MAX_WAIT_MS = 20 * 60 * 1000;

function tryAcquire() {
  try {
    fs.mkdirSync(LOCK_DIR);
    fs.writeFileSync(path.join(LOCK_DIR, 'pid'), String(process.pid));
    return true;
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
    return false;
  }
}

function isPidAlive(pid) {
  try {
    // Signal 0 sends nothing -- it only probes whether the process exists.
    // Works cross-platform, including Windows (libuv backs this with
    // OpenProcess, not a real signal). ESRCH means dead; EPERM means alive
    // but owned by someone else, which still counts as alive here.
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code !== 'ESRCH';
  }
}

function clearIfStale() {
  try {
    const pidStr = fs.readFileSync(path.join(LOCK_DIR, 'pid'), 'utf8').trim();
    const pid = Number(pidStr);
    // A confirmed-dead holder is reclaimed immediately -- no reason to make
    // every other waiter sit out the full stale timer just because the
    // process that held the lock crashed rather than exiting cleanly.
    if (Number.isInteger(pid) && !isPidAlive(pid)) {
      fs.rmSync(LOCK_DIR, { recursive: true, force: true });
      return;
    }
  } catch {
    // No readable pid file -- fall through to the time-based check below.
  }
  try {
    const { mtimeMs } = fs.statSync(LOCK_DIR);
    if (Date.now() - mtimeMs > STALE_MS) {
      fs.rmSync(LOCK_DIR, { recursive: true, force: true });
    }
  } catch {
    // Already gone -- another waiter cleared it, or the holder released it. Fine either way.
  }
}

async function acquireLock() {
  const start = Date.now();
  let warned = false;
  while (!tryAcquire()) {
    clearIfStale();
    if (Date.now() - start > MAX_WAIT_MS) {
      throw new Error(
        `Timed out after ${MAX_WAIT_MS / 60000}m waiting for the shared test-DB lock at ${LOCK_DIR}. ` +
        `Another process may have crashed while holding it -- delete that directory manually if so.`
      );
    }
    if (!warned) {
      // stderr, not stdout/console.log -- Vitest's own docs warn that a
      // globalSetup writing to stdout can interleave with and corrupt the
      // JSON/XML reporter's output stream (tests silently missing from the
      // parsed report, though they actually ran). stderr is never parsed as
      // report content, so it can't cause that.
      process.stderr.write(`[test-lock] Another test run is using the shared database -- waiting for it to finish (lock: ${LOCK_DIR})\n`);
      warned = true;
    }
    await new Promise(r => setTimeout(r, POLL_MS));
  }
}

function releaseLock() {
  fs.rmSync(LOCK_DIR, { recursive: true, force: true });
}

export default async function setup() {
  await acquireLock();
  return function teardown() {
    releaseLock();
  };
}
