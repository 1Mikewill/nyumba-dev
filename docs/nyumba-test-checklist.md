# nyumba / OMARI — pre-push verification checklist

**Stale — kept as a historical record, not a current checklist.** This was written against `fix/phase1-cleanup`, a branch that was later abandoned (CLAUDE.md records why: nothing kept work flowing back through it once it was forgotten). None of the boxes below were ever checked off. Several of the specific items it describes no longer exist as described — the Stays page's "Host tab" (item 2) had its pricing/KRA tools moved onto a real, dedicated Host Dashboard; the Services page's category chips (item 3) were regrouped into six real categories instead of the original flat six; the Interior Decor page (item 6) was retired entirely, folded into Services; the homepage's "Market snapshot" (item 1) was removed outright as fabricated content. Today's actual pre-push process is simpler and already documented in this project's own `CLAUDE.md`: work happens on `staging`, and "testing before promotion" means the real Vitest + Playwright suites (`npx vitest run`), not a manual checklist like this one. Left below unedited as a record of what pre-launch verification looked like at the time, not updated item-by-item to match current reality.

Branch: `fix/phase1-cleanup` @ `016ea00`. Mark each item Pass / Fail / N/A and add a note on any Fail.

## 0. Build sanity

- [ ] `npm install` runs clean (no peer-dep errors)
- [ ] `npm run dev` starts both Vite and the API with no terminal errors
- [ ] Browser console is clear of errors on initial load of `/`

## 1. Home page (`src/js/pages/home.js`)

- [ ] Hero, search bar, and category grid render on a fresh load of `/`
- [ ] "Featured listings" grid (`g-home`) populates
- [ ] "BnB & Stays" strip (`g-home-stays`) populates
- [ ] "Top Agents" strip (`g-home-agents`) populates
- [ ] Market snapshot, blog preview, diaspora banner, and closing CTA all render
- [ ] Every button on home (`Browse Properties`, `BnB & Stays`, `Find an Agent`, `My Dashboard`, category tiles, `List a Property`, etc.) navigates correctly
- [ ] No console errors

## 2. Stays page (`src/js/pages/stays.js`)

- [ ] First visit to Stays renders header, commission banner, and tabs
- [ ] Browse tab (default) shows the `g-stays` grid populated
- [ ] Filter chips (Beachfront/Safari/Mountain/City/Lakeside/Budget) filter the grid
- [ ] Monthly Stays tab renders, guest-type filters work
- [ ] Destinations tab renders
- [ ] Corporate tab renders, "Register Corporate Account" button works
- [ ] Host tab renders: stats row, dynamic pricing tool, KRA tax report generator, direct booking link (copy + WhatsApp share), verification request button
- [ ] **State persistence**: select a non-default tab, navigate away (e.g. to Properties), come back to Stays — same tab is still active (not reset to Browse)
- [ ] No console errors

## 3. Services page (`src/js/pages/services.js`)

- [ ] On a **fresh page load** (before clicking anything), navigating to Services shows the Book-a-Service grid (`g-svc`) already populated
- [ ] Category chips (Plumbing/Electrical/Cleaning/Carpentry/Landscaping/Security) filter the grid
- [ ] Providers tab: grid loads on click, search box and skill dropdown filter it, "Top Pro only" checkbox works
- [ ] My Bookings tab renders
- [ ] Emergency tab renders, all four emergency category buttons and the WhatsApp hotline button work
- [ ] No console errors

## 4. Routing / role gating (`src/js/routing.js` + `SP()` in `app.js`)

- [ ] Document title updates correctly when navigating: Home, Properties (buy/rent + county), Stays, Land, Agents, Market, Services
- [ ] Visiting a role-gated dashboard URL (e.g. `/admin-dashboard`) while signed out redirects to sign-in with a toast
- [ ] Visiting a role-gated dashboard as the wrong role redirects to home with a toast
- [ ] List Property page: form shows for agent/landlord/admin, permission gate shows for everyone else
- [ ] A deep link on a fresh tab (e.g. `/properties`, `/for-sale/kiambu`) loads the correct page directly
- [ ] Browser back/forward buttons navigate pages correctly (popstate)

## 5. Automated suite

- [ ] `npm test` (Vitest) passes in full, including `tests/no-fake-payment-flow.test.js`
- [ ] `npm run test:e2e` (Playwright) passes in full, including `tests/e2e/dashboard-route-gating.spec.js`

## 6. Service-payment fix (P0 report, not from this thread — confirm it's actually green)

- [ ] Book a Service and the Providers tab both complete a real booking through `bookProvider()` → `submitServiceRequest()` → `payForServiceRequest()` → `startStkPayment()`
- [ ] Interior Decor page "Book Consultation" buttons route into the real Providers tab, pre-filtered by the correct skill
- [ ] A live sandbox M-Pesa STK test against a real provider succeeds from the default view
- [ ] Checked whether the old fake PIN modal ever leaked digits to analytics/session-replay
- [ ] Checked whether any pre-fix fake "successful" booking left stale state in localStorage or My Bookings

## 7. Ops board (roadmap doc, not from this thread — confirm it's actually green)

- [ ] Dev server restarted after the `requireOpsWriteAccess` fix
- [ ] `node scripts/ops-log.js create/start/done` round-trip succeeds against a real work item
- [ ] Ops Board nav entry (Admin → System → Ops Board) opens correctly and matches other admin sections' behavior
- [ ] Kanban and isometric map views both render and stay in sync across two browser tabs in real time
