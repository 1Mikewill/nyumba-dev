/* global google */
// ── Page router: SP, the nav "Properties" dropdown, URL bootstrap, and
// popstate ──────────────────────────────────────────────────────────────
// Extracted from src/js/app.js. Eighth (and last) of the Phase 4 app.js
// splits called for in docs/IMPLEMENTATION_PLAN.md (WI-28). Same leaf-module
// shape as the seven before it: real state, real DOM updates, and the one
// function (SP) nearly every page-navigation path in this app dispatches
// through, live here; app.js imports what it still needs and re-exposes
// anything an inline onclick="" attribute calls by name, since those always
// run against the global scope.
//
// Covers: SP() (the page-switch orchestrator), the nav "Properties" dropdown
// (toggleNavPropertiesMenu/navGoProperties + its outside-click listener),
// the bootstrapRouteFromUrl() deep-link IIFE, showPage()/showLayer() for Back (back-stack.js), and
// setTgl() (the Properties page's Buy/Rent + county toggle -- not named in
// the ticket title, but called directly by three of the four pieces above,
// so splitting it into a separate file would just add a crossing back into
// this one for no real benefit).
//
// What did NOT move, and why: every per-page render function SP() dispatches
// into (renderWish, renderRecentlyViewed, renderMsgThreads,
// openThread, renderRequests,
// lockBodyScroll, loadHostDashboard, the Map Search renderers, and the
// sessionRestorePromise it awaits on the List a Property branch) stays in
// app.js -- these are real app.js state/features in their own right, several
// shared by multiple unrelated pages (lockBodyScroll by all four dashboard
// portals), not this router's own concern. Reached through window.X (the
// same crossing every other leaf module already uses for an app.js-owned
// function), guarded with the same typeof checks the original code already
// had. PROPERTY_COUNTY_FILTER itself stays an app.js-owned `let` too --
// four other app.js functions (setF/browseLocation/applyAdv/clearAdv) read
// and write it directly -- reached here through ui-primitives.js's
// getPropertyCountyFilter()/setPropertyCountyFilter(), the same
// getter/setter-function shape already used for PLATFORM_STATS.
import {
  pathToRoute, pageToPath, updatePageMeta,
  ROLE_DASHBOARD_PAGES, applyListPropertyRoleGate, dashboardPageForRole, savedSessionToken,
  signupRoleFromSearch,
} from './routing.js';
import { restoreSession, hasResetToken } from './auth.js';
import { hasClaimInviteToken, renderClaimInvitePage } from './tenant-invite.js';
import { T, getPropertyCountyFilter, setPropertyCountyFilter } from './ui-primitives.js';
import { loadListingsGrid, loadRealProperties, openSharedListing } from './listings.js';
import { renderBookings } from './booking-payment.js';
import { renderUserDashboardPage, loadUserDashboardDocuments } from './pages/user-dashboard.js';
import { renderAgentDashboardPage } from './pages/agent-dashboard.js';
import { renderProviderDashboardPage, loadProviderDashboardData, pdLoadBalance } from './pages/provider-dashboard.js';
import { renderLandlordDashboardPage } from './pages/landlord-dashboard.js';
import { renderHostDashboardPage, loadAndRenderHostProperties, loadAndRenderHostFacilities, loadAndRenderHostLinkPicker, loadAndRenderHostBookings, loadAndRenderHostPayments } from './pages/host-dashboard.js';
import { renderAdminDashboardPage, startAdminLiveCounts } from './pages/admin-dashboard.js';
import { renderStaysPage } from './pages/stays.js';
import { showDashboardHelp } from './dashboard-help.js';
import { openLandlordPortal } from './landlord.js';
import { setCRMTab } from './agent-crm.js';
import { handleMetaReturn } from './lead-sources-ui.js';
import { ensureGoogleMapsLoaded } from './maps-loader.js';
import { renderPropertyEnquiriesPage } from './pages/property-enquiries.js';
import { refreshMessageBadge } from './message-badge.js';
import { renderMyAccountPage } from './pages/my-account.js';
import { renderRentalManagementPage } from './pages/rental-management.js';
import { openAgentPage } from './agent-profile.js';
import { showPageGuide } from './page-guide.js';
import { openBlogArticle } from './blog.js';
import { setAddress, leavingPage, startBackStack, backStackReady, nextLayerHasAddress, viewChanged, isGoingBack, backTo } from './back-stack.js';
import { sectionForPage, sectionPath, sectionText, slugify } from '../../shared/site-pages.js';

// A dashboard's bell and its Messages item show counts as soon as it opens,
// not only after the next background refresh.
function refreshDashboardCounts(){
  if(typeof window.loadNotifications==='function') window.loadNotifications();
  refreshMessageBadge();
}

// Pages whose answer depends on who is signed in, sign-in and sign-up included.
const SESSION_PAGES = ['signin', 'signup', 'account', 'my-account', 'messages', 'my-tenancy', 'property-enquiries'];
const needsSession = id => SESSION_PAGES.includes(id) || !!ROLE_DASHBOARD_PAGES[id];
let sessionChecked = false; // the saved session's first check has finished
let latestNav = 0;

// Called from booking-payment.js and every other leaf module via
// window.SP(...)/navigate(...), not an ES import -- see ui-primitives.js's
// navigate() header comment for why.
// `at` narrows a public page to one county or town ({slug, county} or
// {slug, place}) or, for services, one trade ({slug, skill}).
function SP(id,btn,at){
  at = at && at.slug ? at : {};
  // A saved token whose check hasn't come back yet is not a guest. Deciding now
  // would leave a signed-in person on the sign-in form, so wait for the answer,
  // unless they open something else in the meantime.
  const nav = ++latestNav;
  if(needsSession(id) && !window.currentUser && !sessionChecked && savedSessionToken()){
    T('Signing you back in…');
    Promise.resolve(window.sessionRestorePromise).catch(function(){}).then(function(){
      sessionChecked = true;
      if(nav === latestNav) SP(id, btn, at);
    });
    return;
  }
  // The old account page is gone. Account lands on the signed-in user's dashboard, and guests go to sign-in.
  if(id==='account') id = window.currentUser ? dashboardPageForRole(window.currentUser.role) : 'signin';
  if(id==='my-account' && !window.currentUser) id = 'signin';
  // A signed-in user landing on signup/signin (e.g. opening /signup directly)
  // should bounce to their own dashboard, not see a blank create-account form
  // under their own session -- same reasoning as the 'account' redirect just
  // above. The homepage's "Get Started as <role>" cards don't rely on this:
  // signupAs() (auth.js) handles a signed-in click itself, telling a user
  // whose role doesn't match that they lack access instead of bouncing them.
  if((id==='signup'||id==='signin') && window.currentUser){
    T("You're already signed in as "+window.currentUser.name);
    return SP(dashboardPageForRole(window.currentUser.role));
  }
  if((id==='messages'||id==='my-tenancy') && !window.currentUser){
    T(id==='messages' ? 'Sign in to view your messages' : 'Sign in to view your shared documents');
    return SP('signin');
  }
  if(id==='property-enquiries' && !window.currentUser){
    T('Sign in to view your enquiries');
    return SP('signin');
  }
  var requiredRole = ROLE_DASHBOARD_PAGES[id];
  if(requiredRole){
    if(!window.currentUser){ T('Sign in to view this page'); return SP('signin'); }
    if(window.currentUser.role !== requiredRole){ T("You don't have access to that page"); return SP('home'); }
  }
  leavingPage();
  leavePortals(id);
  document.querySelectorAll('.page').forEach(function(p){p.classList.remove('act');});
  var el=document.getElementById(id);if(el)el.classList.add('act');
  // Pause/reset any page video that isn't the one being navigated to, so a
  // looping background video (e.g. the About page overview clip) doesn't
  // keep playing invisibly -- and burning CPU/battery -- after the user
  // navigates away. preload="none" on those videos means this is cheap:
  // there's nothing to pause until playback was actually started below.
  document.querySelectorAll('.page:not(.act) video').forEach(function(v){
    try{ v.pause(); v.currentTime=0; }catch(e){}
  });
  document.querySelectorAll('.nl').forEach(function(l){l.classList.remove('on');});
  if(btn)btn.classList.add('on');
  else{
    // Stays/Land were folded into the Properties dropdown -- their own
    // nl-stays/nl-land nav buttons no longer exist, so highlight that instead.
    var fallbackId=(id==='stays'||id==='land')?'properties':id;
    var nb=document.getElementById('nl-'+fallbackId);if(nb)nb.classList.add('on');
  }
  // The phone's bottom bar. Sign-in counts as Account.
  document.querySelectorAll('#bnav [data-page]').forEach(function(b){
    if(b.dataset.page === (id==='signin' ? 'my-account' : id)) b.setAttribute('aria-current','page');
    else b.removeAttribute('aria-current');
  });
  if(!isGoingBack()) window.scrollTo({top:0,behavior:'smooth'}); // Back returns to where the page was (back-stack.js)
  var ft=document.getElementById('ft');
  if(ft)ft.style.display=id==='home'?'block':'none';
  // Per-page render hooks — all in one place, no wrapper stacking
  if(id==='forgot-password') {
    var fpForm=document.getElementById('fp-form'), fpSent=document.getElementById('fp-sent'), fpEmail=document.getElementById('fp-email');
    if(fpForm) fpForm.style.display='';
    if(fpSent) fpSent.style.display='none';
    if(fpEmail) fpEmail.value='';
  }
  if(id==='reset-password' && !hasResetToken()) {
    T('This reset link is invalid — please request a new one');
    SP('forgot-password');
    return;
  }
  if(id==='claim-invite' && !hasClaimInviteToken()) {
    T('This invite link is invalid or has expired — ask your landlord to resend it');
    SP('home');
    return;
  }
  if(id==='claim-invite') {
    Promise.resolve(window.sessionRestorePromise).then(function(){
      if(document.getElementById('claim-invite')?.classList.contains('act')) renderClaimInvitePage();
    });
  }
  if(id==='my-tenancy') loadUserDashboardDocuments('my-tenancy-documents', true);
  if(id==='about'){ var abtV=document.getElementById('abt-video'); if(abtV){ abtV.play().catch(function(){}); } }
  if(id==='wishlist')        window.renderWish();
  if(id==='bookings')        renderBookings();
  if(id==='home')            window.renderRecentlyViewed();
  if(id==='my-account')      renderMyAccountPage();
  if(id==='rental-management') renderRentalManagementPage();
  if(id==='land') {
    setHeading('land-title', 'land', at);
    loadListingsGrid('g-land', 'land', at.county || null, at.place ? {place:at.place} : null, 'land parcels');
  }
  if(id==='messages')        { if(typeof window.renderMsgThreads==='function') window.renderMsgThreads(); }
  if(id==='property-enquiries') renderPropertyEnquiriesPage();
  if(id==='requests')        { if(typeof window.renderRequests==='function') window.renderRequests(); }
  if(id==='user-dashboard')  { if(typeof renderUserDashboardPage==='function') renderUserDashboardPage(); showDashboardHelp('buyer'); }
  if(id==='agent-dashboard') {
    if(typeof window.watchOwnerDecisionUpdates==='function') window.watchOwnerDecisionUpdates();
    if(typeof renderAgentDashboardPage==='function') renderAgentDashboardPage();
    refreshDashboardCounts();
    // #agent-portal is a fixed full-screen overlay (see main.css) hidden
    // unless .open is present -- the .page/.act toggle alone doesn't show it.
    var agentPortal = document.getElementById('agent-portal');
    if (agentPortal) agentPortal.classList.add('open');
    showDashboardHelp('agent');
    enterPortal('agent-dashboard');
    // Every visit to the agent dashboard should reflect current data (a lead
    // added from another device, a commission just approved), not whatever
    // was cached the first time this session's dashboard loaded -- same fix
    // as the Landlord Portal's openLandlordPortal(true). setCRMTab() already
    // does loadCRMData(true) plus the correct render call for whichever
    // panel is passed, so re-running it for the currently-visible panel (or
    // 'pipeline' as the default, first-load panel) covers every CRM tab.
    if (typeof setCRMTab === 'function') {
      var crmPanels = ['pipeline','leads','viewings','requests','sources','commission','earb','performance','market','listings'];
      var activePanel = crmPanels.find(function(p) {
        var el = document.getElementById('crm-panel-' + p);
        return el && el.style.display !== 'none';
      }) || 'pipeline';
      // Back from connecting Facebook: say how it went and show Lead Sources.
      if (handleMetaReturn()) {
        activePanel = 'sources';
        var srcNav = document.getElementById('agp-nav-sources');
        if (srcNav) {
          document.querySelectorAll('#agent-portal .ldp-nav-item').forEach(function(t){ t.classList.remove('ldp-active'); });
          srcNav.classList.add('ldp-active');
        }
      }
      setCRMTab(activePanel);
    }
  }
  if(id==='landlord-dashboard') {
    if(typeof window.watchOwnerDecisionUpdates==='function') window.watchOwnerDecisionUpdates();
    if(typeof renderLandlordDashboardPage==='function') renderLandlordDashboardPage();
    if(typeof openLandlordPortal==='function') openLandlordPortal(true);
    // #landlord-portal is a fixed full-screen overlay (see main.css) hidden
    // unless .open is present -- the .page/.act toggle alone doesn't show it.
    var portal = document.getElementById('landlord-portal');
    if (portal) portal.classList.add('open');
    refreshDashboardCounts();
    showDashboardHelp('landlord');
    enterPortal('landlord-dashboard');
  }
  // Now a full-screen sidebar-portal overlay, same as the landlord/agent/
  // provider/admin dashboards above -- moved onto the same shared shell for
  // consistency, raised directly by the user. #host-portal (hidden unless
  // .open is present) is built fresh by renderHostDashboardPage() above, so
  // it must have already run before this toggles it open.
  if(id==='host-dashboard') {
    if(typeof window.watchOwnerDecisionUpdates==='function') window.watchOwnerDecisionUpdates();
    if(typeof renderHostDashboardPage==='function') renderHostDashboardPage();
    refreshDashboardCounts();
    if(typeof window.loadHostDashboard==='function') window.loadHostDashboard();
    if(typeof loadAndRenderHostProperties==='function') loadAndRenderHostProperties();
    if(typeof loadAndRenderHostFacilities==='function') loadAndRenderHostFacilities();
    if(typeof loadAndRenderHostLinkPicker==='function') loadAndRenderHostLinkPicker();
    if(typeof loadAndRenderHostBookings==='function') loadAndRenderHostBookings();
    if(typeof loadAndRenderHostPayments==='function') loadAndRenderHostPayments();
    var hostPortal = document.getElementById('host-portal');
    if (hostPortal) hostPortal.classList.add('open');
    showDashboardHelp('host');
    enterPortal('host-dashboard');
  }
  if(id==='admin-dashboard') {
    var adRoot = document.getElementById('admin-dashboard');
    var adAlreadyRendered = adRoot && adRoot.dataset.rendered === '1';
    if(typeof renderAdminDashboardPage==='function') renderAdminDashboardPage();
    // #admin-portal is a fixed full-screen overlay (see main.css) hidden
    // unless .open is present -- the .page/.act toggle alone doesn't show it.
    var adminPortal = document.getElementById('admin-portal');
    if (adminPortal) adminPortal.classList.add('open');
    refreshDashboardCounts();
    enterPortal('admin-dashboard');
    startAdminLiveCounts();
    // renderAdminDashboardPage() only loads real data on its very first call
    // this session (its own dataset.rendered guard) -- every later visit
    // needs an explicit refresh of whichever section is showing, same
    // fix shape as the Landlord Portal/Agent CRM force-reloads above. Clear
    // each "loaded once" section's own dataset.loaded flag too, so the next
    // click on any of them (not just the one currently visible) also
    // reloads instead of reusing a stale cache from before this visit.
    if (adAlreadyRendered && typeof window.adminSetSection === 'function') {
      var adOnceSections = ['listings','licences','verifications','providers','bookings','mpesa','ledger','audit','users'];
      var adAllSections = adOnceSections.concat('overview','commissions','payouts','broadcasts');
      var activeSection = adAllSections.find(function(s) {
        var el = document.getElementById('ad-section-' + s);
        return el && el.classList.contains('active');
      }) || 'overview';
      adOnceSections.forEach(function(s) {
        var el = document.getElementById('ad-section-' + s);
        if (el) delete el.dataset.loaded;
      });
      window.adminSetSection(activeSection);
    }
  }
  if(id==='provider-dashboard') {
    if(typeof window.watchOwnerDecisionUpdates==='function') window.watchOwnerDecisionUpdates();
    var pdRoot = document.getElementById('provider-dashboard');
    var pdAlreadyRendered = pdRoot && pdRoot.dataset.rendered === '1';
    if(typeof renderProviderDashboardPage==='function') renderProviderDashboardPage();
    // #provider-portal is a fixed full-screen overlay (see main.css) hidden
    // unless .open is present -- the .page/.act toggle alone doesn't show it.
    var providerPortal = document.getElementById('provider-portal');
    if (providerPortal) providerPortal.classList.add('open');
    refreshDashboardCounts();
    showDashboardHelp('provider');
    enterPortal('provider-dashboard');
    // renderProviderDashboardPage() only loads real data on its very first
    // call this session -- every later visit needs an explicit reload, same
    // fix shape as the Landlord Portal/Agent CRM/Admin force-reloads above.
    if (pdAlreadyRendered) {
      if (typeof loadProviderDashboardData === 'function') loadProviderDashboardData();
      if (typeof pdLoadBalance === 'function') pdLoadBalance();
    }
  }
  if(id==='stays') {
    renderStaysPage();
    setHeading('stays-title', 'stays', at);
    // Ensure browse tab is active by default
    setTimeout(function(){
      var bt = document.getElementById('stab-browse');
      if(bt && !bt.classList.contains('active')) { /* already set */ }
      // Init stays grid -- unfiltered, so a destination picked on an earlier
      // visit is dropped rather than left showing as active.
      if (typeof window.clearStayDestination === 'function') window.clearStayDestination(true);
      loadListingsGrid('g-stays', 'stay', at.county || null, at.place ? {place:at.place} : null, 'stays');
    }, 50);
  }
  if(id==='services') {
    // Ensure book tab is active by default
    setTimeout(function(){
      var bt = document.getElementById('svtab-book');
      if(bt) { bt.style.background='var(--sur)'; bt.style.color='var(--text)'; }
      setHeading('services-title', 'services', at);
      if(at.skill) window.showProvidersForSkill(at.skill.value);
    }, 50);
  }
  if(id==='map-search'){
    var mapState = window.getMapSearchState ? window.getMapSearchState() : {};
    if(typeof google!=='undefined'&&google.maps&&mapState.map){
      // Already initialized from an earlier visit this session -- just
      // resize/recenter, same as before the lazy loader.
      google.maps.event.trigger(mapState.map,'resize');
      mapState.map.setCenter({lat:-1.2921,lng:36.8219});
      mapState.map.setZoom(12);
      if(!mapState.markers.length) window.renderAllMapMarkers();
      window.renderMapPanel(mapState.filter);
    } else {
      // First visit this session -- used to rely on Google's own one-time
      // boot callback (main.js loaded the script unconditionally at app
      // boot); now the script loads on demand, right here, the first time
      // someone actually opens this page.
      ensureGoogleMapsLoaded().then(function(){
        if (typeof window.initOmariMap === 'function') window.initOmariMap();
      }).catch(function(){
        var el = document.getElementById('gmap');
        if (el) el.innerHTML = '<div style="display:flex;align-items:center;justify-content:center;height:100%;flex-direction:column;gap:12px;padding:32px;text-align:center;"><div style="font-size:36px;">🗺️</div><div style="font-size:14px;font-weight:600;">Add VITE_GOOGLE_MAPS_KEY to .env and restart</div></div>';
        var ov = document.getElementById('map-loading');
        if (ov) ov.style.display = 'none';
      });
    }
  }
  if(id==='list-property') {
    applyListPropertyRoleGate();
    // A hard refresh or deep link lands here before restoreSession()'s async
    // /api/auth/me round trip resolves, so window.currentUser can still be
    // null on the check just above even for a legitimately allowed agent/
    // landlord/admin. Re-apply the same gate once the real session is known,
    // so it self-corrects instead of staying wrong for the rest of the visit.
    window.sessionRestorePromise.then(function(){
      if(document.getElementById('list-property')?.classList.contains('act')) applyListPropertyRoleGate();
    });
  }

  // Properties gets a more specific URL (mode + optional county) set by
  // setTgl() right after this call returns, so skip the generic push here
  // to avoid a meaningless intermediate history entry.
  if(id!=='properties'){
    var key = sectionForPage(id);
    var path = key && at.slug ? sectionPath(key, at.slug) : pageToPath(id);
    setAddress(path);
    updatePageMeta(key || id, at);
    showPageGuide(key, at);
  }
}

// The page's main heading, naming the place when it is about one.
function setHeading(elId, key, at){
  var el = document.getElementById(elId);
  if(el) el.textContent = sectionText(key, at).h1;
}

// The Buy/Rent page's heading, address, title and guide for a county or town.
// Also used by its filters (app.js).
export function showPropertiesAddress(m, county, place){
  var key = m==='buy' ? 'sale' : 'rent';
  var at = place ? {slug:slugify(place), place:place} : county ? {slug:slugify(county), county:county} : {};
  setHeading('prop-title', key, at);
  document.getElementById('prop-sub').textContent = m==='buy' ? 'Homes and commercial property' : 'Monthly and long-term rentals';
  var path = sectionPath(key, at.slug);
  setAddress(path);
  updatePageMeta(key, at);
  showPageGuide(key, at);
}

// `place` is a town from a link such as /for-rent/kitengela. Without it the
// page uses the county filter, if one is set.
function setTgl(m, place){
  document.getElementById('tg-buy').classList.toggle('on',m==='buy');
  document.getElementById('tg-rent').classList.toggle('on',m==='rent');
  if(typeof window.resetPropQuickFilters === 'function') window.resetPropQuickFilters(m);
  var county = getPropertyCountyFilter();
  showPropertiesAddress(m, county, place);
  loadRealProperties(m, place ? null : county, place ? {place:place} : null);
}

// ── Nav "Properties" dropdown (Buy / Rent / Stays / Land) ──────────────────
function toggleNavPropertiesMenu(e){
  if(e) e.stopPropagation();
  document.getElementById('nav-properties-menu')?.classList.toggle('open');
}
function navGoProperties(mode){
  document.getElementById('nav-properties-menu')?.classList.remove('open');
  var trigger = document.getElementById('nl-properties');
  if(mode==='stays'){ SP('stays', trigger); }
  else if(mode==='land'){ SP('land', trigger); }
  else { SP('properties', trigger); setTgl(mode); }
}
document.addEventListener('click', function(e){
  var wrap = document.querySelector('.nl-dropdown');
  if(wrap && !wrap.contains(e.target)) document.getElementById('nav-properties-menu')?.classList.remove('open');
});

// A deep link (e.g. /for-sale/kiambu) lands on a fresh tab with no app state,
// so the path has to be parsed and dispatched before anything else runs --
// same reasoning, same boot-time pattern, as auth.js's reset-token capture
// (which now runs even earlier, at that module's own import time).
// The server sends each page's text with it for readers that can't run this
// app (server/site-render.js). Once the app is running it shows the same
// content itself.
function clearPrerender(){
  document.getElementById('prerender')?.remove();
}

(function bootstrapRouteFromUrl(){
  const route = pathToRoute(window.location.pathname);
  if (route.id === 'home') clearPrerender();
  const dispatch = async () => {
    clearPrerender();
    if (route.id === 'home') return; // already the default state, nothing to do
    // SP()'s role-dashboard access check reads window.currentUser, which
    // restoreSession() only populates after an async /api/auth/me round trip.
    // Its own DOMContentLoaded listener is registered later in this file, so
    // without this, a legitimately logged-in admin hard-refreshing
    // /admin-dashboard would get bounced to sign-in purely from a timing
    // race, not because they actually lack access. ROLE_DASHBOARD_PAGES is a
    // `var` defined later in the file but already assigned by the time this
    // async callback actually runs (same reasoning as the comment below).
    if (needsSession(route.id) || route.id === 'agent') {
      await restoreSession(); // imported from auth.js -- a live binding, always safely callable here
    }
    if (route.id === 'listing') {
      await openListingRoute(route.listingId);
    } else if (route.id === 'agent') {
      await openAgentRoute(route.agentId);
    } else if (route.id === 'properties') {
      setPropertyCountyFilter(route.county);
      SP('properties');
      setTgl(route.mode || 'buy', route.place);
    } else if (route.articleId) {
      openArticleRoute(route.articleId);
    } else if (route.id === 'signup' && signupRoleFromSearch(window.location.search)) {
      // An ad or a post for one kind of member: /signup?as=landlord
      await window.signupAs(signupRoleFromSearch(window.location.search));
    } else if (document.getElementById(route.id)) {
      SP(route.id, null, route);
    }
  };
  const boot = () => dispatch().catch(err => console.error('Failed to open the linked page:', err)).then(backStackReady);
  startBackStack({ showPage, showLayer });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else setTimeout(boot, 0); // defer -- module scripts run before later const/let declarations in this same file are initialized
})();

// A shared listing link: open the listing over the page it belongs on. A
// listing that's gone leaves the visitor on the home page with a short note.
async function openListingRoute(listingId) {
  const listingTitle = document.title;
  const path = window.location.pathname;
  const opened = await openSharedListing(listingId, function(row) {
    if (row.type === 'stay') SP('stays');
    else if (row.type === 'land') SP('land');
    else { SP('properties'); setTgl(row.type === 'rent' ? 'rent' : 'buy'); }
  });
  // The page under the listing set its own title and address; the listing gets
  // its own back while it is open.
  if (!opened) setAddress('/');
  else { document.title = listingTitle; nextLayerHasAddress(path); }
}

// A guide's own address: the guide over the page that lists them all.
function openArticleRoute(articleId) {
  const title = document.title;
  const path = window.location.pathname;
  SP('blog');
  nextLayerHasAddress(path);
  openBlogArticle(articleId);
  document.title = title;
}

// A shared agent link: their card over the agents page.
async function openAgentRoute(agentId) {
  const path = window.location.pathname;
  SP('agents');
  if (await openAgentPage(agentId)) nextLayerHasAddress(path);
}

// Back and forward (back-stack.js): show the page an address belongs to...
async function showPage(path) {
  const route = pathToRoute(path);
  if (route.id === 'properties') {
    setPropertyCountyFilter(route.county);
    SP('properties');
    setTgl(route.mode || 'buy', route.place);
    return;
  }
  if (needsSession(route.id)) await restoreSession();
  if (document.getElementById(route.id)) SP(route.id, null, route);
}

// ...and the pop-up on top of it, when that has an address of its own.
async function showLayer(path) {
  const route = pathToRoute(path);
  if (route.id === 'listing') await openSharedListing(route.listingId);
  else if (route.id === 'agent') await openAgentPage(route.agentId);
  else if (route.articleId) openBlogArticle(route.articleId);
}

// A dashboard is a full-screen layer over the site that locks the page behind
// it. Whichever way someone leaves it, including Back, it has to come off.
const PORTAL_MODES = {
  'agent-dashboard': ['agent-portal', 'agent-mode'], 'landlord-dashboard': ['landlord-portal', 'landlord-mode'],
  'host-dashboard': ['host-portal', 'host-mode'], 'admin-dashboard': ['admin-portal', 'admin-mode'],
  'provider-dashboard': ['provider-portal', 'provider-mode'],
};
function leavePortals(nextPage) {
  Object.keys(PORTAL_MODES).forEach(function(page) {
    if (page === nextPage) return;
    document.getElementById(PORTAL_MODES[page][0])?.classList.remove('open');
    if (!document.body.classList.contains(PORTAL_MODES[page][1])) return;
    document.body.classList.remove(PORTAL_MODES[page][1]);
    if (typeof window.closePortalSidebar === 'function') window.closePortalSidebar();
    window.unlockBodyScroll();
  });
}
// Locks once per visit, however often the dashboard is opened again.
function enterPortal(page) {
  const mode = PORTAL_MODES[page][1];
  if (document.body.classList.contains(mode)) return;
  document.body.classList.add(mode);
  window.lockBodyScroll();
}

// Links to public pages are real addresses, so they can be crawled, copied or
// opened in a new tab. A plain click moves within the app instead of reloading.
document.addEventListener('click', function(e){
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const link = e.target.closest && e.target.closest('a[data-page-link], #page-guide a[href^="/"]');
  if (!link) return;
  const route = pathToRoute(link.getAttribute('href'));
  if (!document.getElementById(route.id)) return;
  e.preventDefault();
  document.getElementById('nav-properties-menu')?.classList.remove('open');
  document.getElementById('mm')?.classList.remove('op');
  if (route.id === 'properties') {
    setPropertyCountyFilter(route.county);
    SP('properties');
    setTgl(route.mode, route.place);
  } else SP(route.id, null, route);
});

// Called from booking-payment.js/auth.js/services-marketplace.js/agent-crm.js
// via window.SP(...)/navigate(...), and from index.html's inline onclick=""
// handlers directly -- same reasoning as every other leaf module's exposure
// block in app.js.
window.SP = SP;
window.viewChanged = viewChanged;
window.backTo = backTo;
window.setTgl = setTgl;
window.toggleNavPropertiesMenu = toggleNavPropertiesMenu;
window.navGoProperties = navGoProperties;
