# OMARI ops dashboard — implementation roadmap (v5 — ingestion complete, all three tiers)

**Status: fully implemented and tested in `nyumba` as of 2026-09-11.** All five original build steps are done, and all three ingestion tiers are shipped. Nothing here is still a plan; this doc is the reference for how it works and where each piece lives.

Reference: "Bot Crossing"-style isometric ops board (WhatsApp video, 2026-09-09) — hex plots per project/module, walking bot sprites as active work, a status card with "Working, just now" plus Open/Archive, and a session sidebar underneath.

**Correction from v1 (kept for history):** OMARI's actual code lives in the `nyumba` folder — a vanilla JS SPA with an Express/PostgreSQL (via Knex) backend, real-time via Socket.IO, and a Vite build. It is not Django; `landlord_portal` is a separate, unrelated project.

## 1. Data model — done

`server/db.js`'s `initDB()` creates, idempotently: `zones` (seeded with Properties, Payments, Agents, Marketplace, Stays, Services), `work_items` (zone_id FK, title, status, kind, owner, started_at, completed_at, source, external_ref), and `work_item_events` (append-only: work_item_id FK, type, jsonb payload, created_at).

## 2. Ingestion — done, all three tiers

`server/routes/ops.js`, mounted at `/api/ops`: `GET /zones`, `GET /work-items` (filterable, joined with zone name and last-event time), `GET /work-items/:id/events`, `POST /work-items`, `PATCH /work-items/:id` (auto-logs status_change, stamps timestamps), `POST /work-items/:id/events`.

Auth has two paths. A human admin uses their normal JWT (`requireAuth` + `requireRole('admin')`), unchanged. A machine — a git hook, CI, a CLI, a webhook — authenticates with a static shared secret in an `X-Ops-Token` header, checked against `OPS_INGEST_SECRET` (added to `.env.example`). This exists because a JWT expires (7d default) and automation silently going dark a week after setup is worse than not having it; the shared-secret path is opt-in and inert until that env var is set, so nothing changes for anyone who hasn't configured it. Implemented as `requireOpsAuth` in `ops.js`, replacing the per-route `requireAuth, requireRole('admin')` pair.

**V1 — manual:** the flat dashboard's own inline "+ New work item" form and per-card status dropdown. A human admin, JWT auth.

**V2 — git hook:** `githooks/post-commit` (Node script, `git config core.hooksPath githooks` to enable per clone) scans each commit message for `WI-<id>` references and posts a `commit` event — with the real SHA and message — to that work item's timeline via the shared secret. No `WI-<id>` in the message is a silent no-op; an id that doesn't exist logs a console error but never blocks the commit (it's a post-commit hook, the commit already happened). Deliberately does not create items or change status from a commit alone — a WIP commit, a partial fix, and a revert can all reference the same item, so status stays a deliberate PATCH or dashboard action. Tested directly: real git repo, real commits, single and multiple `WI-<id>` references, unknown id, and the secret unset (fully silent) all behaved correctly.

**V3 — agent CLI:** `scripts/ops-log.js`, documented for future Claude Code sessions in `CLAUDE.md`. Commands: `start <id>`, `done <id> [note]`, `blocked <id> [reason]`, `note <id> <message>`, `create <zone> <title>`. Same shared-secret auth as the hook, via `OPS_INGEST_SECRET` and `OMARI_OPS_API_URL` as real shell environment variables — never hardcoded, never read from `.env` directly (that file is only read by the server process). Fails loudly and immediately if the secret isn't set, rather than pretending to succeed. `CLAUDE.md` tells any future Claude Code session working on a tracked item to log its own start/progress/done/blocked through this CLI instead of leaving the board stale or hand-crafting `curl` calls, and to only log against items that actually exist and reflect real state, never invented activity. Tested exhaustively: item creation, missing-secret failure, bad-command usage, a full start → note → blocked → done lifecycle verified field-by-field against the live database via the API, and a nonexistent-id 404.

To enable the git hook on a machine: run `git config core.hooksPath githooks` once in the repo, then set `OMARI_OPS_API_URL` and `OPS_INGEST_SECRET` as real environment variables in your shell profile (not in `.env`), matching whatever `OPS_INGEST_SECRET` is set in the server's own `.env`. The CLI (`scripts/ops-log.js`) uses the same two variables.

## 3. Flat dashboard — done

`#ops` page in `index.html`, gated via `ROLE_DASHBOARD_PAGES`, reached via `SP('ops')` or the "Ops Board" entry under System in the admin dashboard sidebar (`goToOps()` in `app.js`). Kanban by status, zone filter chips, inline "+ New work item" form, per-card status dropdown.

## 4. Real-time — done

`server/sockets/index.js` has an admin-only `ops` room (`ops:join`/`ops:leave`). `routes/ops.js` broadcasts `workitem:update`/`workitem:event` on every write, including from the git-hook and CLI paths. Frontend joins the room on first `renderOps()` and re-renders on either event — verified with two live browser tabs, no polling.

## 5. Isometric visualization layer — done (2.5D chosen)

2.5D CSS-projected tiles, not Three.js/3D — the roadmap's own default for an internal tool with no stated need for camera control, and no new npm dependency. `Board`/`Map` toggle on the ops page; `renderOpsMap()` computes a 2D isometric projection (`x=(col-row)*cellW`, `y=(col+row)*cellH`) per zone and renders each as a `clip-path` diamond, with each work item a small emoji "bot" in a strip below its tile (💤 backlog, 🚶 in_progress with a CSS bounce, ⛔ blocked, ✅ done/faded). Click a bot for a popover with a live status dropdown.

A real layout bug surfaced in testing and was fixed before shipping: the first version used seamless edge-to-edge iso tiling, which left no room for labels or bots and made the board unreadable. Fixed with a wider grid step and by moving bots to a strip below each tile instead of centered on it.

## Testing performed

End-to-end against a disposable local Postgres instance (never the production database): server boot and migrations, every `/api/ops` endpoint including validation and 401/403 gating for both auth paths, a two-socket test confirming the `ops` room enforces admin-only join, a two-browser-tab Playwright test proving live cross-tab sync on both the kanban and the isometric map with zero manual action, the admin-dashboard nav link, responsive screenshots at desktop and 390px mobile for both views, a real git repo exercising the post-commit hook's full range of cases (single/multiple/unknown/absent `WI-<id>`, secret unset), and a full `scripts/ops-log.js` lifecycle test (create, missing-secret failure, bad-command usage, start → note → blocked → done verified against live DB state via the API, nonexistent-id 404).

## Not done, by choice

- No nav link into the ops board exists outside the admin dashboard sidebar — nowhere else in the app needed one.
