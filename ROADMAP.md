# Nyumba — Production Readiness Roadmap

Status as of 2026-07-30. This is a working document — update the status markers as phases progress, don't let it drift from reality.

## Phase 0 — List a Property + photo upload *(pulled forward, done ahead of schedule)*

**Status: ✅ Done**

- `POST /api/listings` wired to the real "List a Property" form (`index.html` `#list-property`, `submitListing()` in `src/js/app.js`) — previously had zero backend wiring despite the endpoint working.
- Photo upload: `POST /api/listings/:id/photos`, multipart via `multer` memory storage → Cloudinary (`server/routes/listings.js`). Cloud name `dkj2zsvav`, key scoped to `Media Library User` with folder-level `Manager` role on `nyumba/listings` only (not Master Admin) — least-privilege, verified via a real end-to-end test (form fill → upload → Cloudinary URL → renders on the live Properties page).

## Phase 1 — Replace mock data with real backend data

**Status: ✅ Done**

- Buy/Rent: real client-side URL routing (`/for-sale`, `/for-rent`, `/for-sale/:county` etc. via `pushState`/`popstate`), real DB-backed grid (`loadRealProperties`, `realPropCard` in `app.js`), working county + advanced filters, `document.title`/meta description per route.
- Land (`g-land`), Stays Browse (`g-stays`), Stays Corporate tab (`g-corporate-stays`), and the Home page's featured strips (`g-home`, `g-home-stays`) all migrated to a shared `loadListingsGrid(gridId, mode, county, extra, emptyNoun)` helper (generalized from `loadRealProperties`) — real DB-backed cards, verified end-to-end with seeded land/stay listings including real Cloudinary photos.
- Product decision: Stays' Corporate tab shows the same real `type='stay'` listings as Browse (no `target_guest` filtering) — the richer backend for that (`stays_listings` extension table, `/api/stays/ext/listings?target_guest=corporate`) exists server-side but nothing creates those rows yet; building that attachment UI is a separate, deferred feature.
- Land's sub-type filter chips (Residential/Commercial/Agricultural etc.) and Stays' mood chips (Beachfront/Safari/etc.) are intentionally visual-only — no DB field backs them, same precedent as Buy/Rent's non-functional chips.
- Note: still explicitly out of scope: true SSR/prerendering. Client-side routing + meta tags give real URLs and correct titles, but the HTML payload a crawler sees isn't pre-rendered listing content. That's a separate, bigger initiative.
- Newly discovered, deferred: Stays' "Monthly Stays" tab (`g-medium-stays`) still renders a mock `MEDIUM_STAYS` array — wasn't in this phase's original scope, natural follow-up given it'd reuse the same `/api/stays/ext/listings` endpoint as Corporate. Also the Destinations tab uses a local curated `DESTINATIONS` const rather than the existing `/api/stays/ext/destinations` endpoint — low priority, it's place/region info, not listings.
- **Fixed (discovered while verifying the Phase 2 Alerts slice, 2026-07-28)**: a significant site-wide bug in the URL-routing bootstrap (`bootstrapRouteFromUrl`, `app.js`) — on any fresh/deep-linked load of a non-home, non-properties page (`/land`, `/wishlist`, `/alerts`, likely every other generic page route), the boot dispatch ran synchronously before later `const`/`let` declarations in the same module (`PAGE_META`, `wishlist`, etc.) had initialized, throwing a `ReferenceError` and silently leaving the page half-rendered. Root cause: `type="module"` scripts execute in deferred mode, so `document.readyState` is essentially never `'loading'` by the time this code runs, meaning the intended "wait for DOMContentLoaded" branch almost never took effect. Fixed by always deferring the dispatch by one tick. This means **direct/shared links to Land, Stays, Wishlist, and similar pages were silently broken since the original Phase 1 routing work shipped** — worth being aware of if anything was tested via client-side `SP()` calls rather than real URL navigation (which is exactly why this went undetected until now).

## Phase 2 — Saved Properties / Recently Viewed / Alerts / Requests / Bookings persistence

**Status: ✅ Done**

- ✅ **Saved Properties**: new `saved_properties` table + `server/routes/saved-properties.js` (`GET /`, `GET /ids`, `POST /`, `DELETE /:listingId`). Real listing cards (`realPropCard`) now have a working heart button (`toggleSavedListing`), persisted server-side, rehydrated on boot/login via a `SAVED_LISTING_IDS` cache. Verified end-to-end: save → survives hard reload → appears on Wishlist page → un-save removes it.
- ✅ **Recently Viewed**: new `recently_viewed` table + `server/routes/recently-viewed.js` (upsert-on-view via `onConflict().merge()`). Wired into `showRealListingQuickView()`, fire-and-forget, logged-in users only. Home page strip shows real recently-viewed first, mock second.
- **Deliberate design constraint**: both new mechanisms run in parallel with the old in-memory mock mechanism (`wishlist` Set, `tFav()`, `pCard()`, `recentlyViewed` array, `trackView()`) rather than replacing it — that old mechanism is still reachable today through six live surfaces (Bookings page static buttons, Home hero search overlay, Notifications panel, the Map Search page, the Compare feature, and the Recently Viewed strip itself before this change). Migrating all six is a separate, bigger undertaking. Only the two shared page renderers (`renderWish()`, `renderRecentlyViewed()`) were extended to show both sources merged.
- **Discovered, pre-existing, out-of-scope bug**: `OProp(id)` (the old mock property modal opener) throws a null-reference error — `document.getElementById('mp-img')` at `app.js:465` — because `#mp-img` doesn't exist anywhere in `index.html`. Not caused by this or the prior phase's changes; affects all six mock surfaces whenever they try to open the mock detail modal. Not fixed here (out of scope), but worth prioritizing since it likely breaks "View Details" on the Bookings page and similar entry points today.
- ✅ **Alerts**: fixed the `property_type` schema crash (added the missing column + a `paused` column), added `PATCH /api/alerts/:id/pause`. Frontend form fully wired — real create/list/pause/resume/delete, all persisted, verified end-to-end including reload persistence and a graceful signed-out state.
- ✅ **Requests**: new `requests` table + `server/routes/requests.js` (`GET /` public, `POST /` auth-required). Form fields (previously had zero `id` attributes) fully wired, real public feed with proper budget/time-ago formatting and real WhatsApp links. Verified end-to-end including persistence, the public feed staying visible while signed out, and the auth-gate blocking submission (no network call) while signed out.
- ✅ **Bookings** (Stays, Buy, Rent): the checkout flow was actually *broken*, not just mock — `OS_stay`/`OBuy`/`ORent` targeted modals (`m-stay`/`m-buy`/`m-rent`) that didn't exist anywhere in `index.html`, and real listing cards had no Book/Enquire button at all. Rebuilt as three real modals (`m-book-buy`, `m-book-stay`, `m-book-rent`) reading from `REAL_PROPERTIES_CACHE`. Buy is a real viewing-request booking (no payment, matches the original "Viewing Scheduled" semantics). Stay and Rent create a real `bookings` row, then trigger a **real Safaricom M-Pesa STK push** (`POST /api/mpesa/stk`) — verified live against the sandbox, including a real `CheckoutRequestID`. New `m-stk` modal replaces the old 4-digit fake-PIN pattern entirely (a real STK push prompts the user's own phone; an in-browser PIN field would be an anti-pattern) with a poll-based confirmation loop (`POST /api/mpesa/query` every 4s, ~45 attempts). Two real backend bugs found and fixed: `/api/mpesa/query`'s success path never updated the linked `bookings` row (only `/callback` did, which can never reach localhost) — now fixed symmetrically for both success and failure; `GET /api/bookings` had no listing join, so the real bookings page had nothing to show for "Property" — added. The `#bookings` page is now fully real (`renderBookings()`), including a working Cancel action. **Known, accepted verification gap**: full success/failure resolution can't be observed end-to-end without a human approving the prompt on a real sandbox test line — verified instead via the real `CheckoutRequestID` being issued and the poller correctly classifying both "still processing" responses (which can arrive as either a request-level error or, observed live, as a 200 with a non-zero result code — both are now handled) and genuine terminal codes (observed live: `1037`, "DS timeout user cannot be reached").

## Phase 3 — Landlord identity verification

**Status: ⬜ Not started**

- What exists today (from a prior session, predates this roadmap) is EARB *agent* licence verification: `admin.js`'s `agent_licences` moderation queue, `agents.verified` flag. That's agent-specific, not landlord identity/KYC — related infrastructure, not the same feature. A landlord verification flow would need its own schema/queue, though it could probably reuse the same moderation-queue UI pattern.

## Phase 4 — Platform hardening (secrets, tests, SEO/SSR)

**Status: ◐ Partial**

- ✅ Secrets handling for Cloudinary specifically: env-based, `.env` gitignored and confirmed never committed, least-privilege API key. (This was pulled into Phase 0's scope, not done as a general hardening pass — other secrets in the app haven't had the same audit.)
- ⬜ Automated tests: no test directory or framework exists in the repo at all. Not started — would need to pick a framework (e.g. vitest) before writing anything.
- ⬜ True SSR/prerendering for crawler-visible content: not done, deliberately deferred (see Phase 1 note).

---

**Known gap in this document:** the original roadmap conversation referenced "5 phases," but only four are grounded in what's actually traceable through this session's history and the codebase. If there was a 5th phase, its content didn't survive into this write-up — treat this doc as the reconstructed, code-verified version, not a verbatim copy of the original.
