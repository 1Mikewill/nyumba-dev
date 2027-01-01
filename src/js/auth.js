// ── Authentication / session ─────────────────────────────────────────────
// Extracted from src/js/app.js. Third of the Phase 4 app.js splits called
// for in docs/IMPLEMENTATION_PLAN.md ("Split app.js into authentication,
// listings, booking/payment, dashboards, marketplace, landlord, routing,
// and UI utility modules"). Same leaf-module shape as booking-payment.js
// (WI-19) and listings.js (WI-20): real state, real fetch calls, and real
// DOM updates live here; app.js imports what it still needs and re-exposes
// anything an inline onclick="" attribute in index.html calls by name,
// since those always run against the global scope.
//
// Covers: sign-in, sign-up, sign-out, forgot/reset password, Google
// Sign-In, the password-strength
// hint shown while typing, and session restore/persistence on page load.
//
// window.currentUser and localStorage's 'omari_token' need no ui-primitives
// wrapper at all, unlike REAL_PROPERTIES_CACHE in the WI-19/WI-20
// extractions -- neither one ever had an app.js module-scoped ES binding to
// begin with. Every file in this app, app.js included, has only ever read
// and written them as bare globals (booking-payment.js and listings.js
// already do -- see their own source), so this file doing the same is
// consistent with the existing convention everywhere else, not a new
// crossing that needs guarding. This module owns *setting* them (on
// sign-in/sign-up/Google sign-in/sign-out/session-restore); nothing about
// that requires them to be anything other than what they already are.
//
// Two close relatives stay behind in app.js on purpose -- not because
// they're unrelated, but because their own real dependencies point at state
// this module has no natural claim to, the same reasoning listings.js's
// header comment gives for why REAL_PROPERTIES_CACHE/realPropCard() and the
// SAVED_LISTING_IDS trio stayed put during that extraction:
//
//  - resetSessionScopedCaches() stays in app.js because its entire body is
//    reassigning LDP_*/CRM_* module-scoped variables (Landlord Portal and
//    Agent CRM cached data) that belong to those features, not to auth --
//    this function just happens to be *triggered* by sign-in/sign-out, the
//    same way handleSignOut() triggers refreshSavedHeartIcons() without
//    SAVED_LISTING_IDS belonging to this module either. Reached here via
//    ui-primitives.js's resetSessionScopedCaches() wrapper.
//  - updateProfileDisplay() stays in app.js for the identical reason: past
//    updating the nav button (now this module's updateNavAuthButton(),
//    called directly since app.js imports it from here), the rest of its
//    body calls loadNotifications() (the notifications feature's own
//    fetch-and-render, used by two other bell dropdowns that have nothing
//    to do with auth) and updateDashboardLabels() (the dashboard-menu-label
//    feature). Moving it here would mean this module reaching *back* into
//    two more app.js-owned features just to satisfy one function's body --
//    more crossings for no cohesion gain. Reached via ui-primitives.js's
//    updateProfileDisplay() wrapper.
//
// The SAVED_LISTING_IDS trio itself (loadSavedListingIdsCache(),
// refreshSavedHeartIcons(), and a small new resetSavedListingIds() setter
// added alongside them) also stays in app.js, per listings.js's own header
// comment on why they didn't move there either -- reached here via three
// more ui-primitives.js wrappers of the same shape.
//
// RESET_TOKEN moves here from its previous home near the top of app.js: it
// exists purely to hand handleResetPassword() the ?reset_token=... query
// param a password-reset email link lands on, which is exactly this
// module's business. app.js's own SP() router still needs to know whether a
// token is present (to bounce a token-less visit to /reset-password away
// again) -- reached via this file's exported hasResetToken(), a normal
// one-directional import (app.js already imports plenty from this file),
// not a crossing back into app.js.
//
// T (toast) and navigate() (page router, wrapping window.SP) come from
// ui-primitives.js rather than a direct window.X reference scattered
// through this file -- see that file's header comment for why every app.js
// crossing point gets a named wrapper there instead. This file has no OM2/
// CM (modal open/close) calls at all: none of the moved auth flows open or
// close a modal.

import {
  T, CM, navigate,
  resetSessionScopedCaches, loadSavedListingIdsCache, refreshSavedHeartIcons,
  resetSavedListingIds, updateProfileDisplay, apiErrorText,
} from './ui-primitives.js';
import { resumeAgentRating } from './agent-profile.js';
import { escapeHtml } from './rendering.js';
import { skillOptionsHtml } from './service-skills.js';
import { renderProviderArea, readProviderArea } from './provider-area.js';
import { dashboardPageForRole, personaEntryAction, homeRolesVisible, savedSessionToken } from './routing.js';
import { trackSignup } from './tiktok-pixel.js';
import { openAccountPanel } from './account-panel.js';
import { pendingClaimInviteToken } from './tenant-invite.js';

// ── Password-reset deep link ─────────────────────────────────────────────
// Holds the raw token from a password-reset email link (?reset_token=...)
// for the duration of the reset-password page visit only.
let RESET_TOKEN = null;

// A reset link lands on a fresh browser tab with no app state, so the token
// has to be read straight off the URL before anything else runs.
//
// The pre-extraction version of this IIFE called SP('reset-password')
// directly -- safe at any point in app.js's own execution because a
// `function SP(){...}` declaration is fully hoisted, body included, so the
// identifier was always callable regardless of source order. navigate()
// here instead reads window.SP (ui-primitives.js), a plain property that
// app.js only assigns via a runtime statement (window.SP=SP, near the end
// of its body) -- not hoisted, so it doesn't exist yet at the point this
// runs. And this file runs *before* that point unconditionally: as a
// static dependency of app.js, auth.js's own top-level code (this IIFE
// included) finishes evaluating before app.js's body starts, let alone
// reaches its window.SP assignment near the end. Calling navigate()
// synchronously here -- as the original code's `else openResetPage()`
// branch did -- throws immediately for every real password-reset link
// visit and aborts the whole module graph before app.js's body (and every
// window.X exposure in it) ever runs, breaking the entire app, not just
// this page. Deferred with the same setTimeout(fn,0) idiom app.js's own
// bootstrapRouteFromUrl/captureNotifLinkFromUrl IIFEs already use -- though
// for a different underlying reason (those two call the hoisted bare SP
// identifier, safe regardless of order; they defer because they read a
// let/const declared later in app.js, not because of window.SP). Deferring
// here works for the same structural reason theirs does: by the time the
// callback actually runs, the full synchronous module-evaluation chain
// (auth.js, then app.js -- including window.SP=SP -- then main.js) has
// finished, whatever each callback turns out to need from it.
(function captureResetTokenFromUrl(){
  const params = new URLSearchParams(window.location.search);
  const token = params.get('reset_token');
  if (!token) return;
  RESET_TOKEN = token;
  window.history.replaceState(window.history.state, '', window.location.pathname);
  const openResetPage = () => navigate('reset-password');
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', openResetPage);
  else setTimeout(openResetPage, 0);
})();

// app.js's SP() router reads this to bounce a token-less /reset-password
// visit back to /forgot-password -- see this file's header comment.
export function hasResetToken(){ return RESET_TOKEN !== null; }

// ══════════════════════════════════════════════════════════════
// SESSION RESTORATION — restore user from localStorage on page load
// ══════════════════════════════════════════════════════════════
export async function restoreSession(attempt){
  attempt = attempt || 0;
  updateNavAuthButton(); // set the correct default immediately, before the async check below resolves
  const token = localStorage.getItem('omari_token');
  if(!token) return;
  try {
    const res = await fetch('/api/auth/me', {
      headers: { 'Authorization': 'Bearer ' + token }
    });
    if(res.ok) {
      const user = await res.json();
      window.currentUser = user;
      updateProfileDisplay();
    } else if(res.status === 401 || res.status === 403) {
      // The two responses that genuinely mean "log out" -- requireAuth
      // returns 401 for a missing/expired/revoked token, and 403
      // specifically (only) for a suspended account. Neither is transient.
      localStorage.removeItem('omari_token');
      window.currentUser = null;
      updateNavAuthButton();
    } else if(attempt < 2) {
      // Anything else (a burst rate limit, a momentary 5xx) is a transient
      // server-side hiccup, not evidence the session is actually invalid --
      // previously this branch logged the user out regardless, which also
      // meant a single failed request permanently stuck every role-dependent
      // check on the page (e.g. List a Property's role gate) in the wrong
      // state for the rest of that page view, with no way to recover short of
      // a manual refresh. Retry a couple of times before giving up.
      await new Promise(r => setTimeout(r, 1000));
      return restoreSession(attempt + 1);
    } else {
      sessionRestoreFailed();
    }
  } catch(err) {
    if(attempt < 2){
      await new Promise(r => setTimeout(r, 1000));
      return restoreSession(attempt + 1);
    }
    console.error('Session restore failed:', err);
    sessionRestoreFailed();
  }
}

// The token is kept (this wasn't a "log out" answer), so a refresh tries
// again. Without this the person just looked signed out, with no reason.
function sessionRestoreFailed(){
  T('We couldn\u2019t reach OMARI to sign you back in. Check your connection and refresh the page.');
}

function updateHomeRolesSection(){
  const section = document.getElementById('home-roles');
  if(!section) return;
  section.hidden = !homeRolesVisible(window.currentUser, savedSessionToken());
}

export function updateNavAuthButton(){
  const loggedIn = !!window.currentUser;
  // Desktop "Account" now actually opens the real account/profile panel
  // (openAccountPanel(), previously only reachable one click deeper, from
  // inside a dashboard's own avatar) instead of navigating to the dashboard
  // -- raised directly by the user, who thought "Account" should mean
  // profile, not dashboard. A guest has no profile to show, so a guest click
  // is unchanged: straight to sign-in.
  const label = loggedIn ? '👤 Account' : 'Login / Sign Up';
  // Mobile's own "Dashboard" entry (renamed from "My Account" earlier, also
  // raised directly by the user) is left exactly as it is -- it already
  // correctly says what it does. Profile access on mobile lives in its own
  // separate "👤 Profile" menu entry (index.html) instead of reusing this
  // one, so neither request has to undo the other.
  const mobileLabel = loggedIn ? '⊞ Dashboard' : '🔑 Login / Sign Up';
  const target = loggedIn ? dashboardPageForRole(window.currentUser.role) : 'signin';

  const btn = document.getElementById('nav-account-btn');
  if(btn){ btn.textContent = label; btn.onclick = loggedIn ? () => openAccountPanel() : () => navigate('signin'); }

  updateHomeRolesSection();

  // Homepage hero's 4th CTA -- previously always said "My Dashboard" even
  // for a guest who had never signed up, where it silently just opened the
  // sign-in page. Same loggedIn check as nav-account-btn above, kept
  // honest about which it actually is.
  const heroBtn = document.getElementById('hero-dashboard-btn');
  if(heroBtn){ heroBtn.textContent = loggedIn ? 'My Dashboard' : 'Sign In'; heroBtn.onclick = loggedIn ? () => window.openDashboardForUser() : () => navigate('signin'); }

  const mBtn = document.getElementById('nav-account-btn-mobile');
  if(mBtn){
    mBtn.textContent = mobileLabel;
    mBtn.onclick = () => { navigate(target); mBtn.closest('#mm')?.classList.remove('op'); };
  }

  // These only make sense once signed in -- a guest has nothing saved, booked,
  // listed, or to be notified about yet. Mirrors each desktop id with its
  // mobile-menu equivalent (the old mobile menu was a flat, unfiltered list --
  // same items, just never gated the way their desktop counterparts already were).
  ['nl-wishlist', 'nav-bookings-btn', 'nav-messages-btn', 'nav-enquiries-btn', 'nav-list-btn', 'notif-btn', 'nav-agentcrm-btn',
   'nav-list-btn-mobile', 'nav-agentcrm-btn-mobile', 'nav-profile-btn-mobile'].forEach(function(id){
    const el = document.getElementById(id);
    if(el) el.style.display = loggedIn ? '' : 'none';
  });

  // Beyond "signed in or not", these are role-specific actions, not
  // universal ones -- an admin (or a provider) has no personal bookings to
  // view, no CRM pipeline unless they're also an agent, and isn't the one who
  // lists properties. Previously any signed-in role saw all three regardless,
  // which is real, unnecessary noise on the one dashboard (Admin) that's
  // meant to be a focused back-office view.
  var role = window.currentUser && window.currentUser.role;
  var roleVisibility = {
    'nav-bookings-btn': ['buyer', 'agent', 'landlord'],
    'nav-agentcrm-btn': ['agent'],
    'nav-agentcrm-btn-mobile': ['agent'],
    // A host already has their own "+ Add a Property" entry point inside the
    // Host Dashboard -- this is the global nav/hamburger shortcut to the List
    // a Property page, whose own "+ Add a Property" button opens the same
    // openAddBuildingModal() flow, which already supports hosts correctly
    // (type defaults to 'stay', confirmed working end to end). Missing here
    // since the host role (d73a506) landed one day before this role-visibility
    // map was introduced (ad3c29e) and host was never folded in.
    'nav-list-btn': ['agent', 'landlord', 'host', 'admin'],
    'nav-list-btn-mobile': ['agent', 'landlord', 'host', 'admin'],
  };
  Object.keys(roleVisibility).forEach(function(id){
    if (!loggedIn) return; // already hidden above
    var el = document.getElementById(id);
    if (el) el.style.display = roleVisibility[id].includes(role) ? '' : 'none';
  });

  // Group wrapper: "List & Manage" is hidden for guests, and also for a
  // signed-in role that has neither item visible (e.g. a buyer has no
  // listing or CRM tools) -- otherwise a mobile visitor would tap open an
  // empty-looking section. "My Account"/"My Activity" used to get the same
  // treatment here, but that whole menu section is gone now -- its items
  // (Saved Properties, Bookings, Requests, Messages) moved onto the
  // Dashboard instead.
  var manageGroup = document.getElementById('mm-grp-manage');
  if (manageGroup) {
    var listVisible = document.getElementById('nav-list-btn-mobile')?.style.display !== 'none';
    var crmVisible = document.getElementById('nav-agentcrm-btn-mobile')?.style.display !== 'none';
    manageGroup.style.display = (loggedIn && (listVisible || crmVisible)) ? '' : 'none';
  }
}

export function handleSignOut(){
  // #m-account is created lazily by account-panel.js's ensurePanel(), only
  // once the panel has actually been opened -- CM() itself does an
  // unguarded getElementById().classList, so calling it before the panel
  // has ever existed throws instead of harmlessly no-oping.
  if(document.getElementById('m-account')) CM('m-account');
  localStorage.removeItem('omari_token');
  window.currentUser = null;
  resetSavedListingIds();
  resetSessionScopedCaches();
  refreshSavedHeartIcons();
  updateNavAuthButton();
  T('Signed out ✓');
  navigate('signin');
}

function redirectToRoleDashboard(){
  const role = window.currentUser && window.currentUser.role;
  if(!role){ navigate('home'); return; }
  navigate(dashboardPageForRole(role));
}

async function persistAuthSession(data, successMessage){
  if(!data?.token){ return false; }
  localStorage.setItem('omari_token', data.token);
  window.currentUser = data.user || null;
  resetSessionScopedCaches();
  await loadSavedListingIdsCache();
  refreshSavedHeartIcons();
  updateProfileDisplay();
  if(successMessage){ T(successMessage); }
  if (pendingClaimInviteToken()) navigate('claim-invite');
  else if (!resumeAgentRating()) redirectToRoleDashboard();
  return true;
}

// Holds the server's proof that we already verified a brand-new Google
// identity, for the span between that verification and the Sign Up form
// (in its Google mode, see enterGoogleSignupMode) actually submitting.
// Nothing sensitive lives here -- the real proof is the signed pending_token
// itself, which the server re-checks on /google/complete; this is just
// convenience state so the form doesn't need its own hidden fields.
let GOOGLE_SIGNUP_PENDING = null;

export async function handleGoogleCredential(response){
  try {
    const res = await fetch('/api/auth/google', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ credential: response.credential }),
    });
    const data = await res.json();
    if(!res.ok){ T(data.error || 'Google sign-in failed'); return; }
    // No account exists yet for this Google identity -- this is a real
    // signup, not a sign-in. We never auto-pick a role (that was the whole
    // problem with the old behaviour here), so this hands off to a one-time
    // screen that collects the role and the Terms/Privacy consent before any
    // account is actually created.
    if(data.needs_setup){
      GOOGLE_SIGNUP_PENDING = { pending_token: data.pending_token, name: data.name, email: data.email };
      navigate('signup');
      enterGoogleSignupMode(GOOGLE_SIGNUP_PENDING);
      T('No OMARI account uses ' + data.email + ' yet. Finish signing up below.');
      return;
    }
    await persistAuthSession(data, 'Signed in with Google ✓');
  } catch(err){ console.error(err); T('Unable to sign in with Google — check your connection'); }
}

// A Google identity with no OMARI account goes to the normal Sign Up form,
// not a separate screen: their Google name and email are filled in (the
// email locked, since that's the address Google verified), the password
// field is hidden because Google stands in for it, and everything else --
// role, phone, role-specific details, profile photo, terms -- is the same
// form everyone else fills in. handleSignUp() then finishes through
// POST /api/auth/google/complete with the signed pending_token.
function enterGoogleSignupMode(pending){
  var name = document.getElementById('su-name');
  var email = document.getElementById('su-email');
  if(name && !name.value.trim()) name.value = pending.name || '';
  if(email){ email.value = pending.email || ''; email.readOnly = true; }
  var banner = document.getElementById('su-google-banner');
  var bannerEmail = document.getElementById('su-google-email');
  if(bannerEmail) bannerEmail.textContent = pending.email || '';
  if(banner) banner.style.display = '';
  var entry = document.getElementById('su-google-entry');
  if(entry) entry.style.display = 'none';
  var passwordGroup = document.getElementById('su-password-group');
  if(passwordGroup) passwordGroup.style.display = 'none';
}

function leaveGoogleSignupMode(){
  var email = document.getElementById('su-email');
  if(email) email.readOnly = false;
  var banner = document.getElementById('su-google-banner');
  if(banner) banner.style.display = 'none';
  var entry = document.getElementById('su-google-entry');
  if(entry) entry.style.display = '';
  var passwordGroup = document.getElementById('su-password-group');
  if(passwordGroup) passwordGroup.style.display = '';
}

// "Use email and password instead": drops the Google identity and gives the
// form back its email and password fields.
export function cancelGoogleSignup(){
  GOOGLE_SIGNUP_PENDING = null;
  var email = document.getElementById('su-email');
  if(email) email.value = '';
  leaveGoogleSignupMode();
}

export function initGoogleSignIn(retriesLeft){
  if (retriesLeft === undefined) retriesLeft = 50;
  const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID;
  if (!clientId) return; // not configured yet -- button containers just stay empty
  if (!window.google?.accounts?.id) {
    if (retriesLeft <= 0) { googleSignInUnavailable(); return; }
    setTimeout(() => initGoogleSignIn(retriesLeft - 1), 100);
    return;
  }
  // Google's own gsi/client script can throw internally (observed in production
  // as an uncaught "gis is not defined" from inside their bundle, not ours --
  // reproducible even with the button request itself blocked, so it's a
  // third-party SDK/FedCM interaction, not something this app controls). Never
  // let a third-party script failure surface as an uncaught page error.
  try {
    window.google.accounts.id.initialize({ client_id: clientId, callback: handleGoogleCredential });
    // Same button, same callback, on both Sign In and Signup -- the backend
    // decides sign-in vs. needs-setup by whether the email already has an
    // account, so there's nothing page-specific about which one you clicked.
    ['google-signin-btn', 'google-signup-btn'].forEach(function(containerId){
      var container = document.getElementById(containerId);
      if (container) {
        window.google.accounts.id.renderButton(container, { theme: 'outline', size: 'large', width: 320, text: 'continue_with' });
      }
    });
  } catch (err) {
    console.error('Google Sign-In failed to initialize:', err);
    googleSignInUnavailable();
  }
}

// Google's button didn't load (blocked script, no connection to Google).
// Say so where the button should be, rather than leaving a blank space.
function googleSignInUnavailable(){
  ['google-signin-btn', 'google-signup-btn'].forEach(function(containerId){
    var container = document.getElementById(containerId);
    if (container && !container.querySelector('iframe')) {
      container.innerHTML = '<div class="google-unavailable">Google sign-in isn\u2019t available right now. Use your email and password instead.</div>';
    }
  });
}

export function togglePasswordVisibility(inputId, btn){
  var input = document.getElementById(inputId);
  if(!input) return;
  var showing = input.type === 'text';
  input.type = showing ? 'password' : 'text';
  btn.textContent = showing ? '👁' : '🙈';
  btn.setAttribute('aria-label', showing ? 'Show password' : 'Hide password');
}

// Mirrors server/passwordStrength.js's rules exactly, for live, before-
// submit guidance only -- the server is still the one real, enforced gate
// (a client-side check is trivially bypassable and must never be trusted as
// the actual gate; this only helps a real user meet it on the first try).
var COMMON_WEAK_PASSWORDS = new Set(['password','password1','password123','12345678','123456789','1234567890','qwerty123','qwertyui','letmein1','welcome1','admin123','iloveyou1','sunshine1','princess1','football1','monkey123','dragon123','master123','abc123456','123123123','passw0rd','p@ssw0rd','trustno1','baseball1','superman1','starwars1','11111111','00000000','changeme1','default1']);

function checkPasswordStrengthClient(pw){
  pw = pw || '';
  var lengthOk = pw.length >= 8;
  var classesOk = /[A-Za-z]/.test(pw) && /[0-9]/.test(pw);
  var commonOk = !COMMON_WEAK_PASSWORDS.has(pw.toLowerCase());
  var score = (lengthOk?1:0) + (classesOk?1:0) + (commonOk?1:0);
  return { lengthOk:lengthOk, classesOk:classesOk, commonOk:commonOk, score:score, valid: lengthOk && classesOk && commonOk };
}

// Updates the small strength bar + guidance line under a password field as
// the user types -- wired via oninput on sign-up's and reset-password's new-
// password fields (not sign-in, which enters an existing password, and not
// a confirm-password field, which only needs to match).
export function updatePasswordStrengthHint(inputId, hintId){
  var input = document.getElementById(inputId);
  var hint = document.getElementById(hintId);
  if(!input || !hint) return;
  var pw = input.value;
  if(!pw){ hint.innerHTML = ''; return; }
  var s = checkPasswordStrengthClient(pw);
  var labels = ['Weak','Weak','Fair','Strong'];
  var colors = ['var(--d-red,#E63946)','var(--d-red,#E63946)','#C8A84B','var(--d-green,#2A9D8F)'];
  var label = labels[s.score];
  var color = colors[s.score];
  var pct = (s.score / 3 * 100).toFixed(0);
  var missing = [];
  if(!s.lengthOk) missing.push('at least 8 characters');
  if(!s.classesOk) missing.push('both letters and numbers');
  if(!s.commonOk) missing.push('not a commonly used password');
  hint.innerHTML =
    '<div style="height:4px;background:var(--sur2);border-radius:3px;overflow:hidden;margin-top:6px;">'
      + '<div style="height:100%;width:'+pct+'%;background:'+color+';transition:width .2s,background .2s;"></div>'
    + '</div>'
    + '<div style="font-size:11px;margin-top:4px;color:'+color+';font-weight:600;">'+escapeHtml(label)+(missing.length ? ' — needs ' + escapeHtml(missing.join(', ')) : '')+'</div>';
}

export async function handleSignIn(){
  var email=document.getElementById('si-email')?.value.trim();
  var password=document.getElementById('si-password')?.value;


  if(!email||!password){ T('Enter both email and password'); return; }
  try {
    var res=await fetch('/api/auth/login',{ method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ email, password }) });
    var data=await res.json();
    if(!res.ok){ T(data.error||'Sign in failed'); return; }
    await persistAuthSession(data, 'Signed in successfully ✓');
  } catch(err){ console.error(err); T('Unable to sign in — check your connection'); }
}

export async function handleForgotPassword(){
  const email = document.getElementById('fp-email')?.value.trim();
  if(!email){ T('Please enter your email'); return; }
  const btn = document.getElementById('fp-submit-btn');
  if(btn){ btn.disabled = true; btn.textContent = 'Sending…'; }
  try {
    const res = await fetch('/api/auth/forgot-password', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ email }),
    });
    // The server answers the same for every account, so what differs here
    // is only a request it couldn't process: a mistyped or disposable email
    // (it says which), too many tries, or a server error. None of these
    // reveals whether the email has an account.
    if(!res.ok){
      T(res.status === 429 ? 'Too many reset requests. Wait a few minutes, then try again.' : await apiErrorText(res, 'We couldn\u2019t send the reset link right now. Please try again in a moment.'));
      return;
    }
  } catch(err) {
    console.error('Forgot-password request failed:', err);
    T('We couldn\u2019t send the reset link. Check your connection and try again.');
    return;
  } finally {
    if(btn){ btn.disabled = false; btn.textContent = 'Send Reset Link'; }
  }
  // Same confirmation regardless of outcome -- matches the backend, which
  // never reveals whether the email actually belongs to an account.
  const form = document.getElementById('fp-form');
  const sent = document.getElementById('fp-sent');
  if(form) form.style.display = 'none';
  if(sent) sent.style.display = '';
}

export async function handleResetPassword(){
  const pw1 = document.getElementById('rp-password')?.value;
  const pw2 = document.getElementById('rp-password2')?.value;
  if(!pw1 || pw1.length < 8){ T('Password must be at least 8 characters'); return; }
  if(pw1 !== pw2){ T('Passwords do not match'); return; }
  if(!RESET_TOKEN){ T('This reset link is invalid — please request a new one'); return; }
  try {
    const res = await fetch('/api/auth/reset-password', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ token: RESET_TOKEN, password: pw1 }),
    });
    const data = await res.json();
    if(!res.ok){ T(data.error || 'Unable to reset password'); return; }
    RESET_TOKEN = null;
    T('Password reset — please sign in');
    navigate('signin');
  } catch(err){ console.error(err); T('Unable to reset password — check your connection'); }
}

// The provider sign-up skill pickers -- the same choices and "Other" box as
// the dashboard's profile pickers (shared/service-skills.js).
function fillSignupSkillPickers(){
  [1,2].forEach(function(n){
    var sel=document.getElementById('su-skill-'+n);
    if(sel && !sel.options.length) sel.innerHTML=skillOptionsHtml();
  });
  if(!document.getElementById('su-area')) renderProviderArea('su');
}
export function suSkillChanged(n){
  var sel=document.getElementById('su-skill-'+n);
  var other=document.getElementById('su-skill-'+n+'-other');
  if(!sel||!other) return;
  other.style.display = sel.value==='other' ? '' : 'none';
  if(sel.value!=='other') other.value='';
  var otherSel=document.getElementById('su-skill-'+(n===1?2:1));
  if(sel.value && sel.value!=='other' && otherSel && sel.value===otherSel.value){
    T('You already picked that service in the other slot');
    sel.value='';
  }
}
function readSignupSkills(){
  var out=[];
  [1,2].forEach(function(n){
    var sel=document.getElementById('su-skill-'+n);
    if(!sel||!sel.value) return;
    if(sel.value==='other'){
      var text=(document.getElementById('su-skill-'+n+'-other')||{}).value||'';
      if(text.trim()) out.push(text.trim());
    } else out.push(sel.value);
  });
  return out;
}

export function toggleAgentFields(role){
  if(role==='provider') fillSignupSkillPickers();
  var agentEls=document.querySelectorAll('.agent-only');
  var providerEls=document.querySelectorAll('.provider-only');
  var proEls=document.querySelectorAll('.pro-only'); // agents and providers both: the profile photo field
  agentEls.forEach(function(e){ e.style.display = (role==='agent') ? 'block' : 'none'; });
  providerEls.forEach(function(e){ e.style.display = (role==='provider') ? 'block' : 'none'; });
  proEls.forEach(function(e){ e.style.display = (role==='agent'||role==='provider') ? 'block' : 'none'; });
}

// Lets a marketing entry point (the homepage "Who OMARI is for" cards) land a
// guest on signup with the right role already selected, instead of everyone
// landing on the generic default ("User") and having to know to change it
// themselves. A signed-in user goes to that role's dashboard only if it is
// their own role; otherwise they're told they don't have access to it -- see
// personaEntryAction() for why.
//
// Awaits the session restore first: on a fresh load with a saved token,
// window.currentUser is still null until restoreSession() answers, and
// deciding before then would send a signed-in agent to signup (and from
// there, via SP()'s signed-in redirect, to their own dashboard) instead of
// telling them they lack access.
export async function signupAs(role){
  if(window.sessionRestorePromise){
    try { await window.sessionRestorePromise; } catch(e){ /* restore failed -- treat as signed out */ }
  }
  var entry = personaEntryAction(role, window.currentUser);
  if(entry.action === 'deny'){ T(entry.message); return; }
  if(entry.action === 'dashboard'){ window.SP(entry.page); return; }
  window.SP('signup');
  var sel=document.getElementById('su-role');
  if(sel){ sel.value=role; toggleAgentFields(role); }
}

export async function handleSignUp(){
  var name=document.getElementById('su-name')?.value.trim();
  var email=document.getElementById('su-email')?.value.trim();
  var phone=document.getElementById('su-phone')?.value.trim();
  var role=document.getElementById('su-role')?.value || '';
  var license=document.getElementById('su-license')?.value.trim();
  var agency=document.getElementById('su-agency')?.value.trim();
  var skills=readSignupSkills();
  var startPrice=(document.getElementById('su-start-price')?.value||'').trim();
  var priceUnit=document.getElementById('su-price-unit')?.value||'job';
  var location=document.getElementById('su-location')?.value.trim();
  var agentCounty=document.getElementById('su-agent-county')?.value;
  var password=document.getElementById('su-password')?.value;
  var termsAccepted=document.getElementById('su-terms-accept')?.checked;
  var google=GOOGLE_SIGNUP_PENDING; // set when they came here through "Continue with Google"
  if(google){
    if(!name){ T('Please enter your name'); return; }
  } else if(!name||!email||!password){ T('Name, email and password are required'); return; }
  // Everyone picks their own role (owner request 2026-12-16): the list has
  // no default, so nobody becomes a "User" by not noticing it.
  if(!role){ T('Choose what you are joining as: User, Agent, Landlord, Service Provider or Host'); document.getElementById('su-role')?.focus(); return; }
  if(!termsAccepted){ T('Please accept the Terms of Service and Privacy Policy'); return; }
  if(role==='provider' && !skills.length){ T('Pick at least one service you offer'); return; }
  try {
    var body={ name, email, phone, role, license_number:license, agency_name:agency, password, terms_accepted:true, news_accepted:!!document.getElementById('su-news-accept')?.checked };
    if(role==='provider'){
      body.skills=skills;
      // Optional -- blank means the provider quotes after seeing the job.
      if(startPrice){ body.starting_price=Number(startPrice); body.price_unit=priceUnit; }
      body.location=location;
      Object.assign(body, readProviderArea('su'));
    }
    if(role==='agent' && agentCounty){
      body.location=agentCounty;
    }
    if(google){
      // Google already verified the email; the server takes it from the
      // signed pending_token, never from the form. No password either.
      delete body.email; delete body.password;
      body.pending_token = google.pending_token;
    }
    var res=await fetch(google ? '/api/auth/google/complete' : '/api/auth/register',{ method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body) });
    var data=await res.json();
    if(!res.ok){
      // An expired Google step can't be finished -- hand the form back so
      // they can continue with Google again or use a password.
      if(google && res.status===401) cancelGoogleSignup();
      T(data.error||'Sign up failed');
      return;
    }
    trackSignup(role);
    if(google){ GOOGLE_SIGNUP_PENDING = null; leaveGoogleSignupMode(); }
    // The profile photo can only be uploaded once the account exists (the
    // upload needs its token), so it goes up now, before the session is
    // stored -- that way the dashboard opens already showing it. A refused
    // or failed photo never undoes the signup; they can add one later from
    // their account panel.
    var photo = (role==='agent'||role==='provider') ? signupPhotoFile : null;
    if(photo){
      var uploaded = await uploadSignupPhoto(photo, data.token);
      if(uploaded.url) data.user = Object.assign({}, data.user, { avatar_url: uploaded.url });
      clearSignupPhoto();
      await persistAuthSession(data, uploaded.url ? 'Account created ✓' : "Account created ✓ but your photo wasn't added: " + uploaded.error);
      return;
    }
    await persistAuthSession(data, 'Account created ✓');
  } catch(err){ console.error(err); T('Unable to create account — check your connection'); }
}

// ── Signup profile photo (agents and service providers) ──────────────────
// Picked and previewed on the signup form, then uploaded through the normal
// POST /api/avatars -- same checks and AI moderation as a photo added later
// from the account panel -- the moment handleSignUp() has an account to
// attach it to.
var SIGNUP_PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
var SIGNUP_PHOTO_MAX_BYTES = 5 * 1024 * 1024; // the server's own limit (server/routes/avatars.js)
var signupPhotoFile = null;
var signupPhotoPreviewUrl = null;

export function previewSignupPhoto(input){
  var file = input && input.files && input.files[0];
  if(!file) return;
  if(SIGNUP_PHOTO_TYPES.indexOf(file.type) === -1){ T('Choose a JPG, PNG or WebP photo'); input.value=''; return; }
  if(file.size > SIGNUP_PHOTO_MAX_BYTES){ T('That photo is over 5 MB. Choose a smaller one.'); input.value=''; return; }
  signupPhotoFile = file;
  if(signupPhotoPreviewUrl) URL.revokeObjectURL(signupPhotoPreviewUrl);
  signupPhotoPreviewUrl = URL.createObjectURL(file);
  var preview = document.getElementById('su-photo-preview');
  if(preview){
    var img = document.createElement('img');
    img.src = signupPhotoPreviewUrl;
    img.alt = 'Your profile photo';
    preview.replaceChildren(img);
  }
  var clear = document.getElementById('su-photo-clear');
  if(clear) clear.style.display = '';
}

export function clearSignupPhoto(){
  signupPhotoFile = null;
  if(signupPhotoPreviewUrl){ URL.revokeObjectURL(signupPhotoPreviewUrl); signupPhotoPreviewUrl = null; }
  var input = document.getElementById('su-photo');
  if(input) input.value = '';
  var preview = document.getElementById('su-photo-preview');
  if(preview) preview.textContent = '📷';
  var clear = document.getElementById('su-photo-clear');
  if(clear) clear.style.display = 'none';
}

async function uploadSignupPhoto(file, token){
  try {
    var body = new FormData();
    body.append('photo', file);
    var res = await fetch('/api/avatars', { method:'POST', headers:{ Authorization:'Bearer '+token }, body: body });
    var out = await res.json().catch(function(){ return {}; });
    if(!res.ok) return { error: out.error || 'it could not be uploaded.' };
    return { url: out.avatar_url };
  } catch(err){
    return { error: 'it could not be uploaded. Check your connection.' };
  }
}
