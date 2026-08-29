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

The product supports five principal user roles:

| Role | Primary capabilities |
| --- | --- |
| Buyer | Search listings, save and revisit properties, create alerts and property requests, book/view properties, and make payments. |
| Agent | Create and manage listings, maintain a CRM pipeline, schedule viewings, track commissions, and submit an EARB licence for review. |
| Landlord | Manage owned listings, tenants, rent records, maintenance work, documents, and landlord reporting. |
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
| Runtime | Node.js 18+ with native ES modules |
| Frontend | Vanilla JavaScript, HTML, CSS, Vite 5 |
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
├── ROADMAP.md                     # Project delivery history, scope decisions, and known follow-up work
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
│       ├── admin.js               # Listing/licence/verification/provider moderation, payouts, commissions, ledger, users, audit
│       └── ...                    # Alerts, enquiries, messages, maintenance, saved/recent views, and requests
├── src/
│   ├── css/
│   │   └── main.css               # Global responsive styling and page/component styles
│   └── js/
│       ├── main.js                # Vite entry point and optional Google Maps script loader
│       ├── app.js                 # Main SPA controller, DOM renderers, client state, and API integration
│       ├── routing.js             # Pure URL/path conversion helpers used by the SPA and tests
│       ├── rendering.js           # HTML-escaping/URL-allowlist helpers; partially migrated into app.js and 3 of 5 dashboards
│       └── pages/
│           ├── user-dashboard.js      # Buyer dashboard rendering and recommended listings
│           ├── agent-dashboard.js     # Agent dashboard rendering
│           ├── landlord-dashboard.js  # Landlord dashboard rendering
│           ├── provider-dashboard.js  # Service-provider dashboard rendering
│           └── admin-dashboard.js     # Admin listing/licence moderation dashboard
├── tests/
│   ├── helpers/                   # Test database, auth token, and Express-app helpers
│   ├── e2e/                       # Playwright browser smoke scenarios
│   └── *.test.js                  # API, middleware, authorization, SEO, routing, and payment tests
└── data/uploads/                  # Runtime landlord-document upload storage; ignored by Git
```

`node_modules/` and `dist/` are generated dependencies/build output and are intentionally ignored. `.env` is ignored and must never be committed.

## Modules and interfaces

### Application entry points

| Module | Inputs | Outputs / responsibility |
| --- | --- | --- |
| `src/js/main.js` | Vite `VITE_GOOGLE_MAPS_KEY` | Loads `app.js`; dynamically attaches Google Maps when configured and presents an in-app fallback when it is not. |
| `src/js/app.js` | DOM, browser history/storage, route parameters, REST responses | Owns SPA navigation, authentication restoration, listing/booking interactions, client-side page metadata, and most UI rendering. |
| `server/index.js` | Environment, incoming HTTP requests, compiled `dist/` in production | Builds the Express app, applies middleware, mounts APIs, provides health/SEO endpoints, and starts the server only when executed directly. |
| `server/db.js` | `DATABASE_URL` | Exports shared `db` (Knex) and `initDB()` / `initExtendedDB()` schema-bootstrap functions. |

### Reusable frontend modules

| Module | Public interface | Role |
| --- | --- | --- |
| `src/js/routing.js` | `slugifyCounty(name)`, `unslugifyCounty(slug)`, `pageToPath(id)`, `pathToRoute(pathname)` | Pure routing transformations; isolated from DOM side effects and directly unit tested. |
| `src/js/rendering.js` | `escapeHtml(value)`, `safeAssetUrl(value)`, `safeInteger(value)`, `escapeInlineHandlerValue(value)` | Output-encoding helpers for building HTML strings from API/stored data. Wired into `app.js`'s highest-traffic card renderers and the admin/provider/user dashboards (39 call sites); `agent-dashboard.js`, `landlord-dashboard.js`, and most of `app.js`'s other `innerHTML` sites are not yet migrated — see `IMPLEMENTATION_PLAN.md`. |
| `src/js/pages/*.js` | `render*DashboardPage()` functions | Encapsulate dashboard markup and associated data loading for each user role. |
| `server/seo.js` | `metaForPath`, `injectMeta`, `buildSitemapXml`, `buildRobotsTxt` | Generates path-aware metadata and crawl artifacts without needing a browser render. |
| `server/middleware/auth.js` | `requireAuth`, `requireRole(...roles)` | Verifies HS256 JWTs, checks current token versions in the database, exposes `req.user`, and enforces role membership. |

### API modules

Every protected endpoint expects `Authorization: Bearer <jwt>`. Successful endpoints return JSON; failures generally return `{ "error": "..." }` with an appropriate HTTP status.

| Router / base path | Main operations | Inputs and outputs |
| --- | --- | --- |
| `/api/auth` | Register, login, Google sign-in, password reset, current profile | Credentials/profile payloads in; JWT plus safe user profile or status message out. |
| `/api/listings` | Browse, read, create, update, delete, upload photos, list own records, submit/read an ownership-verification document | Query filters (`type`, `county`, price, beds, text, pagination) or listing JSON/multipart photos/verification document in; listing records and metadata out. Creation is restricted to agent, landlord, or admin roles; verification submission requires listing ownership or admin. |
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
| `/api/admin` | Platform overview metrics; listing (now including fraud/plausibility flags on the pending queue), EARB licence, listing-ownership-verification, and service-provider moderation; read-only booking/M-Pesa oversight; commission verification (posts a real ledger credit); payout approval/rejection; read-only ledger accounts/transactions/reconciliation; landlord subscription activation; user search/role-change/suspend; audit log | Admin-only status decisions or user-management actions in; every list route returns `{ total, data, summary }` — `summary` is a shared aggregation (status/category breakdowns, a realized-revenue total where relevant, and a zero-filled 30-day trend) computed server-side so the dashboard never has to derive it client-side. |

### Supporting HTTP endpoints

- `GET /api/health` returns service identity, environment, version, and timestamp for load balancers and monitoring.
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
| Medium | The frontend still contains mock data and parallel mock/real flows documented in `ROADMAP.md`. | Users can encounter inconsistent behavior and legacy code keeps the app difficult to reason about. | Assign an owner and removal milestone per mock flow; migrate each UI surface to a shared real-data component/API client. |
| Medium | CSS is one global ~92 KB stylesheet and browser auth state is token storage in `localStorage`. | Styles are harder to isolate; an XSS issue can expose bearer tokens. | Split styles by feature/tokens and, when the threat model warrants it, move sessions to secure HttpOnly cookies with CSRF protection. |

### Separation of concerns and reuse

Backend reuse is strongest in the auth middleware, Knex connection, mail helper, SEO helpers, and shared route composition. The isolated routing and dashboard modules show the right frontend direction. Reuse remains limited because most UI feature logic lives in one file and routers are coupled directly to both HTTP and SQL. The most valuable first refactoring seam is a shared frontend API client plus feature modules, followed by backend service functions for listings, bookings/payments, and marketplace jobs.

## Getting started

### Prerequisites

- Node.js **18 or later**
- npm
- A reachable PostgreSQL instance and the ability to create a separate test database
- Optional: Cloudinary, Safaricom Daraja, Google Identity/Maps, and SMTP credentials for their respective features

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment variables

Create a local environment file from the template:

```bash
cp .env.example .env
```

On Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

At minimum, configure the following values in `.env`:

```dotenv
DATABASE_URL=postgresql://user:password@host:5432/omari
TEST_DATABASE_URL=postgresql://user:password@host:5432/omari_test
JWT_SECRET=use-a-long-random-production-secret
ALLOWED_ORIGIN=http://localhost:5173
```

The server refuses to start without `DATABASE_URL`. The test suite refuses to run without `TEST_DATABASE_URL`, deliberately preventing accidental use of the primary database. Tables are created/evolved when the backend is started.

Add optional feature credentials as needed:

- `VITE_GOOGLE_MAPS_KEY` and `VITE_GOOGLE_CLIENT_ID` for browser integrations.
- `GOOGLE_CLIENT_ID` for server-side Google token verification.
- `CLOUDINARY_*` for listing photo uploads.
- `MPESA_*` for STK Push and callback/query operations.
- `SMTP_*` for sending reset emails; when absent, reset mail is logged instead.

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

On Windows machines whose PowerShell execution policy blocks `npm.ps1`, use the command wrapper instead:

```powershell
npm.cmd run dev
npm.cmd run build
npm.cmd test
```

### 5. Test

Run API, middleware, routing, SEO, and integration tests:

```bash
npm test
```

Run browser end-to-end tests (the Playwright configuration starts/reuses the development server):

```bash
npm run test:e2e
```

## Testing and deployment

The repository includes Vitest/Supertest coverage for authentication (including registration phone/password-length validation), authorization, listing ownership (including ownership-verification document submission and admin-only file access), alerts/saved/recent/request CRUD, M-Pesa flow safeguards, SEO helpers, routing, admin licence transactions, agent onboarding/CRM access, marketplace booking authorization (including provider-registration phone validation), output-escaping helpers, admin user management (search/role-change/suspend, including live token-revocation behavior), platform overview aggregates, service-provider verification, read-only booking/M-Pesa oversight, the admin audit log, alert-match email notifications, listing fraud/plausibility flags (price outliers and cross-agent duplicate detection), the listing ownership-verification approval transaction, the Kenyan phone normalize/validate helper, dashboard behavior, the ledger posting engine (balanced-entry enforcement, idempotent posting, hold/release transitions, reversal-nets-to-zero), landlord subscription billing, and payout requests (including the `PAYOUTS_ENABLED` kill switch). Playwright covers a persisted saved-property browser smoke test, dashboard route-gating (unauthenticated/wrong-role redirects, and confirming a legitimate admin hard-refreshing the URL directly still gets in), county filtering (directory clicks and the advanced-filter dropdown actually filter, not just navigate), a session-data-leak regression (cached landlord/CRM data is cleared on sign-out so it can't be read by the next person on a shared tab), session-restore resilience (a transient failure retries; a suspended account logs out immediately), real ledger balance/withdraw UI across every earning dashboard, a full real-service-booking lifecycle against a real Safaricom sandbox STK push, the real Privacy Policy/Terms of Service modals, and three further live-found QA fixes (a role-gate race, a duplicate photo-upload listener, and Map Search's dead action button).

The current verification run completed successfully:

```text
Vitest: 27 test files passed, 255 tests passed
Playwright: 19 of 19 e2e tests passed
Vite production build: passed
```

`render.yaml` defines a Render web service. It installs development dependencies for the Vite build, runs `npm run build`, starts with `npm start`, probes `/api/health`, and declares the required production secrets. Set `ALLOWED_ORIGIN` to the assigned public Render URL and provide the PostgreSQL, M-Pesa, Cloudinary, and optional email/Google values in Render's secret environment configuration.

A free-tier beta instance is live at `https://nyumba-zvio.onrender.com`, seeded with sample listings, for early real-user testing while the remaining work below continues. It's on Render's free plan (cold-starts after ~15 minutes idle) with sandbox M-Pesa credentials — no real payments are possible against it.

## Suggested next milestones

1. ~~Patch the marketplace job-status authorization/idempotency issue and add regression tests.~~ Done (`0da555c`).
2. Finish the XSS remediation started in `src/js/rendering.js`: migrate `agent-dashboard.js`, `landlord-dashboard.js`, and the remaining `innerHTML` sites in `app.js`, then establish a CSP-compatible event/rendering pattern (`escapeInlineHandlerValue` is ready but unused).
3. ~~Add admin user management (search, role changes, suspend/reactivate).~~ Done, not yet committed.
4. ~~Add an admin overview/metrics landing page.~~ Done, not yet committed.
5. Extract listing, booking/payment, and authentication frontend features from `app.js` into modules with a shared API client.
6. Introduce versioned database migrations, relational constraints, and indexes before further production data growth.
7. Add request validation, authorization policy tests for every mutating endpoint, structured logging, and production error monitoring.
8. ~~Add service-provider verification.~~ Done, not yet committed — this closed a real live bug: every provider signed up permanently invisible on the marketplace with no way to fix it, confirmed against 7 real accounts in the dev database.
9. ~~Add booking/M-Pesa oversight.~~ Done, not yet committed — read-only by design (see `IMPLEMENTATION_PLAN.md` for why mutation was deliberately left out).
10. ~~Add an audit trail recording which admin took which action.~~ Done, not yet committed.
11. ~~Add analytics/charts to the Overview tab.~~ Done, not yet committed — a 30-day bookings trend and a live-listings-by-county breakdown, built to this project's `dataviz` skill (form-first, color validated against the app's real palette, not eyeballed). This closes out the full admin-dashboard upgrade list: overview, user management, service-provider verification, booking/M-Pesa oversight, audit log, and analytics.
12. ~~Fix county search: the "browse by county" directory listed all 47 counties as clickable but never actually filtered, and the advanced-filter dropdown only had 6 hardcoded options.~~ Done, not yet committed — see `IMPLEMENTATION_PLAN.md` for detail. This is the *third* instance this session of a UI element that looks complete but was never wired up.
13. ~~Wire up Alerts to actually notify: the feature had full CRUD and a `notify_via` preference but nothing ever checked a new listing against saved alerts.~~ Done, not yet committed — surfaced by analyzing an external project's README for transferable ideas at the user's request; see `IMPLEMENTATION_PLAN.md`. The *fourth* instance this session of a UI/feature that looked complete but was never wired up.
14. ~~Wire up real provider contact: the Providers directory was still rendering a hardcoded mock array, and "Contact Provider" was a fake toast with no real action.~~ Done, not yet committed — raised directly by the user; see `IMPLEMENTATION_PLAN.md`. The *fifth* instance this session of a UI/feature that looked complete but was never wired up. Now opens a real WhatsApp/Call/SMS/Email choice against real, admin-verified provider data.
15. ~~Fix a real session-data leak: cached Landlord Portal/Agent CRM data (tenant names, rent status, CRM leads) was never cleared on sign-out, so a shared tab could read a previous landlord's real data through the AI chat assistant.~~ Done, not yet committed — found while reviewing the AI assistant's data access at the user's request; see `IMPLEMENTATION_PLAN.md`. Proven with a live regression test that reproduces the leak with the fix reverted before confirming it's closed.
16. ~~Add listing verification: fraud/plausibility signals (price-outlier and cross-agent duplicate detection surfaced in the existing moderation queue) plus a real ownership-document review workflow (title deed/lease upload, admin approve/reject, a genuine "Verified" badge on public listing cards) — mirroring the existing EARB agent-licence pattern.~~ Done, not yet committed — the `listings.verified`/`verification_tier` columns existed but nothing ever wrote to them; this is the *sixth* instance this session of that bug shape. See `IMPLEMENTATION_PLAN.md` for the design (why fraud flags are computed fresh rather than persisted) and the new `listing_verifications` table/routes.
17. ~~Rebrand the project from Nyumba to OMARI using real supplied brand assets (logo, favicon set).~~ Done, not yet committed — every user-visible surface (header, footer, modals, both dashboard sidebars, emails, SEO meta, AI assistant persona), the `localStorage` session key, and `package.json`/`render.yaml` names updated; the live Render service/URL and GitHub repo name were deliberately left untouched (external, shared-visibility actions outside a code change).
18. Audit the rest of the codebase for the same "hidden, no way to unhide" bug shape — six instances found this session so far (dead `suspended` check, permanently-unverifiable service providers, the dead county browser, the dead alerts pipeline, the fake provider-contact toast, the dead listing-verification columns) is well past coincidence; treat it as a standing category.
19. ~~Validate phone numbers and align password-length requirements between registration and reset.~~ Done, not yet committed — raised directly by the user after finding the sign-up phone field accepted literally any string, silently breaking the M-Pesa/WhatsApp/SMS features that read it back out later. New `server/phone.js` (`normalizeKenyanPhone`/`isValidKenyanPhone`), wired into registration (optional for buyers, required *and* validated for providers/agents/landlords who give one) and provider-profile creation. Registration now enforces the same 8-character password minimum the reset flow already had. While consolidating this, also found and fixed the *same* normalize logic duplicated at 6 call sites in `app.js` down to one shared client-side helper — two of those six had silently drifted to skip the `0`→`254` country-code swap, producing genuinely broken WhatsApp buttons (a landlord's tenant contact button, and the agent CRM lead-follow-up button) for anyone with a local-format number.
20. ~~Add a client-side safety net for a stuck Google Sign-In popup.~~ Done, not yet committed — a real production bug found and reported by the user: the "Continue with Google" popup can open to a blank `accounts.google.com` page and never resolve (a Google-side origin-authorization issue, not fixable from this codebase). Since that's a separate, cross-origin window this app has no handle on, the fix is a visible escape hatch on our own page instead: if window focus doesn't return within 8 seconds of clicking the button, a persistent on-page hint appears pointing to the email/password fallback (a toast wouldn't be seen since the user's attention is on the other window).
21. ~~Add a password show/hide toggle to the sign-in/sign-up/reset-password fields.~~ Done, not yet committed — raised directly by the user; none of the four password fields had one. New `togglePasswordVisibility()` + a `.pw-wrap`/`.pw-eye` CSS pattern, applied consistently across all four.
22. ~~Bring the Map Search page's Tour/Share buttons to real listings everywhere.~~ Done, not yet committed — raised directly by the user, who wanted the same Tour/Share capability outside Map Search (which still runs on mock data). Real listings previously had neither: no photo tour, no working share, and clicking a card opened a one-line toast instead of a detail view. Added a real photo-gallery lightbox (`#m-real-gallery`, honest "no photos yet" fallback rather than the mock system's fake gradient-room tour), real-data Share (`REAL_AD_COPY`, "Verified Listing" claimed only when actually true), and a real detail modal (`#m-real-view`, replacing the toast) — all on `realPropCard()`, so every real grid gets them. Found and fixed a real bug while testing: `_rvId`, a module-scoped variable, was referenced directly inside inline `onclick=""` attributes, which run in global scope and can't see it — fixed with `rvOpenGallery()`/`rvOpenShare()` wrappers on `window`. See `ROADMAP.md` Phase 6. Deliberately out of scope: migrating Map Search itself off mock data (would also need a location-picker added to the listing form, since `lat`/`lng` are never captured today).
23. ~~Replace the five ad-hoc "has this been paid" flags with a real double-entry ledger, and add M-Pesa B2C payouts.~~ Done, not yet committed — see `OMARI_Payment_Ledger_Architecture.docx` for the full design and as-built detail. New `server/ledger.js`, `server/mpesaAuth.js`, `server/mpesaB2C.js`, `server/routes/payouts.js`, and six new tables. Real STK collection now covers all four payment types (bookings, service jobs, rent, landlord subscription premium), each posts a balanced ledger transaction, held funds release on their real trigger event, and agents/landlords/providers can withdraw a real balance. Shipped behind `PAYOUTS_ENABLED=false` pending a real Safaricom Initiator credential — an operational step, not a code gap.
24. ~~Rebuild the services marketplace's "Book Now" flow, which was a client-only mock with no backend behind it.~~ Done, not yet committed — the backend routes it needed were already fully built and simply never called. A real request now creates a real `service_bookings` row, the provider quotes and the customer pays via a real STK push, and the provider completes the job, releasing earnings to their ledger balance. Verified with a Playwright test driving a real browser through the entire lifecycle against the Safaricom sandbox.
25. ~~Convert every Admin list tab (bookings, payments, listings, licences, verifications, providers, commissions, payouts, ledger, users, audit log) from a stack of cards to a numbered table with a summary strip and volume/status/revenue analytics.~~ Done, not yet committed — raised directly by the user via an annotated screenshot of the Booking Oversight tab, with explicit direction to apply the treatment to every list tab at once. One shared server-side aggregation helper (`computeListSummary` in `server/routes/admin.js`) and one shared set of frontend table/chart components (`admin-dashboard.js`) back all eleven tabs. Caught and fixed a real regression in the same pass: four routes had already gained a `{total, data, summary}` response shape while their frontend loaders still assumed a bare array.
26. ~~Scope the strict auth rate limiter away from a signed-in user's own session checks, and make `restoreSession()` resilient to a transient failure.~~ Done, not yet committed — found while investigating a real flaky test: the general `/api/` limiter (not the auth-specific one) was being exhausted by a single clean full-suite test run, and `restoreSession()` was treating that 429 identically to a genuine 401, logging a real user out on a transient hiccup. Fixed both: the strict limiter now only covers register/login/forgot-password/reset-password/google, and `restoreSession()` retries a non-401/403 failure twice before giving up.
