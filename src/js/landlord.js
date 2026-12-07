// ── Landlord Portal — rendering, state, and interaction logic ───────────
// Extracted from src/js/app.js. Fourth of the Phase 4 app.js splits called
// for in docs/IMPLEMENTATION_PLAN.md ("Split app.js into authentication,
// listings, booking/payment, dashboards, marketplace, landlord, routing,
// and UI utility modules"). Same leaf-module shape as booking-payment.js
// (WI-19), listings.js (WI-20), and auth.js (WI-21): real state, real fetch
// calls, and real DOM updates live here; app.js imports what it still needs
// and re-exposes anything an inline onclick="" attribute (in
// src/js/pages/landlord-dashboard.js's static markup, or in a template
// string this file itself builds) calls by name, since those always run
// against the global scope.
//
// Covers: opening/closing the portal, tenant management, rent collection
// (including M-Pesa collection from a tenant), maintenance requests, the
// Rent Collection Premium subscription banner/subscribe/cancel, analytics,
// the income statement (view + CSV export), document uploads and listing-
// verification uploads, the Properties tab, and the portal's own message
// threads and notification-bell dropdown.
//
// This is NOT src/js/landlord-portal.js, which already existed before this
// extraction and stays exactly as it was: pure presentation logic (no DOM/
// window access) covering just subscriptionBanner()/topbarFor(), kept
// unit-testable without importing this file's side-effect bundle. This file
// imports topbarFor() from it below (the subscription banner it used to take
// from there is now the landlord plan banner, built from plan-state.js), the
// same as app.js already did. app.js ends up importing from both files for different
// reasons -- that's intentional, not a conflict.
//
// ── State ownership (LDP_*) ──────────────────────────────────────────────
// LDP_TENANTS/LDP_RENT/LDP_MAINTENANCE/LDP_PROPERTIES/LDP_OVERVIEW/
// LDP_MESSAGES/etc. move here as real module-scoped state, not window.X
// crossings back into app.js -- matching this brief's own description of
// them as "real state... live there", and the booking-payment.js/listings.js
// shape generally. Two call sites outside this file still need to reach this
// state, so two small exported functions handle them (the same kind of
// decision WI-21 made for SAVED_LISTING_IDS with a new resetSavedListingIds()
// setter, rather than reaching back in via window.X):
//
//  - resetLandlordPortalCaches() -- app.js's resetSessionScopedCaches()
//    (triggered by auth.js's handleSignOut()/persistAuthSession() on both
//    edges of a session) also resets CRM_* state, which isn't this module's
//    concern, so that function stays in app.js and now just delegates the
//    landlord-portal half of its job to this one export, imported directly
//    (a normal one-directional import -- app.js already imports plenty from
//    this file, so this adds no cycle).
//  - getLandlordAIContext() -- app.js's own AI-assistant bridge
//    (getAIReplyFull(), which feeds src/js/ai-assistant.js) used to read
//    LDP_TENANTS/LDP_RENT/LDP_MAINTENANCE/LDP_PROPERTIES/LDP_OVERVIEW and
//    call ldpPropTitle directly as app.js module-scoped bindings. Now that
//    they're private to this file, this one export hands over the same
//    snapshot in one call, imported directly the same way.
//
// ── What stayed in app.js, and why ───────────────────────────────────────
// Several things live right next to the ~55 ldp*-prefixed functions in the
// original app.js source but are NOT landlord-portal-specific, so they did
// not move -- the same kind of non-contiguous boundary WI-19/20/21 each
// found in their own extractions:
//
//  - togglePortalSidebar()/closePortalSidebar()/toggleNavGroup() and
//    lockBodyScroll()/unlockBodyScroll() -- explicitly shared by all four
//    sidebar portals (Landlord, Agent CRM, Provider, Admin) and, for the
//    scroll lock, the public-site hamburger menu too (see app.js's own
//    comments on them). closeLandlordPortal() below calls
//    unlockBodyScroll()/closePortalSidebar() via two new ui-primitives.js
//    wrappers (rule: any app.js crossing gets one named wrapper there).
//  - assignProviderForProblem() (and its PROBLEM_SERVICE_MAP/
//    SERVICE_SKILL_NAMES tables) -- only ever triggered from this file's own
//    ldpRenderMaintFull() markup ("🔧 Find Provider →"), but its own body is
//    almost entirely services-marketplace routing (setSvcTab/
//    filterProvidersBySkill, neither landlord-specific), so it stayed with
//    that feature. No crossing was needed either way: it's referenced only
//    from an onclick="" string built by this file's markup, which always
//    resolves against the global scope regardless of which module defines
//    the function -- the same reason openShareModal() (also only
//    onclick="" -referenced from this file) needed no import either.
//  - crmAuthHeaders() -- a pure, zero-DOM helper (Bearer header from
//    localStorage's omari_token) every fetch call below uses, but it's
//    needed by app.js's own (not yet extracted) Agent CRM code too, exactly
//    the two-leaf-modules-need-the-same-pure-helper case ui-primitives.js
//    exists for -- moved there in this extraction (like normalizeKenyanPhone
//    in WI-20), not duplicated or reached via a window.X wrapper.
//  - The shared notification data layer (NOTIFS, loadNotifications(),
//    renderNotifList(), handleNotif(), clearAllNotifs(), the main site's own
//    closeNotifications()/closeNotifOutside()) -- deliberately reused by
//    this portal's own bell dropdown rather than standing up a second
//    notification concept (NOTIF_LIST_TARGETS/NOTIF_EXTRA_BADGE_TARGETS
//    already list this portal's #ldp-notif-list/#ldp-notif-dot/
//    #ldp-notif-count targets). Only the three functions that decide *which*
//    panel to open/close -- ldpToggleNotifications()/ldpCloseNotifOutside()/
//    ldpCloseNotifications() -- are landlord-portal-specific and moved here;
//    loadNotifications()/renderNotifList() are reached via two new
//    ui-primitives.js wrappers, and app.js's handleNotif() (which the shared
//    renderNotifList() markup calls via onclick="handleNotif(...)" for
//    every bell, this portal's included) now imports ldpCloseNotifications()
//    directly from this file to keep closing both panels unconditionally,
//    exactly as it did when everything lived in one file.
//  - ldpTenantInitials() -- exported for reuse elsewhere, because the Agent
//    CRM's own agpUpdateBadges() (an unrelated feature, not part of this
//    extraction) reuses this exact "initials from a full name" helper for its
//    own avatar rather than duplicating it. At the time of this extraction
//    (WI-22) that meant importing it back into app.js, since agpUpdateBadges()
//    still lived there; since the Agent CRM extraction (WI-23) moved
//    agpUpdateBadges() into src/js/agent-crm.js, that sibling leaf module now
//    imports ldpTenantInitials directly from here instead, and app.js no
//    longer needs its own import of it.
//  - A vestigial ldpRenderMaintFullFixed() alias and its
//    `window.ldpRenderMaintFull = ldpRenderMaintFullFixed;` line, found near
//    app.js's AI-assistant section, far from the rest of this code, were
//    removed rather than moved: ldpRenderMaintFull() (the real function,
//    which now lives here) has no onclick="" or other caller that ever read
//    window.ldpRenderMaintFull -- confirmed by grep -- so the alias was
//    already dead code, and keeping it would have meant re-importing
//    ldpRenderMaintFull back into app.js for two lines nothing calls.
//
// ── M-Pesa overlap with booking-payment.js ───────────────────────────────
// ldpCollectRentMpesa() (a landlord manually collecting rent from a tenant
// via STK push) is a genuinely separate flow from booking-payment.js's own
// buyer-facing OS_stay/ORent bookings, but both ultimately fire the same
// underlying M-Pesa STK push + polling engine. That real implementation
// lives in booking-payment.js (startStkPayment(), generalized with a
// sourceTable/sourceId option exactly for cases like this one) -- imported
// directly from that sibling leaf module below, not from app.js's own local
// two-line startStkPayment() pass-through (kept there only to satisfy
// tests/no-fake-payment-flow.test.js's regex pin on app.js's own source
// text; this file has no such pin and no reason to detour through it).
//
// ── Hoisting/timing trap (see WI-21's own header comment for the full
// story: a boot-time IIFE that called navigate() -> window.SP, a runtime-
// only assignment, before app.js had run far enough to make it, aborting the
// whole module graph) -- checked explicitly for this extraction and does
// NOT apply here. Every function below runs only from an onclick="" handler,
// an onchange="", an async fetch callback, or another function in that same
// call chain -- never from this module's own top-level evaluation. There is
// no IIFE, no bare top-level function call, and no top-level statement here
// beyond plain `var`/`let` initializations to static literals.
//
// OM2/CM (unused here -- the portal is a full-screen overlay toggled by CSS
// classes, not the OM2/CM modal pattern) are not imported. T (toast,
// ldpToast()'s fallback if it's ever called before this module finishes
// evaluating -- it never is, but the original code guarded for it and this
// keeps that guard meaningful), navigate() (wraps window.SP, used once, by
// closeLandlordPortal()), normalizeKenyanPhone, crmAuthHeaders,
// getPropertyCache (REAL_PROPERTIES_CACHE stays owned by app.js -- see
// listings.js's own header comment for why -- reached the same way
// listings.js already does), loadNotifications, renderNotifList,
// unlockBodyScroll, and closePortalSidebar all come from ui-primitives.js.

import { avatarHtml } from './rendering.js';
import {
  T, navigate, normalizeKenyanPhone, crmAuthHeaders, getPropertyCache,
  loadNotifications, renderNotifList, unlockBodyScroll, closePortalSidebar,
  timeAgo,
} from './ui-primitives.js';
import { escapeHtml } from './rendering.js';
import { startStkPayment } from './booking-payment.js';
import { downloadCsv } from './download.js';
import { topbarFor } from './landlord-portal.js';
import { fetchPlan, planCardHtml, startPlanPayment } from './plan-billing.js';
import { planSummary } from './plan-state.js';

// ══════════════════════════════════════════════════════════════
// LANDLORD PORTAL — Full JS
// ══════════════════════════════════════════════════════════════

// ── Data — loaded from /api/landlord/* and /api/listings/mine ────────────────
var LDP_TENANTS = [];
var LDP_DOCS = [];
var LDP_RENT = [];
var LDP_MAINTENANCE = [];
var LDP_PROPERTIES = [];
var LDP_BUILDINGS = []; // GET /api/properties/mine -- buildings grouping several unit-type LDP_PROPERTIES rows
var LDP_OVERVIEW = { total_properties: 0, occupied_units: 0, monthly_income: 0, outstanding: 0, income_trend: [] };
var LDP_MESSAGES = []; // raw /api/messages rows
var LDP_ACTIVITY = []; // GET /api/landlord/activity rows -- feeds the Recent Activity card
var LDP_NOTIF_PREFS = null; // GET /api/landlord/notification-preferences
var LDP_INCOME_STATEMENT = null; // GET /api/landlord/income-statement?year=&property_id= -- fetched lazily on nav, not part of ldpLoadAll()
var LDP_PAYBILL_ACCOUNT = null;
var LDP_PAYBILL_RECEIPTS = [];
var LDP_PAYBILL_REVIEW = [];
var LDP_LOADED = false;
var LDP_SEARCH_FILTER = ''; // lowercased topbar search query; '' means unfiltered
var LDP_VACANT_ONLY_FILTER = false; // Properties tab's own toggle, independent of the topbar search above -- both can be active together

var _ldpActiveMsgThread = null;
var _ldpMessageSocket = null;

async function ldpRefreshMessages() {
  const res = await fetch('/api/messages', { headers: crmAuthHeaders() });
  if (!res.ok) throw new Error('Inbox request failed (' + res.status + ')');
  LDP_MESSAGES = await res.json();
  const activeThread = ldpThreads().find(function(t) { return t.key === _ldpActiveMsgThread; });
  ldpRenderMsgThreads();
  if (activeThread) ldpOpenThread(activeThread.contactId, activeThread.listingId, false);
}

function ldpHandleRealtimeMessages() {
  if (!document.getElementById('landlord-dashboard')?.classList.contains('act')) return;
  ldpRefreshMessages().catch(function(err) {
    console.error('Failed to refresh landlord messages:', err);
    ldpToast('Unable to refresh messages — check your connection');
  });
}

function ldpListenForMessages() {
  const socket = typeof window.getLiveSocket === 'function' ? window.getLiveSocket() : null;
  if (socket === _ldpMessageSocket) return;
  if (_ldpMessageSocket) {
    _ldpMessageSocket.off('message:new', ldpHandleRealtimeMessages);
    _ldpMessageSocket.off('connect', ldpHandleRealtimeMessages);
  }
  _ldpMessageSocket = socket;
  if (_ldpMessageSocket) {
    _ldpMessageSocket.on('message:new', ldpHandleRealtimeMessages);
    _ldpMessageSocket.on('connect', ldpHandleRealtimeMessages);
  }
}

async function ldpLoadAll(force) {
  if (LDP_LOADED && !force) return;
  try {
    const [overviewRes, tenantsRes, rentRes, maintRes, docsRes, propsRes, buildingsRes, msgsRes, activityRes, prefsRes] = await Promise.all([
      fetch('/api/landlord/overview', { headers: crmAuthHeaders() }),
      fetch('/api/landlord/tenants', { headers: crmAuthHeaders() }),
      fetch('/api/landlord/rent', { headers: crmAuthHeaders() }),
      fetch('/api/maintenance', { headers: crmAuthHeaders() }),
      fetch('/api/landlord/documents', { headers: crmAuthHeaders() }),
      fetch('/api/listings/mine', { headers: crmAuthHeaders() }),
      fetch('/api/properties/mine', { headers: crmAuthHeaders() }),
      fetch('/api/messages', { headers: crmAuthHeaders() }),
      fetch('/api/landlord/activity?limit=8', { headers: crmAuthHeaders() }),
      fetch('/api/landlord/notification-preferences', { headers: crmAuthHeaders() }),
    ]);
    LDP_OVERVIEW    = overviewRes.ok ? await overviewRes.json() : LDP_OVERVIEW;
    LDP_TENANTS     = tenantsRes.ok ? await tenantsRes.json() : [];
    LDP_RENT        = rentRes.ok ? await rentRes.json() : [];
    LDP_MAINTENANCE = maintRes.ok ? await maintRes.json() : [];
    LDP_DOCS        = docsRes.ok ? await docsRes.json() : [];
    LDP_PROPERTIES  = propsRes.ok ? await propsRes.json() : [];
    LDP_BUILDINGS   = buildingsRes.ok ? await buildingsRes.json() : [];
    // Same reason as loadCRMData()'s identical line -- openShareModal()/
    // shareTo*() read a real listing from REAL_PROPERTIES_CACHE by id.
    LDP_PROPERTIES.forEach(function (p) { getPropertyCache()[p.id] = p; });
    LDP_MESSAGES    = msgsRes.ok ? await msgsRes.json() : [];
    LDP_ACTIVITY    = activityRes.ok ? (await activityRes.json()).data : [];
    LDP_NOTIF_PREFS = prefsRes.ok ? await prefsRes.json() : null;
    LDP_LOADED = true;
    ldpListenForMessages();
  } catch (err) {
    console.error('Failed to load landlord data:', err);
    ldpToast('Unable to load your portfolio — check your connection');
  }
}

// ── Open / Close ─────────────────────────────────────────────
// force=true bypasses ldpLoadAll()'s LDP_LOADED cache -- every real visit to
// the dashboard should reflect current data (e.g. a property just listed),
// not whatever was cached the first time this landlord's session loaded it.
export async function openLandlordPortal(force) {
  await ldpLoadAll(force);
  await ldpLoadPaybill();
  ldpRenderOccChart();
  ldpRenderTenants();
  ldpRenderRentFull();
  ldpRenderMaintFull();
  ldpRenderAnalytics();
  ldpRenderDocs();
  ldpRenderProperties();
  ldpRenderMsgThreads();
  ldpRenderActivity();
  ldpUpdateSummaries();
  ldpPopulateSelects();
  ldpLoadBalance();
  ldpLoadSubscription();
}

async function ldpLoadPaybill() {
  try {
    const headers = crmAuthHeaders();
    const [accountRes, receiptRes, reviewRes] = await Promise.all([
      fetch('/api/landlord/mpesa/account', { headers }),
      fetch('/api/landlord/mpesa/receipts', { headers }),
      fetch('/api/landlord/mpesa/review', { headers }),
    ]);
    if (!accountRes.ok || !receiptRes.ok || !reviewRes.ok) {
      throw new Error('Paybill data request failed');
    }
    const accountData = await accountRes.json();
    const receiptData = await receiptRes.json();
    const reviewData = await reviewRes.json();
    LDP_PAYBILL_ACCOUNT = accountData.account;
    LDP_PAYBILL_RECEIPTS = receiptData.receipts || [];
    LDP_PAYBILL_REVIEW = reviewData.receipts || [];
    ldpRenderPaybill();
  } catch (err) {
    console.error('Failed to load Paybill data:', err);
    LDP_PAYBILL_ACCOUNT = null;
    LDP_PAYBILL_RECEIPTS = [];
    LDP_PAYBILL_REVIEW = [];
    var state = document.getElementById('ldp-paybill-state');
    if (state) state.textContent = 'Paybill information is unavailable right now.';
  }
  ldpRenderRentFull();
}

function ldpRenderPaybill() {
  var account = LDP_PAYBILL_ACCOUNT;
  var state = document.getElementById('ldp-paybill-state');
  var auto = document.getElementById('ldp-paybill-auto-allocate');
  var help = document.getElementById('ldp-paybill-registration-help');
  if (state) {
    state.textContent = account
      ? 'Paybill ' + account.shortcode + ' · Registration: ' + account.registration_status.replace(/_/g, ' ')
        + ' · Verification: ' + account.verification_state
      : 'No Paybill connected. Enter your Paybill shortcode and Daraja consumer credentials to begin.';
  }
  if (auto) {
    auto.checked = !!account?.auto_allocate_enabled;
    auto.disabled = !account || account.verification_state !== 'verified';
  }
  if (help) {
    help.textContent = account?.registration_status === 'manual_required'
      ? 'Safaricom reports callback URLs are already registered. In Daraja Portal → Self Services → URL Management, remove the old URLs, then choose Retry registration below.'
      : account?.registration_status === 'failed'
        ? 'Registration did not complete. Check the Paybill and credentials, then retry. Saved credentials are never shown again.'
        : 'Choose a setup path; all paths keep your Daraja credentials inside OMARI and use the same callback.';
    if (account && ['failed', 'manual_required', 'reconnect_requested'].includes(account.registration_status)) {
      help.innerHTML += ' <button class="ldp-btn-outline" onclick="ldpRegisterPaybill()">Retry registration</button>';
    }
  }
  ldpRenderPaybillReceipts();
  ldpRenderPaybillReview();
}

function ldpRenderPaybillReceipts() {
  var body = document.getElementById('ldp-paybill-receipts');
  if (!body) return;
  var filter = document.getElementById('ldp-paybill-filter')?.value || 'all';
  var receipts = LDP_PAYBILL_RECEIPTS.filter(function(row) {
    if (filter === 'review') return ['review', 'partially_allocated', 'unallocated'].includes(row.status);
    if (filter === 'allocated') return row.status === 'allocated';
    if (filter === 'unallocated') return Number(row.unallocated_amount) > 0;
    return true;
  });
  if (!receipts.length) {
    body.innerHTML = '<tr><td colspan="8" style="text-align:center;color:var(--stone);">No Paybill receipts to show.</td></tr>';
    return;
  }
  body.innerHTML = receipts.map(function(row) {
    var date = row.trans_time ? new Date(row.trans_time).toLocaleString('en-KE') : new Date(row.created_at).toLocaleString('en-KE');
    return '<tr><td>'+escapeHtml(date)+'</td>'
      +'<td>KES '+Number(row.amount).toLocaleString()+'</td>'
      +'<td>'+escapeHtml(row.receipt_number)+'</td>'
      +'<td>'+escapeHtml(row.phone_masked||'—')+'</td>'
      +'<td>'+escapeHtml(row.bill_ref_raw||'—')+'</td>'
      +'<td>'+escapeHtml(String(row.status).replace(/_/g,' '))+'</td>'
      +'<td>KES '+Number(row.allocated_amount||0).toLocaleString()+'</td>'
      +'<td>KES '+Number(row.unallocated_amount||0).toLocaleString()+'</td></tr>';
  }).join('');
}

function ldpRenderPaybillReview() {
  var el = document.getElementById('ldp-paybill-review');
  if (!el) return;
  if (!LDP_PAYBILL_REVIEW.length) {
    el.innerHTML = '<div style="color:var(--stone);font-size:13px;">No receipts currently need review.</div>';
    return;
  }
  el.innerHTML = LDP_PAYBILL_REVIEW.map(function(receipt) {
    var controls = receipt.verification_state !== 'verified'
      ? '<div style="font-size:12px;color:var(--stone);">Awaiting admin verification against the landlord statement before allocation is allowed.</div>'
      : '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;">'
        +'<select id="ldp-paybill-invoice-'+receipt.id+'"><option value="">Select invoice…</option>'
        +LDP_RENT.filter(function(rent) { return Number(rent.remaining_balance) > 0; }).map(function(rent) {
          return '<option value="'+rent.id+'">'+escapeHtml(rent.tenant_name+' · '+rent.period+' · '+rent.payment_reference+' · remaining KES '+Number(rent.remaining_balance).toLocaleString())+'</option>';
        }).join('')
        +'</select><input id="ldp-paybill-amount-'+receipt.id+'" type="number" min="0.01" max="'+Number(receipt.unallocated_amount)+'" step="0.01" value="'+Number(receipt.unallocated_amount)+'" aria-label="Allocation amount">'
        +'<button class="ldp-btn-outline" onclick="ldpPaybillAllocate('+receipt.id+')">Assign to invoice</button></div>';
    return '<div style="padding:12px 0;border-bottom:1px solid var(--bdr);">'
      +'<strong>'+escapeHtml(receipt.receipt_number)+'</strong> · KES '+Number(receipt.amount).toLocaleString()
      +' · '+escapeHtml(receipt.bill_ref_raw||'No reference')
      +'<div style="font-size:11px;color:var(--stone);margin:4px 0;">Reason: '+escapeHtml(String(receipt.review_reason||receipt.status).replace(/_/g,' '))+' · Unallocated: KES '+Number(receipt.unallocated_amount).toLocaleString()+'</div>'
      +controls+'</div>';
  }).join('');
}

export async function ldpSavePaybillAccount() {
  var shortcode = document.getElementById('ldp-paybill-shortcode')?.value.trim();
  var consumerKey = document.getElementById('ldp-paybill-consumer-key')?.value;
  var consumerSecret = document.getElementById('ldp-paybill-consumer-secret')?.value;
  try {
    const res = await fetch('/api/landlord/mpesa/account', {
      method: 'POST',
      headers: crmAuthHeaders(),
      body: JSON.stringify({ shortcode, consumer_key: consumerKey, consumer_secret: consumerSecret, account_type: 'paybill' }),
    });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Could not connect Paybill'); return; }
    ['ldp-paybill-shortcode', 'ldp-paybill-consumer-key', 'ldp-paybill-consumer-secret'].forEach(function(id) {
      var field = document.getElementById(id); if (field) field.value = '';
    });
    await ldpLoadPaybill();
    ldpToast('Paybill credentials saved. Registration status: '+data.account.registration_status);
  } catch (err) {
    console.error('Failed to save Paybill account');
    ldpToast('Unable to connect Paybill — check your connection');
  }
}

export async function ldpRegisterPaybill() {
  try {
    const res = await fetch('/api/landlord/mpesa/account/register', { method: 'POST', headers: crmAuthHeaders(), body: '{}' });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Registration failed'); await ldpLoadPaybill(); return; }
    await ldpLoadPaybill();
    ldpToast('Paybill callback registration updated');
  } catch (err) {
    console.error('Failed to register Paybill callback');
    ldpToast('Unable to retry registration — check your connection');
  }
}

export async function ldpTogglePaybillAutoAllocate(enabled) {
  try {
    const res = await fetch('/api/landlord/mpesa/account/auto-allocate', {
      method: 'POST', headers: crmAuthHeaders(), body: JSON.stringify({ enabled }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Setting was not changed');
    if (LDP_PAYBILL_ACCOUNT) LDP_PAYBILL_ACCOUNT.auto_allocate_enabled = data.auto_allocate_enabled;
    ldpToast(enabled ? 'Exact-match auto-allocation enabled' : 'Auto-allocation disabled');
  } catch (err) {
    console.error('Failed to update Paybill auto-allocation:', err.message);
    ldpToast(err.message);
    await ldpLoadPaybill();
  }
}

export async function ldpPaybillAllocate(receiptId) {
  var rentId = document.getElementById('ldp-paybill-invoice-'+receiptId)?.value;
  var amount = Number(document.getElementById('ldp-paybill-amount-'+receiptId)?.value);
  if (!rentId || !Number.isFinite(amount) || amount <= 0) { ldpToast('Choose an invoice and a positive amount'); return; }
  if (!confirm('Assign KES '+amount.toLocaleString()+' from this verified receipt to the selected rent invoice?')) return;
  try {
    const res = await fetch('/api/landlord/mpesa/receipts/'+receiptId+'/allocate', {
      method: 'POST', headers: crmAuthHeaders(), body: JSON.stringify({ rent_payment_id: Number(rentId), amount }),
    });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Allocation failed'); return; }
    await ldpLoadAll(true);
    await ldpLoadPaybill();
    ldpRenderRentFull();
    ldpUpdateSummaries();
    ldpToast(data.message);
  } catch (err) {
    console.error('Failed to allocate Paybill receipt');
    ldpToast('Unable to allocate receipt — check your connection');
  }
}

function ldpUpdateSummaries() {
  var set = function(id, v) { var el = document.getElementById(id); if (el) el.textContent = v; };
  var o = LDP_OVERVIEW;

  set('ldp-badge-props', o.total_properties);
  set('ldp-badge-rent', LDP_RENT.filter(function(r) { return (r.display_status || r.status) !== 'paid'; }).length);
  set('ldp-badge-maint', LDP_MAINTENANCE.filter(function(m) { return m.status !== 'completed' && m.status !== 'done'; }).length);

  var name = (window.currentUser && window.currentUser.name) || 'Landlord';
  set('ldp-user-name', name);
  { const av = document.getElementById('ldp-user-avatar'); if (av) av.innerHTML = avatarHtml(name, window.currentUser?.avatar_url); }

  // WI-22: the portal opens straight onto #ldp-dashboard without going through
  // ldpNav(), so the topbar kept whatever the static markup said until the
  // landlord clicked a nav item. Paint it here from the real session instead.
  ldpApplyTopbar('ldp-dashboard');

  // Same defect, separate element: the Messages view's own header hardcoded
  // "Inbox · 2 unread" for everyone.
  var unread = ldpThreads().filter(function(t) { return t.unread; }).length;
  set('ldp-msgs-inbox-sub', 'Inbox · ' + unread + ' unread');

  // Denominator is total_units, not total_properties -- a single listing
  // row can now represent several physical units (unit_count on a building's
  // unit-type listing), so dividing occupied tenants by row count would read
  // over 100% the moment any building exists. total_units already falls
  // back to 1 per row server-side (coalesce(unit_count, 1)), so this is
  // identical to the old ratio for every landlord with no buildings.
  var totalUnits = o.total_units != null ? o.total_units : o.total_properties;
  set('ldp-stat-props', o.total_properties);
  set('ldp-stat-occupied', o.occupied_units + ' / ' + totalUnits);
  set('ldp-stat-income', 'KES ' + o.monthly_income.toLocaleString());
  set('ldp-stat-outstanding', 'KES ' + o.outstanding.toLocaleString());
  // WI-47: the Balance Overview card's own Outstanding/Monthly Revenue --
  // same real numbers as the stat tiles above, just also surfaced next to
  // the ledger balance so they're all readable in one glance.
  set('ldp-balance-outstanding', 'KES ' + o.outstanding.toLocaleString());
  set('ldp-balance-monthly', 'KES ' + o.monthly_income.toLocaleString());

  var occPct = totalUnits > 0 ? Math.round((o.occupied_units / totalUnits) * 100) : 0;
  set('ldp-an-occupancy', occPct + '%');
  var ytd = (o.income_trend || []).filter(function(t) { return t.period.startsWith(String(new Date().getFullYear())); })
    .reduce(function(s, t) { return s + t.total; }, 0);
  set('ldp-an-ytd', 'KES ' + ytd.toLocaleString());

  set('ldp-tenants-sub', LDP_TENANTS.filter(function(t) { return t.status === 'active'; }).length + ' active tenant(s) across ' + o.total_properties + ' propert' + (o.total_properties === 1 ? 'y' : 'ies'));
  set('ldp-rent-sub', 'KES ' + o.monthly_income.toLocaleString() + ' collected this month · KES ' + o.outstanding.toLocaleString() + ' outstanding');
  set('ldp-maint-sub', LDP_MAINTENANCE.filter(function(m) { return m.status !== 'completed' && m.status !== 'done'; }).length + ' open request(s)');
  set('ldp-props-sub', o.total_properties + ' propert' + (o.total_properties === 1 ? 'y' : 'ies') + ' listed');
  set('ldp-props-summary-sub', o.total_properties + ' propert' + (o.total_properties === 1 ? 'y' : 'ies'));

  var pills = document.getElementById('ldp-rent-status-pills');
  if (pills) {
    var paid = LDP_RENT.filter(function(r) { return (r.display_status || r.status) === 'paid'; }).length;
    var partial = LDP_RENT.filter(function(r) { return (r.display_status || r.status) === 'partial'; }).length;
    var pending = LDP_RENT.filter(function(r) { return (r.display_status || r.status) === 'pending'; }).length;
    var overdue = LDP_RENT.filter(function(r) { return (r.display_status || r.status) === 'overdue'; }).length;
    pills.innerHTML = '<span class="ldp-pill high" style="font-size:11px;">Paid: '+paid+'</span>'
      + '<span class="ldp-pill mid" style="font-size:11px;">Partial: '+partial+'</span>'
      + '<span class="ldp-pill mid" style="font-size:11px;">Due: '+pending+'</span>'
      + '<span class="ldp-pill low" style="font-size:11px;">Overdue: '+overdue+'</span>';
  }

  var propsBody = document.getElementById('ldp-props-summary-body');
  if (propsBody) {
    // A building collapses to one aggregate row here (sum of occupied/
    // capacity across its unit types, "From KES {lowest price}") -- this
    // widget only has 4 columns and shows 5 rows total, so one row per
    // *building* (not per unit type) keeps it a portfolio-level glance, not
    // a duplicate of the Properties tab's own per-unit-type table.
    //
    // Sorted lowest-occupancy-first before the slice, not left in whatever
    // order grouping happened to return -- a landlord with more than 5
    // properties should see the ones that actually need attention here, not
    // an arbitrary 5. A fully-occupied portfolio just keeps its original
    // order (nothing to prioritize), so this changes nothing for the common
    // case of a landlord with 5 or fewer properties.
    var sortedGroups = ldpGroupedProperties(LDP_PROPERTIES).map(function(g) {
      var occ, cap;
      if (g.kind === 'standalone') {
        occ = LDP_TENANTS.some(function(t) { return t.listing_id === g.listing.id && t.status === 'active'; }) ? 1 : 0;
        cap = 1;
      } else {
        occ = g.units.reduce(function(sum, p) { return sum + LDP_TENANTS.filter(function(t) { return t.listing_id === p.id && t.status === 'active'; }).length; }, 0);
        cap = g.units.reduce(function(sum, p) { return sum + (p.unit_count || 1); }, 0);
      }
      g._occFrac = cap > 0 ? occ / cap : 0;
      return g;
    }).sort(function(a, b) { return a._occFrac - b._occFrac; });
    propsBody.innerHTML = sortedGroups.slice(0, 5).map(function(g) {
      if (g.kind === 'standalone') {
        var p = g.listing;
        var occupied = LDP_TENANTS.some(function(t) { return t.listing_id === p.id && t.status === 'active'; });
        return '<tr><td><div class="ldp-prop-name">'+p.title+'</div><div class="ldp-prop-loc">📍 '+(p.area||p.town)+'</div></td>'
          + '<td><span class="ldp-pill '+(occupied?'high':'low')+'"><span class="ldp-dot2"></span>'+(occupied?'Occupied':'Vacant')+'</span></td>'
          + '<td>KES '+Number(p.price).toLocaleString()+'</td>'
          + '<td><span class="ldp-pill '+(p.status==='live'?'high':'mid')+'">'+(p.status==='live'?'Active':'Pending')+'</span></td></tr>';
      }
      var units = g.units;
      var occupiedTotal = units.reduce(function(sum, p) { return sum + LDP_TENANTS.filter(function(t) { return t.listing_id === p.id && t.status === 'active'; }).length; }, 0);
      var capacityTotal = units.reduce(function(sum, p) { return sum + (p.unit_count || 1); }, 0);
      var fromPrice = Math.min.apply(null, units.map(function(p) { return Number(p.price); }));
      var title = g.building ? g.building.title : 'Building';
      var loc = g.building ? (g.building.area || g.building.town) : '';
      var allLive = units.every(function(p) { return p.status === 'live'; });
      return '<tr><td><div class="ldp-prop-name">🏢 '+escapeHtml(title)+'</div><div class="ldp-prop-loc">📍 '+escapeHtml(loc||'')+'</div></td>'
        + '<td><span class="ldp-pill '+(occupiedTotal>=capacityTotal?'high':occupiedTotal>0?'mid':'low')+'">'+occupiedTotal+' of '+capacityTotal+' occupied</span></td>'
        + '<td>From KES '+fromPrice.toLocaleString()+'</td>'
        + '<td><span class="ldp-pill '+(allLive?'high':'mid')+'">'+(allLive?'Active':'Pending')+'</span></td></tr>';
    }).join('') || '<tr><td colspan="4" style="text-align:center;color:#8B8880;padding:16px;">No properties yet</td></tr>';
  }

  var rentSummary = document.getElementById('ldp-rent-summary');
  if (rentSummary) {
    var top5 = LDP_RENT.slice(0, 5);
    rentSummary.innerHTML = top5.length ? top5.map(function(p) {
      var d = p.due_date ? new Date(p.due_date) : null;
      return '<div class="ldp-pay-item">'
        + '<div class="ldp-pay-date"><div class="ldp-pay-day">'+(d?String(d.getDate()).padStart(2,'0'):'—')+'</div><div class="ldp-pay-month">'+(d?d.toLocaleDateString('en-KE',{month:'short'}):'')+'</div></div>'
        + '<div class="ldp-pay-info"><div class="ldp-pay-tenant">'+p.tenant_name+'</div><div class="ldp-pay-prop">'+(p.unit_label||'')+'</div></div>'
        + '<span class="ldp-pay-status '+(p.status==='pending'?'due':p.status)+'">'+(p.status==='paid'?'Paid':p.status==='overdue'?'Overdue':'Due')+'</span>'
        + '<div class="ldp-pay-amt">'+Number(p.amount).toLocaleString()+'</div></div>';
    }).join('') : '<div style="text-align:center;padding:16px;color:#8B8880;font-size:12.5px;">No rent charges yet</div>';
  }

  var maintSummary = document.getElementById('ldp-maint-summary');
  if (maintSummary) {
    var mtop5 = LDP_MAINTENANCE.slice(0, 5);
    maintSummary.innerHTML = mtop5.length ? mtop5.map(function(item) {
      var badge = item.status === 'completed' || item.status === 'done' ? 'done' : item.status === 'new' ? 'new' : 'prog';
      return '<div class="ldp-maint-item"><div class="ldp-maint-bar '+(item.priority||'medium')+'"></div>'
        + '<div style="flex:1"><div class="ldp-maint-title">'+item.title+'</div><div class="ldp-maint-meta">'+ldpPropTitle(item.listing_id)+'</div></div>'
        + '<span class="ldp-maint-badge '+badge+'">'+(badge==='done'?'Done':badge==='new'?'New':'In Progress')+'</span></div>';
    }).join('') : '<div style="text-align:center;padding:16px;color:#8B8880;font-size:12.5px;">No maintenance requests</div>';
  }

  var nameInput = document.getElementById('ldp-set-name');
  var emailInput = document.getElementById('ldp-set-email');
  var phoneInput = document.getElementById('ldp-set-phone');
  if (nameInput && window.currentUser) {
    nameInput.value = window.currentUser.name || '';
    emailInput.value = window.currentUser.email || '';
    phoneInput.value = window.currentUser.phone || '';
  }

  if (LDP_NOTIF_PREFS) {
    Object.keys(LDP_NOTIF_PREFS).forEach(function(key) {
      var box = document.getElementById('ldp-pref-' + key);
      if (box) box.checked = !!LDP_NOTIF_PREFS[key];
    });
  }
}

// Groups LDP_PROPERTIES (listing rows) into standalone listings and
// building clusters, preserving the original array's order (first
// appearance of a property_id decides where its whole building sits).
// Shared by every render that needs to tell "one plain listing" apart from
// "several unit-type listings under one building" -- the select-dropdown
// grouping, the full properties table, and the dashboard summary card.
function ldpGroupedProperties(list, includeDrafts) {
  var groups = [];
  var indexByBuildingId = {};
  list.forEach(function(p) {
    if (!p.property_id) { groups.push({ kind: 'standalone', listing: p }); return; }
    if (indexByBuildingId[p.property_id] === undefined) {
      var building = LDP_BUILDINGS.find(function(b) { return b.id === p.property_id; });
      indexByBuildingId[p.property_id] = groups.length;
      groups.push({ kind: 'building', building: building, units: [p] });
    } else {
      groups[indexByBuildingId[p.property_id]].units.push(p);
    }
  });
  if (includeDrafts) {
    LDP_BUILDINGS.filter(function(building) {
      return building.status === 'draft'
        && !LDP_VACANT_ONLY_FILTER
        && (!LDP_SEARCH_FILTER || ldpPropertyMatchesFilter(building));
    }).forEach(function(building) {
      if (indexByBuildingId[building.id] === undefined) {
        groups.push({ kind: 'building', building: building, units: [] });
      }
    });
  }
  return groups;
}

function ldpPopulateSelects() {
  var listingSel = document.getElementById('ldp-nt-listing');
  if (listingSel) {
    // Standalone listings stay plain <option>s exactly as before; a
    // building's unit-type listings nest under one <optgroup> labelled with
    // the building's title, each option still just "{unit_type||title} —
    // KES {price}" with the listing's own id as the value, so the add-tenant
    // flow downstream (tenants.unit_label/monthly_rent) needs no change.
    listingSel.innerHTML = '<option value="">Select property…</option>'
      + ldpGroupedProperties(LDP_PROPERTIES).map(function(g) {
          if (g.kind === 'standalone') {
            return '<option value="'+g.listing.id+'">'+escapeHtml(g.listing.title)+'</option>';
          }
          var label = g.building ? g.building.title : 'Building';
          return '<optgroup label="'+escapeHtml(label)+'">'
            + g.units.map(function(p) {
                return '<option value="'+p.id+'">'+escapeHtml(p.unit_type || p.title)+' — KES '+Number(p.price).toLocaleString()+'</option>';
              }).join('')
          + '</optgroup>';
        }).join('');
  }
  var tenantSel = document.getElementById('ldp-maint-tenant');
  if (tenantSel) {
    tenantSel.innerHTML = '<option value="">Select tenant…</option>'
      + LDP_TENANTS.map(function(t) { return '<option value="'+t.id+'" data-listing="'+t.listing_id+'">'+t.name+'</option>'; }).join('');
  }
  // Income Statement's property filter -- preserves whatever was already
  // selected across a re-populate (ldpPopulateSelects runs on every
  // ldpLoadAll(), not just the first), so switching properties doesn't get
  // silently reset back to "All properties" under the landlord.
  var isPropertySel = document.getElementById('ldp-is-property');
  if (isPropertySel) {
    var keepVal = isPropertySel.value;
    isPropertySel.innerHTML = '<option value="">All properties</option>'
      + LDP_PROPERTIES.map(function(p) { return '<option value="'+p.id+'">'+escapeHtml(p.title)+'</option>'; }).join('');
    isPropertySel.value = keepVal;
  }
}

// Landlord Portal bell dropdown (WI-34) -- same NOTIFS/loadNotifications()/
// renderNotifList()/handleNotif() data layer as the main site's own bell
// above, just a second mounted panel (see NOTIF_LIST_TARGETS/
// NOTIF_EXTRA_BADGE_TARGETS) since #notif-panel itself sits behind the
// portal's full-screen overlay (z-index) and would never be visible while
// the portal is open.
export function ldpToggleNotifications(e){
  if(e)e.stopPropagation();
  var panel=document.getElementById('ldp-notif-panel');
  if(!panel)return;
  if(panel.classList.contains('open')){ldpCloseNotifications();return;}
  loadNotifications().then(renderNotifList);
  panel.classList.add('open');
  setTimeout(function(){
    document.addEventListener('click',ldpCloseNotifOutside,{once:true});
  },0);
}

function ldpCloseNotifOutside(e){
  var panel=document.getElementById('ldp-notif-panel');
  var btn=document.getElementById('ldp-notif-btn');
  if(panel&&!panel.contains(e.target)&&(!btn||!btn.contains(e.target))){
    panel.classList.remove('open');
  }
}

// Exported: app.js's own handleNotif() (the shared renderNotifList() markup's
// onclick="handleNotif(...)" target, for every mounted bell) calls this
// directly to keep closing both panels unconditionally, exactly as it did
// when everything lived in one file.
export function ldpCloseNotifications(){
  var panel=document.getElementById('ldp-notif-panel');
  if(panel)panel.classList.remove('open');
}

export function closeLandlordPortal() {
  document.getElementById('landlord-portal')?.classList.remove('open');
  document.body.classList.remove('landlord-mode');
  unlockBodyScroll();
  closePortalSidebar();
  if (document.getElementById('landlord-dashboard')?.classList.contains('act')) {
    navigate('home');
  }
}

// ── Navigation ────────────────────────────────────────────────

// Topbar title/subtitle for each portal view. Extracted from ldpNav() (WI-22)
// because the portal's *initial* view never went through ldpNav at all:
// openLandlordPortal() switches nothing, so whatever was in the static markup
// stayed on screen until the landlord happened to click a nav item. That markup
// read "Good morning, James · April 2026" -- someone else's first name and a
// hardcoded month -- so every landlord was greeted as James until they
// navigated. Now both the initial render (ldpUpdateSummaries) and every
// subsequent nav read from this one place, so they cannot disagree.
function ldpApplyTopbar(viewId) {
  var info = document.getElementById('ldp-topbar-info');
  var t = topbarFor(viewId, {
    userName: window.currentUser && window.currentUser.name,
    overview: LDP_OVERVIEW,
    tenants: LDP_TENANTS,
    maintenance: LDP_MAINTENANCE,
    unreadMessages: ldpThreads().filter(function(t) { return t.unread; }).length,
  });
  if (!info || !t) return;
  info.innerHTML = '<div class="ldp-topbar-title">'+escapeHtml(t.title)+'</div>'
    +'<div class="ldp-topbar-sub">'+escapeHtml(t.sub)+'</div>';
}

export function ldpNav(navEl, viewId) {
  closePortalSidebar(); // tapping a nav item closes the mobile drawer
  // Update sidebar active state
  if (navEl) {
    document.querySelectorAll('.ldp-nav-item').forEach(function(n) { n.classList.remove('ldp-active'); });
    navEl.classList.add('ldp-active');
    var grp = navEl.closest('.ldp-nav-group'); if (grp) grp.classList.remove('collapsed');
  }
  // Switch view
  document.querySelectorAll('.ldp-view').forEach(function(v) { v.classList.remove('active'); });
  var target = document.getElementById(viewId);
  if (target) target.classList.add('active');
  // Update topbar title/subtitle (shared with the initial render -- see ldpApplyTopbar)
  ldpApplyTopbar(viewId);
  // Scroll to top
  var ca = document.getElementById('ldp-content-area');
  if (ca) ca.scrollTop = 0;
}

// ── Tabs ─────────────────────────────────────────────────────
export function ldpTab(el) {
  el.closest('.ldp-tabs').querySelectorAll('.ldp-tab').forEach(function(t) { t.classList.remove('ldp-active'); });
  el.classList.add('ldp-active');
}

// ── Toast ─────────────────────────────────────────────────────
export function ldpToast(msg) {
  // Reuse OMARI's T() toast
  if (typeof T === 'function') { T(msg); return; }
  var el = document.createElement('div');
  el.style.cssText = 'position:fixed;bottom:24px;right:24px;background:#252420;border:1px solid rgba(212,175,55,.3);color:#E8E5DF;padding:12px 18px;border-radius:8px;font-size:13px;z-index:99999;font-family:"DM Sans",sans-serif;box-shadow:0 8px 32px rgba(0,0,0,.5);';
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(function() { el.remove(); }, 2800);
}

// ── Search ────────────────────────────────────────────────────
function ldpPropertyMatchesFilter(p) {
  return (p.title||'').toLowerCase().includes(LDP_SEARCH_FILTER)
    || (p.area||'').toLowerCase().includes(LDP_SEARCH_FILTER)
    || (p.town||'').toLowerCase().includes(LDP_SEARCH_FILTER);
}
// Same occupied-vs-capacity math already used for row rendering (standalone
// listings implicitly have capacity 1), reused here as a filter predicate --
// works identically for a standalone listing or one building's individual
// unit-type row, since LDP_PROPERTIES holds both as flat listing rows.
function ldpListingHasVacancy(p) {
  var occupiedCount = LDP_TENANTS.filter(function(t) { return t.listing_id === p.id && t.status === 'active'; }).length;
  var capacity = p.unit_count || 1;
  return occupiedCount < capacity;
}
export function ldpToggleVacantOnly() {
  LDP_VACANT_ONLY_FILTER = !LDP_VACANT_ONLY_FILTER;
  var btn = document.getElementById('ldp-vacant-only-btn');
  if (btn) btn.classList.toggle('ldp-active', LDP_VACANT_ONLY_FILTER);
  ldpRenderProperties();
}
function ldpTenantMatchesFilter(t) {
  return (t.name||'').toLowerCase().includes(LDP_SEARCH_FILTER)
    || (t.unit_label||'').toLowerCase().includes(LDP_SEARCH_FILTER);
}
// Searches both properties and tenants (matching the topbar's own "Search
// properties, tenants…" placeholder -- the old version only ever checked
// tenants, silently ignoring the half of its own promise). Actually filters
// the relevant tab's rendered rows rather than just toasting a claim about
// results the user never sees.
export function ldpSearch(q) {
  LDP_SEARCH_FILTER = (q || '').trim().toLowerCase();
  if (!LDP_SEARCH_FILTER) { ldpRenderProperties(); ldpRenderTenants(); return; }
  var propMatches = LDP_PROPERTIES.filter(ldpPropertyMatchesFilter);
  var tenantMatches = LDP_TENANTS.filter(ldpTenantMatchesFilter);
  if (propMatches.length) {
    ldpNav(null, 'ldp-properties');
    ldpRenderProperties();
    ldpToast(propMatches.length + ' propert' + (propMatches.length === 1 ? 'y' : 'ies') + ' match "' + q + '"');
  } else if (tenantMatches.length) {
    ldpNav(null, 'ldp-tenants');
    ldpRenderTenants();
    ldpToast(tenantMatches.length + ' tenant' + (tenantMatches.length === 1 ? '' : 's') + ' match "' + q + '"');
  } else {
    ldpToast('No results for "' + q + '" — try a tenant name or property');
  }
}

// ── Render: Recent Activity ────────────────────────────────────
// Real feed from GET /api/landlord/activity (server/routes/landlord.js),
// written to by logLandlordActivity() from the rent/maintenance/tenant write
// paths -- replaces the old static "Activity feed coming soon" card.
var LDP_ACTIVITY_ICONS = {
  rent_charged: '💳', rent_paid: '💰',
  maintenance_created: '🔧', maintenance_status_change: '✅', maintenance_provider_assigned: '🔧',
  tenant_added: '👤', tenant_updated: '✏️', tenant_ended: '🚪',
};
var LDP_ACTIVITY_LABELS = {
  rent_charged: function(p) { return 'Generated ' + (p.created || 0) + ' rent charge(s) for ' + (p.period || ''); },
  rent_paid: function(p) {
    var t = LDP_TENANTS.find(function(x) { return x.id === p.tenant_id; });
    return 'Rent marked paid' + (t ? ' — ' + t.name : '') + (p.amount ? ' (KES ' + Number(p.amount).toLocaleString() + ')' : '');
  },
  maintenance_created: function(p) { return 'New maintenance request: "' + (p.title || '') + '"'; },
  maintenance_status_change: function(p) {
    var done = p.to === 'completed' || p.to === 'done';
    return 'Maintenance "' + (p.title || '') + '" ' + (done ? 'marked done' : 'status changed to ' + (p.to || ''));
  },
  maintenance_provider_assigned: function(p) { return 'Assigned ' + (p.provider_name || 'a provider') + ' to "' + (p.title || '') + '"'; },
  tenant_added: function(p) { return 'Added tenant ' + (p.name || ''); },
  tenant_updated: function(p) { return 'Updated tenant ' + (p.name || ''); },
  tenant_ended: function(p) { return 'Ended tenancy for ' + (p.name || ''); },
};
function ldpRenderActivity() {
  var el = document.getElementById('ldp-activity-feed'); if (!el) return;
  if (!LDP_ACTIVITY.length) {
    el.innerHTML = '<div style="text-align:center;padding:20px;color:var(--stone);font-size:12.5px;">No activity yet — actions on rent, maintenance, and tenants will show up here.</div>';
    return;
  }
  el.innerHTML = LDP_ACTIVITY.map(function(a) {
    var icon = LDP_ACTIVITY_ICONS[a.type] || '•';
    var labelFn = LDP_ACTIVITY_LABELS[a.type];
    var text = labelFn ? labelFn(a.payload || {}) : a.type;
    // WI-47: a real property photo instead of just an icon, wherever this
    // row's payload carries a listing_id and that listing is in the already-
    // loaded LDP_PROPERTIES cache -- no new fetch, same cache ldpPropTitle()
    // already reads. Falls back to the plain icon for a row with no
    // resolvable listing/photo, never a broken image.
    var listingId = a.payload && a.payload.listing_id;
    var prop = listingId != null ? LDP_PROPERTIES.find(function(x) { return x.id === listingId; }) : null;
    var media = (prop && prop.cover_photo)
      ? '<img src="' + prop.cover_photo + '" style="width:36px;height:36px;object-fit:cover;border-radius:8px;flex-shrink:0;">'
      : '<div style="width:26px;text-align:center;flex-shrink:0;">' + icon + '</div>';
    return '<div class="ldp-maint-item">' + media
      + '<div style="flex:1;min-width:0;"><div class="ldp-maint-title">' + escapeHtml(text) + '</div>'
      + '<div class="ldp-maint-meta">' + timeAgo(a.created_at) + '</div></div></div>';
  }).join('');
}

// Re-fetches just the activity feed and repaints it -- called after any
// mutating landlord action that doesn't already go through a full
// ldpLoadAll(true), so Recent Activity reflects what the landlord just did
// without a second full-portal reload.
export async function ldpRefreshActivity() {
  try {
    const res = await fetch('/api/landlord/activity?limit=8', { headers: crmAuthHeaders() });
    if (res.ok) LDP_ACTIVITY = (await res.json()).data;
  } catch (err) { console.error('Failed to refresh activity feed:', err); }
  ldpRenderActivity();
}

// ── Render: Occupancy ──────────────────────────────────────────
// No historical occupancy is tracked, so this shows the current
// snapshot rather than fabricating an 8-month trend.
function ldpRenderOccChart() {
  var el = document.getElementById('ldp-occ-chart'); if (!el) return;
  var occupied = LDP_OVERVIEW.occupied_units || 0;
  var total    = LDP_OVERVIEW.total_properties || 0;
  var pct      = total > 0 ? Math.round((occupied / Math.max(total, 1)) * 100) : 0;
  el.innerHTML = '<div style="text-align:center;padding:12px 0;">'
    + '<div style="font-family:\'Playfair Display\',serif;font-size:32px;font-weight:700;color:var(--gold);">' + pct + '%</div>'
    + '<div style="font-size:12px;color:#8B8880;margin-top:4px;">' + occupied + ' active tenant' + (occupied === 1 ? '' : 's') + ' across ' + total + ' propert' + (total === 1 ? 'y' : 'ies') + '</div>'
  + '</div>';
}

// ── Render: Tenants ──────────────────────────────────────────
function ldpPropTitle(listingId) {
  var p = LDP_PROPERTIES.find(function(x) { return x.id === listingId; });
  return p ? p.title : 'Unknown property';
}
export function ldpTenantInitials(name) {
  return (name || '?').split(' ').map(function(w) { return w[0]; }).join('').slice(0, 2).toUpperCase();
}
function ldpTenantRentStatus(tenantId) {
  var rows = LDP_RENT.filter(function(r) { return r.tenant_id === tenantId; })
    .sort(function(a, b) { return (b.period || '').localeCompare(a.period || ''); });
  return rows[0] || null;
}
function ldpRenderTenants() {
  var el = document.getElementById('ldp-tenant-grid'); if (!el) return;
  var list = LDP_SEARCH_FILTER ? LDP_TENANTS.filter(ldpTenantMatchesFilter) : LDP_TENANTS;
  if (!LDP_TENANTS.length) {
    el.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:40px;color:#8B8880;font-size:13px;">No tenants yet. Add your first tenant to a property.</div>';
    return;
  }
  if (!list.length) {
    el.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:40px;color:#8B8880;font-size:13px;">No tenants match "'+LDP_SEARCH_FILTER+'".</div>';
    return;
  }
  var statusColor = { paid: '#27AE60', partial: '#D19A20', pending: '#E67E22', overdue: '#C0392B' };
  var statusLabel = { paid: 'Paid', partial: 'Partial', pending: 'Pending', overdue: 'Overdue' };
  el.innerHTML = list.map(function(t) {
    var rent = ldpTenantRentStatus(t.id);
    var rs = rent ? (rent.display_status || rent.status) : null;
    var waDigits = normalizeKenyanPhone(t.phone);
    return '<div class="ldp-tenant-card">'
      +'<div class="ldp-tenant-av" style="background:#C8A84B">'+ldpTenantInitials(t.name)+'</div>'
      +'<div style="flex:1;min-width:0;">'
        +'<div class="ldp-tenant-name">'+t.name+'</div>'
        +'<div class="ldp-tenant-unit">'+ldpPropTitle(t.listing_id)+(t.unit_label ? ' · '+t.unit_label : '')+'</div>'
        +'<div class="ldp-tenant-row">Rent: <span>KES '+Number(t.monthly_rent).toLocaleString()+'</span></div>'
        +'<div class="ldp-tenant-row" style="margin-top:2px;">Lease: <span>'+(t.lease_start || '—')+' – '+(t.lease_end || 'ongoing')+'</span></div>'
        +'<div style="display:flex;gap:6px;margin-top:7px;flex-wrap:wrap;">'
          +(rs ? '<span style="font-size:10.5px;font-weight:600;padding:2px 9px;border-radius:20px;background:'+statusColor[rs]+'1F;color:'+statusColor[rs]+'">'+statusLabel[rs]+'</span>' : '<span style="font-size:10.5px;color:#8B8880;">No charge this period</span>')
          +(waDigits ? '<button class="ldp-wa-btn" onclick="event.stopPropagation();window.open(\'https://wa.me/'+waDigits+'\',\'_blank\')">WhatsApp</button>' : '')
        +'</div>'
      +'</div>'
    +'</div>';
  }).join('');
}

export async function ldpSubmitTenant() {
  var listing_id = document.getElementById('ldp-nt-listing')?.value;
  var name = document.getElementById('ldp-nt-name')?.value.trim();
  var phone = document.getElementById('ldp-nt-phone')?.value.trim();
  var unit_label = document.getElementById('ldp-nt-unit')?.value.trim();
  var monthly_rent = Number(document.getElementById('ldp-nt-rent')?.value);
  var lease_start = document.getElementById('ldp-nt-lease-start')?.value || null;
  if (!listing_id || !name || !phone || !monthly_rent) { ldpToast('Property, name, phone and rent are required'); return; }
  try {
    const res = await fetch('/api/landlord/tenants', {
      method: 'POST', headers: crmAuthHeaders(),
      body: JSON.stringify({ listing_id, name, phone, unit_label, monthly_rent, lease_start }),
    });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Failed to add tenant'); return; }
    ldpToast('Tenant added ✓');
    document.getElementById('ldp-tenant-form').style.display = 'none';
    await ldpLoadAll(true);
    ldpRenderTenants();
    ldpUpdateSummaries();
    ldpPopulateSelects();
  } catch (err) { console.error(err); ldpToast('Unable to add tenant — check your connection'); }
}

export async function ldpSubmitMaintenance() {
  var tenantSel = document.getElementById('ldp-maint-tenant');
  var tenant_id = tenantSel?.value;
  var listing_id = tenantSel?.selectedOptions[0]?.dataset.listing;
  var title = document.getElementById('ldp-maint-title')?.value.trim();
  var priority = document.getElementById('ldp-maint-priority')?.value;
  if (!title) { ldpToast('Issue title is required'); return; }
  try {
    const res = await fetch('/api/maintenance', {
      method: 'POST', headers: crmAuthHeaders(),
      body: JSON.stringify({ listing_id: listing_id || undefined, tenant_id: tenant_id || undefined, title, priority }),
    });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Failed to log request'); return; }
    ldpToast('Maintenance request logged ✓');
    document.getElementById('ldp-maint-form').style.display = 'none';
    const maintRes = await fetch('/api/maintenance', { headers: crmAuthHeaders() });
    if (maintRes.ok) LDP_MAINTENANCE = await maintRes.json();
    ldpRenderMaintFull();
    ldpUpdateSummaries();
    ldpRefreshActivity();
  } catch (err) { console.error(err); ldpToast('Unable to log request — check your connection'); }
}

var LDP_NOTIF_PREF_KEYS = ['rent_payment_received', 'rent_overdue_alert', 'maintenance_request', 'new_tenant_message', 'lease_expiry'];

export async function ldpSaveNotificationPreferences() {
  var updates = {};
  LDP_NOTIF_PREF_KEYS.forEach(function(key) {
    var box = document.getElementById('ldp-pref-' + key);
    if (box) updates[key] = box.checked;
  });
  try {
    const res = await fetch('/api/landlord/notification-preferences', {
      method: 'PUT', headers: crmAuthHeaders(), body: JSON.stringify(updates),
    });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Failed to save preferences'); return; }
    LDP_NOTIF_PREFS = data;
    ldpToast('Notification preferences saved ✓');
  } catch (err) { console.error(err); ldpToast('Unable to save — check your connection'); }
}

export async function ldpSaveProfile() {
  var name = document.getElementById('ldp-set-name')?.value.trim();
  var phone = document.getElementById('ldp-set-phone')?.value.trim();
  try {
    const res = await fetch('/api/auth/me', {
      method: 'PUT', headers: crmAuthHeaders(), body: JSON.stringify({ name, phone }),
    });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Failed to save'); return; }
    window.currentUser = data;
    ldpUpdateSummaries();
    ldpToast('Profile saved ✓');
  } catch (err) { console.error(err); ldpToast('Unable to save — check your connection'); }
}

// ── Render: Full Rent Collection view ─────────────────────────
function ldpRenderRentFull() {
  var el = document.getElementById('ldp-rent-full'); if (!el) return;
  if (!LDP_RENT.length) {
    el.innerHTML = '<div style="text-align:center;padding:40px;color:#8B8880;font-size:13px;">No rent charges yet. Generate this month\'s rent from the button above.</div>';
    return;
  }
  el.innerHTML = LDP_RENT.map(function(p) {
    var d = p.due_date ? new Date(p.due_date) : null;
    var day = d ? String(d.getDate()).padStart(2, '0') : '—';
    var mon = d ? d.toLocaleDateString('en-KE', { month: 'short' }) : '';
    var displayStatus = p.display_status || (p.status === 'pending' && d && d < new Date() ? 'overdue' : p.status);
    var settled = displayStatus === 'paid';
    var due = Number(p.remaining_balance ?? p.amount);
    return '<div class="ldp-pay-item">'
      +'<div class="ldp-pay-date"><div class="ldp-pay-day">'+day+'</div><div class="ldp-pay-month">'+mon+'</div></div>'
      +'<div class="ldp-pay-info"><div class="ldp-pay-tenant">'+p.tenant_name+'</div><div class="ldp-pay-prop">'+(p.unit_label||'')+' · '+p.period+'</div></div>'
      +'<span class="ldp-pay-status '+(displayStatus==='pending'?'due':displayStatus)+'">'+(displayStatus==='paid'?'Paid':displayStatus==='partial'?'Partial':displayStatus==='overdue'?'Overdue':'Due')+'</span>'
      +(!settled&&!Number(p.allocated_amount)&&!['registered','registering'].includes(LDP_PAYBILL_ACCOUNT?.registration_status)?'<button class="ldp-remind-btn" style="margin-right:6px;" onclick="ldpCollectRentMpesa('+p.id+')">📲 Collect via M-Pesa</button>':'')
      +(!settled&&!Number(p.allocated_amount)?'<button class="ldp-remind-btn" onclick="ldpMarkRentPaid('+p.id+')">✓ Mark Paid</button>':'')
      +'<div class="ldp-pay-amt">KES '+due.toLocaleString()+' due'
      +(p.payment_reference?'<div style="font-size:10px;color:var(--stone);">Paybill reference: '+escapeHtml(p.payment_reference)+'</div>':'')
      +'</div>'
    +'</div>';
  }).join('');
}

export async function ldpGenerateRent() {
  var period = new Date().toISOString().slice(0, 7);
  try {
    const res = await fetch('/api/landlord/rent/generate', {
      method: 'POST', headers: crmAuthHeaders(), body: JSON.stringify({ period }),
    });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Failed to generate rent'); return; }
    ldpToast(data.message);
    await ldpLoadAll(true);
    ldpRenderRentFull();
    ldpRenderTenants();
    ldpRenderOccChart();
  } catch (err) { console.error(err); ldpToast('Unable to generate rent — check your connection'); }
}

export async function ldpMarkRentPaid(id) {
  try {
    const res = await fetch('/api/landlord/rent/'+id+'/paid', {
      method: 'PATCH', headers: crmAuthHeaders(), body: JSON.stringify({}),
    });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Failed to mark as paid'); return; }
    const row = LDP_RENT.find(function(r) { return r.id === id; });
    if (row) { row.status = 'paid'; row.display_status = 'paid'; row.remaining_balance = 0; row.paid_date = new Date().toISOString().split('T')[0]; }
    ldpRenderRentFull();
    ldpRenderTenants();
    ldpRefreshActivity();
    ldpToast('Marked as paid ✓');
  } catch (err) { console.error(err); ldpToast('Unable to update — check your connection'); }
}

// Fires a real STK push at the tenant's own phone on file (the server
// derives it from tenants.phone -- see /api/mpesa/stk -- so this never needs
// to ask the landlord for it). Reuses the same modal/polling UX as stay
// booking payments via startStkPayment's generalized source_table option.
export function ldpCollectRentMpesa(id) {
  var row = LDP_RENT.find(function(r) { return r.id === id; });
  if (!row) return;
  if (['registered', 'registering'].includes(LDP_PAYBILL_ACCOUNT?.registration_status)) {
    ldpToast('Use the landlord Paybill and this invoice’s payment reference instead.');
    return;
  }
  startStkPayment({
    sourceTable: 'rent_payments', sourceId: id,
    phone: row.tenant_phone || null,
    amount: row.amount,
    description: 'Rent — ' + (row.unit_label || row.tenant_name || ''),
    successMessage: 'Payment confirmed! Rent has been recorded as paid.',
    onSuccess: async function() { await ldpLoadAll(true); ldpRenderRentFull(); ldpRenderTenants(); ldpUpdateSummaries(); },
  });
}

// ── Balance / Withdraw (payment ledger) ───────────────────────
export async function ldpLoadBalance() {
  try {
    const res = await fetch('/api/payouts/balance', { headers: crmAuthHeaders() });
    if (!res.ok) return;
    const bal = await res.json();
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = 'KES ' + Number(v).toLocaleString(); };
    set('ldp-balance-available', bal.available);
    set('ldp-balance-pending', bal.pending);
  } catch (err) { console.error('Failed to load balance:', err); }
}

export async function ldpWithdraw() {
  const availEl = document.getElementById('ldp-balance-available');
  const amountStr = prompt('Withdraw how much? (KES)' + (availEl ? '\nAvailable: ' + availEl.textContent : ''));
  if (!amountStr) return;
  const amount = Number(amountStr);
  if (!Number.isFinite(amount) || amount <= 0) { ldpToast('Enter a valid amount'); return; }
  try {
    const res = await fetch('/api/payouts', { method: 'POST', headers: crmAuthHeaders(), body: JSON.stringify({ amount }) });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Unable to withdraw'); return; }
    ldpToast(data.status === 'pending_approval' ? 'Withdrawal submitted — awaiting admin approval ✓' : 'Withdrawal initiated ✓');
    ldpLoadBalance();
  } catch (err) { console.error(err); ldpToast('Unable to reach the server — check your connection'); }
}

// ── Landlord plan ───────────────────────────────────────────────
// The landlord plan (shared/plans.js): first unit free, KES 150 per unit for
// units 2 to 20, KES 100 above 20, and nothing at all during the launch free
// period. Replaces the old Rent Collection Premium card, whose flat env-set
// fee was never switched on; that premium's server routes are untouched.
// The dashboard banner and the Settings card are painted from one response,
// the same rule WI-22 set for the banner they replace.
function ldpRenderPlanBanner(plan) {
  const el = document.getElementById('ldp-sub-banner');
  if (!el) return;
  const s = planSummary(plan);
  if (!s) {
    el.style.display = '';
    el.innerHTML = '<div class="ldp-sub-badge" style="background:var(--sur2);color:var(--stone);">Plan</div>'
      + '<div style="flex:1"><div style="font-size:13.5px;font-weight:600;color:var(--dark);">Plan status unavailable</div>'
      + '<div style="font-size:12px;color:var(--stone);margin-top:2px;">Couldn\'t reach the server to check your plan. Rent collection is unaffected.</div></div>';
    return;
  }
  const gotoSettings = 'ldpNav(document.querySelector(\'.ldp-nav-item:last-child\'),\'ldp-settings\')';
  const muted = s.tone === 'due' ? ' style="background:#E9C46A;color:#3a2c00;"' : s.tone === 'ok' ? '' : ' style="background:#2A9D8F;color:#fff;"';
  el.style.display = '';
  el.innerHTML = '<div class="ldp-sub-badge"' + muted + '>' + escapeHtml(s.badge) + '</div>'
    + '<div style="flex:1">'
      + '<div style="font-size:13.5px;font-weight:600;color:var(--dark);">' + escapeHtml(s.title) + '</div>'
      + '<div style="font-size:12px;color:var(--stone);margin-top:2px;">' + escapeHtml(s.detail) + '</div>'
    + '</div>'
    + '<button class="ldp-btn-outline" onclick="' + gotoSettings + '">' + (s.tone === 'due' ? 'Pay now →' : 'Your plan →') + '</button>';
}

async function ldpLoadSubscription() {
  const plan = await fetchPlan();
  ldpRenderPlanBanner(plan);
  const el = document.getElementById('ldp-subscription-body');
  if (el) el.innerHTML = planCardHtml(plan, 'ldpPayPlan');
}

export function ldpPayPlan(interval) {
  return startPlanPayment(interval, ldpLoadSubscription);
}
window.ldpPayPlan = ldpPayPlan;

export async function ldpSubscribeToPremium() {
  try {
    const res = await fetch('/api/landlord/subscription/subscribe', { method: 'POST', headers: crmAuthHeaders() });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Unable to subscribe'); return; }
    ldpToast('Subscribed ✓');
    ldpLoadSubscription();
  } catch (err) { console.error(err); ldpToast('Unable to reach the server — check your connection'); }
}

export async function ldpCancelSubscription() {
  if (!confirm('Cancel your Rent Collection Premium subscription?')) return;
  try {
    const res = await fetch('/api/landlord/subscription/cancel', { method: 'POST', headers: crmAuthHeaders() });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Unable to cancel'); return; }
    ldpToast('Subscription cancelled');
    ldpLoadSubscription();
  } catch (err) { console.error(err); ldpToast('Unable to reach the server — check your connection'); }
}

// ── Render: Full Maintenance view ─────────────────────────────
function ldpRenderMaintFull() {
  var el = document.getElementById('ldp-maint-full'); if (!el) return;
  if (!LDP_MAINTENANCE.length) {
    el.innerHTML = '<div style="text-align:center;padding:40px;color:#8B8880;font-size:13px;">No maintenance requests yet.</div>';
    return;
  }
  var validPriority = ['urgent', 'high', 'medium', 'low'];
  el.innerHTML = LDP_MAINTENANCE.map(function(item) {
    var priority = validPriority.includes(item.priority) ? item.priority : 'medium';
    var badge = item.status === 'completed' || item.status === 'done' ? 'done' : item.status === 'new' ? 'new' : 'prog';
    var badgeLabel = badge === 'done' ? 'Done' : badge === 'new' ? 'New' : (item.status || 'In Progress');
    var when = item.created_at ? new Date(item.created_at).toLocaleDateString('en-KE', { month: 'short', day: 'numeric' }) : '';
    // provider_name (real, joined server-side -- WI-9) always wins over the
    // legacy assigned_to string when both are somehow present, since it
    // reflects an actual service_providers row rather than free text nobody
    // could ever actually set through this UI.
    var assignedLabel = item.provider_name ? 'Assigned to ' + item.provider_name
      : item.assigned_to ? 'Assigned to ' + item.assigned_to : '';
    return '<div class="ldp-maint-item">'
      +'<div class="ldp-maint-bar '+priority+'"></div>'
      +'<div style="flex:1;">'
        +'<div class="ldp-maint-title">'+item.title+'</div>'
        +'<div class="ldp-maint-meta">'+ldpPropTitle(item.listing_id)+' · Submitted '+when+(assignedLabel?' · '+assignedLabel:'')+'</div>'
        +(badge!=='done'?'<button class="ldp-remind-btn" style="background:var(--gold);color:#0F0E0A;border:none;" onclick="assignProviderForProblem('+item.id+',\''+item.title.replace(/'/g,"\\'")+'\')">🔧 Find Provider →</button>':'')
        +(badge!=='done'?'<button class="ldp-remind-btn" onclick="ldpMarkMaintDone('+item.id+')">✓ Mark Done</button>':'')
      +'</div>'
      +'<span class="ldp-maint-badge '+badge+'">'+badgeLabel+'</span>'
    +'</div>';
  }).join('');
}

export async function ldpMarkMaintDone(id) {
  try {
    const res = await fetch('/api/maintenance/'+id, {
      method: 'PATCH', headers: crmAuthHeaders(), body: JSON.stringify({ status: 'completed' }),
    });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Failed to update'); return; }
    const row = LDP_MAINTENANCE.find(function(r) { return r.id === id; });
    if (row) row.status = 'completed';
    ldpRenderMaintFull();
    ldpRefreshActivity();
    ldpToast('Marked as done ✓');
  } catch (err) { console.error(err); ldpToast('Unable to update — check your connection'); }
}

// ── Render: Analytics ────────────────────────────────────────
function ldpRenderAnalytics() {
  var el = document.getElementById('ldp-income-chart-wrap'); if (!el) return;
  var trend = LDP_OVERVIEW.income_trend || [];
  if (!trend.length) {
    el.innerHTML = '<div style="text-align:center;padding:40px;color:#8B8880;font-size:13px;">No paid rent yet — income trend will appear once rent is collected.</div>';
    return;
  }
  var totals = trend.map(function(t) { return t.total; });
  var maxInc = Math.max.apply(null, totals, 1);
  var best   = trend.reduce(function(a, b) { return b.total > a.total ? b : a; });
  var avg    = totals.reduce(function(a, b) { return a + b; }, 0) / totals.length;
  var ytd    = trend.filter(function(t) { return t.period.startsWith(String(new Date().getFullYear())); })
    .reduce(function(s, t) { return s + t.total; }, 0);

  var chartHtml = '<div class="ldp-income-chart">'
    + trend.map(function(t, i) {
        var h = Math.round((t.total / maxInc) * 72);
        return '<div style="flex:1;display:flex;flex-direction:column;align-items:center;gap:4px;">'
          +'<div class="ldp-income-bar'+(i === trend.length - 1 ? ' this' : '')+'" style="height:'+h+'px;width:100%;" title="KES '+t.total.toLocaleString()+'"></div>'
          +'<div class="ldp-income-lbl">'+t.period+'</div>'
        +'</div>';
      }).join('')
  + '</div>';
  chartHtml += '<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-top:16px;">'
    + '<div style="background:#252420;border-radius:8px;padding:12px;border:1px solid rgba(255,255,255,.07);"><div style="font-size:10px;color:#8B8880;text-transform:uppercase;letter-spacing:.08em;margin-bottom:4px;">Best Period</div><div style="font-family:\'Playfair Display\',serif;font-size:18px;color:#FAFAF8;">'+best.period+'</div><div style="font-size:11px;color:#27AE60;">KES '+best.total.toLocaleString()+'</div></div>'
    + '<div style="background:#252420;border-radius:8px;padding:12px;border:1px solid rgba(255,255,255,.07);"><div style="font-size:10px;color:#8B8880;text-transform:uppercase;letter-spacing:.08em;margin-bottom:4px;">Period Avg</div><div style="font-family:\'Playfair Display\',serif;font-size:18px;color:#FAFAF8;">KES '+Math.round(avg).toLocaleString()+'</div></div>'
    + '<div style="background:#252420;border-radius:8px;padding:12px;border:1px solid rgba(255,255,255,.07);"><div style="font-size:10px;color:#8B8880;text-transform:uppercase;letter-spacing:.08em;margin-bottom:4px;">YTD Total</div><div style="font-family:\'Playfair Display\',serif;font-size:18px;color:#FAFAF8;">KES '+ytd.toLocaleString()+'</div></div>'
  + '</div>';
  el.innerHTML = chartHtml;
}

// ── Income Statement (WI-35) ───────────────────────────────────
// Lazily fetched (not part of ldpLoadAll()) since it's a per-year report, not
// dashboard-summary data every portal open needs -- loaded on first nav into
// the view and again whenever the year/property picker changes.
function ldpIncomeStatementQuery() {
  var yearSel = document.getElementById('ldp-is-year');
  var propSel = document.getElementById('ldp-is-property');
  var year = yearSel && yearSel.value ? yearSel.value : new Date().getFullYear();
  var propertyId = propSel ? propSel.value : '';
  return 'year=' + encodeURIComponent(year) + (propertyId ? '&property_id=' + encodeURIComponent(propertyId) : '');
}

export async function ldpLoadIncomeStatement() {
  try {
    const res = await fetch('/api/landlord/income-statement?' + ldpIncomeStatementQuery(), { headers: crmAuthHeaders() });
    if (!res.ok) { ldpToast('Unable to load income statement'); return; }
    LDP_INCOME_STATEMENT = await res.json();
    ldpRenderIncomeStatement();
  } catch (err) { console.error(err); ldpToast('Unable to reach the server — check your connection'); }
}

function ldpRenderIncomeStatement() {
  var data = LDP_INCOME_STATEMENT;
  if (!data) return;
  var setTxt = function(id, v) { var el = document.getElementById(id); if (el) el.textContent = v; };
  var kes = function(n) { return 'KES ' + Number(n || 0).toLocaleString(); };

  setTxt('ldp-is-income', kes(data.summary.income));
  setTxt('ldp-is-expenses', kes(data.summary.expenses));
  setTxt('ldp-is-net', kes(data.summary.net));

  var subNote = document.getElementById('ldp-is-sub-note');
  if (subNote) {
    subNote.textContent = data.summary.subscription_expense > 0
      ? 'Includes ' + kes(data.summary.subscription_expense) + ' in OMARI subscription premium — a platform-wide cost billed once per landlord, not attributed to any single property below.'
      : '';
  }

  var monthlyBody = document.getElementById('ldp-is-monthly-body');
  if (monthlyBody) {
    var periods = Object.keys(data.monthly_breakdown).sort();
    monthlyBody.innerHTML = periods.map(function(period) {
      var m = data.monthly_breakdown[period];
      return '<tr><td>'+period+'</td><td>'+kes(m.income)+'</td><td>'+kes(m.maintenance_expense)+'</td>'
        +'<td>'+kes(m.subscription_expense)+'</td><td>'+kes(m.expenses)+'</td>'
        +'<td style="color:'+(m.net>=0?'#27AE60':'#E74C3C')+';">'+kes(m.net)+'</td></tr>';
    }).join('');
  }

  var propBody = document.getElementById('ldp-is-property-body');
  if (propBody) {
    propBody.innerHTML = data.per_property.length ? data.per_property.map(function(p) {
      return '<tr><td>'+escapeHtml(p.title)+'</td><td>'+kes(p.income)+'</td><td>'+kes(p.maintenance_expense)+'</td>'
        +'<td style="color:'+(p.net>=0?'#27AE60':'#E74C3C')+';">'+kes(p.net)+'</td></tr>';
    }).join('') : '<tr><td colspan="4" style="text-align:center;color:#8B8880;padding:16px;">No income or expenses recorded for this year yet</td></tr>';
  }
}

export async function ldpExportIncomeStatementCsv() {
  var qs = ldpIncomeStatementQuery();
  const yearSel = document.getElementById('ldp-is-year');
  const year = yearSel && yearSel.value ? yearSel.value : new Date().getFullYear();
  try {
    await downloadCsv('/api/landlord/income-statement.csv?' + qs, 'omari-income-statement-' + year + '.csv', crmAuthHeaders());
  } catch (err) { console.error(err); ldpToast('Unable to export — check your connection'); }
}

// ── Render: Documents ────────────────────────────────────────
var LDP_DOC_ICONS = { lease: '📄', id: '🪪', receipt: '🧾', compliance: '📋', other: '📁' };
function ldpFileSize(bytes) {
  if (!bytes) return '';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}
// Which document's send-to-tenants picker is currently expanded, if any --
// at most one open at a time, same pattern as other single-expand UI in
// this file.
var LDP_SEND_DOC_ID = null;

function ldpRenderDocs() {
  var el = document.getElementById('ldp-docs-list'); if (!el) return;
  var body = !LDP_DOCS.length
    ? '<div style="text-align:center;padding:40px;color:#8B8880;font-size:13px;">No documents uploaded yet.</div>'
    : LDP_DOCS.map(function(d) {
        var when = d.created_at ? new Date(d.created_at).toLocaleDateString('en-KE', { year: 'numeric', month: 'short', day: 'numeric' }) : '';
        var sentNote = d.last_broadcast_at ? ' · Sent '+new Date(d.last_broadcast_at).toLocaleDateString('en-KE', { year: 'numeric', month: 'short', day: 'numeric' }) : '';
        // d.filename is a user-controlled original upload name, stored and
        // displayed as-is. Escaped twice for two different contexts: once
        // for safe display as text, once for safe use as the single-quoted
        // JS string argument inside an onclick -- which itself sits inside
        // a double-quoted HTML attribute, so the JS-escaped form still
        // needs HTML-attribute escaping on top, not just a quote swap.
        var safeName = escapeHtml(d.filename);
        var jsName = escapeHtml(d.filename.replace(/\\/g, '\\\\').replace(/'/g, "\\'"));
        var row = '<div class="ldp-doc-item">'
          +'<div class="ldp-doc-icon">'+(LDP_DOC_ICONS[d.category] || '📁')+'</div>'
          +'<div style="flex:1;cursor:pointer;" onclick="ldpDownloadDocument('+d.id+',\''+jsName+'\')"><div class="ldp-doc-name">'+safeName+'</div><div class="ldp-doc-meta">'+escapeHtml(d.category)+' · '+when+sentNote+' · '+ldpFileSize(d.file_size)+'</div></div>'
          +'<div class="ldp-doc-dl" onclick="ldpDownloadDocument('+d.id+',\''+jsName+'\')">↓ Download</div>'
          +'<button class="ldp-wa-btn" style="margin-left:8px;" onclick="ldpToggleSendPicker('+d.id+')">✉ Send</button>'
          +'<button class="ldp-wa-btn" style="margin-left:8px;" onclick="ldpDeleteDocument('+d.id+')">✕</button>'
        +'</div>';
        if (LDP_SEND_DOC_ID === d.id) {
          row += '<div style="padding:10px 12px;background:#FAF8F4;border-radius:8px;margin:0 0 10px;display:flex;gap:8px;align-items:center;flex-wrap:wrap;">'
            +'<select class="fs" id="ldp-send-scope-'+d.id+'" style="flex:1;min-width:160px;">'
              +'<option value="all">All my tenants</option>'
              + LDP_PROPERTIES.map(function(p) { return '<option value="'+p.id+'">'+escapeHtml(p.title)+'</option>'; }).join('')
            +'</select>'
            +'<button class="ldp-btn-gold" id="ldp-send-btn-'+d.id+'" onclick="ldpSendDocumentToTenants('+d.id+')">Send</button>'
            +'<button class="ldp-wa-btn" onclick="ldpToggleSendPicker('+d.id+')">Cancel</button>'
          +'</div>';
        }
        return row;
      }).join('');
  el.innerHTML = '<div class="ldp-card-hdr"><div class="ldp-card-title">All Documents</div>'
    +'<span class="ldp-card-act" onclick="document.getElementById(\'ldp-doc-file-input\').click()">＋ Upload</span></div>'
    +'<div class="ldp-card-body" style="padding-top:6px;padding-bottom:6px;">'+body+'</div>';
}

export function ldpToggleSendPicker(id) {
  LDP_SEND_DOC_ID = (LDP_SEND_DOC_ID === id) ? null : id;
  ldpRenderDocs();
}

export async function ldpSendDocumentToTenants(id) {
  var sel = document.getElementById('ldp-send-scope-'+id);
  if (!sel) return;
  var v = sel.value;
  var label = v === 'all' ? 'ALL your tenants' : ('the tenants of "'+sel.options[sel.selectedIndex].text+'"');
  if (!confirm('Send this document to '+label+'? This emails everyone with an email on file right now.')) return;
  var body = v === 'all' ? { scope: 'all' } : { scope: 'listing', listing_id: Number(v) };
  // Locks the button for the duration of the request -- a slow mail server
  // means this can take a while, and a double-click/double-tap must not
  // trigger a second, duplicate broadcast of the same document.
  var btn = document.getElementById('ldp-send-btn-'+id);
  if (btn) { btn.disabled = true; btn.textContent = 'Sending…'; }
  try {
    const res = await fetch('/api/landlord/documents/'+id+'/send', {
      method: 'POST', headers: crmAuthHeaders(), body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) {
      ldpToast(data.error || 'Send failed');
      if (btn) { btn.disabled = false; btn.textContent = 'Send'; }
      return;
    }
    var parts = [];
    if (data.sent) parts.push('Sent to '+data.sent+' tenant'+(data.sent===1?'':'s'));
    if (data.skipped) parts.push(data.skipped+' skipped (no email on file or duplicate)');
    if (data.failed) parts.push(data.failed+' failed to send');
    if (data.devMode) parts.push(data.devMode+' logged only — no real email is configured on this server');
    ldpToast(parts.length ? parts.join(' · ') : 'No tenants matched');
    LDP_SEND_DOC_ID = null;
    const docsRes = await fetch('/api/landlord/documents', { headers: crmAuthHeaders() });
    if (docsRes.ok) LDP_DOCS = await docsRes.json();
    ldpRenderDocs();
  } catch (err) {
    console.error(err); ldpToast('Unable to send — check your connection');
    if (btn) { btn.disabled = false; btn.textContent = 'Send'; }
  }
}

export async function ldpDownloadDocument(id, filename) {
  try {
    const res = await fetch('/api/landlord/documents/'+id+'/file', { headers: crmAuthHeaders() });
    if (!res.ok) { ldpToast('Unable to download document'); return; }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
  } catch (err) { console.error(err); ldpToast('Unable to download — check your connection'); }
}

export async function ldpUploadDocumentFile(file) {
  if (!file) return;
  const body = new FormData();
  body.append('file', file);
  body.append('category', 'other');
  try {
    const token = localStorage.getItem('omari_token');
    const res = await fetch('/api/landlord/documents', {
      method: 'POST',
      headers: token ? { Authorization: 'Bearer ' + token } : {},
      body,
    });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Upload failed'); return; }
    ldpToast('Document uploaded ✓');
    const docsRes = await fetch('/api/landlord/documents', { headers: crmAuthHeaders() });
    if (docsRes.ok) LDP_DOCS = await docsRes.json();
    ldpRenderDocs();
  } catch (err) { console.error(err); ldpToast('Unable to upload — check your connection'); }
}

// ── Listing ownership verification upload ─────────────────────
// The shared hidden file input isn't tied to a listing by itself, so the
// button that opens it records which listing this upload is for first.
var LDP_VERIFY_TARGET_LISTING_ID = null;
export function ldpStartVerificationUpload(listingId) {
  LDP_VERIFY_TARGET_LISTING_ID = listingId;
  var input = document.getElementById('ldp-verify-file-input');
  if (input) input.click();
}

export async function ldpUploadVerificationFile(file) {
  if (!file || !LDP_VERIFY_TARGET_LISTING_ID) return;
  var listingId = LDP_VERIFY_TARGET_LISTING_ID;
  const body = new FormData();
  body.append('document', file);
  body.append('document_type', 'title_deed');
  try {
    const token = localStorage.getItem('omari_token');
    const res = await fetch('/api/listings/'+listingId+'/verification', {
      method: 'POST',
      headers: token ? { Authorization: 'Bearer ' + token } : {},
      body,
    });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Upload failed'); return; }
    ldpToast('Verification document submitted ✓');
    await ldpLoadAll(true);
    ldpRenderProperties();
  } catch (err) { console.error(err); ldpToast('Unable to upload — check your connection'); }
}

export async function ldpDeleteDocument(id) {
  try {
    const res = await fetch('/api/landlord/documents/'+id, { method: 'DELETE', headers: crmAuthHeaders() });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Delete failed'); return; }
    LDP_DOCS = LDP_DOCS.filter(function(d) { return d.id !== id; });
    ldpRenderDocs();
    ldpToast('Document deleted');
  } catch (err) { console.error(err); ldpToast('Unable to delete — check your connection'); }
}

// ── Render: Properties full view ─────────────────────────────
function ldpRenderProperties() {
  var el = document.getElementById('ldp-props-full'); if (!el) return;
  var list = LDP_PROPERTIES;
  if (LDP_SEARCH_FILTER) list = list.filter(ldpPropertyMatchesFilter);
  if (LDP_VACANT_ONLY_FILTER) list = list.filter(ldpListingHasVacancy);
  var groups = ldpGroupedProperties(list, true);
  if (!LDP_PROPERTIES.length && !LDP_BUILDINGS.some(function(building) { return building.status === 'draft'; })) {
    el.innerHTML = '<div style="text-align:center;padding:40px;color:#8B8880;font-size:13px;">No properties saved yet. Use the top “+ Add Property” action to get started.</div>';
    return;
  }
  if (!groups.length) {
    var emptyMsg = LDP_SEARCH_FILTER
      ? 'No properties match "'+LDP_SEARCH_FILTER+'"' + (LDP_VACANT_ONLY_FILTER ? ' with a vacancy.' : '.')
      : 'No vacant properties right now — everything is occupied.';
    el.innerHTML = '<div style="text-align:center;padding:40px;color:#8B8880;font-size:13px;">'+emptyMsg+'</div>';
    return;
  }
  el.innerHTML = '<div style="overflow-x:auto;"><table class="ldp-table"><thead><tr>'
    +'<th>Property</th><th>Occupancy</th><th>Price</th><th>Status</th><th>Actions</th>'
  +'</tr></thead><tbody>'
  + groups.map(function(g) {
      return g.kind === 'standalone' ? ldpRenderStandaloneRow(g.listing) : ldpRenderBuildingRows(g.building, g.units);
    }).join('')
  +'</tbody></table></div>';
}

export function ldpListSavedProperty(propertyId) {
  var property = LDP_BUILDINGS.find(function(building) { return Number(building.id) === Number(propertyId); });
  if (!property || property.status !== 'draft') {
    ldpToast('This property is not available to list.');
    return;
  }
  if (typeof window.openLandlordListPropertyModal !== 'function') {
    ldpToast('Unable to open the listing form — refresh and try again.');
    return;
  }
  window.openLandlordListPropertyModal(property.id, property.title, property.county, property.town);
}

export function ldpAddUnitType(propertyId) {
  var property = LDP_BUILDINGS.find(function(building) { return Number(building.id) === Number(propertyId); });
  if (!property || property.status === 'archived' || typeof window.openAddUnitTypeModal !== 'function') {
    ldpToast('Unable to add a unit type to this property.');
    return;
  }
  window.openAddUnitTypeModal(property.id, property.title, property.county, property.town);
}

export async function ldpSubmitPrivateUnit(listingId) {
  try {
    const res = await fetch('/api/listings/' + Number(listingId) + '/submit', {
      method: 'POST', headers: crmAuthHeaders(),
    });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Unable to submit unit type'); return; }
    await refreshLandlordListings();
    ldpToast(data.message);
  } catch (err) {
    console.error('Unable to submit unit type:', err);
    ldpToast('Unable to submit unit type — check your connection');
  }
}

export async function ldpChangeUnitStatus(listingId, action) {
  const messages = {
    unlist: 'Unlist this unit? It will disappear from public listings. Your existing tenants and records will remain. This can change the number of units counted for billing.',
    archive: 'Archive this unit? It will disappear from public listings. Your existing tenants and records will remain. This can change the number of units counted for billing.',
    restore: 'Restore this unit privately? You can submit it for review when ready.',
  };
  if (!messages[action] || !window.confirm(messages[action])) return;
  try {
    const res = await fetch('/api/listings/' + Number(listingId) + '/' + action, {
      method: 'POST', headers: crmAuthHeaders(),
    });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Unable to change unit status'); return; }
    await refreshLandlordListings();
    ldpToast(data.message);
  } catch (err) {
    console.error('Unable to change unit status:', err);
    ldpToast('Unable to change unit status — check your connection');
  }
}

export async function ldpChangePropertyStatus(propertyId, action) {
  const messages = {
    archive: 'Archive this property? Every unit type under it will be archived too and disappear from public listings. Your existing tenants and records will remain.',
    restore: 'Restore this property privately? Its unit types stay archived until you restore each one you want to relist.',
  };
  if (!messages[action] || !window.confirm(messages[action])) return;
  try {
    const res = await fetch('/api/properties/' + Number(propertyId) + '/' + action, {
      method: 'POST', headers: crmAuthHeaders(),
    });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Unable to change property status'); return; }
    await refreshLandlordListings();
    ldpToast(data.message);
  } catch (err) {
    console.error('Unable to change property status:', err);
    ldpToast('Unable to change property status — check your connection');
  }
}

// ── Edit (unit type or property) ──────────────────────────────────────────
// One shared modal (index.html's #m-ldp-edit) for both PUT /api/listings/:id
// and PUT /api/properties/:id -- the two routes accept different field sets
// (a unit has rent/quantity, a property has county/town/area), so the modal
// just shows/hides the group that doesn't apply to the current target.
var LDP_EDIT_TARGET = null; // { kind: 'unit' | 'property', id }
var LDP_EDIT_NEW_PHOTOS = [];

function ldpOpenEditModal(kind, item, existingPhotoCount) {
  LDP_EDIT_TARGET = { kind, id: Number(item.id) };
  LDP_EDIT_NEW_PHOTOS = [];
  document.getElementById('ldp-edit-modal-title').textContent = kind === 'unit' ? 'Edit Unit Type' : 'Edit Property';
  document.getElementById('ldp-edit-title').value = item.title || item.unit_type || '';
  document.getElementById('ldp-edit-desc').value = item.description || '';
  document.getElementById('ldp-edit-unit-fields').style.display = kind === 'unit' ? '' : 'none';
  document.getElementById('ldp-edit-property-fields').style.display = kind === 'property' ? '' : 'none';
  if (kind === 'unit') {
    document.getElementById('ldp-edit-price').value = item.price || '';
    document.getElementById('ldp-edit-unit-count').value = item.unit_count || 1;
  } else {
    document.getElementById('ldp-edit-county').value = item.county || '';
    document.getElementById('ldp-edit-town').value = item.town || '';
    document.getElementById('ldp-edit-area').value = item.area || '';
  }
  var count = existingPhotoCount || 0;
  document.getElementById('ldp-edit-photo-count').textContent = count + ' existing photo' + (count === 1 ? '' : 's') + ' -- new ones are added alongside them, not replacing them.';
  document.getElementById('ldp-edit-new-photo-count').textContent = '';
  window.OM2('m-ldp-edit');
}

// photos comes back as a real array -- server/db.js declares the column
// t.json('photos'), which pg/Knex parses on the way out, same as every
// other reader of this field elsewhere in this file.
function ldpPhotoCount(row) { return Array.isArray(row.photos) ? row.photos.length : 0; }

export function ldpEditUnit(listingId) {
  var unit = LDP_PROPERTIES.find(function (p) { return Number(p.id) === Number(listingId); });
  if (!unit) { ldpToast('Unable to open this unit type for editing.'); return; }
  if (unit.status === 'archived') { ldpToast('Restore this unit type before editing it.'); return; }
  ldpOpenEditModal('unit', unit, ldpPhotoCount(unit));
}

export function ldpEditProperty(propertyId) {
  var property = LDP_BUILDINGS.find(function (b) { return Number(b.id) === Number(propertyId); });
  if (!property) { ldpToast('Unable to open this property for editing.'); return; }
  if (property.status === 'archived') { ldpToast('Restore this property before editing it.'); return; }
  ldpOpenEditModal('property', property, ldpPhotoCount(property));
}

export function ldpEditHandlePhotos(files) {
  LDP_EDIT_NEW_PHOTOS = Array.prototype.slice.call(files).slice(0, 10);
  var el = document.getElementById('ldp-edit-new-photo-count');
  if (el) el.textContent = LDP_EDIT_NEW_PHOTOS.length ? '+' + LDP_EDIT_NEW_PHOTOS.length + ' new' : '';
}

export async function ldpSubmitEdit() {
  if (!LDP_EDIT_TARGET) return;
  var kind = LDP_EDIT_TARGET.kind, id = LDP_EDIT_TARGET.id;
  var btn = document.getElementById('ldp-edit-submit-btn');
  var body = {
    title: document.getElementById('ldp-edit-title').value.trim(),
    description: document.getElementById('ldp-edit-desc').value.trim(),
  };
  if (kind === 'unit') {
    body.price = Number(document.getElementById('ldp-edit-price').value);
    body.unit_count = Number(document.getElementById('ldp-edit-unit-count').value) || 1;
  } else {
    body.county = document.getElementById('ldp-edit-county').value.trim();
    body.town = document.getElementById('ldp-edit-town').value.trim();
    body.area = document.getElementById('ldp-edit-area').value.trim();
  }
  if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
  try {
    var base = kind === 'unit' ? '/api/listings/' : '/api/properties/';
    var res = await fetch(base + id, {
      method: 'PUT',
      headers: crmAuthHeaders(),
      body: JSON.stringify(body),
    });
    var data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Unable to save changes'); if (btn) { btn.disabled = false; btn.textContent = 'Save Changes'; } return; }
    if (LDP_EDIT_NEW_PHOTOS.length) {
      var form = new FormData();
      LDP_EDIT_NEW_PHOTOS.forEach(function (f) { form.append('photos', f); });
      // No Content-Type here -- a FormData upload needs the browser to set
      // its own multipart boundary, which crmAuthHeaders()'s JSON content
      // type would break (same reasoning as this file's ldpUploadDocument).
      var editToken = localStorage.getItem('omari_token');
      var photoRes = await fetch(base + id + '/photos', {
        method: 'POST', headers: editToken ? { Authorization: 'Bearer ' + editToken } : {}, body: form,
      });
      if (!photoRes.ok) {
        var photoErr = await photoRes.json().catch(function () { return {}; });
        ldpToast('Saved, but photos failed to upload: ' + (photoErr.error || 'unknown error'));
        window.CM('m-ldp-edit');
        await refreshLandlordListings();
        if (btn) { btn.disabled = false; btn.textContent = 'Save Changes'; }
        return;
      }
    }
    window.CM('m-ldp-edit');
    await refreshLandlordListings();
    ldpToast('Changes saved ✓');
  } catch (err) {
    console.error('Unable to save changes:', err);
    ldpToast('Unable to save changes — check your connection');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Save Changes'; }
  }
}

function ldpUnitActions(p) {
  var id = Number(p.id);
  var actions = '';
  if (p.status !== 'archived') {
    actions += '<span class="ldp-card-act" onclick="ldpEditUnit('+id+')">✏️ Edit</span> ';
  }
  if (p.status === 'draft' || p.status === 'unlisted') {
    actions += '<button class="ldp-btn-outline" type="button" onclick="ldpSubmitPrivateUnit('+id+')">List on Platform</button> ';
  } else if (p.status === 'live' || p.status === 'pending') {
    actions += '<button class="ldp-btn-outline" type="button" onclick="ldpChangeUnitStatus('+id+',\'unlist\')">Unlist</button> ';
    if (p.status === 'live') actions += '<span class="ldp-card-act" onclick="openShareModal('+id+')">📢 Share</span> ';
  }
  if (p.status === 'archived') {
    actions += '<button class="ldp-btn-outline" type="button" onclick="ldpChangeUnitStatus('+id+',\'restore\')">Restore</button>';
  } else {
    actions += '<button class="ldp-btn-outline" type="button" onclick="ldpChangeUnitStatus('+id+',\'archive\')">Archive</button>';
  }
  return actions;
}

function ldpUnitStatus(status) {
  return status === 'live' ? 'Active' : status === 'pending' ? 'Pending Review' : status === 'draft' ? 'Saved privately' : escapeHtml(status);
}

export async function refreshLandlordListings() {
  try {
    const [listingsRes, buildingsRes] = await Promise.all([
      fetch('/api/listings/mine', { headers: crmAuthHeaders() }),
      fetch('/api/properties/mine', { headers: crmAuthHeaders() }),
    ]);
    if (!listingsRes.ok || !buildingsRes.ok) {
      throw new Error(`Request failed (${listingsRes.status}, ${buildingsRes.status})`);
    }
    LDP_PROPERTIES = await listingsRes.json();
    LDP_BUILDINGS = await buildingsRes.json();
    LDP_PROPERTIES.forEach(function (p) { getPropertyCache()[p.id] = p; });
    ldpRenderProperties();
  } catch (err) {
    console.error('Failed to refresh landlord listings:', err);
    ldpToast('Unable to refresh your listings — check your connection');
  }
}

// A plain, ungrouped listing (property_id is null) -- rendered identically
// to before this file supported buildings at all, so nothing already
// working changes for a landlord with no multi-unit-type buildings.
function ldpRenderStandaloneRow(p) {
  var occupied = LDP_TENANTS.some(function(t) { return t.listing_id === p.id && t.status === 'active'; });
  var st = ldpUnitStatus(p.status);
  var tier = p.verification_tier;
  var verifyCell = tier === 'verified'
    ? '<span class="ldp-pill high"><span class="ldp-dot2"></span>Verified</span>'
    : tier === 'pending'
    ? '<span class="ldp-pill mid"><span class="ldp-dot2"></span>Pending Review</span>'
    : tier === 'rejected'
    ? '<span class="ldp-pill low"><span class="ldp-dot2"></span>Rejected</span> <span class="ldp-card-act" onclick="ldpStartVerificationUpload('+p.id+')">Resubmit</span>'
    : '<span class="ldp-card-act" onclick="ldpStartVerificationUpload('+p.id+')">Submit for Verification</span>';
  return '<tr>'
    +'<td><div class="ldp-prop-name">'+p.title+'</div><div class="ldp-prop-loc">📍 '+(p.area || p.town)+', '+p.county+'</div></td>'
    +'<td><span class="ldp-pill '+(occupied ? 'high' : 'low')+'"><span class="ldp-dot2"></span>'+(occupied ? 'Occupied' : 'Vacant')+'</span></td>'
    +'<td>KES '+Number(p.price).toLocaleString()+'</td>'
    +'<td><span class="ldp-pill '+(p.status==='live'?'high':'mid')+'">'+st+'</span></td>'
    +'<td>'+verifyCell+' '+ldpUnitActions(p)+'</td>'
  +'</tr>';
}

// A building heading row followed by one row per unit-type listing it
// contains. Occupancy here is real headcount against capacity ("2 of 5
// occupied"), not the standalone row's occupied/vacant boolean -- capacity
// is a soft signal (see the plan), so going over it is shown plainly
// rather than clamped or flagged as an error.
function ldpRenderBuildingRows(building, units) {
  var loc = building ? (building.area || building.town) + ', ' + building.county : '';
  var title = building ? building.title : 'Building';
  // Only real, loaded buildings (not the building:null fallback case) get the
  // add-unit-type action -- there's no property id to add against otherwise.
  var addUnitBtn = building && building.status !== 'archived'
    ? '<span class="ldp-card-act" onclick="ldpAddUnitType('+Number(building.id)+')">+ Add Unit Type</span>'
      + (building.status === 'draft' && !units.length ? ' <button class="ldp-btn-outline" type="button" onclick="ldpListSavedProperty('+Number(building.id)+')">List on Platform</button>' : '')
    : '';
  var editBtn = building && building.status !== 'archived'
    ? '<span class="ldp-card-act" onclick="ldpEditProperty('+Number(building.id)+')">✏️ Edit</span>'
    : '';
  var archiveBtn = building
    ? (building.status === 'archived'
      ? '<button class="ldp-btn-outline" type="button" onclick="ldpChangePropertyStatus('+Number(building.id)+',\'restore\')">Restore</button>'
      : '<button class="ldp-btn-outline" type="button" onclick="ldpChangePropertyStatus('+Number(building.id)+',\'archive\')">Archive</button>')
    : '';
  var buildingStatus = building
    ? '<span class="ldp-pill '+(building.status==='live'?'high':'mid')+'">'+(building.status==='draft'?'Saved privately':building.status==='live'?'Active':building.status==='pending'?'Pending Review':building.status==='archived'?'Archived':escapeHtml(building.status))+'</span>'
    : '';
  var heading = '<tr style="background:var(--sur2);"><td colspan="5"><div style="display:flex;justify-content:space-between;align-items:center;"><div><div class="ldp-prop-name">🏢 '+escapeHtml(title)+'</div><div class="ldp-prop-loc">📍 '+escapeHtml(loc)+'</div></div><div style="display:flex;align-items:center;gap:10px;">'+buildingStatus+editBtn+' '+addUnitBtn+' '+archiveBtn+'</div></div></td></tr>';
  var rows = units.length ? units.map(function(p) {
    var occupiedCount = LDP_TENANTS.filter(function(t) { return t.listing_id === p.id && t.status === 'active'; }).length;
    var capacity = p.unit_count || 1;
    var st = ldpUnitStatus(p.status);
    var fillPill = occupiedCount >= capacity ? 'high' : occupiedCount > 0 ? 'mid' : 'low';
    return '<tr>'
      +'<td style="padding-left:28px;"><div class="ldp-prop-name">'+escapeHtml(p.unit_type || p.title)+'</div></td>'
      +'<td><span class="ldp-pill '+fillPill+'"><span class="ldp-dot2"></span>'+occupiedCount+' of '+capacity+' occupied</span></td>'
      +'<td>KES '+Number(p.price).toLocaleString()+'</td>'
      +'<td><span class="ldp-pill '+(p.status==='live'?'high':'mid')+'">'+st+'</span></td>'
      +'<td>'+ldpUnitActions(p)+'</td>'
    +'</tr>';
  }).join('') : '<tr><td style="padding-left:28px;color:var(--stone);">No listing details yet</td><td>—</td><td>—</td><td>—</td><td>—</td></tr>';
  return heading + rows;
}

// ── Render: Message threads ───────────────────────────────────
// Group by counterpart and listing so one contact can have distinct threads
// for separate properties.
function ldpThreads() {
  var myId = window.currentUser && window.currentUser.id;
  var byContact = {};
  LDP_MESSAGES.forEach(function(m) {
    var contactId = Number(m.sender_id) === myId ? Number(m.recipient_id) : Number(m.sender_id);
    var listingId = m.listing_id == null ? null : Number(m.listing_id);
    var key = (listingId || 0) + ':' + contactId;
    if (!byContact[key]) byContact[key] = { contactId: contactId, listingId: listingId, msgs: [] };
    byContact[key].msgs.push(m);
  });
  return Object.keys(byContact).map(function(key) {
    var thread = byContact[key];
    var msgs = thread.msgs.sort(function(a, b) { return new Date(a.created_at) - new Date(b.created_at); });
    var last = msgs[msgs.length - 1];
    var unread = msgs.some(function(m) { return !m.read && Number(m.recipient_id) === myId; });
    return { key: key, contactId: thread.contactId, listingId: thread.listingId, msgs: msgs, last: last, unread: unread };
  }).sort(function(a, b) { return new Date(b.last.created_at) - new Date(a.last.created_at); });
}
function ldpRenderMsgThreads() {
  var el = document.getElementById('ldp-msg-threads'); if (!el) return;
  var threads = ldpThreads();
  if (!threads.length) {
    el.innerHTML = '<div style="padding:24px;text-align:center;color:#8B8880;font-size:13px;">No messages yet.</div>';
    return;
  }
  el.innerHTML = threads.map(function(t) {
    var time = new Date(t.last.created_at).toLocaleDateString('en-KE', { month: 'short', day: 'numeric' });
    var active = t.key === _ldpActiveMsgThread;
    return '<div onclick="ldpOpenThread('+t.contactId+','+(t.listingId || 'null')+')" style="padding:12px 14px;border-bottom:1px solid var(--bdr);cursor:pointer;display:flex;gap:9px;align-items:center;background:'+(active?'var(--sur2)':'var(--sur)')+';">'
      +'<div style="width:34px;height:34px;border-radius:50%;background:#C8A84B;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:12px;color:#0F0E0A;flex-shrink:0;">#'+t.contactId+'</div>'
      +'<div style="flex:1;min-width:0;">'
        +'<div style="display:flex;justify-content:space-between;margin-bottom:2px;">'
          +'<span style="font-size:12.5px;font-weight:'+(t.unread?'600':'400')+';color:var(--dark);">Contact #'+t.contactId+(t.last.listing_title?' · '+escapeHtml(t.last.listing_title):'')+'</span>'
          +(t.unread?'<span style="width:7px;height:7px;border-radius:50%;background:var(--gold);flex-shrink:0;margin-top:5px;"></span>':'<span style="font-size:10px;color:var(--stone);">'+time+'</span>')
        +'</div>'
        +'<div style="font-size:11.5px;color:var(--stone);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">'+escapeHtml(t.last.body)+'</div>'
      +'</div>'
    +'</div>';
  }).join('');
  // Only auto-select on the very first render -- ldpOpenThread() itself
  // calls back into this function to refresh the list's read/unread state,
  // and this call unconditionally re-opening a thread every time created an
  // infinite mutual-recursion loop (ldpOpenThread -> ldpRenderMsgThreads ->
  // ldpOpenThread -> ...) that crashed the tab the moment any thread was
  // opened -- a real, pre-existing bug this specific test finally surfaced.
  if (!_ldpActiveMsgThread) ldpOpenThread(threads[0].contactId, threads[0].listingId, false);
}

// Below 700px (see main.css), the thread list and the active conversation
// take turns filling the whole width -- same fix as the main My Messages
// page. userInitiated defaults true (a real tap on a thread) so the
// inline thread actions switch to the conversation view; the initial
// auto-load call above passes false so mobile visitors first see the list.
export function ldpCloseMobileThread(){
  var grid = document.getElementById('ldp-msg-grid');
  if (grid) grid.classList.remove('conversation-active');
}

export function ldpOpenThread(contactId, listingId, userInitiated) {
  _ldpActiveMsgThread = (listingId || 0) + ':' + contactId;
  var myId = window.currentUser && window.currentUser.id;
  var thread = ldpThreads().find(function(t) { return t.key === _ldpActiveMsgThread; });
  var body = document.getElementById('ldp-msg-body'); if (!body || !thread) return;
  if (userInitiated !== false) {
    var grid = document.getElementById('ldp-msg-grid');
    if (grid) grid.classList.add('conversation-active');
  }
  body.style.alignItems = 'flex-start';
  body.style.padding = '16px';
  body.innerHTML = thread.msgs.map(function(m) {
    var isMe = m.sender_id === myId;
    var time = new Date(m.created_at).toLocaleString('en-KE', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    return '<div style="display:flex;'+(isMe?'justify-content:flex-end':'justify-content:flex-start')+';margin-bottom:10px;">'
      +'<div style="max-width:75%;background:'+(isMe?'rgba(212,175,55,.14)':'#252420')+';border-radius:10px;padding:10px 13px;font-size:12.5px;line-height:1.55;color:'+(isMe?'var(--gold)':'#E8E5DF')+';">'
        +'<div>'+escapeHtml(m.body)+'</div>'
        +'<div style="font-size:10px;color:#8B8880;margin-top:4px;text-align:'+(isMe?'right':'left')+';">'+time+'</div>'
      +'</div>'
    +'</div>';
  }).join('');
  body.scrollTop = body.scrollHeight;

  // Mark unread messages from this contact as read
  thread.msgs.filter(function(m) { return !m.read && Number(m.recipient_id) === myId; }).forEach(function(m) {
    fetch('/api/messages/'+m.id+'/read', { method: 'PATCH', headers: crmAuthHeaders() })
      .catch(function(err) { console.error('Failed to mark landlord message as read:', err); });
    m.read = true;
  });
  ldpRenderMsgThreads();
}

export async function ldpSendMsg() {
  var inp = document.getElementById('ldp-msg-input'); if (!inp || !inp.value.trim()) return;
  var text = inp.value.trim();
  if (!_ldpActiveMsgThread) return;
  var thread = ldpThreads().find(function(t) { return t.key === _ldpActiveMsgThread; });
  if (!thread) return;
  try {
    const res = await fetch('/api/messages', {
      method: 'POST', headers: crmAuthHeaders(),
      body: JSON.stringify({ recipient_id: thread.contactId, listing_id: thread.listingId, body: text }),
    });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Failed to send'); return; }
    inp.value = '';
    LDP_MESSAGES.push({
      id: data.id, sender_id: window.currentUser.id, recipient_id: thread.contactId,
      listing_id: thread.listingId, listing_title: thread.last.listing_title,
      sender_name: window.currentUser.name, body: text, read: true, created_at: new Date().toISOString(),
    });
    ldpOpenThread(thread.contactId, thread.listingId);
  } catch (err) { console.error(err); ldpToast('Unable to send — check your connection'); }
}

// ── Session-lifecycle reset, called from app.js ──────────────────────────
// See this file's header comment for why app.js's resetSessionScopedCaches()
// stays in app.js but delegates the landlord-portal half of its job here.
export function resetLandlordPortalCaches(){
  LDP_TENANTS = []; LDP_DOCS = []; LDP_RENT = []; LDP_MAINTENANCE = []; LDP_PROPERTIES = []; LDP_BUILDINGS = [];
  LDP_OVERVIEW = { total_properties: 0, total_units: 0, occupied_units: 0, monthly_income: 0, outstanding: 0, income_trend: [] };
  LDP_MESSAGES = []; LDP_LOADED = false;
  // Code-review fix (WI-22): this function already cleared the *data* caches
  // above, but left five more pieces of session-scoped state untouched --
  // a real leak class, same shape as the tenant/rent leak this function
  // exists to prevent (see this file's header comment), just not caught the
  // first time because it's a different set of variables. Concretely proven
  // for _ldpActiveMsgThread: without this reset, landlord B signing in after
  // landlord A on the same tab sees A's real message-thread text still
  // painted in #ldp-msg-body until B happens to click a different thread,
  // because ldpRenderMsgThreads()'s auto-open-first-thread guard
  // (`if (!_ldpActiveMsgThread) ...`) stays falsy from A's stale value.
  // LDP_INCOME_STATEMENT is the same shape of risk with real financial data.
  LDP_ACTIVITY = []; LDP_NOTIF_PREFS = null; LDP_INCOME_STATEMENT = null; LDP_PAYBILL_ACCOUNT = null;
  LDP_PAYBILL_RECEIPTS = []; LDP_PAYBILL_REVIEW = []; LDP_SEARCH_FILTER = ''; LDP_VACANT_ONLY_FILTER = false;
  _ldpActiveMsgThread = null;
  if (_ldpMessageSocket) {
    _ldpMessageSocket.off('message:new', ldpHandleRealtimeMessages);
    _ldpMessageSocket.off('connect', ldpHandleRealtimeMessages);
  }
  _ldpMessageSocket = null;
}

// ── AI-assistant bridge, called from app.js's getAIReplyFull() ──────────
// See this file's header comment. One function, not five separate getters,
// since app.js only ever needs the whole snapshot at once, at the moment a
// chat message is actually sent.
export function getLandlordAIContext(){
  return {
    tenants: LDP_TENANTS,
    rent: LDP_RENT,
    maintenance: LDP_MAINTENANCE,
    properties: LDP_PROPERTIES,
    overview: LDP_OVERVIEW,
    propTitle: ldpPropTitle,
  };
}
