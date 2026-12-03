# OMARI

OMARI is a Kenyan real-estate platform that combines property discovery and listing management with short-stay bookings, M-Pesa payments, agent CRM, landlord operations, and a local-services marketplace. It is a Vite single-page application (SPA) backed by an Express REST API and PostgreSQL.

## Contents

- [System overview](#system-overview)
- [Architecture](#architecture)
- [Technology stack](#technology-stack)
- [Directory structure](#directory-structure)
- [Modules and interfaces](#modules-and-interfaces)
- [Data model](#data-model)
- [Security and operational behavior](#security-and-operational-behavior)
- [Architecture review](#architecture-review)
- [Getting started](#getting-started)
- [Testing and deployment](#testing-and-deployment)

## System overview

The product supports six principal user roles:

| Role | Primary capabilities |
| --- | --- |
| Buyer | Search listings, save and revisit properties, create alerts and property requests, book/view properties, and make payments. |
| Agent | Create and manage listings, maintain a CRM pipeline, schedule viewings, track commissions, and submit an EARB licence for review. |
| Landlord | Manage owned listings, tenants, rent records, maintenance work, documents, and landlord reporting. |
| Host | Manage stay listings and host bookings. |
| Service provider | Maintain a marketplace profile and review assigned service jobs. |
| Admin | View a platform-wide metrics overview; moderate listing publication, agent-licence verification, and service-provider verification; oversee bookings and M-Pesa transactions across every user; approve/reject M-Pesa B2C payouts and verify agent commissions against the real ledger; review a read-only ledger reconciliation view; search/manage user accounts, change roles, and suspend/reactivate access; review an audit log of every admin action taken. Every list-style tab (bookings, payments, listings, licences, verifications, providers, commissions, payouts, ledger, users, audit log) shares one numbered-table + summary-card + volume/status/revenue-analytics pattern rather than eleven bespoke views. |

Key domain capabilities include:

- Public property listing discovery by transaction type, county, price, bedrooms, featured status, and text search.
- Local email/password authentication, Google ID-token sign-in, password reset, JWT sessions, and role-based authorization.
- Listing submission, moderation, Cloudinary-backed photo uploads, agent detail pages, and user engagement features.
- Purchase/rental/stay booking workflows with Safaricom Daraja M-Pesa STK Push initiation, callback handling, and status polling.
- Agent CRM, services marketplace, extended-stay/corporate features, landlord tenancy/rent/document workflows, and SEO sitemap/robots/meta handling.
- A real, Uber/Bolt-style double-entry payment ledger: every booking, service job, rent payment, and landlord subscription charge posts a balanced ledger transaction (not just a status flip), held funds release on their real trigger event (check-in, job completion, or a fixed window), and agents/landlords/providers can withdraw a real available balance via M-Pesa B2C payouts (shipped behind a disabled feature flag pending a live Safaricom Initiator credential).

## Architecture

### Architectural style

The backend follows a **modular Express monolith**. `server/index.js` composes cross-cutting middleware and mounts routers by business domain. Each router currently owns HTTP handling, input checks, business logic, and direct Knex queries.

The frontend is a **vanilla JavaScript SPA**. It uses Vite for development and bundling, native ES modules for a small number of extracted modules, browser `fetch` calls for API access, and direct DOM rendering. The application shell and most markup are in `index.html`; `src/js/app.js` owns a large amount of application state, rendering, routing, and event handling.

```text
Browser
  └─ Vite SPA (index.html + src/js/main.js)
       ├─ src/js/app.js: page orchestration, UI state, fetch calls
       ├─ src/js/pages/*: role dashboard renderers
       └─ Google Maps (optional dynamic script)
                │ /api/*
                ▼
Express API (server/index.js)
  ├─ security, CORS, JSON parsing, rate limiting
  ├─ domain routers (server/routes/*)
  ├─ JWT/role middleware
  ├─ SEO shell/meta injection in production
  └─ Knex data access
                │
                ▼
PostgreSQL              External services
                         ├─ Cloudinary (listing images)
                         ├─ Safaricom Daraja (M-Pesa)
                         ├─ Google Identity / Maps
                         └─ SMTP (password-reset email)
```

### Request lifecycle

1. In development, Vite serves the SPA on port `5173` and proxies `/api` to Express on port `3001`.
2. Express applies Helmet, CORS, parsers, and scoped rate limits, then dispatches a request to a feature router.
3. Protected routes run `requireAuth`; role-specific routes additionally run `requireRole`.
4. Routers use the shared Knex instance from `server/db.js` to query PostgreSQL and return JSON.
5. In production, Express serves `dist/`, injects URL-specific SEO metadata into the SPA HTML shell, and provides a client-side routing fallback.

### Conformance assessment

The backend has a good **module-per-domain** boundary and centralized platform concerns, but it is not Clean Architecture or MVC in the strict sense: routes are controller, service, and repository layers combined. The frontend has a modest modular start (`routing.js` and role dashboard modules), but it is mainly a script-oriented SPA rather than a component architecture.

## Technology stack

| Area | Technology |
| --- | --- |
| Runtime | Node.js 20+ with native ES modules; CI uses Node 24 |
| Frontend | Vanilla JavaScript, HTML, CSS, Vite 5 |
| Photo gallery | Swiper 11 (CDN, pinned version) — touch drag, pinch/double-tap zoom, and a synced thumbnail strip for the real-listing photo tour |
| Live tracking | Socket.IO 4 (server package + CDN client, versions pinned to match) — real-time GPS position streaming for the provider tracking map |
| Backend | Express 4 |
| Database | PostgreSQL via Knex 3 and `pg` |
| Authentication | JWT (`jsonwebtoken`), bcryptjs, Google ID-token verification |
| Payments | Safaricom Daraja API through Axios |
| Storage | Cloudinary with Multer upload handling |
| Email | Nodemailer / SMTP |
| Security | Helmet, CORS, express-rate-limit |
| Unit/integration tests | Vitest, Supertest |
| Browser tests | Playwright |
| Deployment | Render blueprint (`render.yaml`) |

## Directory structure

```text
omari/
├── index.html                     # SPA shell and the majority of static page/modal markup
├── package.json                   # Node metadata, scripts, dependencies, and Node version requirement
├── vite.config.js                 # Vite dev server, /api proxy, build output, and VITE_ env prefix
├── vitest.config.js               # Node-based Vitest configuration and sequential test execution
├── playwright.config.js           # Browser-test server and Playwright settings
├── render.yaml                    # Render build, health check, and production environment definition
├── .env.example                   # Safe template for local/server and Vite environment variables
├── nodemon.json                   # Scopes the dev API's file watcher to server/ only (avoids restart loops from vite/Playwright output)
├── docs/ROADMAP.md                     # Project delivery history, scope decisions, and known follow-up work
├── server/
│   ├── index.js                   # Express composition root, production static serving, health/SEO endpoints
│   ├── db.js                      # Knex setup plus bootstrap schema creation/evolution routines
│   ├── mailer.js                  # SMTP-configured mail sender with a safe logging fallback
│   ├── seo.js                     # SEO metadata, sitemap, robots.txt, and HTML metadata injection helpers
│   ├── ledger.js                  # Double-entry posting engine: postLedgerTransaction, hold/release, reversal
│   ├── mpesaAuth.js               # Shared Safaricom Daraja OAuth token logic used by both STK and B2C
│   ├── mpesaB2C.js                # M-Pesa B2C payout initiation (Business-to-Customer, real payouts out)
│   ├── data/
│   │   └── counties.js            # Canonical list of Kenyan counties used in SEO sitemap generation
│   ├── middleware/
│   │   └── auth.js                # JWT verification, token-version revocation, and role authorization
│   └── routes/
│       ├── auth.js                # Registration, login, Google sign-in, password reset, and profile routes
│       ├── listings.js            # Listing discovery, ownership-managed CRUD, and Cloudinary photo uploads
│       ├── agents.js              # Public agent browsing/details and agent-profile creation
│       ├── bookings.js            # Customer property/stay booking records and cancellation
│       ├── mpesa.js               # STK Push (all payment types), provider callback, ledger posting on success
│       ├── payouts.js             # Balance lookup, debit-first payout requests, B2C result/timeout callbacks
│       ├── crm.js                 # Agent leads, viewings, commission submission, licences, and market data
│       ├── landlord.js            # Landlord tenants, rent, documents, subscription self-serve, and overview operations
│       ├── services_market.js     # Provider profiles, marketplace jobs, reviews, categories, and metrics
│       ├── stays_ext.js           # Extended-stay listings, corporate accounts, destinations, and host reporting
│       ├── admin/                 # Listing/licence/verification/provider moderation, payouts, commissions, ledger, users, audit
│       └── ...                    # Alerts, enquiries, messages, maintenance, saved/recent views, and requests
├── src/
│   ├── css/
│   │   └── main.css               # Global responsive styling and page/component styles
│   └── js/
│       ├── main.js                # Vite entry point; boots app.js
│       ├── maps-loader.js         # Lazy Google Maps script loader
│       ├── app.js                 # Main SPA controller, DOM renderers, client state, and API integration
│       ├── routing.js             # Pure URL/path conversion helpers used by the SPA and tests
│       ├── rendering.js           # HTML-escaping/URL-allowlist helpers; partially migrated into app.js and 3 of 5 dashboards
│       └── pages/
│           ├── user-dashboard.js      # Buyer dashboard rendering and recommended listings
│           ├── agent-dashboard.js     # Agent dashboard rendering
│           ├── landlord-dashboard.js  # Landlord dashboard rendering
│           ├── host-dashboard.js      # Host dashboard rendering
│           ├── provider-dashboard.js  # Service-provider dashboard rendering
│           └── admin-dashboard.js     # Admin listing/licence moderation dashboard
├── tests/
│   ├── helpers/                   # Test database, auth token, and Express-app helpers
│   ├── e2e/                       # Playwright browser smoke scenarios
│   └── *.test.js                  # API, middleware, authorization, SEO, routing, and payment tests
└── data/uploads/                  # Runtime document and verification uploads; ignored by Git
```

`node_modules/` and `dist/` are generated dependencies/build output and are intentionally ignored. `.env` is ignored and must never be committed. Runtime uploads include private documents: keep the app checkout and `data/uploads/` outside any public web-server document root, and back them up separately from the database.

## Modules and interfaces

### Application entry points

| Module | Inputs | Outputs / responsibility |
| --- | --- | --- |
| `src/js/main.js` | Browser environment | Boots `app.js`. |
| `src/js/maps-loader.js` | Vite `VITE_GOOGLE_MAPS_KEY` | Loads Google Maps lazily when a map feature needs it. |
| `src/js/app.js` | DOM, browser history/storage, route parameters, REST responses | Owns SPA navigation, authentication restoration, listing/booking interactions, client-side page metadata, and most UI rendering. |
| `server/index.js` | Environment, incoming HTTP requests, compiled `dist/` in production | Builds the Express app, applies middleware, mounts APIs, provides health/SEO endpoints, and starts the server only when executed directly. |
| `server/db.js` | `DATABASE_URL` | Exports shared `db` (Knex) and `initDB()` / `initExtendedDB()` schema-bootstrap functions. |

### Reusable frontend modules

| Module | Public interface | Role |
| --- | --- | --- |
| `src/js/routing.js` | `slugifyCounty(name)`, `unslugifyCounty(slug)`, `pageToPath(id)`, `pathToRoute(pathname)` | Pure routing transformations; isolated from DOM side effects and directly unit tested. |
| `src/js/rendering.js` | `escapeHtml(value)`, `safeAssetUrl(value)`, `safeInteger(value)`, `escapeInlineHandlerValue(value)` | Output-encoding helpers for building HTML strings from API/stored data. Wired into `app.js`'s highest-traffic card renderers and the admin/provider/user dashboards (39 call sites); `agent-dashboard.js`, `landlord-dashboard.js`, and most of `app.js`'s other `innerHTML` sites are not yet migrated — see `docs/IMPLEMENTATION_PLAN.md`. |
| `src/js/pages/*.js` | `render*DashboardPage()` functions | Encapsulate dashboard markup and associated data loading for each user role. |
| `server/seo.js` | `metaForPath`, `injectMeta`, `buildSitemapXml`, `buildRobotsTxt` | Generates path-aware metadata and crawl artifacts without needing a browser render. |
| `server/middleware/auth.js` | `requireAuth`, `requireRole(...roles)` | Verifies HS256 JWTs, checks current token versions in the database, exposes `req.user`, and enforces role membership. |

### API modules

Every protected endpoint expects `Authorization: Bearer <jwt>`. Successful endpoints return JSON; failures generally return `{ "error": "..." }` with an appropriate HTTP status.

| Router / base path | Main operations | Inputs and outputs |
| --- | --- | --- |
| `/api/auth` | Register, login, Google sign-in, password reset, current profile | Credentials/profile payloads in; JWT plus safe user profile or status message out. |
| `/api/listings` | Browse, read, create, update, delete, upload photos, list own records, submit/read an ownership-verification document | Query filters (`type`, `county`, price, beds, text, pagination) or listing JSON/multipart photos/verification document in; listing records and metadata out. Creation is restricted to agent, landlord, host, or admin roles; verification submission requires listing ownership or admin. |
| `/api/agents` | Browse verified agents, view details/listings, create agent profile | Public filters/detail requests or authenticated profile payloads in; agent objects out. |
| `/api/bookings` | List own bookings, create booking, cancel booking | Authenticated booking details in; booking reference/status records out. |
| `/api/mpesa` | Start STK (bookings, service jobs, rent, landlord subscription), receive callback, read/query transaction status | Phone/payment/source-record information or Daraja callback in; checkout IDs, payment state, and a posted ledger transaction on success out. |
| `/api/payouts` | Read own ledger balance, request a payout, B2C result/timeout callbacks | Authenticated withdrawal requests in; a debit-first reserved payout (auto-fired below KES 10,000, queued for admin approval at/above it) out. Destination phone is always the caller's own verified number, never client-supplied. |
| `/api/alerts`, `/api/saved-properties`, `/api/recently-viewed`, `/api/requests` | Buyer engagement and persistence. Approving a listing (`/api/admin`) now emails every matching active alert. | Alert/listing/request payloads in; user-specific records or public open requests out. |
| `/api/enquiries`, `/api/messages`, `/api/maintenance` | Property contact, communication, and maintenance workflows | Contact/message/maintenance payloads in; created or updated record acknowledgements out. |
| `/api/crm` | Leads, pipeline, viewings, commission submission (verification now happens only via `/api/admin/commissions/:id/status`, not agent self-service), licence, performance, market information | Agent/admin-authenticated CRM fields in; owned CRM records, aggregates, and matches out. |
| `/api/services/market` | Provider profiles (now including `email`, for real contact links), service jobs, reviews, categories, marketplace metrics | Provider/job/review payloads in; provider, booking, category, and aggregate data out. |
| `/api/stays/ext` | Stay attributes, pricing suggestion, corporate users, destinations, tax/host reporting | Stay listing/corporate data and query filters in; extended stay records and report data out. |
| `/api/landlord` | Landlord overview, tenants, rent generation/payment, documents | Landlord-authenticated management operations and upload data in; owner-scoped records/files out. |
| `/api/tenant-invites`, `/api/my-tenancy` | Tenant account linking and shared documents | Email invitation requires acceptance by an account with the invited email; document access requires an explicit landlord share. |
| `/api/admin` | Platform overview metrics; listing (now including fraud/plausibility flags on the pending queue), EARB licence, listing-ownership-verification, and service-provider moderation; read-only booking/M-Pesa oversight; commission verification (posts a real ledger credit); payout approval/rejection; read-only ledger accounts/transactions/reconciliation; landlord subscription activation; user search/role-change/suspend; audit log | Admin-only status decisions or user-management actions in; every list route returns `{ total, data, summary }` — `summary` is a shared aggregation (status/category breakdowns, a realized-revenue total where relevant, and a zero-filled 30-day trend) computed server-side so the dashboard never has to derive it client-side. |

### Supporting HTTP endpoints

- `GET /api/health` checks PostgreSQL and returns service identity, environment, version, timestamp and `database: "ok"` on success; it returns HTTP 503 with `database: "unreachable"` if the check fails.
- `GET /sitemap.xml` returns SEO URLs for static/listing discovery pages and county variations.
- `GET /robots.txt` returns crawler guidance and sitemap discovery.

## Data model

PostgreSQL is the system of record. `initDB()` creates the core account, listing, booking, communication, alert, request, maintenance, and M-Pesa tables. `initExtendedDB()` adds the following domain groups:

| Group | Principal tables |
| --- | --- |
| Identity and profile | `users`, `agents`, `password_resets` |
| Platform administration | `admin_audit_log` |
| Real estate | `listings`, `bookings`, `enquiries`, `saved_properties`, `recently_viewed`, `alerts`, `requests` |
| Payments | `mpesa_transactions` (now source-polymorphic via `source_table`/`source_id`, not booking-only), `ledger_accounts`, `ledger_transactions`, `ledger_entries`, `payout_requests`, `landlord_subscriptions`, `landlord_subscription_charges` |
| Communication and operations | `messages`, `maintenance`, `tenants`, `rent_payments`, `documents` |
| Agent CRM | `leads`, `client_preferences`, `viewings`, `commissions`, `agent_licences`, `market_data` |
| Marketplace | `service_providers`, `service_bookings` |
| Stays | `stays_listings`, `corporate_accounts` |

Most entity ownership is represented by integer ID columns, such as `listings.agent_id`, `bookings.user_id`, and `service_bookings.customer_id`. JSON columns are used for variable-length fields such as listing photos/features and provider skills.

## Security and operational behavior

Implemented controls include:

- Password hashing with bcrypt (work factor 12), short-lived password-reset tokens stored as hashes, and generic reset responses that avoid account enumeration.
- HS256 JWT verification with an explicit algorithm allowlist. A per-user `token_version` check supports immediate invalidation after a password reset.
- `requireAuth` and role guards on most ownership-sensitive routes, with explicit ownership checks in listing and landlord operations.
- Helmet, production fail-closed CORS requiring `ALLOWED_ORIGIN`, proxy awareness, and route-class-specific rate limits. The strict, brute-force-oriented limiter is scoped to only the credential-sensitive auth routes (register, login, forgot/reset-password, Google sign-in) — a signed-in user's own routine `GET /api/auth/me` session checks fall under the general, much higher API-wide limit instead, after a real incident where legitimate traffic volume could throttle a real user's own session.
- 10 MB per-file in-memory listing upload limit, Cloudinary remote storage, and restricted MIME checking for landlord documents.
- M-Pesa charges (bookings, service jobs, rent, landlord subscription) are always derived from the stored source record's own amount column rather than accepting the browser-supplied amount.
- Payout requests reserve funds atomically (row-locked debit before Safaricom is ever called), always resolve `destination_phone` server-side from the caller's own verified number, and require admin approval at or above KES 10,000; any failure reverses the ledger debit rather than leaving funds in limbo.
- Client session restoration (`restoreSession()`) distinguishes a genuine 401/403 (immediate logout) from a transient failure such as a 429 or dropped network request (retried twice before giving up), so a brief server hiccup no longer signs a real user out.
- Production error handling intentionally exits after uncaught exceptions/rejections so a process manager can restart from a known state.

## Architecture review

The assessment below is a historical review, not a current security audit or an inventory of uncommitted changes. Verify each finding against the current branch before acting on it.

### What is working well

- **Clear backend feature boundaries.** Router files align with business domains and make the API discoverable without a framework-heavy abstraction.
- **Centralized cross-cutting concerns.** Security middleware, CORS, rate limits, database access, production static serving, and SEO are composed in one understandable entry point.
- **Pragmatic testability improvements.** The Express app is exported without binding a port, routing helpers are pure functions, and tests use a separately configured database.
- **Good payment safeguards in the tested path.** M-Pesa callback replay handling and server-side amount derivation are explicitly covered by tests.
- **Deployment is reproducible.** `render.yaml`, `.env.example`, build/start scripts, and a health endpoint define a workable production path.

### Key debt and bottlenecks

| Priority | Finding | Impact | Recommended direction |
| --- | --- | --- | --- |
| Critical | `src/js/app.js` is ~347 KB of mixed rendering, state, routing, API, and event logic; `index.html` is also ~132 KB and uses many inline `onclick` handlers. | Changes have a broad regression surface, weak encapsulation, and prevent a strong CSP. | Split by feature into ES modules; use `addEventListener`, a small state/API layer, and components/templates. Migrate incrementally starting with listing, booking, and auth flows. |
| High | Route handlers call Knex directly and mix validation, business rules, authorization, and persistence. | Logic is duplicated/harder to test; multi-write workflows are easy to make inconsistent. | Introduce feature services and repositories; keep routers thin and put shared validation schemas at the boundary. |
| ~~High~~ Fixed, not yet committed | `/api/services/market/bookings/:id/status` only requires authentication; it does not verify that the caller owns the booking, is the assigned provider, or is an admin. It also increments `jobs_completed` each time a completed state is submitted. | Any signed-in user can alter another service job and skew provider metrics. | Fixed: customer/provider/admin authorization, an explicit status-transition table, `final_amount` validation, and a row-locked transaction are now in place. Regression coverage in `tests/services-market-authorization.test.js`. |
| High — partially addressed (uncommitted) | User/API data is interpolated into `innerHTML` without evident output encoding (for example, listing title, town, agent name, and photo URL in `realPropCard`). | Stored data can become an XSS vector. | `src/js/rendering.js` now provides `escapeHtml`/`safeAssetUrl`/`safeInteger` and they're applied to `app.js`'s real-listing/agent card renderers and the admin/provider/user dashboards. **Still open**: `agent-dashboard.js`, `landlord-dashboard.js`, and roughly 96 of `app.js`'s 112 `innerHTML` sites remain unescaped. A restrictive CSP still requires removing inline `onclick` handlers first, which hasn't started. |
| High | Schema evolution occurs at application startup via `hasTable`/`alterTable`; relationships mostly lack database foreign keys and query-supporting indexes. | No migration history/rollback path; concurrent deploys and data integrity/performance risks grow with scale. | Move to versioned Knex migrations, add foreign keys/check constraints, and index common ownership/filter/order fields. |
| Medium | Input validation is largely per-route manual checks; several query `limit`/numeric inputs are directly converted with `Number()` and not bounded centrally. | Invalid, excessive, or semantically inconsistent input can reach database/business logic. | Use a schema validator (e.g. Zod/Joi/express-validator), define pagination caps/defaults, enums, date/amount/phone validation, and a consistent error contract. |
| Medium — mostly addressed | Payment callback and transaction state updates were multi-statement operations rather than a single database transaction. | A partial DB failure could leave payment and booking state out of sync. | Addressed for the money-moving path: `server/ledger.js`'s `postLedgerTransaction` wraps every posting (booking/service/rent/subscription payment, commission verification, payout request/approval/rejection) in `db.transaction`, is idempotent against a retried webhook via a `(source_table, source_id, type)` uniqueness constraint, and locks affected accounts in a stable order to avoid deadlocks. Several M-Pesa/B2C callback routes remain public by design (Safaricom can't authenticate as an app user) but only ever act on a matching `pending`/`processing` record, closing the replay/forgery surface. |
| Medium | The frontend still contains mock data and parallel mock/real flows documented in `docs/ROADMAP.md`. | Users can encounter inconsistent behavior and legacy code keeps the app difficult to reason about. | Assign an owner and removal milestone per mock flow; migrate each UI surface to a shared real-data component/API client. |
| Medium | CSS is one global ~92 KB stylesheet and browser auth state is token storage in `localStorage`. | Styles are harder to isolate; an XSS issue can expose bearer tokens. | Split styles by feature/tokens and, when the threat model warrants it, move sessions to secure HttpOnly cookies with CSRF protection. |

### Separation of concerns and reuse

Backend reuse is strongest in the auth middleware, Knex connection, mail helper, SEO helpers, and shared route composition. The isolated routing and dashboard modules show the right frontend direction. Reuse remains limited because most UI feature logic lives in one file and routers are coupled directly to both HTTP and SQL. The most valuable first refactoring seam is a shared frontend API client plus feature modules, followed by backend service functions for listings, bookings/payments, and marketplace jobs.

## Getting started

### Prerequisites

- Node.js **20 or later** (CI uses Node 24 and npm 11)
- npm
- A reachable PostgreSQL instance and the ability to create a separate test database
- Optional: Cloudinary, Safaricom Daraja, Google Identity/Maps, and SMTP credentials for their respective features

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment variables

If no local `.env` exists, create one from `.env.example` and fill in your own values. Do not overwrite, move, or delete an existing `.env` or other settings file. Ask the owner for missing settings rather than copying secrets from another worktree.

At minimum, configure the following values in `.env`:

```dotenv
DATABASE_URL=postgresql://user:password@host:5432/omari
TEST_DATABASE_URL=postgresql://user:password@host:5432/omari_test
JWT_SECRET=use-a-long-random-production-secret
ALLOWED_ORIGIN=http://localhost:5173
```

The server refuses to start without `DATABASE_URL`. Local Vitest and Playwright runs require `TEST_DATABASE_URL`; configure it to point to a separate disposable database, never development or production. The presence check does not prove that the configured URL is safe. Tests can mutate data and Vitest can truncate tables. Tables are created/evolved when the backend is started.

Add optional feature credentials as needed:

- `VITE_GOOGLE_MAPS_KEY` and `VITE_GOOGLE_CLIENT_ID` for browser integrations.
- `GOOGLE_CLIENT_ID` for server-side Google token verification.
- `CLOUDINARY_*` for listing photo uploads.
- `MPESA_*` for STK Push and callback/query operations.
- `SMTP_*` for sending reset emails; when absent, reset mail is logged instead.

SMTP retries once only for a confirmed initial connection timeout. Other
connection failures are surfaced without an automatic resend because the
server may already have accepted the message.

Never commit `.env`, credentials, or runtime uploads.

### 3. Run locally

Start the frontend and backend together:

```bash
npm run dev
```

- SPA: `http://localhost:5173`
- API: `http://localhost:3001`
- Health check: `http://localhost:3001/api/health`

Run an individual service when needed:

```bash
npm run dev:frontend
npm run dev:backend
```

### 4. Build and run production mode

```bash
npm run build
npm start
```

`npm run build` emits the browser bundle to `dist/`. With `NODE_ENV=production`, Express serves those assets and injects request-specific SEO tags into the SPA shell.

`npm start` uses POSIX-style environment assignments and is intended for a POSIX shell. For Windows PowerShell production-mode checks, set `$env:NODE_ENV = 'production'` and `$env:NODE_OPTIONS = '--import=./server/instrument.js'` in the same shell before running `node server/index.js`; those settings apply to that shell until changed.

On Windows machines whose PowerShell execution policy blocks `npm.ps1`, use the command wrapper instead:

```powershell
npm.cmd run dev
npm.cmd run build
npm.cmd test
```

For a process manager that loads the startup file as a module rather than
running `server/index.js` directly, use `server/start.js` as the entrypoint.
It explicitly starts the app; importing `server/index.js` for tests continues
to export `app` without starting a listener. Confirm the host supports ES
modules, then verify the app and `/api/health` before a production cutover.

### 5. Test

Run API, middleware, routing, SEO, and integration tests:

```bash
npm test
```

Run browser end-to-end tests (the Playwright configuration starts/reuses the development server):

```bash
npm run test:e2e
```

Before a full suite, build, or live browser check, inspect available memory; if it is below about 1.5 GB, close user-owned applications before proceeding. Run Vitest and Playwright serially. Local Playwright uses `TEST_DATABASE_URL` for its workers and spawned backend, but can reuse existing servers on ports 3001 and 5173: confirm any existing backend is using the disposable test database before testing, or stop it only with its owner's permission. Never use database-wiping helpers in one-off scripts.

The live tracking map regression test requires `VITE_GOOGLE_MAPS_KEY` in the
test environment before the frontend starts; without it, that test explicitly
skips. A run with a skip does not verify the real Maps integration.

Some browser tests initiate real Safaricom sandbox STK requests. Do not run
those without explicit authorization and suitable sandbox credentials. For
the current suite, a run that excludes them can use:

```bash
npx playwright test --grep-invert "real service booking lifecycle|an unpaid rent booking appears"
```

Report the exclusions and Maps skip separately from passing results. A failed
run followed by passing batches is not an uninterrupted full-suite pass.

## Testing and deployment

The repository includes Vitest/Supertest coverage for authentication (including registration phone/password-length validation), authorization, listing ownership (including ownership-verification document submission and admin-only file access), alerts/saved/recent/request CRUD, M-Pesa flow safeguards, SEO helpers, routing, admin licence transactions, agent onboarding/CRM access, marketplace booking authorization (including provider-registration phone validation), output-escaping helpers, admin user management (search/role-change/suspend, including live token-revocation behavior), platform overview aggregates, service-provider verification, read-only booking/M-Pesa oversight, the admin audit log, alert-match email notifications, listing fraud/plausibility flags (price outliers and cross-agent duplicate detection), the listing ownership-verification approval transaction, the Kenyan phone normalize/validate helper, dashboard behavior, the ledger posting engine (balanced-entry enforcement, idempotent posting, hold/release transitions, reversal-nets-to-zero), landlord subscription billing, and payout requests (including the `PAYOUTS_ENABLED` kill switch). Playwright covers a persisted saved-property browser smoke test, dashboard route-gating (unauthenticated/wrong-role redirects, and confirming a legitimate admin hard-refreshing the URL directly still gets in), county filtering (directory clicks and the advanced-filter dropdown actually filter, not just navigate), a session-data-leak regression (cached landlord/CRM data is cleared on sign-out so it can't be read by the next person on a shared tab), session-restore resilience (a transient failure retries; a suspended account logs out immediately), real ledger balance/withdraw UI across every earning dashboard, a full real-service-booking lifecycle against a real Safaricom sandbox STK push, the real Privacy Policy/Terms of Service modals, and three further live-found QA fixes (a role-gate race, a duplicate photo-upload listener, and Map Search's dead action button).

Test counts and results are specific to a run and branch; run the suites and report their actual results rather than treating an old snapshot as current.

`render.yaml` defines the Render build, start command, health check, and environment variables; it does not prove which host currently serves the domain. For a different host, confirm the active deployment and domain routing with the provider. Build with the necessary `VITE_` browser values available at build time, provide server secrets through the host's runtime environment, and verify both `/api/health` and the real user journeys before cutover. Keep the existing deployment and backups until the replacement is verified. See [Domain, DNS & Email](docs/domain-dns-email.md).

Changes are developed on a feature/fix branch from `staging`, tested locally, and handed off for independent review. Merge into `staging` only with the user's approval; promote `staging` to `main` deliberately, not as a routine push. See [CLAUDE.md](CLAUDE.md) for the complete workflow and database/process safety rules.

### Documentation and historical reports

- [Onboarding](docs/ONBOARDING.md) and this README explain the repository's working conventions and local setup.
- [Product roadmap](docs/ROADMAP.md), [remediation plan](docs/IMPLEMENTATION_PLAN.md), [ops-board roadmap](docs/omari-ops-dashboard-roadmap.md), [multi-unit design](docs/plans/multi-unit-type-buildings.md), and the [old test checklist](docs/nyumba-test-checklist.md) retain historical decisions and results; they are not live status reports.
- The Word documents under `docs/` are dated reports and architecture snapshots. The P0 and P1 reports include later resolution sections, and the functionality report and project overview explicitly say they stopped being updated. Do not treat their original findings or test counts as current without verification.

## Historical milestones and next-step ideas

The entries below are a historical iteration log. References to "not yet committed", exact test counts, and open work describe the time each entry was written, not the current branch or deployment. Consult the live ops board and current code before treating any item as pending.

1. ~~Patch the marketplace job-status authorization/idempotency issue and add regression tests.~~ Done (`0da555c`).
2. Finish the XSS remediation started in `src/js/rendering.js`: migrate `agent-dashboard.js`, `landlord-dashboard.js`, and the remaining `innerHTML` sites in `app.js`, then establish a CSP-compatible event/rendering pattern (`escapeInlineHandlerValue` is ready but unused).
3. ~~Add admin user management (search, role changes, suspend/reactivate).~~ Done, not yet committed.
4. ~~Add an admin overview/metrics landing page.~~ Done, not yet committed.
5. Extract listing, booking/payment, and authentication frontend features from `app.js` into modules with a shared API client.
6. Introduce versioned database migrations, relational constraints, and indexes before further production data growth.
7. Add request validation, authorization policy tests for every mutating endpoint, structured logging, and production error monitoring.
8. ~~Add service-provider verification.~~ Done, not yet committed — this closed a real live bug: every provider signed up permanently invisible on the marketplace with no way to fix it, confirmed against 7 real accounts in the dev database.
9. ~~Add booking/M-Pesa oversight.~~ Done, not yet committed — read-only by design (see `docs/IMPLEMENTATION_PLAN.md` for why mutation was deliberately left out).
10. ~~Add an audit trail recording which admin took which action.~~ Done, not yet committed.
11. ~~Add analytics/charts to the Overview tab.~~ Done, not yet committed — a 30-day bookings trend and a live-listings-by-county breakdown, built to this project's `dataviz` skill (form-first, color validated against the app's real palette, not eyeballed). This closes out the full admin-dashboard upgrade list: overview, user management, service-provider verification, booking/M-Pesa oversight, audit log, and analytics.
12. ~~Fix county search: the "browse by county" directory listed all 47 counties as clickable but never actually filtered, and the advanced-filter dropdown only had 6 hardcoded options.~~ Done, not yet committed — see `docs/IMPLEMENTATION_PLAN.md` for detail. This is the *third* instance this session of a UI element that looks complete but was never wired up.
13. ~~Wire up Alerts to actually notify: the feature had full CRUD and a `notify_via` preference but nothing ever checked a new listing against saved alerts.~~ Done, not yet committed — surfaced by analyzing an external project's README for transferable ideas at the user's request; see `docs/IMPLEMENTATION_PLAN.md`. The *fourth* instance this session of a UI/feature that looked complete but was never wired up.
14. ~~Wire up real provider contact: the Providers directory was still rendering a hardcoded mock array, and "Contact Provider" was a fake toast with no real action.~~ Done, not yet committed — raised directly by the user; see `docs/IMPLEMENTATION_PLAN.md`. The *fifth* instance this session of a UI/feature that looked complete but was never wired up. Now opens a real WhatsApp/Call/SMS/Email choice against real, admin-verified provider data.
15. ~~Fix a real session-data leak: cached Landlord Portal/Agent CRM data (tenant names, rent status, CRM leads) was never cleared on sign-out, so a shared tab could read a previous landlord's real data through the AI chat assistant.~~ Done, not yet committed — found while reviewing the AI assistant's data access at the user's request; see `docs/IMPLEMENTATION_PLAN.md`. Proven with a live regression test that reproduces the leak with the fix reverted before confirming it's closed.
16. ~~Add listing verification: fraud/plausibility signals (price-outlier and cross-agent duplicate detection surfaced in the existing moderation queue) plus a real ownership-document review workflow (title deed/lease upload, admin approve/reject, a genuine "Verified" badge on public listing cards) — mirroring the existing EARB agent-licence pattern.~~ Done, not yet committed — the `listings.verified`/`verification_tier` columns existed but nothing ever wrote to them; this is the *sixth* instance this session of that bug shape. See `docs/IMPLEMENTATION_PLAN.md` for the design (why fraud flags are computed fresh rather than persisted) and the new `listing_verifications` table/routes.
17. ~~Rebrand the project from Nyumba to OMARI using real supplied brand assets (logo, favicon set).~~ Done, not yet committed — every user-visible surface (header, footer, modals, both dashboard sidebars, emails, SEO meta, AI assistant persona), the `localStorage` session key, and `package.json`/`render.yaml` names updated; the live Render service/URL and GitHub repo name were deliberately left untouched (external, shared-visibility actions outside a code change).
18. Audit the rest of the codebase for the same "hidden, no way to unhide" bug shape — six instances found this session so far (dead `suspended` check, permanently-unverifiable service providers, the dead county browser, the dead alerts pipeline, the fake provider-contact toast, the dead listing-verification columns) is well past coincidence; treat it as a standing category.
19. ~~Validate phone numbers and align password-length requirements between registration and reset.~~ Done, not yet committed — raised directly by the user after finding the sign-up phone field accepted literally any string, silently breaking the M-Pesa/WhatsApp/SMS features that read it back out later. New `server/phone.js` (`normalizeKenyanPhone`/`isValidKenyanPhone`), wired into registration (optional for buyers, required *and* validated for providers/agents/landlords who give one) and provider-profile creation. Registration now enforces the same 8-character password minimum the reset flow already had. While consolidating this, also found and fixed the *same* normalize logic duplicated at 6 call sites in `app.js` down to one shared client-side helper — two of those six had silently drifted to skip the `0`→`254` country-code swap, producing genuinely broken WhatsApp buttons (a landlord's tenant contact button, and the agent CRM lead-follow-up button) for anyone with a local-format number.
20. ~~Add a client-side safety net for a stuck Google Sign-In popup.~~ Done, not yet committed — a real production bug found and reported by the user: the "Continue with Google" popup can open to a blank `accounts.google.com` page and never resolve (a Google-side origin-authorization issue, not fixable from this codebase). Since that's a separate, cross-origin window this app has no handle on, the fix is a visible escape hatch on our own page instead: if window focus doesn't return within 8 seconds of clicking the button, a persistent on-page hint appears pointing to the email/password fallback (a toast wouldn't be seen since the user's attention is on the other window).
21. ~~Add a password show/hide toggle to the sign-in/sign-up/reset-password fields.~~ Done, not yet committed — raised directly by the user; none of the four password fields had one. New `togglePasswordVisibility()` + a `.pw-wrap`/`.pw-eye` CSS pattern, applied consistently across all four.
22. ~~Bring the Map Search page's Tour/Share buttons to real listings everywhere.~~ Done, not yet committed — raised directly by the user, who wanted the same Tour/Share capability outside Map Search (which still runs on mock data). Real listings previously had neither: no photo tour, no working share, and clicking a card opened a one-line toast instead of a detail view. Added a real photo-gallery lightbox (`#m-real-gallery`, honest "no photos yet" fallback rather than the mock system's fake gradient-room tour), real-data Share (`REAL_AD_COPY`, "Verified Listing" claimed only when actually true), and a real detail modal (`#m-real-view`, replacing the toast) — all on `realPropCard()`, so every real grid gets them. Found and fixed a real bug while testing: `_rvId`, a module-scoped variable, was referenced directly inside inline `onclick=""` attributes, which run in global scope and can't see it — fixed with `rvOpenGallery()`/`rvOpenShare()` wrappers on `window`. See `docs/ROADMAP.md` Phase 6. Deliberately out of scope: migrating Map Search itself off mock data (would also need a location-picker added to the listing form, since `lat`/`lng` are never captured today).
23. ~~Replace the five ad-hoc "has this been paid" flags with a real double-entry ledger, and add M-Pesa B2C payouts.~~ Done, not yet committed — see `OMARI_Payment_Ledger_Architecture.docx` for the full design and as-built detail. New `server/ledger.js`, `server/mpesaAuth.js`, `server/mpesaB2C.js`, `server/routes/payouts.js`, and six new tables. Real STK collection now covers all four payment types (bookings, service jobs, rent, landlord subscription premium), each posts a balanced ledger transaction, held funds release on their real trigger event, and agents/landlords/providers can withdraw a real balance. Shipped behind `PAYOUTS_ENABLED=false` pending a real Safaricom Initiator credential — an operational step, not a code gap.
24. ~~Rebuild the services marketplace's "Book Now" flow, which was a client-only mock with no backend behind it.~~ Done, not yet committed — the backend routes it needed were already fully built and simply never called. A real request now creates a real `service_bookings` row, the provider quotes and the customer pays via a real STK push, and the provider completes the job, releasing earnings to their ledger balance. Verified with a Playwright test driving a real browser through the entire lifecycle against the Safaricom sandbox.
25. ~~Convert every Admin list tab (bookings, payments, listings, licences, verifications, providers, commissions, payouts, ledger, users, audit log) from a stack of cards to a numbered table with a summary strip and volume/status/revenue analytics.~~ Done, not yet committed — raised directly by the user via an annotated screenshot of the Booking Oversight tab, with explicit direction to apply the treatment to every list tab at once. One shared server-side aggregation helper (`computeListSummary` in `server/routes/admin.js`) and one shared set of frontend table/chart components (`admin-dashboard.js`) back all eleven tabs. Caught and fixed a real regression in the same pass: four routes had already gained a `{total, data, summary}` response shape while their frontend loaders still assumed a bare array.
26. ~~Scope the strict auth rate limiter away from a signed-in user's own session checks, and make `restoreSession()` resilient to a transient failure.~~ Done, not yet committed — found while investigating a real flaky test: the general `/api/` limiter (not the auth-specific one) was being exhausted by a single clean full-suite test run, and `restoreSession()` was treating that 429 identically to a genuine 401, logging a real user out on a transient hiccup. Fixed both: the strict limiter now only covers register/login/forgot-password/reset-password/google, and `restoreSession()` retries a non-401/403 failure twice before giving up.
27. ~~Rebrand "OMARI Real Estate" to "OMARI Platform"; require a credible email and a real password strength floor at registration; replace the fake, hardcoded notification bell with a real per-user system; fix seven real mobile UI problems found via a live mobile-viewport sweep.~~ Done and pushed (`47b291f`) — the logo image itself is unchanged (needs a new asset, not a text change); registration now rejects disposable-email domains and confirms the domain can receive mail via a real DNS check; passwords need 8+ characters and 3 of 4 character classes and aren't a commonly breached one, with a live strength meter on the sign-up/reset forms; the notification bell is now backed by a real `notifications` table wired into 8 real events (alert matches, messages, booking confirmations, listing/licence/verification decisions, provider verification, commission and payout outcomes) instead of showing the same 6 fictional people to every user; and the mobile sweep fixed scroll-affordance-less tab bars and tables, chart tooltips that never fired on touch, two desktop-only split layouts (Map Search, My Messages) that squeezed unusably on a phone, and a `flex`/`min-width` CSS bug causing overlapping tab text on two pages. 287 Vitest tests across 30 files and 19 Playwright tests passed.
28. ~~Add real touch/swipe/pinch-zoom to the real-listing photo gallery.~~ Done, not yet committed — the lightbox (`#m-real-gallery`) was a single `<img>` swapped by hand on button click, with no touch gesture support at all. Rebuilt on Swiper 11 (loaded via a pinned-version CDN `<link>`/`<script>`, no build-step dependency added): real touch drag with momentum, pinch/double-tap zoom, and the main image swiper synced to a thumbnail-strip swiper, replacing `renderRealGallery`/`realGalleryNav` entirely. Verified live against real listing photos in the dev database — a multi-photo listing correctly swipes and arrow-keys between slides, with the counter and active-thumbnail highlight staying in sync.
29. ~~Fix a fixed-pixel `240px 1fr` grid on the My Account page overflowing horizontally on mobile, found by the user during live manual testing.~~ Done, not yet committed — the same fixed-column-grid pattern already fixed elsewhere this session (Map Search, My Messages) had one remaining instance; added the missing `class="account-grid"` hook and a matching `@media(max-width:700px)` rule collapsing it to a single column. Auditing the Landlord Portal for the same shape surfaced two further, more serious issues: (1) the Landlord Portal's own Messages view had the identical fixed-grid overflow, fixed with the same list/conversation mobile-toggle pattern used for My Messages (`.ldp-msg-grid`, a `ldpCloseMobileThread()` back button); (2) verifying that fix with a real seeded message uncovered a genuine, pre-existing infinite mutual recursion between `ldpRenderMsgThreads()` and `ldpOpenThread()` — each unconditionally called the other, crashing the browser tab the instant any thread was clicked, on any viewport, not just mobile. Fixed by guarding the thread list's auto-open call to only fire when no thread is already active. The same pass also caught a contrast bug in that thread list: contact names were hardcoded to near-white text (`#FAFAF8`) on the portal's light card background, rendering them essentially invisible — replaced with the same `var(--dark)`/`var(--stone)`/`var(--sur2)` theme tokens the equivalent My Messages thread list already used correctly, adding the active-thread highlight it was also missing. The user's own DevTools screenshot at 400x601 then surfaced a fifth, more fundamental issue: the mobile hamburger nav drawer (`.mmn`) had no `max-height`/`overflow-y`, so its 20 links (870px of content) rendered past the bottom of any normal phone-height screen with no way to scroll to the hidden half — Messages, Saved Properties, My Bookings, My Account, List a Property, and Sign In were all unreachable. Fixed by capping the drawer to the visible viewport (`max-height:calc(100vh - <nav height>)`) and making it scroll internally, at all three responsive breakpoints. The same screenshot also showed "Properties" as the only nav link missing its icon, out of 19 — added for consistency. 287 Vitest tests across 30 files and 21 Playwright tests passed after all six fixes.
30. ~~Rename the Provider Dashboard's "SAMIRA Provider Hub" heading, and find out what its "Update profile" and "Browse Leads" buttons actually do.~~ Done, not yet committed — raised directly by the user from a screenshot. "SAMIRA" was a hardcoded placeholder name shown to every provider regardless of who was signed in; changed to "Provider Dashboard". "Update profile" turned out to be non-functional — a stub reused from a separate "Join as Provider" marketing CTA that just shows a toast, doing nothing else at all; and "Browse Leads" just navigated to the public Services marketplace, the same page any customer sees, with no connection to the provider's own real requests (already shown lower on the same dashboard as "Upcoming Service Requests"). "Browse Leads" now scrolls to that real section instead. "Update profile" was rebuilt into a real modal (`#m-provider-profile`) backed by the already-existing but never-called `PUT /api/services/market/providers/:id` endpoint — edits skills, location, hourly rate, bio, and availability, pre-filled from the provider's real saved data, with the previously-dead "Complete your provider profile" message now linking straight to it. Building it surfaced one more real, previously-unreachable bug: that PUT route passed its `skills` array straight to a Postgres json column without serializing it (unlike the POST route beside it), a 500 that had simply never fired because nothing had ever called it — fixed to match. Verified against a real registered provider account: skills/location/rate/bio saved, persisted through a reload of the real database row, and rendered correctly on the dashboard. 287 Vitest tests across 30 files and 19 Playwright tests passed. Deliberately out of scope: the separate "Join as Provider" marketing CTA for brand-new signups is still a stub — a distinct, larger registration-flow feature, not a button-wiring fix.
31. ~~Replace the logo image's remaining "REAL ESTATE" subtitle with "PLATFORM," closing the one holdout the OMARI rebrand (milestone 27) explicitly flagged as needing a new asset rather than a text change.~~ Done, not yet committed — the user supplied a new logo, but the transparent-background version they pasted had a genuine rendering defect: the "PLATFORM" subtitle showed overlapping/ghosted lettering (stray characters bleeding through, as if drawn over old "REAL ESTATE" text). A second, white-background copy they provided had clean text but, obviously, an opaque white box instead of transparency. Built a proper transparent version from the clean copy instead of the broken one: background removed via connected-component analysis (correctly clearing both the outer background and enclosed letter counters like the holes in "O"/"A", while leaving the metallic highlight streaks inside the letters untouched), then the semi-transparent edge pixels were color-decontaminated so they composite cleanly on both the light nav bar and the dark footer instead of leaving a pale halo. Verified at the exact real display sizes used in the app (36px nav, 28px footer) against the current production logo as a baseline — the new asset matches it pixel-for-pixel in legibility characteristics, so this is a like-for-like swap, not a regression. Replaced `public/omari-logo-full.png` (500×235, matching the existing file's resolution) and confirmed live in a running browser on both the nav bar and the dark footer.
32. ~~Add a live, Uber-style map showing a service provider's real GPS position moving toward the job, with a real driving route and ETA.~~ Done, not yet committed — the user supplied a detailed reference design framed as "extracted from nyumba-dev," but every specific claim it made about this repo already having the pieces (a `server/sockets/` directory, a socket.io dependency, `service_providers.current_lat`/`current_lng`, `service_bookings.pickup_lat`/`pickup_lng`, a `#m-track` modal, even the `nyumba_token` localStorage key from before the OMARI rebrand) turned out to be false — none of it existed. Built for real instead, adapted to this repo's actual schema, auth, and status vocabulary: a new `socket.io` server (`server/sockets/index.js`, JWT-authenticated the same way `requireAuth` is, booking-room access gated by the same customer/provider/admin check `PATCH /bookings/:id/status` already uses), two new nullable columns (`service_providers.current_lat`/`current_lng`/`last_location_update`), a new `GET /api/services/market/bookings/:id`, and a `booking:status` broadcast added to the existing status-update route. Deliberately skipped the reference design's `pickup_lat`/`pickup_lng` columns entirely — `service_bookings.location` is free text a customer typed, so the job's map pin is geocoded once client-side when the tracking modal opens instead of adding a whole new location-picker step to the booking form. A provider's real incoming-request rating flow already existed (`reviewSvcBooking`), so the reference design's separate in-modal star-rating UI was dropped rather than duplicated. Caught and fixed a real dev-environment bug while testing: Vite's dev proxy only forwarded `/api` to the backend, not `/socket.io`, so the browser's same-origin socket connection silently failed in dev (production is unaffected — Express serves both from one port there) — fixed with a `ws: true` proxy entry. Verified with a real two-browser-context Playwright test: a provider's mocked GPS position, fed through the real `watchPosition` → socket → server → database pipeline, was confirmed to land in the real `service_providers` row and to arrive at the customer's page as a real WebSocket frame. 287 Vitest tests across 30 files and 20 Playwright tests passed.
33. ~~Fix the rent-booking deposit: make it landlord-set instead of a hardcoded 2x-rent multiplier, and stop charging an "agency fee" on listings with no real agent.~~ Done, not yet committed — raised by the user asking a plain question about the cost breakdown shown in a real rent enquiry ("who sets these amounts, and where does the money go?"). Tracing it found the amounts were entirely hardcoded, and the whole "Due Now" total was credited straight to whoever managed the listing as ordinary earnings — no distinction between a refundable tenant deposit and real agent compensation, and no way for a landlord to configure their own deposit at all. Fixed per the user's own decisions: `listings.deposit_amount` is now a real, landlord-set field (new "Deposit Amount" input on the "List a Property" form, shown only for rentals; falls back to the old 2x-rent estimate for the many existing listings that haven't set one) with no escrow account — it's ordinary money paid straight to whoever manages the listing, who holds the same off-platform refund obligation a traditional deposit already carries. The 1-month agency fee now only applies when that listing's owner actually holds the `agent` role (not a self-listing landlord) — dropped from "Due Now" entirely otherwise — and flows through the same commission-split mechanism (`LEDGER_COMMISSION_RATE_BOOKING`) an ordinary booking payment already uses. Caught and fixed a real pre-existing security gap while rebuilding this: `POST /api/bookings` was trusting the client's `total_amount` outright for a money-bearing booking, with zero server-side recomputation — the same "never trust the client for money" principle already enforced everywhere else (`/api/mpesa/stk`'s `AMOUNT_SOURCES`) now applies here too, re-deriving and freezing the real deposit/fee split server-side at booking-creation time. Verified with 6 new Vitest tests (the 2x-rent default, a landlord's custom deposit, the agent-only fee, a tampered-`total_amount` attempt, and both real ledger-split shapes including double-post protection) plus a live Playwright check confirming the fee row only renders for a real agent-managed listing. 293 Vitest tests across 31 files and 21 Playwright tests passed. Deliberately out of scope: there is still no "edit an existing listing" UI anywhere in the app (`PUT /api/listings/:id` has never been called by anything, a separate pre-existing gap found along the way) — a landlord with an older rental listing can't yet go back and set a custom deposit amount on it; they get the 2x-rent fallback until that's built.
34. ~~Unify the Provider Dashboard and Admin Dashboard onto the same sidebar-portal UI already used by the Landlord Portal and Agent CRM.~~ Done, not yet committed — the user liked the Agent CRM's look and asked to use it everywhere. Investigation first found that Agent CRM and the Landlord Portal already share one component (the `.ldp-*` classes in `main.css`, reused wholesale) — so those two needed zero work. The real gap was Provider Dashboard (a flat single-view page with no sections at all) and Admin Dashboard (12 horizontal tabs, all pre-rendered in the DOM and toggled via inline `style.display`). Both now use the identical sidebar/topbar/full-screen-overlay shell: Provider Dashboard gained two real sections (Dashboard, Availability & Skills) plus a Profile nav item that opens the existing profile modal; Admin Dashboard's 12 existing tabs were regrouped into four labeled sidebar sections (Overview / Moderation / Finance / Users) with zero changes to any section's internal content, tables, filters, or data-loading logic — only the outer chrome and the show/hide mechanism changed, from inline styles to the same `.ldp-view`/`.active` class toggle the Landlord Portal already uses. `adminSetSection()` kept its exact existing name and signature (all 12 of its call sites are the sidebar's own `onclick` attributes) so nothing elsewhere needed to change. Both new portals get the same mobile slide-in drawer behavior automatically, for free, since that CSS was already written generically rather than scoped to a specific portal. Caught and fixed a real dev-environment bug along the way: the router's stale-view-detection logic for revisiting the Admin Dashboard still checked `el.style.display !== 'none'`, which would have silently broken once the display mechanism became class-based — updated to `el.classList.contains('active')`. Verified with 5 new Playwright tests (shell structure, section switching across all three sidebar groups, the profile-modal action item, mobile drawer behavior for both dashboards, and revisiting the Admin Dashboard after navigating away still shows the correct section refreshed) plus the full existing suite to confirm zero regressions to any of the 12 admin sections' real functionality. 293 Vitest tests across 31 files and 24 Playwright tests passed.
35. ~~Give the service-request form a real, precise job-site pin instead of guessing from typed text.~~ Done, not yet committed — followed from a brainstorm about the live tracking map (milestone 32): the customer's map pin there was only ever a geocoded guess from a free-text address like "Dandora," vague enough that a provider could easily be sent to the wrong spot. Capturing the customer's live GPS automatically at booking time was considered and rejected — a customer booking a service for a different address than where they currently are (an office, a rental they manage, a parent's house) would get a precisely wrong pin, worse than today's vague-but-correct one. Built instead: the request-service address field is now a real Google Places Autocomplete (the same `places` library already loaded for Map Search, `src/js/main.js`), geocoding to an exact place the customer picks rather than a typed guess; and a new, explicit "📍 Use my current location" button captures real GPS only when the customer taps it — never assumed automatically — with a safety check that clears the captured pin if the customer manually retypes over it afterward, so a stale coordinate can never silently ride along with different text. `service_bookings.pickup_lat`/`pickup_lng` are new columns storing this real pin once, at request time; the tracking map (milestone 32) now uses them directly instead of re-geocoding on every open, falling back to the old geocode-from-text behavior only for a booking made before this existed. Verified with 2 new Vitest tests (a precise pin stored and returned correctly; the pre-existing free-text-only path still leaves both columns null) and 2 live Playwright tests against the real Google APIs (the button capturing a real GPS coordinate end-to-end into a real booking row; a manual retype after using the button submitting no stale pin) — which surfaced a real, separate Google Cloud Console gap: the Maps API key currently has Geocoding, Places, and Directions all `REQUEST_DENIED` (only the base Maps JavaScript API is enabled), so today the address field falls back to a plain text box, the "current location" button shows raw coordinates instead of a readable address, and the tracking map's driving route/ETA don't render — every one of those paths was already built to degrade gracefully rather than break, and the actual coordinate capture and storage this milestone is about works correctly regardless, confirmed directly against the real database row. 295 Vitest tests across 32 files and 19 Playwright tests passed. Needs the user to enable Geocoding API, Places API, and Directions API for the existing key in Google Cloud Console (same key, three more API toggles) before the cosmetic parts (readable addresses, drawn routes) show real data instead of their fallbacks.
36. ~~Turn each sidebar section header into a real collapsible dropdown, and expand the service-provider skill list into a real, capped picker.~~ Done, not yet committed — two separate requests handled together. The sidebar accordion: each group label (Overview/Moderation/Finance/Users on Admin, and the equivalent groups on the Landlord Portal and Agent CRM, which already shared the same `.ldp-nav-label`/`.ldp-nav-item` component) now collapses/expands like a dropdown, starting with only the active section's group open; `ldpNav()`/`setCRMTab()`/`adminSetSection()` all now re-expand a section's own group whenever it becomes active, however that happened, so the highlighted item can never end up hidden inside a collapsed group. Deliberately left Provider Dashboard's sidebar flat — all three of its groups hold exactly one item each, so collapsing them would add a click with no benefit. The skill picker: `service_providers.skills` only ever offered 6 fixed checkboxes; replaced with two dropdowns (capping the total at 2 by construction, not a counter) drawing from a real ~27-category list (`PROVIDER_SKILL_OPTIONS`, shared by the profile modal and the public directory's skill filter so the two can't drift apart) plus an "Other" option with its own free-text field, with a duplicate-selection guard between the two dropdowns. Backward compatible — an existing provider's 6-category skills still load and save exactly as before. Verified with 2 new live Playwright tests (the full accordion interaction across Admin and Landlord Portal; the dropdown picker's option count, duplicate-prevention, Other free-text save, and correct prefill on reopen, confirmed against the real database row) plus the full existing suite. 295 Vitest tests across 32 files and 19 Playwright tests passed.
37. ~~Link "Create Price Alert" and a listing's "Enquire" button to the agent's real CRM Pipeline.~~ Done, not yet committed — both were genuine buyer-interest signals that vanished into the system with no agent ever seeing them: enquiring about a rent listing only ever created a `bookings` row, and saving a price alert only ever created an `alerts` row, neither visible anywhere in the Agent CRM. A new shared helper (`server/leads.js`, `createLeadForAgent`) now files a real lead straight into New Inquiry — for "Enquire" (rent listings specifically, matching the button's own label), the listing's own agent; for a price alert, every agent who already has a live listing matching the alert's criteria right now (the mirror image of the existing "notify buyers when a new listing matches their alert" logic, run in the other direction). Two safeguards apply to both: a buyer with no phone on file (optional at signup) can't be filed as a lead at all since `leads.phone` is required, and a buyer who already has an open lead with that same agent doesn't get a duplicate rather than flooding New Inquiry on repeat action; an agent's own alert or enquiry matching their own listing is also explicitly skipped rather than filing a nonsensical self-lead. Found and fixed a real bug while load-testing this: both routes originally fired the lead-creation call *after* responding without awaiting it, which under the full test suite's rapid table-truncation between tests left orphaned queries racing against already-emptied tables — one test run hung for hours before finishing. Fixed by awaiting the call before responding (still wrapped so a lead-creation failure can never fail the buyer's actual action), which is also simply the more correct design regardless of testing. Verified with 6 new Vitest tests (lead creation from both entry points, the no-duplicate-on-repeat guard, the no-phone skip, the no-live-match case, and the self-lead guard) plus a live Playwright test confirming a real enquiry's buyer actually appears by name in the agent's real Pipeline UI, in the New Inquiry column. 301 Vitest tests across 33 files and 19 Playwright tests passed.
38. ~~Extend the credible-email check to `forgot-password`, and replace the hand-curated weak-password list with a real breach-database check.~~ Done, not yet committed — two follow-ups the user asked for directly. `forgot-password` now runs the same disposable-domain and mail-deliverability checks registration already had (`server/routes/auth.js`) — safe to add without any user-enumeration risk, since both checks run on the input's shape alone, before the existing generic "if an account exists..." response that never confirms or denies a specific email is registered. The password-strength check now also asks Have I Been Pwned's real breach database (`isPasswordBreached`, `server/passwordStrength.js`) via its k-anonymity API — only the first 5 characters of the password's SHA-1 hash ever leave the server, never the real password or its full hash — layered alongside (not replacing) the original ~30-entry curated list, which now doubles as a zero-network fallback if HIBP itself can't be reached; fails open on any network trouble, same principle as the existing DNS-based email check, so a hiccup reaching a third party never blocks a real signup. `checkPasswordStrength`/`passwordStrengthMessage` are now async; both call sites in `auth.js` already await them. Found and fixed two real bugs while building this: the breach check was being called even for a password that had already failed on length or character classes, wasting a needless network round trip on something already rejected; and turning it on for real surfaced that the standard test password used across most of the pre-existing Playwright suite and several Vitest files (`Passw0rd123!`) is itself a genuinely breached password, which would have broken roughly a third of the e2e suite the moment this shipped — replaced with a verified-clean one everywhere it was used (7 e2e files, 2 Vitest files, and the shared `tests/helpers/auth.js` login-test helper), and added a default `fetch` stub to `tests/setup.js` so the whole Vitest suite stays fast and deterministic rather than depending on live HIBP availability for routine, unrelated tests. Verified with 13 new/updated Vitest tests (the local list catching a password without ever calling HIBP, a real HIBP match via a mocked response, the network-failure and non-OK-status fail-open paths, and confirming only a 5-character hash prefix ever gets sent) plus a live check against the real HIBP API confirming a well-known breached password is genuinely rejected end to end. 305 Vitest tests across 33 files and 19 Playwright tests passed.
39. ~~Reject a password that contains the account holder's own name, email local-part, or phone number.~~ Done, not yet committed — the third and last of the password-strength suggestions the user asked for, closing a real gap the character-class and breach-database checks don't catch at all: "johndoe123" clears both cleanly (not a weak pattern, not on any breach list) but is still trivially guessable by anyone who already knows this specific person's name, email, or phone. `containsOwnIdentity()` (`server/passwordStrength.js`) checks the new password against each real word of the account holder's name (skipping short filler words/initials under 3 characters), the local part of their email (before the @), and the last 7 digits of their phone number (long enough to be meaningful regardless of a `0` vs `254` prefix). `checkPasswordStrength`/`passwordStrengthMessage` now take an optional `userInfo` argument; registration already has the name/email/phone directly from the request body, so it's wired in immediately. `reset-password` needed a real reorder, not just a new argument: the strength check used to run before the reset token was ever resolved to a user, so there was no identity yet to check against — the token lookup now happens first, and the resolved user's real name/email/phone feed the check. Verified with 6 new Vitest tests (each of the three identity pieces triggering rejection on its own, the short-word skip, a genuinely unrelated password passing despite full identity info being supplied, and no false positives when identity info is omitted entirely) plus a live end-to-end test that generates a real reset token exactly the way a real forgot-password email would, confirms an identity-containing password is rejected against it, and confirms the same real token still succeeds with a clean one — proving the token itself was valid and the identity check was the actual, correct reason for the first rejection. 311 Vitest tests across 33 files and 19 Playwright tests passed. Also reviewed at the user's request, found not yet fixed: Property Alerts' "Notify Me Via" lets a buyer check Email/SMS/WhatsApp/Push and saves all four selections, but only Email is ever actually wired to real delivery (`server/routes/admin.js`) — SMS/WhatsApp/Push are UI-only today, silently doing nothing at send time. Flagged directly to the user with two options (make the non-working checkboxes honest now vs. scope a real SMS/WhatsApp integration later); no code changed for this yet, pending their choice.
40. ~~Remove the non-working SMS/WhatsApp/Push checkboxes from Property Alerts, keeping only Email, and document the decision with real before/after screenshots.~~ Done, not yet committed — the user's direct choice between the two options milestone 39 flagged: make the dead checkboxes honest now rather than build real SMS/WhatsApp providers later. `index.html`'s "Notify Me Via" section now shows only the Email checkbox (checked, non-optional); the SMS/WhatsApp/Push checkboxes and their DOM elements (`#al-notify-sms`, `#al-notify-whatsapp`, `#al-notify-push`) are gone entirely rather than hidden. `saveAlert()` (`src/js/app.js`) no longer reads four checkboxes into a `notifyVia` array — it's hardcoded to `['email']`, matching what was ever actually true. Documented with real screenshots, not just prose: a live Playwright run against the actual running app captured the real "before" state (all four checkboxes, a saved alert card reading "Email + SMS + Push") and the real "after" state (only the Email checkbox, a saved alert card reading "...Email" and a live "Alert 'House Hunt' saved" success toast), both embedded directly into `OMARI_Project_Overview.docx` Section 29. 311 Vitest tests across 33 files passed, unchanged from milestone 39 since this only removes UI and simplifies existing logic.
41. ~~Make browser push notifications actually work, wired into every place a notification already fires.~~ Done, not yet committed — immediately followed milestone 40's finding that Push was one of the checkboxes just removed for being fake; the user asked directly to build a real one instead of leaving it gone. Real Web Push (VAPID protocol, the `web-push` npm library) end to end: a new `push_subscriptions` table (`server/db.js`), a new `server/webPush.js` (`sendPushToUser`, gated by a `PUSH_ENABLED = !!(VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY)` flag matching the same "safe default, configure later" pattern already used for M-Pesa/Cloudinary), a new `server/routes/push.js` (`GET /vapid-public-key` public, `POST /subscribe`/`unsubscribe` upserted-by-endpoint and scoped to the caller's own rows, `GET /status`), and a new minimal service worker (`public/sw.js`) handling the `push` and `notificationclick` events. Rather than wiring push into each of the 12 individual `notifyUser()` call sites across the codebase one at a time, it was hooked into the single shared `notifyUser()` function itself (`server/notify.js`) — every existing and future notification type gets real push delivery for free, directly satisfying "wherever required" with one integration point instead of twelve; the push send is `await`ed behind a `.catch()` so a push failure can never fail the real action that triggered it. Frontend: an Enable/Disable control on both the Alerts and Account pages (`togglePushNotifications()`, `src/js/app.js`), plus a `?notif=<link>` deep-link handler mirroring the existing `?reset_token=` pattern exactly, needed because 5 of the 12 notification types route to a virtual `'my-dashboard'` target the ordinary path-based router can't resolve. Two real bugs found and fixed while verifying this against an actual browser, not just code review: Chrome refuses the Push API entirely inside an incognito-style context (a real, documented Chromium limitation, https://crbug.com/41124656) — Playwright's default browser context is exactly that, worked around with a real on-disk Chrome profile (`chromium.launchPersistentContext`); and even with that fix, Playwright's bundled open-source Chromium binary still can't reach Google's real FCM push service at all (it lacks the proprietary API keys only Google-branded Chrome ships with), which was only found by reading the actual browser console error rather than trusting a passing code review — fixed by pointing the test at the real installed Google Chrome via Playwright's `channel: 'chrome'`. Verified live end to end: a real Chrome browser subscribed to the real FCM push service, the backend stored a real matching subscription row, a real `notifyUser()`-triggered event (an actual message) sent a real push against that real subscription, and the subscription was confirmed still on file afterward — proving the send itself succeeded rather than silently bouncing as expired. Also verified with 8 new Vitest tests at the route level (auth requirements, malformed-subscription rejection, upsert-not-duplicate on re-subscribe, per-user unsubscribe scoping, status reflecting real DB state, and a push failure against a fake endpoint never blocking the real in-app notification it's attached to). 319 Vitest tests across 34 files and 19 Playwright tests passed.
42. ~~Give "About OMARI" a real page instead of a modal, and redesign the homepage's diaspora banner and add a new "Everything Else You Need to Succeed" features section.~~ Done, not yet committed — a visual/content redesign, not a functional bug fix. The footer's "About OMARI" link now opens a real, full `#about` page (`SP('about')`, `index.html`) instead of the old `openAbout()` modal: a dark hero section, a "By the numbers" stats grid, a CTA band, and a two-column "So, which one are you?" split (Selling/Renting vs. Looking for a Place) each with its own feature checklist and CTA, and a real autoplay overview video (`public/omari-overview.mp4` + a poster frame) between the hero and the stats grid. `openAbout()` itself is untouched and still used by "Press & Media." The homepage's existing diaspora banner was restructured into a top row plus a new fanned-card row (Virtual Viewings / USD-GBP Pricing / Title Deed Checks / Legal Escrow), and a brand-new "Extra Features Fan" section was added below it (5 rotated cards: New Listing Categories, Early Payouts & Exports, Multi-Currency Payments, Powerful Promotions, Verified & Secure) — both using the same new fanned/rotated-card CSS pattern (`src/css/main.css`), reused between the two sections rather than duplicated. All pure HTML/CSS/media with one one-line JS change (the footer link's `onclick`); the generic `.page`-class router already handled the new `#about` page with zero additional routing logic needed. Verified live in a running browser (no console errors, all four card fans render and hover-animate correctly, and the overview video was confirmed actually decoding and playing — real 1920×1080 frames, not just an unfired `<video>` tag) and against the full regression suite: 319 Vitest tests across 34 files passed, unchanged since this is markup/styling/media only. Worth flagging: the new About page's "By the numbers" stats (3,200+ properties, 820+ agents, 50K+ visitors) reuse the same invented placeholder figures already flagged as fabricated elsewhere in the app (see the pending pre-launch audit) — not introduced by this change, but now present in one more place, so worth fixing everywhere at once rather than piecemeal.
43. ~~Add a "Host" user type for hotel/corporate-stays operators, distinct from an ordinary agent or landlord.~~ Done, not yet committed — raised directly by the user, who noticed the "Host" button on the BnB & Stays page and pointed out a real hotel/corporate-stays operator needs fundamentally different tools than an agent managing individual sale/rental listings. A role-adding audit first found five independently hardcoded role→dashboard maps scattered across `app.js`/`auth.js` that all had to agree by hand; consolidated into one shared source (`ROLE_DASHBOARD_PAGES`/`ROLE_DASHBOARD_LABELS` in `src/js/routing.js`) before adding the new role on top of it, rather than becoming a sixth hand-maintained copy. `host` is now a real role end to end (signup, auth, admin user management) with its own dashboard (`src/js/pages/host-dashboard.js`) that deliberately reuses the existing multi-unit-type-buildings infrastructure unchanged — a hotel *is* a building, a room type *is* a unit type — rather than building parallel plumbing. Verified with `tests/e2e/host-dashboard.spec.js`: a host signing up, reaching their own dashboard, adding a property, and a buyer being correctly redirected away from it.
44. ~~Build a real, multi-item facilities catalog for a provider, replacing the one-row-one-rate model every booking priced off.~~ Done, not yet committed — chosen over a smaller v1 after an Explore-agent audit of the existing services-booking system found `service_providers` had no item/catalog concept at all: one provider, one flat `hourly_rate`, no way to say "this specific Boardroom" or "this specific Conference Room." New `provider_services` table (additive, admin-reviewed the same way a listing is), full CRUD routes, and `POST /bookings` now derives its price from a specific catalog item when one is picked (hourly items price `rate × hours`, day/event items price flat) instead of always falling back to the provider's one rate. The public booking modal (`bookProvider()` in `src/js/services-marketplace.js`) shows a real item picker when a provider has live catalog items — kept the function's existing synchronous signature intact (two tests pin its exact declaration) by moving the async item-fetch into a separate helper it calls without awaiting, rather than touching a pinned signature. Verified end to end with `tests/e2e/book-provider-item.spec.js`: picking a specific item prices the booking off that item's own rate, not the provider's unrelated `hourly_rate`. 58/58 across every services-market test file, including both signature-pinning tests.
45. ~~Make the Host Dashboard's "Direct Booking Link" and "Configure Stay Listing" actually do something, instead of a hardcoded fake link and a toast.~~ Done, not yet committed — found while following up on a user screenshot annotation about the old public Stays page's Host tab. Both cards were pure stubs: "Copy Link" copied the literal string `omari.co.ke/stay/my-property-12` regardless of who clicked it, and "Configure Stay Listing" just showed a toast. The real backend for this already existed and was already tested (`POST /api/stays/ext/listings/:id`, `server/routes/stays_ext.js`) — it sets a listing's type to `'stay'` and generates a real, deterministic `direct_booking_link` from the listing's own title and id; it simply had no button wired to it. Both cards now live in the Host Dashboard's new "Share & Activate a Listing" section, scoped to whichever of the host's own listings is selected via a small picker (a host can have more than one room type). `GET /api/listings/mine` gained an additive left join to `stays_listings` so a previously-configured link survives a page reload. Verified with a new test proving the real flow: configuring a real listing returns a real, listing-specific link containing that listing's own id — not the old placeholder string — and the listing is genuinely retyped to `'stay'` server-side.
46. ~~Make "Add a Building" a real, full replacement for the separate "+ Add to OMARI" form, instead of two buttons that looked redundant but weren't.~~ Done, not yet committed — the user noticed both buttons did overlapping jobs and asked whether one could just be removed. Checking the actual code first found they weren't interchangeable yet: "Add a Building" always hardcoded `type: 'rent'` on every listing it created (a real bug for a host, whose room types should be `'stay'` from creation) and was missing bathrooms/size/features/deposit fields the old form had. Fixed properly rather than just hiding the duplicate: the modal now has a real type choice (pre-set and hidden for a host, since `'stay'` is always right for them), the previously-missing fields, and submitting a single unit type creates a plain standalone listing with no building wrapper at all — two or more unit types still create a real building, unchanged. "+ Add to OMARI," its dedicated form, and its own drag-and-drop photo uploader are deleted outright; the old "List a Property" page's CTA now opens the same modal. One of three previously-passing QA tests (a duplicate-photo-upload-listener regression test) was retired rather than rewritten, since the code it protected no longer exists. Verified with new coverage: a host building a two-room-type property and a host adding a single standalone listing; a landlord building a multi-unit property with a chosen type and full per-unit fields, and an agent listing a single standalone property through the old page's CTA with full field parity to the form it replaced. 755 Vitest tests across 72 files passed.
47. ~~Retire the "Interior Decor Marketplace" page: it was entirely fabricated content (invented provider names, ratings, "N+ designers" counts) wrapping a filter chip bar that wasn't wired to anything.~~ Done — raised directly by the user, who noticed it sitting as its own entry in the newly-regrouped mobile nav menu and questioned why it wasn't just part of Services. Checking the actual code found the page's only real behavior was its "Book Consultation" button, which already redirected into the real Services → Providers flow, pre-filtered to a skill — and `interior_design` was already a live category there (`#prov-skill-filter`). The fake page added nothing real; folded it away rather than just repositioning its nav link. `#decor`, `DECOR_SERVICES`, and `renderDecor()` deleted outright; `openDecorBooking()` kept as the one real entry point (now the footer's direct link). Added a matching "🎨 Interior Design" quick-filter chip to the Services "Book a Service" tab, alongside the existing Carpentry/Landscaping chips it always should have sat next to. The *sixth* instance of this session's "fabricated content wrapping one real action" shape.
