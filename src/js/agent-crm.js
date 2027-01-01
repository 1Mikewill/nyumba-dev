// ── Agent CRM / Portal — lead pipeline, viewings, commissions, performance,
// EARB compliance, CMA market intelligence, My Listings ───────────────────
// Extracted from src/js/app.js. Fifth of the Phase 4 app.js splits called
// for in docs/IMPLEMENTATION_PLAN.md. Same leaf-module shape as booking-payment.js
// (WI-19), listings.js (WI-20), auth.js (WI-21), and landlord.js (WI-22): real
// state, real fetch calls, and real DOM updates live here; app.js imports
// what it still needs and re-exposes anything an inline onclick="" attribute
// (in src/js/pages/agent-dashboard.js's static markup, index.html's shared
// "Add Lead" modal, or a template string this file itself builds) calls by
// name, since those always run against the global scope.
//
// Covers: the lead pipeline (Kanban board + list view, search/filter, add
// lead, WhatsApp follow-up), viewings (schedule, mark completed/no-show),
// commissions (record a deal, the real payout-ledger balance/withdraw flow),
// performance stats, EARB licence submission/status/renewal countdown, the
// CMA market-intelligence report, the agent's own "My Listings" tab, and the
// open property-request pool with claim-based contact and messaging.
//
// Unlike landlord.js, there is no separate openAgentPortal()/openLandlordPortal-
// equivalent function to extract: the Agent Portal's open sequence (add the
// .open class, lockBodyScroll(), pick the currently-visible CRM panel and
// re-run setCRMTab() for it) is inlined directly in app.js's own page router
// (SP(), the id==='agent-dashboard' branch) rather than factored into its own
// function the way the Landlord Portal's was. That inline block is routing,
// not Agent CRM logic, so it stays in app.js (routing is its own later split)
// -- it just now calls the imported setCRMTab() instead of a local one.
//
// ── State ownership (CRM_*) ──────────────────────────────────────────────
// CRM_LEADS/CRM_VIEWINGS/CRM_COMMISSIONS/CRM_LISTINGS/CRM_LOADED move here as
// real module-scoped state, not window.X crossings back into app.js -- the
// same shape as landlord.js's LDP_* state. Two call sites outside this file
// still need to reach it, each handled the same way WI-22 handled the
// equivalent LDP_* cases:
//
//  - resetAgentCrmCaches() -- app.js's resetSessionScopedCaches() (triggered
//    by auth.js's handleSignOut()/persistAuthSession() on both edges of a
//    session) used to clear CRM_LEADS/CRM_VIEWINGS/CRM_COMMISSIONS/
//    CRM_LISTINGS/CRM_LOADED inline; it now delegates to this one export
//    instead, imported directly (a normal one-directional import, no cycle).
//    Unlike landlord.js's equivalent fix, there was no second bug to find
//    here: CRM_STAGES/NEXT_ACTION/LISTING_STATUS_STYLE/EARB_STATUS_UI are the
//    only other module-level declarations in this file, and all four are
//    static reference data (stage labels/colors, a next-action-copy table, a
//    status-pill style map, an EARB-status-copy table) with nothing
//    session-specific to reset -- confirmed by re-reading every var/let/const
//    this file declares, not just the ones with an obviously CRM_-prefixed
//    name.
//  - getAgentAIContext() -- app.js's own AI-assistant bridge (getAIReplyFull(),
//    which feeds src/js/ai-assistant.js) used to read CRM_LEADS/CRM_STAGES/
//    CRM_VIEWINGS/CRM_COMMISSIONS directly as app.js module-scoped bindings.
//    Now that they're private to this file, this one export hands over the
//    same `{ leads, stages, viewings, commissions }` shape ai-assistant.js
//    already expects, imported directly the same way getLandlordAIContext()
//    is.
//
// ── What stayed in app.js, and why ───────────────────────────────────────
//  - closeProviderPortal()/closeAdminPortal() -- defined right next to
//    closeAgentPortal() in the original source, but they are the Provider and
//    Admin portals' own close handlers, not Agent CRM's. Same non-contiguous-
//    boundary shape every prior extraction found in its own scope.
//  - togglePortalSidebar()/closePortalSidebar()/toggleNavGroup() and
//    lockBodyScroll()/unlockBodyScroll() -- shared by all four sidebar
//    portals (Landlord, Agent CRM, Provider, Admin), exactly as landlord.js's
//    header comment already documents. closeAgentPortal() below calls
//    unlockBodyScroll()/closePortalSidebar() via the same two ui-primitives.js
//    wrappers landlord.js already uses. Neither toggleNavGroup() nor
//    togglePortalSidebar() nor lockBodyScroll() is called from anywhere in
//    this file's own code (confirmed by grep) -- all three are only ever
//    reached from onclick="" markup in pages/agent-dashboard.js, which
//    resolves against the global scope regardless of which module defines
//    them, so no new ui-primitives.js wrapper was needed for any of them.
//  - crmAuthHeaders() -- already moved to ui-primitives.js during the
//    Landlord Portal extraction (WI-22) specifically because this file's code
//    needed it too; imported from there below, not redefined.
//  - The shared notification bell system is reused here in a portal-scoped
//    dropdown, matching the Landlord Portal's existing notification pattern.
//  - fmtM() -- a pure KES-shorthand number formatter ("1.2M"/"340K") this
//    file calls repeatedly (budgets, commission totals, performance stats),
//    but it is not a two-leaf-modules-only helper the way crmAuthHeaders()/
//    normalizeKenyanPhone()/timeAgo() were: app.js still calls it directly in
//    several places of its own that have nothing to do with Agent CRM. It
//    stays in app.js and is reached via a new ui-primitives.js wrapper
//    instead, the same treatment as getPropertyCache().
//  - PROPS -- the large hardcoded demo/showcase property object app.js uses
//    across dozens of unrelated features (property cards, map markers, the
//    AI assistant's honest "no real inventory" fallback, etc.). runCMAReport()
//    reads it read-only, for its own "comparable listings" sample -- the same
//    shape of crossing as REAL_PROPERTIES_CACHE, so it gets the same
//    treatment: a new getDemoProperties() wrapper in ui-primitives.js, backed
//    by a new `window.PROPS = PROPS;` line added right after PROPS's own
//    definition in app.js (PROPS had no window binding before this
//    extraction; every other read of it in app.js is a bare in-module
//    reference, which needed no change).
//  - ldpTenantInitials() -- imported directly from landlord.js below (a
//    normal sibling-leaf-module import, not a crossing through
//    ui-primitives.js), for agpUpdateBadges()'s own avatar-initials badge.
//    landlord.js's own header comment already documents this reuse; app.js no
//    longer needs its own import of ldpTenantInitials from landlord.js, since
//    agpUpdateBadges() -- its only call site -- moved here.
//
// ── CMA mock data ─────────────────────────────────────────────────────────
// runCMAReport()'s hardcoded per-county market-data object is explicitly
// "// Mock market data" and renders a fabricated "OMARI Market Index Q2
// 2026" -- a known, already-tracked issue (see tests/landlord-portal.test.js's
// own comment on it), not something this extraction was asked to fix. Checked
// tests/no-fabricated-market-content.test.js specifically, since it exists
// for exactly this shape of defect: it asserts on the removed Market Trends
// page and BLOG_ARTICLES, neither of which this file touches, and does not
// pin runCMAReport()'s body or the county data object to app.js's source
// text. Moving it here is a pure relocation, not a fix and not a new
// violation.
//
// ── Hoisting/timing trap ──────────────────────────────────────────────────
// Checked explicitly, as WI-21/WI-22 each did for their own scope: every
// function below runs only from an onclick="" handler, an oninput="" /
// onchange="", an async fetch callback, or another function in that same
// call chain -- never from this module's own top-level evaluation. There is
// no IIFE, no bare top-level function call, and no top-level statement here
// beyond plain var/let/const initializations to static literals.
//
// T, OM2, CM, navigate() (wraps window.SP, used once by closeAgentPortal()),
// normalizeKenyanPhone, crmAuthHeaders, getPropertyCache, getDemoProperties,
// fmtM, closePortalSidebar, and unlockBodyScroll all come from
// ui-primitives.js. escapeHtml comes from rendering.js. ldpTenantInitials
// comes from landlord.js (sibling leaf module -- safe, since landlord.js does
// not import anything from this file).

import { hasTour } from '../../shared/property-tour.js';
import { avatarHtml } from './rendering.js';
import {
  T, OM2, CM, navigate, normalizeKenyanPhone, crmAuthHeaders,
  getPropertyCache, getDemoProperties, fmtM, closePortalSidebar, unlockBodyScroll,
  setAvatarVerifiedRing, loadNotifications, renderNotifList,
  showLoadError, balanceLoadFailed,
} from './ui-primitives.js';
import { openPortalInbox } from './portal-inbox.js';
import { escapeHtml } from './rendering.js';
import { agentFeaturingLine } from '../../shared/featuring.js';
import { commissionStatusLabel, commissionModeNote } from './commission-wording.js';
import { viewingListingLabel, viewingListingOptions } from './listing-pickers.js';
import { ldpTenantInitials } from './landlord.js';
import { downloadCsv } from './download.js';
import { leadSourceBadgeHtml, leadOriginHtml, loadLeadSources } from './lead-sources-ui.js';
import { fetchPlan, planCardHtml, planStripHtml, startPlanPayment } from './plan-billing.js';
import { listingInterestText } from './listing-interest.js';

// ══════════════════════════════════════════════════════════════
// AGENT CRM — Lead Pipeline, Viewings, Commissions, EARB, Performance
// ══════════════════════════════════════════════════════════════

// ── CRM state ──────────────────────────────────────────────────────────────
const CRM_STAGES = [
  { id: 'new_inquiry',   label: 'New Inquiry',    color: 'var(--d-grey,#6B7280)' },
  { id: 'qualified',     label: 'Qualified',      color: 'var(--d-blue,#2563EB)' },
  { id: 'viewing_booked',label: 'Viewing Booked', color: 'var(--d-violet,#7C3AED)' },
  { id: 'viewed',        label: 'Viewed',         color: 'var(--d-amber,#D97706)' },
  { id: 'offer_made',    label: 'Offer Made',     color: 'var(--d-red,#DC2626)' },
  { id: 'closed',        label: 'Closed ✓',       color: 'var(--d-green,#059669)' },
  { id: 'lost',          label: 'Lost',           color: '#9CA3AF' },
];

const NEXT_ACTION = {
  new_inquiry:    '📞 Call within 1 hour to qualify',
  qualified:      '📅 Schedule a property viewing',
  viewing_booked: '📱 Send reminder 24h before viewing',
  viewed:         '💬 Follow up — send 3 similar listings',
  offer_made:     '📄 Prepare offer letter via DocuSeal',
  closed:         '🎉 Record commission & request referral',
  lost:           '📝 Log reason — add to nurture list',
};

// CRM data — loaded from /api/crm/*
let CRM_LEADS = [];
let CRM_VIEWINGS = [];
let CRM_COMMISSIONS = [];
let CRM_LISTINGS = [];
let CRM_REQUESTS = [];
let CRM_LOADED = false;
// WI-47: the server's own stats object, not a client-computed estimate --
// same reasoning as the ledger balance tiles elsewhere in this app.
let CRM_COMMISSION_STATS = { earned_this_month: 0, pending_total: 0 };
// Agora Prasis Group agents are paid commission through OMARI: their deals
// wait as expected income until an admin verifies them, then they withdraw.
// Everyone else's deals are their own records (server/companyAgents.js).
let CRM_COMPANY_AGENT = false;

async function loadCRMData(force) {
  if (CRM_LOADED && !force) return;
  try {
    const [leadsRes, viewingsRes, commRes, listingsRes] = await Promise.all([
      fetch('/api/crm/leads', { headers: crmAuthHeaders() }),
      fetch('/api/crm/viewings', { headers: crmAuthHeaders() }),
      fetch('/api/crm/commissions', { headers: crmAuthHeaders() }),
      fetch('/api/listings/mine', { headers: crmAuthHeaders() }),
    ]);
    CRM_LEADS = leadsRes.ok ? await leadsRes.json() : [];
    CRM_VIEWINGS = viewingsRes.ok ? await viewingsRes.json() : [];
    const commData = commRes.ok ? await commRes.json() : { commissions: [] };
    CRM_COMMISSIONS = commData.commissions || [];
    CRM_COMMISSION_STATS = commData.stats || CRM_COMMISSION_STATS;
    CRM_COMPANY_AGENT = commData.company_agent === true;
    CRM_LISTINGS = listingsRes.ok ? await listingsRes.json() : [];
    // Feeds openShareModal()/shareTo*() -- they all read a real listing from
    // REAL_PROPERTIES_CACHE by id. Without this, sharing one of the agent's
    // own listings from "My Listings" would have nothing real to find. Same
    // reason as landlord.js's ldpLoadAll()'s identical line.
    CRM_LISTINGS.forEach(function (l) { getPropertyCache()[l.id] = l; });
    CRM_LOADED = true;
  } catch (err) {
    console.error('Failed to load CRM data:', err);
    T('Unable to load CRM data — check your connection');
  }
}

// ── Tab switcher ────────────────────────────────────────────────────────────
export async function setCRMTab(tab, navEl) {
  closePortalSidebar(); // tapping a nav item closes the mobile drawer
  // navEl is omitted on programmatic calls (e.g. the initial default tab) --
  // in that case leave whatever's currently marked active alone, matching ldpNav().
  if (navEl) {
    document.querySelectorAll('#agent-portal .ldp-nav-item').forEach(t => t.classList.remove('ldp-active'));
    navEl.classList.add('ldp-active');
    const grp = navEl.closest('.ldp-nav-group'); if (grp) grp.classList.remove('collapsed');
  }
  ['pipeline','leads','viewings','requests','sources','messages','commission','earb','performance','market','listings','plan'].forEach(p => {
    const el = document.getElementById('crm-panel-' + p);
    if (el) el.style.display = p === tab ? '' : 'none';
  });
  window.viewChanged?.();
  // Messages doesn't need the CRM's data, so it opens straight away.
  if (tab === 'messages') openPortalInbox('agp-msg-mount');
  // force:true -- every real tab switch should reflect current data (a newly
  // recorded commission, a lead added from another device), not whatever was
  // cached the first time this session's dashboard loaded (same fix as the
  // Landlord Portal's openLandlordPortal()).
  await loadCRMData(true);
  agpUpdateBadges();
  loadAgentAvatarRing();
  if (tab === 'pipeline')    renderKanban();
  if (tab === 'leads')       renderLeadsList(CRM_LEADS);
  if (tab === 'viewings')    renderViewings();
  if (tab === 'requests')    renderAgentRequests();
  if (tab === 'sources')     loadLeadSources();
  if (tab === 'commission')  { renderCommissions(); commLoadBalance(); }
  if (tab === 'performance') renderPerformance();
  if (tab === 'earb')        { loadEARBStatus(); if (typeof window.loadAgentIdCard === 'function') window.loadAgentIdCard(); }
  if (tab === 'listings')    renderMyListings();
  loadAgentPlan();
}

// ── Plan & Billing (shared/plans.js) ─────────────────────────────────────────
// Refreshed on every tab switch so the strip at the top of the dashboard and
// the Plan & Billing card always agree with the server.
export async function loadAgentPlan() {
  const plan = await fetchPlan();
  const strip = document.getElementById('agp-plan-strip');
  if (strip) strip.innerHTML = plan ? planStripHtml(plan, "setCRMTab('plan',document.getElementById('agp-nav-plan'))") : '';
  const card = document.getElementById('agp-plan-card');
  if (card) card.innerHTML = planCardHtml(plan, 'agpPayPlan');
}
window.loadAgentPlan = loadAgentPlan;

export function agpPayPlan(interval) {
  return startPlanPayment(interval, loadAgentPlan);
}
window.agpPayPlan = agpPayPlan;

// Status pill colors mirror the ones already used for booking/verification
// statuses elsewhere in the CRM -- gold for pending review, green for live,
// red for rejected, matching the platform's own moderation vocabulary
// (server/routes/admin/listings.js: pending/live/rejected).
var LISTING_STATUS_STYLE = {
  pending:  { bg: '#FFF3CD', color: '#7A5B00', label: 'Pending Review' },
  live:     { bg: '#E3F5EE', color: '#1D7A5F', label: 'Live' },
  rejected: { bg: '#FBE3E3', color: '#A32020', label: 'Rejected' },
  unlisted: { bg: 'var(--sur2)', color: 'var(--stone)', label: 'Unlisted' },
};

// Unlist hides a listing from the public site without deleting it; Relist
// puts it back (live again if it was live, else back to review).
function listingVisibilityButton(row) {
  if (row.status === 'live' || row.status === 'pending') {
    return '<button class="btn bg" type="button" style="font-size:11px;padding:6px 10px;flex-shrink:0;" onclick="agpChangeListingVisibility(' + row.id + ',\'unlist\')">Unlist</button>';
  }
  if (row.status === 'unlisted') {
    return '<button class="btn bp" type="button" style="font-size:11px;padding:6px 10px;flex-shrink:0;" onclick="agpChangeListingVisibility(' + row.id + ',\'relist\')">Relist</button>';
  }
  return '';
}

export async function agpChangeListingVisibility(id, action) {
  if (action === 'unlist' && !confirm('Unlist this listing? It will stop showing on OMARI straight away. Its photos, enquiries and bookings stay, and you can relist it any time.')) return;
  try {
    const res = await fetch('/api/listings/' + id + '/' + action, { method: 'POST', headers: crmAuthHeaders() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { T(data.error || 'Could not change this listing. Please try again.'); return; }
    T(data.message);
    refreshAgentListings();
  } catch (err) {
    T('Could not reach OMARI. Check your connection and try again.');
  }
}
window.agpChangeListingVisibility = agpChangeListingVisibility;

function renderMyListings() {
  var list = document.getElementById('agp-listings-list');
  if (!list) return;
  if (!CRM_LISTINGS.length) {
    list.innerHTML = '<div style="background:var(--sur2);border-radius:var(--r);padding:16px;border:1px solid var(--bdr);font-size:13px;color:var(--stone);">You haven\'t listed any properties yet.</div>';
    return;
  }
  list.innerHTML = CRM_LISTINGS.map(function (row) {
    var st = LISTING_STATUS_STYLE[row.status] || { bg: 'var(--sur2)', color: 'var(--stone)', label: row.status };
    var priceLabel = 'KES ' + Number(row.price).toLocaleString() + (row.type === 'rent' ? '/mo' : row.type === 'stay' ? '/night' : '');
    var verificationLabel = row.verification_tier === 'verified'
      ? ' · Ownership verified'
      : row.verification_tier === 'rejected' ? ' · Ownership verification rejected' : '';
    var cover = row.cover_photo ? '<img src="' + row.cover_photo + '" style="width:64px;height:52px;object-fit:cover;border-radius:8px;flex-shrink:0;">' : '<div style="width:64px;height:52px;border-radius:8px;background:var(--sur2);display:flex;align-items:center;justify-content:center;font-size:20px;flex-shrink:0;">🏠</div>';
    return '<div style="display:flex;flex-wrap:wrap;align-items:center;gap:14px;background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:12px 14px;margin-bottom:10px;">'
      + cover
      + '<div style="flex:1;min-width:0;">'
        + '<div style="font-size:13.5px;font-weight:700;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + escapeHtml(row.title) + '</div>'
        + '<div style="font-size:12px;color:var(--stone);margin-top:2px;">' + escapeHtml(row.town || row.area || '') + (row.county ? ', ' + escapeHtml(row.county) : '') + ' · ' + priceLabel + escapeHtml(verificationLabel) + '</div>'
        + '<div style="font-size:12px;color:var(--text);margin-top:4px;" title="Views count each visitor once per visit; likes are people who saved this listing">' + escapeHtml(listingInterestText(row)) + '</div>'
      + '</div>'
      + '<div style="font-size:11px;font-weight:700;padding:4px 10px;border-radius:20px;background:' + st.bg + ';color:' + st.color + ';white-space:nowrap;">' + st.label + '</div>'
      + (row.status === 'unlisted' ? '' : '<button class="btn bg" style="font-size:11px;padding:6px 10px;flex-shrink:0;" onclick="openShareModal(' + row.id + ')" title="Share this listing">📢 Share</button>')
      + '<button class="btn bg" style="font-size:11px;padding:6px 10px;flex-shrink:0;" onclick="openTourEditor(' + Number(row.id) + ')">🚪 ' + (hasTour(row) ? 'Edit tour' : 'Add tour') + '</button>'
      + listingVisibilityButton(row)
    + '</div>';
  }).join('');
}

export async function refreshAgentListings() {
  try {
    const res = await fetch('/api/listings/mine', { headers: crmAuthHeaders() });
    if (!res.ok) throw new Error(`Request failed (${res.status})`);
    CRM_LISTINGS = await res.json();
    CRM_LISTINGS.forEach(function (l) { getPropertyCache()[l.id] = l; });
    renderMyListings();
  } catch (err) {
    console.error('Failed to refresh agent listings:', err);
    T('Unable to refresh your listings — check your connection');
  }
}

function agpUpdateBadges() {
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  const newLeads = CRM_LEADS.filter(l => l.stage === 'new_inquiry').length;
  const pendingViewings = CRM_VIEWINGS.filter(v => v.status === 'pending').length;
  set('agp-badge-leads', newLeads);
  set('agp-badge-viewings', pendingViewings);
  const name = (window.currentUser && window.currentUser.name) || 'Agent';
  set('agp-user-name', name);
  { const av = document.getElementById('agp-user-avatar'); if (av) av.innerHTML = avatarHtml(name, window.currentUser?.avatar_url); }

  // WI-47: a real, data-driven line instead of the same fixed sentence
  // every time -- same shape as Provider/Host Dashboard's own subtitle,
  // built from data this function already has in hand.
  const info = document.getElementById('agp-topbar-info');
  if (info) {
    const parts = [];
    if (newLeads > 0) parts.push(newLeads + (newLeads === 1 ? ' new lead' : ' new leads'));
    if (pendingViewings > 0) parts.push(pendingViewings + (pendingViewings === 1 ? ' viewing pending' : ' viewings pending'));
    const sub = parts.length ? parts.join(' · ') : 'Lead pipeline, commissions, viewings & EARB compliance';
    info.innerHTML = '<div class="ldp-topbar-title">OMARI Agent CRM</div>'
      + '<div class="ldp-topbar-sub">' + sub + '</div>';
  }
}

// Verified ring on the dashboard avatar. Uses the licence status, the same source admin approval
// writes to agents.verified, so the ring matches the verified badge buyers see. Not verified, or
// the request fails, shows the grey ring.
async function loadAgentAvatarRing() {
  try {
    const res = await fetch('/api/crm/licence', { headers: crmAuthHeaders() });
    const licence = res.ok ? await res.json() : null;
    setAvatarVerifiedRing('agp-user-avatar', !!licence && licence.status === 'verified');
  } catch (err) {
    setAvatarVerifiedRing('agp-user-avatar', false);
  }
}


export function agpSearchLeads(q) {
  if (!q.trim()) return;
  setCRMTab('leads', document.getElementById('agp-nav-leads'));
  const leadSearchInput = document.getElementById('lead-search');
  if (leadSearchInput) leadSearchInput.value = q;
  filterLeads(q);
}

export function closeAgentPortal() {
  document.getElementById('agent-portal')?.classList.remove('open');
  document.body.classList.remove('agent-mode');
  unlockBodyScroll();
  closePortalSidebar();
  if (document.getElementById('agent-dashboard')?.classList.contains('act')) {
    navigate('home');
  }
}

// ── KANBAN PIPELINE ─────────────────────────────────────────────────────────
export function renderKanban() {
  const board = document.getElementById('kanban-board');
  if (!board) return;
  board.innerHTML = CRM_STAGES.map(stage => {
    const leads = CRM_LEADS.filter(l => l.stage === stage.id);
    const cards = leads.map(l => `
      <div style="background:var(--bg);border:1px solid var(--bdr);border-radius:10px;padding:10px;margin-bottom:8px;cursor:pointer;" onclick="openLeadDetail(${l.id})">
        <div style="font-size:12.5px;font-weight:600;color:var(--text);margin-bottom:3px;">${escapeHtml(l.name)}</div>
        <div style="margin-bottom:5px;">${leadSourceBadgeHtml(l.source)}</div>
        <div style="font-size:11px;color:var(--stone);margin-bottom:6px;">${escapeHtml(l.phone)}</div>
        ${l.preferred_location ? `<div style="font-size:11px;color:var(--stone);">📍 ${escapeHtml(l.preferred_location)}</div>` : ''}
        ${l.budget_max ? `<div style="font-size:11px;color:var(--stone);">💰 Up to ${fmtM(l.budget_max)}</div>` : ''}
        <div style="display:flex;gap:5px;margin-top:8px;flex-wrap:wrap;">
          ${stage.id !== 'closed' && stage.id !== 'lost' ? `<button onclick="event.stopPropagation();moveLeadForward(${l.id})" style="flex:1;padding:4px 6px;font-size:10px;background:${stage.color};color:var(--on-accent,#fff);border:none;border-radius:5px;cursor:pointer;">→ Next</button>` : ''}
          <button onclick="event.stopPropagation();waLeadChat(${l.id})" style="flex:1;padding:4px 6px;font-size:10px;background:var(--f-wa,#25D366);color:#fff;border:none;border-radius:5px;cursor:pointer;">📱 WA</button>
        </div>
      </div>`).join('');
    return `
      <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:12px;min-height:200px;">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">
          <div style="font-size:11px;font-weight:700;color:${stage.color};text-transform:uppercase;letter-spacing:.05em;">${stage.label}</div>
          <div style="background:${stage.color};color:var(--on-accent,#fff);border-radius:10px;padding:1px 7px;font-size:10px;font-weight:700;">${leads.length}</div>
        </div>
        <div style="font-size:10px;color:var(--stone);margin-bottom:10px;padding:6px;background:var(--sur2);border-radius:6px;line-height:1.4;">${NEXT_ACTION[stage.id] || ''}</div>
        ${cards || '<div style="font-size:11px;color:var(--stone);text-align:center;padding:20px 0;">No leads</div>'}
      </div>`;
  }).join('');
}

export async function moveLeadForward(leadId) {
  const lead = CRM_LEADS.find(l => l.id === leadId);
  if (!lead) return;
  const stages = CRM_STAGES.map(s => s.id);
  const idx = stages.indexOf(lead.stage);
  if (idx < stages.length - 2) { // don't auto-advance past 'offer_made'
    const newStage = stages[idx + 1];
    try {
      const res = await fetch(`/api/crm/leads/${leadId}/stage`, {
        method: 'PATCH', headers: crmAuthHeaders(), body: JSON.stringify({ stage: newStage }),
      });
      const data = await res.json();
      if (!res.ok) { T(data.error || 'Failed to update lead'); return; }
      lead.stage = newStage;
      renderKanban();
      T(`${lead.name} moved to ${CRM_STAGES[idx+1].label}`);
    } catch (err) { console.error(err); T('Unable to update lead — check your connection'); }
  }
}

export function waLeadChat(leadId) {
  const lead = CRM_LEADS.find(l => l.id === leadId);
  if (!lead) return;
  const phone = normalizeKenyanPhone(lead.phone);
  if (!phone) { T('No valid phone number on file for this lead'); return; }
  const msg = encodeURIComponent(`Hi ${lead.name.split(' ')[0]}, following up on your property inquiry from OMARI. Do you have time for a quick call?`);
  window.open(`https://wa.me/${phone}?text=${msg}`, '_blank');
}

// ── LEADS LIST ──────────────────────────────────────────────────────────────
export function renderLeadsList(leads) {
  const el = document.getElementById('leads-list');
  if (!el) return;
  if (!leads.length) {
    el.innerHTML = `<div style="text-align:center;padding:40px;"><div style="font-size:36px;margin-bottom:10px;">👥</div><div style="font-weight:600;margin-bottom:6px;">No leads yet</div><button class="btn bp" onclick="openAddLeadModal()">Add First Lead</button></div>`;
    return;
  }
  el.innerHTML = leads.map(l => {
    const stage = CRM_STAGES.find(s => s.id === l.stage) || CRM_STAGES[0];
    return `
    <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:14px;margin-bottom:10px;display:flex;align-items:center;gap:14px;flex-wrap:wrap;">
      <div style="width:38px;height:38px;border-radius:50%;background:${stage.color};display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:700;color:var(--on-accent,#fff);flex-shrink:0;">${escapeHtml((l.name || '?').charAt(0))}</div>
      <div style="flex:1;min-width:160px;">
        <div style="font-size:13px;font-weight:600;margin-bottom:2px;">${escapeHtml(l.name)}</div>
        <div style="font-size:12px;color:var(--stone);">${escapeHtml(l.phone)} · <span style="color:${stage.color};font-weight:600;">${escapeHtml(stage.label)}</span></div>
        <div style="font-size:11.5px;color:var(--stone);margin-top:3px;">${escapeHtml(l.preferred_location || '—')} · ${escapeHtml(l.property_type || 'Any')} · Budget: ${l.budget_max ? 'KES '+fmtM(l.budget_max) : '—'}</div>
      </div>
      <div style="font-size:11px;color:var(--stone);text-align:right;min-width:70px;">${leadSourceBadgeHtml(l.source)}<br>${escapeHtml(l.created_at ? new Date(l.created_at).toLocaleDateString('en-KE') : '')}</div>
      <div style="display:flex;gap:6px;">
        <button onclick="waLeadChat(${l.id})" style="padding:6px 10px;font-size:11px;background:var(--f-wa,#25D366);color:#fff;border:none;border-radius:7px;cursor:pointer;">📱 WA</button>
        <button onclick="openLeadDetail(${l.id})" style="padding:6px 10px;font-size:11px;background:var(--sur2);color:var(--text);border:1px solid var(--bdr);border-radius:7px;cursor:pointer;">View →</button>
      </div>
    </div>`;
  }).join('');
}

export function filterLeads(q) {
  const filtered = CRM_LEADS.filter(l =>
    l.name.toLowerCase().includes(q.toLowerCase()) || l.phone.includes(q));
  renderLeadsList(filtered);
}
export function filterLeadsByStage(stage) {
  renderLeadsList(stage ? CRM_LEADS.filter(l => l.stage === stage) : CRM_LEADS);
}
export function filterLeadsBySource(src) {
  renderLeadsList(src ? CRM_LEADS.filter(l => l.source === src) : CRM_LEADS);
}

// The lead's own page: who they are, where they came from (the ad, form or
// chat that brought them in) and what to do next.
export function openLeadDetail(leadId) {
  const lead = CRM_LEADS.find(l => l.id === leadId);
  if (!lead) return;
  const stage = CRM_STAGES.find(s => s.id === lead.stage) || CRM_STAGES[0];
  let modal = document.getElementById('m-lead-detail');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'm-lead-detail';
    modal.className = 'mo';
    modal.addEventListener('click', e => { if (e.target === modal) CM('m-lead-detail'); });
    document.body.appendChild(modal);
  }
  const listing = lead.matched_listing_id ? CRM_LISTINGS.find(x => String(x.id) === String(lead.matched_listing_id)) : null;
  const fields = [
    ['Phone', lead.phone], ['Email', lead.email], ['Stage', stage.label],
    ['Area', lead.preferred_location], ['Type', lead.property_type],
    ['Budget', lead.budget_max ? 'Up to KES ' + fmtM(lead.budget_max) : null],
    ['Listing', listing ? listing.title : (lead.matched_listing_id ? 'Listing #' + lead.matched_listing_id : null)],
  ].filter(([, v]) => v);
  modal.innerHTML = `<div class="md" style="max-width:520px;" role="dialog" aria-modal="true" aria-labelledby="lead-detail-name">
    <div class="mh"><div class="mt" id="lead-detail-name">${escapeHtml(lead.name)}</div><button class="mx" aria-label="Close" onclick="CM('m-lead-detail')">✕</button></div>
    <div class="mb">
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:12px;">${leadSourceBadgeHtml(lead.source)}<span style="font-size:12px;color:${stage.color};font-weight:600;">${escapeHtml(stage.label)}</span></div>
      <div class="lead-came-from"><div style="font-weight:600;font-size:12.5px;">Came from</div><div id="lead-detail-origin" style="font-size:12.5px;color:var(--stone);">${leadOriginHtml(lead)}</div></div>
      <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 14px;margin:14px 0;">
        ${fields.map(([k, v]) => `<div><div style="font-size:11.5px;color:var(--stone);">${escapeHtml(k)}</div><div style="font-size:13px;font-weight:600;overflow-wrap:anywhere;">${escapeHtml(String(v))}</div></div>`).join('')}
      </div>
      ${lead.notes ? `<div style="font-size:12.5px;white-space:pre-line;background:var(--sur2);border-radius:10px;padding:10px 12px;margin-bottom:12px;">${escapeHtml(lead.notes)}</div>` : ''}
      <div id="lead-detail-extra"></div>
      <div style="font-size:12px;color:var(--stone);margin-bottom:12px;">${escapeHtml(NEXT_ACTION[lead.stage] || '')}</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button type="button" class="btn bp" onclick="waLeadChat(${Number(lead.id)})">Reply on WhatsApp</button>
        ${lead.stage !== 'closed' && lead.stage !== 'lost' ? `<button type="button" class="btn bg" onclick="CM('m-lead-detail');moveLeadForward(${Number(lead.id)})">Move to next stage</button>` : ''}
      </div>
    </div>
  </div>`;
  OM2('m-lead-detail');
  if (typeof window.onLeadDetailOpen === 'function') window.onLeadDetailOpen(lead);
}

export function openAddLeadModal() { OM2('m-add-lead'); }

export async function submitNewLead() {
  const name  = document.getElementById('nl-name')?.value.trim();
  const phone = document.getElementById('nl-phone')?.value.trim();
  if (!name || !phone) { T('Name and phone are required'); return; }
  const payload = {
    name, phone,
    email:              document.getElementById('nl-email')?.value.trim(),
    source:             document.getElementById('nl-source')?.value,
    property_type:      document.getElementById('nl-ptype')?.value,
    preferred_location: document.getElementById('nl-location')?.value.trim(),
    budget_min:         Number(document.getElementById('nl-bmin')?.value) || null,
    budget_max:         Number(document.getElementById('nl-bmax')?.value) || null,
    notes:              document.getElementById('nl-notes')?.value.trim(),
  };
  try {
    const res = await fetch('/api/crm/leads', { method: 'POST', headers: crmAuthHeaders(), body: JSON.stringify(payload) });
    const data = await res.json();
    if (!res.ok) { T(data.error || 'Failed to add lead'); return; }
    CRM_LEADS.unshift({ id: data.id, stage: 'new_inquiry', created_at: new Date().toISOString(), ...payload });
    CM('m-add-lead');
    T(`Lead added: ${name} ✓`);
    // Refresh visible tab
    if (document.getElementById('crm-panel-pipeline')?.style.display !== 'none') renderKanban();
    if (document.getElementById('crm-panel-leads')?.style.display !== 'none')    renderLeadsList(CRM_LEADS);
  } catch (err) { console.error(err); T('Unable to add lead — check your connection'); }
}

// ── VIEWINGS ────────────────────────────────────────────────────────────────
export function renderViewings() {
  const el = document.getElementById('viewings-list');
  if (!el) return;
  const leadSelect = document.getElementById('view-lead-id');
  if (leadSelect) {
    const keepLead = leadSelect.value;
    leadSelect.innerHTML = '<option value="">Select lead…</option>' +
      CRM_LEADS.filter(l => !['closed','lost'].includes(l.stage))
        .map(l => `<option value="${l.id}">${escapeHtml(l.name)} — ${escapeHtml(String(l.stage || '').replace(/_/g,' '))}</option>`).join('');
    if (keepLead && leadSelect.querySelector(`option[value="${keepLead}"]`)) leadSelect.value = keepLead;
  }
  renderViewingListingOptions();
  el.innerHTML = CRM_VIEWINGS.map(v => {
    const lead = CRM_LEADS.find(l => l.id === v.lead_id);
    const dt   = new Date(v.scheduled_at);
    const statusColor = { confirmed: 'var(--d-green,#2A9D8F)', pending: '#C8A84B', completed: 'var(--d-grey,#6B7280)', ghosted: 'var(--d-red,#E63946)' };
    return `
    <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:14px;margin-bottom:10px;">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:8px;">
        <div>
          <div style="font-size:13px;font-weight:600;">${lead?.name || 'Unknown Lead'}</div>
          <div style="font-size:12px;color:var(--stone);">${escapeHtml(viewingListingName(v.listing_id))} · ${dt.toLocaleDateString('en-KE',{weekday:'short',month:'short',day:'numeric'})} at ${dt.toLocaleTimeString('en-KE',{hour:'2-digit',minute:'2-digit'})}</div>
        </div>
        <div style="display:flex;align-items:center;gap:8px;">
          <span style="font-size:11px;color:${statusColor[v.status] || 'var(--d-grey,#666)'};font-weight:600;text-transform:uppercase;">${v.status}</span>
          ${v.deposit_paid ? '<span style="font-size:11px;background:#E8F5E9;color:var(--p-green,#2A9D8F);padding:2px 8px;border-radius:10px;">✓ KES 500 deposit</span>' : '<span style="font-size:11px;background:#FFF3CD;color:#633806;padding:2px 8px;border-radius:10px;">⏳ No deposit</span>'}
        </div>
      </div>
      <div style="margin-top:10px;display:flex;gap:6px;flex-wrap:wrap;">
        <button onclick="markViewingStatus(${v.id},'completed')" style="font-size:11px;padding:5px 10px;background:var(--f-green,#2A9D8F);color:#fff;border:none;border-radius:6px;cursor:pointer;">✓ Completed</button>
        <button onclick="markViewingStatus(${v.id},'ghosted')" style="font-size:11px;padding:5px 10px;background:var(--f-red,#E63946);color:#fff;border:none;border-radius:6px;cursor:pointer;">👻 No-show</button>
        <button onclick="waLeadChat(${v.lead_id})" style="font-size:11px;padding:5px 10px;background:var(--f-wa,#25D366);color:#fff;border:none;border-radius:6px;cursor:pointer;">📱 Remind</button>
      </div>
    </div>`;
  }).join('') || '<div style="color:var(--stone);font-size:13px;padding:20px 0;">No viewings scheduled</div>';

  // Stats
  const scheduled  = CRM_VIEWINGS.length;
  const completed  = CRM_VIEWINGS.filter(v => v.status === 'completed').length;
  const ghosted    = CRM_VIEWINGS.filter(v => v.status === 'ghosted').length;
  const ghostRate  = scheduled > 0 ? Math.round((ghosted/scheduled)*100) : 0;
  const ss = document.getElementById('v-stat-scheduled'); if(ss) ss.textContent = scheduled;
  const sc = document.getElementById('v-stat-completed'); if(sc) sc.textContent = completed;
  const sg = document.getElementById('v-stat-ghost');     if(sg) sg.textContent = ghostRate + '%';
}

// The open pool is shared between agents; claiming a request assigns its
// follow-up to one agent before exposing contact actions.
export async function renderAgentRequests() {
  const el = document.getElementById('agp-requests-list');
  if (!el) return;
  try {
    const res = await fetch('/api/requests', { headers: crmAuthHeaders() });
    if (!res.ok) throw new Error(`Could not load property requests (${res.status})`);
    CRM_REQUESTS = await res.json();
  } catch (err) {
    console.error('Failed to load requests:', err);
    el.innerHTML = '<div style="color:var(--stone);font-size:13px;padding:20px 0;">Unable to load requests. Please try again.</div>';
    return;
  }

  const badge = document.getElementById('agp-badge-requests');
  if (badge) badge.textContent = CRM_REQUESTS.length;

  el.innerHTML = CRM_REQUESTS.map(r => {
    const digits = normalizeKenyanPhone(r.contact_phone);
    const validPhone = /^254[17]\d{8}$/.test(digits || '');
    const claimedByMe = Number(r.claimed_by_agent_id) === Number(window.currentUser?.id);
    const claimedByOther = r.claimed_by_agent_id != null && !claimedByMe;
    const contactActions = claimedByMe
      ? `${validPhone ? `<a href="tel:+${digits}" style="font-size:11px;padding:5px 10px;background:var(--dark);color:var(--cream);border-radius:6px;text-decoration:none;">📞 Call</a><a href="https://wa.me/${digits}" target="_blank" rel="noopener noreferrer" style="font-size:11px;padding:5px 10px;background:var(--f-wa,#25D366);color:#fff;border-radius:6px;text-decoration:none;">📱 WhatsApp</a>` : '<span style="font-size:11px;color:var(--stone);">No valid phone number</span>'}
         <button class="btn bp" style="font-size:11px;padding:5px 10px;" onclick="openRequestConversation(${Number(r.id)})">💬 Message</button>
         <button class="btn bg" style="font-size:11px;padding:5px 10px;" onclick="releasePropertyRequest(${Number(r.id)})">Release</button>`
      : claimedByOther
        ? '<span style="font-size:11px;color:var(--stone);">Claimed by another agent</span>'
        : `<button class="btn bp" style="font-size:11px;padding:5px 10px;" onclick="claimPropertyRequest(${Number(r.id)})">Claim request</button>`;
    return `
    <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:14px;margin-bottom:10px;">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:8px;">
        <div>
          <div style="font-size:13px;font-weight:600;">${escapeHtml(window.requestSummary(r))}</div>
          <div style="font-size:12px;color:var(--stone);">💰 ${escapeHtml(window.requestBudgetLabel(r))} · By ${escapeHtml(r.contact_name)}</div>
          ${window.requestChipsHtml ? window.requestChipsHtml(r) : ''}
        </div>
        <span style="font-size:10px;padding:2px 8px;border-radius:20px;background:var(--sur2);color:var(--stone);border:1px solid var(--bdr);">${escapeHtml(r.req_type.toUpperCase())}</span>
      </div>
      <div style="margin-top:10px;display:flex;gap:6px;flex-wrap:wrap;">${contactActions}</div>
    </div>`;
  }).join('') || '<div style="color:var(--stone);font-size:13px;padding:20px 0;">No open requests right now</div>';
}

export async function claimPropertyRequest(requestId) {
  try {
    const res = await fetch(`/api/requests/${Number(requestId)}/claim`, {
      method: 'POST', headers: crmAuthHeaders(),
    });
    const data = await res.json();
    if (!res.ok) {
      T(data.error || 'Unable to claim this request');
      await renderAgentRequests();
      return;
    }
    T(data.message);
    await renderAgentRequests();
  } catch (err) {
    console.error('Failed to claim property request:', err);
    T('Unable to claim this request — check your connection');
  }
}

export async function releasePropertyRequest(requestId) {
  if (!window.confirm('Release this request back to the agent pool?')) return;
  try {
    const res = await fetch(`/api/requests/${Number(requestId)}/claim`, {
      method: 'DELETE', headers: crmAuthHeaders(),
    });
    const data = await res.json();
    if (!res.ok) { T(data.error || 'Unable to release this request'); return; }
    T(data.message);
    await renderAgentRequests();
  } catch (err) {
    console.error('Failed to release property request:', err);
    T('Unable to release this request — check your connection');
  }
}

export function openRequestConversation(requestId) {
  const row = CRM_REQUESTS.find(request => Number(request.id) === Number(requestId));
  if (!row || Number(row.claimed_by_agent_id) !== Number(window.currentUser?.id)) {
    T('Claim this request before messaging the requester');
    return;
  }
  if (typeof window.startRequestConversation !== 'function') {
    T('In-app messaging is unavailable right now');
    return;
  }
  window.startRequestConversation(row.id, row.user_id, row.contact_name);
}

export function agpToggleNotifications(e) {
  if (e) e.stopPropagation();
  const panel = document.getElementById('agp-notif-panel');
  if (!panel) return;
  if (panel.classList.contains('open')) { agpCloseNotifications(); return; }
  loadNotifications().then(renderNotifList);
  panel.classList.add('open');
  setTimeout(() => {
    document.addEventListener('click', agpCloseNotifOutside, { once: true });
  }, 0);
}

function agpCloseNotifOutside(e) {
  const panel = document.getElementById('agp-notif-panel');
  const button = document.getElementById('agp-notif-btn');
  if (panel && !panel.contains(e.target) && (!button || !button.contains(e.target))) {
    panel.classList.remove('open');
  }
}

export function agpCloseNotifications() {
  document.getElementById('agp-notif-panel')?.classList.remove('open');
}

// The Schedule a Viewing form names the listing from the agent's own
// listings (CRM_LISTINGS, loaded with the rest of the CRM) instead of a typed
// id. Picking a lead fills in the listing they enquired about
// (leads.matched_listing_id); an agent with one listing has it picked already.
function viewingListingName(listingId) {
  const l = CRM_LISTINGS.find(x => String(x.id) === String(listingId));
  return l ? viewingListingLabel(l) : 'Listing #' + listingId;
}

function renderViewingListingOptions(selectedId) {
  const sel = document.getElementById('view-listing-id');
  if (!sel) return;
  const opts = viewingListingOptions(CRM_LISTINGS, selectedId != null ? selectedId : sel.value);
  sel.innerHTML = opts.html;
  sel.disabled = opts.empty;
  sel.value = opts.selected;
}

export function onViewingLeadChange() {
  const leadId = document.getElementById('view-lead-id')?.value;
  const lead = CRM_LEADS.find(l => String(l.id) === String(leadId));
  if (lead && lead.matched_listing_id) renderViewingListingOptions(lead.matched_listing_id);
}

export async function scheduleViewing() {
  const leadId   = Number(document.getElementById('view-lead-id')?.value);
  const listingId= Number(document.getElementById('view-listing-id')?.value);
  const datetime = document.getElementById('view-datetime')?.value;
  if (!leadId) { T('Choose the lead this viewing is for'); return; }
  if (!listingId) { T('Choose the listing to view'); return; }
  if (!datetime) { T('Choose the date and time of the viewing'); return; }
  try {
    const res = await fetch('/api/crm/viewings', {
      method: 'POST', headers: crmAuthHeaders(),
      body: JSON.stringify({ lead_id: leadId, listing_id: listingId, scheduled_at: datetime }),
    });
    const data = await res.json();
    if (!res.ok) { T(data.error || 'Failed to schedule viewing'); return; }
    CRM_VIEWINGS.push({ id: data.id, lead_id: leadId, listing_id: listingId, scheduled_at: datetime, status: 'pending', deposit_paid: false, deposit_amount: 500 });
    const lead = CRM_LEADS.find(l => l.id === leadId);
    if (lead) lead.stage = 'viewing_booked';
    renderViewings();
    T('Viewing scheduled! WhatsApp reminder will be sent 24h before ✓');
  } catch (err) { console.error(err); T('Unable to schedule viewing — check your connection'); }
}

export async function markViewingStatus(viewingId, status) {
  const v = CRM_VIEWINGS.find(x => x.id === viewingId);
  if (!v) return;
  try {
    const res = await fetch(`/api/crm/viewings/${viewingId}`, {
      method: 'PATCH', headers: crmAuthHeaders(), body: JSON.stringify({ status }),
    });
    const data = await res.json();
    if (!res.ok) { T(data.error || 'Failed to update viewing'); return; }
    v.status = status;
    if (status === 'completed') {
      const lead = CRM_LEADS.find(l => l.id === v.lead_id);
      if (lead) lead.stage = 'viewed';
    }
    renderViewings();
    T(status === 'completed' ? 'Viewing marked complete — lead moved to Viewed ✓' : 'Marked as no-show — deposit forfeited');
  } catch (err) { console.error(err); T('Unable to update viewing — check your connection'); }
}

// ── COMMISSIONS ──────────────────────────────────────────────────────────────
export function calcCommissionPreview() {
  const price = Number(document.getElementById('comm-price')?.value) || 0;
  const rate  = Number(document.getElementById('comm-rate')?.value) / 100 || 0;
  const comm  = Math.round(price * rate);
  const el = document.getElementById('comm-preview');
  if (el) el.textContent = 'KES ' + comm.toLocaleString();
}

export function renderCommissions() {
  const note = document.getElementById('comm-mode-note');
  if (note) { note.textContent = commissionModeNote(CRM_COMPANY_AGENT); note.style.display = ''; }
  const wd = document.getElementById('comm-withdraw-btn');
  if (wd) wd.style.display = CRM_COMPANY_AGENT ? '' : 'none';
  const pl = document.getElementById('comm-pending-label');
  if (pl) pl.textContent = CRM_COMPANY_AGENT ? 'Expected income' : 'Tracked deals';

  // Stats
  const paid    = CRM_COMMISSIONS.filter(c => c.status === 'verified');
  // "Pending" is a company agent's expected income, or an independent
  // agent's tracked deals (plus any from before tracking existed).
  const pending = CRM_COMMISSIONS.filter(c => c.status === 'pending' || c.status === 'tracked');
  const now     = new Date();
  const thisMonthPaid = paid.filter(c => {
    const d = new Date(c.paid_date || '');
    return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
  });
  const thisYearPaid = paid.filter(c => new Date(c.paid_date || '').getFullYear() === now.getFullYear());
  // commission_amount comes back from the API as a string (Postgres DECIMAL
  // columns are returned as strings, not numbers, by the pg driver) -- Number()
  // it before summing, or "+" silently concatenates instead of adding once
  // more than one row is involved.
  const monthTotal   = thisMonthPaid.reduce((s,c) => s + Number(c.commission_amount), 0);
  const pendingTotal = pending.reduce((s,c) => s + Number(c.commission_amount), 0);
  const ytdTotal     = thisYearPaid.reduce((s,c) => s + Number(c.commission_amount), 0);

  const cm = document.getElementById('comm-month');    if(cm) cm.textContent = 'KES ' + fmtM(monthTotal);
  const cp = document.getElementById('comm-pending');  if(cp) cp.textContent = 'KES ' + fmtM(pendingTotal);
  const cy = document.getElementById('comm-ytd');      if(cy) cy.textContent = 'KES ' + fmtM(ytdTotal);
  const cpipe = document.getElementById('comm-pipeline'); if(cpipe) cpipe.textContent = 'KES ' + fmtM(pendingTotal);

  const el = document.getElementById('commissions-list');
  if (!el) return;
  el.innerHTML = CRM_COMMISSIONS.map(c => {
    const statusColor = { verified: 'var(--d-green,#2A9D8F)', pending: '#C8A84B', tracked: 'var(--stone)', rejected: 'var(--d-red,#E63946)' };
    return `
    <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:14px;margin-bottom:10px;">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:8px;">
        <div>
          <div style="font-size:13px;font-weight:600;">${c.deal_type === 'sale' ? '🏠' : c.deal_type === 'rental' ? '🔑' : '🏨'} ${c.deal_type.charAt(0).toUpperCase()+c.deal_type.slice(1)} Deal</div>
          <div style="font-size:12px;color:var(--stone);">Property: KES ${Number(c.property_price).toLocaleString()} · Rate: ${(c.commission_rate*100).toFixed(1)}%</div>
          ${c.status === 'rejected' && c.rejection_reason ? `<div style="font-size:11px;color:var(--d-red,#E63946);margin-top:4px;">Reason: ${escapeHtml(c.rejection_reason)}</div>` : ''}
        </div>
        <div style="text-align:right;">
          <div style="font-size:15px;font-weight:700;font-family:'Playfair Display',serif;color:var(--text);">KES ${Number(c.commission_amount).toLocaleString()}</div>
          <span style="font-size:11px;color:${statusColor[c.status]};font-weight:600;text-transform:uppercase;">${escapeHtml(commissionStatusLabel(c.status, CRM_COMPANY_AGENT))}</span>
        </div>
      </div>
    </div>`;
  }).join('');
}

export async function recordCommission() {
  const price = Number(document.getElementById('comm-price')?.value);
  const rate  = Number(document.getElementById('comm-rate')?.value) / 100;
  const type  = document.getElementById('comm-deal-type')?.value;
  const expected_date = document.getElementById('comm-date')?.value || null;
  if (!price || !rate) { T('Please enter property price and commission rate'); return; }
  try {
    const res = await fetch('/api/crm/commissions', {
      method: 'POST', headers: crmAuthHeaders(),
      body: JSON.stringify({ deal_type: type, property_price: price, commission_rate: rate, expected_date }),
    });
    const data = await res.json();
    if (!res.ok) { T(data.error || 'Failed to record commission'); return; }
    CRM_COMMISSIONS.unshift({ id: data.id, deal_type: type, property_price: price, commission_rate: rate, commission_amount: data.commission_amount, status: data.status || 'pending', expected_date });
    renderCommissions();
    T(data.message ? data.message + ' ✓' : 'Commission deal recorded ✓');
  } catch (err) { console.error(err); T('Unable to record commission — check your connection'); }
}

// Commissions are marked paid by real admin verification now (see
// PATCH /api/admin/commissions/:id/verify), not agent self-report -- the old
// markCommPaid() sent an empty-body PATCH an agent could fire on their own
// deal with nothing actually checked. What an agent CAN do themselves is
// withdraw whatever the ledger has already verified as their own available
// balance, via the real payout flow below.
async function commLoadBalance() {
  try {
    const res = await fetch('/api/payouts/balance', { headers: crmAuthHeaders() });
    if (!res.ok) { balanceLoadFailed(['comm-balance-available', 'comm-balance-pending']); return; }
    const bal = await res.json();
    const set = (id, v) => { const el = document.getElementById(id); if (el) { el.textContent = 'KES ' + Number(v).toLocaleString(); el.title = ''; } };
    set('comm-balance-available', bal.available);
    set('comm-balance-pending', bal.pending);
  } catch (err) {
    console.error('Failed to load commission balance:', err);
    balanceLoadFailed(['comm-balance-available', 'comm-balance-pending']);
  }
}

export async function commExportCsv() {
  try {
    await downloadCsv('/api/crm/commissions.csv', `omari-commissions-${new Date().getFullYear()}.csv`, crmAuthHeaders());
  } catch (err) { console.error(err); T('Unable to export — check your connection'); }
}

export async function commWithdraw() {
  const availEl = document.getElementById('comm-balance-available');
  const amountStr = prompt('Withdraw how much? (KES)' + (availEl ? '\nAvailable: ' + availEl.textContent : ''));
  if (!amountStr) return;
  const amount = Number(amountStr);
  if (!Number.isFinite(amount) || amount <= 0) { T('Enter a valid amount'); return; }
  try {
    const res = await fetch('/api/payouts', { method: 'POST', headers: crmAuthHeaders(), body: JSON.stringify({ amount }) });
    const data = await res.json();
    if (!res.ok) { T(data.error || 'Unable to withdraw'); return; }
    T(data.status === 'pending_approval' ? 'Withdrawal submitted — awaiting admin approval ✓' : 'Withdrawal initiated ✓');
    commLoadBalance();
  } catch (err) { console.error(err); T('Unable to reach the server — check your connection'); }
}

// ── PERFORMANCE ──────────────────────────────────────────────────────────────
export function renderPerformance() {
  const total    = CRM_LEADS.length;
  const thisMonth= CRM_LEADS.filter(l => l.created_at >= new Date().toISOString().slice(0,7)).length;
  const closed   = CRM_LEADS.filter(l => l.stage === 'closed').length;
  const conv     = total > 0 ? ((closed/total)*100).toFixed(1) : '0.0';
  const commEarned = CRM_COMMISSIONS.filter(c=>c.status==='verified').reduce((s,c)=>s+Number(c.commission_amount),0);

  const set = (id,v) => { const el=document.getElementById(id); if(el) el.textContent=v; };
  set('perf-total-leads', total);
  set('perf-month-leads', thisMonth);
  set('perf-viewings',    CRM_VIEWINGS.length);
  set('perf-closed',      closed);
  set('perf-conversion',  conv + '%');
  set('perf-commission',  'KES ' + fmtM(commEarned));

  // WI-47: Balance Overview card's Outstanding/Monthly Revenue -- the
  // server's own stats.pending_total/earned_this_month (crm.js), already
  // computed, just never painted anywhere before this.
  set('comm-balance-outstanding', 'KES ' + (Number(CRM_COMMISSION_STATS.pending_total || 0) + Number(CRM_COMMISSION_STATS.tracked_total || 0)).toLocaleString());
  set('comm-balance-monthly', 'KES ' + Number(CRM_COMMISSION_STATS.earned_this_month || 0).toLocaleString());

  // Lead sources bar chart
  const sources = {};
  CRM_LEADS.forEach(l => { sources[l.source] = (sources[l.source]||0)+1; });
  const max = Math.max(...Object.values(sources), 1);
  const srcEl = document.getElementById('perf-sources-chart');
  if (srcEl) {
    const srcLabels = { whatsapp:'📱 WhatsApp', referral:'👥 Referral', listing:'🏠 Listing', social:'📢 Social', direct:'🤝 Direct' };
    srcEl.innerHTML = Object.entries(sources).map(([src,cnt]) => `
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:10px;">
        <div style="font-size:12px;width:95px;flex-shrink:0;color:var(--stone);">${srcLabels[src]||src}</div>
        <div style="flex:1;background:var(--sur2);border-radius:4px;height:18px;overflow:hidden;">
          <div style="height:100%;width:${(cnt/max*100).toFixed(0)}%;background:linear-gradient(90deg,#2A9D8F,#C8A84B);border-radius:4px;display:flex;align-items:center;padding:0 6px;">
            <span style="font-size:10px;color:var(--on-accent,#fff);font-weight:700;">${cnt}</span>
          </div>
        </div>
      </div>`).join('') || '<div style="color:var(--stone);font-size:13px;">No lead data yet</div>';
  }
}

// ── EARB ─────────────────────────────────────────────────────────────────────
export async function submitEARBLicence() {
  const num    = document.getElementById('earb-number')?.value.trim();
  const issue  = document.getElementById('earb-issue')?.value;
  const expiry = document.getElementById('earb-expiry')?.value;
  if (!num) { T('Please enter your EARB licence number'); return; }
  const btn = document.getElementById('earb-submit-btn');
  if (btn) { btn.disabled = true; btn.textContent = 'Submitting…'; }
  try {
    const res = await fetch('/api/crm/licence', {
      method: 'POST', headers: crmAuthHeaders(),
      body: JSON.stringify({ earb_number: num, issue_date: issue || null, expiry_date: expiry || null }),
    });
    const data = await res.json();
    if (!res.ok) { T(data.error || 'Failed to submit licence'); return; }
    T('EARB licence submitted for verification ✓');
    await loadEARBStatus();
  } catch (err) {
    console.error('Failed to submit EARB licence:', err);
    T('Unable to submit — check your connection');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Submit for Verification →'; }
  }
}

async function loadEARBStatus() {
  try {
    const res = await fetch('/api/crm/licence', { headers: crmAuthHeaders() });
    if (!res.ok) throw new Error('Licence status request failed (' + res.status + ')');
    renderEARBStatus(await res.json());
  } catch (err) {
    // Not "not registered": an agent who already submitted would be asked to
    // submit again. Say it couldn't be checked.
    console.error('Failed to load licence status:', err);
    earbStatusLoadFailed();
  }
}

export function refreshAgentLicenceStatus() {
  return loadEARBStatus();
}

export async function refreshAgentFinance() {
  await loadCRMData(true);
  renderCommissions();
  await commLoadBalance();
  const performancePanel = document.getElementById('crm-panel-performance');
  if (performancePanel && performancePanel.style.display !== 'none') renderPerformance();
}

const EARB_STATUS_UI = {
  not_registered: { icon: '⏳', color: 'var(--d-grey,#8A8070)', bg: 'var(--sur2)', label: 'Not yet verified',     sub: () => 'Submit your EARB number to get the verified badge' },
  pending:        { icon: '⏳', color: 'var(--d-green,#2A9D8F)', bg: 'var(--tint-good,#E8F5E9)',     label: 'Verification submitted', sub: l => `Licence: ${l.earb_number} · We'll confirm within 48 hrs` },
  verified:       { icon: '✓',  color: 'var(--d-green,#2A9D8F)', bg: 'var(--tint-good,#E8F5E9)',     label: 'EARB Verified',          sub: l => `Licence: ${l.earb_number}` },
  rejected:       { icon: '✕',  color: 'var(--d-red,#E63946)', bg: 'var(--tint-bad,#FCEBEC)',     label: 'Verification rejected',  sub: l => l.rejection_reason || 'Please review your details and resubmit' },
  expired:        { icon: '⚠',  color: 'var(--d-red,#E63946)', bg: 'var(--tint-bad,#FCEBEC)',     label: 'Licence expired',        sub: () => 'Please resubmit with updated dates' },
};

function earbStatusLoadFailed() {
  const el = document.getElementById('earb-status-display');
  if (el) showLoadError(el, 'your licence status', loadEARBStatus);
}

function renderEARBStatus(licence) {
  const el = document.getElementById('earb-status-display');
  if (el) {
    const s = EARB_STATUS_UI[licence.status] || EARB_STATUS_UI.not_registered;
    el.innerHTML = `<div style="display:flex;align-items:center;gap:10px;padding:12px;background:${s.bg};border-radius:8px;border:1px solid ${s.color};">
      <div style="font-size:24px;">${s.icon}</div>
      <div><div style="font-size:13px;font-weight:600;color:${s.color};">${s.label}</div>
      <div style="font-size:12px;color:var(--stone);">${s.sub(licence)}</div></div></div>`;
    // A verified EARB licence makes the agent a featured agent, unless
    // OMARI admin approves it (shared/featuring.js): say which applies.
    if (licence.featuring) {
      const ok = licence.featuring.featured_agent;
      el.innerHTML += `<div id="earb-featuring-line" style="margin-top:8px;font-size:12px;color:${ok ? 'var(--d-green,#1E6B3E)' : 'var(--stone)'};">${escapeHtml(agentFeaturingLine({ earbVerified: licence.featuring.earb_verified, agentOverride: licence.featuring.approved_by_admin }))}</div>`;
    }
  }
  const numEl = document.getElementById('earb-number');
  const issueEl = document.getElementById('earb-issue');
  const expiryEl = document.getElementById('earb-expiry');
  if (numEl && !numEl.value && licence.earb_number) numEl.value = licence.earb_number;
  if (issueEl && !issueEl.value && licence.issue_date) issueEl.value = licence.issue_date.slice(0, 10);
  if (expiryEl && !expiryEl.value && licence.expiry_date) expiryEl.value = licence.expiry_date.slice(0, 10);
  renderEARBCountdown(licence.expiry_date);
}

function renderEARBCountdown(expiry) {
  const el2 = document.getElementById('earb-renewal-countdown');
  if (!el2) return;
  if (!expiry) {
    el2.innerHTML = '<div style="font-size:12.5px;color:var(--stone);">Enter your expiry date above to see your renewal countdown and receive automatic alerts.</div>';
    return;
  }
  const days = Math.round((new Date(expiry) - new Date()) / 86400000);
  const color = days < 30 ? 'var(--d-red,#E63946)' : days < 90 ? '#C8A84B' : 'var(--d-green,#2A9D8F)';
  el2.innerHTML = `<div style="text-align:center;padding:16px;background:color-mix(in srgb,${color} 10%,transparent);border-radius:8px;border:1px solid ${color};">
    <div style="font-size:28px;font-weight:700;color:${color};font-family:'Playfair Display',serif;">${days}</div>
    <div style="font-size:12px;color:${color};">days until renewal</div>
    <div style="font-size:11px;color:var(--stone);margin-top:6px;">Expires: ${new Date(expiry).toLocaleDateString('en-KE',{year:'numeric',month:'long',day:'numeric'})}</div>
    ${days < 90 ? `<div style="font-size:11px;color:${color};margin-top:8px;font-weight:600;">${days < 30 ? 'Urgent: ' : ''}Start renewal process now</div>` : ''}
  </div>`;
}

// ── CMA (Market Intelligence) ─────────────────────────────────────────────
export function runCMAReport() {
  const location = document.getElementById('cma-location')?.value;
  if (!location) { T('Please select a location'); return; }

  // Mock market data -- deliberately still mock, not an oversight. This
  // panel used to invite agents to share these numbers with real clients,
  // which meant handing out fabricated figures as if real; the UI now
  // labels it clearly as sample-only until it's rebuilt on real listings
  // data (real avg price/rent/comps from the DB, a real PDF export --
  // "12-month trend" specifically can't become real without a price-history
  // table this schema doesn't have yet). See the CMA scope discussion for
  // the planned real version.
  const data = {
    'Kilimani':    { avg_psm: 131000, avg_rent: 95000, trend: '+3.2%', listings: 47, type: 'Apartment' },
    'Westlands':   { avg_psm: 208000, avg_rent: 140000, trend: '-1.4%', listings: 62, type: 'Apartment' },
    'Karen':       { avg_psm: 178000, avg_rent: 180000, trend: '+5.6%', listings: 23, type: 'Villa' },
    'Kileleshwa':  { avg_psm: 115000, avg_rent: 65000, trend: '+2.8%', listings: 35, type: 'Apartment' },
    'Parklands':   { avg_psm: 145000, avg_rent: 110000, trend: '+1.9%', listings: 28, type: 'Apartment' },
    'Ruiru':       { avg_psm: 65000,  avg_rent: 35000, trend: '+7.1%', listings: 54, type: 'House' },
    'Ruaka':       { avg_psm: 88000,  avg_rent: 48000, trend: '+6.3%', listings: 19, type: 'Apartment' },
    'Diani':       { avg_psm: 162000, avg_rent: 0, trend: '+8.2%', listings: 31, type: 'Villa/Stay' },
    'Nyali':       { avg_psm: 162000, avg_rent: 85000, trend: '+4.3%', listings: 18, type: 'Villa' },
    'Nakuru':      { avg_psm: 72000,  avg_rent: 28000, trend: '+3.8%', listings: 22, type: 'House' },
  };
  const d = data[location] || { avg_psm: 90000, avg_rent: 45000, trend: '+2.0%', listings: 10, type: 'Mixed' };
  const trendColor = d.trend.startsWith('+') ? 'var(--d-green,#2A9D8F)' : 'var(--d-red,#E63946)';
  const el = document.getElementById('cma-result');
  if (el) {
    el.style.display = '';
    el.innerHTML = `
      <div style="background:var(--sur2);border-radius:10px;padding:14px;">
        <div style="font-weight:700;font-size:13px;margin-bottom:4px;">📊 CMA Preview — ${location}</div>
        <div style="font-size:11px;font-weight:700;color:var(--d-amber,#A8882B);margin-bottom:10px;">⚠️ Sample figures, not real market data</div>
        <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px;margin-bottom:10px;">
          <div style="text-align:center;background:var(--sur);border-radius:8px;padding:10px;">
            <div style="font-size:11px;color:var(--stone);margin-bottom:4px;">Avg. Price/m²</div>
            <div style="font-weight:700;font-size:14px;">KES ${Number(d.avg_psm).toLocaleString()}</div>
          </div>
          <div style="text-align:center;background:var(--sur);border-radius:8px;padding:10px;">
            <div style="font-size:11px;color:var(--stone);margin-bottom:4px;">Avg. Monthly Rent</div>
            <div style="font-weight:700;font-size:14px;">${d.avg_rent ? 'KES '+Number(d.avg_rent).toLocaleString() : 'N/A'}</div>
          </div>
          <div style="text-align:center;background:var(--sur);border-radius:8px;padding:10px;">
            <div style="font-size:11px;color:var(--stone);margin-bottom:4px;">12-Month Trend</div>
            <div style="font-weight:700;font-size:14px;color:${trendColor};">${d.trend}</div>
          </div>
        </div>
        <div style="font-size:12px;color:var(--stone);">${d.listings} active listings (sample) · Dominant type: ${d.type}</div>
        <button onclick="T('PDF export isn\\'t built yet — this is a preview only')" style="margin-top:12px;padding:7px 14px;font-size:12px;background:var(--sur);color:var(--stone);border:1px solid var(--bdr);border-radius:7px;cursor:pointer;font-weight:600;">📄 Download PDF Report (coming soon)</button>
      </div>`;
  }
  const compsEl = document.getElementById('cma-comparables');
  if (compsEl) {
    const sample = Object.entries(getDemoProperties()).filter(([k,p]) =>
      p.l.toLowerCase().includes(location.toLowerCase())
    ).slice(0,3);
    if (sample.length) {
      compsEl.innerHTML = sample.map(([k,p]) => `
        <div style="display:flex;justify-content:space-between;align-items:center;padding:10px;border-bottom:1px solid var(--bdr);font-size:12.5px;">
          <div><div style="font-weight:600;">${p.n}</div><div style="color:var(--stone);">${p.l}</div></div>
          <div style="text-align:right;"><div style="font-weight:700;">${p.p}</div><div style="color:var(--stone);">${p.sz||'—'}</div></div>
        </div>`).join('');
    } else {
      compsEl.innerHTML = `<div style="font-size:12.5px;color:var(--stone);padding:10px 0;">No comparable listings found in ${location} — check the Properties tab.</div>`;
    }
  }
}

// ── Session-lifecycle reset, called from app.js ──────────────────────────
// See this file's header comment for why app.js's resetSessionScopedCaches()
// stays in app.js but delegates the Agent CRM half of its job here.
export function resetAgentCrmCaches(){
  CRM_LEADS = []; CRM_VIEWINGS = []; CRM_COMMISSIONS = []; CRM_LISTINGS = []; CRM_REQUESTS = []; CRM_LOADED = false;
}

// ── AI-assistant bridge, called from app.js's getAIReplyFull() ──────────
// See this file's header comment. One function, not four separate getters,
// since app.js only ever needs the whole snapshot at once, at the moment a
// chat message is actually sent -- same shape as landlord.js's
// getLandlordAIContext(). Shape matches what src/js/ai-assistant.js already
// expects as ctx.crm.
export function getAgentAIContext(){
  return {
    leads: CRM_LEADS,
    stages: CRM_STAGES,
    viewings: CRM_VIEWINGS,
    commissions: CRM_COMMISSIONS,
  };
}
