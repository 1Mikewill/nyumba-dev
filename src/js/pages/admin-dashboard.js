// ── Admin Dashboard — orchestrator ──────────────────────────────────────
// WI-33: this file used to be 1,993 lines covering all 12 admin sections
// (Overview, Listings, Agent Licences, Listing Verifications, Service
// Providers, Bookings, M-Pesa, Commissions, Payouts, Ledger, Audit Log,
// Users) plus a block of shared chart/table/pager/auth helpers. Same
// extraction pattern as ai-assistant.js and landlord-portal.js before it
// (both pulled out of app.js): each section's load/render/act/tab functions
// now live in their own src/js/admin-*.js module, and the shared helpers
// live in src/js/admin-ui.js. What's left here is genuinely just the
// orchestrator: tab/section switching (adminSetSection), the Overview
// section (small enough that splitting it out further didn't earn its
// keep), the initial mount (renderAdminDashboardPage, including the full
// portal markup), and wiring -- importing every extracted module's
// functions and exposing the ones referenced by inline onclick="" markup
// on `window`, since those run in global scope.

import { loadAdminOverview } from '../admin-overview.js';
import { navigate, unlockBodyScroll, closePortalSidebar } from '../ui-primitives.js';
import { loadAdminAvatarReports } from '../admin-avatars.js';
import { loadAdminVideoReports } from '../admin-video-reports.js';
import { loadAdminServiceReviews, adminHideReview, adminSetReviewHidden } from '../admin-service-reviews.js';
import { loadAdminServiceItems, adminSetServiceItemStatus, adminRejectServiceItem } from '../admin-service-items.js';
import { startAdminCounts } from '../admin-counts.js';
import { avatarHtml } from '../rendering.js';
import { portalBellHtml } from '../portal-inbox.js';
import { adminChartTooltipShow, adminChartTooltipTouch, adminChartTooltipHide, adminTrendCrosshair, adAuthHeaders, loadAdminAccess, adminCanOpen } from '../admin-ui.js';

import { loadAdminListings, adminListingsPage, adminSetListingFeatured, adminSetListingStatus, adminSetTab, adminSetStayCategory } from '../admin-listings.js';
import { loadAdminProperties, adminPropertiesPage, adminSetPropertyStatus, adminSetPropertyTab } from '../admin-properties.js';
import { adminSetFeaturingApproval } from '../admin-listings.js';
import { loadAdminLicences, adminLicencesPage, adminSetLicenceStatus, adminRejectLicence, adminSetLicenceTab, adminMarkEarbChecked } from '../admin-licences.js';
import { loadAdminInspections, adminInspectionsPage, adminSetInspectionStatus, adminBookInspection, adminDeclineInspection, adminSetInspectionTab, adminSetStayTier } from '../admin-inspections.js';
import { loadAdminAgentIds, adminAgentIdsPage, adminSetAgentIdStatus, adminRejectAgentId, adminViewAgentIdFile, adminSetAgentIdTab } from '../admin-agent-ids.js';
import { loadAdminVerifications, adminVerificationsPage, adminSetVerificationStatus, adminRejectVerification, adminSetVerificationTab, adminDownloadVerificationFile } from '../admin-verifications.js';
import { loadAdminCommissions, adminCommissionsPage, adminSetCommissionStatus, adminRejectCommission, adminSetCommissionTab } from '../admin-commissions.js';
import { loadAdminPayouts, adminPayoutsPage, adminApprovePayout, adminRejectPayout, adminSetPayoutTab } from '../admin-payouts.js';
import { loadAdminLedgerAccounts, adminRunLedgerReconcile } from '../admin-ledger.js';
import { loadAdminProviders, adminProvidersSearch, adminProvidersFilterVerified, adminProvidersPage, adminToggleProviderVerified, loadAdminProviderVerifications, adminProviderVerificationsPage, adminSetProviderVerificationStatus, adminRejectProviderVerification, adminSetProviderVerificationTab, adminDownloadProviderVerificationFile, adminOpenProviderVerificationFile } from '../admin-providers.js';
import { loadAdminServiceDisputes, adminServiceDisputesPage, adminSetServiceDisputeStatus, adminRejectServiceDispute, adminSetServiceDisputeTab, adminDownloadServiceDisputeEvidence } from '../admin-service-disputes.js';
import { loadAdminBookings, adminBookingsSearch, adminBookingsFilterStatus, adminBookingsFilterPayment, adminBookingsPage, adminCancelBooking, adminRecordRefund } from '../admin-bookings.js';
import { loadAdminMpesa, adminMpesaSearch, adminMpesaFilterStatus, adminMpesaPage } from '../admin-mpesa.js';
import { loadAdminPaybill, adminVerifyPaybillAccount, adminVerifyPaybillReceipt, adminRejectPaybillReceipt, adminAssignPaybillReceipt, adminVerifyBankAccount } from '../admin-paybill.js';
import { loadAdminAudit, adminAuditFilterAction, adminAuditPage } from '../admin-audit.js';
import { loadAdminBroadcasts } from '../admin-broadcasts.js';
import { loadAdminBilling, adminSaveFreeUntil } from '../admin-billing.js';
import { loadAdminUsers, adminUsersEntered, adminUsersSearch, adminUsersFilterRole, adminUsersFilterSuspended, adminUsersPage, adminToggleUserSuspend, adminToggleLandlordSubscription, adminChangeUserRole, adminUserOpen, adminUserClose, adminUserMenu, adminUserReveal, adminUserReview, adminToggleInvite, adminInviteAdmin, adminExportUsers, adminPermissionPreset, adminSavePermissions } from '../admin-users.js';


// Keeps the sidebar numbers (and the Overview cards, while they're showing)
// current while the dashboard is open. Called on every visit (router.js).
export function startAdminLiveCounts() {
  loadAdminAccess();
  startAdminCounts(() => {
    if (document.getElementById('ad-section-overview')?.classList.contains('active')) loadAdminOverview({ quiet: true });
  });
}

// Same dispatch shape as ldpNav()/pdNav() (see app.js / provider-dashboard.js),
// scoped to #admin-portal so it can never affect another portal's nav-item/
// view state. Kept as one function -- rather than split chrome-switching into
// a new adNav() plus this for data-loading -- since every one of its 16 call
// sites (all inline onclick="adminSetSection(...)" in the sidebar markup
// above) already uses this exact name and signature.
// Opens a section from the Overview, lighting its menu entry as a click would.
function adminOpenSection(section) {
  var item = document.querySelector('#admin-portal .ldp-nav-item[onclick*="\'' + section + '\'"]');
  adminSetSection(section, item);
}
window.adminOpenSection = adminOpenSection;

function adminSetSection(section, el) {
  // A section this admin may not use is never shown: quietly stay on the Overview.
  if (!adminCanOpen(section)) { section = 'overview'; el = document.querySelector('#admin-portal .ldp-nav-item[onclick*="\'overview\'"]'); }
  var portal = document.getElementById('admin-portal');
  if (portal) {
    portal.querySelectorAll('.ldp-nav-item').forEach(function(n) { n.classList.remove('ldp-active'); });
    if (el) {
      el.classList.add('ldp-active');
      var grp = el.closest('.ldp-nav-group'); if (grp) grp.classList.remove('collapsed');
    }
    portal.querySelectorAll('.ldp-view').forEach(function(v) { v.classList.remove('active'); });
    portal.classList.toggle('adu-on', section === 'users'); // the phone top bar goes dark on the Users page
    var target = document.getElementById('ad-section-' + section);
    if (target) target.classList.add('active');
    window.viewChanged?.();
  }
  var titles = {
    // This topbar subtitle used to repeat the Overview section's own
    // "A live snapshot of..." sentence (below) verbatim, back to back on
    // screen -- every other section here has two different, complementary
    // sentences (a short topbar blurb, a more specific in-content one), so
    // this one gets its own instead of a duplicate.
    overview: ['Overview', "Real-time metrics across every part of the platform."],
    listings: ['Listings', 'Review and moderate every property listing on the platform.'],
    properties: ['Buildings', 'Review building details separately from their individual unit listings.'],
    licences: ['Agent Licences', 'Verify EARB credentials before an agent earns a Verified badge.'],
    inspections: ['Inspection Requests', 'Hosts asking OMARI to inspect one of their stays.'],
    'agent-ids': ['Agent IDs', 'Agents’ ID documents, checked before their listings are trusted.'],
    avatars: ['Profile Photos', 'Photos reported by users. Remove a photo that breaks the rules, or dismiss unfounded reports.'],
    videos: ['Videos', 'Linked videos hidden by a report or by the weekly check. Restore a video that\u2019s fine, or remove it for good.'],
    'service-reviews': ['Service Reviews', 'Clients\u2019 public reviews of providers. Hide an abusive or fake one with a reason; it leaves the provider\u2019s profile and average.'],
    verifications: ['Listing Verifications', 'Review ownership documents and fraud/plausibility signals.'],
    providers: ['Service Providers', 'Verify service providers before they appear in the public marketplace.'],
    'service-items': ['Service Listings', 'Fixed-price services providers add from their dashboard. Approve one to make it bookable, or reject it with a reason.'],
    bookings: ['Bookings', 'Every property and stay booking made on the platform.'],
    mpesa: ['Payments', 'Every M-Pesa STK transaction, read-only by design.'],
    paybill: ['Landlord Paybill', 'Verify landlord-owned rent accounts and reconcile direct Paybill receipts.'],
    commissions: ['Commissions', 'Review and verify agent commission claims before they post to the ledger.'],
    payouts: ['Payouts', 'Approve or reject payout requests above the auto-approval threshold.'],
    ledger: ['Ledger', 'Real double-entry account balances, reconciled against posted transactions.'],
    users: ['Users', 'Search, manage roles, and suspend/reactivate any account.'],
    broadcasts: ['Message Users', 'Messages sent to users, and how they are going.'],
    audit: ['Audit Log', 'Every moderation action taken through this dashboard, and which admin took it.'],
    ops: ['Ops Board', "Internal tracker for OMARI's own build — visible to admins only."],
    billing: ['Pricing & Free Period', 'When OMARI starts charging, and who is paying for a plan.'],
  };
  var info = document.getElementById('ad-topbar-info');
  if (info && titles[section]) {
    info.innerHTML = '<div class="ldp-topbar-title">' + titles[section][0] + '</div>'
      + '<div class="ldp-topbar-sub">' + titles[section][1] + '</div>';
  }
  var ca = document.getElementById('ad-content-area');
  if (ca) ca.scrollTop = 0;
  if (section === 'broadcasts') loadAdminBroadcasts();
  if (section === 'avatars') loadAdminAvatarReports();
  if (section === 'videos') loadAdminVideoReports();
  if (section === 'service-reviews') loadAdminServiceReviews();
  if (section === 'service-items') loadAdminServiceItems();

  const providersEl = document.getElementById('ad-section-providers');
  const bookingsEl = document.getElementById('ad-section-bookings');
  const mpesaEl = document.getElementById('ad-section-mpesa');
  const commissionsEl = document.getElementById('ad-section-commissions');
  const payoutsEl = document.getElementById('ad-section-payouts');
  const ledgerEl = document.getElementById('ad-section-ledger');
  const auditEl = document.getElementById('ad-section-audit');
  const usersEl = document.getElementById('ad-section-users');
  if (section === 'overview') loadAdminOverview(); // cheap aggregate query -- always refresh on entry
  if (section === 'properties') loadAdminProperties();
  if (section === 'providers' && !providersEl.dataset.loaded) { providersEl.dataset.loaded = '1'; loadAdminProviders(); }
  if (section === 'bookings' && !bookingsEl.dataset.loaded) { bookingsEl.dataset.loaded = '1'; loadAdminBookings(); }
  if (section === 'mpesa' && !mpesaEl.dataset.loaded) { mpesaEl.dataset.loaded = '1'; loadAdminMpesa(); }
  if (section === 'commissions') loadAdminCommissions(); // has its own pending-count badge, refresh every visit
  if (section === 'payouts') loadAdminPayouts(); // same -- badge needs to stay current
  if (section === 'ledger' && !ledgerEl.dataset.loaded) { ledgerEl.dataset.loaded = '1'; loadAdminLedgerAccounts(); }
  if (section === 'audit' && !auditEl.dataset.loaded) { auditEl.dataset.loaded = '1'; loadAdminAudit(); }
  if (section === 'users') adminUsersEntered(); // fresh list every visit, contact details hidden again
  if (section === 'paybill') loadAdminPaybill();
  if (section === 'billing') loadAdminBilling();
  if (section === 'inspections') loadAdminInspections(); // keeps its waiting-count badge current
  if (section === 'agent-ids') loadAdminAgentIds(); // same
}

// Referenced from onclick="" attributes in the template below, which run in
// global scope -- must be exposed explicitly since this is a separate module.
window.adminChartTooltipShow = adminChartTooltipShow;
window.adminChartTooltipTouch = adminChartTooltipTouch;
window.adminChartTooltipHide = adminChartTooltipHide;
window.adminTrendCrosshair = adminTrendCrosshair;
window.loadAdminServiceReviews = loadAdminServiceReviews;
window.adminHideReview = adminHideReview;
window.adminSetReviewHidden = adminSetReviewHidden;
window.adminSetTab = adminSetTab;
window.loadAdminServiceItems = loadAdminServiceItems;
window.adminSetServiceItemStatus = adminSetServiceItemStatus;
window.adminRejectServiceItem = adminRejectServiceItem;
window.adminSaveFreeUntil = adminSaveFreeUntil;
window.adminListingsPage = adminListingsPage;
window.adminPropertiesPage = adminPropertiesPage;
window.adminSetPropertyStatus = adminSetPropertyStatus;
window.adminSetPropertyTab = adminSetPropertyTab;
window.adminSetFeaturingApproval = adminSetFeaturingApproval;
window.adminSetListingStatus = adminSetListingStatus;
window.adminSetListingFeatured = adminSetListingFeatured;
window.adminSetStayCategory = adminSetStayCategory;
window.adminSetLicenceTab = adminSetLicenceTab;
window.adminLicencesPage = adminLicencesPage;
window.adminInspectionsPage = adminInspectionsPage;
window.adminSetInspectionStatus = adminSetInspectionStatus;
window.adminSetStayTier = adminSetStayTier;
window.adminBookInspection = adminBookInspection;
window.adminDeclineInspection = adminDeclineInspection;
window.adminSetInspectionTab = adminSetInspectionTab;
window.adminAgentIdsPage = adminAgentIdsPage;
window.adminSetAgentIdStatus = adminSetAgentIdStatus;
window.adminRejectAgentId = adminRejectAgentId;
window.adminViewAgentIdFile = adminViewAgentIdFile;
window.adminSetAgentIdTab = adminSetAgentIdTab;
window.adminSetLicenceStatus = adminSetLicenceStatus;
window.adminRejectLicence = adminRejectLicence;
window.adminMarkEarbChecked = adminMarkEarbChecked;
window.adminSetVerificationTab = adminSetVerificationTab;
window.adminVerificationsPage = adminVerificationsPage;
window.adminSetVerificationStatus = adminSetVerificationStatus;
window.adminRejectVerification = adminRejectVerification;
window.adminDownloadVerificationFile = adminDownloadVerificationFile;
window.adminSetSection = adminSetSection;
window.adminAuditFilterAction = adminAuditFilterAction;
window.adminAuditPage = adminAuditPage;
window.adminBookingsSearch = adminBookingsSearch;
window.adminBookingsFilterStatus = adminBookingsFilterStatus;
window.adminBookingsFilterPayment = adminBookingsFilterPayment;
window.adminBookingsPage = adminBookingsPage;
window.adminCancelBooking = adminCancelBooking;
window.adminRecordRefund = adminRecordRefund;
window.adminMpesaSearch = adminMpesaSearch;
window.adminMpesaFilterStatus = adminMpesaFilterStatus;
window.adminMpesaPage = adminMpesaPage;
window.adminProvidersSearch = adminProvidersSearch;
window.adminProvidersFilterVerified = adminProvidersFilterVerified;
window.adminProvidersPage = adminProvidersPage;
window.adminToggleProviderVerified = adminToggleProviderVerified;
window.adminSetProviderVerificationTab = adminSetProviderVerificationTab;
window.adminProviderVerificationsPage = adminProviderVerificationsPage;
window.adminSetProviderVerificationStatus = adminSetProviderVerificationStatus;
window.adminRejectProviderVerification = adminRejectProviderVerification;
window.adminDownloadProviderVerificationFile = adminDownloadProviderVerificationFile;
window.adminOpenProviderVerificationFile = adminOpenProviderVerificationFile;
window.adminServiceDisputesPage = adminServiceDisputesPage;
window.adminSetServiceDisputeStatus = adminSetServiceDisputeStatus;
window.adminRejectServiceDispute = adminRejectServiceDispute;
window.adminSetServiceDisputeTab = adminSetServiceDisputeTab;
window.adminDownloadServiceDisputeEvidence = adminDownloadServiceDisputeEvidence;
window.adminUsersSearch = adminUsersSearch;
window.adminUsersFilterRole = adminUsersFilterRole;
window.adminUsersFilterSuspended = adminUsersFilterSuspended;
window.adminUsersPage = adminUsersPage;
window.adminToggleUserSuspend = adminToggleUserSuspend;
window.adminToggleLandlordSubscription = adminToggleLandlordSubscription;
window.adminChangeUserRole = adminChangeUserRole;
window.adminUserOpen = adminUserOpen;
window.adminUserClose = adminUserClose;
window.adminUserMenu = adminUserMenu;
window.adminUserReveal = adminUserReveal;
window.adminUserReview = adminUserReview;
window.adminToggleInvite = adminToggleInvite;
window.adminInviteAdmin = adminInviteAdmin;
window.adminPermissionPreset = adminPermissionPreset;
window.adminSavePermissions = adminSavePermissions;
window.adminExportUsers = adminExportUsers;
window.adminCommissionsPage = adminCommissionsPage;
window.adminSetCommissionStatus = adminSetCommissionStatus;
window.adminRejectCommission = adminRejectCommission;
window.adminSetCommissionTab = adminSetCommissionTab;
window.adminPayoutsPage = adminPayoutsPage;
window.adminApprovePayout = adminApprovePayout;
window.adminRejectPayout = adminRejectPayout;
window.adminSetPayoutTab = adminSetPayoutTab;
window.adminRunLedgerReconcile = adminRunLedgerReconcile;
window.loadAdminPaybill = loadAdminPaybill;
window.adminVerifyPaybillAccount = adminVerifyPaybillAccount;
window.adminVerifyBankAccount = adminVerifyBankAccount;
window.adminVerifyPaybillReceipt = adminVerifyPaybillReceipt;
window.adminRejectPaybillReceipt = adminRejectPaybillReceipt;
window.adminAssignPaybillReceipt = adminAssignPaybillReceipt;

export function renderAdminDashboardPage() {
  const root = document.getElementById('admin-dashboard');
  if (!root || root.dataset.rendered === '1') return;
  root.dataset.rendered = '1';
  root.innerHTML = `
    <div id="admin-portal">

      <div class="ldp-sidebar-backdrop" onclick="togglePortalSidebar()"></div>

      <aside class="ldp-sidebar">
        <div class="ldp-logo">
          <img class="ldp-logo-mark" src="/omari-mark.png" alt="OMARI" style="object-fit:cover;">
          <div>
            <div class="ldp-logo-text">OMARI</div>
            <div class="ldp-logo-sub">Admin Dashboard</div>
          </div>
          <button class="ldp-exit" onclick="closeAdminPortal()" title="Back to OMARI">✕</button>
        </div>

        <div class="ldp-nav">
          <div class="ldp-nav-group">
            <div class="ldp-nav-label" onclick="toggleNavGroup(this)">Overview <span class="ldp-nav-chevron">▾</span></div>
            <div class="ldp-nav-group-items">
              <div class="ldp-nav-item ldp-active" onclick="adminSetSection('overview', this)">
                <span class="ldp-nav-icon">⊞</span> Overview
              </div>
            </div>
          </div>

          <div class="ldp-nav-group collapsed">
            <div class="ldp-nav-label" onclick="toggleNavGroup(this)">Moderation <span class="ldp-badge ad-group-total" id="ad-moderation-total" style="display:none;">0</span><span class="ldp-nav-chevron">▾</span></div>
            <div class="ldp-nav-group-items">
              <div class="ldp-nav-item" onclick="adminSetSection('listings', this)">
                <span class="ldp-nav-icon">🏘</span> Listings
                <span class="ldp-badge" id="ad-listing-pending-count" style="display:none;">0</span>
              </div>
              <div class="ldp-nav-item" onclick="adminSetSection('properties', this)">
                <span class="ldp-nav-icon">🏢</span> Buildings
                <span class="ldp-badge" id="ad-property-pending-count" style="display:none;">0</span>
              </div>
              <div class="ldp-nav-item" onclick="adminSetSection('avatars', this)">
                <span class="ldp-nav-icon">📷</span> Profile Photos
                <span class="ldp-badge" id="ad-avatar-report-count" style="display:none;">0</span>
              </div>
              <div class="ldp-nav-item" onclick="adminSetSection('videos', this)">
                <span class="ldp-nav-icon">▶️</span> Videos
                <span class="ldp-badge" id="ad-video-report-count" style="display:none;">0</span>
              </div>
              <div class="ldp-nav-item" onclick="adminSetSection('service-reviews', this)">
                <span class="ldp-nav-icon">⭐</span> Service Reviews
              </div>
              <div class="ldp-nav-item" onclick="adminSetSection('licences', this)">
                <span class="ldp-nav-icon">🎖</span> Agent Licences
                <span class="ldp-badge" id="ad-licence-pending-count" style="display:none;">0</span>
              </div>
              <div class="ldp-nav-item" onclick="adminSetSection('agent-ids', this)">
                <span class="ldp-nav-icon">🪪</span> Agent IDs
                <span class="ldp-badge" id="ad-agent-id-pending-count" style="display:none;">0</span>
              </div>
              <div class="ldp-nav-item" onclick="adminSetSection('inspections', this)">
                <span class="ldp-nav-icon">🔍</span> Inspection Requests
                <span class="ldp-badge" id="ad-inspection-pending-count" style="display:none;">0</span>
              </div>
              <div class="ldp-nav-item" onclick="adminSetSection('verifications', this)">
                <span class="ldp-nav-icon">✅</span> Listing Verifications
                <span class="ldp-badge" id="ad-verification-pending-count" style="display:none;">0</span>
              </div>
              <div class="ldp-nav-item" onclick="adminSetSection('providers', this)">
                <span class="ldp-nav-icon">🔧</span> Service Providers
                <span class="ldp-badge" id="ad-provider-verification-pending-count" style="display:none;">0</span>
              </div>
              <div class="ldp-nav-item" onclick="adminSetSection('service-items', this)">
                <span class="ldp-nav-icon">🧰</span> Service Listings
                <span class="ldp-badge" id="ad-service-item-pending-count" style="display:none;">0</span>
              </div>
            </div>
          </div>

          <div class="ldp-nav-group collapsed">
            <div class="ldp-nav-label" onclick="toggleNavGroup(this)">Finance <span class="ldp-badge ad-group-total" id="ad-finance-total" style="display:none;">0</span><span class="ldp-nav-chevron">▾</span></div>
            <div class="ldp-nav-group-items">
              <div class="ldp-nav-item" onclick="adminSetSection('bookings', this)">
                <span class="ldp-nav-icon">📅</span> Bookings
              </div>
              <div class="ldp-nav-item" onclick="adminSetSection('mpesa', this)">
                <span class="ldp-nav-icon">💳</span> Payments
              </div>
              <div class="ldp-nav-item" onclick="adminSetSection('commissions', this)">
                <span class="ldp-nav-icon">💰</span> Commissions
                <span class="ldp-badge" id="ad-commission-pending-count" style="display:none;">0</span>
              </div>
              <div class="ldp-nav-item" onclick="adminSetSection('payouts', this)">
                <span class="ldp-nav-icon">↗</span> Payouts
                <span class="ldp-badge" id="ad-payout-pending-count" style="display:none;">0</span>
              </div>
              <div class="ldp-nav-item" onclick="adminSetSection('ledger', this)">
                <span class="ldp-nav-icon">📊</span> Ledger
              </div>
              <div class="ldp-nav-item" onclick="adminSetSection('paybill', this)">
                <span class="ldp-nav-icon">💸</span> Landlord Paybill
                <span class="ldp-badge" id="ad-paybill-pending-count" style="display:none;">0</span>
              </div>
            </div>
          </div>

          <div class="ldp-nav-group collapsed">
            <div class="ldp-nav-label" onclick="toggleNavGroup(this)">Users <span class="ldp-nav-chevron">▾</span></div>
            <div class="ldp-nav-group-items">
              <div class="ldp-nav-item" onclick="adminSetSection('users', this)">
                <span class="ldp-nav-icon">👥</span> Users
              </div>
              <div class="ldp-nav-item" onclick="adminSetSection('broadcasts', this)">
                <span class="ldp-nav-icon">📣</span> Message Users
              </div>
              <div class="ldp-nav-item" onclick="adminSetSection('audit', this)">
                <span class="ldp-nav-icon">🧾</span> Audit Log
              </div>
            </div>
          </div>

          <div class="ldp-nav-group collapsed">
            <div class="ldp-nav-label" onclick="toggleNavGroup(this)">System <span class="ldp-nav-chevron">▾</span></div>
            <div class="ldp-nav-group-items">
              <div class="ldp-nav-item" onclick="adminSetSection('ops', this); renderOps();">
                <span class="ldp-nav-icon">🗺</span> Ops Board
              </div>
              <div class="ldp-nav-item" onclick="adminSetSection('billing', this)">
                <span class="ldp-nav-icon">🎉</span> Pricing &amp; Free Period
              </div>
            </div>
          </div>
        </div>

        <div class="ldp-user">
          <div class="ldp-avatar" id="ad-user-avatar" role="button" tabindex="0" title="My account" onclick="openAccountPanel()" style="cursor:pointer;">—</div>
          <div>
            <div class="ldp-user-name" id="ad-user-name">—</div>
            <div class="ldp-user-role">Admin</div>
          </div>
        </div>
      </aside>

      <div class="ldp-main">
        <div class="ldp-topbar">
          <div class="ldp-hamburger" onclick="togglePortalSidebar()">☰</div>
          <div id="ad-topbar-info">
            <div class="ldp-topbar-title">Overview</div>
          </div>
          <div class="ldp-topbar-right">
            <div class="ldp-icon-btn" onclick="toggleTheme()" title="Toggle dark mode"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg></div>
            ${portalBellHtml('ad')}
            <button class="ldp-btn-outline" onclick="closeAdminPortal()">← Exit Portal</button>
          </div>
        </div>

        <div class="ldp-content" id="ad-content-area">

      <div id="ad-section-overview" class="ldp-view active">
        <div class="ado-header">
          <div>
            <div class="st" style="margin-bottom:4px;">Overview</div>
            <div class="ado-updated" id="ado-updated" aria-live="polite"></div>
          </div>
          <button type="button" class="ldp-btn-outline" onclick="adminOpenSection('overview')">Refresh</button>
        </div>
        <div id="ad-overview"></div>
      </div>

      <div id="ad-section-listings" class="ldp-view">
        <div style="margin-bottom:24px;">
          <div class="st" style="margin-bottom:4px;">Listing <span>Moderation</span></div>
          <div class="ssub">Review and approve properties submitted by agents and landlords before they go live.</div>
        </div>
        <div style="display:flex;gap:8px;margin-bottom:20px;">
          <div class="ad-tab ad-tab-active" style="cursor:pointer;padding:8px 16px;border-radius:8px;background:var(--sur2);font-size:13px;font-weight:600;" onclick="adminSetTab('pending', this)">
            Pending <span id="ad-pending-count" style="background:#E63946;color:#fff;border-radius:10px;padding:1px 8px;font-size:11px;margin-left:4px;">0</span>
          </div>
          <div class="ad-tab" style="cursor:pointer;padding:8px 16px;border-radius:8px;font-size:13px;font-weight:600;color:var(--stone);" onclick="adminSetTab('live', this)">Live</div>
          <div class="ad-tab" style="cursor:pointer;padding:8px 16px;border-radius:8px;font-size:13px;font-weight:600;color:var(--stone);" onclick="adminSetTab('rejected', this)">Rejected</div>
        </div>
        <div id="ad-listings"></div>
        <div style="display:flex;justify-content:center;align-items:center;gap:16px;margin-top:16px;">
          <button class="btn bg" id="ad-listings-prev" style="font-size:12px;" onclick="adminListingsPage(-1)">← Prev</button>
          <span id="ad-listings-page-info" style="font-size:12px;color:var(--stone);">0–0 of 0</span>
          <button class="btn bg" id="ad-listings-next" style="font-size:12px;" onclick="adminListingsPage(1)">Next →</button>
        </div>
      </div>

      <div id="ad-section-properties" class="ldp-view">
        <div style="margin-bottom:24px;">
          <div class="st" style="margin-bottom:4px;">Building <span>Moderation</span></div>
          <div class="ssub">Review building details and their unit types. Building approval is separate from unit-listing approval.</div>
        </div>
        <div style="display:flex;gap:8px;margin-bottom:20px;flex-wrap:wrap;">
          <div class="ad-property-tab ad-tab-active" style="cursor:pointer;padding:8px 16px;border-radius:8px;background:var(--sur2);font-size:13px;font-weight:600;" onclick="adminSetPropertyTab('pending', this)">
            Pending <span id="ad-property-pending-tab-count" style="background:#E63946;color:#fff;border-radius:10px;padding:1px 8px;font-size:11px;margin-left:4px;">0</span>
          </div>
          <div class="ad-property-tab" style="cursor:pointer;padding:8px 16px;border-radius:8px;font-size:13px;font-weight:600;color:var(--stone);" onclick="adminSetPropertyTab('live', this)">Live</div>
          <div class="ad-property-tab" style="cursor:pointer;padding:8px 16px;border-radius:8px;font-size:13px;font-weight:600;color:var(--stone);" onclick="adminSetPropertyTab('rejected', this)">Rejected</div>
        </div>
        <div id="ad-properties"></div>
        <div style="display:flex;justify-content:center;align-items:center;gap:16px;margin-top:16px;">
          <button class="btn bg" id="ad-properties-prev" style="font-size:12px;" onclick="adminPropertiesPage(-1)">← Prev</button>
          <span id="ad-properties-page-info" style="font-size:12px;color:var(--stone);">0–0 of 0</span>
          <button class="btn bg" id="ad-properties-next" style="font-size:12px;" onclick="adminPropertiesPage(1)">Next →</button>
        </div>
      </div>

      <div id="ad-section-avatars" class="ldp-view"><div id="ad-avatars"></div></div>
      <div id="ad-section-videos" class="ldp-view"><div id="ad-videos"></div></div>
      <div id="ad-section-service-reviews" class="ldp-view"><div id="ad-service-reviews"></div></div>
      <div id="ad-section-service-items" class="ldp-view"><div id="ad-service-items"></div></div>
      <div id="ad-section-licences" class="ldp-view">
        <div style="margin-bottom:24px;">
          <div class="st" style="margin-bottom:4px;">EARB Licence <span>Verification</span></div>
          <div class="ssub">Review agent-submitted EARB licence numbers. Approving here flips the agent's Verified badge on; rejecting requires a reason the agent will see.</div>
        </div>
        <div style="display:flex;gap:8px;margin-bottom:20px;">
          <div class="ad-licence-tab ad-tab-active" style="cursor:pointer;padding:8px 16px;border-radius:8px;background:var(--sur2);font-size:13px;font-weight:600;" onclick="adminSetLicenceTab('pending', this)">Pending</div>
          <div class="ad-licence-tab" style="cursor:pointer;padding:8px 16px;border-radius:8px;font-size:13px;font-weight:600;color:var(--stone);" onclick="adminSetLicenceTab('verified', this)">Verified</div>
          <div class="ad-licence-tab" style="cursor:pointer;padding:8px 16px;border-radius:8px;font-size:13px;font-weight:600;color:var(--stone);" onclick="adminSetLicenceTab('rejected', this)">Rejected</div>
        </div>
        <div id="ad-licences"></div>
        <div style="display:flex;justify-content:center;align-items:center;gap:16px;margin-top:16px;">
          <button class="btn bg" id="ad-licences-prev" style="font-size:12px;" onclick="adminLicencesPage(-1)">← Prev</button>
          <span id="ad-licences-page-info" style="font-size:12px;color:var(--stone);">0–0 of 0</span>
          <button class="btn bg" id="ad-licences-next" style="font-size:12px;" onclick="adminLicencesPage(1)">Next →</button>
        </div>
      </div>

      <div id="ad-section-agent-ids" class="ldp-view">
        <div style="margin-bottom:24px;">
          <div class="st" style="margin-bottom:4px;">Agent <span>IDs</span></div>
          <div class="ssub">Agents upload a national ID or passport before they can list. Open the files, check the name matches the account, then verify it or reject it with a reason the agent sees. The files are private: only admins and the agent can open them.</div>
        </div>
        <div style="display:flex;gap:8px;margin-bottom:20px;flex-wrap:wrap;">
          <div class="ad-agent-id-tab" style="cursor:pointer;padding:8px 16px;border-radius:8px;background:var(--sur2);font-size:13px;font-weight:600;" onclick="adminSetAgentIdTab('pending', this)">Waiting</div>
          <div class="ad-agent-id-tab" style="cursor:pointer;padding:8px 16px;border-radius:8px;font-size:13px;font-weight:600;color:var(--stone);" onclick="adminSetAgentIdTab('verified', this)">Verified</div>
          <div class="ad-agent-id-tab" style="cursor:pointer;padding:8px 16px;border-radius:8px;font-size:13px;font-weight:600;color:var(--stone);" onclick="adminSetAgentIdTab('rejected', this)">Rejected</div>
        </div>
        <div id="ad-agent-ids"></div>
        <div style="display:flex;justify-content:center;align-items:center;gap:16px;margin-top:16px;">
          <button class="btn bg" id="ad-agent-ids-prev" style="font-size:12px;" onclick="adminAgentIdsPage(-1)">← Prev</button>
          <span id="ad-agent-ids-page-info" style="font-size:12px;color:var(--stone);">0–0 of 0</span>
          <button class="btn bg" id="ad-agent-ids-next" style="font-size:12px;" onclick="adminAgentIdsPage(1)">Next →</button>
        </div>
      </div>

      <div id="ad-section-inspections" class="ldp-view">
        <div style="margin-bottom:24px;">
          <div class="st" style="margin-bottom:4px;">Inspection <span>Requests</span></div>
          <div class="ssub">Hosts who asked OMARI to inspect a stay. Call the host to arrange it, then book it with the date (the host sees it), mark it inspected, or decline it with a reason.</div>
        </div>
        <div style="display:flex;gap:8px;margin-bottom:20px;flex-wrap:wrap;">
          <div class="ad-inspection-tab" style="cursor:pointer;padding:8px 16px;border-radius:8px;background:var(--sur2);font-size:13px;font-weight:600;" onclick="adminSetInspectionTab('pending', this)">Waiting</div>
          <div class="ad-inspection-tab" style="cursor:pointer;padding:8px 16px;border-radius:8px;font-size:13px;font-weight:600;color:var(--stone);" onclick="adminSetInspectionTab('scheduled', this)">Booked</div>
          <div class="ad-inspection-tab" style="cursor:pointer;padding:8px 16px;border-radius:8px;font-size:13px;font-weight:600;color:var(--stone);" onclick="adminSetInspectionTab('done', this)">Inspected</div>
          <div class="ad-inspection-tab" style="cursor:pointer;padding:8px 16px;border-radius:8px;font-size:13px;font-weight:600;color:var(--stone);" onclick="adminSetInspectionTab('declined', this)">Declined</div>
        </div>
        <div id="ad-inspections"></div>
        <div style="display:flex;justify-content:center;align-items:center;gap:16px;margin-top:16px;">
          <button class="btn bg" id="ad-inspections-prev" style="font-size:12px;" onclick="adminInspectionsPage(-1)">← Prev</button>
          <span id="ad-inspections-page-info" style="font-size:12px;color:var(--stone);">0–0 of 0</span>
          <button class="btn bg" id="ad-inspections-next" style="font-size:12px;" onclick="adminInspectionsPage(1)">Next →</button>
        </div>
      </div>

      <div id="ad-section-verifications" class="ldp-view">
        <div style="margin-bottom:24px;">
          <div class="st" style="margin-bottom:4px;">Listing Ownership <span>Verification</span></div>
          <div class="ssub">Review title deeds and lease agreements submitted for a listing. Approving here flips the listing's real Verified badge on; rejecting requires a reason the submitter will see.</div>
        </div>
        <div style="display:flex;gap:8px;margin-bottom:20px;">
          <div class="ad-verification-tab ad-tab-active" style="cursor:pointer;padding:8px 16px;border-radius:8px;background:var(--sur2);font-size:13px;font-weight:600;" onclick="adminSetVerificationTab('pending', this)">Pending</div>
          <div class="ad-verification-tab" style="cursor:pointer;padding:8px 16px;border-radius:8px;font-size:13px;font-weight:600;color:var(--stone);" onclick="adminSetVerificationTab('verified', this)">Verified</div>
          <div class="ad-verification-tab" style="cursor:pointer;padding:8px 16px;border-radius:8px;font-size:13px;font-weight:600;color:var(--stone);" onclick="adminSetVerificationTab('rejected', this)">Rejected</div>
        </div>
        <div id="ad-verifications"></div>
        <div style="display:flex;justify-content:center;align-items:center;gap:16px;margin-top:16px;">
          <button class="btn bg" id="ad-verifications-prev" style="font-size:12px;" onclick="adminVerificationsPage(-1)">← Prev</button>
          <span id="ad-verifications-page-info" style="font-size:12px;color:var(--stone);">0–0 of 0</span>
          <button class="btn bg" id="ad-verifications-next" style="font-size:12px;" onclick="adminVerificationsPage(1)">Next →</button>
        </div>
      </div>

      <div id="ad-section-providers" class="ldp-view">
        <div style="margin-bottom:24px;">
          <div class="st" style="margin-bottom:4px;">Service Provider <span>Verification</span></div>
          <div class="ssub">Review identity/compliance documents submitted by providers. Approving here flips the provider's real Verified badge on; rejecting requires a reason the provider will see. The manual override at the bottom of this page remains available for edge cases.</div>
        </div>
        <div style="display:flex;gap:8px;margin-bottom:20px;">
          <div class="ad-provider-verification-tab ad-tab-active" style="cursor:pointer;padding:8px 16px;border-radius:8px;background:var(--sur2);font-size:13px;font-weight:600;" onclick="adminSetProviderVerificationTab('pending', this)">Pending</div>
          <div class="ad-provider-verification-tab" style="cursor:pointer;padding:8px 16px;border-radius:8px;font-size:13px;font-weight:600;color:var(--stone);" onclick="adminSetProviderVerificationTab('verified', this)">Verified</div>
          <div class="ad-provider-verification-tab" style="cursor:pointer;padding:8px 16px;border-radius:8px;font-size:13px;font-weight:600;color:var(--stone);" onclick="adminSetProviderVerificationTab('rejected', this)">Rejected</div>
        </div>
        <div id="ad-provider-verifications"></div>
        <div style="display:flex;justify-content:center;align-items:center;gap:16px;margin-top:16px;">
          <button class="btn bg" id="ad-provider-verifications-prev" style="font-size:12px;" onclick="adminProviderVerificationsPage(-1)">← Prev</button>
          <span id="ad-provider-verifications-page-info" style="font-size:12px;color:var(--stone);">0–0 of 0</span>
          <button class="btn bg" id="ad-provider-verifications-next" style="font-size:12px;" onclick="adminProviderVerificationsPage(1)">Next →</button>
        </div>

        <div style="margin:32px 0 16px;border-top:1px solid var(--bdr);padding-top:24px;">
          <div class="st" style="margin-bottom:4px;font-size:16px;">All Providers <span>(manual override)</span></div>
          <div class="ssub">Force a provider's verified flag directly — an edge-case override alongside the document queue above, not the primary review path.</div>
        </div>
        <div style="display:flex;gap:8px;margin-bottom:16px;flex-wrap:wrap;">
          <input class="fi" style="flex:1;min-width:200px;" type="text" placeholder="Search name, email, or location…" oninput="adminProvidersSearch(this.value)">
          <select class="fi" style="width:auto;" onchange="adminProvidersFilterVerified(this.value)">
            <option value="false" selected>Unverified only</option>
            <option value="true">Verified only</option>
            <option value="">All providers</option>
          </select>
        </div>
        <div id="ad-providers"></div>
        <div style="display:flex;justify-content:center;align-items:center;gap:16px;margin-top:16px;">
          <button class="btn bg" id="ad-providers-prev" style="font-size:12px;" onclick="adminProvidersPage(-1)">← Prev</button>
          <span id="ad-providers-page-info" style="font-size:12px;color:var(--stone);">0–0 of 0</span>
          <button class="btn bg" id="ad-providers-next" style="font-size:12px;" onclick="adminProvidersPage(1)">Next →</button>
        </div>

        <div style="margin:32px 0 16px;border-top:1px solid var(--bdr);padding-top:24px;">
          <div class="st" style="margin-bottom:4px;font-size:16px;">Service Booking <span>Disputes</span></div>
          <div class="ssub">A customer's deposit-refund request after rejecting a quote, or a provider's proof on a job the customer won't confirm. Approving a refund reverses the deposit and credits the customer's own balance; approving a completion dispute confirms the job on the customer's behalf. Approving a missed-visit report ends the job and gives the commitment deposit to whoever was let down.</div>
        </div>
        <div style="display:flex;gap:8px;margin-bottom:20px;">
          <div class="ad-service-dispute-tab ad-tab-active" style="cursor:pointer;padding:8px 16px;border-radius:8px;background:var(--sur2);font-size:13px;font-weight:600;" onclick="adminSetServiceDisputeTab('pending', this)">Pending</div>
          <div class="ad-service-dispute-tab" style="cursor:pointer;padding:8px 16px;border-radius:8px;font-size:13px;font-weight:600;color:var(--stone);" onclick="adminSetServiceDisputeTab('approved', this)">Approved</div>
          <div class="ad-service-dispute-tab" style="cursor:pointer;padding:8px 16px;border-radius:8px;font-size:13px;font-weight:600;color:var(--stone);" onclick="adminSetServiceDisputeTab('rejected', this)">Rejected</div>
        </div>
        <div id="ad-service-disputes"></div>
        <div style="display:flex;justify-content:center;align-items:center;gap:16px;margin-top:16px;">
          <button class="btn bg" id="ad-service-disputes-prev" style="font-size:12px;" onclick="adminServiceDisputesPage(-1)">← Prev</button>
          <span id="ad-service-disputes-page-info" style="font-size:12px;color:var(--stone);">0–0 of 0</span>
          <button class="btn bg" id="ad-service-disputes-next" style="font-size:12px;" onclick="adminServiceDisputesPage(1)">Next →</button>
        </div>
      </div>

      <div id="ad-section-bookings" class="ldp-view">
        <div style="margin-bottom:24px;">
          <div class="st" style="margin-bottom:4px;">Booking <span>Oversight</span></div>
          <div class="ssub">Every user's bookings. Cancel a stay or record a refund you sent by hand; payment status can't be changed here.</div>
        </div>
        <div style="display:flex;gap:8px;margin-bottom:16px;flex-wrap:wrap;">
          <input class="fi" style="flex:1;min-width:200px;" type="text" placeholder="Search reference, buyer, or listing…" oninput="adminBookingsSearch(this.value)">
          <select class="fi" style="width:auto;" onchange="adminBookingsFilterStatus(this.value)">
            <option value="">All statuses</option>
            <option value="pending">Pending</option>
            <option value="confirmed">Confirmed</option>
            <option value="cancelled">Cancelled</option>
            <option value="completed">Completed</option>
          </select>
          <select class="fi" style="width:auto;" onchange="adminBookingsFilterPayment(this.value)">
            <option value="">All payments</option>
            <option value="paid">Paid</option>
            <option value="unpaid">Unpaid</option>
          </select>
        </div>
        <div id="ad-bookings"></div>
        <div style="display:flex;justify-content:center;align-items:center;gap:16px;margin-top:16px;">
          <button class="btn bg" id="ad-bookings-prev" style="font-size:12px;" onclick="adminBookingsPage(-1)">← Prev</button>
          <span id="ad-bookings-page-info" style="font-size:12px;color:var(--stone);">0–0 of 0</span>
          <button class="btn bg" id="ad-bookings-next" style="font-size:12px;" onclick="adminBookingsPage(1)">Next →</button>
        </div>
      </div>

      <div id="ad-section-mpesa" class="ldp-view">
        <div style="margin-bottom:24px;">
          <div class="st" style="margin-bottom:4px;">M-Pesa <span>Payments</span></div>
          <div class="ssub">Every STK push attempt and its resolution — useful for investigating a stuck or failed payment.</div>
        </div>
        <div style="display:flex;gap:8px;margin-bottom:16px;flex-wrap:wrap;">
          <input class="fi" style="flex:1;min-width:200px;" type="text" placeholder="Search phone, receipt, or checkout ID…" oninput="adminMpesaSearch(this.value)">
          <select class="fi" style="width:auto;" onchange="adminMpesaFilterStatus(this.value)">
            <option value="">All statuses</option>
            <option value="pending">Pending</option>
            <option value="success">Success</option>
            <option value="failed">Failed</option>
          </select>
        </div>
        <div id="ad-mpesa"></div>
        <div style="display:flex;justify-content:center;align-items:center;gap:16px;margin-top:16px;">
          <button class="btn bg" id="ad-mpesa-prev" style="font-size:12px;" onclick="adminMpesaPage(-1)">← Prev</button>
          <span id="ad-mpesa-page-info" style="font-size:12px;color:var(--stone);">0–0 of 0</span>
          <button class="btn bg" id="ad-mpesa-next" style="font-size:12px;" onclick="adminMpesaPage(1)">Next →</button>
        </div>
      </div>

      <div id="ad-section-commissions" class="ldp-view">
        <div style="margin-bottom:24px;">
          <div class="st" style="margin-bottom:4px;">Commission <span>Verification</span></div>
          <div class="ssub">Verifying an agent's self-reported deal posts a real ledger credit to their balance — nothing is paid out until you do.</div>
        </div>
        <div style="display:flex;gap:8px;margin-bottom:16px;">
          <div class="ad-commission-tab" style="cursor:pointer;padding:8px 16px;border-radius:8px;background:var(--sur2);font-size:13px;font-weight:600;" onclick="adminSetCommissionTab('pending', this)">Pending</div>
          <div class="ad-commission-tab" style="cursor:pointer;padding:8px 16px;border-radius:8px;font-size:13px;font-weight:600;color:var(--stone);" onclick="adminSetCommissionTab('verified', this)">Verified</div>
          <div class="ad-commission-tab" style="cursor:pointer;padding:8px 16px;border-radius:8px;font-size:13px;font-weight:600;color:var(--stone);" onclick="adminSetCommissionTab('rejected', this)">Rejected</div>
        </div>
        <div id="ad-commissions"></div>
        <div style="display:flex;justify-content:center;align-items:center;gap:16px;margin-top:16px;">
          <button class="btn bg" id="ad-commissions-prev" style="font-size:12px;" onclick="adminCommissionsPage(-1)">← Prev</button>
          <span id="ad-commissions-page-info" style="font-size:12px;color:var(--stone);">0–0 of 0</span>
          <button class="btn bg" id="ad-commissions-next" style="font-size:12px;" onclick="adminCommissionsPage(1)">Next →</button>
        </div>
      </div>

      <div id="ad-section-payouts" class="ldp-view">
        <div style="margin-bottom:24px;">
          <div class="st" style="margin-bottom:4px;">Payout <span>Approval</span></div>
          <div class="ssub">Payouts of KES 10,000 or more wait here for one-tap approval before any M-Pesa B2C request fires. Funds are already reserved the moment a request is made.</div>
        </div>
        <div style="display:flex;gap:8px;margin-bottom:16px;">
          <div class="ad-payout-tab" style="cursor:pointer;padding:8px 16px;border-radius:8px;background:var(--sur2);font-size:13px;font-weight:600;" onclick="adminSetPayoutTab('pending_approval', this)">Pending Approval</div>
          <div class="ad-payout-tab" style="cursor:pointer;padding:8px 16px;border-radius:8px;font-size:13px;font-weight:600;color:var(--stone);" onclick="adminSetPayoutTab('processing', this)">Processing</div>
          <div class="ad-payout-tab" style="cursor:pointer;padding:8px 16px;border-radius:8px;font-size:13px;font-weight:600;color:var(--stone);" onclick="adminSetPayoutTab('completed', this)">Completed</div>
          <div class="ad-payout-tab" style="cursor:pointer;padding:8px 16px;border-radius:8px;font-size:13px;font-weight:600;color:var(--stone);" onclick="adminSetPayoutTab('failed', this)">Failed</div>
          <div class="ad-payout-tab" style="cursor:pointer;padding:8px 16px;border-radius:8px;font-size:13px;font-weight:600;color:var(--stone);" onclick="adminSetPayoutTab('rejected', this)">Rejected</div>
        </div>
        <div id="ad-payouts"></div>
        <div style="display:flex;justify-content:center;align-items:center;gap:16px;margin-top:16px;">
          <button class="btn bg" id="ad-payouts-prev" style="font-size:12px;" onclick="adminPayoutsPage(-1)">← Prev</button>
          <span id="ad-payouts-page-info" style="font-size:12px;color:var(--stone);">0–0 of 0</span>
          <button class="btn bg" id="ad-payouts-next" style="font-size:12px;" onclick="adminPayoutsPage(1)">Next →</button>
        </div>
      </div>

      <div id="ad-section-ledger" class="ldp-view">
        <div style="margin-bottom:24px;">
          <div class="st" style="margin-bottom:4px;">Ledger <span>Reconciliation</span></div>
          <div class="ssub">Read-only — every balance here is only ever changed by a posted ledger transaction, never edited directly.</div>
        </div>
        <div class="ldp-card" style="margin-bottom:16px;padding:16px;">
          <button class="btn bp" style="font-size:12.5px;margin-bottom:12px;" onclick="adminRunLedgerReconcile()">Run Reconciliation Check</button>
          <div id="ad-ledger-reconcile"></div>
        </div>
        <div id="ad-ledger-accounts"></div>
      </div>

      <div id="ad-section-users" class="ldp-view">
        <div class="adu-header">
          <div class="st adu-title" style="margin-bottom:0;">Users</div>
          <div class="adu-header-actions">
            <button type="button" id="adu-export-btn" class="adu-btn" onclick="adminExportUsers()">Export CSV</button>
            <button type="button" id="adu-invite-btn" class="adu-btn adu-btn--dark" hidden onclick="adminToggleInvite()">Invite admin</button>
          </div>
        </div>
        <form id="adu-invite" class="adu-invite" hidden onsubmit="return adminInviteAdmin(event)">
          <label for="adu-invite-email">Email of the person to make an admin (they must already have an OMARI account)</label>
          <div><input id="adu-invite-email" class="fi" type="email" autocomplete="off" placeholder="name@example.com" required><button type="submit" class="adu-btn adu-btn--dark">Make admin</button></div>
          <div id="adu-invite-perms"></div>
        </form>
        <div id="adu-summary"></div>
        <div class="adu-layout" id="adu-layout">
          <section class="adu-list" aria-label="User list">
            <div class="adu-filters">
              <label for="adu-search" class="adu-sr">Search users</label>
              <input id="adu-search" class="adu-search" type="search" placeholder="Search name or email" oninput="adminUsersSearch(this.value)">
              <div class="adu-chips" id="adu-roles" role="group" aria-label="Role"></div>
              <label for="adu-status" class="adu-sr">Account status</label>
              <select id="adu-status" class="adu-select adu-status-filter" onchange="adminUsersFilterSuspended(this.value)">
                <option value="">All accounts</option>
                <option value="false">Active only</option>
                <option value="true">Suspended only</option>
              </select>
            </div>
            <div id="ad-users"></div>
            <div class="adu-pager">
              <button class="btn bg" id="ad-users-prev" style="font-size:12px;" onclick="adminUsersPage(-1)">← Prev</button>
              <span id="ad-users-page-info" style="font-size:12px;color:var(--stone);">0–0 of 0</span>
              <button class="btn bg" id="ad-users-next" style="font-size:12px;" onclick="adminUsersPage(1)">Next →</button>
            </div>
          </section>
          <div class="adu-backdrop" onclick="adminUserClose()"></div>
          <aside class="adu-panel" id="adu-panel" aria-label="Selected user"></aside>
        </div>
      </div>

      <div id="ad-section-paybill" class="ldp-view">
        <div style="margin-bottom:24px;">
          <div class="st" style="margin-bottom:4px;">Landlord <span>Paybill</span></div>
          <div class="ssub">Verify Paybill ownership and each receipt against Safaricom statement evidence before any rent allocation.</div>
        </div>
        <div id="ad-paybill-message" role="status" style="margin-bottom:16px;color:var(--stone);"></div>
        <button class="btn bg" style="margin-bottom:16px;" onclick="loadAdminPaybill()">Refresh queues</button>
        <h3>Paybill accounts</h3>
        <div id="ad-paybill-accounts"></div>
        <h3 style="margin-top:24px;">Bank accounts (Equity, KCB)</h3>
        <div id="ad-bank-accounts"></div>
        <h3 style="margin-top:24px;">Receipts awaiting evidence review</h3>
        <div id="ad-paybill-receipts"></div>
        <h3 style="margin-top:24px;">Unknown-shortcode quarantine</h3>
        <div id="ad-paybill-quarantine"></div>
      </div>

      <div id="ad-section-broadcasts" class="ldp-view"><div id="ad-broadcasts"></div></div>

      <div id="ad-section-audit" class="ldp-view">
        <div style="margin-bottom:24px;">
          <div class="st" style="margin-bottom:4px;">Audit <span>Log</span></div>
          <div class="ssub">Every moderation action taken through this dashboard, and which admin took it.</div>
        </div>
        <div style="display:flex;gap:8px;margin-bottom:16px;flex-wrap:wrap;">
          <select class="fi" style="width:auto;" onchange="adminAuditFilterAction(this.value)">
            <option value="">All actions</option>
            <option value="listing.status">Listing status changed</option>
            <option value="agent_licence.status">Agent licence status changed</option>
            <option value="service_provider.verify">Provider verification changed</option>
            <option value="user.suspend">User suspension changed</option>
            <option value="user.role">User role changed</option>
            <option value="user.contact_view">User contact details viewed</option>
            <option value="user.export">Users exported to CSV</option>
            <option value="user.invite_admin">Admin access given</option>
            <option value="user.permissions">Admin permissions changed</option>
            <option value="broadcast.send">Message sent to users</option>
            <option value="broadcast.stop">Message to users stopped</option>
          </select>
        </div>
        <div id="ad-audit"></div>
        <div style="display:flex;justify-content:center;align-items:center;gap:16px;margin-top:16px;">
          <button class="btn bg" id="ad-audit-prev" style="font-size:12px;" onclick="adminAuditPage(-1)">← Prev</button>
          <span id="ad-audit-page-info" style="font-size:12px;color:var(--stone);">0–0 of 0</span>
          <button class="btn bg" id="ad-audit-next" style="font-size:12px;" onclick="adminAuditPage(1)">Next →</button>
        </div>
      </div>

      <!-- Ops Board: an in-place portal section like every other item above,
           not a separate top-level page reached by leaving the dashboard --
           see the (removed) goToOps()/closeAdminPortal() bridge this replaced.
           Its own view-state (Board/Map toggle, filters, live socket join) is
           all keyed off child element ids and untouched by living here instead
           of inside its own #ops .page wrapper. -->
      <div id="ad-section-billing" class="ldp-view"><div id="ad-billing-body"></div></div>

      <div id="ad-section-ops" class="ldp-view">
        <div class="shdr ops-header" style="align-items:center;margin-bottom:20px;">
          <div>
            <div class="st" style="margin-bottom:4px;">Ops <span>board</span></div>
            <div class="ssub">Internal tracker for OMARI's own build — visible to admins only</div>
          </div>
          <div class="ops-header-actions">
            <div class="ops-view-tabs">
              <button id="ops-tab-board" class="ops-view-tab act" onclick="opsSetView('board')">Board</button>
              <button id="ops-tab-map" class="ops-view-tab" onclick="opsSetView('map')">Map</button>
            </div>
            <button class="btn bg" onclick="opsToggleForm()">+ New work item</button>
          </div>
        </div>

        <div id="ops-form" class="ops-form" style="display:none;">
          <input id="ops-f-title" class="ops-input" placeholder="Work item title" />
          <select id="ops-f-zone" class="ops-input"></select>
          <select id="ops-f-kind" class="ops-input">
            <option value="feature">Feature</option>
            <option value="bug">Bug</option>
            <option value="chore">Chore</option>
          </select>
          <input id="ops-f-owner" class="ops-input" placeholder="Owner (optional)" />
          <button class="btn bp" onclick="opsCreateItem()">Add</button>
        </div>

        <input id="ops-search" class="ops-input ops-search" type="search" placeholder="Search by title or WI number" aria-label="Search work items" oninput="opsSearch(this.value)" />
        <div id="ops-filters" class="ops-filters"></div>
        <div id="ops-board" class="ops-board">Loading…</div>

        <div id="ops-map" class="ops-map" style="display:none;" onclick="opsCloseBotPopover()">
          <div id="ops-iso-stage" class="ops-iso-stage"></div>
          <div id="ops-bot-popover" class="ops-bot-popover" style="display:none;" onclick="event.stopPropagation()"></div>
          <div class="ops-map-legend">
            <span><i class="ops-legend-dot ops-dot-backlog"></i>Backlog</span>
            <span><i class="ops-legend-dot ops-dot-progress"></i>In progress</span>
            <span><i class="ops-legend-dot ops-dot-blocked"></i>Blocked</span>
            <span><i class="ops-legend-dot ops-dot-done"></i>Done</span>
          </div>
        </div>
      </div>

        </div>
      </div>
    </div>
  `;

  var adName = (window.currentUser && window.currentUser.name) || 'Admin';
  var adNameEl = document.getElementById('ad-user-name'); if (adNameEl) adNameEl.textContent = adName;
  var adAvEl = document.getElementById('ad-user-avatar');
  if (adAvEl) adAvEl.innerHTML = avatarHtml(adName, window.currentUser?.avatar_url);

  loadAdminOverview();
  loadAdminListings('pending');
  loadAdminProperties('pending');
  loadAdminLicences('pending');
  loadAdminInspections('pending');
  loadAdminVerifications('pending');
  loadAdminProviderVerifications('pending');
  loadAdminServiceDisputes('pending');
  loadAdminCommissions('pending');
  loadAdminPayouts('pending_approval');
}

// Leaves the admin portal and goes back to the public site. The Exit buttons in this file
// call it by name. It was lost during the Agent CRM extraction, so both buttons silently
// did nothing. Mirrors closeLandlordPortal(), which is the same pattern.
export function closeAdminPortal() {
  document.getElementById('admin-portal')?.classList.remove('open');
  document.body.classList.remove('admin-mode');
  unlockBodyScroll();
  closePortalSidebar();
  if (document.getElementById('admin-dashboard')?.classList.contains('act')) {
    navigate('home');
  }
}
window.closeAdminPortal = closeAdminPortal;
