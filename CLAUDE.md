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

## Never run a destructive DB helper (`truncateAll()`, etc.) outside the real test harness

On 2026-09-27, a hand-rolled, standalone verification script imported `truncateAll()` (`tests/helpers/db.js`) directly to test an unrelated fix. It never went through `tests/setup.js`, which is the *only* thing that swaps `DATABASE_URL` to `TEST_DATABASE_URL` before `server/db.js` reads it — so the script silently ran against the real local dev database instead. `truncateAll()` wipes every table in whatever database it's actually connected to; this emptied the entire dev DB, ops board included, before anyone noticed.

Rules going forward, no exceptions:
1. **Never call `truncateAll()`, `ensureTestSchema()`, or import `server/db.js`'s `db` from a one-off script.** If you need to exercise real test-DB behavior (including reproducing a bug, benchmarking, or verifying a fix), write it as an actual test file under `tests/` and run it with `npx vitest run <file>` — that's the only path that reliably goes through `tests/setup.js`'s env-swap. A standalone `node some-script.mjs` is never an acceptable substitute, no matter how carefully the env vars seem to be set by hand.
2. **Before any script runs a statement that mutates or truncates data**, verify the actual target with `SELECT current_database()` (or equivalent) and print it — don't infer which database you're on from which env var you *meant* to set.
3. If a mistake like this happens anyway: say so immediately and plainly, don't downplay the scope (this one was first described as "just dev seed data, freely reseedable" without realizing the ops board itself lived in the same database) — check every table that could plausibly have been affected, not just the one you were focused on.

## Work lands on `staging`, never directly on `main`

`main` auto-deploys to production the moment CI passes (Render's native "After CI Checks Pass" — see the deploy-pipeline notes; there is no manual approval step). Branch protection isn't available on this GitHub plan, so nothing *technically* stops a direct push to `main` — this rule is enforced by discipline, not by GitHub, which is exactly why it has to be followed deliberately rather than assumed.

- Commit and push new work to `staging`, not `main`. `staging` is a persistent branch (not a one-off `fix/*` branch that gets abandoned) — always branch from and push back to it for day-to-day work.
- `main` only ever moves forward via a deliberate `staging → main` merge (ideally as a PR, so there's a real diff to skim and a CI check to glance at before merging), done when the accumulated work on `staging` is actually meant to go live — never as a side effect of finishing a task.
- "Testing before promotion" today means the local dev server + the real test suite (`npx vitest run`), the same as always — there is no separate deployed staging environment yet. If one gets built later (a second Render service, or a Neon database branch tied to `staging`), it'll be documented here.
- A previous version of this pattern (`fix/phase1-cleanup`) died because nothing kept work flowing back through it once the branch was forgotten — treat `staging` as the default target for commits, not an opt-in.

## Commit message style: plain descriptive sentences, not Conventional Commits

A professionalism audit (2026-09-28) found the repo's commit history split roughly 50/50 between Conventional Commits prefixes (`feat:`, `fix(server):`) and plain imperative sentences ("Give landlords a real monthly income/expense statement"), with the split falling cleanly along a time boundary rather than being mixed randomly. Going forward, use the plain-sentence style — it's what every substantial commit actually used in practice, and it reads better for this repo's commits, which tend to describe a real fix or feature in enough detail that a category prefix adds nothing. Don't retroactively rewrite past commits to match — this is a rule for new commits, not a history rewrite.

## Verify a claim against the actual current state before acting on it — assumptions are expensive

On 2026-09-28, a professionalism-audit agent reported `cross-env` as an unused devDependency. It was removed on that claim alone — and it's actually required by the `dev`/`dev:backend` scripts' `NODE_OPTIONS=...` syntax, which doesn't work on native Windows without it. `npm run dev` would have broken the moment someone actually ran it. The mistake wasn't trusting an agent — the audit was thorough and right about almost everything else — it was acting on a specific, checkable claim (`grep`-able in about ten seconds) without actually checking it first.

**Rule going forward:** before acting on any claim that something is unused, safe to remove, dead, or broken — whether it comes from an agent's report, a linter, a doc, or your own first impression of the code — verify it against the actual current file/command/behavior yourself, if the check is cheap and the action is hard to undo cleanly (removing a dependency, deleting a file, changing a config value). "The report was detailed and well-evidenced elsewhere" is not the same as "this specific claim was checked." A ten-second `grep` before, versus discovering a broken `npm run dev` after, is the entire cost-benefit case.
