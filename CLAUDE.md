# Working on nyumba (OMARI)

## Ops board — log your own work

This repo has an internal project tracker (the "ops board", `/api/ops`, reachable at Admin dashboard → System → Ops Board — an in-place section of the admin dashboard, not a separate page). See `docs/omari-ops-dashboard-roadmap.md` for the full design; this section only covers the part that matters mid-task.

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
4. **Before a full Playwright run, verify the actual database and server address through the real test harness, and check its schema, existing test-data state and other connections.** Use only an authorized test database; its name alone does not establish that its contents are disposable, and Playwright can write and leave data behind. Verify the test ports are free or that any reused server is authorized and targets the same test database; monitor memory and server availability during the run, and report skipped or excluded tests. One successful run against a particular database does not prove that the database choice fixed an earlier server failure.

## Work lands on `staging`, never directly on `main`

`main` auto-deploys to production the moment it's pushed. Production moved off Render to a cPanel host (FortuneDevs) at some point — confirmed 2026-12-02 directly in its dashboard: the app (`server/index.js`, PM2-supervised), the production Postgres database (`omariplatform_NyumbaProd`), and a native "Git Auto-Deploy" connection to this repo's `main` branch all live there now, and that connection's own deployment log shows it successfully auto-deploying on real merges going back weeks (most recently PR #16, 2026-12-01). There is no manual approval step, and — unlike Render's specific "After CI Checks Pass" integration — this cPanel feature is a plain push-triggered webhook with no known tie to GitHub Actions at all, so a push to `main` likely deploys immediately regardless of whether CI has even finished, let alone passed; **not yet independently confirmed, verify before relying on it.** Also still unconfirmed: whether this auto-deploy rebuilds the frontend and restarts the Node app on every pull, or only syncs the git files (the app serves a compiled `dist/` that Git doesn't track, so a pull alone doesn't change what a visitor sees without a rebuild+restart). Branch protection isn't available on this GitHub plan, so nothing *technically* stops a direct push to `main` — this rule is enforced by discipline, not by GitHub, which is exactly why it has to be followed deliberately rather than assumed.

- `main` only ever moves forward via a deliberate `staging → main` merge (ideally as a PR, so there's a real diff to skim and a CI check to glance at before merging), done when the accumulated work on `staging` is actually meant to go live — never as a side effect of finishing a task.
- **Test locally only what changed; GitHub CI runs the full suites** (set by the user 2026-12-07, because full local runs on this machine took too long). Before a push, run the unit and browser tests that cover the change, then push and let CI run everything. Don't start a full local `npx vitest run` or `npx playwright test` unless the user asks. Because a push to `main` doesn't wait for CI, the `staging` CI run must be green before any `staging → main` merge.
- There is no separate deployed staging environment yet. If one gets built later (a second Render service, or a Neon database branch tied to `staging`), it'll be documented here.

### Day-to-day work: a builder/reviewer split, one feature/fix branch at a time

Introduced 2026-10-15, after the single-persistent-staging-branch pattern below worked for a while but offered no independent review before `staging` got a change. Two separate Claude Code sessions now split the work:

- **The builder session** (the one actually writing code) never commits straight to `staging` anymore. Each piece of work gets its own branch — `feature/<short-name>` or `fix/<short-name>` — cut from the current tip of `staging`. When a piece of work is done and locally verified (the tests that cover the change; CI runs the full suites), the builder pushes that branch (not `staging`) and gives the user a short handoff note: branch name, what changed, which files, how to test it, and anything risky (payments, tenant data, auth, migrations).
- **The reviewer session ("OMARI REVIEWER")** is a separate session — read-only by instruction, with its own isolated checkout (never the builder's working directory). The user hands it the branch name plus the builder's handoff note; it reads the real diff and the changed files in full context, runs the real test suites itself, runs `/security-review` when the change touches payments/auth/tenant data, and reports findings in a fixed format (file, line, severity, explanation, suggested fix) — it never edits, commits, pushes, or merges anything itself, even though the GitHub App it authenticates through technically has write access; that boundary is enforced by instruction, not by GitHub.
- **The user is the only link between the two** — neither session talks to the other directly. The user decides which of the reviewer's findings are worth fixing, carries those back to the builder, the builder fixes only the approved ones and pushes an update to the same branch, and the cycle repeats until the user is satisfied (or there's nothing worth fixing).
- Only once the user says so does the branch merge into `staging` — never `main` directly, and never as something the builder decides on its own.
- A previous version of a related pattern (`fix/phase1-cleanup`) died because nothing kept work flowing back through it once the branch was forgotten. The difference this time: every branch is meant to merge back into `staging` promptly as part of this same review cycle, not sit abandoned — if a branch stalls for more than a day or two with no review requested, that's worth asking about, not just leaving.

## Commit message style: plain descriptive sentences, not Conventional Commits

A professionalism audit (2026-09-28) found the repo's commit history split roughly 50/50 between Conventional Commits prefixes (`feat:`, `fix(server):`) and plain imperative sentences ("Give landlords a real monthly income/expense statement"), with the split falling cleanly along a time boundary rather than being mixed randomly. Going forward, use the plain-sentence style — it's what every substantial commit actually used in practice, and it reads better for this repo's commits, which tend to describe a real fix or feature in enough detail that a category prefix adds nothing. Don't retroactively rewrite past commits to match — this is a rule for new commits, not a history rewrite.

## Verify a claim against the actual current state before acting on it — assumptions are expensive

On 2026-09-28, a professionalism-audit agent reported `cross-env` as an unused devDependency. It was removed on that claim alone — and it's actually required by the `dev`/`dev:backend` scripts' `NODE_OPTIONS=...` syntax, which doesn't work on native Windows without it. `npm run dev` would have broken the moment someone actually ran it. The mistake wasn't trusting an agent — the audit was thorough and right about almost everything else — it was acting on a specific, checkable claim (`grep`-able in about ten seconds) without actually checking it first.

**Rule going forward:** before acting on any claim that something is unused, safe to remove, dead, or broken — whether it comes from an agent's report, a linter, a doc, or your own first impression of the code — verify it against the actual current file/command/behavior yourself, if the check is cheap and the action is hard to undo cleanly (removing a dependency, deleting a file, changing a config value). "The report was detailed and well-evidenced elsewhere" is not the same as "this specific claim was checked." A ten-second `grep` before, versus discovering a broken `npm run dev` after, is the entire cost-benefit case.

## Killing a dev server on this machine: verify it's actually dead, don't trust `pkill`

Across the Phase 4 module-extraction work (2026-09-29/30), `pkill -f "vite --port X"` was used to stop verification dev servers spawned via `npx vite --port X &` from git-bash — and silently failed, repeatedly, across the session (ports 5220, 5221, 5222, 5231, then again on 5260 minutes after "cleanup done" was already reported once for the same class of failure). `pkill` from git-bash only terminates the immediate wrapper process it spawned; the real Windows `node.exe` child that `npx`/`vite` launches survives underneath, invisible to `pkill`'s own exit code. Each leftover server sat there consuming real memory for hours — this session's own repeated `Worker exited unexpectedly` test-suite flakes traced directly back to the resulting memory pressure (confirmed via `Get-CimInstance Win32_OperatingSystem` readings as low as 0.33GB free of 7.89GB).

The second occurrence is the more important one: it happened *after* the first occurrence and its root cause were already known and stated out loud in the same session. The mistake wasn't the `pkill` limitation — it was reporting "cleanup done" without checking.

Rules going forward, no exceptions:
1. **Use PowerShell's `Stop-Process -Id <pid> -Force` to kill a dev server or other background Node process on this machine, not `pkill`/`kill` from git-bash.** Find the real PID first via `Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Select ProcessId, CommandLine`, matching on the actual command line (port number, script path) — never guess which PID it is.
2. **Never report a process as killed or cleaned up without verifying it first.** For a dev server, that means a real `curl -s -o /dev/null -w "%{http_code}" http://localhost:<port>/` coming back connection-refused — not just "the kill command didn't error." A command exiting 0 is not proof its target is gone, especially across a shell-wrapper/child-process boundary like this one.
3. **Any verification session that started one or more dev servers should end with a full process sweep** (`Get-CimInstance Win32_Process -Filter "Name='node.exe'"`) confirming only the processes meant to still be running (e.g. the shared backend) remain — not just re-checking the one port you think you started.

## GitHub CLI (`gh`) is not installed on this machine

Discovered 2026-10-22: `gh` is not in PATH, not in any common Windows install location, and no `GH_TOKEN`/`GITHUB_TOKEN` env var exists as a fallback for calling the GitHub API directly with curl. Plain `git push`/`pull` work fine (they go through Windows' own credential manager — `git config credential.helper` reports `manager`), but anything needing `gh pr create`, `gh pr merge`, etc. does not currently work here.

Don't try to install and self-authenticate it mid-task — `gh auth login` needs an interactive browser OAuth flow or a personal access token, neither of which this session can complete on its own. If a task calls for PR creation/merging, say so plainly and offer the alternative (push the branch and hand over the direct "create PR" link `git push` itself prints, or fall back to local `git merge` with the user approving each one) rather than assuming `gh` is available the way the general Claude Code guidance on using it for GitHub tasks implies.

## Check memory before heavy work, and say what the user can do about it

Test suites, dev servers, and browser checks all compete for the same ~8GB of RAM on this machine, and memory pressure has repeatedly caused false test failures (`Worker exited unexpectedly`) that cost hours of re-running. So:

1. **Before starting a full test run, a dev-server live check, or a long build, read free memory** (`Get-CimInstance Win32_OperatingSystem`, FreePhysicalMemory). Also check again after any run that failed or flaked.
2. **If free memory is under ~1.5GB, say so in the report and name the biggest controllable consumers** (group `Get-Process` by name; VS Code, Brave, Chrome, and desktop Claude/MoreLogin-type apps are usually the big ones). Don't kill user-owned apps; ask the user to close them, and say what closing them would free.
3. **Never kill processes that aren't ours.** The shared backend on port 3001 and any dev server the user started are theirs. Only stop processes this session started, by PID, after confirming them from their command line.
4. **Report memory alongside results** when a run is slow or flaky, so a timeout isn't mistaken for a code problem.
