#!/usr/bin/env node
// OMARI ops board — CLI logger for agent-driven work (roadmap step 2,
// ingestion V3). This is what makes "a Claude Code session posts its own
// start/finish events" concrete rather than aspirational: a Claude session
// (or anyone) working on a tracked item runs this instead of hand-crafting
// curl calls or reaching for the dashboard mid-task.
//
// Usage:
//   node scripts/ops-log.js start   <id>              mark a work item in_progress
//   node scripts/ops-log.js done    <id> [note]        mark done, optional closing note
//   node scripts/ops-log.js blocked <id> [reason]      mark blocked, optional reason
//   node scripts/ops-log.js note    <id> <message>     log a comment without changing status
//   node scripts/ops-log.js create  <zone> <title>     create a new backlog item, prints its id
//
// Requires OMARI_OPS_API_URL (default http://localhost:3001) and
// OPS_INGEST_SECRET as real environment variables (see .env.example) --
// the same shared-secret path githooks/post-commit uses, so this never
// needs a human admin login or a JWT that could expire mid-session.

const API_URL = process.env.OMARI_OPS_API_URL || 'http://localhost:3001';
const SECRET = process.env.OPS_INGEST_SECRET;

// Every failure path used to call process.exit(1) directly, which on
// Windows can race an in-flight fetch's async handle and crash with
// "Assertion failed: !(handle->flags & UV_HANDLE_CLOSING)" instead of
// printing the actual error -- seen twice now (a 401, then an unknown-zone
// 400), both times obscuring a perfectly normal, expected failure behind a
// scary native crash. Fixed by never calling process.exit() at all: every
// failure throws OpsLogError instead, which unwinds straight to main()'s
// own .catch() below, and only *that* sets process.exitCode -- letting Node
// exit naturally once the event loop drains, with no handle left mid-flight.
class OpsLogError extends Error {}

function usageAndExit() {
  throw new OpsLogError(
    'Usage: node scripts/ops-log.js <start|done|blocked|note|create> ...\n' +
    '  start <id> | done <id> [note] | blocked <id> [reason] | note <id> <message> | create <zone> <title>'
  );
}

async function call(path, method, body) {
  if (!SECRET) {
    throw new OpsLogError('[ops-log] OPS_INGEST_SECRET is not set in this shell -- nothing to authenticate with. See .env.example.');
  }
  let res;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Ops-Token': SECRET },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    throw new OpsLogError(`[ops-log] could not reach ${API_URL}: ${err.message}`);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new OpsLogError(`[ops-log] ${method} ${path} -> ${res.status}: ${JSON.stringify(data.error || data)}`);
  }
  return data;
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (!cmd) usageAndExit();

  if (cmd === 'create') {
    const [zone, ...titleParts] = rest;
    const title = titleParts.join(' ');
    if (!zone || !title) usageAndExit();
    const item = await call('/api/ops/work-items', 'POST', { zone, title, source: 'claude' });
    console.log(`[ops-log] created WI-${item.id}: ${item.title}`);
    return;
  }

  const [id, ...msgParts] = rest;
  if (!id) usageAndExit();
  const message = msgParts.join(' ');

  if (cmd === 'start') {
    await call(`/api/ops/work-items/${id}`, 'PATCH', { status: 'in_progress' });
    console.log(`[ops-log] WI-${id} -> in_progress`);
  } else if (cmd === 'done') {
    await call(`/api/ops/work-items/${id}`, 'PATCH', { status: 'done' });
    if (message) await call(`/api/ops/work-items/${id}/events`, 'POST', { type: 'comment', payload: { message } });
    console.log(`[ops-log] WI-${id} -> done${message ? ': ' + message : ''}`);
  } else if (cmd === 'blocked') {
    await call(`/api/ops/work-items/${id}`, 'PATCH', { status: 'blocked' });
    if (message) await call(`/api/ops/work-items/${id}/events`, 'POST', { type: 'comment', payload: { message } });
    console.log(`[ops-log] WI-${id} -> blocked${message ? ': ' + message : ''}`);
  } else if (cmd === 'note') {
    if (!message) usageAndExit();
    await call(`/api/ops/work-items/${id}/events`, 'POST', { type: 'comment', payload: { message } });
    console.log(`[ops-log] WI-${id}: note logged`);
  } else {
    usageAndExit();
  }
}

main().catch((err) => {
  console.error(err instanceof OpsLogError ? err.message : `[ops-log] unexpected error: ${err.message}`);
  process.exitCode = 1;
});
