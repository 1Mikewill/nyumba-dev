# Working on nyumba (OMARI)

## Ops board — log your own work

This repo has an internal project tracker (the "ops board", `/api/ops`, reachable at Admin dashboard → System → Ops Board — an in-place section of the admin dashboard, not a separate page). See `omari-ops-dashboard-roadmap.md` for the full design; this section only covers the part that matters mid-task.

If you are a Claude Code session doing agent-driven work on a tracked item, log it with `scripts/ops-log.js` instead of leaving the board stale or hand-crafting `curl` calls:

```
node scripts/ops-log.js start   <id>              # picking up a work item
node scripts/ops-log.js note    <id> <message>     # meaningful progress, no status change
node scripts/ops-log.js blocked <id> [reason]      # actually blocked
node scripts/ops-log.js done    <id> [note]        # actually finished
node scripts/ops-log.js create  <zone> <title>     # new work with no existing WI-<id>
```

`<zone>` is one of: `properties`, `payments`, `agents`, `marketplace`, `stays`, `services` (the six product surfaces), or `platform` for work on OMARI's own tooling/infrastructure that doesn't belong to any one product surface — the admin dashboard, the ops board itself, dev/CI tooling, this file's own conventions. Use `platform` rather than picking whichever product zone happens to be convenient.

This needs `OMARI_OPS_API_URL` (defaults to `http://localhost:3001`) and `OPS_INGEST_SECRET` set as real shell environment variables, matching the server's own `.env`. If `OPS_INGEST_SECRET` isn't set, the script fails immediately with a clear message rather than silently doing nothing — treat that as "this repo doesn't have ops logging configured," not a bug to work around.

Only log against an item that actually exists (referenced as `WI-<id>` if you know it, or use `create` first). Don't invent status changes to make the board look active — `start`/`done`/`blocked` should reflect what's actually true, since a commit or a PATCH can't tell the difference between real progress and noise.

A plain git commit whose message contains `WI-<id>` is also picked up automatically by `githooks/post-commit` (once a person has run `git config core.hooksPath githooks` and set the same two env vars) — that's a separate, simpler path for human commits and doesn't require this script.
