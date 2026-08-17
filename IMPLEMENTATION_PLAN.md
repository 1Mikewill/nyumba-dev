# Nyumba Remediation Plan

This plan addresses the findings in priority order: first preventing unauthorized data changes and script injection, then protecting persistent data, then reducing delivery risk through clearer module boundaries and operational controls.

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
| Safe rendering migration | **In progress** | New `src/js/rendering.js` (`escapeHtml`, `safeAssetUrl`, `safeInteger`, `escapeInlineHandlerValue`) is in place and unit-tested (`tests/rendering.test.js`). Wired into `src/js/app.js` (`realPropCard`, `renderAgentCard`, `OAgent`, recently-viewed chips — 16 call sites) and into `admin-dashboard.js` (14 sites), `provider-dashboard.js` (5 sites), `user-dashboard.js` (4 sites). **Not yet migrated**: `agent-dashboard.js` and `landlord-dashboard.js` (zero `escapeHtml` usage so far), and the remaining ~96 of `app.js`'s 112 `innerHTML` sites outside the four functions above. Next step is extending the same pattern to those remaining surfaces, prioritizing anything rendering agent/landlord/tenant-entered text. |
| CSP-compatible event migration | Pending | `escapeInlineHandlerValue` exists in `rendering.js` for this purpose but isn't called anywhere yet — inline `onclick="fn(...)"` handlers are still the norm throughout `index.html` and the rendered templates above. Replace with delegated `addEventListener` handlers on the migrated surfaces first, then introduce a report-only CSP. |
| Mutating-route authorization audit | Pending | Marketplace job-status (above) is the one route audited and fixed so far. Every other POST/PUT/PATCH/DELETE route still needs the same authentication/ownership/role/cross-tenant pass. |
| Account suspension enforcement | Removed | A login/Google-sign-in check against `user.suspended` was added without the schema column or any admin route to set it, making it permanently dead code. Removed rather than left half-wired; revisit as a properly scoped feature (migration + admin route + UI) if account moderation is actually needed. |

**Exit criteria:** No known cross-tenant mutation paths, customer/provider/admin policies are documented and tested, and the first user-data render surfaces are safe under a report-only CSP.

**Note on working-tree state:** only the agent CRM fix is committed and pushed (`9748831`). The marketplace fix and the rendering-escaping work are present in the working tree — confirm they're intentionally still local before assuming they've shipped.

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

### Completed, not yet committed: marketplace job-status authorization

The `PATCH /api/services/market/bookings/:id/status` endpoint now:

- Requires a matching customer, assigned provider, or admin—not merely any authenticated user.
- Allows a customer to cancel only a pending/confirmed request; providers control fulfilment transitions; admins retain operational override.
- Rejects terminal-state/repeated transitions with `409 Conflict`.
- Restricts `final_amount` updates to the provider/admin and validates that it is non-negative.
- Uses a row lock and a database transaction, preventing a duplicate completion from double-incrementing `jobs_completed`.

Regression coverage lives in `tests/services-market-authorization.test.js`.

### In progress, not yet committed: output escaping for the highest-exposure render surfaces

New `src/js/rendering.js` provides `escapeHtml`, `safeAssetUrl` (rejects `javascript:`/`data:`/protocol-relative image URLs), `safeInteger` (validates numeric IDs before they're interpolated into an `onclick` string), and `escapeInlineHandlerValue` (prepared for, but not yet used in, the CSP migration below). Applied so far to `realPropCard`, `renderAgentCard`, `OAgent`, and the recently-viewed chip renderer in `app.js`, plus the admin/provider/user dashboard modules — 39 call sites total. `agent-dashboard.js` and `landlord-dashboard.js` are not yet touched. Unit coverage in `tests/rendering.test.js`.

### Full verification snapshot for this update

```text
Vitest: 12 test files passed, 82 tests passed
Vite production build: passed
```
