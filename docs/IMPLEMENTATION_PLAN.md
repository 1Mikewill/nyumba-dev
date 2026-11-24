# OMARI Remediation Plan

This plan addresses the findings in priority order: first preventing unauthorized data changes and script injection, then protecting persistent data, then reducing delivery risk through clearer module boundaries and operational controls.

**Historical remediation plan and iteration record.** Status labels, test counts, file locations, and "not yet committed" notes below reflect the original work, not necessarily the current branch. Verify findings against the current code and consult the live ops board for present work-item status before acting.

## Delivery principles

- Make small, independently deployable changes; do not combine security refactors with broad UI redesigns.
- Add a regression test before or with every defect fix.
- Preserve backward-compatible API contracts unless a versioned migration is agreed.
- Ship database migrations separately from destructive data cleanup and always include a rollback/runbook.

## Phase 1 — Security-critical application behavior

**Status:** In progress

**Goal:** Ensure users can only mutate records they are entitled to change and prevent untrusted values from becoming executable HTML.

| Work item | Status | Definition of done |
| --- | --- | --- |
| Marketplace job-status authorization and idempotent completion | Complete, **not yet committed** | Only the owning customer, assigned provider, or admin can act; permitted transitions are explicit; provider completion count changes once; integration coverage passes. |
| Agent CRM access flow (role upgrade takes effect immediately) | Complete | `POST /api/agents` now returns a fresh JWT carrying the upgraded `agent` role, so a newly-onboarded agent can reach CRM routes in the same session instead of needing to re-login. Regression coverage in `tests/agent-role-flow.test.js` and `tests/agent-dashboard.test.js`. |
| Stored-XSS inventory | Superseded by direct remediation below | Rather than a separate cataloguing pass, the highest-exposure surfaces (real listing cards, agent cards, recently-viewed chips, and the admin/provider/user dashboards) were escaped directly — see "Safe rendering migration." |
| Safe rendering migration | **In progress** | New `src/js/rendering.js` (`escapeHtml`, `safeAssetUrl`, `safeInteger`, `escapeInlineHandlerValue`) is in place and unit-tested (`tests/rendering.test.js`). Wired into `src/js/app.js` (`realPropCard`, `renderAgentCard`, `OAgent`, recently-viewed chips — 16 call sites), into `provider-dashboard.js` (5 sites), `user-dashboard.js` (4 sites), and — since `admin-dashboard.js` was later split into 12 per-section modules (`src/js/admin-*.js`; `admin-dashboard.js` itself is now a thin orchestrator with no `escapeHtml` calls of its own) — 68 combined sites across those modules (`admin-audit.js` 5, `admin-bookings.js` 6, `admin-commissions.js` 4, `admin-ledger.js` 5, `admin-licences.js` 4, `admin-listings.js` 5, `admin-mpesa.js` 5, `admin-payouts.js` 5, `admin-providers.js` 8, `admin-ui.js` 12, `admin-users.js` 4, `admin-verifications.js` 5) rather than one 14-site file. **Not yet migrated**: `agent-dashboard.js` and `landlord-dashboard.js` (zero `escapeHtml` usage so far), and the remaining ~96 of `app.js`'s 112 `innerHTML` sites outside the four functions above. Next step is extending the same pattern to those remaining surfaces, prioritizing anything rendering agent/landlord/tenant-entered text. |
| CSP-compatible event migration | Pending | `escapeInlineHandlerValue` exists in `rendering.js` for this purpose but isn't called anywhere yet — inline `onclick="fn(...)"` handlers are still the norm throughout `index.html` and the rendered templates above. Replace with delegated `addEventListener` handlers on the migrated surfaces first, then introduce a report-only CSP. |
| Mutating-route authorization audit | Pending | Marketplace job-status (above) is the one route audited and fixed so far. Every other POST/PUT/PATCH/DELETE route still needs the same authentication/ownership/role/cross-tenant pass. |
| Account suspension enforcement | Complete | The dead check from the previous iteration was removed and rebuilt properly as part of the admin User Management feature below: `users.suspended` migration, `requireAuth` rejects it on every request (immediate effect, not just at login), login/Google sign-in reject it with a clear message, and `PATCH /api/admin/users/:id/suspend` is the only way to set it. |
| Admin user management | Complete | New `GET /api/admin/users` (search by name/email, filter by role/suspended, paginated), `PATCH /api/admin/users/:id/suspend`, `PATCH /api/admin/users/:id/role`. Role changes bump `token_version` so a stale token can't keep acting under the old role; an admin cannot suspend or demote themselves. New "Users" tab in `admin-dashboard.js`. Regression coverage in `tests/admin-user-management.test.js` (10 tests) plus an 11-check live verification against a real running server and database. |
| Session-scoped data cache cleared on sign-out/re-login | Complete, **not yet committed** | Found while reviewing the AI chat assistant's data access at the user's request. `LDP_TENANTS`, `LDP_RENT`, `LDP_OVERVIEW`, `LDP_MESSAGES`, `LDP_DOCS`, `LDP_MAINTENANCE`, `LDP_PROPERTIES`, `CRM_LEADS`, `CRM_VIEWINGS`, `CRM_COMMISSIONS` (`app.js`) are fetched once per session into module-level globals guarded by an `LDP_LOADED`/`CRM_LOADED` fetch-once flag — none of it was ever cleared on sign-out or re-login. On a shared browser tab, a landlord's real tenant names and overdue-rent status stayed resolvable from memory after they signed out — readable by the next person on that tab via the AI chat widget (`openAIChat()`, which needs no auth to open) simply asking "who is overdue on rent". Server-side authorization on `/api/landlord/*` was never the problem (every route already scopes to `req.user.id`); this was pure client-side cache hygiene. Fixed with a new `resetSessionScopedCaches()` called from both `handleSignOut()` and `persistAuthSession()` — the two chokepoints every session starts or ends through. Proven with a live regression test (`tests/e2e/session-data-clears-on-signout.spec.js`) that seeds a real landlord with a real overdue tenant, signs out on the same tab, and asserts the AI chat's reply no longer contains the tenant's name — confirmed to fail with the real leaked name before the fix and pass after. |

**Exit criteria:** No known cross-tenant mutation paths, customer/provider/admin policies are documented and tested, and the first user-data render surfaces are safe under a report-only CSP.

**Historical working-tree note:** at the time this section was written, only the agent CRM fix was committed and pushed (`9748831`); the marketplace fix and rendering work were local. Do not use that snapshot to infer today's branch state.

## Phase 2 — Data integrity and payments

**Goal:** Make database state durable, evolvable, and consistent under retries/concurrency.

| Work item | Definition of done |
| --- | --- |
| Versioned Knex migrations | Extract startup schema creation into ordered migrations with a migration table, repeatable local setup, and documented rollback procedure. |
| Relational constraints | Add foreign keys, unique constraints, status/amount checks, and indexes for ownership, public listing filters, and common ordering fields. Reconcile existing orphaned data before enforcing constraints. |
| Transactional payment updates | Wrap M-Pesa transaction and booking state changes in a database transaction; make callback/query state changes idempotent and auditable. |
| Money and lifecycle validation | Validate amounts, phone formats, dates, booking ownership, and status transitions with shared schemas. |
| Data monitoring | Add audit records/logging and alerts for failed callbacks, inconsistent payment states, and migration failures. |

**Exit criteria:** Production schema changes no longer run as ad-hoc boot-time DDL, related payment updates are atomic, and database constraints enforce core domain invariants.

## Phase 3 — Backend boundaries and API reliability

**Goal:** Make business rules reusable, testable, and consistent across endpoints.

| Work item | Definition of done |
| --- | --- |
| Request validation layer | Shared schemas provide defaults, bounds, enums, and a predictable validation-error response. |
| Services and repositories | Move business logic from routers into feature services; isolate Knex data access behind repositories for listings, bookings/payments, marketplace, and auth. |
| Authorization policy layer | Centralize ownership and role policy checks instead of hand-writing equivalent checks in routes. |
| API contract documentation | Publish endpoint, authentication, request/response, error, pagination, and lifecycle contracts (OpenAPI preferred). |
| Structured error/audit logging | Use request IDs and structured logs while preventing credentials, tokens, and PII from being logged. |

**Exit criteria:** Router files are thin HTTP adapters, shared validation/authorization is covered by tests, and clients have a stable API contract.

## Phase 4 — Frontend modularization and product consistency

**Goal:** Reduce the SPA’s regression surface and remove parallel mock/production flows.

| Work item | Definition of done |
| --- | --- |
| Shared frontend API client | One module handles base URL, auth header, JSON/error parsing, and request cancellation/retry policy. |
| Feature module extraction | Split `app.js` into authentication, listings, booking/payment, dashboards, marketplace, landlord, routing, and UI utility modules. |
| Component/rendering boundary | Use small render functions/components with escaped data and delegated events; retain vanilla JS unless a separately approved framework migration is justified. |
| Mock-flow retirement | Track every mock data entry point and replace it with backend-backed behavior or remove it with product approval. |
| CSS decomposition | Separate design tokens, layout, and feature styles; remove global conflicts and unused rules. |

**Exit criteria:** Core journeys no longer depend on `app.js` as a single controller, all user-facing core data is backend-backed, and frontend tests can import feature logic without DOM bootstrap side effects.

## Phase 5 — Production readiness and continuous assurance

**Goal:** Sustain reliability, security, and delivery quality after the refactors.

| Work item | Definition of done |
| --- | --- |
| Session hardening decision | Threat-model token storage; if appropriate, migrate from `localStorage` bearer tokens to secure HttpOnly cookies plus CSRF protection. |
| CI quality gates | Run tests, build, dependency/security scans, and migration checks for every pull request. |
| E2E expansion | Cover registration/login, listing publication, M-Pesa payment states, role dashboards, provider jobs, and authorization failures. |
| Observability | Health/readiness checks, error tracking, metrics, database availability monitoring, and a payment incident runbook are active. |
| Performance and accessibility | Establish page/API budgets, load testing, accessibility checks, and remediation for highest-traffic flows. |

**Exit criteria:** Releases are automated and observable, core journeys have E2E coverage, and documented operational runbooks support incidents.

## Current iteration record

### Completed and committed (`9748831`): agent CRM access flow

`POST /api/agents` returns a fresh JWT embedding the newly-assigned `agent` role, so a buyer who onboards as an agent can immediately reach CRM routes without a separate re-login — previously the stale `buyer`-role token from their original session persisted until it expired or they signed out. Regression coverage in `tests/agent-role-flow.test.js` and `tests/agent-dashboard.test.js`.

### Completed and committed (`0da555c`): marketplace job-status authorization

The `PATCH /api/services/market/bookings/:id/status` endpoint now:

- Requires a matching customer, assigned provider, or admin—not merely any authenticated user.
- Allows a customer to cancel only a pending/confirmed request; providers control fulfilment transitions; admins retain operational override.
- Rejects terminal-state/repeated transitions with `409 Conflict`.
- Restricts `final_amount` updates to the provider/admin and validates that it is non-negative.
- Uses a row lock and a database transaction, preventing a duplicate completion from double-incrementing `jobs_completed`.

Regression coverage lives in `tests/services-market-authorization.test.js`.

### In progress, committed (`0da555c`): output escaping for the highest-exposure render surfaces

New `src/js/rendering.js` provides `escapeHtml`, `safeAssetUrl` (rejects `javascript:`/`data:`/protocol-relative image URLs), `safeInteger` (validates numeric IDs before they're interpolated into an `onclick` string), and `escapeInlineHandlerValue` (prepared for, but not yet used in, the CSP migration below). Applied so far to `realPropCard`, `renderAgentCard`, `OAgent`, and the recently-viewed chip renderer in `app.js`, plus the admin/provider/user dashboard modules — 39 call sites total. `agent-dashboard.js` and `landlord-dashboard.js` are not yet touched. Unit coverage in `tests/rendering.test.js`.

### Completed, not yet committed: admin user management

New `GET /api/admin/users`, `PATCH /api/admin/users/:id/suspend`, `PATCH /api/admin/users/:id/role`, a `users.suspended` migration, and a "Users" tab in the admin dashboard (search, role/suspended filters, pagination). `requireAuth` now rejects suspended users on every request, not just at login. Role changes and suspensions both bump `token_version` where relevant so they take effect immediately rather than waiting for the existing token to expire. Verified with 10 automated tests (`tests/admin-user-management.test.js`) plus an 11-point live check against a real running server and database (register → promote → search → suspend → confirm same token is rejected mid-session → confirm login is blocked → reactivate → confirm login works again → change role → confirm stale token is rejected → confirm self-suspend/self-demote is blocked).

### Completed, not yet committed: admin overview/metrics page

New `GET /api/admin/overview` aggregates existing tables into one read-only summary — user counts by role and suspension state, listing/licence/booking/service-booking counts by status, paid booking revenue, and confirmed M-Pesa revenue. No new schema. Now the admin dashboard's default landing tab (previously landed straight into Listings moderation with no summary at all). Verified with 3 automated tests (`tests/admin-overview.test.js`, including an empty-database case) plus a live run against the real dev database whose `listings`/`users` totals were cross-checked against direct `count()` queries and matched exactly (33 listings, 130 users).

### Completed, not yet committed: dashboard route gating (found while dogfooding the overview page)

All five role dashboards (`user-dashboard`, `agent-dashboard`, `landlord-dashboard`, `provider-dashboard`, `admin-dashboard`) rendered their page shell completely unconditionally — reachable by anyone via direct URL/back-button regardless of whether they were signed in or held the right role, since every navigation path dispatches through the single `SP()` router function. The underlying data was never actually exposed (every API route enforces its own `requireAuth`/`requireRole` server-side), but an unauthenticated or wrong-role visitor would see the page shell and then a confusing "unable to load" error instead of being redirected away. Added a single guard inside `SP()` (`ROLE_DASHBOARD_PAGES` map) that redirects to sign-in (not logged in) or home (wrong role) before the page renders at all.

Fixing this surfaced a second, more subtle bug: `bootstrapRouteFromUrl`'s dispatch and `restoreSession` are both `DOMContentLoaded` listeners, registered in an order where dispatch fires first — so on a fresh page load, `window.currentUser` wasn't populated yet when the new guard ran, meaning a *legitimately* logged-in admin hard-refreshing `/admin-dashboard` would have been incorrectly bounced to sign-in. Fixed by having dispatch `await restoreSession()` first, but only for the five gated routes, to avoid adding a network round-trip delay before every other deep-linked page.

Verified with three Playwright e2e tests (`tests/e2e/dashboard-route-gating.spec.js`): an unauthenticated visitor is redirected to sign-in; a signed-in buyer is redirected home; and — the case that actually matters, proving the race-condition fix works rather than just moving the bug — a real admin hard-refreshing the URL directly (token in `localStorage`, no prior SPA navigation this session) still reaches the real dashboard content.

### Completed, not yet committed: service-provider verification (a genuine live bug, not just a gap)

Verified by inspecting `server/routes/services_market.js`: `POST /providers` always leaves a new provider with `verified: false` (the response literally says "pending verification"), and the public `GET /providers` browse endpoint only ever shows `verified: true` rows — but no route anywhere could ever set `verified: true`. Confirmed against the real dev database: **7 real providers have been permanently invisible on the marketplace** since they signed up, with no way to fix it. New `GET /api/admin/service-providers` (search/filter/paginate, mirroring the user-management queue) and `PATCH /api/admin/service-providers/:id/verify`, plus a "Service Providers" tab in the admin dashboard (defaults to the unverified queue, not the full directory). Verified with 6 automated tests (`tests/admin-service-providers.test.js`, including confirming a provider actually appears in/disappears from the public listing endpoint on verify/revoke) plus a live run against the real dev database that listed all 7 stuck providers, verified one, confirmed it became publicly visible, then reverted it back to unverified to avoid leaving real data changed by a verification script.

### Completed, not yet committed: booking and M-Pesa oversight

New `GET /api/admin/bookings` (search/status/payment_status filters, paginated, joined to buyer and listing) and `GET /api/admin/mpesa-transactions` (search/status filter, paginated, joined to the linked booking's reference). Both read-only, deliberately — an admin route that could directly flip `payment_status`/`status` would be a real fraud lever (marking a booking "paid" with no matching M-Pesa transaction); the safe primitives for actually resolving a payment already exist in `mpesa.js` (`/callback`, `/query`), so this is visibility only for now. Two new tabs in the admin dashboard. Verified with 7 automated tests (`tests/admin-oversight.test.js`, including confirming bookings from multiple different users all show up, not just the admin's own) plus a live run against the real dev database whose totals were cross-checked exactly against direct `count()` queries (10 bookings, 6 M-Pesa transactions) and whose status filter was confirmed against 4 real failed transactions.

### Completed, not yet committed: admin audit log — closes out the admin-dashboard upgrade

New `admin_audit_log` table plus a `logAdminAction()` helper called from every one of the five existing mutating admin routes (listing status, agent-licence status, service-provider verification, user suspend, user role change), recording which admin did what, to which record, with before/after values, and when. The agent-licence write goes through the transaction, so the log entry can never exist without the action it describes (or vice versa) even under a crash. New `GET /api/admin/audit-log` (read-only, no mutation route exists for it by design — an editable audit log isn't one) and an "Audit Log" tab. Verified with 8 automated tests (`tests/admin-audit-log.test.js`) plus a live run against the real dev server that took a real suspend action and confirmed the resulting log entry's `admin_id` matched via a direct DB read.

One real bug caught by the tests before it shipped: Postgres's `json` column type round-trips through the `pg` driver (and then `res.json()`) as an already-parsed object, never a string — both my test's `JSON.parse(entry.details)` *and* the frontend's `JSON.parse(a.details)` were wrong and would have thrown in the browser. Fixed both.

This closes out the full admin-dashboard upgrade list from the GitHub-topics research: overview, user management, service-provider verification, booking/M-Pesa oversight, and audit log are all built. Remaining known gaps, tracked as their own line items above/below rather than folded in here: finishing the XSS-escaping migration to the two untouched dashboards, and deciding whether the mutating-route authorization audit should extend beyond the marketplace fix already done.

### Fixed before push: responsive audit of the new admin dashboard

Requested explicitly before pushing. Verified with real Playwright screenshots (not just code review) at desktop (1440px), tablet (768px), and mobile (375px), across all 8 tabs, plus programmatic `scrollWidth` checks. Found and fixed two real issues:

1. **The whole page scrolled horizontally on mobile.** The 8-tab navigation row had no `flex-wrap`/`overflow-x` handling — at 375px it needed 642px of unwrapped width, which dragged the entire page's `scrollWidth` to 658px. Fixed by making the tab row its own horizontally-scrollable strip (`overflow-x:auto` + `white-space:nowrap;flex-shrink:0` on each tab), the standard mobile pattern for a tab bar with this many items — confirmed after the fix that `document.documentElement.scrollWidth` equals `window.innerWidth` exactly at all three sizes (no page-level overflow), while the tab strip itself still scrolls independently.
2. **Booking/M-Pesa oversight cards wrapped inconsistently on mobile.** The right-side amount column had no `min-width`, so whether it wrapped to its own line below the card details or stayed inline beside them depended on how long that specific row's amount/status text happened to be — e.g. "KES 5,000" wrapped correctly but "KES 0" didn't, purely by coincidence of string width. Nothing was ever actually hidden or cut off, but the layout was non-deterministic across cards at the same viewport. Fixed by giving the amount column a fixed `min-width:120px` so the wrap decision is consistent and based only on viewport width, not data.

Also caught mid-diagnosis (test-script bug, not app bug, but worth noting since it could recur): reused a JWT issued *before* a DB role promotion in a verification script, whose embedded `role` claim was stale, causing every admin API call to 403 even though the DB row was correctly `admin`. Not an app issue — `requireRole` correctly enforces the token's own claims — but a reminder that verification scripts must always re-login after changing a user's role, matching what the earlier user-management tests already established deliberately.

### Added: two charts on the Overview tab (the deliberately-last item from the admin-dashboard upgrade list)

Followed the project's `dataviz` skill procedure in order (form before color; color last; validate, don't eyeball). Two single-series charts, each its own sequential hue rather than a shared categorical palette:

- **Bookings, last 30 days** — SVG area+line, zero-filled per day server-side (`GET /api/admin/overview`'s new `bookingsTrend`) so a day with no bookings renders as a real zero bar, not a gap that reads as missing data. Hover shows a crosshair snapped to the nearest day plus a tooltip with the exact count, per `interaction.md`'s line-chart pattern.
- **Live listings by county** — horizontal bars (top 10, `listingsByCounty`), chosen over vertical columns specifically because county names are long (`choosing-a-form.md`'s explicit horizontal-for-long-labels rule) — built as HTML/CSS rows rather than SVG, which handles arbitrary-length text far more reliably than SVG text layout. Direct value label at each bar's tip; hover lifts the bar and shows a tooltip.
- **Color, checked not guessed**: neither chart needed the categorical validator (both are single-series, and `color-formula.md` is explicit that running the categorical check against a sequential ramp fails by design). Instead checked each candidate mark color's contrast against the app's real card surface with the skill's own `contrast()` export: the app's primary `--gold` (`#C8A84B`) only clears 2.29:1 against white and was rejected; its darker `--gm` step (`#A8882B`, 3.38:1) passed and became the trend line's color, keeping the chart tied to the app's own brand rather than the skill's generic default blue. The county chart reuses `#2563EB`, a blue already established elsewhere in this codebase as a status color (`provider-dashboard.js`), for a hue clearly distinct from the gold trend chart per the "two sequential contexts on one page get two hues" rule.
- **Rendered and looked at it** (the skill's explicit final step, not just code review): Playwright screenshots at desktop/tablet/mobile, including hovering a real data point on each chart to confirm the crosshair and tooltip actually render, not just that the code compiles.
- Backend: `bookingsPerDayLast30()` and `listingsByCountyTop10()` in `admin.js`, added to the existing `/overview` response, no new schema. Verified with 2 new tests in `tests/admin-overview.test.js` (zero-fill correctness across a real 30-day window, sort/cap/live-only filtering on the county breakdown).

### Fixed: the county-by-county chart silently capped at 10 with no indicator, and public county search turned out to be broken underneath

Raised by direct user testing of the new chart. Two related fixes:

1. **Admin chart**: `listingsByCountyTop10()` now returns `{ data: [...top 10], total: N }` instead of a bare top-10 array — the chart still shows 10 bars (stays legible per `choosing-a-form.md`'s series-count guidance) but now says "+N more counties not shown" whenever the real total exceeds what's drawn, so a capped chart never silently reads as the complete picture. Extended `tests/admin-overview.test.js` with a 12-county case asserting the cap and the true total are both correct.
2. **Public search — a real, pre-existing bug found while checking the first issue**: the "browse by county" directory (`COUNTY_DIRECTORY` in `app.js`, reachable from the home page) already listed all 47 counties and their towns as clickable, but `browseLocation()` was a stub — it showed a toast and switched to the Properties page without ever actually filtering. It *looked* like a working 47-county browser and did nothing. Fixed to resolve the clicked name (county or town) to its county and apply the same real filter path the working chip/dropdown filters use; a town click resolves to its parent county since the backend only filters by county. Verified live: clicking "Nairobi" now shows only real Nairobi listings (Kinoo/Kilimani/Westlands), not a toast over an unfiltered grid.
3. Also fixed the separate advanced-filter Location `<select>` (`index.html`), which only ever had 6 hardcoded options (and one of those, "Thika," is a town, not a county) — now lists all 47 real counties, matching the directory.
4. New permanent regression coverage: `tests/e2e/county-filter.spec.js` (county click, town-resolves-to-county click, dropdown option count) — this class of bug (a UI element that looks complete but does nothing) doesn't show up in a unit test, only in a real browser driving the real DOM, which is exactly why this one shipped unnoticed.

This is the *third* instance this session of the same underlying bug shape — a UI or check referencing something that was never actually wired up (the dead `suspended` check, the permanently-unverifiable service providers, and now this). Worth treating as a standing category to audit for, not three unrelated one-offs.

### Added: alert-match email notifications (the 4th instance of that same bug shape, closed)

Analyzed an external project's README (a queue-management platform) for transferable ideas at the user's request. Most of it (WebSocket/STOMP, Redis, multi-tenant "places") didn't map cleanly onto a real-estate marketplace, but its core "notify me when my turn/match comes up" pattern led directly to checking OMARI's own `alerts` feature — and it turned out to be the *fourth* instance this session of a feature that looks complete but was never wired up. `server/routes/alerts.js` has full CRUD (create/list/pause/delete) with real filter criteria and a `notify_via` preference, but grepping the entire backend found zero code anywhere that ever reads the table to check for matches. The UI even had copy explicitly promising "Your alerts are checked every 15 minutes" — a feature description for something that never ran.

- `notifyMatchingAlerts(listing, siteOrigin)` in `admin.js`, triggered from `PATCH /api/admin/listings/:id/status` on a genuine pending/rejected → live transition only (re-saving an already-live listing never re-notifies). Fire-and-forget (`.catch()`, not awaited) so an admin's approve-click doesn't block on N SMTP round trips.
- Matches on transaction type, price range, minimum bedrooms, and county — **deliberately not** `property_type`: verified `POST /api/listings` never actually captures that field (the column exists, nothing sets it), so matching on it would mean anyone who picked a specific type in their alert gets zero notifications forever, which is worse than not filtering on it. Documented as a known, deliberate limitation rather than silently faking full-criteria matching.
- Reuses `server/mailer.js`'s existing `sendMail()` (same one used for password resets) and `server/seo.js`'s `slugifyCounty()` for the listings-page link in the email. No new dependencies.
- Caught and avoided a repeat of this session's own earlier mistake: `alerts.notify_via` is a real Postgres `json` column, so it comes back from a query as an already-parsed array, not a string — checked before writing `JSON.parse()` on it again.
- Also fixed the alert-creation form's own Location dropdown (`al-loc` in `index.html`), which had the exact same 5-option hardcoded gap as the advanced-filter dropdown fixed earlier — now all 47 counties, so the notification pipeline is actually usable platform-wide rather than 4 cities. Updated the "checked every 15 minutes" copy to accurately describe the real (better) behavior: notified the moment a match goes live, not on a delay.
- Verified two ways: 7 new mocked tests (`tests/admin-alert-notifications.test.js` — positive match, paused alert, price-range miss, transaction-type miss, county scoping including the all-Kenya/`null`-location case, no-duplicate-notify on re-save, and the notify_via channel-opt-out case) plus a live run against the real dev database and API (real alert → real pending listing → real admin approval → confirmed 200 response, zero errors, and the underlying rows exactly match what the query needs) to catch anything the mocked tests' synthetic data might have hidden.

### Fixed: "Contact Provider" was a fake toast, and the Providers directory was never wired to real data (the 5th instance of that same bug shape)

Raised directly by the user: "when i want to contact a service provider it displays a message, how do we handle that if i want to contact by whatsapp, email or sms". Investigating turned up two stacked problems, not one — the Services → Providers tab was still rendering a hardcoded `MOCK_PROVIDERS` array (6 fake entries, no phone field) instead of the real, already-existing `GET /api/services/market/providers` endpoint, and the "Contact" button on every provider card just called `T('Connecting to...')`, a toast with no real action behind it at all.

- `server/routes/services_market.js`: `GET /providers` now left-joins `users` for `email`, needed for a real `mailto:` link.
- `contactProvider(p)` (new, `app.js`): opens a real contact-choice modal (`#m-provider-contact`, new in `index.html`) with WhatsApp (`https://wa.me/{254-normalized digits}?text=...`), Call (`tel:+254...`), SMS (`sms:+254...?body=...`), and Email (`mailto:{email}?subject=...&body=...`) links — reusing the same phone-normalization pattern (`replace(/\D/g,'').replace(/^0/,'254')`) already proven elsewhere in this file, not a new convention.
- `renderProviders()`/`loadProviders()` rewritten to fetch and render real provider data with a `PROV_FILTERS` state object (search/skill/top-pro), replacing client-side filtering of the mock array. `MOCK_PROVIDERS` deleted entirely; `bookProvider`/`bookProviderFixed` and two AI-chat-assistant canned-response branches that also referenced it were updated to take the real provider object instead.
- Caught in review, not by a user report: the Call/SMS/Email buttons rendered with default browser underline/link-color styling since `.btn`/`.bg` never set `text-decoration:none` (WhatsApp's green background had masked the same latent CSS gap).
- Verified end-to-end with Playwright against a real seeded, admin-verified provider — confirmed the actual `href` values resolve correctly for all four channels, not just that the modal opens.

### Fixed: no validation existed on phone numbers, and two WhatsApp buttons were silently broken because of it

Raised directly by the user, who noticed the sign-up phone field would accept literally any string. Investigating showed this wasn't just a missing client-side hint — `POST /api/auth/register` only checked phone was *non-empty* for providers, never that it looked like a real phone number, for any role, anywhere. That matters because the stored value later feeds M-Pesa STK push (`server/routes/mpesa.js`) and every WhatsApp/SMS contact link in the app — a garbage phone doesn't fail loudly at signup, it fails confusingly, far downstream, at payment or contact time.

- New `server/phone.js`: `normalizeKenyanPhone()` (turns `0712 345 678` / `+254712345678` / bare `712345678` into `254712345678`) and `isValidKenyanPhone()`. Single source of truth server-side, imported by `auth.js` (registration — optional for buyers, required+validated for providers/agents/landlords who give one), `services_market.js` (provider-profile creation, the phone the real Contact-provider WhatsApp/Call/SMS links are built from), and `mpesa.js` (replacing its own inline duplicate of the same normalize logic).
- Registration now also enforces the same 8-character password minimum `reset-password` already had — it was the weaker gate on the thing that matters more.
- While consolidating, found the *same* normalize logic independently copy-pasted at 6 call sites in `app.js`. Two of them (a landlord's tenant WhatsApp button in `ldpRenderTenants`, and the agent CRM lead-follow-up button `waLeadChat`) had drifted to skip the `0`→`254` swap entirely — real, currently-broken WhatsApp links for anyone with a local-format number, not a hypothetical risk. Consolidated all 6 into one client-side `normalizeKenyanPhone()` helper (necessarily a second implementation from the server one — different runtime, no shared-module path between this Express backend and Vite frontend today), fixing both drifted call sites as a direct consequence rather than a separate patch.
- New `tests/phone.test.js` (21 pure unit tests on the helper) plus new registration/provider-registration validation tests in `tests/auth.test.js` and `tests/services-market-authorization.test.js`.

### Fixed: a stuck Google Sign-In popup, and no way to see or hide a typed password

Two more issues raised directly by the user while testing the live site.

- **Stuck Google popup**: "Continue with Google" could open a blank `accounts.google.com` window and never resolve — confirmed via the browser console as `[GSI_LOGGER]: The given origin is not allowed for the given client ID`, a Google Cloud Console OAuth-client configuration issue, not something fixable from this codebase (the popup is a separate, cross-origin window this app never opens directly and has no handle on). The achievable fix is a visible escape hatch on our own page: `window.addEventListener('blur', ...)` arms an 8-second timer while the sign-in page is open; if focus hasn't returned by then, a persistent on-page hint (not a toast — the user's attention is on the other window, they wouldn't see a toast) points at the email/password fields instead.
- **No password visibility toggle**: none of the four password fields (sign-in, sign-up, reset ×2) had one. New `togglePasswordVisibility()` + a `.pw-wrap`/`.pw-eye` CSS pattern, applied consistently to all four rather than just the one the user pointed at.

### Full verification snapshot for this update

```text
Vitest: 21 test files passed, 172 tests passed
Playwright: 8 of 8 e2e tests passed
Vite production build: passed
```

---

**Maintenance note (added later, not part of the narrative above):** this file stopped being updated after the Google Sign-In/password-toggle fix above. Everything shipped since — the rebrand, real notifications, the double-entry payment ledger and M-Pesa B2C payouts, listing verification, admin analytics, session/rate-limit hardening, a full mobile UI sweep, the Swiper photo gallery, Provider Dashboard fixes, the logo update, and a live GPS provider-tracking map — is real and current, but its record now lives in `README.md`'s numbered "Suggested next milestones" list (the master index) and the "Document Update" sections appended to `OMARI_Project_Overview.docx` and `OMARI_Functionality_Test_Report.docx` (the detailed narrative, in the same spirit as the entries above). Treat this file as a historical record of Phase 1 up to that point, not the current source of truth for what has shipped since.
