// ── Generic, app-wide UI primitives (modal open/close, toast) ───────────
// Pulled out of app.js during the booking/payment extraction specifically
// to remove a circular import: app.js imports booking logic from
// booking-payment.js, and booking-payment.js needed these three back from
// app.js -- a real (if currently latent) fragility, since ES module
// circular imports only stay safe as long as neither side touches the
// other's bindings at module top level, an invariant nothing enforces.
// This mirrors the same fix the admin-dashboard split already uses for the
// identical problem: admin-*.js modules import their shared primitives
// from admin-ui.js, never from pages/admin-dashboard.js itself, so there's
// no cycle to be careful around in the first place. This file has zero
// imports from app.js or booking-payment.js, and must stay that way.
export function OM2(id){document.getElementById(id).classList.add('op');document.body.style.overflow='hidden';}
export function CM(id){document.getElementById(id).classList.remove('op');document.body.style.overflow='';}

// Dark-mode toggle. The no-flash inline script in index.html's <head>
// already applies a saved choice before first paint -- this just handles
// the live, in-session flip and persists it the same way. Toggling off an
// explicit choice back to "follow the OS" isn't exposed here: a plain
// on/off switch matching the two-state icon it's attached to is simpler
// than a three-state control, and most visitors who bother to toggle want
// a definite choice remembered, not a path back to "system default".
export function toggleTheme(){
  var html = document.documentElement;
  var current = html.getAttribute('data-theme') || (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  var next = current === 'dark' ? 'light' : 'dark';
  html.setAttribute('data-theme', next);
  try{ localStorage.setItem('omari_theme', next); }catch(e){}
}

// Toast notification (called 80+ times across the app).
export function T(msg){
  var t=document.getElementById('toast');
  if(!t){
    t=document.createElement('div');
    t.id='toast';
    t.className='toast';
    document.body.appendChild(t);
  }
  // Read out by screen readers too, not only shown.
  t.setAttribute('role','status');
  t.setAttribute('aria-live','polite');
  t.textContent=msg;
  t.classList.add('show');
  clearTimeout(t._tid);
  t._tid=setTimeout(function(){t.classList.remove('show');},toastDuration(msg));
}

// Long enough to read: a short "Saved ✓" goes in about three seconds, a
// failure that names what went wrong and what to do stays up longer.
export function toastDuration(msg){
  var len = String(msg == null ? '' : msg).length;
  return Math.min(10000, Math.max(3200, len * 60));
}

// A list or panel that failed to load says so where its content would be,
// with a Try again button, instead of looking empty ("No bookings yet")
// when the truth is that it couldn't be fetched. `what` is plain text
// ("your bookings"); retry is the function that loads it again.
export function showLoadError(target, what, retry){
  var el = typeof target === 'string' ? document.getElementById(target) : target;
  if(!el) return;
  var label = String(what || 'this').replace(/[&<>"']/g, function(c){ return ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]; });
  el.innerHTML = '<div class="load-error" role="alert">'
    + '<div class="load-error-title">We couldn\u2019t load '+label+'.</div>'
    + '<div class="load-error-sub">Check your connection, then try again.</div>'
    + (typeof retry === 'function' ? '<button type="button" class="btn bg load-error-retry">Try again</button>' : '')
    + '</div>';
  var btn = el.querySelector('.load-error-retry');
  if(btn) btn.addEventListener('click', function(){ retry(); });
}

// A money figure that failed to load must not keep its "—" or an old
// number as if it were current: it says so, and the person is told.
export function balanceLoadFailed(ids){
  (ids || []).forEach(function(id){
    var el = document.getElementById(id);
    if(el){ el.textContent = 'Couldn\u2019t load'; el.title = 'Your balance could not be loaded. Refresh to try again.'; }
  });
  T('We couldn\u2019t load your balance. Check your connection and refresh to try again.');
}

// What to tell someone when a request came back with an error. A 4xx
// carries the server's own reason ("That phone number is already in use");
// a 5xx's text is meant for us, not them, so it gets the fallback.
export async function apiErrorText(res, fallback){
  if(res && res.status < 500){
    try{
      var data = await res.clone().json();
      if(data && typeof data.error === 'string' && data.error) return data.error;
    } catch(e){ /* not JSON */ }
  }
  return fallback;
}

// The page router (SP, now in router.js -- WI-28, the eighth and last Phase
// 4 app.js split) is called from 100+ places across every feature module, so
// it isn't the kind of small, stateless thing that belongs in this file the
// way OM2/CM/T are. Every leaf module that needs to trigger navigation
// reaches it through window.SP (exposed by router.js for index.html's inline
// onclick="" handlers too) rather than an ES import, since router.js itself
// already imports from most of these leaf modules -- importing SP back from
// router.js here would create a cycle. This wrapper exists so every leaf
// module calls navigate() as one canonical, grep-able crossing point instead
// of scattering raw window.SP(...) calls through each one. If SP itself is
// ever restructured (e.g. a proper registry pattern), this is the one place
// that would need to change, not every module that calls it.
export function navigate(id, btn){ return window.SP(id, btn); }

// router.js owns PROPERTY_COUNTY_FILTER's three readers/writers (setTgl,
// bootstrapRouteFromUrl, popstate), but app.js still has four of its own
// (setF, browseLocation, applyAdv, clearAdv) -- same cross-module shared-
// state shape as PLATFORM_STATS/SAVED_LISTING_IDS, so it stays a reassigned
// app.js-owned `let` reached through a getter/setter pair rather than a
// snapshot either side could silently go stale against.
export function getPropertyCountyFilter(){ return window.getPropertyCountyFilter(); }
export function setPropertyCountyFilter(v){ return window.setPropertyCountyFilter(v); }

// HERO_MODE (the hero search bar's Buy/Rent/Stays/Land tab state) is
// app.js-owned and reassigned, same getter shape as PROPERTY_COUNTY_FILTER
// above -- read-only here since only heroSetMode() (app.js) ever writes it.
export function getHeroMode(){ return window.getHeroMode(); }

// Same reasoning as navigate() above, for five more app.js-owned things the
// listings extraction (WI-20) needs to reach: a live-reference cache, a
// function too test-pinned in app.js's own source text to move (see
// listings.js's header comment), and two general-purpose modal openers not
// specific to listings. One canonical wrapper per crossing point here,
// rather than each leaf module reaching window.X directly wherever it
// happens to need one -- the rule going forward for every remaining Phase 4
// split: an app.js crossing gets a named wrapper here, not a raw window.X
// scattered through the module that needs it.
//
// Safe as a live reference/pass-through for the same reason navigate() is:
// each of these is assigned on window as an unconditional top-level
// statement in app.js, before renderAll() (the earliest point anything
// could call in) runs. REAL_PROPERTIES_CACHE specifically is never
// reassigned in app.js, only mutated in place (REAL_PROPERTIES_CACHE[id]=
// row), so the object reference getPropertyCache() returns is always the
// same live one every module (including app.js itself) sees.
export function getPropertyCache(){ return window.REAL_PROPERTIES_CACHE; }
export function renderPropertyCard(row){ return window.realPropCard(row); }
// Multi-unit-type buildings (docs/plans/multi-unit-type-buildings.md) --
// buildingPropCard() is co-located with realPropCard() in app.js for the
// same reason: a card renderer belongs next to its sibling, not split
// across modules just because this file exists.
export function renderBuildingCard(group){ return window.buildingPropCard(group); }
export function applyCurrency(){ if(typeof window.applyCurrencyToPrices==='function') window.applyCurrencyToPrices(); }
export function openLandEnquiry(id){ return window.ORealLand(id); }
export function openShare(id){ return window.openShareModal(id); }
// The live search dropdown (ui-utility.js) opens a property and runs the full
// search, both app.js-owned. Called only from click handlers, never at module
// evaluation, so the window.X assignments in app.js are always in place.
export function openPropertyDetail(id){ return window.OProp(id); }
export function runFullSearch(){ return window.doSearch(); }

// Kenyan phone normalization -- turns 0712 345 678 / +254712345678 / bare
// 712345678 into the 2547XXXXXXXX shape wa.me/sms:/tel: links need. Mirrors
// server/phone.js (same logic, separate file since this runs in the browser,
// that in Node). Moved here from app.js during the listings extraction
// (WI-20): it's a pure, zero-dependency helper with no app.js-specific state,
// and by the time of that extraction it was already needed by both app.js
// (realPropCard(), which stays there -- see listings.js's header comment)
// and the new src/js/listings.js (showRealListingQuickView()) -- exactly the
// two-leaf-modules-need-the-same-pure-helper case this file exists for,
// rather than duplicating it or reaching for a window reference.
export function normalizeKenyanPhone(phone){
  if(!phone) return null;
  var digits = String(phone).replace(/\D/g,'');
  if(digits.indexOf('0') === 0) digits = '254' + digits.slice(1);
  else if(digits.length === 9 && /^[17]/.test(digits)) digits = '254' + digits;
  return digits;
}

// Five more app.js-owned crossings, added for the authentication/session
// extraction (WI-21). window.currentUser and localStorage's 'omari_token'
// themselves need no wrapper at all -- unlike REAL_PROPERTIES_CACHE, neither
// ever had an app.js module-scoped ES binding to begin with; every file in
// this app, app.js included, has only ever read/written them as bare
// globals, so auth.js reading/writing them directly is consistent with the
// existing convention everywhere else, not a new crossing to guard. These
// five are different: each is a real app.js module-scoped function (or, for
// resetSavedListingIds, a small setter added alongside one) that auth.js's
// moved handleSignOut()/persistAuthSession()/restoreSession() need to call
// but that stay owned by app.js -- same reasoning listings.js's header
// comment already gives for why the SAVED_LISTING_IDS trio didn't move with
// the functions that now call it from a different file.
export function resetSessionScopedCaches(){ return window.resetSessionScopedCaches(); }
export function loadSavedListingIdsCache(){ return window.loadSavedListingIdsCache(); }
export function refreshSavedHeartIcons(){ return window.refreshSavedHeartIcons(); }
export function resetSavedListingIds(){ return window.resetSavedListingIds(); }
export function updateProfileDisplay(){ return window.updateProfileDisplay(); }

// Four more app.js-owned crossings, added for the Landlord Portal extraction
// (WI-22). Unlike the five above, all four are pure DOM/state helpers with no
// landlord-specific meaning of their own -- they're shared across features
// app.js still owns (the main site's own notification bell alongside this
// portal's; all four sidebar portals' scroll lock/mobile drawer), which is
// exactly why they stay in app.js rather than moving with landlord.js, per
// that file's own header comment on what didn't move and why.
export function loadNotifications(){ return window.loadNotifications(); }
export function renderNotifList(){ return window.renderNotifList(); }
export function unlockBodyScroll(){ return window.unlockBodyScroll(); }
export function closePortalSidebar(){ return window.closePortalSidebar(); }

// crmAuthHeaders() (Bearer header from localStorage's omari_token, the same
// shape as notifAuthHeaders() but with a Content-Type default too) is a pure,
// zero-DOM, zero-app-state helper -- exactly the normalizeKenyanPhone case
// above, not a window.X wrapper case: needed verbatim by both landlord.js and
// the Agent CRM's agent-crm.js (WI-23), with nothing landlord- or CRM-specific
// about its own behavior. Moved here in full during the landlord.js extraction
// (WI-22) rather than duplicated or reached via a window.X crossing.
export function crmAuthHeaders(){
  const token = localStorage.getItem('omari_token');
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  return headers;
}

// timeAgo() (a pure, zero-DOM "Posted Xm/h/d ago" formatter) -- the same
// shared-pure-helper case as crmAuthHeaders() above. Moved here from app.js
// during a code-review fix to the landlord.js extraction (WI-22): the moved
// ldpRenderActivity() called the bare timeAgo identifier, which worked while
// it shared app.js's module scope and threw ReferenceError the moment it
// didn't -- caught by review, not by the test suite (no test exercises this
// render path with real activity data). app.js's own two call sites
// (requestSummary's sibling render and the notification-list renderer) now
// import it from here too, rather than leaving two copies.
export function timeAgo(dateStr){
  var mins = Math.floor((Date.now() - new Date(dateStr).getTime()) / 60000);
  if(mins < 1) return 'Posted just now';
  if(mins < 60) return 'Posted '+mins+'m ago';
  var hours = Math.floor(mins/60);
  if(hours < 24) return 'Posted '+hours+'h ago';
  return 'Posted '+Math.floor(hours/24)+'d ago';
}

// Two more app.js-owned crossings, added for the Agent CRM extraction
// (WI-23). Both are read-only reaches into data app.js still owns outright --
// PROPS (a large hardcoded demo/showcase property object app.js uses across
// dozens of unrelated features) and fmtM (a pure KES-shorthand number
// formatter, e.g. "1.2M"/"340K", app.js calls directly in several places that
// have nothing to do with Agent CRM). Neither is a two-leaf-modules-only pure
// helper the way normalizeKenyanPhone/crmAuthHeaders/timeAgo were, so neither
// moved wholesale -- same treatment as getPropertyCache()/renderPropertyCard()
// above. PROPS had no window binding before this extraction (every existing
// read of it in app.js is a bare in-module reference); a new
// `window.PROPS = PROPS;` line was added right after its own definition in
// app.js to back this wrapper, the same shape as REAL_PROPERTIES_CACHE's own
// unconditional top-level assignment. fmtM was already window-exposed.
export function getDemoProperties(){ return window.PROPS; }
export function fmtM(n){ return window.fmtM(n); }

// Five more app.js-owned crossings, added for the Services Marketplace
// extraction (WI-24). setSvcTab() stays a real, resident function in app.js
// (see services-marketplace.js's own header comment for why -- a pinned test
// regex-captures its body). getPendingEmergencyBooking()/
// setPendingEmergencyBooking() reach app.js's own `_pendingEmergencyBooking`
// binding, forced to stay there by that same constraint (an ES import
// binding can't be the target of the bare `_pendingEmergencyBooking = false;`
// assignment that test also pins). opsPageActive()/renderOps() are the Ops
// Board's own app.js-owned functions -- services-marketplace.js's
// getLiveSocket() needs both for its workitem:update/workitem:event
// listeners, kept on the same shared socket connection as this feature's own
// live-tracking events (see that function's own comment for why it wasn't
// split instead).
export function setSvcTab(tab){ return window.setSvcTab(tab); }
export function getPendingEmergencyBooking(){ return window.getPendingEmergencyBooking(); }
export function setPendingEmergencyBooking(v){ return window.setPendingEmergencyBooking(v); }
export function opsPageActive(){ return window.opsPageActive(); }
export function renderOps(){ return window.renderOps(); }

// Two more app.js-owned crossings, added for the UI utility extraction (WI-26).
// getDemoAgents() is the same shape as getDemoProperties() (WI-23): the AGENTS
// demo object, read only by ui-utility.js's share modal for its legacy PROPS
// mock branch. AGENTS had no window binding before this extraction; a
// `window.AGENTS = AGENTS;` line was added right after its own definition in
// app.js, backing this wrapper, the same as window.PROPS.
// refreshPlatformStatCards() is the About modal's "By the numbers" refresh.
// It cannot be a snapshot read like getPropertyCache(): PLATFORM_STATS is a
// `let` that loadPlatformStats() reassigns, so the one-line decision of
// whether to apply cached stats or fetch them has to stay in app.js next to
// the variable it reads (see the window.refreshPlatformStatCards line below
// loadPlatformStats() there).
export function getDemoAgents(){ return window.AGENTS; }
export function refreshPlatformStatCards(){ return window.refreshPlatformStatCards(); }

// Verified ring around an avatar circle (styles in main.css: .ldp-avatar.ring-verified / .ring-unverified).
// The photo, when there is one, is painted inside the same element, so the ring frames it unchanged.
export function setAvatarVerifiedRing(elId, verified){
  var el = document.getElementById(elId);
  if(!el) return;
  el.classList.toggle('ring-verified', !!verified);
  el.classList.toggle('ring-unverified', !verified);
}
