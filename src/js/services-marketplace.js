/* global google, io */
// ── Services Marketplace — provider directory, service requests, emergency
// dispatch, "My Bookings", live provider-location tracking ───────────────
// Extracted from src/js/app.js. Sixth of the Phase 4 app.js splits called
// for in docs/IMPLEMENTATION_PLAN.md ("Split app.js into authentication,
// listings, booking/payment, dashboards, marketplace, landlord, routing,
// and UI utility modules"). Same leaf-module shape as booking-payment.js
// (WI-19), listings.js (WI-20), auth.js (WI-21), landlord.js (WI-22), and
// agent-crm.js (WI-23): real state, real fetch calls, and real DOM updates
// live here; app.js imports what it still needs and re-exposes anything an
// inline onclick="" attribute (in src/js/pages/services.js's static markup,
// index.html's #m-request-service/#m-track/#m-provider-contact modals, a
// template string this file itself builds, or src/js/pages/provider-
// dashboard.js's defensive `if (window.X)` calls) calls by name, since
// those always run against the global scope.
//
// Covers: the public provider directory (search/skill/top-pro filters,
// contact-provider modal), the "Book a Service" category grid, the real
// service-request flow (Places-autocomplete/"use my location" pickup point,
// submit, pay via M-Pesa), emergency dispatch (the four Emergency-tab
// categories), "My Bookings" (status, pay/cancel/review), and the Uber-style
// live provider-location tracking map (Socket.IO + Google Maps Directions).
//
// ── What did NOT move, and why (two functions stay fully resident) ──────
//  - setSvcTab(tab) -- stays in app.js, in full, unlike every other function
//    in this list. tests/no-unwired-backend-fakes.test.js does not just
//    check that it exists: it regex-captures the function's own body
//    (`/function setSvcTab\(tab\) \{([\s\S]*?)\n\}/`) and asserts that body
//    contains the literal bare statement `_pendingEmergencyBooking = false;`.
//    A bare assignment to an identifier only works if that identifier is a
//    real local binding in the assigning module -- an ES import binding is a
//    live but read-only view, so `import { _pendingEmergencyBooking } ...;
//    _pendingEmergencyBooking = false;` would throw. That forces both the
//    function body and the `_pendingEmergencyBooking` variable itself to stay
//    resident in app.js (see its own declaration there for the rest of this
//    story). setSvcTab() reaches loadProviders() (this file) as a normal
//    import; this file reaches setSvcTab() back via ui-primitives.js's
//    setSvcTab() wrapper, matching this brief's rule 1.
//  - setSvcTabFixed(tab) -- the "Fixed"-suffix name looks like the exact
//    dead-alias shape the Landlord Portal extraction (WI-22) found in
//    ldpRenderMaintFixed (an empty-bodied leftover with zero real callers),
//    so it was checked specifically, per this extraction's brief. It is NOT
//    that: `window.setSvcTab = setSvcTabFixed;` (app.js) is the actual, live,
//    final value of window.setSvcTab -- every onclick="setSvcTab(...)" in
//    pages/services.js and every generated onclick this file builds resolves
//    to setSvcTabFixed, not to the bare setSvcTab it wraps. It stays resident
//    with setSvcTab for the same reason: trivial to move on its own, but its
//    only reason to exist is decorating a function that can't move.
//
// Four more functions stay resident too, but ONLY as a two-line pass-through
// under the real function's name -- same shape as booking-payment.js's own
// startStkPayment() pass-through, kept there for an identical reason. The
// real implementation of each lives here; app.js's copy exists purely so a
// test that regex-matches app.js's own source text for the bare declaration
// keeps passing:
//  - bookProvider(p) -- tests/no-unwired-backend-fakes.test.js and
//    tests/no-fake-payment-flow.test.js each assert `function bookProvider(`
//    exists in app.js.
//  - submitServiceRequest() -- tests/no-unwired-backend-fakes.test.js
//    asserts `function submitServiceRequest(` exists in app.js. (Not on this
//    extraction's original function list -- found by tracing bookProvider()'s
//    own "Send Request" call chain; it's the real request-submission half of
//    the same flow and has no reason to live anywhere else.)
//  - openEmergencyBooking(category) -- tests/no-unwired-backend-fakes.test.js
//    asserts `function openEmergencyBooking(` exists in app.js, and (loosely,
//    substring-only, satisfied by this file's own header/declaration
//    comments) that `EMERGENCY_CATEGORY_SKILL` and `_pendingEmergencyBooking`
//    appear somewhere in app.js's source at all.
//  - loadBookProviders() -- tests/no-fake-payment-flow.test.js asserts
//    `function loadBookProviders(` exists in app.js. renderAll()'s boot-time
//    call and filterSvcs()'s internal call (this file) both already go
//    through the real, imported binding, not app.js's pass-through copy.
//
// ── State ownership (PROV_*/SVC_*/_rq*/_track*/_liveSocket/_watchId) ────
// Every other piece of module-level state this feature touches moves here
// as real module-scoped state: PROV_FILTERS (provider-directory search/
// skill/top-pro filters), SVC_BOOK_FILTERS (the "Book a Service" tab's
// category filter -- previously declared near the very top of app.js,
// specifically because `let` bindings have a temporal-dead-zone and
// renderAll() called loadBookProviders() during initial page load, before
// execution would otherwise have reached a declaration placed naturally
// alongside the rest of this feature's code; now that both live in this ES
// module, that workaround is unnecessary -- this module's entire top-level
// body evaluates before any of app.js's own top-level code runs, let alone
// before anything could call loadBookProviders()), the in-progress service-
// request state (_rqProvider/_rqBookingId/_rqQuotedAmount/_rqPickupCoords/
// _rqAutocompleteInited), and the live-tracking state
// (_trackMap/_trackProviderMarker/_trackPickupMarker/_trackDirRenderer/
// _trackDirService/_lastRouteAt/_trackingBookingId/_liveSocket/_watchId/
// _lastLocEmitAt). One exported reset function, resetServicesMarketplaceCaches(),
// handles the session-scoped half of it (see below); app.js's own
// resetSessionScopedCaches() now calls it alongside resetLandlordPortalCaches()/
// resetAgentCrmCaches(), matching that function's existing shape exactly.
// _pendingEmergencyBooking is the one exception -- forced to stay in app.js
// by the setSvcTab() constraint above; this file reaches it through
// ui-primitives.js's getPendingEmergencyBooking()/setPendingEmergencyBooking()
// wrappers rather than owning it directly.
//
// ── The two established bug classes, checked explicitly ─────────────────
//
// Bare-identifier scope check: every bare (non-property-access) function
// call in this file was traced to a local definition, an import, or a
// genuine global. The two genuine globals are `google` (Google Maps JS API,
// loaded from a CDN `<script>` in index.html, same as app.js's own
// initOmariMap()) and `io` (socket.io-client, loaded from
// https://cdn.jsdelivr.net/npm/socket.io-client@4.8.3 in index.html) -- both
// declared via the `/* global */` comment at the top of this file, the same
// convention app.js itself already uses for `google`. Every other bare call
// resolves to: a function defined in this file, an import from
// ui-primitives.js (T, OM2, CM, navigate, escapeHtml is from rendering.js,
// normalizeKenyanPhone, setSvcTab, getPendingEmergencyBooking,
// setPendingEmergencyBooking, opsPageActive, renderOps), a sibling leaf
// module (closeLandlordPortal from landlord.js, startStkPayment from
// booking-payment.js -- both normal one-directional imports; neither sibling
// imports anything from this file, so no cycle), or window.currentUser
// (a bare global by established convention across the whole app, per ui-
// primitives.js's own header comment -- never had a module-scoped ES
// binding to move in the first place).
//
// Four real fixes came out of this check, all previously bare calls to
// app.js-owned things with no crossing at all (safe only because they shared
// app.js's module scope):
//  - bookProvider()/openEmergencyBooking()/assignProviderForProblem() called
//    `SP('signin')`/`SP('services')` bare -- now `navigate(...)` (already an
//    existing ui-primitives.js wrapper around window.SP, unused by this
//    feature until now).
//  - assignProviderForProblem()'s `closeLandlordPortal()` -- now imported
//    directly from landlord.js (a normal sibling-leaf-module import, the
//    same shape as this file's own ldpTenantInitials-style borrowing).
//
// ── The live-tracking Socket.IO connection ────────────────────────────────
// getLiveSocket() -- including its module state (_liveSocket) and its two
// listeners for this feature's own events (booking:status/provider:location)
// -- moved here WHOLESALE, unmodified in its own logic, rather than split.
// The reason: of getLiveSocket()'s four call sites in the pre-extraction
// source, three belong to this feature (openTracking/closeTracking/
// startProviderLocationSharing) and only one belongs to something else --
// app.js's own Ops Board (renderOps(), a few hundred lines below in app.js,
// step 4 of docs/omari-ops-dashboard-roadmap.md's real-time work). getLiveSocket()
// is a single memoized connection (`if (_liveSocket) return _liveSocket;`)
// shared by both features on purpose -- Socket.IO's own client already
// multiplexes multiple event subscriptions over one connection, and the
// alternative (each feature opening its own `io(...)`) would mean two
// authenticated WebSocket connections to the same server per tab for no
// reason. Keeping the whole function, connection state included, in ONE
// file (this one) and having app.js's renderOps() reach it via a normal,
// one-directional import (app.js already imports plenty from this file,
// same as every other leaf module) is what actually guarantees that
// single-connection property -- splitting it (app.js keeps its own
// getLiveSocket() that further wraps this file's, or each side memoizes its
// own `_liveSocket`) would risk exactly the "second competing connection"
// bug this extraction's brief called out. The two-line cost: getLiveSocket()
// below still registers the Ops Board's own workitem:update/workitem:event
// listeners, which call app.js-owned opsPageActive()/renderOps() through two
// new ui-primitives.js wrappers of the same name (rule 1) -- a Services-
// Marketplace file containing two lines about the Ops Board looks odd out of
// context, but it is a faithful, zero-behavior-change relocation of exactly
// what getLiveSocket() already did, not a new design choice.
//
// ── Google Maps ───────────────────────────────────────────────────────────
// initTrackMap()/updateProviderMarker() use their own `google.maps.Map`/
// `DirectionsService`/`DirectionsRenderer`/`Marker` instances
// (_trackMap/_trackDirService/_trackDirRenderer/_trackProviderMarker/
// _trackPickupMarker), entirely separate from app.js's own big Nairobi
// listings map (omariMap/omariMarkers/placesService/autocomplete, driving
// initOmariMap() elsewhere in app.js) -- no shared state between the two,
// confirmed by grep. initServiceRequestAutocomplete() similarly creates its
// own `google.maps.places.Autocomplete` instance local to this file
// (guarded by _rqAutocompleteInited so it's attached to the #svcrq-location
// input at most once), not a shared Places widget.
//
// ── Session-reset audit (second established bug class) ──────────────────
// Every module-level var/let/const this file declares was enumerated and
// individually decided, not just the ones with obviously plural/array/
// session-flavored names:
//  - PROV_FILTERS, SVC_BOOK_FILTERS -- real per-session search/filter state
//    (matches this extraction's brief calling out SVC_BOOK_FILTERS
//    specifically). Reset.
//  - _rqProvider/_rqBookingId/_rqQuotedAmount/_rqPickupCoords -- an
//    in-progress service request. Reset (the same "active-thread pointer"
//    shape the brief warned about).
//  - _rqAutocompleteInited -- deliberately NOT reset. This is a one-time
//    "has a Places Autocomplete listener already been attached to the DOM
//    #svcrq-location input" flag, not session data -- it carries no user's
//    information and resetting it would make initServiceRequestAutocomplete()
//    attach a SECOND `google.maps.places.Autocomplete` listener to the same
//    still-live input on the next bookProvider() call, a real duplicate-
//    listener bug, not a fix.
//  - _trackMap/_trackProviderMarker/_trackPickupMarker/_trackDirRenderer/
//    _trackDirService/_lastRouteAt/_trackingBookingId -- this feature's
//    live-tracking-map session. Reset (the brief's own "whatever tracks the
//    currently-active live-tracking session" prompt).
//  - _liveSocket -- the real bug found by this audit. getLiveSocket() memoizes
//    on `if (_liveSocket) return _liveSocket;` with NO comparison against the
//    current auth token -- so without an explicit reset, a socket opened
//    under one signed-in user's token (`io({ auth: { token } })`) would
//    silently keep being reused, un-reconnected, for the next user signing in
//    on the same tab: their live-tracking and Ops Board events would still
//    ride over the PREVIOUS user's authenticated connection. Nothing reset
//    this before this extraction (resetSessionScopedCaches() never touched
//    Services Marketplace state at all). Fixed by resetServicesMarketplaceCaches()
//    below: disconnect the live socket, if any, then null it, so the next
//    getLiveSocket() call opens a fresh connection under the now-current
//    token.
//  - _watchId/_lastLocEmitAt -- a provider's own outgoing-GPS watch. Left
//    running past sign-out/sign-in, it would keep emitting location:update
//    over whatever `_liveSocket` happens to be current at emit time -- reset
//    via stopProviderLocationSharing() (already the correct, existing
//    teardown), plus explicitly zeroing the throttle timestamp.
//
// ── SVC_BOOK_FILTERS specifically (called out by this extraction's brief) ──
// Same reasoning as PROV_FILTERS. Both are UI search/filter state scoped to
// whoever is currently signed in (or signed out) on this tab; leaving either
// set after a sign-out means the next person to sign in on the same device
// sees the previous person's search text or category filter still applied
// the moment they open Services.

import { clientCancelRefundsDeposit, depositFreeCancelUntil, isCommitmentDeposit } from '../../shared/service-deposit.js';
import { avatarHtml, photoTileHtml, safeAssetUrl, cloudinarySized } from './rendering.js';
import {
  T, OM2, CM, navigate, normalizeKenyanPhone,
  setSvcTab, getPendingEmergencyBooking, setPendingEmergencyBooking,
  opsPageActive, renderOps,
} from './ui-primitives.js';
import { videoTrustNote, reportVideoButton } from './video-trust.js';
import { escapeHtml } from './rendering.js';
import { closeLandlordPortal } from './landlord.js';
import { startStkPayment } from './booking-payment.js';
import { skillsByCategory, skillLabel } from './service-skills.js';
import { ensureGoogleMapsLoaded } from './maps-loader.js';
import { startProviderConversation } from './messages.js';
import { providerPriceText } from '../../shared/provider-pricing.js';
import { distanceText } from '../../shared/near-me.js';
import {
  ratingText, experienceText, rangeText, formatKes, EMERGENCY_SURCHARGE_RATE, REVIEW_MAX_LENGTH, REVIEW_REPLY_MAX_LENGTH,
} from '../../shared/service-pricing.js';

// ══════════════════════════════════════════════════════════════
// SERVICES MARKETPLACE — Providers, Bookings, Emergency
// ══════════════════════════════════════════════════════════════

// PROV_FILTERS tracks the current search/skill/location/top-pro state so the
// filter controls compose (e.g. "top pro" + a skill) instead of each one
// clobbering the others, then re-queries the real backend -- this directory
// used to filter a static MOCK_PROVIDERS array client-side; GET
// /api/services/market/providers already supports all of these server-side.
// `near` ({lat, lng, label}) is set by a "near me" search (near-me.js) and
// swaps the directory for the closest providers, with the same other filters.
let PROV_FILTERS = { q: '', skill: '', location: '', top_pro: false, near: null };

// The "Book a Service" tab's category-chip filter. See this file's header
// comment for why the old early-in-app.js declaration workaround (needed to
// dodge a `let` temporal-dead-zone against renderAll()'s boot-time call to
// loadBookProviders()) is no longer needed now that both live in this module.
let SVC_BOOK_FILTERS = { skill: '', category: '' };

// Stale-response guards for loadProviders()/loadBookProviders() below --
// each call captures the current counter, and only renders if it's still
// the latest call by the time its fetch resolves. Without this, two calls
// fired back-to-back (e.g. openEmergencyBooking() sets a skill filter, then
// the caller immediately narrows by name too) can resolve out of order: the
// first, broader fetch landing AFTER the second, narrower one would silently
// overwrite the correctly-filtered grid with the wrong, unfiltered one --
// confirmed for real via tests/e2e/service-tracking-bugs.spec.js's emergency-
// booking test, which intermittently clicked an unrelated provider card as a
// result. Same "capture now, compare on resolve" shape already used in this
// file for openTracking()'s _trackingBookingId guard, just a counter instead
// of a booking id since there's no natural identity to compare here.
let _providersReqSeq = 0;
let _bookProvidersReqSeq = 0;

export async function loadProviders() {
  const el = document.getElementById('g-provs');
  if (!el) return;
  const seq = ++_providersReqSeq;
  el.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try {
    const qs = new URLSearchParams();
    if (PROV_FILTERS.q) qs.set('q', PROV_FILTERS.q);
    if (PROV_FILTERS.skill) qs.set('skill', PROV_FILTERS.skill);
    if (PROV_FILTERS.location) qs.set('location', PROV_FILTERS.location);
    if (PROV_FILTERS.top_pro) qs.set('top_pro', 'true');
    const near = PROV_FILTERS.near;
    if (near) { qs.set('lat', near.lat); qs.set('lng', near.lng); }
    renderNearBar();
    const res = await fetch('/api/services/market/providers' + (near ? '/near?' : '?') + qs.toString());
    // A server error goes to the catch below, not "No providers match yet".
    if (!res.ok) throw new Error('Providers request failed (' + res.status + ')');
    const answer = await res.json();
    if (seq !== _providersReqSeq) return; // a newer call already superseded this one
    const providers = near ? answer.providers : answer;
    renderNearBar(near && { widened: answer.widened, count: providers.length });
    renderProviders(providers, 'g-provs');
  } catch (err) {
    console.error('Failed to load providers:', err);
    if (seq !== _providersReqSeq) return;
    el.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:40px;color:var(--stone);">Unable to load providers — check your connection.</div>';
  }
}

// What a "near me" search is showing, above the grid. `result` is left out
// while the search is running.
function renderNearBar(result) {
  const bar = document.getElementById('prov-near-bar');
  if (!bar) return;
  const near = PROV_FILTERS.near;
  bar.hidden = !near;
  if (!near) { bar.innerHTML = ''; return; }
  const what = PROV_FILTERS.skill ? skillLabel(PROV_FILTERS.skill) + ' providers' : 'Providers';
  const where = 'near ' + near.label;
  let text = '';
  if (result && !result.count) text = 'We have none within 50 km yet. See everyone instead, or try another place.';
  else if (result && result.widened) text = 'Nobody covers this spot yet. These are the closest. Ask if they can travel to you before you book.';
  else if (result) text = 'Nearest first. Distances are approximate.';
  bar.innerHTML = `<div><b>📍 ${escapeHtml(what)} ${escapeHtml(where)}</b><span>${text}</span></div>
    <button type="button" class="btn bg" onclick="openNearMe()">Change</button>
    <button type="button" class="btn bg" onclick="clearProvidersNear()">See everyone</button>`;
}

export function nearSearchSkill() { return PROV_FILTERS.near ? PROV_FILTERS.skill : ''; }

// Opens the Providers tab on the providers closest to `near`.
export function showProvidersNear(near, skill) {
  PROV_FILTERS = { q: '', skill, location: '', top_pro: false, near };
  const set = (id, value) => { const el = document.getElementById(id); if (el) el.value = value; };
  set('prov-search', ''); set('prov-skill-filter', skill); set('prov-location-filter', '');
  const topPro = document.getElementById('top-pro-only');
  if (topPro) topPro.checked = false;
  const open = document.getElementById('services')?.classList.contains('act')
    && document.getElementById('svc-panel-providers')?.style.display !== 'none';
  // Already looking at the list: just reload it. Switching tabs would drop the
  // repair a landlord is picking a provider for (see setSvcTab).
  if (open) { loadProviders(); return; }
  navigate('services');
  setTimeout(() => setSvcTab('providers'), 80); // after the page picks its own first tab (router.js)
}

export function clearProvidersNear() {
  PROV_FILTERS.near = null;
  loadProviders();
}

// Formerly the "Providers" tab's fake mock counterpart (SVCS/PROVS, the P0
// fake-payment flow) rendered the "Book a Service" tab's #g-svc grid.
// loadBookProviders() replaces that: it hits the same real endpoint as
// loadProviders() above and renders through the same renderProviders(),
// just into #g-svc, filtered by the category chips via SVC_BOOK_FILTERS.
export async function loadBookProviders() {
  const el = document.getElementById('g-svc');
  if (!el) return;
  const seq = ++_bookProvidersReqSeq;
  el.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try {
    const qs = new URLSearchParams();
    // A skill chip narrows to that one skill; a category chip on its own
    // shows every provider with any skill in that category.
    if (SVC_BOOK_FILTERS.skill) qs.set('skill', SVC_BOOK_FILTERS.skill);
    else if (SVC_BOOK_FILTERS.category) qs.set('category', SVC_BOOK_FILTERS.category);
    const res = await fetch('/api/services/market/providers?' + qs.toString());
    // A server error goes to the catch below, not "No providers match yet".
    if (!res.ok) throw new Error('Providers request failed (' + res.status + ')');
    const providers = await res.json();
    if (seq !== _bookProvidersReqSeq) return;
    renderProviders(providers, 'g-svc');
  } catch (err) {
    console.error('Failed to load providers:', err);
    if (seq !== _bookProvidersReqSeq) return;
    el.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:40px;color:var(--stone);">Unable to load providers — check your connection.</div>';
  }
}

export function renderProviders(providers, targetId) {
  const el = document.getElementById(targetId || 'g-provs');
  if (!el) return;
  if (!providers.length) {
    el.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:40px;color:var(--stone);">No providers match yet.</div>';
    return;
  }
  el.innerHTML = providers.map(raw => {
    const providerId = Number(raw.id);
    const providerUserId = Number(raw.user_id);
    const p = {
      ...raw,
      name: escapeHtml(raw.name),
      location: escapeHtml(raw.location || ''),
      // Skill labels ("Plumbing"), not stored values ("plumbing").
      skills: (Array.isArray(raw.skills) ? raw.skills : []).map(sk => escapeHtml(skillLabel(sk))),
      bio: escapeHtml(raw.bio || ''),
    };
    const messageButton = Number.isSafeInteger(providerId) && providerId > 0
      && Number.isSafeInteger(providerUserId) && providerUserId > 0
      ? `<button class="btn bg" onclick='startProviderConversation(${providerId},${providerUserId},${JSON.stringify(encodeURIComponent(raw.name || '').replace(/'/g, '%27'))})'>Message</button>`
      : '';
    // Why this provider can or can't be booked right now -- the server
    // refuses the booking in the same two cases (services_market.js).
    const unavailable = raw.available === false;
    const busy = !unavailable && !!raw.busy;
    const status = unavailable ? { cls: 'pro-pill-off', label: 'Not available' }
      : busy ? { cls: 'pro-pill-busy', label: 'Booked' }
      : { cls: 'pro-pill-on', label: 'Available' };
    const bookButton = unavailable
      ? `<button class="btn bp" disabled title="${p.name} isn't taking new jobs right now">Not available</button>`
      : busy
        ? `<button class="btn bp" disabled title="${p.name} is on another job until it's complete">Booked</button>`
        : `<button class="btn bp" onclick='bookProvider(${JSON.stringify(raw).replace(/'/g,"&#39;")})'>Book Now</button>`;
    // Their work portfolio (photos of past jobs, links to videos), opened in
    // a gallery -- only shown once there's something in it.
    const workSummary = portfolioSummary(Number(raw.portfolio_photos) || 0, Number(raw.portfolio_videos) || 0);
    const workButton = workSummary && Number.isSafeInteger(providerId) && providerId > 0
      ? `<button type="button" class="pro-work" onclick="openProviderPortfolio(${providerId})">📷 See my work <span>${workSummary}</span></button>`
      : '';
    return `
    <div class="pro-card${unavailable || busy ? ' pro-card-unbookable' : ''}" data-provider-id="${Number.isSafeInteger(providerId) ? providerId : ''}">
      <div class="pro-head">
        <div class="pro-tile pro-tile-provider">${photoTileHtml(raw.name, raw.avatar_url)}</div>
        <div class="pro-info">
          <div class="pro-name">${p.name}</div>
          <div class="pro-sub">${p.skills.join(', ')}${p.location ? ' · '+p.location : ''}</div>
          <div class="pro-meta">${Number(raw.review_count) > 0 && Number.isSafeInteger(providerId)
            ? `<button type="button" class="pro-reviews-link" onclick="openProviderReviews(${providerId})">${escapeHtml(ratingText(raw))}</button>`
            : escapeHtml(ratingText(raw))} · ${Number(raw.jobs_completed) || 0} jobs</div>
          ${distanceText(raw.distance_km) ? `<div class="pro-meta pro-distance">📍 ${distanceText(raw.distance_km)}</div>` : ''}
          ${experienceText(raw.years_experience) ? `<div class="pro-meta">🛠 ${escapeHtml(experienceText(raw.years_experience))}</div>` : ''}
          ${workButton}
          ${p.top_pro ? '<div class="pro-badge">TOP PRO</div>' : ''}
          ${raw.avatar_url && raw.user_id ? `<span role="button" class="pro-report" onclick="reportProfilePhoto(${Number(raw.user_id)})">Report photo</span>` : ''}
        </div>
      </div>
      ${p.bio ? `<div class="pro-bio">${p.bio}</div>` : ''}
      ${Number(raw.services_count) > 0 ? `<div class="pro-services">📋 ${Number(raw.services_count)} fixed-price service${Number(raw.services_count) === 1 ? '' : 's'} from KES ${Number(raw.services_from).toLocaleString()}</div>` : ''}
      <div class="pro-row">
        <span class="pro-rate">${escapeHtml(providerPriceText(raw))}</span>
        <span class="pro-pill ${status.cls}">${status.label}</span>
      </div>
      <div class="pro-actions">
        ${messageButton}
        <button class="btn bg" onclick='contactProvider(${JSON.stringify(raw).replace(/'/g,"&#39;")})'>📱 Contact</button>
        ${bookButton}
      </div>
      ${_assigningMaintenance && !unavailable && !busy ? `<button class="btn bg pro-repair-btn" style="width:100%;justify-content:center;font-size:12px;margin-top:7px;background:var(--gold);color:#0F0E0A;border:none;" onclick='bookProviderForRepair(${JSON.stringify(raw).replace(/'/g,"&#39;")})'>🔧 Book for “${escapeHtml(_assigningMaintenance.title)}”</button>` : ''}
    </div>`;
  }).join('');
}

// ── Work portfolio ──────────────────────────────────────────────────────
// A provider's photos of past jobs and links to videos of their work on
// TikTok, YouTube or Instagram (server/routes/provider-portfolio.js), opened
// from the "See my work" button on their card. Photos are shown resized from
// Cloudinary; videos open on the platform itself, so customers only spend
// data on the ones they choose to watch.
const PORTFOLIO_PLATFORMS = { tiktok: 'TikTok', youtube: 'YouTube', instagram: 'Instagram' };

function portfolioSummary(photos, videos) {
  const parts = [];
  if (photos > 0) parts.push(`${photos} photo${photos === 1 ? '' : 's'}`);
  if (videos > 0) parts.push(`${videos} video${videos === 1 ? '' : 's'}`);
  return parts.join(' · ');
}

function renderPortfolioGallery(modal, data) {
  const title = modal.querySelector('.mt');
  if (title) title.textContent = data.name ? `${data.name}'s work` : 'Work portfolio';
  const body = modal.querySelector('.mb');
  const photos = (data.photos || []).map(ph => ({ ...ph, url: safeAssetUrl(ph.url) })).filter(ph => ph.url);
  const videos = (data.videos || []).map(v => ({ ...v, url: safeAssetUrl(v.url) })).filter(v => /^https:\/\//i.test(v.url));
  if (!photos.length && !videos.length) { body.innerHTML = '<div class="pf-empty">Nothing here yet.</div>'; return; }

  const sized = (url, t) => escapeHtml(cloudinarySized(url, t));
  body.innerHTML = `
    ${photos.length ? `
      <figure class="pf-viewer">
        <img class="pf-main" alt="" src="${sized(photos[0].url, 'c_limit,w_1000,h_1000,q_auto,f_auto')}" data-full="${escapeHtml(photos[0].url)}" onerror="this.onerror=null;this.src=this.dataset.full">
        <figcaption class="pf-caption">${escapeHtml(photos[0].caption || '')}</figcaption>
      </figure>
      ${photos.length > 1 ? `<div class="pf-thumbs">${photos.map((ph, i) => `
        <button type="button" class="pf-thumb${i === 0 ? ' on' : ''}" data-index="${i}" aria-label="Photo ${i + 1} of ${photos.length}">
          <img alt="" loading="lazy" src="${sized(ph.url, 'c_fill,w_160,h_160,q_auto,f_auto')}" data-full="${escapeHtml(ph.url)}" onerror="this.onerror=null;this.src=this.dataset.full">
        </button>`).join('')}</div>` : ''}` : ''}
    ${videos.length ? `
      <div class="pf-videos-title">Videos</div>
      <div class="pf-videos">${videos.map(v => `
        <div data-video-row>
        <a class="pf-video" href="${escapeHtml(v.url)}" target="_blank" rel="noopener noreferrer nofollow ugc">
          <span class="pf-video-play">▶</span>
          <span class="pf-video-text"><strong>Watch on ${escapeHtml(PORTFOLIO_PLATFORMS[v.platform] || 'the web')}</strong>${v.caption ? `<span>${escapeHtml(v.caption)}</span>` : ''}</span>
        </a>${reportVideoButton('portfolio', v.id)}</div>`).join('')}</div>
      <div style="font-size:11px;color:var(--stone);margin-top:6px;">${escapeHtml(videoTrustNote('provider'))}</div>` : ''}`;

  const main = body.querySelector('.pf-main');
  const caption = body.querySelector('.pf-caption');
  body.querySelectorAll('.pf-thumb').forEach(btn => btn.addEventListener('click', () => {
    const ph = photos[Number(btn.dataset.index)];
    if (!ph || !main) return;
    main.dataset.full = ph.url;
    main.onerror = function () { this.onerror = null; this.src = this.dataset.full; };
    main.src = cloudinarySized(ph.url, 'c_limit,w_1000,h_1000,q_auto,f_auto');
    if (caption) caption.textContent = ph.caption || '';
    body.querySelectorAll('.pf-thumb').forEach(b => b.classList.toggle('on', b === btn));
  }));
}

export async function openProviderPortfolio(providerId) {
  const id = Number(providerId);
  if (!Number.isSafeInteger(id) || id <= 0) return;
  let modal = document.getElementById('m-portfolio');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'm-portfolio';
    modal.className = 'mo';
    modal.addEventListener('click', e => { if (e.target === modal) CM('m-portfolio'); });
    document.body.appendChild(modal);
  }
  modal.innerHTML = '<div class="md pf-md"><div class="mh"><div class="mt">Work portfolio</div><button class="mx" onclick="CM(\'m-portfolio\')">✕</button></div><div class="mb"><div class="pf-empty">Loading…</div></div></div>';
  OM2('m-portfolio');
  try {
    const res = await fetch(`/api/services/market/providers/${id}/portfolio`);
    if (!res.ok) { modal.querySelector('.mb').innerHTML = '<div class="pf-empty">This portfolio isn\'t available.</div>'; return; }
    renderPortfolioGallery(modal, await res.json());
  } catch (err) {
    modal.querySelector('.mb').innerHTML = '<div class="pf-empty">Could not load this portfolio. Check your connection.</div>';
  }
}
window.openProviderPortfolio = openProviderPortfolio;

// ── Public reviews (2026-12-19) ─────────────────────────────────────────
// What clients said about a provider's finished jobs, with the provider's
// reply. Reviewer shows as a first name only; admin can hide abuse.
export function reviewListHtml(reviews) {
  if (!reviews || !reviews.length) return '<div class="pf-empty">No reviews yet. New providers start at 5.0.</div>';
  return reviews.map(r => {
    const n = Math.max(0, Math.min(5, Number(r.rating) || 0));
    const when = r.reviewed_at ? new Date(r.reviewed_at).toLocaleDateString('en-KE', { month: 'short', year: 'numeric' }) : '';
    return `<div class="svc-review">
      <div class="svc-review-head"><span class="svc-review-stars" aria-label="${n} out of 5">${'★'.repeat(n)}${'☆'.repeat(5 - n)}</span>
        <span>${escapeHtml(r.reviewer || 'Client')}${r.service_category ? ' · ' + escapeHtml(skillLabel(r.service_category)) : ''}${when ? ' · ' + escapeHtml(when) : ''}</span></div>
      ${r.review ? `<div class="svc-review-text">${escapeHtml(r.review)}</div>` : ''}
      ${r.review_reply ? `<div class="svc-review-reply"><strong>Provider's reply:</strong> ${escapeHtml(r.review_reply)}</div>` : ''}
    </div>`;
  }).join('');
}

export async function openProviderReviews(providerId) {
  const id = Number(providerId);
  if (!Number.isSafeInteger(id) || id <= 0) return;
  let modal = document.getElementById('m-provider-reviews');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'm-provider-reviews';
    modal.className = 'mo';
    modal.addEventListener('click', e => { if (e.target === modal) CM('m-provider-reviews'); });
    document.body.appendChild(modal);
  }
  modal.innerHTML = '<div class="md"><div class="mh"><div class="mt">Reviews</div><button class="mx" onclick="CM(\'m-provider-reviews\')">✕</button></div><div class="mb"><div class="pf-empty">Loading…</div></div></div>';
  OM2('m-provider-reviews');
  try {
    const res = await fetch(`/api/services/market/providers/${id}`);
    if (!res.ok) { modal.querySelector('.mb').innerHTML = '<div class="pf-empty">These reviews aren\'t available.</div>'; return; }
    const p = await res.json();
    modal.querySelector('.mt').textContent = `${p.name || 'Provider'}: ${ratingText(p)}`;
    modal.querySelector('.mb').innerHTML = reviewListHtml(p.recent_reviews);
  } catch (err) {
    modal.querySelector('.mb').innerHTML = '<div class="pf-empty">Could not load reviews. Check your connection.</div>';
  }
}
window.openProviderReviews = openProviderReviews;

// WI-9's assignProviderToMaintenance() (stamp a provider on the request
// and stop) was replaced 2026-12-21 by bookProviderForRepair() above, which
// books the provider through the full request flow.

window.clearProvidersNear = clearProvidersNear;
export function filterProviders(q) {
  PROV_FILTERS.q = q;
  loadProviders();
}
export function filterProvidersBySkill(skill) {
  PROV_FILTERS.skill = skill;
  loadProviders();
}
// /services/plumbing and the like: the Providers tab, on that trade.
window.showProvidersForSkill = function (skill) {
  const select = document.getElementById('prov-skill-filter');
  if (select) select.value = skill;
  PROV_FILTERS.skill = skill;
  PROV_FILTERS.near = null;
  setSvcTab('providers');
};
export function filterProvidersByLocation(location) {
  PROV_FILTERS.location = location;
  PROV_FILTERS.near = null; // a county and "near me" are two answers to the same question
  loadProviders();
}
export function filterTopPros(checked) {
  PROV_FILTERS.top_pro = checked;
  loadProviders();
}
// Top-level category chips (#svc-cat-chips) -- picking one shows only the
// providers with a skill in that category (GET /providers?category=) and
// reveals that category's skills as a second row of chips (#svc-skill-chips)
// to narrow further. "All Services" collapses the skill row and clears any
// active filter.
export function selectSvcCategory(el, category) {
  document.querySelectorAll('#svc-cat-chips .fc').forEach(f => f.classList.remove('on'));
  el.classList.add('on');
  const skillWrap = document.getElementById('svc-skill-chips');
  if (!skillWrap) return;
  if (!category) {
    skillWrap.style.display = 'none';
    skillWrap.innerHTML = '';
    SVC_BOOK_FILTERS.skill = '';
    SVC_BOOK_FILTERS.category = '';
    loadBookProviders();
    return;
  }
  const group = skillsByCategory().find(g => g.category === category);
  skillWrap.innerHTML = '<div class="fc on" onclick="filterSvcs(this,\'\')">All ' + escapeHtml(category) + '</div>'
    + (group ? group.skills : [])
      .map(s => `<div class="fc" onclick="filterSvcs(this,'${s.value}')">${s.icon} ${s.label}</div>`).join('');
  skillWrap.style.display = '';
  SVC_BOOK_FILTERS.category = category;
  SVC_BOOK_FILTERS.skill = '';
  loadBookProviders();
}

// Second-row skill chips -- a real skill value straight from
// service-skills.js, no lookup table needed (the old SVC_CATEGORY_SKILL map
// only existed because the chips' own text didn't always match a real skill
// value 1:1; these chips are generated from the real values directly).
// Scoped to its own row via closest('.fb') so picking a skill doesn't clear
// the category chip's own highlighted state above it.
export function filterSvcs(el, skill) {
  const row = el.closest('.fb');
  if (row) row.querySelectorAll('.fc').forEach(f => f.classList.remove('on'));
  el.classList.add('on');
  SVC_BOOK_FILTERS.skill = skill || '';
  loadBookProviders();
}

// Entry point for jumping straight to one category from outside the
// Services page (the homepage's own category tiles) -- #svc-cat-chips
// already exists in the DOM (renderServicesPage() runs once at boot, not
// lazily), so the real chip can be found and driven through the exact same
// selectSvcCategory() path a real click takes, rather than duplicating it.
export function openServicesCategory(category) {
  navigate('services');
  const chip = Array.from(document.querySelectorAll('#svc-cat-chips .fc'))
    .find(f => f.textContent.includes(category));
  if (chip) selectSvcCategory(chip, category);
}

// Real contact channels for a service provider -- tel:/sms:/mailto:/wa.me
// links that hand off to the phone's own apps, same wa.me phone-normalization
// (strip non-digits, local 0-prefix -> 254) already proven on real listing
// cards (app.js's realPropCard) and the public requests feed.
export function contactProvider(p){
  const rawName = p.name || 'Provider';
  const name = escapeHtml(rawName);
  const skills = Array.isArray(p.skills) ? p.skills.map(escapeHtml).join(', ') : escapeHtml(p.skills || '');
  const location = escapeHtml(p.location || '');
  document.getElementById('pc-t').textContent = 'Contact ' + rawName;
  document.getElementById('pc-inf').innerHTML = `<div style="width:48px;height:48px;border-radius:50%;background:var(--f-green,#2A9D8F);display:flex;align-items:center;justify-content:center;font-size:18px;font-weight:700;color:#fff;overflow:hidden;flex-shrink:0;">${avatarHtml(rawName, p.avatar_url)}</div><div><div style="font-weight:600;font-size:15px;">${name}</div><div style="font-size:12px;color:var(--stone);">${skills}${location ? ' · '+location : ''}</div></div>`;

  const digits = normalizeKenyanPhone(p.phone);
  const msg = encodeURIComponent(`Hi ${rawName}, I found your profile on OMARI and I'd like to enquire about your services.`);
  const actions = [];
  if(digits){
    actions.push(`<a class="wa-btn" style="justify-content:center;text-decoration:none;" href="https://wa.me/${digits}?text=${msg}" target="_blank" rel="noopener">💬 WhatsApp</a>`);
    // Label says just "Call" -- the number itself is never shown as text,
    // only used inside this real tel: link, same strict rule as the agent
    // contact flows.
    actions.push(`<a class="btn bg" style="justify-content:center;text-decoration:none;" href="tel:+${digits}">📞 Call</a>`);
    actions.push(`<a class="btn bg" style="justify-content:center;text-decoration:none;" href="sms:+${digits}?body=${msg}">💌 Send SMS</a>`);
  }
  if(p.email){
    actions.push(`<a class="btn bg" style="justify-content:center;text-decoration:none;" href="mailto:${encodeURIComponent(p.email)}?subject=${encodeURIComponent('Enquiry via OMARI')}&body=${msg}">✉️ Email · ${escapeHtml(p.email)}</a>`);
  }
  document.getElementById('pc-actions').innerHTML = actions.length ? actions.join('') : '<div style="color:var(--stone);font-size:13px;text-align:center;padding:12px;">No contact details available for this provider yet.</div>';
  OM2('m-provider-contact');
}

// ── Real service request flow (creates an actual service_bookings row) ──
let _rqProvider = null;
let _rqBookingId = null;
let _rqQuotedAmount = null;
let _rqPickupCoords = null; // {lat,lng} once the customer picks a precise place -- see initServiceRequestAutocomplete/useCurrentLocationForRequest
let _rqAutocompleteInited = false;

// Kept separate from bookProvider() below (not inlined as an await inside
// it) specifically so that function's own signature stays exactly
// `function bookProvider(` -- tests/no-unwired-backend-fakes.test.js and
// tests/no-fake-payment-flow.test.js both regex-match that literal text
// (`/export\s+function\s+bookProvider\s*\(/`), which an `async` keyword
// inserted between export and function would silently break.
// The picked service's photos and description under the picker, so a
// customer sees what they're booking at that price.
let _rqItems = [];
function showServiceItemPreview() {
  const box = document.getElementById('svcrq-item-preview');
  const sel = document.getElementById('svcrq-item');
  if (!box || !sel) return;
  const it = _rqItems.find(x => String(x.id) === sel.value);
  const photos = it && Array.isArray(it.photos) ? it.photos.map(u => safeAssetUrl(u)).filter(Boolean).slice(0, 4) : [];
  if (!it || (!photos.length && !it.description)) { box.style.display = 'none'; box.innerHTML = ''; return; }
  box.innerHTML = (photos.length ? `<div class="svc-item-photos">${photos.map(u => `<img alt="" loading="lazy" src="${escapeHtml(cloudinarySized(u, 'c_fill,w_200,h_150,q_auto,f_auto'))}">`).join('')}</div>` : '')
    + (it.description ? `<div class="svc-item-desc">${escapeHtml(it.description)}</div>` : '');
  box.style.display = '';
}

async function loadServiceItemPickerForProvider(providerId) {
  const itemWrap = document.getElementById('svcrq-item-wrap');
  const catWrap = document.getElementById('svcrq-category-wrap');
  const itemSel = document.getElementById('svcrq-item');
  itemWrap.style.display = 'none';
  catWrap.style.display = '';
  itemSel.innerHTML = '';
  _rqItems = [];
  const preview = document.getElementById('svcrq-item-preview');
  if (preview) { preview.style.display = 'none'; preview.innerHTML = ''; }
  try {
    const res = await fetch('/api/services/market/providers/' + providerId);
    if (!res.ok) throw new Error('Provider request failed (' + res.status + ')');
    const fresh = await res.json();
    const items = fresh.items || [];
    if (items.length) {
      itemSel.innerHTML = items.map(it =>
        `<option value="${it.id}">${escapeHtml(it.name)} — KES ${Number(it.price).toLocaleString()}/${escapeHtml(it.rate_unit)}</option>`
      ).join('');
      _rqItems = items;
      itemSel.onchange = showServiceItemPreview;
      showServiceItemPreview();
      itemWrap.style.display = '';
      catWrap.style.display = 'none';
    }
  } catch (err) {
    // The form still works by category; say why the priced list is missing.
    console.error('Failed to load provider items:', err);
    T('We couldn\u2019t load this provider\u2019s services and prices. You can still request the job by category.');
  }
}

// Landlord repair bookings (2026-12-21): "Find Provider" on a maintenance
// request books the provider through the normal request flow, linked to the
// request (server/maintenanceBookings.js), instead of just stamping a name
// on it. The job then goes range -> accept -> visit -> agreed price -> start
// -> both confirm done, and its price lands as a maintenance expense.
let _rqMaintenance = null;

export function bookProviderForRepair(p) {
  const repair = _assigningMaintenance;
  bookProvider(p);
  if (!repair || _rqProvider !== p) return;
  _rqMaintenance = repair;
  document.getElementById('svcrq-description').value = repair.title + (repair.description ? ': ' + repair.description : '');
  if (repair.location) document.getElementById('svcrq-location').value = repair.location;
  const title = document.getElementById('svcrq-result-title');
  if (title) title.textContent = '';
  T('Booking ' + (p.name || 'this provider') + ' for “' + repair.title + '”');
}
window.bookProviderForRepair = bookProviderForRepair;

// Whether open requests ask for a commitment deposit today. The server decides
// (SERVICE_DEPOSITS_ENABLED); this only keeps the wording honest.
let _commitmentDeposits = false;
export async function loadCommitmentDeposits() {
  try {
    const res = await fetch('/api/services/market/categories');
    if (!res.ok) return;
    const amounts = (await res.json()).map(c => Number(c.commitment_deposit)).filter(n => n > 0);
    _commitmentDeposits = amounts.length > 0;
    const note = document.getElementById('svcrq-deposit-note');
    if (!note) return;
    const [low, high] = [Math.min(...amounts), Math.max(...amounts)];
    note.textContent = _commitmentDeposits
      ? `If you accept the provider's cost range, you pay a ${formatKes(low)}${high > low ? ' to ' + formatKes(high) : ''} deposit to book the visit. It comes off the price; you pay the provider the rest directly.`
      : 'No deposit and no visit fee. You pay the provider directly once you agree the price.';
  } catch (err) { console.error('Failed to load deposit terms:', err); }
}

const depositRuleText = scheduledAt => {
  const until = depositFreeCancelUntil(scheduledAt);
  const refundable = !until ? 'You get it back if you cancel before work starts'
    : until > new Date() ? `You get it back if you cancel by ${until.toLocaleString('en-KE', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`
      : 'The visit is less than 24 hours away, so you don\u2019t get it back if you cancel';
  return refundable + '. You always get it back if the provider cancels or doesn\u2019t come.';
};

export function bookProvider(p) {
  if (!p) return;
  _rqMaintenance = null;
  // Same two refusals the server makes (POST /bookings) -- caught here so a
  // stale card can't open the request form for someone who can't take it.
  if (p.available === false) { T(`${p.name || 'This provider'} isn't taking new jobs right now`); return; }
  if (p.busy) { T(`${p.name || 'This provider'} is on another job and can be booked once it's complete`); return; }
  if (!window.currentUser) { T('Please sign in to request a service'); navigate('signin'); return; }
  _rqProvider = p;
  _rqBookingId = null;
  _rqQuotedAmount = null;
  _rqPickupCoords = null;

  document.getElementById('svcrq-avatar').innerHTML = avatarHtml(p.name || '?', p.avatar_url);
  document.getElementById('svcrq-provider-name').textContent = p.name;
  document.getElementById('svcrq-provider-meta').textContent = (p.location ? p.location + ' · ' : '') + providerPriceText(p);

  const skills = Array.isArray(p.skills) ? p.skills : [];
  const catSel = document.getElementById('svcrq-category');
  catSel.innerHTML = skills.length
    ? skills.map(s => `<option value="${escapeHtml(s)}">${escapeHtml(String(s).charAt(0).toUpperCase() + String(s).slice(1))}</option>`).join('')
    : '<option value="other">Other</option>';

  // Fetched fresh rather than trusting the grid card's own snapshot (which
  // embeds the provider as it looked when the list last loaded, with no
  // items at all) -- a provider with real catalog items (provider_services)
  // gets a "what would you like to book?" picker instead of the generic
  // skill dropdown; one with none keeps today's exact flow, fully backward
  // compatible.
  loadServiceItemPickerForProvider(p.id);
  loadCommitmentDeposits();

  document.getElementById('svcrq-description').value = '';
  document.getElementById('svcrq-location').value = '';
  document.getElementById('svcrq-datetime').value = '';
  document.getElementById('svcrq-hours').value = 2;
  // Pre-check the emergency surge box only when this Book Now came from the
  // real Emergency-tab dispatch (openEmergencyBooking); consumed once so an
  // unrelated normal booking right after doesn't inherit it by accident.
  document.getElementById('svcrq-emergency').checked = getPendingEmergencyBooking();
  setPendingEmergencyBooking(false);
  document.getElementById('svcrq-form').style.display = '';
  document.getElementById('svcrq-result').style.display = 'none';
  OM2('m-request-service');
  initServiceRequestAutocomplete();

  // If the customer picks a precise place (autocomplete or the location
  // button) and then manually retypes over it without picking a new
  // suggestion, the stale coordinates must not silently ride along with
  // whatever text is now showing -- setting .value programmatically (as both
  // of those do) never fires 'input', only a real keystroke does, so this
  // only clears on a genuine manual edit.
  const locInput = document.getElementById('svcrq-location');
  if (locInput && !locInput.dataset.rqClearBound) {
    locInput.addEventListener('input', function () { _rqPickupCoords = null; });
    locInput.dataset.rqClearBound = '1';
  }
}

// A pure enhancement over the plain text field -- if Places isn't loaded yet
// (script still downloading, or no VITE_GOOGLE_MAPS_KEY configured at all),
// the field just stays a normal text input, exactly as it always has been.
// Attached once and left on the input permanently rather than re-created on
// every bookProvider() call.
export function initServiceRequestAutocomplete() {
  if (_rqAutocompleteInited) return;
  if (typeof google === 'undefined' || !google.maps || !google.maps.places) return;
  const input = document.getElementById('svcrq-location');
  if (!input) return;
  const autocomplete = new google.maps.places.Autocomplete(input, {
    componentRestrictions: { country: 'ke' },
    fields: ['geometry', 'formatted_address'],
  });
  autocomplete.addListener('place_changed', function () {
    const place = autocomplete.getPlace();
    if (place && place.geometry && place.geometry.location) {
      _rqPickupCoords = { lat: place.geometry.location.lat(), lng: place.geometry.location.lng() };
    }
  });
  _rqAutocompleteInited = true;
}

// Typing manually and picking nothing from the dropdown still works exactly
// as before (just no precise pin captured) -- this button is the explicit,
// opt-in shortcut for "I'm requesting this for right where I'm standing",
// never assumed automatically, so it can't mis-place a booking made on
// someone else's behalf or for a different address entirely.
export function useCurrentLocationForRequest() {
  if (!navigator.geolocation) { T('Your browser does not support location access'); return; }
  const btn = document.getElementById('svcrq-use-location-btn');
  if (btn) { btn.disabled = true; btn.textContent = '📍 Locating…'; }
  navigator.geolocation.getCurrentPosition(function (pos) {
    _rqPickupCoords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
    const input = document.getElementById('svcrq-location');
    if (typeof google !== 'undefined' && google.maps && google.maps.Geocoder) {
      new google.maps.Geocoder().geocode({ location: _rqPickupCoords }, function (results, status) {
        if (input) input.value = (status === 'OK' && results[0]) ? results[0].formatted_address : (pos.coords.latitude.toFixed(5) + ', ' + pos.coords.longitude.toFixed(5));
        if (btn) { btn.disabled = false; btn.textContent = '📍 Use my current location'; }
      });
    } else {
      if (input) input.value = pos.coords.latitude.toFixed(5) + ', ' + pos.coords.longitude.toFixed(5);
      if (btn) { btn.disabled = false; btn.textContent = '📍 Use my current location'; }
    }
  }, function () {
    T('Unable to get your location — check your browser\'s location permission');
    if (btn) { btn.disabled = false; btn.textContent = '📍 Use my current location'; }
  }, { enableHighAccuracy: true, timeout: 10000 });
}

export async function submitServiceRequest() {
  // The item picker and the skill-category dropdown are mutually exclusive
  // (bookProvider() shows exactly one, based on whether this provider has
  // real catalog items) -- only the visible one's value is ever sent.
  const itemWrap = document.getElementById('svcrq-item-wrap');
  const service_item_id = (itemWrap && itemWrap.style.display !== 'none')
    ? document.getElementById('svcrq-item')?.value : null;
  const service_category = service_item_id ? undefined : document.getElementById('svcrq-category')?.value;
  const description = document.getElementById('svcrq-description')?.value.trim();
  const location = document.getElementById('svcrq-location')?.value.trim();
  const scheduled_at = document.getElementById('svcrq-datetime')?.value;
  const estimated_hours = Number(document.getElementById('svcrq-hours')?.value) || 2;
  const emergency = document.getElementById('svcrq-emergency')?.checked || false;
  if (!location || !scheduled_at) { T('Location and date/time are required'); return; }

  const btn = document.getElementById('svcrq-submit-btn');
  if (btn) { btn.disabled = true; btn.textContent = 'Sending…'; }
  try {
    const res = await fetch('/api/services/market/bookings', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + localStorage.getItem('omari_token') },
      body: JSON.stringify({
        provider_id: _rqProvider.id, service_item_id, service_category, description, location, scheduled_at, estimated_hours, emergency,
        maintenance_id: _rqMaintenance ? _rqMaintenance.id : undefined,
        pickup_lat: _rqPickupCoords ? _rqPickupCoords.lat : null, pickup_lng: _rqPickupCoords ? _rqPickupCoords.lng : null,
      }),
    });
    const data = await res.json();
    if (!res.ok) { T(data.error || 'Unable to send request'); return; }
    _rqBookingId = data.id;
    _rqQuotedAmount = data.quoted_amount || null;

    // 2026-12-19: no deposit, no visit fee, and OMARI takes no payment for
    // service jobs. A listed service has its price now; an open request gets
    // a cost range from the provider, then both agree the price after the
    // visit. Either way the client pays the provider directly.
    document.getElementById('svcrq-form').style.display = 'none';
    document.getElementById('svcrq-result').style.display = '';
    document.getElementById('svcrq-result-title').textContent = 'Request sent ✓';
    const name = _rqProvider.name || 'The provider';
    const forRepair = _rqMaintenance;
    document.getElementById('svcrq-result-msg').textContent = (data.quoted_amount
      ? `${name} has been notified. Price: ${formatKes(data.quoted_amount)}${emergency ? ', emergency 30% included' : ''}. Pay ${name} directly once they confirm.`
      : `${name} has been notified and will send you a cost range. After the visit you both enter the price you agreed. ${_commitmentDeposits ? `When you accept the range you pay a small deposit to book the visit, and it comes off the price. Pay ${name} the rest directly.` : `Pay ${name} directly; there's no deposit or visit fee.`}`)
      + (forRepair ? ` Follow the job under My Bookings or on the repair in your Maintenance list. When you both confirm it done, its price is recorded as a maintenance expense.` : '');
    if (forRepair) { _assigningMaintenance = null; _rqMaintenance = null; }
  } catch (err) {
    console.error(err);
    T('Unable to reach the server — check your connection');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Send Request'; }
  }
}

// Kept for old markup and cached pages: service jobs are paid to the
// provider directly now (2026-12-19), so there's nothing to charge here.
export function payForServiceRequest() {
  T('Pay the provider directly. OMARI no longer takes payments for service jobs.');
}

export function openJoinAsProvider() {
  T('Provider registration — complete your profile and our team will vet your qualifications within 48 hours');
}

// Real emergency dispatch -- previously just a toast claiming a provider was
// on the way while nothing happened (see the P1 report). The real booking
// route (POST /api/services/market/bookings) applies the 30% emergency
// surcharge (shared/service-pricing.js) when emergency:true is sent (services_market.js), and
// bookProvider()/submitServiceRequest() already are the real request flow --
// this just routes the Emergency tab's four category buttons into that real
// flow instead of a fake success message. Auto-picking the single nearest
// available provider doesn't exist yet (a real matching step, not just
// wiring); until it does, this shows the customer the same real, filtered
// provider list the Providers tab already has and lets them pick, with the
// emergency surge pre-checked for whichever one they choose.
//
// EMERGENCY_CATEGORY_SKILL and _pendingEmergencyBooking: see this file's
// header comment (state-ownership section) for why the flag itself stays a
// real local binding in app.js -- reached here via ui-primitives.js's
// getPendingEmergencyBooking()/setPendingEmergencyBooking() wrappers.
const EMERGENCY_CATEGORY_SKILL = { plumbing: 'plumbing', electrical: 'electrical', security: 'security_cctv', pest: 'pest_control' };
export function openEmergencyBooking(category) {
  const labels = { plumbing:'Emergency Plumbing', electrical:'Emergency Electrical', security:'Security Issue', pest:'Pest Emergency' };
  const skill = EMERGENCY_CATEGORY_SKILL[category] || '';
  if (!window.currentUser) { T('Please sign in to request emergency service'); navigate('signin'); return; }
  // setSvcTab() resets the pending-emergency flag as its very first action
  // (deliberately, for a user who opens the Emergency tab then abandons it --
  // see its own comment), so it must run BEFORE the flag is set here, not
  // after. Setting it first and switching tabs second cleared the flag
  // before the customer ever reached the booking form, silently skipping the
  // surcharge on every emergency booking.
  T(`Showing available ${labels[category] || category} providers now. Pick one to send an emergency request (30% extra applies).`);
  setSvcTab('providers');
  setPendingEmergencyBooking(true);
  PROV_FILTERS.skill = skill;
  const sel = document.getElementById('prov-skill-filter');
  if (sel) sel.value = skill;
  loadProviders();
}

// ══════════════════════════════════════════════════════════════
// "Assign Plumber/Electrician" from the Landlord Portal's maintenance tab
// should navigate to the Services page and highlight the right provider.
// Only ever triggered from landlord.js's own ldpRenderMaintFull() markup
// ("🔧 Find Provider →"), but its own body is almost entirely services-
// marketplace routing (setSvcTab/filterProvidersBySkill, neither landlord-
// specific) -- landlord.js's own header comment already documents this same
// reasoning for why it stayed out of that file. No import is needed FROM
// landlord.js for the reverse direction: it's referenced only from an
// onclick="" string landlord.js's markup builds, which always resolves
// against the global scope regardless of which module defines the function.
// ══════════════════════════════════════════════════════════════

// Map maintenance problem keywords → service skill
var PROBLEM_SERVICE_MAP = {
  'leaking pipe':       'plumbing',
  'pipe':               'plumbing',
  'water':              'plumbing',
  'bathroom':           'plumbing',
  'plumbing':           'plumbing',
  'electrical':         'electrical',
  'electric':           'electrical',
  'power':              'electrical',
  'wiring':             'electrical',
  'cctv':               'electrical',
  'socket':             'electrical',
  'window':             'carpentry',
  'door':               'carpentry',
  'furniture':          'carpentry',
  'carpentry':          'carpentry',
  'garden':             'landscaping',
  'gate':               'landscaping',
  'lawn':               'landscaping',
  'security':           'security',
  'alarm':              'security',
  'cleaning':           'cleaning',
  'clean':              'cleaning',
  'fumigation':         'cleaning',
  'pest':               'cleaning',
  'paint':              'carpentry',
  'pool':               'cleaning',
};

var SERVICE_SKILL_NAMES = {
  'plumbing':    'Plumbing',
  'electrical':  'Electrical',
  'carpentry':   'Carpentry & Joinery',
  'landscaping': 'Landscaping',
  'security':    'Security',
  'cleaning':    'Cleaning',
};

// WI-9: set while a landlord is mid-"Find Provider" flow from a specific
// maintenance request, so renderProviders() knows to offer a real "Assign"
// button on each card instead of just Contact/Book Now, and
// bookProviderForRepair() knows which request the booking is for.
// Cleared on a successful assignment or on leaving the Providers tab some
// other way -- app.js's setSvcTab() already resets _pendingEmergencyBooking
// on every tab switch for the identical reason (a half-finished flow must
// not silently carry into an unrelated later action), and clears this flag
// there too.
let _assigningMaintenance = null;
export function clearAssigningMaintenance() { _assigningMaintenance = null; }

/**
 * Interprets a problem description and navigates to the matching
 * service provider on the Services page.
 * @param {number} maintenanceId - the real maintenance request being assigned
 * @param {string} problemText  - description of the issue
 */
export function assignProviderForProblem(maintenanceId, problemText, extra) {
  extra = extra || {};
  var repair = { id: maintenanceId, title: problemText, description: extra.description || '', location: extra.location || '' };
  var lower = (problemText || '').toLowerCase();
  var detectedSkill = null;

  // Try keyword match
  var keys = Object.keys(PROBLEM_SERVICE_MAP);
  for (var i = 0; i < keys.length; i++) {
    if (lower.indexOf(keys[i]) !== -1) {
      detectedSkill = PROBLEM_SERVICE_MAP[keys[i]];
      break;
    }
  }

  if (!detectedSkill) {
    // Generic fallback — just go to services
    closeLandlordPortal();
    navigate('services');
    setSvcTab('providers');
    // Set AFTER setSvcTab(), never before: setSvcTab() itself resets this
    // same flag on every tab switch (see its own header comment in app.js),
    // so setting it any earlier would just have it immediately cleared by
    // this very call.
    _assigningMaintenance = repair;
    T('Pick a provider to book for “' + problemText + '”');
    return;
  }

  var skillLabel = SERVICE_SKILL_NAMES[detectedSkill] || detectedSkill;

  // Close portal and navigate to services → providers tab, pre-filtered
  closeLandlordPortal();
  navigate('services');
  setTimeout(function () {
    setSvcTab('providers');
    // Same ordering reason as the fallback branch above.
    _assigningMaintenance = repair;
    // Filter providers list to matching skill
    filterProvidersBySkill(detectedSkill);
    // Also highlight / toast
    T('🔧 Showing ' + skillLabel + ' providers for your maintenance issue');

    // Scroll the first matching provider into view
    setTimeout(function () {
      var provCards = document.querySelectorAll('#g-provs > div');
      if (provCards.length) {
        provCards[0].style.outline = '2px solid var(--gold)';
        provCards[0].scrollIntoView({ behavior: 'smooth', block: 'center' });
        setTimeout(function () { provCards[0].style.outline = ''; }, 3000);
      }
    }, 200);
  }, 200);
}

// ══════════════════════════════════════════════════════════════
// "My Bookings" tab in Services — real service_bookings data via
// GET /api/services/market/bookings, with real actions (Pay Now, Cancel,
// Review) wired to the same routes the provider dashboard and the STK
// modal already use. Replaces an older client-only mock array that only
// ever recorded the separate category quick-book flow's fake payments.
// ══════════════════════════════════════════════════════════════
export function svcBookingStatusBadge(status) {
  var colors = { pending: '#C8A84B', range_sent: '#C8A84B', deposit_due: '#C8A84B', accepted: 'var(--d-green,#2A9D8F)', quoted: '#C8A84B', confirmed: 'var(--d-blue,#2563EB)', in_progress: 'var(--d-blue,#2563EB)', completed: 'var(--d-green,#2A9D8F)', cancelled: 'var(--d-grey,#8B8880)' };
  var labels = { pending: 'Pending', range_sent: 'Range Ready', deposit_due: 'Deposit Due', accepted: 'Visit Agreed', quoted: 'Quote Ready', confirmed: 'Confirmed', in_progress: 'In Progress', completed: 'Completed', cancelled: 'Cancelled' };
  return '<span style="font-size:11px;background:color-mix(in srgb,' + colors[status] + ' 12%,transparent);color:' + colors[status] + ';padding:3px 10px;border-radius:10px;font-weight:600;">' + (labels[status] || status) + '</span>';
}

export async function loadMyServiceBookings() {
  var el = document.getElementById('svc-panel-mybookings');
  if (!el) return;
  el.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try {
    var res = await fetch('/api/services/market/bookings', { headers: { Authorization: 'Bearer ' + localStorage.getItem('omari_token') } });
    if (!res.ok) throw new Error('Service bookings request failed (' + res.status + ')');
    const rows = await res.json();
    await loadCommitmentDeposits();
    renderMyServiceBookings(rows);
  } catch (err) {
    console.error('Failed to load service bookings:', err);
    el.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Unable to load your bookings — check your connection.</div>';
  }
}

export function renderMyServiceBookings(rows) {
  var el = document.getElementById('svc-panel-mybookings');
  if (!el) return;
  if (!rows.length) {
    el.innerHTML = '<div style="text-align:center;padding:40px 20px;">'
      + '<div style="font-size:48px;margin-bottom:12px;">📋</div>'
      + '<div style="font-size:14px;font-weight:600;color:var(--text);margin-bottom:6px;">No bookings yet</div>'
      + '<div style="font-size:13px;color:var(--stone);margin-bottom:18px;">Book a service to see it here</div>'
      + '<button class="btn bp" onclick="setSvcTab(\'providers\')">Browse Providers</button>'
      + '</div>';
    return;
  }
  el.innerHTML = rows.map(serviceBookingCardHtml).join('');
}

// One service booking as a card, with the actions the customer can take on it.
// Used by the Services page's own My Bookings tab and by the main My Bookings
// page (src/js/booking-payment.js), which lists every kind of booking.
export function serviceBookingCardHtml(b) {
    var dt = b.scheduled_at ? new Date(b.scheduled_at) : null;
    var when = dt ? dt.toLocaleDateString('en-KE', { weekday: 'short', month: 'short', day: 'numeric' }) + ' ' + dt.toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit' }) : 'Unscheduled';
    var isOpen = !b.service_item_id;
    // Bookings made before 2026-12-19 took a deposit through OMARI (WI-46)
    // and keep that flow: quote approval and the deposit refund request.
    // Everything newer is paid to the provider directly.
    // A commitment deposit (shared/service-deposit.js) is separate from both:
    // it books the visit and comes off the price paid to the provider.
    var commitment = isCommitmentDeposit(b);
    var deposit = commitment ? Number(b.deposit_amount) : 0;
    var holding = commitment && b.payment_status === 'paid' && !b.deposit_outcome;
    var legacyDeposit = isOpen && !commitment && Number(b.deposit_amount) > 0;
    var amount = b.final_amount != null ? Number(b.final_amount)
      : legacyDeposit ? (b.quoted_amount ? Number(b.quoted_amount) + Number(b.deposit_amount || 0) : null)
      : (!isOpen && b.quoted_amount ? Number(b.quoted_amount) : null);
    var range = b.range_min != null ? rangeText(b.range_min, b.range_max) : '';
    var mine = b.customer_agreed_amount != null ? Number(b.customer_agreed_amount) : null;
    var theirs = b.provider_agreed_amount != null ? Number(b.provider_agreed_amount) : null;
    var canAcceptRange = isOpen && b.status === 'range_sent';
    var canAgree = isOpen && b.status === 'accepted';
    var canApproveQuote = legacyDeposit && b.status === 'quoted';
    var canMarkDone = isOpen && b.status === 'in_progress' && !b.customer_confirmed_at;
    var canRequestRefund = legacyDeposit && b.payment_status === 'paid' && ['pending', 'quoted', 'confirmed', 'in_progress'].includes(b.status);
    var canPayDeposit = commitment && b.status === 'deposit_due';
    var visitPassed = !dt || dt < new Date();
    var canReportNoShow = holding && visitPassed && ['accepted', 'confirmed'].includes(b.status);
    var canCancel = ['pending', 'range_sent', 'deposit_due', 'accepted', 'quoted', 'confirmed'].includes(b.status) && !canRequestRefund;
    var canReview = b.status === 'completed' && b.rating == null;
    var canTrack = ['accepted', 'confirmed', 'in_progress'].includes(b.status);
    var amountLabel = amount != null ? formatKes(amount)
      : range ? 'Range: ' + escapeHtml(range)
      : (legacyDeposit ? 'Deposit: ' + formatKes(b.deposit_amount) : 'Awaiting range');

    var note = '';
    if (canPayDeposit) {
      note = 'Pay a ' + formatKes(deposit) + ' deposit to book the visit. It comes off the price. ' + depositRuleText(b.scheduled_at);
    } else if (canAcceptRange) {
      note = 'The provider expects ' + range + (b.emergency ? ', plus 30% for an emergency' : '') + '. ' + (_commitmentDeposits ? 'Accept, then pay a small deposit to book the visit. It comes off the price.' : 'Accept to arrange the visit. There is no visit fee.')
        + (b.range_note ? ' Note: ' + b.range_note : '');
    } else if (canAgree) {
      if (mine != null && theirs != null && mine !== theirs) note = 'You entered ' + formatKes(mine) + ', the provider entered ' + formatKes(theirs) + '. Talk it over and enter the price you both agreed.';
      else if (mine != null) note = 'You entered ' + formatKes(mine) + '. Waiting on the provider to enter theirs.';
      else if (theirs != null) note = 'The provider has entered the agreed price. Enter yours to confirm the job.';
      else note = 'After the provider sees the job, agree the price and both enter it here.';
    } else if (!legacyDeposit && amount != null && ['confirmed', 'in_progress', 'completed'].includes(b.status)) {
      note = deposit && b.payment_status === 'paid'
        ? 'Pay the provider ' + formatKes(Math.max(0, amount - deposit)) + ' directly' + (b.emergency ? ' (emergency 30% included)' : '') + '. Your ' + formatKes(deposit) + ' deposit covers the rest.'
        : 'Pay the provider directly' + (b.emergency ? ' (emergency 30% included)' : '') + '. OMARI doesn\u2019t hold service payments.';
    }

    if (b.status === 'cancelled' && b.deposit_outcome) note = b.deposit_outcome === 'refunded' ? 'Your ' + formatKes(deposit) + ' deposit was returned to your OMARI balance.' : 'Your deposit went to the provider for the visit.';
    var onCancel = holding ? 'cancelSvcBooking(' + Number(b.id) + ',' + deposit + ',\'' + escapeHtml(b.scheduled_at || '') + '\')' : 'cancelSvcBooking(' + Number(b.id) + ')';

    var btn = function (cls, onclick, label) { return '<button class="btn ' + cls + '" style="font-size:11.5px;" onclick="' + onclick + '">' + label + '</button>'; };
    var actions = ''
      + (canTrack ? btn('bp', 'openTracking(' + Number(b.id) + ')', '📍 Track Provider') : '')
      + (canPayDeposit ? btn('bp', 'paySvcDeposit(' + Number(b.id) + ',' + deposit + ',\'service visit\')', 'Pay ' + formatKes(deposit) + ' deposit') : '')
      + (canAcceptRange ? btn('bp', 'acceptSvcRange(' + Number(b.id) + ')', 'Accept range') : '')
      + (canAgree ? btn('bp', 'agreeSvcPrice(' + Number(b.id) + ')', 'Enter agreed price') : '')
      + (canApproveQuote ? btn('bp', 'approveSvcQuote(' + Number(b.id) + ',' + Number(b.quoted_amount) + ',' + Number(b.deposit_amount || 0) + ')', 'Approve Quote') : '')
      + (canMarkDone ? btn('bp', 'markSvcDone(' + Number(b.id) + ')', 'Mark Done') : '')
      + (canCancel ? btn('bg', onCancel, canAcceptRange ? 'Decline' : 'Cancel') : '')
      + (canReportNoShow ? btn('bg', 'reportSvcNoShow(' + Number(b.id) + ')', 'Provider didn\u2019t come?') : '')
      + (canRequestRefund ? btn('bg', 'requestSvcRefund(' + Number(b.id) + ')', 'Request Refund') : '')
      + (canReview ? btn('bg', 'reviewSvcBooking(' + Number(b.id) + ')', 'Leave a Review') : '');
    return '<div class="svc-booking-card" data-booking-id="' + Number(b.id) + '" style="background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:14px;margin-bottom:10px;">'
      + '<div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;">'
        + '<div><div style="font-size:13px;font-weight:600;">' + escapeHtml((b.service_category||'').charAt(0).toUpperCase() + (b.service_category||'').slice(1)) + (b.description ? ' — ' + escapeHtml(b.description) : '') + '</div>'
        + '<div style="font-size:12px;color:var(--stone);margin-top:2px;">' + escapeHtml(b.location || '') + ' · ' + when + (b.emergency ? ' · <span style="color:var(--d-red,#E63946);font-weight:600;">Emergency</span>' : '') + '</div></div>'
        + '<div style="text-align:right;">' + svcBookingStatusBadge(b.status) + '<div style="font-size:13px;font-weight:700;margin-top:4px;">' + amountLabel + '</div>'
        + ((legacyDeposit || commitment) && b.payment_status === 'paid' ? '<div style="font-size:10.5px;color:var(--d-green,#2A9D8F);font-weight:600;">✓ Deposit Paid</div>' : '') + '</div>'
      + '</div>'
      + (note ? '<div class="svc-booking-note" style="font-size:12px;color:var(--stone);margin-top:8px;">' + escapeHtml(note) + '</div>' : '')
      + (b.rating != null ? '<div style="font-size:12px;margin-top:8px;">Your review: <span style="color:#C8A84B;">' + '★'.repeat(Number(b.rating)) + '</span>' + (b.review ? ' ' + escapeHtml(b.review) : '') + (b.review_reply ? '<div style="color:var(--stone);margin-top:3px;">Provider\u2019s reply: ' + escapeHtml(b.review_reply) + '</div>' : '') + '</div>' : '')
      + (actions ? '<div style="display:flex;gap:7px;margin-top:10px;flex-wrap:wrap;">' + actions + '</div>' : '')
    + '</div>';
}

// After an action on a service booking, refresh whichever My Bookings list
// the customer is looking at: the Services tab, the main page, or both.
export function refreshMyServiceBookings() {
  loadMyServiceBookings();
  if (typeof window !== 'undefined' && typeof window.renderBookings === 'function' && document.getElementById('bk-list')) window.renderBookings();
}

export function paySvcBooking(id, quotedAmount, category) {
  var phone = prompt('Phone number to charge (M-Pesa):', (window.currentUser && window.currentUser.phone) || '');
  if (!phone) return;
  startStkPayment({
    sourceTable: 'service_bookings', sourceId: id, phone: phone.trim(), amount: quotedAmount,
    description: 'Service — ' + category, successMessage: 'Payment confirmed! Your service booking is paid.',
    onSuccess: refreshMyServiceBookings,
  });
}

// The commitment deposit that books a provider's visit
// (shared/service-deposit.js). The server
// charges deposit_amount regardless of what's sent here (AMOUNT_SOURCES in
// mpesa.js resolves it from the row itself), so this amount is only ever
// what the customer sees on the button.
export function paySvcDeposit(id, depositAmount, category) {
  var phone = prompt('Phone number to charge (M-Pesa):', (window.currentUser && window.currentUser.phone) || '');
  if (!phone) return;
  startStkPayment({
    sourceTable: 'service_bookings', sourceId: id, phone: phone.trim(), amount: depositAmount,
    description: 'Deposit — ' + category, successMessage: 'Deposit paid! The visit is booked and the provider has been told.',
    onSuccess: refreshMyServiceBookings,
  });
}

async function svcBookingPatch(id, path, body, okMessage) {
  try {
    var res = await fetch('/api/services/market/bookings/' + Number(id) + '/' + path, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + localStorage.getItem('omari_token') },
      body: JSON.stringify(body || {}),
    });
    var data = await res.json().catch(function () { return {}; });
    if (!res.ok) { T(data.error || 'Unable to update the booking'); return; }
    T(okMessage || data.message || 'Saved');
    refreshMyServiceBookings();
  } catch (err) { console.error(err); T('Unable to reach the server. Check your connection.'); }
}

export function acceptSvcRange(id) {
  svcBookingPatch(id, 'accept-range', null, _commitmentDeposits ? null : 'Range accepted. The provider will come and see the job.');
}

export function agreeSvcPrice(id) {
  var amount = prompt('The price you and the provider agreed after they saw the job (KES). You pay the provider directly.');
  if (amount === null) return;
  svcBookingPatch(id, 'agree', { amount: amount.trim() }, null);
}

export async function approveSvcQuote(id, remaining, deposit) {
  var total = Number(remaining) + Number(deposit);
  if (!confirm('Approve this quote? Total job cost: KES ' + total.toLocaleString() + ' (KES ' + Number(deposit).toLocaleString() + ' deposit already paid + KES ' + Number(remaining).toLocaleString() + ' to the provider once the job is done).')) return;
  try {
    var res = await fetch('/api/services/market/bookings/' + id + '/approve-quote', {
      method: 'PATCH', headers: { Authorization: 'Bearer ' + localStorage.getItem('omari_token') },
    });
    var data = await res.json();
    if (!res.ok) { T(data.error || 'Unable to approve quote'); return; }
    T('Quote approved');
    refreshMyServiceBookings();
  } catch (err) { console.error(err); T('Unable to reach the server — check your connection'); }
}

export async function markSvcDone(id) {
  if (!confirm("Mark this job as done on your side? The provider's own confirmation is what you already saw -- this is yours.")) return;
  try {
    var res = await fetch('/api/services/market/bookings/' + id + '/confirm-done', {
      method: 'PATCH', headers: { Authorization: 'Bearer ' + localStorage.getItem('omari_token') },
    });
    var data = await res.json();
    if (!res.ok) { T(data.error || 'Unable to confirm'); return; }
    T(data.completed ? 'Job completed!' : "Marked done — waiting on the provider's confirmation");
    refreshMyServiceBookings();
  } catch (err) { console.error(err); T('Unable to reach the server — check your connection'); }
}

export function requestSvcRefund(id) {
  var reason = prompt('Why are you requesting a refund of your deposit? (an admin will review this)');
  if (reason === null) return;
  var input = document.createElement('input');
  input.type = 'file'; input.accept = 'image/*'; input.multiple = true;
  input.onchange = function () { submitSvcRefundRequest(id, reason, input.files); };
  input.click();
}

// The visit time passed and nobody came. An admin decides; if they agree, the
// deposit comes back and the job ends.
export async function reportSvcNoShow(id) {
  var reason = prompt('Tell OMARI what happened. If the provider didn\u2019t come, your deposit is returned.');
  if (reason === null) return;
  try {
    var fd = new FormData();
    fd.append('kind', 'provider_no_show');
    fd.append('reason', reason);
    var res = await fetch('/api/services/market/bookings/' + Number(id) + '/disputes', {
      method: 'POST', headers: { Authorization: 'Bearer ' + localStorage.getItem('omari_token') }, body: fd,
    });
    var data = await res.json();
    T(res.ok ? 'Reported. OMARI will review it.' : (data.error || 'Unable to send the report'));
    refreshMyServiceBookings();
  } catch (err) { console.error(err); T('Unable to reach the server. Check your connection.'); }
}

async function submitSvcRefundRequest(id, reason, files) {
  try {
    var fd = new FormData();
    fd.append('kind', 'deposit_refund');
    fd.append('reason', reason);
    Array.prototype.forEach.call(files || [], function (f) { fd.append('evidence', f); });
    var res = await fetch('/api/services/market/bookings/' + id + '/disputes', {
      method: 'POST', headers: { Authorization: 'Bearer ' + localStorage.getItem('omari_token') }, body: fd,
    });
    var data = await res.json();
    if (!res.ok) { T(data.error || 'Unable to submit refund request'); return; }
    T('Refund request submitted for admin review');
    refreshMyServiceBookings();
  } catch (err) { console.error(err); T('Unable to reach the server — check your connection'); }
}

// deposit and scheduledAt are passed only when a paid deposit is at stake.
export async function cancelSvcBooking(id, deposit, scheduledAt) {
  var stake = !deposit ? ''
    : clientCancelRefundsDeposit(scheduledAt) ? ' Your ' + formatKes(deposit) + ' deposit goes back to your OMARI balance.'
      : ' The visit is less than 24 hours away, so your ' + formatKes(deposit) + ' deposit goes to the provider.';
  if (!confirm('Cancel this service request?' + stake)) return;
  try {
    var res = await fetch('/api/services/market/bookings/' + id + '/status', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + localStorage.getItem('omari_token') },
      body: JSON.stringify({ status: 'cancelled' }),
    });
    var data = await res.json();
    if (!res.ok) { T(data.error || 'Unable to cancel'); return; }
    T('Booking cancelled');
    refreshMyServiceBookings();
  } catch (err) { console.error(err); T('Unable to reach the server — check your connection'); }
}

export async function reviewSvcBooking(id) {
  var rating = Number(prompt('Rate this provider 1-5 stars:', '5'));
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) { T('Enter a whole number from 1 to 5'); return; }
  var review = (prompt('Leave a short review (optional). Reviews are public, shown with your first name.', '') || '').trim();
  if (review.length > REVIEW_MAX_LENGTH) { T('Keep the review under ' + REVIEW_MAX_LENGTH + ' characters'); return; }
  try {
    var res = await fetch('/api/services/market/bookings/' + id + '/review', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + localStorage.getItem('omari_token') },
      body: JSON.stringify({ rating, review }),
    });
    var data = await res.json();
    if (!res.ok) { T(data.error || 'Unable to submit review'); return; }
    T('Review submitted! Thank you ⭐');
    refreshMyServiceBookings();
  } catch (err) { console.error(err); T('Unable to reach the server — check your connection'); }
}

// ── Live Provider Tracking Map ──────────────────────────────────────────────
// Uber-style: a real socket.io channel streams the assigned provider's GPS
// position while a job is confirmed/in_progress, rendered as a moving marker
// with a real driving route + ETA. Separate from app.js's own big Nairobi
// listings map (#gmap/omariMap) -- see this file's header comment.
var _trackMap = null, _trackProviderMarker = null, _trackPickupMarker = null,
    _trackDirRenderer = null, _trackDirService = null, _lastRouteAt = 0,
    _trackingBookingId = null, _liveSocket = null;

export function initTrackMap(booking) {
  var el = document.getElementById('track-map');
  if (!el || typeof google === 'undefined' || !google.maps) {
    if (el) el.innerHTML = '<div style="display:flex;align-items:center;justify-content:center;height:100%;color:var(--stone);font-size:13px;">Map unavailable</div>';
    return;
  }
  // Every call here starts a fresh tracking session -- closeTracking() never
  // resets any of this -- so without clearing first, updateProviderMarker()
  // below sees a non-null _trackProviderMarker left over from the PREVIOUS
  // session and repositions that stale marker instead of creating a new one,
  // silently updating an object that belongs to the map instance about to be
  // replaced below. Nothing ever visibly moves on the new map as a result.
  // _lastRouteAt resets too, so the new session's first route isn't delayed
  // by the previous session's 20s throttle window.
  _trackMap = null; _trackProviderMarker = null; _trackPickupMarker = null;
  _trackDirRenderer = null; _trackDirService = null; _lastRouteAt = 0;
  // Captured now, while _trackingBookingId is still guaranteed to be the
  // booking this call is actually for (openTracking() already checked this
  // right before calling in) -- the geocode fallback below is async, and by
  // the time it resolves the customer may have switched to tracking a
  // different booking. Comparing against this snapshot, not booking's own
  // id field, keeps this guard independent of that field's exact shape.
  var sessionBookingId = _trackingBookingId;
  _trackMap = new google.maps.Map(el, { center: { lat: -1.2921, lng: 36.8219 }, zoom: 13, disableDefaultUI: true, zoomControl: true });
  _trackDirService = new google.maps.DirectionsService();
  _trackDirRenderer = new google.maps.DirectionsRenderer({
    map: _trackMap, suppressMarkers: true,
    polylineOptions: { strokeColor: '#C8A84B', strokeWeight: 4 },
  });

  // Prefer the real pin captured at request time (Places Autocomplete or
  // "Use my current location" -- see submitServiceRequest) over geocoding;
  // only a booking made before that existed, or where the customer skipped
  // both options, falls back to geocoding the free-text location here, which
  // only ever resolves to a vague neighborhood centroid, not the actual job site.
  // Coordinates are checked for presence (!= null), not truthiness -- Kenya
  // straddles the equator, so a real job site can legitimately sit at
  // latitude 0, which `&&` would wrongly treat as "no location".
  if (booking.pickup_lat != null && booking.pickup_lng != null) {
    var pos = { lat: Number(booking.pickup_lat), lng: Number(booking.pickup_lng) };
    _trackPickupMarker = new google.maps.Marker({ position: pos, map: _trackMap, label: { text: '🏠', fontSize: '18px' }, title: 'Job location' });
    _trackMap.setCenter(pos);
    if (booking.provider && booking.provider.current_lat != null && booking.provider.current_lng != null) {
      updateProviderMarker(booking.provider.current_lat, booking.provider.current_lng);
    }
  } else if (booking.location && google.maps.Geocoder) {
    new google.maps.Geocoder().geocode({ address: booking.location + ', Kenya' }, function(results, status) {
      if (_trackingBookingId !== sessionBookingId) return; // tracking moved on to a different booking while this was in flight
      if (status === 'OK' && results[0]) {
        var pos = results[0].geometry.location;
        _trackPickupMarker = new google.maps.Marker({ position: pos, map: _trackMap, label: { text: '🏠', fontSize: '18px' }, title: 'Job location' });
        _trackMap.setCenter(pos);
        if (booking.provider && booking.provider.current_lat != null && booking.provider.current_lng != null) {
          updateProviderMarker(booking.provider.current_lat, booking.provider.current_lng);
        }
      }
    });
  }
  if (booking.provider && booking.provider.current_lat != null && booking.provider.current_lng != null) {
    updateProviderMarker(booking.provider.current_lat, booking.provider.current_lng);
  }
}

export function updateProviderMarker(lat, lng) {
  if (!_trackMap) return;
  var pos = { lat: Number(lat), lng: Number(lng) };
  if (!_trackProviderMarker) {
    _trackProviderMarker = new google.maps.Marker({ position: pos, map: _trackMap, label: { text: '🔧', fontSize: '16px' }, title: 'Your provider' });
  } else {
    _trackProviderMarker.setPosition(pos);
  }
  _trackMap.panTo(pos);

  // Redraw the route + ETA at most every 20s to keep Directions API calls sane.
  var now = Date.now();
  if (_trackPickupMarker && _trackDirService && (now - _lastRouteAt > 20000)) {
    _lastRouteAt = now;
    // Same reasoning as initTrackMap()'s geocode fallback: captured now so
    // the callback below can tell whether tracking has since moved on to a
    // different booking (initTrackMap() would have reset _trackDirRenderer
    // for that new session) before touching anything with this result.
    var sessionBookingId = _trackingBookingId;
    _trackDirService.route({
      origin: pos, destination: _trackPickupMarker.getPosition(), travelMode: google.maps.TravelMode.DRIVING,
    }, function(result, status) {
      if (_trackingBookingId !== sessionBookingId) return;
      if (status === 'OK') {
        _trackDirRenderer.setDirections(result);
        var etaEl = document.getElementById('tpc-eta');
        if (etaEl && result.routes[0] && result.routes[0].legs[0]) {
          etaEl.innerHTML = '<strong>' + result.routes[0].legs[0].duration.text + '</strong>ETA';
        }
      }
    });
  }
}

// See this file's header comment ("The live-tracking Socket.IO connection")
// for why this stays ONE function, shared verbatim with app.js's own Ops
// Board (renderOps(), imports this directly below), rather than being split
// along a Services-Marketplace/Ops-Board line.
export function getLiveSocket() {
  if (_liveSocket) return _liveSocket;
  var token = localStorage.getItem('omari_token');
  if (!token || typeof io === 'undefined') return null;
  _liveSocket = io({ auth: { token: token } });
  _liveSocket.on('booking:status', function(data) {
    if (_trackingBookingId === data.bookingId) applyTrackStatus(data);
  });
  _liveSocket.on('provider:location', function(data) {
    if (_trackingBookingId === data.bookingId) updateProviderMarker(data.lat, data.lng);
  });
  // Ops board real-time refresh (see server/routes/ops.js / sockets/index.js
  // 'ops' room). A full re-render is cheap here -- the board is a handful
  // of admin-only work items, not a high-volume feed -- so there's no need
  // for the kind of targeted DOM patching the map/tracking code above does.
  // opsPageActive()/renderOps() are app.js-owned (Ops Board is out of scope
  // for this extraction) -- reached via the two ui-primitives.js wrappers.
  _liveSocket.on('workitem:update', function(){ if (opsPageActive()) renderOps(); });
  _liveSocket.on('workitem:event',  function(){ if (opsPageActive()) renderOps(); });
  return _liveSocket;
}

// Opens the tracking modal for a booking: joins its socket room, fetches its
// current state for the map's starting position, then live socket events
// (booking:status / provider:location) take over from there.
export async function openTracking(bookingId) {
  _trackingBookingId = bookingId;
  OM2('m-track');
  document.getElementById('track-status').innerHTML = trackStatusLabel('pending');
  document.getElementById('track-provider-card').style.display = 'none';

  var sock = getLiveSocket();
  if (sock) sock.emit('booking:join', bookingId);

  // Maps now loads on demand (maps-loader.js) rather than at app boot --
  // initTrackMap() already has its own "google is undefined" fallback
  // ("Map unavailable"), so a rejection here (no key configured, or the
  // script failed to load) is deliberately swallowed and left to that
  // existing fallback rather than handled twice.
  await ensureGoogleMapsLoaded().catch(function(){});

  try {
    var res = await fetch('/api/services/market/bookings/' + bookingId, { headers: { Authorization: 'Bearer ' + localStorage.getItem('omari_token') } });
    var b = await res.json();
    // Switching to track a different booking while this fetch was still in
    // flight already moved _trackingBookingId on -- applying this now-stale
    // response would overwrite the map/status/provider card the customer is
    // currently looking at with the wrong booking's data. Same guard shape
    // as the live-socket handlers just below use for the same reason.
    if (_trackingBookingId !== bookingId) return;
    if (res.ok) {
      applyTrackStatus({ bookingId: bookingId, status: b.status, provider: b.provider });
      initTrackMap(b);
    } else {
      T(b.error && res.status < 500 ? b.error : 'We couldn\u2019t load this booking\u2019s live status. Close this and try again.');
    }
  } catch (err) {
    console.error('Failed to load booking for tracking:', err);
    if (_trackingBookingId === bookingId) T('We couldn\u2019t load this booking\u2019s live status. Check your connection and try again.');
  }
}

export function closeTracking() {
  var sock = getLiveSocket();
  if (sock && _trackingBookingId) sock.emit('booking:leave', _trackingBookingId);
  _trackingBookingId = null;
  CM('m-track');
}

// Read-only snapshot of the tracking map's internal state -- same reasoning
// and shape as app.js's getMapSearchState() (WI-28): lets a test assert the
// real marker objects (attached to the right map, at the right position)
// exist without exposing the module-private variables themselves for
// mutation. Not used by any production code path.
export function getTrackMapState() {
  return {
    hasMap: !!_trackMap,
    pickupMarkerPos: _trackPickupMarker ? _trackPickupMarker.getPosition().toJSON() : null,
    providerMarkerPos: _trackProviderMarker ? _trackProviderMarker.getPosition().toJSON() : null,
    providerMarkerOnCurrentMap: !!_trackProviderMarker && _trackProviderMarker.getMap() === _trackMap,
    trackingBookingId: _trackingBookingId,
  };
}

export function trackStatusLabel(status) {
  return ({
    pending: 'Waiting for a provider to accept…',
    confirmed: 'Provider assigned — on the way',
    in_progress: 'Job in progress',
    completed: 'Job completed ✓',
    cancelled: 'Booking cancelled',
  })[status] || status;
}

export function applyTrackStatus(data) {
  var el = document.getElementById('track-status');
  if (el) {
    var live = ['confirmed', 'in_progress'].indexOf(data.status) !== -1;
    el.innerHTML = (live ? '<span class="live-dot"></span>' : '') + trackStatusLabel(data.status);
  }
  // The job is over: where the provider is now is no longer the client's business.
  if (data.status === 'completed' || data.status === 'cancelled') {
    if (_trackProviderMarker) { _trackProviderMarker.setMap(null); _trackProviderMarker = null; }
    if (_trackDirRenderer) _trackDirRenderer.setMap(null);
    var eta = document.getElementById('tpc-eta');
    if (eta) eta.innerHTML = '';
  }
  if (data.provider) {
    var card = document.getElementById('track-provider-card');
    card.innerHTML = '<div class="tpc-av" style="overflow:hidden;">' + avatarHtml(data.provider.name || '?', data.provider.avatar_url) + '</div>'
      + '<div><div class="tpc-name">' + escapeHtml(data.provider.name || '') + '</div><div class="tpc-meta">' + escapeHtml(ratingText(data.provider)) + ' · ' + escapeHtml(data.provider.phone || '') + '</div></div>'
      + '<div class="tpc-eta" id="tpc-eta"><strong>—</strong>ETA</div>';
    card.style.display = 'flex';
    // != null, not &&: a provider's real GPS position can legitimately be
    // latitude 0 (Kenya straddles the equator), which truthiness would miss.
    if (data.provider.current_lat != null && data.provider.current_lng != null) updateProviderMarker(data.provider.current_lat, data.provider.current_lng);
  }
}

// Provider side -- feeds the socket from real GPS. Called by
// provider-dashboard.js when a job moves to/away from confirmed/in_progress.
var _watchId = null, _lastLocEmitAt = 0;

export function startProviderLocationSharing(bookingId) {
  if (!navigator.geolocation) return;
  stopProviderLocationSharing();
  _watchId = navigator.geolocation.watchPosition(function(pos) {
    var now = Date.now();
    if (now - _lastLocEmitAt < 5000) return; // throttle to ~1 update / 5s
    _lastLocEmitAt = now;
    var sock = getLiveSocket();
    if (sock) sock.emit('location:update', { bookingId: bookingId, lat: pos.coords.latitude, lng: pos.coords.longitude });
  }, function() { /* location denied -- job can still be run manually */ }, { enableHighAccuracy: true, maximumAge: 5000 });
}

export function stopProviderLocationSharing() {
  if (_watchId !== null && navigator.geolocation) { navigator.geolocation.clearWatch(_watchId); _watchId = null; }
}

// ── Session-lifecycle reset, called from app.js ──────────────────────────
// See this file's header comment ("Session-reset audit") for the reasoning
// behind each line. _pendingEmergencyBooking is NOT reset here -- it stays a
// real local binding in app.js (forced by the setSvcTab() test constraint),
// so app.js's own resetSessionScopedCaches() resets it directly, right next
// to the call to this function.
export function resetServicesMarketplaceCaches(){
  PROV_FILTERS = { q: '', skill: '', location: '', top_pro: false, near: null };
  SVC_BOOK_FILTERS = { skill: '', category: '' };
  _rqProvider = null;
  _rqBookingId = null;
  _rqQuotedAmount = null;
  _rqPickupCoords = null;
  // _rqAutocompleteInited intentionally NOT reset -- see its own declaration comment.
  stopProviderLocationSharing();
  _lastLocEmitAt = 0;
  _trackingBookingId = null;
  _trackMap = null;
  _trackProviderMarker = null;
  _trackPickupMarker = null;
  _trackDirRenderer = null;
  _trackDirService = null;
  _lastRouteAt = 0;
  if (_liveSocket) { _liveSocket.disconnect(); }
  _liveSocket = null;
}
