# OMARI ops dashboard — implementation roadmap (v8 — map simplified to flat zone cards)

**Status: fully implemented and tested in `nyumba` as of 2026-09-11.** All five original build steps are done, all three ingestion tiers (manual, git-hook, agent CLI) are shipped, a real navigation inconsistency in the admin sidebar has been found and fixed, and the map view went through two visual iterations before landing on a plain flat card grid (see §5). Nothing on the original plan is left open. This doc is the reference for how it works and where each piece lives.

Reference: "Bot Crossing"-style isometric ops board (WhatsApp video, 2026-09-09) — hex plots per project/module, walking bot sprites as active work, a status card with "Working, just now" plus Open/Archive, and a session sidebar underneath.

**Correction from v1 (kept for history):** OMARI's actual code lives in the `nyumba` folder — a vanilla JS SPA with an Express/PostgreSQL (via Knex) backend, real-time via Socket.IO, and a Vite build. It is not Django; `landlord_portal` is a separate, unrelated project.

## 1. Data model — done, seven zones

`server/db.js`'s `initDB()` creates, idempotently: `zones`, `work_items` (zone_id FK, title, status, kind, owner, started_at, completed_at, source, external_ref), and `work_item_events` (append-only: work_item_id FK, type, jsonb payload, created_at).

Zones seeded: the six product surfaces (Properties, Payments, Agents, Marketplace, Stays, Services), plus a seventh, **Platform**, added after the first real work item (the sidebar fix, see §3) had nowhere accurate to file against. Platform is for OMARI's own tooling/infrastructure — the admin dashboard, the ops board itself, dev/CI tooling — not any one product surface. Seeding is per-row idempotent, so adding a new zone later is just appending to the `opsZones` array in `db.js`; no migration needed.

## 2. Ingestion — done, all three tiers

`server/routes/ops.js`, mounted at `/api/ops`: `GET /zones`, `GET /work-items` (filterable, joined with zone name and last-event time), `GET /work-items/:id/events`, `POST /work-items`, `PATCH /work-items/:id` (auto-logs status_change, stamps timestamps), `POST /work-items/:id/events`.

Auth has two paths. A human admin uses their normal JWT (`requireAuth` + `requireRole('admin')`), unchanged. A machine — a git hook, CI, an agent script — authenticates with a static shared secret in an `X-Ops-Token` header, checked against `OPS_INGEST_SECRET` (in `.env.example`, opt-in, inert until set). Implemented as `requireOpsAuth` in `ops.js`.

- **V1 (manual):** the dashboard UI, or hitting the endpoints directly.
- **V2 (git hook):** `githooks/post-commit` — `git config core.hooksPath githooks` once per clone, then any commit message containing `WI-<id>` gets a `commit` event (real SHA + message) logged on that item automatically. No reference is a silent no-op; an unknown id logs a console error but never blocks the commit. Deliberately never changes status from a commit alone.
- **V3 (agent CLI):** `scripts/ops-log.js` — `start <id>`, `note <id> <msg>`, `blocked <id> [reason]`, `done <id> [note]`, `create <zone> <title>`. This is what a Claude Code session (or anyone doing agent-driven work) runs directly instead of leaving the board stale. `CLAUDE.md` documents the convention, including that `platform` is the zone for exactly this kind of internal work.

All three tiers share the same `OPS_INGEST_SECRET` and never touch a human's JWT. Confirmed working end-to-end on the user's own machine, including a real work item (WI-5, the sidebar fix below) logged via `scripts/ops-log.js create` and closed via `done`.

## 3. Admin dashboard integration — done, and fixed once already

Ops Board is reached at Admin dashboard → System → Ops Board. It originally shipped as its own top-level `SP('ops')` page, reached from the sidebar via a `goToOps()` bridge that closed the entire admin-portal overlay first — a real, user-reported inconsistency, since every other sidebar item swaps content in place via `adminSetSection()` instead.

Fixed by moving the Ops Board markup into the admin portal itself as `#ad-section-ops`, wired through the same `adminSetSection('ops', this)` every other section uses. `goToOps()` and the standalone `#ops` page were removed entirely; `opsPageActive()` now checks the portal's own open state instead of a `.page.act` class. Verified live: sidebar highlight, topbar title sync, portal staying open, and switching sections all behave identically to every other admin section, at both desktop and 390px mobile widths.

## 4. Real-time — done

`server/sockets/index.js` has an admin-only `ops` room (`ops:join`/`ops:leave`). `routes/ops.js` broadcasts `workitem:update`/`workitem:event` on every write, from any of the three ingestion tiers. Frontend joins the room on first `renderOps()` and re-renders on either event — verified with two live browser tabs, no polling.

## 5. Map visualization layer — flat zone cards (two iterations, this is the shipped one)

The map view draws each zone as a plain flat card in a responsive CSS grid (`display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr))`) — no isometric projection, no SVG, no rendering library. Each card shows the zone name, its item count, and its work items as small emoji "bot" chips (same ones the original design used: 💤 backlog, 🚶 in_progress with a CSS bounce, ⛔ blocked, ✅ done) laid out with simple flexbox wrapping instead of being individually positioned. A card's top accent bar tints gold if it has active work, red if it has blocked work, so state reads at a glance before looking at any bot. Platform's card gets a dashed border so it still reads as the distinct "internal tooling" category the six product zones aren't. Clicking a bot opens the same status-change popover as before, positioned from the bot's own real `getBoundingClientRect()` — unaffected by the layout change since that positioning was never tied to any particular geometry.

This is the second visualization design, not the first. The original shipped version (§ history) drew each zone as a flat CSS `clip-path` diamond in a hand-computed 2D isometric projection. That was then upgraded to real isometric 3D boxes via the `@elchininet/isometric` library (`IsometricCanvas`/`IsometricGroup`/`IsometricRectangle`, actual SVG geometry with TOP/FRONT/SIDE faces and real shading) — a deliberate choice after comparing several open-source options and ruling out IsoFlow/FossFLOW (wrong shape, React components/manual editors) and a Phaser isometric plugin (unmaintained on inspection). That 3D version worked and was tested end-to-end (Playwright screenshots, popover, live socket updates, zero console errors), but the user reviewed it live and didn't like the look, so it was pulled — the `@elchininet/isometric` dependency is removed from `package.json` again and no longer imported anywhere in `app.js`. Nothing about that library was broken; it was a straightforward design call in the other direction, toward less visual complexity.

The net effect of landing here: less code than either prior version (no projection math, no grid-position bookkeeping, no bounding-box centering), zero runtime dependencies for the map, and a look that's plain by design rather than trying to be a smaller isometric board.

## Testing performed

End-to-end against a disposable local Postgres instance (never the production database): server boot and migrations, every `/api/ops` endpoint including validation and 401/403 gating for both auth paths, a two-socket test confirming the `ops` room enforces admin-only join, a two-browser-tab Playwright test proving live cross-tab sync on both the kanban and the isometric map, the admin-dashboard nav link and its in-place (non-navigating) behavior specifically, a real git repo exercising the post-commit hook's full range of cases, every `scripts/ops-log.js` command run against a real work item with the resulting timeline verified field-by-field, and the seven-zone isometric map re-checked for overlap after adding Platform.

For the flat-card map specifically: a real Vite build confirming no leftover references to the removed library, Playwright screenshots at desktop (1400px) and mobile (390px) widths showing a clean single/multi-column card grid with no overlap or clipping, a bot-click test confirming the status-change popover still opens and positions correctly, and repeated Board↔Map view switching with zero console errors.

## Not done, by choice

- No nav link into the ops board exists outside the admin dashboard sidebar — nowhere else in the app needed one.

## Deploying to your machine

`src/js/app.js`, `src/css/main.css` and `package.json` are already updated and saved to your `nyumba` folder — nothing left to run this time. `package.json` no longer lists `@elchininet/isometric`; if you already ran `npm install` for the earlier 3D version, running it again will clean that package back out of `node_modules`, but it isn't required for the app to work either way since nothing imports it anymore.
