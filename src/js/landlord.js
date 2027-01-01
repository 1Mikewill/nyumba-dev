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
// closeLandlordPortal()), crmAuthHeaders,
// getPropertyCache (REAL_PROPERTIES_CACHE stays owned by app.js -- see
// listings.js's own header comment for why -- reached the same way
// listings.js already does), loadNotifications, renderNotifList,
// unlockBodyScroll, and closePortalSidebar all come from ui-primitives.js.
// Phone numbers go through landlord-portal.js's tenantPhoneDigits(), which
// wraps ui-primitives.js's normalizeKenyanPhone().

import { hasTour } from '../../shared/property-tour.js';
import { ldpLoadBankNotices } from './landlord-bank-notices.js';
import { avatarHtml } from './rendering.js';
import {
  T, navigate, crmAuthHeaders, getPropertyCache,
  loadNotifications, renderNotifList, unlockBodyScroll, closePortalSidebar,
  timeAgo, balanceLoadFailed,
} from './ui-primitives.js';
import { escapeHtml } from './rendering.js';
import { startStkPayment } from './booking-payment.js';
import { downloadCsv } from './download.js';
import {
  subscriptionBanner, topbarFor, tenantPhoneDigits, whatsappLink, smsLink, channelSummary,
  sendOutcome, bulkOutcome, shortAgo, tenantBalance, lastReminderFor, tenantThreadList,
  tenantMessageTemplates, broadcastTemplates, occupancyFigures,
} from './landlord-portal.js';
import { paybillStatus, paymentReason, paymentStatus } from './rent-wording.js';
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
// GET /api/landlord/tenant-messages: tenant conversations, which channels
// each tenant can be reached on, linked OMARI accounts, reminder settings.
var LDP_TENANT_MSGS_EMPTY = function() { return { messages: [], contacts: [], links: [], settings: { auto_remind: false } }; };
var LDP_TENANT_MSGS = LDP_TENANT_MSGS_EMPTY();
var LDP_MSG_TAB = null; // 'tenants' | 'inquiries'; null until the first render picks one
var _ldpActiveTenantId = null;
var _ldpBroadcastOpen = false;
var _ldpBroadcastScope = 'all';
var _ldpBroadcastResult = null;
var _ldpCompose = { kind: 'message', preview: null }; // kind: 'message' | 'rent_reminder'
var _ldpEmailEditTenant = null;

async function ldpRefreshTenantMessages() {
  const res = await fetch('/api/landlord/tenant-messages', { headers: crmAuthHeaders() });
  if (!res.ok) throw new Error('Tenant messages request failed (' + res.status + ')');
  LDP_TENANT_MSGS = await res.json();
}

async function ldpRefreshMessages() {
  const res = await fetch('/api/messages', { headers: crmAuthHeaders() });
  if (!res.ok) throw new Error('Inbox request failed (' + res.status + ')');
  LDP_MESSAGES = await res.json();
  await ldpRefreshTenantMessages().catch(function(err) { console.error('Failed to refresh tenant messages:', err); });
  const activeThread = ldpThreads().find(function(t) { return t.key === _ldpActiveMsgThread; });
  ldpRenderMsgThreads();
  if (activeThread) ldpOpenThread(activeThread.contactId, activeThread.listingId, false);
  else if (_ldpActiveTenantId && !_ldpBroadcastOpen) {
    ldpRenderTenantConversation();
    ldpMarkTenantRepliesRead(_ldpActiveTenantId);
    ldpUpdateMsgCounts();
  }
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
    const [overviewRes, tenantsRes, rentRes, maintRes, docsRes, propsRes, buildingsRes, msgsRes, activityRes, prefsRes, tenantMsgsRes] = await Promise.all([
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
      fetch('/api/landlord/tenant-messages', { headers: crmAuthHeaders() }),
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
    LDP_TENANT_MSGS = tenantMsgsRes.ok ? await tenantMsgsRes.json() : LDP_TENANT_MSGS_EMPTY();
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
  ldpLoadBankNotices();
  ldpRenderOccChart();
  ldpRenderTenants();
  ldpRenderRentFull();
  ldpRenderMaintFull();
  ldpRenderAnalytics();
  ldpRenderDocs();
  ldpRenderProperties();
  ldpRenderMsgThreads();
  ldpRefreshOpenConversation();
  ldpRenderReminderSettings();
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
    if (state) state.textContent = 'Your payment details can’t load right now. Please try again shortly.';
  }
  ldpRenderRentFull();
}

function ldpShow(id, visible) {
  var el = document.getElementById(id);
  if (el) el.style.display = visible ? '' : 'none';
}

function ldpRenderPaybill() {
  var account = LDP_PAYBILL_ACCOUNT;
  var status = paybillStatus(account);
  var state = document.getElementById('ldp-paybill-state');
  var auto = document.getElementById('ldp-paybill-auto-allocate');
  var help = document.getElementById('ldp-paybill-registration-help');
  if (state) {
    state.innerHTML = '<span class="ldp-pill '+status.tone+'"><span class="ldp-dot2"></span>'+escapeHtml(status.label)+'</span>'
      + (account ? ' <span style="margin-left:8px;">Paybill '+escapeHtml(account.shortcode)+'</span>' : '');
  }
  if (help) {
    help.textContent = status.detail;
    if (status.canRetry) {
      help.innerHTML += ' <button class="ldp-btn-outline" onclick="ldpRegisterPaybill()">Try again</button>';
    }
  }
  if (auto) {
    auto.checked = !!account?.auto_allocate_enabled;
    auto.disabled = !account || account.verification_state !== 'verified';
  }
  ldpShow('ldp-paybill-setup', status.showSetup);
  ldpShow('ldp-paybill-auto-wrap', account?.verification_state === 'verified');
  ldpShow('ldp-paybill-payments-card', !!account || LDP_PAYBILL_RECEIPTS.length > 0);
  ldpShow('ldp-paybill-review-card', LDP_PAYBILL_REVIEW.length > 0);
  ldpRenderPaybillReceipts();
  ldpRenderPaybillReview();
}

// Exported (and put on window in app.js) because the receipts filter's
// inline onchange calls it by name; it used to be module-private, so changing
// the filter threw "ldpRenderPaybillReceipts is not defined" and did nothing.
export function ldpRenderPaybillReceipts() {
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
    body.innerHTML = '<tr><td colspan="6" style="text-align:center;color:var(--stone);">No payments to show yet.</td></tr>';
    return;
  }
  body.innerHTML = receipts.map(function(row) {
    var date = new Date(row.trans_time || row.created_at).toLocaleString('en-KE');
    var status = paymentStatus(row);
    return '<tr><td data-label="Date">'+escapeHtml(date)+'</td>'
      +'<td data-label="Amount">KES '+Number(row.amount).toLocaleString()+'</td>'
      +'<td data-label="Status"><span class="ldp-pill '+status.tone+'">'+escapeHtml(status.label)+'</span></td>'
      +'<td data-label="Code typed">'+escapeHtml(row.bill_ref_raw||'—')+'</td>'
      +'<td data-label="Paid from">'+escapeHtml(row.phone_masked||'—')+'</td>'
      +'<td data-label="Payment reference">'+escapeHtml(ldpReceiptReference(row.receipt_number))+'</td></tr>';
  }).join('');
}

// A bank payment's reference is stored with a prefix that means nothing to a landlord.
function ldpReceiptReference(number) {
  return String(number || '').replace(/^(?:EQ|KCB)-\d+-/, '');
}

function ldpRenderPaybillReview() {
  var el = document.getElementById('ldp-paybill-review');
  if (!el) return;
  el.innerHTML = LDP_PAYBILL_REVIEW.map(function(receipt) {
    var controls = receipt.verification_state !== 'verified'
      ? ''
      : '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;">'
        +'<select class="fi" style="flex:1 1 220px;min-width:0;" id="ldp-paybill-invoice-'+receipt.id+'" aria-label="Which rent"><option value="">Which rent?</option>'
        +LDP_RENT.filter(function(rent) { return Number(rent.remaining_balance) > 0; }).map(function(rent) {
          return '<option value="'+rent.id+'">'+escapeHtml(rent.tenant_name+' · '+rent.period+' · '+rent.payment_reference+' · owes KES '+Number(rent.remaining_balance).toLocaleString())+'</option>';
        }).join('')
        +'</select><input class="fi" style="width:130px;" id="ldp-paybill-amount-'+receipt.id+'" type="number" min="0.01" max="'+Number(receipt.unallocated_amount)+'" step="0.01" value="'+Number(receipt.unallocated_amount)+'" aria-label="Amount">'
        +'<button class="ldp-btn-outline" onclick="ldpPaybillAllocate('+receipt.id+')">Match to rent</button></div>';
    return '<div style="padding:12px 0;border-bottom:1px solid var(--bdr);">'
      +'<strong>KES '+Number(receipt.amount).toLocaleString()+'</strong> · '+escapeHtml(ldpReceiptReference(receipt.receipt_number))
      +(receipt.bill_ref_raw ? ' · code typed: '+escapeHtml(receipt.bill_ref_raw) : ' · no code typed')
      +'<div style="font-size:12px;color:var(--stone);margin-top:4px;">'+escapeHtml(paymentReason(receipt))+'</div>'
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
    ldpToast('Paybill saved: '+paybillStatus(data.account).label);
  } catch (err) {
    console.error('Failed to save Paybill account');
    ldpToast('Unable to connect Paybill — check your connection');
  }
}

export async function ldpRegisterPaybill() {
  try {
    const res = await fetch('/api/landlord/mpesa/account/register', { method: 'POST', headers: crmAuthHeaders(), body: '{}' });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'That did not work'); await ldpLoadPaybill(); return; }
    await ldpLoadPaybill();
    ldpToast('Paybill connection updated');
  } catch (err) {
    console.error('Failed to register Paybill callback');
    ldpToast('Unable to try again — check your connection');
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
    ldpToast(enabled ? 'Automatic matching is on' : 'Automatic matching is off');
  } catch (err) {
    console.error('Failed to update Paybill auto-allocation:', err.message);
    ldpToast(err.message);
    await ldpLoadPaybill();
  }
}

export async function ldpPaybillAllocate(receiptId) {
  var rentId = document.getElementById('ldp-paybill-invoice-'+receiptId)?.value;
  var amount = Number(document.getElementById('ldp-paybill-amount-'+receiptId)?.value);
  if (!rentId || !Number.isFinite(amount) || amount <= 0) { ldpToast('Choose which rent, and enter an amount'); return; }
  if (!confirm('Match KES '+amount.toLocaleString()+' of this payment to the rent you chose?')) return;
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
    ldpToast('Payment matched to rent ✓');
  } catch (err) {
    console.error('Failed to allocate Paybill receipt');
    ldpToast('Unable to match the payment — check your connection');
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
  // "Inbox · 2 unread" for everyone. Now counts tenant threads too.
  ldpUpdateMsgCounts();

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

  set('ldp-an-occupancy', occupancyFigures(o).pct + '%');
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
    }).join('') || '<tr><td colspan="4" style="text-align:center;color:var(--d-grey,#8B8880);padding:16px;">No properties yet</td></tr>';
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
    }).join('') : '<div style="text-align:center;padding:16px;color:var(--d-grey,#8B8880);font-size:12.5px;">No rent charges yet</div>';
  }

  var maintSummary = document.getElementById('ldp-maint-summary');
  if (maintSummary) {
    var mtop5 = LDP_MAINTENANCE.slice(0, 5);
    maintSummary.innerHTML = mtop5.length ? mtop5.map(function(item) {
      var badge = item.status === 'completed' || item.status === 'done' ? 'done' : item.status === 'new' ? 'new' : 'prog';
      return '<div class="ldp-maint-item"><div class="ldp-maint-bar '+(item.priority||'medium')+'"></div>'
        + '<div style="flex:1"><div class="ldp-maint-title">'+item.title+'</div><div class="ldp-maint-meta">'+ldpPropTitle(item.listing_id)+'</div></div>'
        + '<span class="ldp-maint-badge '+badge+'">'+(badge==='done'?'Done':badge==='new'?'New':'In Progress')+'</span></div>';
    }).join('') : '<div style="text-align:center;padding:16px;color:var(--d-grey,#8B8880);font-size:12.5px;">No maintenance requests</div>';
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
      + LDP_TENANTS.map(function(t) { return '<option value="'+t.id+'" data-listing="'+t.listing_id+'">'+escapeHtml(t.name)+'</option>'; }).join('');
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
    unreadMessages: ldpUnreadCount(),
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
  if (viewId === 'ldp-messages-v') ldpRefreshOpenConversation();
  window.viewChanged?.();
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
  tenant_message_sent: '💬', tenant_broadcast: '📣', rent_reminder_sent: '🔔', rent_reminders_bulk: '🔔',
  rent_reminders_auto: '🔔', reminder_settings_changed: '⚙️', document_broadcast: '📄',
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
  tenant_message_sent: function(p) { return 'Messaged ' + (p.name || 'a tenant'); },
  tenant_broadcast: function(p) {
    return 'Messaged ' + (p.reached || 0) + ' tenant' + (p.reached === 1 ? '' : 's') + (p.scope === 'listing' ? ' at one property' : '');
  },
  rent_reminder_sent: function(p) {
    return 'Sent ' + (p.name || 'a tenant') + ' a rent reminder' + (p.amount_due ? ' (KES ' + Number(p.amount_due).toLocaleString() + ')' : '');
  },
  rent_reminders_bulk: function(p) { return 'Reminded ' + (p.reminded || 0) + ' tenant' + (p.reminded === 1 ? '' : 's') + ' about unpaid rent'; },
  rent_reminders_auto: function(p) { return 'Automatic rent reminders sent to ' + (p.reminded || 0) + ' tenant' + (p.reminded === 1 ? '' : 's'); },
  reminder_settings_changed: function(p) { return 'Automatic rent reminders turned ' + (p.auto_remind ? 'on' : 'off'); },
  document_broadcast: function(p) { return 'Shared ' + (p.filename || 'a document') + ' with tenants'; },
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
// No historical occupancy is tracked, so this shows the current snapshot.
// 2026-12-21: it divided tenants by properties, not units, so one tenant in
// a 10-unit building read 100%. Now units let over total units, the same
// figures as the Occupied Units tile.
function ldpRenderOccChart() {
  var el = document.getElementById('ldp-occ-chart'); if (!el) return;
  var f = occupancyFigures(LDP_OVERVIEW);
  el.innerHTML = '<div style="text-align:center;padding:12px 0;">'
    + '<div style="font-family:\'Playfair Display\',serif;font-size:32px;font-weight:700;color:var(--gold);">' + f.pct + '%</div>'
    + '<div style="font-size:12px;color:var(--d-grey,#8B8880);margin-top:4px;">' + f.occupied + ' of ' + f.total + ' unit' + (f.total === 1 ? '' : 's') + ' let · ' + f.vacant + ' vacant</div>'
    + '<div style="height:8px;border-radius:4px;background:rgba(212,175,55,.2);margin-top:12px;overflow:hidden;"><div style="height:100%;width:' + f.pct + '%;background:var(--gold);"></div></div>'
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
    el.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:40px;color:var(--d-grey,#8B8880);font-size:13px;">No tenants yet. Add your first tenant to a property.</div>';
    return;
  }
  if (!list.length) {
    el.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:40px;color:var(--d-grey,#8B8880);font-size:13px;">No tenants match "'+LDP_SEARCH_FILTER+'".</div>';
    return;
  }
  var statusColor = { paid: 'var(--d-green,#27AE60)', partial: 'var(--d-amber,#D19A20)', pending: 'var(--d-amber,#E67E22)', overdue: 'var(--d-red,#C0392B)' };
  var statusLabel = { paid: 'Paid', partial: 'Partial', pending: 'Pending', overdue: 'Overdue' };
  el.innerHTML = list.map(function(t) {
    var rent = ldpTenantRentStatus(t.id);
    var rs = rent ? (rent.display_status || rent.status) : null;
    var waDigits = tenantPhoneDigits(t.phone);
    var current = t.status === 'active' || t.status === 'notice';
    var owes = current ? tenantBalance(LDP_RENT, t.id).total : 0;
    return '<div class="ldp-tenant-card">'
      +'<div class="ldp-tenant-av" style="background:#C8A84B">'+escapeHtml(ldpTenantInitials(t.name))+'</div>'
      +'<div style="flex:1;min-width:0;">'
        +'<div class="ldp-tenant-name">'+escapeHtml(t.name)+'</div>'
        +'<div class="ldp-tenant-unit">'+escapeHtml(ldpPropTitle(t.listing_id)+(t.unit_label ? ' · '+t.unit_label : ''))+'</div>'
        +'<div class="ldp-tenant-row">Rent: <span>KES '+Number(t.monthly_rent).toLocaleString()+'</span></div>'
        +'<div class="ldp-tenant-row" style="margin-top:2px;">Lease: <span>'+escapeHtml(String(t.lease_start || '—'))+' – '+escapeHtml(String(t.lease_end || 'ongoing'))+'</span></div>'
        +'<div class="ldp-tenant-row" style="margin-top:2px;">Email: <span>'+(t.email ? escapeHtml(t.email) : 'none on file')+'</span></div>'
        +(current ? '<div class="ldp-tenant-row" style="margin-top:2px;">Payment code: <span>'+escapeHtml(t.rent_code || 'not set')+'</span> <button class="ldp-link-btn" onclick="event.stopPropagation();ldpEditRentCode('+t.id+')">'+(t.rent_code ? 'Change' : 'Set')+'</button></div>' : '')
        +'<div style="display:flex;gap:6px;margin-top:7px;flex-wrap:wrap;align-items:center;">'
          +(rs ? '<span style="font-size:10.5px;font-weight:600;padding:2px 9px;border-radius:20px;background:color-mix(in srgb,'+statusColor[rs]+' 12%,transparent);color:'+statusColor[rs]+'">'+statusLabel[rs]+'</span>' : '<span style="font-size:10.5px;color:var(--d-grey,#8B8880);">No charge this period</span>')
          +(current ? '<button class="ldp-remind-btn" onclick="event.stopPropagation();ldpMessageTenant('+t.id+')">💬 Message</button>' : '')
          +(owes > 0 ? '<button class="ldp-remind-btn" onclick="event.stopPropagation();ldpRemindTenant('+t.id+')">🔔 Remind</button>' : '')
          +(current && t.rent_code && ldpRegisteredPaybill() ? '<button class="ldp-remind-btn" onclick="event.stopPropagation();ldpSendPaymentInstructions('+t.id+')">📲 Payment instructions</button>' : '')
          +(waDigits ? '<button class="ldp-wa-btn" onclick="event.stopPropagation();window.open(\'https://wa.me/'+waDigits+'\',\'_blank\')">WhatsApp</button>' : '')
        +'</div>'
      +'</div>'
    +'</div>';
  }).join('');
}

// The tenant's permanent code, or the single month's number when none is set.
function ldpPayCode(rent) {
  var tenant = LDP_TENANTS.find(function(t) { return t.id === rent.tenant_id; });
  return (tenant && tenant.status !== 'ended' && tenant.rent_code) || rent.payment_reference;
}

export async function ldpSubmitTenant() {
  var listing_id = document.getElementById('ldp-nt-listing')?.value;
  var name = document.getElementById('ldp-nt-name')?.value.trim();
  var phone = document.getElementById('ldp-nt-phone')?.value.trim();
  var email = document.getElementById('ldp-nt-email')?.value.trim() || null;
  var unit_label = document.getElementById('ldp-nt-unit')?.value.trim();
  var rent_code = document.getElementById('ldp-nt-code')?.value.trim() || null;
  var monthly_rent = Number(document.getElementById('ldp-nt-rent')?.value);
  var lease_start = document.getElementById('ldp-nt-lease-start')?.value || null;
  if (!listing_id || !name || !phone || !monthly_rent) { ldpToast('Property, name, phone and rent are required'); return; }
  try {
    const res = await fetch('/api/landlord/tenants', {
      method: 'POST', headers: crmAuthHeaders(),
      body: JSON.stringify({ listing_id, name, phone, email, unit_label, rent_code, monthly_rent, lease_start }),
    });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Failed to add tenant'); return; }
    ldpToast(data.rent_code ? 'Tenant added ✓ Payment code: ' + data.rent_code : 'Tenant added ✓ Set their payment code on the tenant card.');
    document.getElementById('ldp-tenant-form').style.display = 'none';
    ['ldp-nt-name', 'ldp-nt-phone', 'ldp-nt-email', 'ldp-nt-unit', 'ldp-nt-code', 'ldp-nt-rent', 'ldp-nt-lease-start'].forEach(function(id) {
      var input = document.getElementById(id); if (input) input.value = '';
    });
    await ldpLoadAll(true);
    ldpRenderTenants();
    ldpRenderMsgThreads();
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
    el.innerHTML = '<div style="text-align:center;padding:40px;color:var(--d-grey,#8B8880);font-size:13px;">No rent charges yet. Generate this month\'s rent from the button above.</div>';
    return;
  }
  el.innerHTML = LDP_RENT.map(function(p) {
    var d = p.due_date ? new Date(p.due_date) : null;
    var day = d ? String(d.getDate()).padStart(2, '0') : '—';
    var mon = d ? d.toLocaleDateString('en-KE', { month: 'short' }) : '';
    var displayStatus = p.display_status || (p.status === 'pending' && d && d < new Date() ? 'overdue' : p.status);
    var settled = displayStatus === 'paid';
    var due = Number(p.remaining_balance ?? p.amount);
    var reminded = settled ? null : lastReminderFor(LDP_TENANT_MSGS.messages, p.id);
    var tenantIsCurrent = LDP_TENANTS.some(function(t) { return t.id === p.tenant_id && (t.status === 'active' || t.status === 'notice'); });
    return '<div class="ldp-pay-item">'
      +'<div class="ldp-pay-date"><div class="ldp-pay-day">'+day+'</div><div class="ldp-pay-month">'+mon+'</div></div>'
      +'<div class="ldp-pay-info"><div class="ldp-pay-tenant">'+escapeHtml(p.tenant_name || '')+'</div><div class="ldp-pay-prop">'+escapeHtml((p.unit_label||'')+' · '+p.period)+'</div></div>'
      +'<span class="ldp-pay-status '+(displayStatus==='pending'?'due':displayStatus)+'">'+(displayStatus==='paid'?'Paid':displayStatus==='partial'?'Partial':displayStatus==='overdue'?'Overdue':'Due')+'</span>'
      +(!settled&&!Number(p.allocated_amount)&&!['registered','registering'].includes(LDP_PAYBILL_ACCOUNT?.registration_status)?'<button class="ldp-remind-btn" style="margin-right:6px;" onclick="ldpCollectRentMpesa('+p.id+')">📲 Collect via M-Pesa</button>':'')
      +(!settled&&!Number(p.allocated_amount)?'<button class="ldp-remind-btn" onclick="ldpMarkRentPaid('+p.id+')">✓ Mark Paid</button>':'')
      +(!settled&&tenantIsCurrent?'<button class="ldp-remind-btn" style="margin-left:6px;" onclick="ldpRemindTenant('+p.tenant_id+')">🔔 Remind</button>':'')
      +'<div class="ldp-pay-amt">KES '+due.toLocaleString()+' due'
      +(ldpPayCode(p)?'<div style="font-size:10px;color:var(--stone);">Payment code: '+escapeHtml(ldpPayCode(p))+'</div>':'')
      +(reminded?'<div style="font-size:10px;color:var(--stone);">Reminded '+escapeHtml(shortAgo(reminded))+'</div>':'')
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
    if (!res.ok) { balanceLoadFailed(['ldp-balance-available', 'ldp-balance-pending']); return; }
    const bal = await res.json();
    const set = (id, v) => { const el = document.getElementById(id); if (el) { el.textContent = 'KES ' + Number(v).toLocaleString(); el.title = ''; } };
    set('ldp-balance-available', bal.available);
    set('ldp-balance-pending', bal.pending);
  } catch (err) {
    console.error('Failed to load balance:', err);
    balanceLoadFailed(['ldp-balance-available', 'ldp-balance-pending']);
  }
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
      + '<div style="flex:1"><div style="font-size:13.5px;font-weight:600;color:var(--text);">Plan status unavailable</div>'
      + '<div style="font-size:12px;color:var(--stone);margin-top:2px;">Couldn\'t reach the server to check your plan. Rent collection is unaffected.</div></div>';
    return;
  }
  // Opens My Plan itself (it used to open Settings, where the plan isn't).
  const gotoSettings = 'ldpNav(document.getElementById(\'ldp-nav-plan\'),\'ldp-plan\')';
  const muted = s.tone === 'due' ? ' style="background:#E9C46A;color:#3a2c00;"' : s.tone === 'ok' ? '' : ' style="background:var(--f-green,#2A9D8F);color:#fff;"';
  el.style.display = '';
  el.innerHTML = '<div class="ldp-sub-badge"' + muted + '>' + escapeHtml(s.badge) + '</div>'
    + '<div style="flex:1">'
      + '<div style="font-size:13.5px;font-weight:600;color:var(--text);">' + escapeHtml(s.title) + '</div>'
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
    el.innerHTML = '<div style="text-align:center;padding:40px;color:var(--d-grey,#8B8880);font-size:13px;">No maintenance requests yet.</div>';
    return;
  }
  var validPriority = ['urgent', 'high', 'medium', 'low'];
  el.innerHTML = LDP_MAINTENANCE.map(function(item) {
    var priority = validPriority.includes(item.priority) ? item.priority : 'medium';
    var badge = item.status === 'completed' || item.status === 'done' ? 'done' : item.status === 'new' ? 'new' : 'prog';
    var badgeLabel = badge === 'done' ? 'Done' : badge === 'new' ? 'New' : 'In Progress';
    var when = item.created_at ? new Date(item.created_at).toLocaleDateString('en-KE', { month: 'short', day: 'numeric' }) : '';
    var job = ldpRepairJobStatus(item);
    var providerLabel = item.provider_name || (item.booking && item.booking.provider_name) || item.assigned_to || '';
    var actions = '';
    if (badge !== 'done') {
      if (job && job.open) {
        actions = '<button class="ldp-remind-btn" style="background:var(--gold);color:#0F0E0A;border:none;" onclick="ldpOpenRepairBooking()">' + escapeHtml(job.action) + ' →</button>';
      } else {
        actions = '<button class="ldp-remind-btn" style="background:var(--gold);color:#0F0E0A;border:none;" onclick="ldpFindRepairProvider(' + Number(item.id) + ')">🔧 Find &amp; book a provider →</button>'
          + '<button class="ldp-remind-btn" onclick="ldpMarkMaintDone(' + Number(item.id) + ')">✓ Mark Done</button>';
      }
    }
    var costLine = badge === 'done' && item.cost != null
      ? '<div class="ldp-maint-meta" style="color:var(--d-green,#2A9D8F);">Cost KES ' + Number(item.cost).toLocaleString() + ' · recorded as a maintenance expense</div>' : '';
    return '<div class="ldp-maint-item">'
      +'<div class="ldp-maint-bar '+priority+'"></div>'
      +'<div style="flex:1;">'
        +'<div class="ldp-maint-title">'+escapeHtml(item.title)+'</div>'
        +'<div class="ldp-maint-meta">'+escapeHtml(ldpPropTitle(item.listing_id))+' · Submitted '+escapeHtml(when)+(providerLabel?' · '+escapeHtml(providerLabel):'')+'</div>'
        +(job ? '<div class="ldp-maint-meta ldp-repair-step">' + escapeHtml(job.text) + '</div>' : '')
        +costLine
        +actions
      +'</div>'
      +'<span class="ldp-maint-badge '+badge+'">'+badgeLabel+'</span>'
    +'</div>';
  }).join('');
}

// Where a repair's booked job stands, in the order the steps happen. Each
// step needs the landlord or the provider to act; nothing is skipped.
export function ldpRepairJobStatus(item) {
  var b = item && item.booking;
  if (!b) return null;
  var kes = function(n) { return 'KES ' + Number(n).toLocaleString(); };
  var who = b.provider_name || 'The provider';
  switch (b.status) {
    case 'pending': return { open: true, text: 'Booked. Waiting on ' + who + ' to send a cost range.', action: 'View booking' };
    case 'range_sent': return { open: true, text: who + ' expects ' + kes(b.range_min) + ' to ' + kes(b.range_max) + (b.emergency ? ' plus 30% emergency' : '') + '. Accept the range to arrange the visit.', action: 'Accept range' };
    case 'deposit_due': return { open: true, text: 'Range accepted. Pay the deposit to book the visit by ' + who + '.', action: 'Pay deposit' };
    case 'accepted':
      if (b.customer_agreed_amount != null && b.provider_agreed_amount != null && Number(b.customer_agreed_amount) !== Number(b.provider_agreed_amount))
        return { open: true, text: 'You entered ' + kes(b.customer_agreed_amount) + ', ' + who + ' entered ' + kes(b.provider_agreed_amount) + '. Agree one price.', action: 'Enter agreed price' };
      if (b.customer_agreed_amount != null) return { open: true, text: 'You entered ' + kes(b.customer_agreed_amount) + '. Waiting on ' + who + '.', action: 'View booking' };
      return { open: true, text: 'Visit agreed. After ' + who + ' sees the job, both of you enter the price you agreed.', action: 'Enter agreed price' };
    case 'quoted': return { open: true, text: who + ' sent a quote.', action: 'Approve quote' };
    case 'confirmed': return { open: true, text: 'Price agreed: ' + kes(b.final_amount != null ? b.final_amount : b.quoted_amount) + '. Waiting on ' + who + ' to start.', action: 'View booking' };
    case 'in_progress': return { open: true, text: 'Under way. Confirm it done once the work is finished; ' + who + ' confirms too.', action: 'Confirm done' };
    case 'completed': return { open: false, text: 'Job completed by ' + who + '.' };
    case 'cancelled': return { open: false, text: 'The last booking was cancelled. Book a provider again.' };
    default: return null;
  }
}

export function ldpFindRepairProvider(id) {
  var item = LDP_MAINTENANCE.find(function(r) { return r.id === Number(id); });
  if (!item) return;
  var prop = LDP_PROPERTIES.find(function(x) { return x.id === item.listing_id; });
  var location = prop ? [prop.title, prop.town || prop.location, prop.county].filter(Boolean).join(', ') : '';
  window.assignProviderForProblem(item.id, item.title, { description: item.description || '', location: location });
}

// The booking's own steps (accept range, agreed price, confirm done) live on
// the Services page's My Bookings, the same screen every client uses.
export function ldpOpenRepairBooking() {
  closeLandlordPortal();
  navigate('services');
  setTimeout(function() { if (typeof window.setSvcTab === 'function') window.setSvcTab('mybookings'); }, 50);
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
    el.innerHTML = '<div style="text-align:center;padding:40px;color:var(--d-grey,#8B8880);font-size:13px;">No paid rent yet — income trend will appear once rent is collected.</div>';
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
    + '<div style="background:#252420;border-radius:8px;padding:12px;border:1px solid rgba(255,255,255,.07);"><div style="font-size:10px;color:var(--d-grey,#8B8880);text-transform:uppercase;letter-spacing:.08em;margin-bottom:4px;">Best Period</div><div style="font-family:\'Playfair Display\',serif;font-size:18px;color:#FAFAF8;">'+best.period+'</div><div style="font-size:11px;color:var(--d-green,#27AE60);">KES '+best.total.toLocaleString()+'</div></div>'
    + '<div style="background:#252420;border-radius:8px;padding:12px;border:1px solid rgba(255,255,255,.07);"><div style="font-size:10px;color:var(--d-grey,#8B8880);text-transform:uppercase;letter-spacing:.08em;margin-bottom:4px;">Period Avg</div><div style="font-family:\'Playfair Display\',serif;font-size:18px;color:#FAFAF8;">KES '+Math.round(avg).toLocaleString()+'</div></div>'
    + '<div style="background:#252420;border-radius:8px;padding:12px;border:1px solid rgba(255,255,255,.07);"><div style="font-size:10px;color:var(--d-grey,#8B8880);text-transform:uppercase;letter-spacing:.08em;margin-bottom:4px;">YTD Total</div><div style="font-family:\'Playfair Display\',serif;font-size:18px;color:#FAFAF8;">KES '+ytd.toLocaleString()+'</div></div>'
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
        +'<td style="color:'+(m.net>=0?'var(--d-green,#27AE60)':'var(--d-red,#E74C3C)')+';">'+kes(m.net)+'</td></tr>';
    }).join('');
  }

  var propBody = document.getElementById('ldp-is-property-body');
  if (propBody) {
    propBody.innerHTML = data.per_property.length ? data.per_property.map(function(p) {
      return '<tr><td>'+escapeHtml(p.title)+'</td><td>'+kes(p.income)+'</td><td>'+kes(p.maintenance_expense)+'</td>'
        +'<td style="color:'+(p.net>=0?'var(--d-green,#27AE60)':'var(--d-red,#E74C3C)')+';">'+kes(p.net)+'</td></tr>';
    }).join('') : '<tr><td colspan="4" style="text-align:center;color:var(--d-grey,#8B8880);padding:16px;">No income or expenses recorded for this year yet</td></tr>';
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
    ? '<div style="text-align:center;padding:40px;color:var(--d-grey,#8B8880);font-size:13px;">No documents uploaded yet.</div>'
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
  if (!confirm('Send this document to '+label+'? This emails everyone with an email on file and shares it with their connected OMARI accounts.')) return;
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
    if (data.shared) parts.push('Shared for '+data.shared+' tenant'+(data.shared===1?'':'s')+' to view after connecting');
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
    el.innerHTML = '<div style="text-align:center;padding:40px;color:var(--d-grey,#8B8880);font-size:13px;">No properties saved yet. Use the top “+ Add Property” action to get started.</div>';
    return;
  }
  if (!groups.length) {
    var emptyMsg = LDP_SEARCH_FILTER
      ? 'No properties match "'+LDP_SEARCH_FILTER+'"' + (LDP_VACANT_ONLY_FILTER ? ' with a vacancy.' : '.')
      : 'No vacant properties right now — everything is occupied.';
    el.innerHTML = '<div style="text-align:center;padding:40px;color:var(--d-grey,#8B8880);font-size:13px;">'+emptyMsg+'</div>';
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
    actions += '<span class="ldp-card-act" onclick="openTourEditor('+id+')">🚪 '+(hasTour(p) ? 'Edit tour' : 'Add tour')+'</span> ';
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

// ── Messages view ──────────────────────────────────────────────────────
// Two folders. "Tenants" is the landlord's own tenants: messages and rent
// reminders sent by email / OMARI inbox (through
// /api/landlord/tenant-messages, see server/tenantMessaging.js) or from the
// landlord's own phone by WhatsApp/SMS, plus any in-app replies. "Inquiries"
// is the regular /api/messages inbox minus conversations that belong to a
// linked tenant (those show in the tenant's thread instead).

function ldpCurrentTenants() {
  return LDP_TENANTS.filter(function(t) { return t.status === 'active' || t.status === 'notice'; });
}
function ldpTenantContact(tenantId) {
  var c = (LDP_TENANT_MSGS.contacts || []).find(function(x) { return x.tenant_id === tenantId; });
  return c || { tenant_id: tenantId, has_email: false };
}
function ldpTenantPlace(tenant) {
  return ldpPropTitle(tenant.listing_id) + (tenant.unit_label ? ' · ' + tenant.unit_label : '');
}
function ldpFirstName(name) {
  return String(name || '').trim().split(/\s+/)[0] || 'your tenant';
}
function ldpMsgEls() {
  return {
    grid: document.getElementById('ldp-msg-grid'),
    list: document.getElementById('ldp-msg-threads'),
    head: document.getElementById('ldp-msg-head'),
    body: document.getElementById('ldp-msg-body'),
    compose: document.getElementById('ldp-msg-compose'),
    templates: document.getElementById('ldp-msg-templates'),
    mode: document.getElementById('ldp-msg-mode'),
    input: document.getElementById('ldp-msg-input'),
    actions: document.getElementById('ldp-msg-actions'),
    hint: document.getElementById('ldp-msg-hint'),
  };
}
function ldpMsgTime(value) {
  return new Date(value).toLocaleString('en-KE', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}
function ldpShowEmptyConversation(text) {
  var e = ldpMsgEls();
  if (e.head) e.head.innerHTML = '';
  if (e.body) { e.body.classList.add('empty'); e.body.textContent = text; }
  if (e.compose) e.compose.style.display = 'none';
}

// Group by counterpart and listing so one contact can have distinct threads
// for separate properties. Conversations with a linked tenant's account on
// that tenant's listing are left out: they're the tenant's thread.
function ldpThreads() {
  var myId = window.currentUser && window.currentUser.id;
  var linked = {};
  (LDP_TENANT_MSGS.links || []).forEach(function(l) { linked[(l.listing_id || 0) + ':' + l.user_id] = true; });
  var byContact = {};
  LDP_MESSAGES.forEach(function(m) {
    var outgoing = Number(m.sender_id) === myId;
    var contactId = outgoing ? Number(m.recipient_id) : Number(m.sender_id);
    var listingId = m.listing_id == null ? null : Number(m.listing_id);
    var key = (listingId || 0) + ':' + contactId;
    if (linked[key]) return;
    if (!byContact[key]) byContact[key] = { contactId: contactId, listingId: listingId, contactName: '', msgs: [] };
    var name = outgoing ? m.recipient_name : m.sender_name;
    if (name && !byContact[key].contactName) byContact[key].contactName = name;
    byContact[key].msgs.push(m);
  });
  return Object.keys(byContact).map(function(key) {
    var thread = byContact[key];
    var msgs = thread.msgs.sort(function(a, b) { return new Date(a.created_at) - new Date(b.created_at); });
    var last = msgs[msgs.length - 1];
    var unread = msgs.some(function(m) { return !m.read && Number(m.recipient_id) === myId; });
    return { key: key, contactId: thread.contactId, listingId: thread.listingId, contactName: thread.contactName || ('Contact #' + thread.contactId), msgs: msgs, last: last, unread: unread };
  }).sort(function(a, b) { return new Date(b.last.created_at) - new Date(a.last.created_at); });
}

function ldpTenantThreads() {
  return tenantThreadList(ldpCurrentTenants(), LDP_TENANT_MSGS.messages);
}

// Unread conversations across both folders -- the topbar, the Messages
// header and the sidebar badge all read this one number.
function ldpUnreadCount() {
  var inquiries = ldpThreads().filter(function(t) { return t.unread; }).length;
  var tenants = ldpTenantThreads().filter(function(t) { return t.unread > 0; }).length;
  return inquiries + tenants;
}

function ldpUpdateMsgCounts() {
  var unread = ldpUnreadCount();
  var sub = document.getElementById('ldp-msgs-inbox-sub');
  if (sub) sub.textContent = 'Inbox · ' + unread + ' unread';
  var badge = document.getElementById('ldp-badge-msgs');
  if (badge) { badge.textContent = unread; badge.style.display = unread ? '' : 'none'; }
  var tenUnread = ldpTenantThreads().filter(function(t) { return t.unread > 0; }).length;
  var inqUnread = ldpThreads().filter(function(t) { return t.unread; }).length;
  var ten = document.getElementById('ldp-msg-ten-count');
  if (ten) ten.textContent = tenUnread ? String(tenUnread) : '';
  var inq = document.getElementById('ldp-msg-inq-count');
  if (inq) inq.textContent = inqUnread ? String(inqUnread) : '';
  if (ldpMessagesVisible()) ldpApplyTopbar('ldp-messages-v');
}

function ldpPaintMsgTabs() {
  ['tenants', 'inquiries'].forEach(function(tab) {
    var btn = document.getElementById('ldp-msg-tab-' + tab);
    if (!btn) return;
    var on = LDP_MSG_TAB === tab;
    btn.classList.toggle('ldp-active', on);
    btn.setAttribute('aria-selected', on ? 'true' : 'false');
  });
}

export function ldpMsgSetTab(tab) {
  if (tab !== 'tenants' && tab !== 'inquiries') return;
  LDP_MSG_TAB = tab;
  _ldpActiveMsgThread = null;
  _ldpActiveTenantId = null;
  _ldpBroadcastOpen = false;
  _ldpCompose = { kind: 'message', preview: null };
  var e = ldpMsgEls();
  if (e.input) e.input.value = '';
  if (e.grid) e.grid.classList.remove('conversation-active');
  ldpRenderMsgThreads();
}

function ldpRenderMsgThreads() {
  var el = document.getElementById('ldp-msg-threads'); if (!el) return;
  if (!LDP_MSG_TAB) LDP_MSG_TAB = (!ldpCurrentTenants().length && ldpThreads().length) ? 'inquiries' : 'tenants';
  ldpPaintMsgTabs();
  if (LDP_MSG_TAB === 'tenants') ldpRenderTenantThreadList(el);
  else ldpRenderInquiryThreadList(el);
  ldpUpdateMsgCounts();
}

function ldpRenderTenantThreadList(el) {
  var threads = ldpTenantThreads();
  // A tenancy that ended since the thread was opened drops out of the list;
  // fall back to the first current tenant instead of a stale conversation.
  if (_ldpActiveTenantId && !threads.some(function(t) { return t.tenant.id === _ldpActiveTenantId; })) _ldpActiveTenantId = null;
  if (!threads.length) {
    el.innerHTML = '<div class="ldp-msg-empty-list">No current tenants yet. Add your tenants under <a href="#" onclick="event.preventDefault();ldpNav(document.querySelector(\'.ldp-nav-item[onclick*=&quot;ldp-tenants&quot;]\'),\'ldp-tenants\')">Tenants</a> to message them and send rent reminders here.</div>';
    if (!_ldpBroadcastOpen) ldpShowEmptyConversation('Add a tenant to start messaging');
    return;
  }
  el.innerHTML = threads.map(function(t) {
    var tenant = t.tenant;
    var bal = tenantBalance(LDP_RENT, tenant.id);
    var active = !_ldpBroadcastOpen && tenant.id === _ldpActiveTenantId;
    var preview = t.last ? (t.last.direction === 'in' ? '' : 'You: ') + t.last.body : 'No messages yet';
    return '<div class="ldp-msg-thread' + (active ? ' active' : '') + '" role="button" tabindex="0" data-tenant-id="' + tenant.id + '"'
      + ' onclick="ldpOpenTenantThread(' + tenant.id + ')" onkeydown="if(event.key===\'Enter\')ldpOpenTenantThread(' + tenant.id + ')">'
      + '<div class="ldp-msg-av">' + escapeHtml(ldpTenantInitials(tenant.name)) + '</div>'
      + '<div style="flex:1;min-width:0;">'
        + '<div class="ldp-msg-thread-top"><span class="ldp-msg-thread-name' + (t.unread ? ' unread' : '') + '">' + escapeHtml(tenant.name) + '</span>'
        + (t.unread ? '<span class="ldp-msg-unread">' + t.unread + '</span>' : '<span class="ldp-msg-when">' + escapeHtml(t.last ? shortAgo(t.last.created_at) : '') + '</span>')
        + '</div>'
        + '<div class="ldp-msg-thread-sub">' + escapeHtml(ldpTenantPlace(tenant)) + '</div>'
        + '<div class="ldp-msg-thread-preview">'
          + (bal.total ? '<span class="ldp-msg-owes' + (bal.overdue ? ' overdue' : '') + '">' + (bal.overdue ? 'Overdue' : 'Due') + ' KES ' + bal.total.toLocaleString() + '</span> ' : '')
          + escapeHtml(preview)
        + '</div>'
      + '</div>'
    + '</div>';
  }).join('');
  if (!_ldpActiveTenantId && !_ldpBroadcastOpen) ldpOpenTenantThread(threads[0].tenant.id, false);
}

function ldpRenderInquiryThreadList(el) {
  var threads = ldpThreads();
  if (!threads.length) {
    el.innerHTML = '<div class="ldp-msg-empty-list">No inquiries yet. Messages from people interested in your listings show up here.</div>';
    ldpShowEmptyConversation('No inquiries yet');
    return;
  }
  el.innerHTML = threads.map(function(t) {
    var active = t.key === _ldpActiveMsgThread;
    var listingTitle = t.last.listing_title ? ' · ' + t.last.listing_title : '';
    return '<div class="ldp-msg-thread' + (active ? ' active' : '') + '" role="button" tabindex="0"'
      + ' onclick="ldpOpenThread(' + t.contactId + ',' + (t.listingId || 'null') + ')" onkeydown="if(event.key===\'Enter\')ldpOpenThread(' + t.contactId + ',' + (t.listingId || 'null') + ')">'
      + '<div class="ldp-msg-av">' + escapeHtml(ldpTenantInitials(t.contactName)) + '</div>'
      + '<div style="flex:1;min-width:0;">'
        + '<div class="ldp-msg-thread-top"><span class="ldp-msg-thread-name' + (t.unread ? ' unread' : '') + '">' + escapeHtml(t.contactName) + '</span>'
        + (t.unread ? '<span class="ldp-msg-unread">●</span>' : '<span class="ldp-msg-when">' + escapeHtml(shortAgo(t.last.created_at)) + '</span>')
        + '</div>'
        + (listingTitle ? '<div class="ldp-msg-thread-sub">' + escapeHtml(t.last.listing_title) + '</div>' : '')
        + '<div class="ldp-msg-thread-preview">' + escapeHtml(t.last.body) + '</div>'
      + '</div>'
    + '</div>';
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

function ldpBubble(direction, innerHtml) {
  return '<div class="ldp-bubble-row ' + direction + '"><div class="ldp-bubble ' + direction + '">' + innerHtml + '</div></div>';
}

export function ldpOpenThread(contactId, listingId, userInitiated) {
  _ldpActiveMsgThread = (listingId || 0) + ':' + contactId;
  _ldpActiveTenantId = null;
  _ldpBroadcastOpen = false;
  LDP_MSG_TAB = 'inquiries';
  var myId = window.currentUser && window.currentUser.id;
  var thread = ldpThreads().find(function(t) { return t.key === _ldpActiveMsgThread; });
  var e = ldpMsgEls();
  if (!e.body || !thread) return;
  if (userInitiated !== false && e.grid) e.grid.classList.add('conversation-active');
  if (e.head) {
    e.head.innerHTML = '<div class="ldp-msg-head"><div style="min-width:0;"><div class="ldp-msg-head-name">' + escapeHtml(thread.contactName) + '</div>'
      + (thread.last.listing_title ? '<div class="ldp-msg-head-sub">About ' + escapeHtml(thread.last.listing_title) + '</div>' : '')
      + '</div></div>';
  }
  e.body.classList.remove('empty');
  e.body.innerHTML = thread.msgs.map(function(m) {
    var isMe = m.sender_id === myId;
    return ldpBubble(isMe ? 'out' : 'in', '<div class="ldp-bubble-text">' + escapeHtml(m.body) + '</div><div class="ldp-bubble-meta">' + ldpMsgTime(m.created_at) + '</div>');
  }).join('');
  e.body.scrollTop = e.body.scrollHeight;
  if (e.compose) e.compose.style.display = '';
  if (e.templates) e.templates.innerHTML = '';
  if (e.mode) e.mode.innerHTML = '';
  if (e.actions) e.actions.innerHTML = '<button class="ldp-btn-gold" id="ldp-msg-send" onclick="ldpSendMsg()">Send</button>';
  if (e.hint) e.hint.textContent = 'Ctrl + Enter to send.';
  if (e.input) { e.input.placeholder = 'Reply to ' + thread.contactName + '…'; ldpAutosizeInput(); }

  // Mark unread messages from this contact as read -- only once the
  // Messages view is actually on screen (see ldpMessagesVisible()).
  if (ldpMessagesVisible()) {
    thread.msgs.filter(function(m) { return !m.read && Number(m.recipient_id) === myId; }).forEach(function(m) {
      fetch('/api/messages/'+m.id+'/read', { method: 'PATCH', headers: crmAuthHeaders() })
        .catch(function(err) { console.error('Failed to mark landlord message as read:', err); });
      m.read = true;
    });
  }
  ldpRenderMsgThreads();
}

// Repaints whichever conversation is open from the latest data (after a
// portal reload, or when the landlord comes back to the Messages view) and,
// if the view is on screen, marks what's now visible as read.
function ldpRefreshOpenConversation() {
  if (_ldpBroadcastOpen) { ldpRenderBroadcast(); return; }
  if (_ldpActiveTenantId) {
    ldpRenderTenantConversation();
    ldpMarkTenantRepliesRead(_ldpActiveTenantId);
    ldpRenderMsgThreads();
    return;
  }
  var thread = _ldpActiveMsgThread && ldpThreads().find(function(t) { return t.key === _ldpActiveMsgThread; });
  if (thread) ldpOpenThread(thread.contactId, thread.listingId, false);
  else ldpRenderMsgThreads();
}

// ── Tenant conversation ─────────────────────────────────────────────────
export function ldpOpenTenantThread(tenantId, userInitiated) {
  var tenant = LDP_TENANTS.find(function(t) { return t.id === Number(tenantId); });
  if (!tenant) return;
  var switching = _ldpActiveTenantId !== tenant.id || _ldpBroadcastOpen;
  LDP_MSG_TAB = 'tenants';
  _ldpActiveTenantId = tenant.id;
  _ldpActiveMsgThread = null;
  _ldpBroadcastOpen = false;
  var e = ldpMsgEls();
  if (switching) {
    _ldpCompose = { kind: 'message', preview: null };
    _ldpEmailEditTenant = null;
    if (e.input) e.input.value = '';
  }
  if (userInitiated !== false && e.grid) e.grid.classList.add('conversation-active');
  ldpRenderTenantConversation();
  ldpMarkTenantRepliesRead(tenant.id);
  ldpRenderMsgThreads();
}

// Replies only count as read once the landlord can actually see them: the
// portal renders (and auto-opens) a conversation even while another view is
// showing, and marking it read then made unread replies vanish unseen.
function ldpMessagesVisible() {
  var view = document.getElementById('ldp-messages-v');
  return !!(view && view.classList.contains('active'));
}

function ldpMarkTenantRepliesRead(tenantId) {
  if (!ldpMessagesVisible()) return;
  LDP_TENANT_MSGS.messages.forEach(function(m) {
    if (m.tenant_id !== tenantId || m.direction !== 'in' || m.read || !m.message_id) return;
    fetch('/api/messages/' + m.message_id + '/read', { method: 'PATCH', headers: crmAuthHeaders() })
      .catch(function(err) { console.error('Failed to mark tenant reply as read:', err); });
    m.read = true;
  });
}

function ldpRenderTenantConversation() {
  var tenant = LDP_TENANTS.find(function(t) { return t.id === _ldpActiveTenantId; });
  var e = ldpMsgEls();
  if (!tenant || !e.body) return;
  var contact = ldpTenantContact(tenant.id);
  var bal = tenantBalance(LDP_RENT, tenant.id);
  var digits = tenantPhoneDigits(tenant.phone);
  var first = ldpFirstName(tenant.name);

  var emailHtml;
  if (contact.has_email) {
    emailHtml = '<span class="ldp-chip ok" title="Messages from OMARI are emailed here">✉ ' + escapeHtml(tenant.email || '') + '</span>'
      + ' <button class="ldp-link-btn" onclick="ldpStartEmailEdit(' + tenant.id + ')">Change</button>';
  } else {
    emailHtml = '<span class="ldp-chip warn">No email on file</span> <button class="ldp-link-btn" onclick="ldpStartEmailEdit(' + tenant.id + ')">＋ Add email</button>';
  }
  if (_ldpEmailEditTenant === tenant.id) {
    emailHtml = '<span class="ldp-email-edit"><input id="ldp-msg-email-input" type="email" placeholder="tenant@example.com" value="' + escapeHtml(tenant.email || '') + '" onkeydown="if(event.key===\'Enter\')ldpSaveTenantEmail(' + tenant.id + ')">'
      + '<button class="ldp-btn-gold" onclick="ldpSaveTenantEmail(' + tenant.id + ')">Save</button>'
      + '<button class="ldp-link-btn" onclick="ldpCancelEmailEdit()">Cancel</button></span>';
  }
  if (e.head) {
    e.head.innerHTML = '<div class="ldp-msg-head">'
      + '<div style="min-width:0;flex:1;">'
        + '<div class="ldp-msg-head-name">' + escapeHtml(tenant.name) + (tenant.status === 'notice' ? ' <span class="ldp-chip">On notice</span>' : '') + '</div>'
        + '<div class="ldp-msg-head-sub">' + escapeHtml(ldpTenantPlace(tenant)) + '</div>'
        + '<div class="ldp-msg-contacts">' + emailHtml
          + (contact.app_linked
            ? ' <span class="ldp-chip ok" title="This tenant signed in to OMARI after accepting an invite">OMARI inbox</span> <button class="ldp-link-btn" onclick="ldpUnlinkTenant(' + tenant.id + ')">Unlink</button>'
            : contact.has_email ? ' <button class="ldp-link-btn" onclick="ldpInviteTenant(' + tenant.id + ')">Invite to OMARI</button>' : '')
          + (digits ? ' <span class="ldp-chip">📱 ' + escapeHtml(tenant.phone) + '</span>' : '')
        + '</div>'
      + '</div>'
      + (bal.total ? '<div class="ldp-msg-balance"><div class="ldp-msg-owes' + (bal.overdue ? ' overdue' : '') + '">' + (bal.overdue ? 'Overdue' : 'Due') + ' KES ' + bal.total.toLocaleString() + '</div>'
        + '<button class="ldp-remind-btn" id="ldp-msg-reminder-btn" onclick="ldpLoadReminder(' + tenant.id + ')">🔔 Rent reminder</button></div>' : '')
    + '</div>';
  }

  var msgs = (tenantThreadList([tenant], LDP_TENANT_MSGS.messages)[0] || { messages: [] }).messages;
  if (!msgs.length) {
    e.body.classList.add('empty');
    e.body.textContent = 'No messages with ' + first + ' yet. Write one below or start from a template.';
  } else {
    e.body.classList.remove('empty');
    e.body.innerHTML = msgs.map(function(m) {
      if (m.direction === 'in') {
        return ldpBubble('in', '<div class="ldp-bubble-text">' + escapeHtml(m.body) + '</div><div class="ldp-bubble-meta">' + ldpMsgTime(m.created_at) + ' · OMARI inbox</div>');
      }
      var tag = '';
      if (m.kind === 'rent_reminder') {
        tag = '🔔 Rent reminder' + (m.trigger === 'auto' ? ' · automatic' : '') + (m.amount_due ? ' · KES ' + Number(m.amount_due).toLocaleString() : '');
      } else if (m.audience === 'all' || m.audience === 'listing') {
        tag = '📣 Sent to ' + (m.audience === 'all' ? 'all tenants' : 'this property\'s tenants');
      }
      var chips = channelSummary(m.channels).map(function(c) { return '<span class="ldp-chan ' + c.tone + '">' + escapeHtml(c.label) + '</span>'; }).join(' ');
      var also = '';
      if (m.tm_id && digits) {
        var missing = ['whatsapp', 'sms'].filter(function(ch) { return !(m.channels && m.channels[ch]); });
        if (missing.length) {
          also = '<div class="ldp-bubble-also">Also send by '
            + missing.map(function(ch) { return '<button class="ldp-link-btn" onclick="ldpResendVia(' + m.tm_id + ',\'' + ch + '\')">' + (ch === 'whatsapp' ? 'WhatsApp' : 'SMS') + '</button>'; }).join(' · ')
            + '</div>';
        }
      }
      return ldpBubble('out', (tag ? '<div class="ldp-bubble-tag">' + escapeHtml(tag) + '</div>' : '')
        + '<div class="ldp-bubble-text">' + escapeHtml(m.body) + '</div>'
        + '<div class="ldp-bubble-meta">' + ldpMsgTime(m.created_at) + (chips ? ' · ' + chips : '') + '</div>' + also);
    }).join('');
    e.body.scrollTop = e.body.scrollHeight;
  }

  if (e.compose) e.compose.style.display = '';
  if (e.input) e.input.placeholder = 'Message ' + first + '…';
  if (e.templates) {
    var templates = ldpTenantTemplates(tenant);
    e.templates.innerHTML = (bal.total ? '<button class="ldp-tpl-chip' + (_ldpCompose.kind === 'rent_reminder' ? ' active' : '') + '" onclick="ldpLoadReminder(' + tenant.id + ')">🔔 Rent reminder</button>' : '')
      + templates.map(function(t) { return '<button class="ldp-tpl-chip" onclick="ldpUseTemplate(\'' + t.id + '\')">' + escapeHtml(t.label) + '</button>'; }).join('');
  }
  ldpRenderComposeMode();
  ldpRenderTenantActions(tenant, contact, digits);
  ldpAutosizeInput();
}

function ldpReminderCooling() {
  var p = _ldpCompose.kind === 'rent_reminder' && _ldpCompose.preview;
  return !!(p && p.cooldown_until && new Date(p.cooldown_until) > new Date());
}

function ldpRenderComposeMode() {
  var e = ldpMsgEls();
  if (!e.mode) return;
  var p = _ldpCompose.kind === 'rent_reminder' ? _ldpCompose.preview : null;
  if (!p) { e.mode.innerHTML = ''; return; }
  var months = (p.charges || []).map(function(c) { return escapeHtml(ldpPeriodLabel(c.period)); }).join(', ');
  e.mode.innerHTML = '<div class="ldp-msg-mode">🔔 Rent reminder for <strong>KES ' + Number(p.amount_due || 0).toLocaleString() + '</strong>'
      + (months ? ' (' + months + ')' : '') + '. Edit the text below if you need to. <button class="ldp-link-btn" onclick="ldpCancelReminder()">Cancel</button></div>'
    + (ldpReminderCooling()
      // The cooldown fires on either a sent email or an in-app delivery
      // (server/tenantMessaging.js's reachedTenant()), but the preview
      // endpoint doesn't say which -- naming "email" specifically here
      // would be a guess the portal can't actually back up.
      ? '<div class="ldp-msg-mode warn">Already reminded in the last 24 hours. You can send this one by WhatsApp or SMS now, or wait until after ' + escapeHtml(ldpMsgTime(p.cooldown_until)) + ' to remind again this way.</div>'
      : '')
    + (!p.paybill
      ? '<div class="ldp-msg-mode muted">Reminders include your Paybill and the tenant\'s payment code once your Paybill is connected and registered under Rent Collection.</div>'
      : '');
}

function ldpPeriodLabel(period) {
  var m = /^(\d{4})-(\d{2})$/.exec(String(period || ''));
  if (!m) return String(period || '');
  return new Date(Number(m[1]), Number(m[2]) - 1, 1).toLocaleDateString('en-KE', { month: 'long', year: 'numeric' });
}

function ldpRenderTenantActions(tenant, contact, digits) {
  var e = ldpMsgEls();
  if (!e.actions) return;
  var canAuto = contact.has_email || contact.app_linked;
  var label = contact.has_email && contact.app_linked ? 'Send by email + OMARI'
    : contact.has_email ? 'Send by email'
    : contact.app_linked ? 'Send to OMARI inbox' : 'Send by email';
  var disabled = !canAuto || ldpReminderCooling();
  e.actions.innerHTML = '<button class="ldp-btn-gold" id="ldp-msg-send" onclick="ldpSendMsg()"' + (disabled ? ' disabled' : '') + '>' + label + '</button>'
    + (digits
      ? '<button class="ldp-wa-btn" id="ldp-msg-wa" onclick="ldpSendTenantVia(\'whatsapp\')">WhatsApp</button>'
        + '<button class="ldp-btn-outline" id="ldp-msg-sms" onclick="ldpSendTenantVia(\'sms\')">SMS</button>'
      : '');
  if (e.hint) {
    e.hint.textContent = !canAuto
      ? 'No email on file for ' + ldpFirstName(tenant.name) + '. Add one above to send from OMARI, or send by WhatsApp or SMS from your phone.'
      : 'Ctrl + Enter sends by email. WhatsApp and SMS open on your device with the message filled in.';
  }
}

function ldpRegisteredPaybill() {
  return LDP_PAYBILL_ACCOUNT?.registration_status === 'registered' ? LDP_PAYBILL_ACCOUNT.shortcode : null;
}

function ldpTenantTemplates(tenant) {
  return tenantMessageTemplates({
    tenantName: tenant.name, landlordName: window.currentUser && window.currentUser.name, property: ldpTenantPlace(tenant),
    paybill: ldpRegisteredPaybill(), rentCode: tenant.rent_code, amountDue: tenantBalance(LDP_RENT, tenant.id).total,
  });
}

export function ldpSendPaymentInstructions(tenantId) {
  ldpMessageTenant(tenantId);
  ldpUseTemplate('pay');
}

export async function ldpEditRentCode(tenantId) {
  var tenant = LDP_TENANTS.find(function(t) { return t.id === Number(tenantId); });
  if (!tenant) return;
  var code = window.prompt('Payment code for ' + tenant.name + ' (what they type as the Paybill account number):', tenant.rent_code || tenant.unit_label || '');
  if (code === null) return;
  try {
    const res = await fetch('/api/landlord/tenants/' + tenant.id, {
      method: 'PUT', headers: crmAuthHeaders(), body: JSON.stringify({ rent_code: code }),
    });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Could not save the payment code'); return; }
    await ldpLoadAll(true);
    ldpRenderTenants();
    ldpRenderRentFull();
    ldpToast(code.trim() ? 'Payment code saved. Send them the new instructions.' : 'Payment code removed');
  } catch (err) { console.error(err); ldpToast('Unable to save the payment code — check your connection'); }
}

export function ldpUseTemplate(id) {
  var e = ldpMsgEls();
  var list;
  if (_ldpBroadcastOpen) {
    list = broadcastTemplates({ landlordName: window.currentUser && window.currentUser.name });
  } else {
    var tenant = LDP_TENANTS.find(function(t) { return t.id === _ldpActiveTenantId; });
    if (!tenant) return;
    list = ldpTenantTemplates(tenant);
  }
  var tpl = list.find(function(t) { return t.id === id; });
  if (!tpl || !e.input) return;
  _ldpCompose = { kind: 'message', preview: null };
  e.input.value = tpl.text;
  if (_ldpBroadcastOpen) ldpRenderBroadcast(); else ldpRenderTenantConversation();
  e.input.focus();
  e.input.setSelectionRange(e.input.value.length, e.input.value.length);
}

export async function ldpLoadReminder(tenantId) {
  tenantId = Number(tenantId);
  if (_ldpActiveTenantId !== tenantId || _ldpBroadcastOpen || LDP_MSG_TAB !== 'tenants') ldpOpenTenantThread(tenantId, true);
  try {
    const res = await fetch('/api/landlord/tenant-messages/reminders/preview?tenant_id=' + tenantId, { headers: crmAuthHeaders() });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Could not prepare the reminder'); return; }
    if (_ldpActiveTenantId !== tenantId) return; // the landlord moved on while it loaded
    _ldpCompose = { kind: 'rent_reminder', preview: data };
    var e = ldpMsgEls();
    if (e.input) e.input.value = data.text;
    ldpRenderTenantConversation();
    if (e.input) e.input.focus();
  } catch (err) { console.error(err); ldpToast('Unable to prepare the reminder. Check your connection'); }
}

export function ldpCancelReminder() {
  _ldpCompose = { kind: 'message', preview: null };
  var e = ldpMsgEls();
  if (e.input) e.input.value = '';
  ldpRenderTenantConversation();
}

// Grows the message box to fit what's in it (a rent reminder is several
// lines), up to the CSS max-height, so nothing hides behind a scrollbar.
export function ldpAutosizeInput() {
  var input = document.getElementById('ldp-msg-input');
  if (!input) return;
  input.style.height = 'auto';
  input.style.height = Math.min(input.scrollHeight + 2, 260) + 'px';
}

function ldpOpenExternal(link, channel) {
  // Opened inside the click itself, before any await, so pop-up blockers
  // treat it as the user's own action.
  if (channel === 'whatsapp') window.open(link, '_blank', 'noopener');
  else window.location.href = link;
}

function ldpSetActionsBusy(busy) {
  ['ldp-msg-send', 'ldp-msg-wa', 'ldp-msg-sms'].forEach(function(id) {
    var b = document.getElementById(id);
    if (b) b.disabled = busy;
  });
}

export async function ldpSendTenantVia(channel) {
  var tenant = LDP_TENANTS.find(function(t) { return t.id === _ldpActiveTenantId; });
  var e = ldpMsgEls();
  if (!tenant || !e.input) return;
  var text = e.input.value.trim();
  if (!text) { ldpToast('Write a message first'); e.input.focus(); return; }
  if (text.length > 2000) { ldpToast('Messages can be at most 2,000 characters'); return; }
  if (channel === 'whatsapp' || channel === 'sms') {
    var link = channel === 'whatsapp' ? whatsappLink(tenant.phone, text) : smsLink(tenant.phone, text);
    if (!link) { ldpToast('This tenant has no usable phone number'); return; }
    ldpOpenExternal(link, channel);
  }
  var reminder = _ldpCompose.kind === 'rent_reminder';
  ldpSetActionsBusy(true);
  try {
    const res = await fetch(reminder ? '/api/landlord/tenant-messages/reminders' : '/api/landlord/tenant-messages', {
      method: 'POST', headers: crmAuthHeaders(),
      body: JSON.stringify({ tenant_id: tenant.id, body: text, channel: channel }),
    });
    const data = await res.json();
    if (!res.ok) {
      if (data.code === 'cooldown' && _ldpCompose.preview) _ldpCompose.preview.cooldown_until = data.cooldown_until;
      ldpToast(data.error || 'Could not send');
      ldpRenderTenantConversation();
      return;
    }
    LDP_TENANT_MSGS.messages.push(data.message);
    ldpToast(sendOutcome(data.message.channels, tenant.name));
    if (_ldpActiveTenantId === tenant.id && !_ldpBroadcastOpen) {
      _ldpCompose = { kind: 'message', preview: null };
      e.input.value = '';
      ldpRenderTenantConversation();
    }
    ldpRenderMsgThreads();
    if (reminder) { ldpRenderRentFull(); ldpRenderTenants(); }
    ldpRefreshActivity();
  } catch (err) {
    console.error(err);
    ldpToast('Unable to send. Check your connection');
    ldpRenderTenantConversation();
  }
}

export async function ldpResendVia(tmId, channel) {
  var msg = LDP_TENANT_MSGS.messages.find(function(m) { return m.tm_id === tmId; });
  var tenant = msg && LDP_TENANTS.find(function(t) { return t.id === msg.tenant_id; });
  if (!msg || !tenant) return;
  var link = channel === 'whatsapp' ? whatsappLink(tenant.phone, msg.body) : smsLink(tenant.phone, msg.body);
  if (!link) { ldpToast('This tenant has no usable phone number'); return; }
  ldpOpenExternal(link, channel);
  try {
    const res = await fetch('/api/landlord/tenant-messages/' + tmId + '/channels', {
      method: 'POST', headers: crmAuthHeaders(), body: JSON.stringify({ channel: channel }),
    });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Could not save that to the conversation'); return; }
    var i = LDP_TENANT_MSGS.messages.findIndex(function(m) { return m.tm_id === tmId; });
    if (i >= 0) LDP_TENANT_MSGS.messages[i] = data.message;
    if (_ldpActiveTenantId === tenant.id) ldpRenderTenantConversation();
  } catch (err) { console.error(err); ldpToast('Unable to save that to the conversation'); }
}

export function ldpStartEmailEdit(tenantId) {
  _ldpEmailEditTenant = Number(tenantId);
  ldpRenderTenantConversation();
  var input = document.getElementById('ldp-msg-email-input');
  if (input) input.focus();
}

export function ldpCancelEmailEdit() {
  _ldpEmailEditTenant = null;
  ldpRenderTenantConversation();
}

export async function ldpSaveTenantEmail(tenantId) {
  tenantId = Number(tenantId);
  var input = document.getElementById('ldp-msg-email-input');
  var value = input ? input.value.trim() : '';
  if (!value) { ldpToast('Enter an email address'); return; }
  try {
    const res = await fetch('/api/landlord/tenants/' + tenantId, {
      method: 'PUT', headers: crmAuthHeaders(), body: JSON.stringify({ email: value }),
    });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Could not save the email'); return; }
    var tenant = LDP_TENANTS.find(function(t) { return t.id === tenantId; });
    if (tenant) tenant.email = value.toLowerCase();
    _ldpEmailEditTenant = null;
    await ldpRefreshTenantMessages().catch(function(err) { console.error(err); });
    ldpToast('Email saved. Messages to ' + ldpFirstName(tenant && tenant.name) + ' can now go by email');
    if (_ldpActiveTenantId === tenantId) ldpRenderTenantConversation();
    ldpRenderTenants();
    ldpRefreshActivity();
  } catch (err) { console.error(err); ldpToast('Unable to save. Check your connection'); }
}

// Emails the tenant a one-time link to connect their own OMARI account --
// the tenant has to actually click it and sign in as that exact email
// (server/tenantInvites.js); this button alone never links anything.
export async function ldpInviteTenant(tenantId) {
  tenantId = Number(tenantId);
  var tenant = LDP_TENANTS.find(function(t) { return t.id === tenantId; });
  try {
    const res = await fetch('/api/landlord/tenants/' + tenantId + '/invite', { method: 'POST', headers: crmAuthHeaders() });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Could not send the invite'); return; }
    ldpToast('Invite emailed to ' + ldpFirstName(tenant && tenant.name));
  } catch (err) { console.error(err); ldpToast('Unable to send the invite. Check your connection'); }
}

export async function ldpUnlinkTenant(tenantId) {
  tenantId = Number(tenantId);
  var tenant = LDP_TENANTS.find(function(t) { return t.id === tenantId; });
  if (!window.confirm('Disconnect ' + ldpFirstName(tenant && tenant.name) + '’s OMARI account? They’ll need a new invite to reconnect.')) return;
  try {
    const res = await fetch('/api/landlord/tenants/' + tenantId + '/unlink', { method: 'POST', headers: crmAuthHeaders() });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Could not unlink'); return; }
    await ldpRefreshTenantMessages().catch(function(err) { console.error(err); });
    ldpToast('Disconnected');
    if (_ldpActiveTenantId === tenantId) ldpRenderTenantConversation();
  } catch (err) { console.error(err); ldpToast('Unable to unlink. Check your connection'); }
}

// ── Message all tenants ─────────────────────────────────────────────────
function ldpBroadcastAudience() {
  var tenants = ldpCurrentTenants();
  if (_ldpBroadcastScope !== 'all') {
    tenants = tenants.filter(function(t) { return String(t.listing_id) === String(_ldpBroadcastScope); });
  }
  var reachable = tenants.filter(function(t) { var c = ldpTenantContact(t.id); return c.has_email || c.app_linked; });
  return { tenants: tenants, reachable: reachable };
}

export function ldpOpenBroadcast() {
  LDP_MSG_TAB = 'tenants';
  _ldpBroadcastOpen = true;
  _ldpBroadcastResult = null;
  _ldpActiveTenantId = null;
  _ldpActiveMsgThread = null;
  _ldpCompose = { kind: 'message', preview: null };
  var e = ldpMsgEls();
  if (e.input) e.input.value = '';
  if (e.grid) e.grid.classList.add('conversation-active');
  ldpRenderBroadcast();
  ldpRenderMsgThreads();
  if (e.input) e.input.focus();
}

export function ldpCloseBroadcast() {
  _ldpBroadcastOpen = false;
  _ldpBroadcastResult = null;
  var e = ldpMsgEls();
  if (e.input) e.input.value = '';
  ldpCloseMobileThread();
  ldpRenderMsgThreads();
}

export function ldpBroadcastScopeChanged(value) {
  _ldpBroadcastScope = value || 'all';
  ldpRenderBroadcast();
}

function ldpRenderBroadcast() {
  var e = ldpMsgEls();
  if (!e.body) return;
  var withTenants = {};
  ldpCurrentTenants().forEach(function(t) { withTenants[t.listing_id] = true; });
  var props = LDP_PROPERTIES.filter(function(p) { return withTenants[p.id]; });
  if (_ldpBroadcastScope !== 'all' && !withTenants[_ldpBroadcastScope]) _ldpBroadcastScope = 'all';
  var audience = ldpBroadcastAudience();
  if (e.head) {
    e.head.innerHTML = '<div class="ldp-msg-head">'
      + '<div style="min-width:0;flex:1;"><div class="ldp-msg-head-name">📣 Message all tenants</div>'
      + '<div class="ldp-msg-head-sub">Goes by email to every current tenant you pick, and to their OMARI inbox where they have one.</div></div>'
      + '<select id="ldp-bc-scope" class="ldp-msg-select" onchange="ldpBroadcastScopeChanged(this.value)" aria-label="Which tenants">'
        + '<option value="all"' + (_ldpBroadcastScope === 'all' ? ' selected' : '') + '>All properties</option>'
        + props.map(function(p) { return '<option value="' + p.id + '"' + (String(_ldpBroadcastScope) === String(p.id) ? ' selected' : '') + '>' + escapeHtml(p.title) + '</option>'; }).join('')
      + '</select>'
    + '</div>';
  }
  var noEmail = audience.tenants.length - audience.reachable.length;
  var html = '<div class="ldp-bc-summary"><strong>' + audience.tenants.length + '</strong> current tenant' + (audience.tenants.length === 1 ? '' : 's')
    + ' · <strong>' + audience.reachable.length + '</strong> reachable by email or OMARI'
    + (noEmail ? ' · <strong>' + noEmail + '</strong> with no email (you can WhatsApp them after sending)' : '') + '</div>';
  var r = _ldpBroadcastResult;
  if (r) {
    html += '<div class="ldp-bc-result" id="ldp-bc-result"><div>' + escapeHtml(bulkOutcome(r)) + '</div>';
    if (r.unreachable && r.unreachable.length) {
      html += '<div class="ldp-bc-unreachable">' + r.unreachable.map(function(u) {
        var done = r.whatsappDone && r.whatsappDone[u.tenant_id];
        return '<div class="ldp-bc-row"><span>' + escapeHtml(u.name) + '</span>'
          + (tenantPhoneDigits(u.phone)
            ? (done ? '<span class="ldp-chan muted">Opened in WhatsApp</span>' : '<button class="ldp-wa-btn" onclick="ldpBroadcastWhatsApp(' + u.tenant_id + ')">WhatsApp</button>')
            : '<span class="ldp-chan warn">No usable phone</span>')
          + '</div>';
      }).join('') + '</div>';
    }
    html += '</div>';
  }
  e.body.classList.remove('empty');
  e.body.innerHTML = html;
  if (e.compose) e.compose.style.display = '';
  if (e.input) e.input.placeholder = 'Write to your tenants…';
  if (e.templates) {
    e.templates.innerHTML = broadcastTemplates({ landlordName: window.currentUser && window.currentUser.name })
      .map(function(t) { return '<button class="ldp-tpl-chip" onclick="ldpUseTemplate(\'' + t.id + '\')">' + escapeHtml(t.label) + '</button>'; }).join('');
  }
  if (e.mode) e.mode.innerHTML = '';
  if (e.actions) {
    var n = audience.reachable.length;
    e.actions.innerHTML = '<button class="ldp-btn-gold" id="ldp-msg-send" onclick="ldpSendMsg()"' + (n ? '' : ' disabled') + '>Send to ' + n + ' tenant' + (n === 1 ? '' : 's') + '</button>'
      + '<button class="ldp-btn-outline" onclick="ldpCloseBroadcast()">Close</button>';
  }
  if (e.hint) e.hint.textContent = 'Each tenant gets their own copy. Tenants with no email are listed after sending, with a WhatsApp button for each.';
  ldpAutosizeInput();
}

export async function ldpSendBroadcast() {
  var e = ldpMsgEls();
  if (!e.input) return;
  var text = e.input.value.trim();
  if (!text) { ldpToast('Write a message first'); e.input.focus(); return; }
  if (text.length > 2000) { ldpToast('Messages can be at most 2,000 characters'); return; }
  var audience = ldpBroadcastAudience();
  if (!audience.reachable.length) { ldpToast('None of these tenants has an email on file'); return; }
  if (!confirm('Send this message to ' + audience.reachable.length + ' tenant' + (audience.reachable.length === 1 ? '' : 's') + ' by email?')) return;
  var payload = _ldpBroadcastScope === 'all' ? { scope: 'all', body: text } : { scope: 'listing', listing_id: Number(_ldpBroadcastScope), body: text };
  ldpSetActionsBusy(true);
  try {
    const res = await fetch('/api/landlord/tenant-messages', { method: 'POST', headers: crmAuthHeaders(), body: JSON.stringify(payload) });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Could not send'); ldpRenderBroadcast(); return; }
    (data.messages || []).forEach(function(m) { LDP_TENANT_MSGS.messages.push(m); });
    _ldpBroadcastResult = Object.assign({}, data, { text: text, whatsappDone: {} });
    e.input.value = '';
    ldpToast(bulkOutcome(data));
    ldpRenderBroadcast();
    ldpRenderMsgThreads();
    ldpRefreshActivity();
  } catch (err) { console.error(err); ldpToast('Unable to send. Check your connection'); ldpRenderBroadcast(); }
}

export async function ldpBroadcastWhatsApp(tenantId) {
  var r = _ldpBroadcastResult;
  var tenant = LDP_TENANTS.find(function(t) { return t.id === Number(tenantId); });
  if (!r || !tenant) return;
  var link = whatsappLink(tenant.phone, r.text);
  if (!link) { ldpToast('This tenant has no usable phone number'); return; }
  ldpOpenExternal(link, 'whatsapp');
  try {
    const res = await fetch('/api/landlord/tenant-messages', {
      method: 'POST', headers: crmAuthHeaders(),
      body: JSON.stringify({ tenant_id: tenant.id, body: r.text, channel: 'whatsapp' }),
    });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Could not save that to the conversation'); return; }
    LDP_TENANT_MSGS.messages.push(data.message);
    r.whatsappDone[tenant.id] = true;
    ldpRenderBroadcast();
    ldpRenderMsgThreads();
  } catch (err) { console.error(err); ldpToast('Unable to save that to the conversation'); }
}

// One Send for the whole view: whichever conversation is open decides
// where it goes.
export async function ldpSendMsg() {
  if (_ldpBroadcastOpen) return ldpSendBroadcast();
  if (LDP_MSG_TAB === 'tenants' && _ldpActiveTenantId) return ldpSendTenantVia('auto');
  return ldpSendInquiryMsg();
}

async function ldpSendInquiryMsg() {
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
      sender_name: window.currentUser.name, recipient_name: thread.contactName,
      body: text, read: true, created_at: new Date().toISOString(),
    });
    ldpOpenThread(thread.contactId, thread.listingId);
  } catch (err) { console.error(err); ldpToast('Unable to send — check your connection'); }
}

// ── Navigation into a tenant's thread from other views ──────────────────
function ldpGoToMessages() {
  var nav = document.querySelector('.ldp-nav-item[onclick*="ldp-messages-v"]');
  ldpNav(nav, 'ldp-messages-v');
}

export function ldpMessageTenant(tenantId) {
  ldpGoToMessages();
  ldpOpenTenantThread(tenantId, true);
  var input = document.getElementById('ldp-msg-input');
  if (input) input.focus();
}

export function ldpRemindTenant(tenantId) {
  ldpGoToMessages();
  ldpLoadReminder(tenantId);
}

// ── Rent reminders: bulk + automatic ─────────────────────────────────────
function ldpRenderReminderSettings() {
  var box = document.getElementById('ldp-auto-remind');
  if (box) box.checked = !!(LDP_TENANT_MSGS.settings && LDP_TENANT_MSGS.settings.auto_remind);
}

export async function ldpToggleAutoRemind(checked) {
  var box = document.getElementById('ldp-auto-remind');
  if (box) box.disabled = true;
  try {
    const res = await fetch('/api/landlord/tenant-messages/settings', {
      method: 'PUT', headers: crmAuthHeaders(), body: JSON.stringify({ auto_remind: !!checked }),
    });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Could not save the setting'); ldpRenderReminderSettings(); return; }
    LDP_TENANT_MSGS.settings = data;
    ldpRenderReminderSettings();
    ldpToast(data.auto_remind ? 'Automatic rent reminders are on' : 'Automatic rent reminders are off');
    ldpRefreshActivity();
  } catch (err) {
    console.error(err);
    ldpToast('Unable to save. Check your connection');
    ldpRenderReminderSettings();
  } finally {
    if (box) box.disabled = false;
  }
}

function ldpRenderRemindResult(result) {
  var el = document.getElementById('ldp-rent-remind-result');
  if (!el) return;
  if (!result) { el.innerHTML = ''; return; }
  var rows = (result.unreachable || []).map(function(u) {
    return '<div class="ldp-bc-row"><span>' + escapeHtml(u.name) + ' has no email on file</span>'
      + '<button class="ldp-remind-btn" onclick="ldpRemindTenant(' + u.tenant_id + ')">Remind by WhatsApp or SMS</button></div>';
  }).join('');
  el.innerHTML = '<div class="ldp-remind-result">'
    + '<div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start;"><div>' + escapeHtml(bulkOutcome(result, 'Reminded')) + '</div>'
    + '<button class="ldp-link-btn" onclick="ldpDismissRemindResult()" aria-label="Dismiss">✕</button></div>'
    + rows + '</div>';
}

export function ldpDismissRemindResult() { ldpRenderRemindResult(null); }

export async function ldpRemindAllUnpaid() {
  if (!confirm('Send a rent reminder to every tenant with rent due today or earlier?\n\nTenants reminded in the last 24 hours are skipped. Tenants with no email are listed so you can use WhatsApp or SMS.')) return;
  var btn = document.getElementById('ldp-rent-remind-all');
  if (btn) { btn.disabled = true; btn.textContent = 'Reminding…'; }
  try {
    const res = await fetch('/api/landlord/tenant-messages/reminders/bulk', { method: 'POST', headers: crmAuthHeaders(), body: JSON.stringify({}) });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Could not send reminders'); return; }
    (data.messages || []).forEach(function(m) { LDP_TENANT_MSGS.messages.push(m); });
    ldpToast(bulkOutcome(data, 'Reminded'));
    ldpRenderRemindResult(data);
    ldpRenderRentFull();
    ldpRenderTenants();
    ldpRenderMsgThreads();
    ldpRefreshActivity();
  } catch (err) { console.error(err); ldpToast('Unable to send reminders. Check your connection'); }
  finally {
    if (btn) { btn.disabled = false; btn.textContent = '🔔 Remind unpaid'; }
  }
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
  LDP_TENANT_MSGS = LDP_TENANT_MSGS_EMPTY(); LDP_MSG_TAB = null; _ldpActiveTenantId = null;
  _ldpBroadcastOpen = false; _ldpBroadcastScope = 'all'; _ldpBroadcastResult = null;
  _ldpCompose = { kind: 'message', preview: null }; _ldpEmailEditTenant = null;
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
