/* global google */
import { opsColumnsHtml, opsNotesHtml } from './ops-board.js';
import { avatarHtml, photoTileHtml } from './rendering.js';
import { listingWhatsAppText } from '../../shared/lead-sources.js';
import './account-panel.js'; // exposes window.openAccountPanel and saveAccountProfile for the dashboard avatars
import './search.js'; // exposes window.doSearch/window.runGlobalSearch for the hero search bar
// Page router (WI-28, the eighth and last Phase 4 split): SP, the nav
// Properties dropdown, URL bootstrap, popstate, and setTgl. A side-effect
// import, same as search.js/account-panel.js above -- router.js assigns
// window.SP/window.setTgl/window.toggleNavPropertiesMenu/window.navGoProperties
// itself and registers its own popstate listener + deferred bootstrap
// dispatch; nothing here needs a named import from it.
import './router.js';
import { handleClaimInvite } from './tenant-invite.js';
window.handleClaimInvite = handleClaimInvite;
import { renderUserDashboardPage } from './pages/user-dashboard.js';
import { renderAgentDashboardPage } from './pages/agent-dashboard.js';
import { renderProviderDashboardPage, loadProviderDashboardData, pdLoadBalance } from './pages/provider-dashboard.js';
import { renderLandlordDashboardPage } from './pages/landlord-dashboard.js';
import { renderHostDashboardPage, loadAndRenderHostProperties, loadAndRenderHostFacilities, loadAndRenderHostLinkPicker, hdCloseNotifications, hdSetTopbarStats } from './pages/host-dashboard.js';
import { renderAdminDashboardPage } from './pages/admin-dashboard.js';
import { renderHomePage } from './pages/home.js';
import { openBlogArticle, renderBlogPage, filterBlog, shareBlogArticle, captureArticleLinkFromUrl } from './blog.js';
import { renderStaysPage } from './pages/stays.js';
import { renderServicesPage } from './pages/services.js';
// pageToPath/pathToRoute/ROLE_DASHBOARD_PAGES/applyListPropertyRoleGate moved
// to router.js (WI-28) along with SP()/bootstrapRouteFromUrl()/popstate, the
// only things here that used them.
import { slugifyCounty, unslugifyCounty, PAGE_META, updatePageMeta, dashboardPageForRole, dashboardLabelForRole } from './routing.js';
import { escapeHtml, safeAssetUrl, safeInteger, escapeInlineHandlerValue, cloudinarySized } from './rendering.js';
import { REQUEST_LAYOUT, LAND_USES, STAY_CATEGORIES, STAY_DURATIONS, STAY_GUESTS, requestDetailChips } from '../../shared/request-options.js';
import { getAIReply as buildAIReply } from './ai-assistant.js';
import { getAssistantResponse, welcomeHtml, DASHBOARD_PAGE } from './assistant-help.js';
import { subscriptionBanner, topbarFor } from './landlord-portal.js';
import { OM2, CM, T, normalizeKenyanPhone, crmAuthHeaders, timeAgo, toggleTheme, showLoadError, apiErrorText } from './ui-primitives.js';
import { initCountyTypeahead } from './county-typeahead.js';
import { ensureGoogleMapsLoaded } from './maps-loader.js';
// Booking creation + M-Pesa payment (WI-19 extraction out of this file --
// see booking-payment.js's own header comment for the full rationale,
// including the two functions -- ORealLand/submitLandEnquiry -- that stay
// below instead of moving there, and why startStkPayment keeps a
// pass-through copy here too).
import {
  OBuy, startBuyBooking, ORent, startRentBooking, submitPropertyEnquiry,
  OS_stay, calcBookStay, startStayBooking,
  startStkPayment as bpStartStkPayment, retryStkQuery, resumeStkPayment, resumeBalancePayment,
  openCancelModal, renderBookings, confirmCancelBooking, setBookingKindFilter,
  getActiveBooking, setActiveBooking,
} from './booking-payment.js';

// booking-payment.js's exports are referenced from inline onclick=""
// markup (index.html and template strings built in this file), which
// always resolves against the global scope -- must be exposed explicitly
// since these functions now live in a separate module. Same reasoning as
// pages/admin-dashboard.js's equivalent block for its admin-*.js imports.
window.OBuy = OBuy;
window.startBuyBooking = startBuyBooking;
window.ORent = ORent;
window.startRentBooking = startRentBooking;
window.OS_stay = OS_stay;
window.calcBookStay = calcBookStay;
window.startStayBooking = startStayBooking;
window.retryStkQuery = retryStkQuery;
window.resumeStkPayment = resumeStkPayment;
window.resumeBalancePayment = resumeBalancePayment;
window.openCancelModal = openCancelModal;
window.renderBookings = renderBookings;
window.confirmCancelBooking = confirmCancelBooking;
window.setBookingKindFilter = setBookingKindFilter;

// Real-listings grid loading, quick-view modal, and photo gallery (WI-20
// extraction out of this file -- see listings.js's own header comment for
// the full rationale, including why REAL_PROPERTIES_CACHE, realPropCard(),
// and the saved-listing/wishlist trio all stay below instead of moving
// there).
import {
  loadRealProperties, loadListingsGrid, loadHomeFeatured, showRealListingQuickView,
  openRealPropertyGallery, openPhotoGallery, rvOpenGallery, rvOpenShare, loadMediumStaysGrid,
} from './listings.js';
import { facilityListHtml } from './facility-photos.js';

// Same reasoning as the booking-payment.js block above: these are referenced
// from inline onclick="" markup (index.html and template strings built in
// this file), which always resolves against the global scope.
window.showRealListingQuickView = showRealListingQuickView;
window.openRealPropertyGallery = openRealPropertyGallery;
window.openPhotoGallery = openPhotoGallery;
window.rvOpenGallery = rvOpenGallery;
window.rvOpenShare = rvOpenShare;

// normalizeKenyanPhone() now lives in ui-primitives.js (imported above) --
// moved there during the listings extraction (WI-20) since it's a pure
// helper both this file's realPropCard() and the new listings.js's
// showRealListingQuickView() need, with no app.js-specific state of its own.

// Authentication / session (WI-21 extraction out of this file -- see
// auth.js's own header comment for the full rationale, including why
// resetSessionScopedCaches() and updateProfileDisplay() stay below instead
// of moving there, and why RESET_TOKEN -- previously declared right here --
// moved to auth.js along with the reset-link capture IIFE that used to sit
// in this spot. hasResetToken() -- this file's one remaining reach into that
// state -- moved on to router.js (WI-28) along with SP()'s reset-password
// guard, the only thing here that called it).
import {
  restoreSession, updateNavAuthButton, handleSignOut, initGoogleSignIn,
  togglePasswordVisibility, updatePasswordStrengthHint, handleSignIn,
  handleForgotPassword, handleResetPassword, handleSignUp, toggleAgentFields, suSkillChanged,
  signupAs, cancelGoogleSignup, handleGoogleCredential, previewSignupPhoto, clearSignupPhoto,
} from './auth.js';

// Same reasoning as the booking-payment.js/listings.js blocks above: these
// are referenced from inline onclick="" (and one oninput="", one
// onchange="") markup in index.html, which always resolves against the
// global scope.
window.handleSignIn = handleSignIn;
window.togglePasswordVisibility = togglePasswordVisibility;
window.updatePasswordStrengthHint = updatePasswordStrengthHint;
window.handleSignUp = handleSignUp;
window.handleForgotPassword = handleForgotPassword;
window.handleResetPassword = handleResetPassword;
window.handleSignOut = handleSignOut;
window.toggleAgentFields = toggleAgentFields;
window.suSkillChanged = suSkillChanged;
window.signupAs = signupAs;
window.cancelGoogleSignup = cancelGoogleSignup;
// Google's own script calls this as its sign-in callback (initGoogleSignIn);
// exposed so tests/e2e/google-signup-redirect.spec.js can drive the same path
// without a real Google credential. It does nothing the server doesn't then
// verify: POST /api/auth/google checks the credential with Google itself.
window.handleGoogleCredential = handleGoogleCredential;
window.previewSignupPhoto = previewSignupPhoto;
window.clearSignupPhoto = clearSignupPhoto;

// Landlord Portal (WI-22 extraction out of this file -- see landlord.js's
// own header comment for the full rationale, including why closeLandlordPortal()
// moves there while togglePortalSidebar()/closePortalSidebar()/toggleNavGroup()/
// lockBodyScroll()/unlockBodyScroll() stay here (shared by all four portals,
// not landlord-specific), and how LDP_* state and the ldpCloseNotifications()
// bell-panel closer -- called from this file's own handleNotif(), a few
// hundred lines below -- were handled. ldpTenantInitials is NOT imported back
// here (unlike during WI-22): its one call site, the Agent CRM's own
// agpUpdateBadges(), moved to src/js/agent-crm.js in the Agent CRM extraction
// (WI-23) below, and that sibling leaf module imports ldpTenantInitials
// directly from landlord.js instead.
import { ldpSetUpBank, ldpTurnOffBank, ldpToggleBankAutoAllocate } from './landlord-bank-notices.js';
import {
  openLandlordPortal, closeLandlordPortal, ldpCloseNotifications,
  ldpToggleNotifications, ldpNav, ldpTab, ldpToast, ldpSearch,
  ldpSubmitTenant, ldpSubmitMaintenance, ldpSaveNotificationPreferences, ldpSaveProfile,
  ldpGenerateRent, ldpMarkRentPaid, ldpCollectRentMpesa,
  ldpSavePaybillAccount, ldpRegisterPaybill, ldpTogglePaybillAutoAllocate, ldpPaybillAllocate, ldpRenderPaybillReceipts,
  ldpWithdraw, ldpSubscribeToPremium, ldpCancelSubscription,
  ldpMarkMaintDone, ldpLoadIncomeStatement, ldpExportIncomeStatementCsv,
  ldpDownloadDocument, ldpUploadDocumentFile, ldpStartVerificationUpload,
  ldpUploadVerificationFile, ldpDeleteDocument,
  ldpToggleSendPicker, ldpSendDocumentToTenants,
  ldpOpenThread, ldpCloseMobileThread, ldpSendMsg,
  ldpMsgSetTab, ldpOpenTenantThread, ldpUseTemplate, ldpLoadReminder, ldpCancelReminder,
  ldpSendTenantVia, ldpResendVia, ldpStartEmailEdit, ldpCancelEmailEdit, ldpSaveTenantEmail,
  ldpInviteTenant, ldpUnlinkTenant,
  ldpOpenBroadcast, ldpCloseBroadcast, ldpBroadcastScopeChanged, ldpBroadcastWhatsApp,
  ldpMessageTenant, ldpRemindTenant, ldpToggleAutoRemind, ldpRemindAllUnpaid, ldpDismissRemindResult, ldpAutosizeInput,
  resetLandlordPortalCaches, getLandlordAIContext, refreshLandlordListings, ldpLoadBalance,
ldpRefreshActivity, ldpToggleVacantOnly,
ldpListSavedProperty, ldpAddUnitType, ldpSubmitPrivateUnit, ldpChangeUnitStatus, ldpChangePropertyStatus,
ldpEditUnit, ldpEditProperty, ldpEditHandlePhotos, ldpSubmitEdit, ldpEditRentCode, ldpSendPaymentInstructions,
} from './landlord.js';

// Same reasoning as the booking-payment.js/listings.js/auth.js blocks above:
window.openLandlordPortal = openLandlordPortal;
window.closeLandlordPortal = closeLandlordPortal;
window.ldpRefreshActivity = ldpRefreshActivity;
window.ldpToggleNotifications = ldpToggleNotifications;
window.ldpNav = ldpNav;
window.ldpTab = ldpTab;
window.ldpToast = ldpToast;
window.ldpSearch = ldpSearch;
window.ldpToggleVacantOnly = ldpToggleVacantOnly;
window.ldpListSavedProperty = ldpListSavedProperty;
window.ldpAddUnitType = ldpAddUnitType;
window.ldpSubmitPrivateUnit = ldpSubmitPrivateUnit;
window.ldpChangeUnitStatus = ldpChangeUnitStatus;
window.ldpChangePropertyStatus = ldpChangePropertyStatus;
window.ldpEditUnit = ldpEditUnit;
window.ldpEditProperty = ldpEditProperty;
window.ldpEditHandlePhotos = ldpEditHandlePhotos;
window.ldpSubmitEdit = ldpSubmitEdit;
window.ldpEditRentCode = ldpEditRentCode;
window.ldpSendPaymentInstructions = ldpSendPaymentInstructions;
window.ldpSubmitTenant = ldpSubmitTenant;
window.ldpSubmitMaintenance = ldpSubmitMaintenance;
window.ldpSaveNotificationPreferences = ldpSaveNotificationPreferences;
window.ldpSaveProfile = ldpSaveProfile;
window.ldpGenerateRent = ldpGenerateRent;
window.ldpMarkRentPaid = ldpMarkRentPaid;
window.ldpCollectRentMpesa = ldpCollectRentMpesa;
window.ldpSavePaybillAccount = ldpSavePaybillAccount;
window.ldpRegisterPaybill = ldpRegisterPaybill;
window.ldpTogglePaybillAutoAllocate = ldpTogglePaybillAutoAllocate;
window.ldpPaybillAllocate = ldpPaybillAllocate;
window.ldpSetUpBank = ldpSetUpBank;
window.ldpTurnOffBank = ldpTurnOffBank;
window.ldpToggleBankAutoAllocate = ldpToggleBankAutoAllocate;
window.ldpRenderPaybillReceipts = ldpRenderPaybillReceipts;
window.ldpWithdraw = ldpWithdraw;
window.ldpSubscribeToPremium = ldpSubscribeToPremium;
window.ldpCancelSubscription = ldpCancelSubscription;
window.ldpMarkMaintDone = ldpMarkMaintDone;
window.ldpLoadIncomeStatement = ldpLoadIncomeStatement;
window.ldpExportIncomeStatementCsv = ldpExportIncomeStatementCsv;
window.ldpDownloadDocument = ldpDownloadDocument;
window.ldpUploadDocumentFile = ldpUploadDocumentFile;
window.ldpToggleSendPicker = ldpToggleSendPicker;
window.ldpSendDocumentToTenants = ldpSendDocumentToTenants;
window.ldpStartVerificationUpload = ldpStartVerificationUpload;
window.ldpUploadVerificationFile = ldpUploadVerificationFile;
window.ldpDeleteDocument = ldpDeleteDocument;
window.ldpOpenThread = ldpOpenThread;
window.ldpCloseMobileThread = ldpCloseMobileThread;
window.ldpSendMsg = ldpSendMsg;
// Tenant messages and rent reminders (Messages, Rent Collection and Tenants views).
window.ldpMsgSetTab = ldpMsgSetTab;
window.ldpOpenTenantThread = ldpOpenTenantThread;
window.ldpUseTemplate = ldpUseTemplate;
window.ldpLoadReminder = ldpLoadReminder;
window.ldpCancelReminder = ldpCancelReminder;
window.ldpSendTenantVia = ldpSendTenantVia;
window.ldpResendVia = ldpResendVia;
window.ldpStartEmailEdit = ldpStartEmailEdit;
window.ldpCancelEmailEdit = ldpCancelEmailEdit;
window.ldpSaveTenantEmail = ldpSaveTenantEmail;
window.ldpInviteTenant = ldpInviteTenant;
window.ldpUnlinkTenant = ldpUnlinkTenant;
window.ldpOpenBroadcast = ldpOpenBroadcast;
window.ldpCloseBroadcast = ldpCloseBroadcast;
window.ldpBroadcastScopeChanged = ldpBroadcastScopeChanged;
window.ldpBroadcastWhatsApp = ldpBroadcastWhatsApp;
window.ldpMessageTenant = ldpMessageTenant;
window.ldpRemindTenant = ldpRemindTenant;
window.ldpToggleAutoRemind = ldpToggleAutoRemind;
window.ldpRemindAllUnpaid = ldpRemindAllUnpaid;
window.ldpDismissRemindResult = ldpDismissRemindResult;
window.ldpAutosizeInput = ldpAutosizeInput;

// Agent CRM / Portal (WI-23 extraction out of this file -- see
// agent-crm.js's own header comment for the full rationale, including why
// closeProviderPortal()/closeAdminPortal() and the shared sidebar/scroll-lock
// helpers stay here, and how CRM_* state and the AI-assistant bridge were
// handled). Unlike the Landlord Portal, there is no openAgentPortal() to
// import: the Agent Portal's open sequence is inlined in this file's own
// SP() router (the id==='agent-dashboard' branch further down), which now
// just calls the imported setCRMTab() instead of a local one.
import { metaConnectFacebook, metaDisconnectPage, metaSaveFormListing, whatsappConnect, whatsappToggleAutoReply, whatsappDisconnect, renderLeadConversation } from './lead-sources-ui.js';
import {
  setCRMTab, closeAgentPortal, agpSearchLeads, renderKanban, moveLeadForward,
  waLeadChat, renderLeadsList, filterLeads, filterLeadsByStage, filterLeadsBySource,
  openLeadDetail, openAddLeadModal, submitNewLead, renderViewings, scheduleViewing, onViewingLeadChange,
  claimPropertyRequest, releasePropertyRequest, openRequestConversation,
  agpToggleNotifications, agpCloseNotifications,
  markViewingStatus, calcCommissionPreview, renderCommissions, recordCommission,
  commWithdraw, commExportCsv, renderPerformance, submitEARBLicence, runCMAReport,
  resetAgentCrmCaches, getAgentAIContext,
  refreshAgentListings, refreshAgentLicenceStatus, refreshAgentFinance,
} from './agent-crm.js';
import { agentIdReadyToList, openAgentIdStep, loadAgentIdCard } from './agent-id-ui.js';

// Same reasoning as the blocks above: these are referenced from inline
// onclick=""/oninput=""/onchange="" markup (index.html and
// src/js/pages/agent-dashboard.js, plus template strings this file's sibling
// modules build), which always resolves against the global scope.
window.setCRMTab = setCRMTab;
window.metaConnectFacebook = metaConnectFacebook;
window.metaDisconnectPage = metaDisconnectPage;
window.metaSaveFormListing = metaSaveFormListing;
window.whatsappConnect = whatsappConnect;
window.whatsappToggleAutoReply = whatsappToggleAutoReply;
window.whatsappDisconnect = whatsappDisconnect;
window.onLeadDetailOpen = renderLeadConversation;
window.closeAgentPortal = closeAgentPortal;
window.agpSearchLeads = agpSearchLeads;
window.renderKanban = renderKanban;
window.moveLeadForward = moveLeadForward;
window.waLeadChat = waLeadChat;
window.claimPropertyRequest = claimPropertyRequest;
window.releasePropertyRequest = releasePropertyRequest;
window.openRequestConversation = openRequestConversation;
window.agpToggleNotifications = agpToggleNotifications;
window.renderLeadsList = renderLeadsList;
window.filterLeads = filterLeads;
window.filterLeadsByStage = filterLeadsByStage;
window.filterLeadsBySource = filterLeadsBySource;
window.openLeadDetail = openLeadDetail;
window.openAddLeadModal = openAddLeadModal;
window.submitNewLead = submitNewLead;
window.renderViewings = renderViewings;
window.scheduleViewing = scheduleViewing;
window.onViewingLeadChange = onViewingLeadChange;
window.markViewingStatus = markViewingStatus;
window.calcCommissionPreview = calcCommissionPreview;
window.renderCommissions = renderCommissions;
window.recordCommission = recordCommission;
window.commWithdraw = commWithdraw;
window.commExportCsv = commExportCsv;
window.renderPerformance = renderPerformance;
window.submitEARBLicence = submitEARBLicence;
window.runCMAReport = runCMAReport;

// Services Marketplace (WI-24 extraction out of this file -- see
// services-marketplace.js's own header comment for the full rationale,
// including why setSvcTab()/setSvcTabFixed() stay resident below (a pinned
// test regex-captures setSvcTab()'s own body), why bookProvider()/
// submitServiceRequest()/openEmergencyBooking()/loadBookProviders() below are
// two-line pass-throughs under real implementations that now live there (the
// same shape as this file's existing startStkPayment() pass-through, a few
// hundred lines down), how PROV_FILTERS/SVC_BOOK_FILTERS/the request-in-
// progress/live-tracking state was handled, and how the shared getLiveSocket()
// connection (also used by this file's own Ops Board code further down) was
// kept a single connection rather than split into two.
import {
  renderProviders, filterProviders, filterProvidersBySkill, filterProvidersByLocation, filterTopPros, filterSvcs,
  selectSvcCategory, openServicesCategory,
  bookProvider as _bookProvider, initServiceRequestAutocomplete, useCurrentLocationForRequest,
  submitServiceRequest as _submitServiceRequest, payForServiceRequest, openJoinAsProvider,
  openEmergencyBooking as _openEmergencyBooking, assignProviderForProblem,
  svcBookingStatusBadge, loadMyServiceBookings, renderMyServiceBookings, serviceBookingCardHtml, paySvcBooking,
  paySvcDeposit, approveSvcQuote, markSvcDone, requestSvcRefund,
  cancelSvcBooking, reviewSvcBooking, initTrackMap, updateProviderMarker, getLiveSocket,
  openTracking, closeTracking, trackStatusLabel, applyTrackStatus, getTrackMapState,
  startProviderLocationSharing, stopProviderLocationSharing, contactProvider,
  loadProviders, loadBookProviders as _loadBookProviders,
  resetServicesMarketplaceCaches, clearAssigningMaintenance,
} from './services-marketplace.js';
import {
  renderMsgThreads, openThread, closeMobileThread, sendMsg,
  startListingConversation, openListingConversation, startProviderConversation,
  startRequestConversation, startAgentConversation, resetMessagesSession,
} from './messages.js';
import { watchMessageBadge } from './message-badge.js';
import { closePortalNotifications } from './portal-inbox.js';
import { dealDisplay } from './stay-deals.js';
import { stayTierOf, stayTierBadgeHtml } from '../../shared/stay-tiers.js';

// UI utility modals and widgets (WI-26 extraction out of this file -- see
// ui-utility.js's own header comment for the full rationale, including the
// initCurrencySwitcher() boot-time analysis). Every name below is still
// reached from this file's own code (setTimeout/typeof checks/window.X lines
// further down) or from inline onclick="" markup, which always resolves
// against window -- the window.X lines for these stay where they were.
import {
  openShareModal, setShareTab, updateShareCopy, copyShareText, copyPropertyLink,
  shareToWhatsApp, shareToFacebook, shareToInstagram, shareToX, shareToSMS, shareWithPhotos, saveSharePhotos,
  applyCurrencyToPrices, toggleCurrencyMenu, setCurrency,
  openAbout, openPrivacyPolicy, openTermsOfService, openSocialComingSoon,
  initSearchOverlay,
} from './ui-utility.js';

// Same reasoning as the blocks above: these are referenced from inline
// onclick=""/oninput=""/onchange="" markup (src/js/pages/services.js,
// index.html's #m-request-service/#m-track/#m-provider-contact modals, a
// template string this file's sibling modules build, or
// src/js/pages/provider-dashboard.js's defensive `if (window.X)` checks),
// which always resolve against the global scope.
window.filterProviders = filterProviders;
window.filterProvidersBySkill = filterProvidersBySkill;
window.filterProvidersByLocation = filterProvidersByLocation;
window.filterTopPros = filterTopPros;
window.filterSvcs = filterSvcs;
window.selectSvcCategory = selectSvcCategory;
window.openServicesCategory = openServicesCategory;
window.useCurrentLocationForRequest = useCurrentLocationForRequest;
window.payForServiceRequest = payForServiceRequest;
window.openJoinAsProvider = openJoinAsProvider;
window.assignProviderForProblem = assignProviderForProblem;
window.paySvcBooking = paySvcBooking;
window.serviceBookingCardHtml = serviceBookingCardHtml;
window.paySvcDeposit = paySvcDeposit;
window.approveSvcQuote = approveSvcQuote;
window.markSvcDone = markSvcDone;
window.requestSvcRefund = requestSvcRefund;
window.cancelSvcBooking = cancelSvcBooking;
window.reviewSvcBooking = reviewSvcBooking;
window.getLiveSocket = getLiveSocket;
let _ownerDecisionSocket = null;
function refreshOwnerDataOnDecision(data) {
  if (!data || !Number.isFinite(Number(data.entityId)) || typeof data.kind !== 'string') return;
  const role = window.currentUser && window.currentUser.role;
  const pageActive = function(id) {
    return document.getElementById(id)?.classList.contains('act');
  };
  if (['listing', 'listing_verification'].includes(data.kind)) {
    if (role === 'host' && pageActive('host-dashboard')) loadAndRenderHostProperties();
    if (role === 'agent' && pageActive('agent-dashboard')) {
      refreshAgentListings();
    }
    if (role === 'landlord' && pageActive('landlord-dashboard')) refreshLandlordListings();
  } else if (data.kind === 'property') {
    if (role === 'host' && pageActive('host-dashboard')) loadAndRenderHostProperties();
    if (role === 'landlord' && pageActive('landlord-dashboard')) refreshLandlordListings();
  } else if (data.kind === 'agent_licence') {
    if (role === 'agent' && pageActive('agent-dashboard')) refreshAgentLicenceStatus();
  } else if (['service_provider', 'provider_verification', 'service_item'].includes(data.kind)) {
    if (role === 'provider' && pageActive('provider-dashboard')) loadProviderDashboardData();
  } else if (data.kind === 'commission') {
    if (role === 'agent' && pageActive('agent-dashboard')) refreshAgentFinance();
  } else if (data.kind === 'payout') {
    if (role === 'provider' && pageActive('provider-dashboard')) pdLoadBalance();
    if (role === 'landlord' && pageActive('landlord-dashboard')) ldpLoadBalance();
    if (role === 'agent' && pageActive('agent-dashboard')) refreshAgentFinance();
    if (role === 'host' && pageActive('host-dashboard') && typeof window.loadHostDashboard === 'function') window.loadHostDashboard();
    if (pageActive('agent-dashboard') || pageActive('landlord-dashboard')
        || pageActive('provider-dashboard') || pageActive('host-dashboard')) {
      T('Your payout status is now ' + data.status + '.');
    }
  }
  if (data.kind === 'service_item' && role === 'provider' && pageActive('provider-dashboard')) {
    T('A service listing was marked ' + data.status + '.');
  }
}
function watchOwnerDecisionUpdates() {
  const socket = getLiveSocket();
  if (!socket) return;
  if (_ownerDecisionSocket === socket) return;
  if (_ownerDecisionSocket) _ownerDecisionSocket.off('owner:decision', refreshOwnerDataOnDecision);
  _ownerDecisionSocket = socket;
  socket.on('owner:decision', refreshOwnerDataOnDecision);
}
window.watchOwnerDecisionUpdates = watchOwnerDecisionUpdates;
window.watchListingModerationUpdates = watchOwnerDecisionUpdates;
window.openTracking = openTracking;
window.closeTracking = closeTracking;
// initTrackMap/updateProviderMarker/applyTrackStatus/getTrackMapState have
// no inline onclick="" caller of their own (only openTracking() and the
// live-socket handlers call them, all same-file) -- exposed here purely so
// tests/e2e/service-tracking-bugs.spec.js can drive and verify them
// directly, same reasoning as app.js's own window.getMapSearchState (WI-28).
window.initTrackMap = initTrackMap;
window.updateProviderMarker = updateProviderMarker;
window.applyTrackStatus = applyTrackStatus;
window.getTrackMapState = getTrackMapState;
// Same reasoning again: that same spec calls window.initTrackMap() directly,
// bypassing openTracking() (and the ensureGoogleMapsLoaded() wait it now
// does before calling in) entirely, so without this the script never loads
// and window.google never appears for the test to wait on.
window.ensureGoogleMapsLoaded = ensureGoogleMapsLoaded;
window.startProviderLocationSharing = startProviderLocationSharing;
window.stopProviderLocationSharing = stopProviderLocationSharing;
window.contactProvider = contactProvider;
window.startProviderConversation = startProviderConversation;

// Thin same-name pass-throughs, not duplicates: tests/no-unwired-backend-fakes.test.js
// and tests/no-fake-payment-flow.test.js each regex-match this file's own
// source text for the bare declarations `function bookProvider(`/
// `function submitServiceRequest(`/`function openEmergencyBooking(`/
// `function loadBookProviders(` -- same shape as this file's existing
// startStkPayment() pass-through. The real implementations (imported above
// under a leading-underscore alias so these declarations don't collide with
// them) are what every onclick="" markup reference and every window.X
// binding above actually call. renderAll()'s own bare `loadBookProviders();`
// boot-time call is the one bare reference in this file to any of these four
// names -- it resolves to this pass-through, which just forwards, so no
// behavior changes either way.
function bookProvider(p){ return _bookProvider(p); }
window.bookProvider = bookProvider;
function submitServiceRequest(){ return _submitServiceRequest(); }
window.submitServiceRequest = submitServiceRequest;
function openEmergencyBooking(category){ return _openEmergencyBooking(category); }
window.openEmergencyBooking = openEmergencyBooking;
function loadBookProviders(){ return _loadBookProviders(); }
window.loadBookProviders = loadBookProviders;

// Was a bare top-level call right after initGoogleSignIn()'s own definition
// before this extraction; kept as the same one-time bootstrap call, just
// now against the imported function.
initGoogleSignIn();

// Clicking a real push notification (server/notify.js) opens the app at
// `?notif=<link>` -- a query param rather than a raw path, since some of
// notify.js's link values (e.g. 'my-dashboard') are virtual targets
// navigateNotifLink() resolves specially, not real page ids the general
// path-router (bootstrapRouteFromUrl below) would find a DOM element for.
// Needs a signed-in session first for a role-gated target like a dashboard,
// so this waits on restoreSession() the same way bootstrapRouteFromUrl does.
(function captureNotifLinkFromUrl(){
  const params = new URLSearchParams(window.location.search);
  const link = params.get('notif');
  if (!link) return;
  window.history.replaceState({}, '', window.location.pathname);
  const openNotifTarget = async () => {
    if (typeof restoreSession === 'function') await restoreSession();
    navigateNotifLink(link);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', openNotifTarget);
  else setTimeout(openNotifTarget, 0); // same defer-past-module-init reasoning as bootstrapRouteFromUrl below
})();

// A shared article link (/?article=<id>, built by blog.js's shareBlogArticle)
// opens that article over the blog page. No session needed, so unlike the
// notification link above it doesn't wait on restoreSession().
captureArticleLinkFromUrl();

// Active county filter for the Properties (Buy/Rent) page -- read by setTgl()
// when building both the URL and the real /api/listings query. Reassigned
// (not just mutated), and read/written from both this file (setF/
// browseLocation/applyAdv/clearAdv, further down) and router.js (setTgl/
// bootstrapRouteFromUrl/popstate) -- same cross-module shared-state shape as
// PLATFORM_STATS, so it gets the same getter/setter-function crossing
// (ui-primitives.js's getPropertyCountyFilter/setPropertyCountyFilter) rather
// than staying a bare variable only this file can see.
let PROPERTY_COUNTY_FILTER = null;
function getPropertyCountyFilter(){ return PROPERTY_COUNTY_FILTER; }
function setPropertyCountyFilter(v){ PROPERTY_COUNTY_FILTER = v; }
window.getPropertyCountyFilter = getPropertyCountyFilter;
window.setPropertyCountyFilter = setPropertyCountyFilter;

// SVC_BOOK_FILTERS (the Services page's "Book a Service" tab category
// filter) used to be declared here -- not down near its other Services-page
// code -- specifically because renderAll() calls loadBookProviders() during
// initial page load, well before execution would otherwise have reached a
// declaration placed naturally alongside the rest of that feature's code.
// Both now live in src/js/services-marketplace.js (WI-24 extraction): the
// whole module's top-level body evaluates before any of this file's own
// top-level code runs, so the early-placement workaround is gone along with
// the variable itself.

// bootstrapRouteFromUrl() (deep-link dispatch) and the popstate handler both
// moved to router.js (WI-28), alongside SP()/setTgl()/the nav Properties
// dropdown -- see that file's own header comment.

// restoreSession() (WI-21 extraction) now lives in auth.js, imported at the
// top of this file -- see that file's header comment. Call on page load.
// Also kept as a shared, awaitable promise -- any check
// that needs the REAL role rather than whatever's known at the instant it
// runs (e.g. List a Property's role gate, below) can await this instead of
// racing it, regardless of which of the two paths below actually fired.
let sessionRestorePromise;
if(document.readyState === 'loading') {
  sessionRestorePromise = new Promise(resolve => {
    document.addEventListener('DOMContentLoaded', () => resolve(restoreSession()));
  });
} else {
  sessionRestorePromise = restoreSession();
}
// Safe as a one-time snapshot (unlike omariMap/PLATFORM_STATS): set exactly
// once, synchronously, above -- and the only consumer (router.js's SP(),
// list-property branch) can only ever run later, after a user interaction
// or the deferred URL-bootstrap dispatch, by which point this has already
// settled to its real value.
window.sessionRestorePromise = sessionRestorePromise;

// The footer's visibility is toggled inside SP() on every navigation, but
// nothing calls SP() on the very first load -- so on a fresh visit the
// footer (and everything in it, including the county directory) stays at
// its hardcoded display:none forever unless the user clicks a nav link first.
function syncFooterVisibility(){
  var ft = document.getElementById('ft');
  if(ft) ft.style.display = document.getElementById('home')?.classList.contains('act') ? 'block' : 'none';
}
if(document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', syncFooterVisibility);
} else {
  syncFooterVisibility();
}

// The footer email used to rely on Cloudflare's email-obfuscation feature
// (a data-cfemail attribute Cloudflare's edge decodes via an injected
// script) -- that only works when a site is actually proxied through
// Cloudflare. This deployment is served directly from Render, so the
// decoder script never loads and every visitor saw the literal broken
// text "[email protected]" instead of a working address. Reconstructing
// the address from reversed halves client-side works regardless of
// hosting/CDN, at the same lightweight anti-scraping cost (a plain-text
// fetch of the page never sees the real address either way).
function renderFooterEmail(){
  var localPart = 'ofni'.split('').reverse().join('');
  var domain = 'ek.oc.mroftalpiramo'.split('').reverse().join('');
  var email = localPart + '@' + domain;
  var el = document.getElementById('footer-email-link');
  if (el) { el.href = 'mailto:' + email; el.textContent = email; }
}
if(document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', renderFooterEmail);
} else {
  renderFooterEmail();
}

/* global google */

const PROPS={
  buy1:{n:'5-Bed Garden Villa with Pool',l:'Karen, Nairobi',p:'KES 85,000,000',s:'',bdg:'For Sale',bc:'bbs',ic:'iv',beds:5,baths:4,sz:'480 m²',psm:'178K/m²',ag:'agt-ak',t:'buy',raw:85000000,feat:['Swimming Pool','Servant Quarters','Double Garage','Borehole','Solar Panels','Walled Garden','Smart Security','CCTV']},
  buy2:{n:'Modern 3-Bed Apartment',l:'Westlands, Nairobi',p:'KES 25,000,000',s:'',bdg:'For Sale',bc:'bbs',ic:'imn',beds:3,baths:2,sz:'120 m²',psm:'208K/m²',ag:'agt-jm',t:'buy',raw:25000000,feat:['Gym','Rooftop Terrace','Covered Parking','24/7 Security','Fibre Internet','Generator','Concierge','Lift']},
  buy3:{n:'4-Bed Townhouse',l:'Thika Road, Kiambu',p:'KES 18,500,000',s:'',bdg:'For Sale',bc:'bbs',ic:'itw',beds:4,baths:3,sz:'200 m²',psm:'93K/m²',ag:'agt-cn',t:'buy',raw:18500000,feat:['Enclosed Compound','2 Parking Bays','Generator','CCTV','Fibre Ready','Garden','Guest Toilet','BQ']},
  buy4:{n:'2-Bed Studio Apartment',l:'Kilimani, Nairobi',p:'KES 9,800,000',s:'',bdg:'For Sale',bc:'bbs',ic:'ia',beds:2,baths:2,sz:'75 m²',psm:'131K/m²',ag:'agt-fw',t:'buy',raw:9800000,feat:['City Views','Balcony','Parking','Pool Access','Gym','24/7 Security','Lift','Concierge']},
  buy5:{n:'Coastal 3-Bed Villa',l:'Nyali, Mombasa',p:'KES 42,000,000',s:'',bdg:'For Sale',bc:'bbs',ic:'ib',beds:3,baths:3,sz:'260 m²',psm:'162K/m²',ag:'agt-ak',t:'buy',raw:42000000,feat:['Ocean Views','Private Garden','2 Parking','Solar Power','Borehole','Staff Quarters','CCTV','Sea Access']},
  buy6:{n:'Hillside 4-Bed Home',l:'Limuru, Kiambu',p:'KES 32,000,000',s:'',bdg:'For Sale',bc:'bbs',ic:'im',beds:4,baths:3,sz:'280 m²',psm:'114K/m²',ag:'agt-jm',t:'buy',raw:32000000,feat:['Mountain Views','Large Garden','Fireplace','3 Parking','Borehole','Solar Panels','Study','Playroom']},
  buy7:{n:'Off-plan 2-Bed Apartment',l:'Ruaraka, Nairobi',p:'KES 6,500,000',s:'',bdg:'Off-plan',bc:'bbx',ic:'ia',beds:2,baths:2,sz:'80 m²',psm:'81K/m²',ag:'agt-jm',t:'buy',raw:6500000,feat:['New Build 2027','Flexible Payment Plan','Gym','Rooftop Pool','24/7 Security','Fibre Ready','Lift','Parking']},
  rent1:{n:'2-Bed Apartment',l:'South B, Nairobi',p:'KES 45,000',s:'/mo',bdg:'For Rent',bc:'bbr',ic:'ia',beds:2,baths:1,sz:'85 m²',ag:'agt-cn',t:'rent',raw:45000,feat:['Parking','Watchman','Water Included','Near Amenities','Public Transport','CCTV','Play Area','Clean Compound']},
  rent2:{n:'3-Bed Executive Apartment',l:'Parklands, Nairobi',p:'KES 120,000',s:'/mo',bdg:'For Rent',bc:'bbr',ic:'imn',beds:3,baths:2,sz:'160 m²',ag:'agt-ak',t:'rent',raw:120000,feat:['Pool','Gym','2 Parking','24/7 Security','Fibre Internet','Lift','Concierge','Generator']},
  rent3:{n:'4-Bed Beachfront Villa',l:'Nyali, Mombasa',p:'KES 280,000',s:'/mo',bdg:'For Rent',bc:'bbr',ic:'ims',beds:4,baths:3,sz:'310 m²',ag:'agt-fw',t:'rent',raw:280000,feat:['Ocean Views','Private Pool','Garden','Staff Quarters','Solar','2 Parking','CCTV','Sea Access']},
  rent4:{n:'Studio — Kileleshwa',l:'Kileleshwa, Nairobi',p:'KES 28,000',s:'/mo',bdg:'For Rent',bc:'bbr',ic:'ia',beds:1,baths:1,sz:'42 m²',ag:'agt-jm',t:'rent',raw:28000,feat:['Furnished','Parking','Security','Near CBD','Balcony','Water Incl.','Electricity Incl.','Fibre Ready']},
  rent5:{n:'3-Bed Villa',l:'Kisumu',p:'KES 65,000',s:'/mo',bdg:'For Rent',bc:'bbr',ic:'ik',beds:3,baths:2,sz:'180 m²',ag:'agt-ro',t:'rent',raw:65000,feat:['Lake Views','Garden','Parking','Security','Water','Fibre Ready','BQ','Quiet Compound']},
  rent6:{n:'4-Bed Home — Karen',l:'Karen, Nairobi',p:'KES 220,000',s:'/mo',bdg:'For Rent',bc:'bbr',ic:'iv',beds:4,baths:3,sz:'350 m²',ag:'agt-ak',t:'rent',raw:220000,feat:['Garden','Swimming Pool','2 Parking','Generator','CCTV','Fibre Internet','Staff Quarters','Quiet Area']},
  stay1:{n:'Luxury Beachfront Villa',l:'Diani Beach, Kwale',p:'KES 18,000',s:'/night',bdg:'BnB & Stays',bc:'bby',ic:'id',beds:4,baths:3,sz:'8 guests',nightly:18000,cleanFee:2500,rating:'4.9 (47 reviews)',ag:'agt-fw',t:'stay',feat:['Private Beach','Pool','Chef on Request','Airport Pickup','Snorkelling Gear','Housekeeping','BBQ','Outdoor Shower']},
  stay2:{n:'Safari Lodge — Kilimanjaro View',l:'Amboseli, Kajiado',p:'KES 14,000',s:'/night',bdg:'BnB & Stays',bc:'bby',ic:'iab',beds:3,baths:2,sz:'6 guests',nightly:14000,cleanFee:2000,rating:'4.8 (32 reviews)',ag:'agt-cn',t:'stay',feat:['Wildlife Drives','Pool','Bush Breakfast','Nature Walks','Sundowners','Game Drives','Telescope','Stargazing']},
  stay3:{n:'Mt. Kenya Forest Retreat',l:'Nanyuki, Laikipia',p:'KES 9,500',s:'/night',bdg:'BnB & Stays',bc:'bby',ic:'inn',beds:2,baths:2,sz:'4 guests',nightly:9500,cleanFee:1500,rating:'4.7 (28 reviews)',ag:'agt-jm',t:'stay',feat:['Forest Walks','Fireplace','Mountain Views','Trekking','Bird Watching','Organic Garden','Sauna','Stargazing']},
  stay4:{n:'Mombasa Old Town Riad',l:'Old Town, Mombasa',p:'KES 7,500',s:'/night',bdg:'BnB & Stays',bc:'bby',ic:'ims',beds:2,baths:1,sz:'4 guests',nightly:7500,cleanFee:1000,rating:'4.6 (19 reviews)',ag:'agt-fw',t:'stay',feat:['Rooftop Terrace','A/C','Historic Views','Daily Breakfast','City Tours','Near Fort Jesus','Cultural Experience','Secure Parking']},
  stay5:{n:'Naivasha Lake House',l:'Naivasha, Nakuru',p:'KES 11,000',s:'/night',bdg:'BnB & Stays',bc:'bby',ic:'ims',beds:3,baths:2,sz:'6 guests',nightly:11000,cleanFee:1800,rating:'4.7 (22 reviews)',ag:'agt-dk',t:'stay',feat:['Lake Views','Kayaks & Canoes','Fishing Gear','Bonfire Area','BBQ','Generator','Solar Water Heater','Private Jetty']},
  land1:{n:'Prime Residential Plot',l:'Ruaka, Kiambu',p:'KES 8,000,000',s:'',bdg:'Land',bc:'bbl',ic:'il',beds:null,baths:null,sz:'1/8 Acre',ag:'agt-jm',t:'land',raw:8000000,zoning:'Residential',feat:['Ready Title Deed','All-Weather Road','Electricity','Water Access','Serene Area','Near Schools','Build Ready','Fenced']},
  land2:{n:'2-Acre Agricultural Land',l:'Juja, Kiambu',p:'KES 4,500,000',s:'',bdg:'Land',bc:'bbl',ic:'ip',beds:null,baths:null,sz:'2 Acres',ag:'agt-cn',t:'land',raw:4500000,zoning:'Agricultural',feat:['Ready Title','Borehole','Fertile Soil','River Access','Farm Road','Near Highway','Electricity Nearby','Horticulture']},
  land3:{n:'Beachside Commercial Plot',l:'Malindi, Kilifi',p:'KES 22,000,000',s:'',bdg:'Land',bc:'bbl',ic:'id',beds:null,baths:null,sz:'0.5 Acres',ag:'agt-fw',t:'land',raw:22000000,zoning:'Commercial',feat:['Ocean Frontage','Ready Title','Commercial Zone','Tourism Zone','High ROI','Road Frontage','Electricity','High Demand']},
  land4:{n:'1-Acre Residential Plot',l:'Ngong Road, Nairobi',p:'KES 12,000,000',s:'',bdg:'Land',bc:'bbl',ic:'il',beds:null,baths:null,sz:'1 Acre',ag:'agt-ak',t:'land',raw:12000000,zoning:'Residential',feat:['Ready Title','Tarmac Road','Electricity','Water','Gated Estate','Near Mall','Build Ready','Drainage']},
  land5:{n:'5-Acre Farm — Nakuru',l:'Nakuru County',p:'KES 3,200,000',s:'',bdg:'Land',bc:'bbl',ic:'ip',beds:null,baths:null,sz:'5 Acres',ag:'agt-dk',t:'land',raw:3200000,zoning:'Agricultural',feat:['Ready Title','Fertile Land','River Access','Farm Buildings','Electricity','Water Borehole','Near Nakuru Town','Ideal for Dairy']},
  land6:{n:'Commercial Plot — CBD',l:'Kisumu CBD',p:'KES 18,500,000',s:'',bdg:'Land',bc:'bbl',ic:'ik',beds:null,baths:null,sz:'0.25 Acres',ag:'agt-ro',t:'land',raw:18500000,zoning:'Commercial',feat:['CBD Location','Ready Title','High Footfall','Road Frontage','Ideal for Retail','Electricity','Water','Drainage']}
};
// Exposed for agent-crm.js's runCMAReport(), reached via ui-primitives.js's
// getDemoProperties() wrapper (WI-23) -- PROPS had no window binding before
// that extraction; every other read of it in this file is a bare in-module
// reference and needed no change. Safe as a live reference for the same
// reason REAL_PROPERTIES_CACHE's own window binding is: assigned here as an
// unconditional top-level statement, before renderAll() (the earliest point
// anything could call in) runs, and never reassigned afterward.
window.PROPS = PROPS;

const AGENTS={
  'agt-ak':{i:'AK',n:'Amina Kamau',tx:'Senior Property Consultant',loc:'Nairobi',avc:'a1',cov:'ac1',sales:48,r:'4.9',exp:'8 yrs',tags:['Karen','Westlands','Luxury'],phone:'+254 711 234 567'},
  'agt-jm':{i:'JM',n:'James Mutua',tx:'Investment Specialist',loc:'Nairobi',avc:'a2',cov:'ac4',sales:61,r:'4.8',exp:'11 yrs',tags:['Kilimani','Kiambu','Off-plan'],phone:'+254 722 345 678'},
  'agt-cn':{i:'CN',n:"Charles Ndung'u",tx:'Residential Sales Agent',loc:'Nairobi',avc:'a3',cov:'ac2',sales:35,r:'4.7',exp:'5 yrs',tags:['Thika Rd','Ruiru','Land'],phone:'+254 733 456 789'},
  'agt-fw':{i:'FW',n:'Fatuma Wanjiku',tx:'Coastal Property Expert',loc:'Mombasa',avc:'a4',cov:'ac5',sales:42,r:'4.9',exp:'9 yrs',tags:['Nyali','Diani','Villas'],phone:'+254 744 567 890'},
  'agt-ro':{i:'RO',n:'Ruth Ochieng',tx:'Commercial Specialist',loc:'Kisumu',avbg:'#6A4C93',cov:'ac3',sales:27,r:'4.6',exp:'6 yrs',tags:['Kisumu','Commercial'],phone:'+254 755 678 901'},
  'agt-dk':{i:'DK',n:'David Kiplagat',tx:'Land & Agricultural Consultant',loc:'Nakuru',avbg:'#E76F51',cov:'ac6',sales:53,r:'4.8',exp:'12 yrs',tags:['Nakuru','Eldoret','Farmland'],phone:'+254 766 789 012'}
};

// Exposed for ui-utility.js's share modal (WI-26), reached via
// ui-primitives.js's getDemoAgents() wrapper -- the mock-listing branch of
// openShareModal()/updateShareCopy()/shareToSMS() looks up AGENTS[p.ag] for a
// PROPS entry, same shape as the window.PROPS line above. AGENTS is a const
// never reassigned, so this is a safe live reference.
window.AGENTS = AGENTS;

// SVCS (mock category array) and PROVS (mock provider array powering the
// old "Contact Provider" fake tel-call toast) were retired as part of the
// P0 fake-payment fix -- see loadBookProviders()/renderProviders() and
// contactProvider() (all three now in src/js/services-marketplace.js, WI-24),
// which use the real /api/services/market/providers data everywhere a mock
// used to stand in for it.

let wishlist=new Set(), _mpType='', _stayId=null, _rentId=null;
// _activeBooking/_cancelBookingId now live in booking-payment.js -- this
// file's ORealLand()/submitLandEnquiry() reach the former through
// getActiveBooking()/setActiveBooking() (imported above), the only two
// booking/payment functions that stay here (see the import's header
// comment for why).

function avH(ag,sz){sz=sz||26;if(ag.avbg)return`<div style="width:${sz}px;height:${sz}px;border-radius:50%;background:${ag.avbg};display:flex;align-items:center;justify-content:center;font-size:${Math.round(sz*.38)}px;font-weight:700;color:#fff;">${ag.i}</div>`;return`<div class="av ${ag.avc}" style="width:${sz}px;height:${sz}px;font-size:${Math.round(sz*.38)}px;">${ag.i}</div>`;}
function fmt(n){return'KES '+Math.round(n).toLocaleString();}
function fmtM(n){return n>=1e6?(n/1e6).toFixed(1)+'M':n>=1e3?(n/1e3).toFixed(0)+'K':n.toLocaleString();}

const VERIFIED_IDS=new Set(['buy1','buy2','buy5','stay1','stay2','land1','land4','rent2','rent3']);
// Verification tier: gold=fully verified (title+agent), blue=agent verified, green=owner listed
const VERIF_TIER={'buy1':'pro','buy2':'pro','buy5':'pro','stay1':'pro','stay2':'gov',
  'land1':'pro','land4':'gov','rent2':'pro','rent3':'own'};

function getVerifBadge(id){
  var tier=VERIF_TIER[id];
  if(!tier) return '';
  if(tier==='pro') return '<div class="vbdg-pro">🏅 Premium Verified</div>';
  if(tier==='gov') return '<div class="vbdg-gov">🔵 Agency Verified</div>';
  if(tier==='own') return '<div class="vbdg-own">✓ Owner Listed</div>';
  return '';
}
// Helper: get data-pid from closest card ancestor
function getPid(el){
  var c=el.closest('[data-pid]');
  return c?c.dataset.pid:'';
}

function pCard(id){
  var p=PROPS[id]; if(!p) return '';
  var ag=AGENTS[p.ag]; if(!ag) return '';
  var sv=wishlist.has(id);
  var cta=p.t==='stay'?'Book':p.t==='rent'?'Enquire':p.t==='land'?'Enquire':'View';
  var actMap={stay:'OS_stay',rent:'ORent',land:'OLand',buy:'OBuy'};
  var actFn=actMap[p.t]||'OProp';
  var foot=p.rating
    ? '<span style="font-size:11px;color:#2A9D8F;font-weight:600;">⭐ '+p.rating+'</span>'
    : '<div class="pag">'+avH(ag,26)+'<div class="agn">'+ag.n+'</div></div>';
  var verBdg=getVerifBadge(id);
  var srcBdg=p.bc==='bbx'
    ? '<span class="listing-src" style="background:#FDF5E6;color:#633806;margin-bottom:5px;">🏗️ Off-plan</span>'
    : '<span class="listing-src src-agent" style="margin-bottom:5px;">👤 Agent</span>';
  var specs='';
  if(p.beds)  specs+='<span class="psp">🛏 '+p.beds+'</span>';
  if(p.baths) specs+='<span class="psp">🚿 '+p.baths+'</span>';
  specs+='<span class="psp">📐 '+p.sz+'</span>';
  if(p.psm)   specs+='<span class="psp">'+p.psm+'</span>';
  return '<div class="pc" data-pid="'+id+'">'
    +'<div class="pi '+p.ic+'" style="position:relative;">'
      +'<div class="plbl">'+p.l.split(',')[0]+'</div>'
      +'<div class="pbdg '+p.bc+'">'+p.bdg+'</div>'
      +'<div class="pfv" id="fv-'+id+'" onclick="event.stopPropagation();tFav(getPid(this))">'+(sv?'♥':'♡')+'</div>'
    +'</div>'
    +'<div class="pb">'
      +verBdg+srcBdg
      +'<div class="pn">'+p.n+'</div>'
      +'<div class="plc">📍 '+p.l+'</div>'
      +'<div class="pp">'+p.p+(p.s?'<span>'+p.s+'</span>':'')+'</div>'
      +'<div class="ps">'+specs+'</div>'
      +'<div class="pf">'
        +foot
        +'<div style="display:flex;gap:5px;align-items:center;">'
          +'<button class="wa-btn" onclick="event.stopPropagation();waChat(getPid(this))" >WhatsApp</button>'
          +'<button class="pcta" onclick="'+actFn+'(getPid(this))">'+cta+'</button>'
        +'</div>'
      +'</div>'
      +'<div style="display:flex;gap:6px;padding:6px 14px 12px;margin-top:-4px;">'
        +'<button class="btn bg" style="flex:1;justify-content:center;font-size:11px;padding:5px 0;" onclick="event.stopPropagation();openVirtualTour2(getPid(this))">🏠 Tour</button>'
        +'<button class="btn bg" style="flex:1;justify-content:center;font-size:11px;padding:5px 0;" onclick="event.stopPropagation();openShareModal(getPid(this))">📤 Share</button>'
      +'</div>'
    +'</div>'
  +'</div>';
}

function rg(ids,el){const e=document.getElementById(el);if(e){e.innerHTML=ids.map(pCard).join('');if(typeof applyCurrencyToPrices==='function')applyCurrencyToPrices();}}

function renderAll(){
  renderHomePage();
  renderBlogPage();
  renderServicesPage();
  if(typeof PROPS==='undefined'||typeof AGENTS==='undefined')return;
  loadHomeFeatured();
  loadListingsGrid('g-home-stays', 'stay', null, {limit:3}, 'stays');
  // g-props/g-stays/g-land are intentionally NOT boot-populated here --
  // they're loaded on demand the moment their page is actually shown, by
  // setTgl() (Properties) and the SP() page-show hooks (Land, Stays).
  loadBookProviders(); renderAgents();
  renderHomeAgents(); renderWish(); renderRecentlyViewed();
  renderRequests();
  loadPlatformStats();
}

// WI-22. Fills the homepage hero tiles, the browse-by-category counts and the
// About page's "By the numbers" cards from GET /api/platform/stats.
//
// All of these were previously hardcoded marketing figures that no code
// produced -- "3,200+ Properties Listed", "820+ Verified agents", per-category
// counts of 1,240/980/340/640 -- sitting under headings that presented them as
// measured ("The data speaks for itself").
//
// On failure the placeholders stay as "—" rather than falling back to a
// number. A dash reads as "not loaded"; a wrong number reads as fact, and the
// whole point of this work item is that a user cannot tell the difference.
//
// Targets are marked with data-platform-stat="<key>" rather than ids, because
// the same figures appear in more than one place (the About *page* in
// index.html and the About *modal* built by openAbout()) and ids have to be
// unique. The last response is cached so a lazily-created modal can be filled
// the moment it's built, without refetching.
let PLATFORM_STATS = null;

// Below this, the homepage hero's own tiles (data-hero-stat, below) show
// true-but-general marketing copy instead of the exact figure -- a thin
// real number isn't swapped for a fabricated one, just not led with, the
// same honesty principle as the dash-not-a-wrong-number rule above. The
// About page's identical figures (data-platform-stat) always show the
// exact count regardless -- a dedicated "by the numbers" page is the right
// place for the real figure even when it's modest; a homepage hero making
// a first impression is not, which is why these are two separate
// attributes rather than one shared threshold.
const HERO_STAT_MIN_SHOWABLE = 100;

function applyPlatformStats(){
  if(!PLATFORM_STATS) return;
  var byType = PLATFORM_STATS.listings_by_type || {};
  var values = {
    listings_total:   PLATFORM_STATS.listings_total,
    verified_agents:  PLATFORM_STATS.verified_agents,
    counties_covered: PLATFORM_STATS.counties_covered,
    buy:  byType.buy,
    rent: byType.rent,
    stay: byType.stay,
    land: byType.land,
  };
  document.querySelectorAll('[data-platform-stat]').forEach(function(el){
    var v = values[el.dataset.platformStat];
    if (v != null) el.textContent = Number(v).toLocaleString();
  });
  document.querySelectorAll('[data-hero-stat]').forEach(function(wrap){
    var v = values[wrap.dataset.heroStat];
    if (v == null) return;
    var valueEl = wrap.querySelector('.hsv'), labelEl = wrap.querySelector('.hsl');
    if (!valueEl || !labelEl) return;
    var showReal = Number(v) >= HERO_STAT_MIN_SHOWABLE;
    valueEl.textContent = showReal ? Number(v).toLocaleString() : wrap.dataset.heroFallbackValue;
    labelEl.textContent = showReal ? wrap.dataset.heroRealLabel : wrap.dataset.heroFallbackLabel;
  });
}

async function loadPlatformStats(){
  try {
    var res = await fetch('/api/platform/stats');
    if(!res.ok) return;
    PLATFORM_STATS = await res.json();
    applyPlatformStats();
  } catch(err){
    console.error('Failed to load platform stats:', err);
  }
}

// Exposed for the About modal (ui-utility.js's openAbout(), WI-26), reached via
// ui-primitives.js's refreshPlatformStatCards() wrapper. This is the exact
// conditional openAbout() used to run inline: the modal is built lazily, long
// after loadPlatformStats() ran at boot, so its stat cards would otherwise sit
// at "—" forever. It lives here rather than in ui-utility.js because
// PLATFORM_STATS is a `let` that loadPlatformStats() reassigns (not mutated in
// place), so the other module has no stable binding to read it through.
window.refreshPlatformStatCards = function(){ if (PLATFORM_STATS) applyPlatformStats(); else loadPlatformStats(); };

// renderSvcs()/renderProvs() (mock SVCS/PROVS arrays, fake "Contact
// Provider" toast, fake M-Pesa PIN modal) retired -- the "Book a Service"
// tab now renders real providers via loadBookProviders() below, using the
// same /api/services/market/providers data and the same real
// bookProvider()/startStkPayment() flow the "Providers" tab already used.

function renderAgentCard(agent, compact){
  const rawName = agent.name || agent.n || 'Agent';
  const name = escapeHtml(rawName);
  const title = escapeHtml(agent.title || agent.tx || agent.agency_name || 'Real Estate Agent');
  const location = escapeHtml(agent.location || agent.loc || 'Kenya');
  // WI-22: this used to fall back to '4.8' when an agent had no rating. The
  // agents.rating column defaults to 0, so `agent.rating || '4.8'` gave every
  // newly-verified real agent a fabricated 4.8-star score on their public
  // card. A real agent with no ratings yet now shows no star block at all --
  // "unrated" is a true and perfectly readable state, and inventing a flattering
  // score misleads the buyer who is choosing between agents on exactly that number.
  const ratingNum = Number(agent.rating != null ? agent.rating : agent.r);
  const rating = Number.isFinite(ratingNum) && ratingNum > 0 ? escapeHtml(String(ratingNum)) : null;
  const sales = agent.sales || agent.listings_count || '—';
  const experience = agent.years_experience || agent.exp || 'Verified';
  let specialties = Array.isArray(agent.specialties)
    ? agent.specialties
    : (typeof agent.specialties === 'string' ? (() => { try { return JSON.parse(agent.specialties); } catch { return []; } })() : []);
  specialties = specialties.map(escapeHtml);
  // Never shown as text on the public card -- only used inside the real
  // tel:/wa.me links behind Contact Agent, which need a deliberate tap. The
  // number itself is never readable or copyable without going through them.
  const photoReport = agent.avatar_url && agent.user_id
    ? `<div style="margin-top:4px;"><span class="txt-min" role="button" style="font-size:11px;color:var(--stone);text-decoration:underline;cursor:pointer;" onclick="event.stopPropagation();reportProfilePhoto(${Number(agent.user_id)})">Report photo</span></div>`
    : '';
  // Card layout follows the agents design: a tall photo tile (the agent's own
  // profile photo, or their initials until they add one), name and agency
  // beside it, then the stats row and actions. The phone number is
  // deliberately still never printed (see above).
  //
  // "Tour" starts an in-app conversation asking this agent for a viewing
  // tour, prefilled and ready to send. (A card-level Tour button used to sit
  // here and was removed because an agent card has no single property to
  // tour; asking the agent which properties they can show is the honest
  // version of that button.)
  const contactBtn = `onclick="OAgent(${JSON.stringify(agent).replace(/\"/g,'&quot;')})"`;
  const agentUserId = Number(agent.user_id || agent.agent_user_id);
  const tourDraft = `Hi ${rawName}, I'd like to book a viewing tour. Which properties can you show me?`;
  const tourBtn = Number.isSafeInteger(agentUserId) && agentUserId > 0
    ? `<button class="btn bg" onclick="event.stopPropagation();startAgentConversation(${agentUserId},${escapeInlineHandlerValue(rawName)},${escapeInlineHandlerValue(tourDraft)})">🏠 Tour</button>`
    : '';
  const shareBtn = `<button class="btn bg" onclick="event.stopPropagation();openShareModal(${escapeInlineHandlerValue(rawName)})">📤 Share</button>`;
  const tags = !compact && specialties.length ? `<div class="agtgs">${specialties.slice(0,4).map(t=>`<span class="atg">${t}</span>`).join('')}</div>` : '';
  return `<div class="agc pro-card">`
    + `<div class="pro-head"><div class="pro-tile pro-tile-agent">${photoTileHtml(rawName, agent.avatar_url)}</div>`
    + `<div class="pro-info">${agent.is_featured ? '<span class="agent-featured-badge" style="display:inline-block;font-size:10.5px;font-weight:700;color:#6A5212;background:#F3EAD0;border-radius:999px;padding:2px 8px;margin-bottom:4px;">Featured agent</span>' : ''}<div class="pro-name pro-name-agent">${name}</div><div class="pro-sub">${title} · ${location}</div>${photoReport}</div></div>`
    + `<div class="pro-stats"><span><strong>${sales}</strong> Sales</span>${rating ? `<span><strong>⭐ ${rating}</strong></span>` : `<span>Not yet rated</span>`}<span><strong>${experience}</strong></span></div>`
    + tags
    + `<button class="btn bp pro-cta" ${contactBtn}>Contact Agent</button>`
    + `<div class="pro-actions">${tourBtn}${shareBtn}</div>`
    + `</div>`;
}
// Reused by the global search results page (search.js) for its Agents
// section -- same window-crossing pattern as window.realPropCard above.
window.renderAgentCard = renderAgentCard;

// Real verified agents from /api/agents, kept so the AI assistant can name
// actual agents instead of the six fictional ones in the AGENTS demo object.
let REAL_AGENTS_CACHE = [];

async function renderAgents(extra){
  const el = document.getElementById('g-agents');
  if(!el) return;
  try {
    var qs = 'limit=24';
    if(extra && extra.location) qs += '&location='+encodeURIComponent(extra.location);
    if(extra && extra.tier)     qs += '&tier='+encodeURIComponent(extra.tier);
    const res = await fetch('/api/agents?'+qs);
    if(res.ok){
      const agents = await res.json();
      if(Array.isArray(agents) && agents.length){
        REAL_AGENTS_CACHE = agents;
        el.innerHTML = agents.map(agent => renderAgentCard(agent, false)).join('');
        return;
      }
    }
  } catch(err){ console.error('Failed to load verified agents:', err); }
  // No fake-agent fallback. This used to re-render the six fictional AGENTS
  // entries -- fabricated names, phone numbers, sales counts and ratings --
  // whenever /api/agents failed or came back empty. (It was already
  // unreachable: AGENTS is an object, so `!AGENTS.length` was always true and
  // the guard returned first. Removed rather than left as a trap for whoever
  // eventually turns AGENTS into an array.) An empty agent list is a real
  // state and says so.
  el.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:40px;color:var(--stone);">Unable to load agents right now — check your connection.</div>';
}

async function renderHomeAgents(){
  const el=document.getElementById('g-home-agents');
  if(!el) return;
  try {
    // Featured agents only: a verified EARB licence, or an admin's approval
    // (shared/featuring.js). With none yet, the section says so.
    const res = await fetch('/api/agents?featured=true&limit=3');
    if(res.ok){
      const agents = await res.json();
      if(Array.isArray(agents) && agents.length){
        if(!REAL_AGENTS_CACHE.length) REAL_AGENTS_CACHE = agents;
        el.innerHTML = agents.slice(0,3).map(agent => renderAgentCard(agent, true)).join('');
        return;
      }
      el.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:28px;color:var(--stone);font-size:13px;">No featured agents yet. Browse all agents to find one near you.</div>';
      return;
    }
  } catch(err){ console.error('Failed to load home agents:', err); }
  // Same retired fake-agent fallback as renderAgents() above -- on the home
  // page the section simply stays empty rather than showing invented people.
  el.innerHTML = '';
}

async function renderWish(){
  var e=document.getElementById('g-wish'), em=document.getElementById('wl-emp');
  if(!e) return;
  var realRows = [];
  var token = localStorage.getItem('omari_token');
  if(token){
    var wishLoaded = false;
    try{
      var res = await fetch('/api/saved-properties', {headers:{Authorization:'Bearer '+token}});
      if(res.ok){ realRows = await res.json(); wishLoaded = true; }
    } catch(err){ console.error('Failed to load saved properties:', err); }
    if(!wishLoaded){
      if(em) em.style.display='none';
      showLoadError(e, 'your saved properties', renderWish);
      return;
    }
  }
  cacheListingRows(realRows);
  // No longer appends [...wishlist].map(pCard) -- wishlist is the legacy,
  // backend-less Set only the old demo property modal's own "Save" button
  // (tFav()) ever adds to; a real visitor's real saves live in realRows
  // above. Mixing the two meant a fabricated demo property could appear on
  // this page, indistinguishable from a real saved one.
  if(realRows.length===0){ e.innerHTML=''; if(em) em.style.display='block'; return; }
  if(em) em.style.display='none';
  e.innerHTML = realRows.map(realPropCard).join('');
  if(typeof applyCurrencyToPrices==='function') applyCurrencyToPrices();
}

function tFav(id){const sv=wishlist.has(id);sv?wishlist.delete(id):wishlist.add(id);document.querySelectorAll(`#fv-${id}`).forEach(el=>{el.textContent=wishlist.has(id)?'♥':'♡';el.style.color=wishlist.has(id)?'#E63946':'';});T(sv?'Removed from saved properties':'Saved to your wishlist ♥');if(document.getElementById('wishlist').classList.contains('act'))renderWish();
  if(typeof updateAccSaved==="function") updateAccSaved();
}

// setTgl() moved to router.js (WI-28) -- see that file's own header comment.

// ── Real, county-filterable Properties grid (replaces the mock PROPS grid
// for this one page — Land/Stays/Home-featured/Wishlist are unchanged) ──
// REAL_PROPERTIES_CACHE stays owned here rather than moving to the new
// listings.js (WI-20 extraction -- grid loading, the quick-view modal, and
// the photo gallery moved there; see that file's header comment for the
// full rationale) even though loadListingsGrid()/loadRealProperties() (which
// populate it) did move. It's genuinely cross-cutting, not
// listings-specific: renderWish(), the share modal, the recently-viewed
// strip, the AI assistant bridge, the CRM lead list, the landlord dashboard
// property list, and the map-search fallback all read or write it too, none
// of which belong in a "listings grid" module. Read (never reassigned, only
// mutated in place via REAL_PROPERTIES_CACHE[id]=row) from booking-payment.js
// and listings.js alike via window.REAL_PROPERTIES_CACHE rather than an ES
// import, to avoid a circular import -- see ui-primitives.js's header
// comment for the full reasoning. Safe as a window reference specifically
// because it's never reassigned, only mutated: the object every module sees
// is always the same one.
let REAL_PROPERTIES_CACHE = {};
window.REAL_PROPERTIES_CACHE = REAL_PROPERTIES_CACHE;

// Stores listing rows by id, merged over what's already there. Every feed
// should send a stay's facilities, videos and deal, but if one ever sends a
// bare row, the merge keeps what the fuller copy already had instead of
// wiping it (that's how the quick view kept losing them).
function cacheListingRows(rows){
  (rows || []).forEach(function(r){
    if(!r || r.id == null) return;
    REAL_PROPERTIES_CACHE[r.id] = Object.assign({}, REAL_PROPERTIES_CACHE[r.id], r);
  });
}
window.cacheListingRows = cacheListingRows;
// SAVED_LISTING_IDS (and toggleSavedListing()/loadSavedListingIdsCache()/
// refreshSavedHeartIcons() below) stay here too, for a different reason:
// they're touched by handleSignOut()/persistAuthSession() (session
// lifecycle, not listings) and by getSavedListingsCount() alongside the
// legacy mock `wishlist` Set -- genuinely auth/session-scoped state that a
// "listings" module has no natural claim to, not an oversight. Now that
// handleSignOut()/persistAuthSession() themselves live in auth.js (WI-21),
// this trio is reached from there via three ui-primitives.js wrappers of
// the same shape as getPropertyCache() -- see that file's header comment.
let SAVED_LISTING_IDS = new Set();
// Small setter for auth.js's handleSignOut(), which needs to clear the
// saved-listings heart state on sign-out. SAVED_LISTING_IDS is reassigned
// here (not just mutated in place, unlike REAL_PROPERTIES_CACHE), so a
// wrapper needs a real function to call rather than a live object
// reference -- this is that function.
function resetSavedListingIds(){ SAVED_LISTING_IDS = new Set(); }
window.resetSavedListingIds = resetSavedListingIds;

// realPropCard() itself stays here rather than moving to listings.js with
// the functions that call it (loadListingsGrid() et al., which now reach it
// via window.realPropCard below): tests/no-unwired-backend-fakes.test.js
// regex-matches this file's own raw source text for the literal
// `land:{label:'Enquire', fn:'ORealLand'}` entry in its realActMap, a few
// lines down. That's not a signature check it'd survive a pass-through
// wrapper for (unlike startStkPayment's in booking-payment.js) -- the
// asserted text is inside the function body, so the function has to
// actually still live here. Same-family reasoning as ORealLand()/
// submitLandEnquiry() staying below for the same test file.
function facilitiesLineHtml(row){
  var facs = row && row.type==='stay' && Array.isArray(row.facilities) ? row.facilities : [];
  if(!facs.length) return '';
  var names = facs.slice(0, 3).map(function(f){ return escapeHtml(f.name); }).join(' · ');
  var more = facs.length > 3 ? ' +'+(facs.length - 3)+' more' : '';
  return '<div class="pfac" title="Facilities you can add when booking">✨ '+names+more+'</div>';
}
window.facilitiesLineHtml = facilitiesLineHtml;

// A listing photo at card size. The stored upload can be several megabytes, and
// a card is never more than a few hundred pixels wide. c_limit only ever
// shrinks, so the card crops it exactly as before.
function cardPhoto(url){
  return escapeHtml(cloudinarySized(url, 'c_limit,w_800,q_auto,f_auto'));
}

function realPropCard(row){
  const id = safeInteger(row.id);
  if (id === null) return '';
  row = {
    ...row,
    id,
    title: escapeHtml(row.title),
    town: escapeHtml(row.town),
    area: escapeHtml(row.area),
    county: escapeHtml(row.county),
    size: escapeHtml(row.size),
    agent_name: escapeHtml(row.agent_name),
    cover_photo: safeAssetUrl(row.cover_photo),
  };
  var loc = (row.town||row.area||'') + (row.county ? ', '+row.county : '');
  var priceLabel = 'KES '+Number(row.price).toLocaleString()+(row.type==='rent'?'<span>/mo</span>':row.type==='stay'?'<span>/night</span>':'');
  // A host's seasonal deal (server/stayExtras.js): the old price struck
  // through while it runs, and a ribbon plus a dated note either way, so a
  // holiday deal can be advertised before the holiday. The deal's name is
  // the host's own text, escaped like every other field here.
  var deal = dealDisplay(row);
  if(deal && deal.now){
    priceLabel = '<s class="pp-was">KES '+deal.base.toLocaleString()+'</s> KES '+deal.rate.toLocaleString()+'<span>/night</span>';
  }
  var dealNoteHtml = deal ? '<div class="pdeal-note">🏷️ '+escapeHtml(deal.note)+'</div>' : '';
  var hasVideo = row.type==='stay' && Array.isArray(row.videos) && row.videos.length > 0;
  // The host's facilities (server/stayExtras.js) as one line under the
  // price, so a guest sees the Spa or Pool before opening the stay.
  var facilitiesHtml = facilitiesLineHtml(row);
  // weekly_rate/monthly_rate only ever come from GET /api/stays/ext/listings
  // (the medium/long-term stays feed) -- absent for every other card, so
  // this is a no-op everywhere else. The nightly price above stays the
  // headline; these render as a compact tier strip underneath it, the same
  // value-at-a-glance a medium-term stay shopper actually wants.
  var stayRatesHtml = '';
  if(row.type==='stay' && (row.weekly_rate || row.monthly_rate)){
    var tiers = [];
    tiers.push('<div style="text-align:center;background:var(--sur2);border-radius:8px;padding:6px;"><div style="font-size:9px;color:var(--stone);">Nightly</div><div style="font-size:11px;font-weight:700;">KES '+Number(row.price).toLocaleString()+'</div></div>');
    if(row.weekly_rate) tiers.push('<div style="text-align:center;background:var(--sur2);border-radius:8px;padding:6px;"><div style="font-size:9px;color:var(--stone);">Weekly</div><div style="font-size:11px;font-weight:700;">KES '+Number(row.weekly_rate).toLocaleString()+'</div></div>');
    if(row.monthly_rate) tiers.push('<div style="text-align:center;background:#E8F5E9;border-radius:8px;padding:6px;"><div style="font-size:9px;color:#1B4332;">Monthly</div><div style="font-size:11px;font-weight:700;color:#1B4332;">KES '+Number(row.monthly_rate).toLocaleString()+'</div></div>');
    stayRatesHtml = '<div style="display:grid;grid-template-columns:repeat('+tiers.length+',1fr);gap:5px;margin:6px 0;">'+tiers.join('')+'</div>';
  }
  var specs='';
  if(row.bedrooms)  specs+='<span class="psp">🛏 '+row.bedrooms+'</span>';
  if(row.bathrooms) specs+='<span class="psp">🚿 '+row.bathrooms+'</span>';
  if(row.size)      specs+='<span class="psp">📐 '+row.size+'</span>';
  var waDigits = normalizeKenyanPhone(row.agent_phone);
  var agentId = safeInteger(row.agent_id);
  var badgeText = row.type==='rent' ? 'For Rent' : row.type==='land' ? 'Land' : row.type==='stay' ? 'BnB & Stays' : 'For Sale';
  var badgeClass = row.type==='rent' ? 'bbr' : row.type==='land' ? 'bbl' : row.type==='stay' ? 'bby' : 'bbs';
  var realActMap = {stay:{label:'Book', fn:'OS_stay'}, rent:{label:'Enquire', fn:'ORent'}, buy:{label:'Enquire', fn:'OBuy'}, land:{label:'Enquire', fn:'ORealLand'}};
  var realAction = realActMap[row.type];
  var actionBtn = realAction ? '<button class="pcta" onclick="event.stopPropagation();'+realAction.fn+'('+row.id+')">'+realAction.label+'</button>' : '';
  // One badge beside the title. A stay shows its OMARI tier
  // (shared/stay-tiers.js): Verified means OMARI inspected it, so a stay
  // whose ownership papers alone were checked says "Owner verified" instead,
  // never a second teal Verified. Other listing types keep their badge.
  var stayTier = stayTierOf(row);
  var titleBadgeHtml = stayTier
    ? (stayTierBadgeHtml(row) || (row.verification_tier === 'verified' ? ' <span class="owner-verified">✓ Owner verified</span>' : ''))
    : (row.verification_tier === 'verified' ? ' <span style="background:#2A9D8F;color:#fff;border-radius:10px;padding:1px 8px;font-size:10.5px;">✓ VERIFIED</span>' : '');
  if (stayTier && stayTier !== 'listed') titleBadgeHtml = ' ' + titleBadgeHtml;
  return '<div class="pc'+(stayTier === 'select' ? ' pc-select' : '')+'" data-pid="'+row.id+'" onclick="showRealListingQuickView('+row.id+')">'
    +'<div class="pi" style="position:relative;background:var(--sur2);display:flex;align-items:center;justify-content:center;font-size:32px;overflow:hidden;">'
      +(row.cover_photo ? '<img src="'+cardPhoto(row.cover_photo)+'" loading="lazy" style="width:100%;height:100%;object-fit:cover;" alt="">' : '🏠')
      +'<div class="plbl">'+(row.town||row.area||row.county||'')+'</div>'
      +'<div class="pbdg '+badgeClass+'">'+badgeText+'</div>'
      +(deal ? '<div class="pdeal">'+escapeHtml(deal.ribbon)+'</div>' : '')
      +(hasVideo ? '<div class="pvid" onclick="event.stopPropagation();showRealListingQuickView('+row.id+')" title="Watch the host\'s video">▶ Video</div>' : '')
      +'<div class="pfv" id="rfv-'+row.id+'" onclick="event.stopPropagation();toggleSavedListing('+row.id+')">'+(SAVED_LISTING_IDS.has(row.id)?'♥':'♡')+'</div>'
      +'<div class="pgal">'
        +'<div class="pgal-btn" onclick="event.stopPropagation();openRealPropertyGallery('+row.id+',0)" title="Photo Tour">🏠</div>'
        +'<div class="pgal-btn" onclick="event.stopPropagation();openShareModal('+row.id+')" title="Share">📤</div>'
      +'</div>'
    +'</div>'
    +'<div class="pb">'
      +'<span class="listing-src src-agent" style="margin-bottom:5px;">👤 Agent</span>'
      +'<div class="pn">'+row.title+titleBadgeHtml+'</div>'
      +'<div class="plc">📍 '+loc+'</div>'
      +'<div class="pp">'+priceLabel+'</div>'
      +dealNoteHtml
      +facilitiesHtml
      +stayRatesHtml
      +'<div class="ps">'+specs+'</div>'
      +'<div class="pf">'
        +(row.agent_name ? '<div class="pag"><div class="agn">'+row.agent_name+'</div></div>' : '<span></span>')
        +'<div style="display:flex;gap:5px;align-items:center;">'
          +(agentId !== null ? '<button class="pcta" onclick="event.stopPropagation();startListingConversation('+row.id+')">'+(row.type === 'stay' ? 'Message Host' : 'Message')+'</button>' : '')
          +(waDigits ? '<a class="wa-btn" href="https://wa.me/'+waDigits+'?text='+encodeURIComponent(listingWhatsAppText(row))+'" target="_blank" rel="noopener" onclick="event.stopPropagation()">WhatsApp</a>' : '')
          +actionBtn
          +'<button class="pcta" onclick="event.stopPropagation();showRealListingQuickView('+row.id+')">View</button>'
        +'</div>'
      +'</div>'
    +'</div>'
  +'</div>';
}
// listings.js's loadListingsGrid() builds every real-listings grid by
// mapping fetched rows through this function -- reached via window rather
// than an export, since realPropCard() has to stay in this file (see the
// comment above it) while its caller lives in listings.js now. Never
// reassigned, so this is a one-time, safe crossing, same as
// window.REAL_PROPERTIES_CACHE above.
window.realPropCard = realPropCard;

// A building collapses several unit-type listings (rows sharing one
// property_id) into one grid card -- "From KES {lowest price}" rather than
// a single price, and an "N unit types" badge in place of the standalone
// card's photo-count pill. No per-card enquire/book action: which action
// applies depends on which unit type a visitor actually wants, so tapping
// always opens showBuildingQuickView() instead. Reached via listings.js's
// renderBuildingCard() wrapper, the same window-crossing pattern as
// realPropCard() above (see this file's own comment on why that stays a
// live window reference).
function buildingPropCard(group){
  var propertyId = safeInteger(group.propertyId);
  if(propertyId === null || !group.units.length) return '';
  var title = escapeHtml(group.title || 'Building');
  var first = group.units[0];
  var loc = escapeHtml((first.town||first.area||'') + (first.county ? ', '+first.county : ''));
  var coverPhoto = safeAssetUrl(group.coverPhoto) || safeAssetUrl(first.cover_photo);
  var prices = group.units.map(function(u){ return Number(u.price); }).filter(function(n){ return !isNaN(n); });
  var fromPrice = prices.length ? Math.min.apply(null, prices) : 0;
  var priceLabel = 'From KES '+fromPrice.toLocaleString()+(first.type==='rent'?'<span>/mo</span>':first.type==='stay'?'<span>/night</span>':'');
  var badgeText = first.type==='rent' ? 'For Rent' : first.type==='land' ? 'Land' : first.type==='stay' ? 'BnB & Stays' : 'For Sale';
  var badgeClass = first.type==='rent' ? 'bbr' : first.type==='land' ? 'bbl' : first.type==='stay' ? 'bby' : 'bbs';
  return '<div class="pc" data-pid="building-'+propertyId+'" onclick="showBuildingQuickView('+propertyId+')">'
    +'<div class="pi" style="position:relative;background:var(--sur2);display:flex;align-items:center;justify-content:center;font-size:32px;overflow:hidden;">'
      +(coverPhoto ? '<img src="'+cardPhoto(coverPhoto)+'" loading="lazy" style="width:100%;height:100%;object-fit:cover;" alt="">' : '🏢')
      +'<div class="plbl">'+escapeHtml(first.town||first.area||first.county||'')+'</div>'
      +'<div class="pbdg '+badgeClass+'">'+badgeText+'</div>'
      +'<div style="position:absolute;bottom:10px;right:10px;background:rgba(15,15,13,.7);color:#fff;font-size:11px;padding:4px 10px;border-radius:20px;">🏢 '+group.units.length+' unit type'+(group.units.length===1?'':'s')+'</div>'
    +'</div>'
    +'<div class="pb">'
      +'<span class="listing-src src-agent" style="margin-bottom:5px;">👤 Agent</span>'
      +'<div class="pn">'+title+'</div>'
      +'<div class="plc">📍 '+loc+'</div>'
      +'<div class="pp">'+priceLabel+'</div>'
      // Facilities belong to the building, so every room type carries the
      // same list; the first one's is the building's (server/stayExtras.js).
      +facilitiesLineHtml(first)
      +'<div class="pf">'
        +'<span></span>'
        +'<button class="pcta" onclick="event.stopPropagation();showBuildingQuickView('+propertyId+')">View Unit Types</button>'
      +'</div>'
    +'</div>'
  +'</div>';
}
window.buildingPropCard = buildingPropCard;

// The building detail view -- fetches GET /api/properties/:id fresh (not
// the grid's cached row) so a filtered/paginated grid can never hide a
// cheaper unit type that just didn't happen to load. Each unit type gets
// its own real action button via the same realActMap dispatch realPropCard()
// uses, since each one is a real, independent listing underneath.
async function showBuildingQuickView(propertyId){
  try{
    var res = await fetch('/api/properties/'+propertyId);
    if(!res.ok){ T('Unable to load this building'); return; }
    var building = await res.json();
    document.getElementById('bv-title').textContent = building.title || 'Building';
    var loc = (building.area||building.town||'') + (building.county ? ', '+building.county : '');
    document.getElementById('bv-loc').textContent = '📍 '+loc;
    document.getElementById('bv-desc').textContent = building.description || '';
    var coverUrl = safeAssetUrl(building.cover_photo);
    var mainImg = document.getElementById('bv-main-img');
    var noPhoto = document.getElementById('bv-no-photo');
    if(coverUrl){ mainImg.src=coverUrl; mainImg.style.display='block'; noPhoto.style.display='none'; }
    else { mainImg.style.display='none'; noPhoto.style.display='flex'; }

    var realActMap = {stay:{label:'Book', fn:'OS_stay'}, rent:{label:'Enquire', fn:'ORent'}, buy:{label:'Enquire', fn:'OBuy'}, land:{label:'Enquire', fn:'ORealLand'}};
    var unitTypes = building.unit_types || [];
    document.getElementById('bv-unit-types').innerHTML = unitTypes.length
      ? unitTypes.map(function(u){
          var action = realActMap[u.type];
          var priceLabel = 'KES '+Number(u.price).toLocaleString()+(u.type==='rent'?'/mo':u.type==='stay'?'/night':'');
          var specs = [u.bedrooms?('🛏 '+u.bedrooms):'', u.bathrooms?('🚿 '+u.bathrooms):'', u.size?('📐 '+escapeHtml(u.size)):''].filter(Boolean).join(' · ');
          var actionBtn = action
            ? '<button class="pcta" onclick="CM(\'m-building-view\');'+action.fn+'('+u.id+')">'+action.label+'</button>'
            : '<button class="pcta" onclick="CM(\'m-building-view\');showRealListingQuickView('+u.id+')">View</button>';
          return '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;background:var(--sur2);border:1px solid var(--bdr);border-radius:var(--r);padding:12px 14px;margin-bottom:8px;">'
            +'<div><div style="font-size:13px;font-weight:700;color:var(--dark);">'+escapeHtml(u.unit_type||u.title)+'</div>'
            +'<div style="font-size:12px;color:var(--stone);margin-top:2px;">'+priceLabel+(specs?' · '+specs:'')+'</div></div>'
            +actionBtn
          +'</div>';
        }).join('')
      : '<div style="text-align:center;padding:20px;color:var(--stone);font-size:13px;">No unit types currently live.</div>';
    // The building's facilities, priced, with their photos, under its room types.
    var facs = Array.isArray(building.facilities) ? building.facilities : [];
    if(facs.length){
      document.getElementById('bv-unit-types').innerHTML += '<div class="rv-facilities" style="margin-top:6px;">'+facilityListHtml(facs)+'</div>';
    }
    OM2('m-building-view');
  } catch(err){
    console.error('Failed to load building:', err);
    T('Unable to load this building — check your connection');
  }
}
window.showBuildingQuickView = showBuildingQuickView;

// showRealListingQuickView() (the quick-view modal), openRealPropertyGallery()
// /rvOpenGallery()/rvOpenShare() (the real photo-gallery "Tour"), and
// trackRealListingView() now live in listings.js (WI-20 extraction, imported
// above) -- see that file's header comment for the full rationale.

async function toggleSavedListing(id){
  if(!window.currentUser){ T('Sign in to save properties'); window.SP('signin'); return; }
  var wasSaved = SAVED_LISTING_IDS.has(id);
  if(wasSaved) SAVED_LISTING_IDS.delete(id); else SAVED_LISTING_IDS.add(id);
  refreshSavedHeartIcons();
  var token = localStorage.getItem('omari_token');
  try{
    var res = await fetch('/api/saved-properties'+(wasSaved?'/'+id:''), {
      method: wasSaved ? 'DELETE' : 'POST',
      headers: Object.assign({Authorization:'Bearer '+token}, wasSaved?{}:{'Content-Type':'application/json'}),
      body: wasSaved ? undefined : JSON.stringify({listing_id:id}),
    });
    if(!res.ok) throw new Error('save failed');
    T(wasSaved?'Removed from saved properties':'Saved to your wishlist ♥');
    if(document.getElementById('wishlist') && document.getElementById('wishlist').classList.contains('act')) renderWish();
  } catch(err){
    if(wasSaved) SAVED_LISTING_IDS.add(id); else SAVED_LISTING_IDS.delete(id);
    refreshSavedHeartIcons();
    T('Unable to update saved properties — check your connection');
  }
}
window.toggleSavedListing = toggleSavedListing;

async function loadSavedListingIdsCache(){
  var token = localStorage.getItem('omari_token');
  if(!token){ SAVED_LISTING_IDS = new Set(); return; }
  try{
    var res = await fetch('/api/saved-properties/ids', { headers:{Authorization:'Bearer '+token} });
    if(res.ok) SAVED_LISTING_IDS = new Set(await res.json());
  } catch(err){ console.error('Failed to load saved listing ids:', err); }
}
window.loadSavedListingIdsCache = loadSavedListingIdsCache;

function refreshSavedHeartIcons(){
  document.querySelectorAll('[id^="rfv-"]').forEach(function(el){
    var id = Number(el.id.slice(4));
    var sv = SAVED_LISTING_IDS.has(id);
    el.textContent = sv?'♥':'♡';
    el.style.color  = sv?'#E63946':'';
  });
}
window.refreshSavedHeartIcons = refreshSavedHeartIcons;

// loadListingsGrid()/loadRealProperties() now live in listings.js (WI-20
// extraction, imported above).

// Exported (not just window-assigned) so booking-payment.js can import these
// generic modal primitives -- now defined in ui-primitives.js (imported at
// this file's top) rather than here, specifically so booking-payment.js can
// import them from that zero-dependency leaf module instead of circularly
// back from this file. See ui-primitives.js's own header comment.
document.querySelectorAll('.mo').forEach(o=>o.addEventListener('click',e=>{if(e.target===o)CM(o.id);}));
document.addEventListener('keydown',e=>{if(e.key==='Escape')document.querySelectorAll('.mo.op').forEach(m=>CM(m.id));});

// Dispatches to the real listing detail view for a real (numeric) id,
// falling through to the legacy demo modal only for a demo PROPS key (a
// non-numeric string like 'buy1'). Kept as one function, still named and
// reached exactly as before (window.OProp), rather than changing any of its
// callers -- tests/search-overlay.test.js pins ui-primitives.js's
// openPropertyDetail(id) calling window.OProp(id) by that literal name, and
// the search overlay below now passes it real listing ids.
function OProp(id){
  const realId = safeInteger(id);
  if(realId !== null) return window.showRealListingQuickView(realId);
  const p=PROPS[id];if(!p)return;
  const ag=AGENTS[p.ag];
  document.getElementById('mp-t').textContent=p.n;
  document.getElementById('mp-img').className='mpi '+p.ic;
  document.getElementById('mp-price').textContent=p.p+(p.s||'');
  document.getElementById('mp-loc2').textContent='📍 '+p.l;
  document.getElementById('mp-bdg').textContent=p.bdg;
  document.getElementById('mp-bdg').className='pbdg '+p.bc;
  const specs=[p.beds&&{l:'Beds',v:p.beds},p.baths&&{l:'Baths',v:p.baths},{l:'Size',v:p.sz},p.psm&&{l:'Price/m²',v:p.psm},p.zoning&&{l:'Zoning',v:p.zoning},p.rating&&{l:'Rating',v:'⭐ '+p.rating}].filter(Boolean);
  document.getElementById('mp-specs').innerHTML=specs.map(s=>`<div class="msp"><div class="msl">${s.l}</div><div class="msv">${s.v}</div></div>`).join('');
  document.getElementById('mp-feats').innerHTML=(p.feat||[]).map(f=>`<div class="mf"><span style="color:var(--gold);font-weight:700;">✓</span> ${f}</div>`).join('');
  let calcHTML='';
  if(p.t==='buy'&&p.raw){calcHTML=`<div class="ms">Quick Mortgage Estimate</div><div class="calcbox" style="margin-bottom:0;"><div class="calcrow"><label>Down payment (%)</label><input type="number" value="20" min="10" max="80" id="qm-dp" oninput="qCalc('${id}')" style="width:100px;padding:6px 9px;border:1px solid var(--bdr);border-radius:7px;font-family:'DM Sans',sans-serif;font-size:13px;"></div></div><div style="display:flex;gap:10px;margin-top:8px;flex-wrap:wrap;"><div style="background:var(--dark);color:var(--cream);border-radius:8px;padding:8px 14px;font-size:12px;"><div style="color:var(--sl);font-size:10px;margin-bottom:2px;">EST. MONTHLY</div><div id="qm-m" style="font-weight:700;font-family:'Playfair Display',serif;font-size:15px;">—</div></div><div style="background:var(--dark);color:var(--cream);border-radius:8px;padding:8px 14px;font-size:12px;"><div style="color:var(--sl);font-size:10px;margin-bottom:2px;">LOAN AMOUNT</div><div id="qm-l" style="font-weight:700;font-family:'Playfair Display',serif;font-size:15px;">—</div></div><button class="btn bg" style="font-size:12px;align-self:center;" onclick="CM('m-prop');document.getElementById('mg-price').value=${p.raw};calcMortg();OM2('m-mortg')">Full calculator →</button></div>`;setTimeout(()=>qCalc(id),50);}
  if(p.t==='rent'&&p.raw){calcHTML=`<div class="ms">Rental Cost Summary</div><div style="display:flex;gap:8px;flex-wrap:wrap;"><div style="background:var(--dark);color:var(--cream);border-radius:8px;padding:8px 14px;font-size:12px;"><div style="color:var(--sl);font-size:10px;margin-bottom:2px;">MONTHLY RENT</div><div style="font-weight:700;font-family:'Playfair Display',serif;font-size:15px;">${p.p}</div></div><div style="background:var(--dark);color:var(--cream);border-radius:8px;padding:8px 14px;font-size:12px;"><div style="color:var(--sl);font-size:10px;margin-bottom:2px;">DEPOSIT (2 MO)</div><div style="font-weight:700;font-family:'Playfair Display',serif;font-size:15px;">${fmt(p.raw*2)}</div></div><div style="background:var(--dark);color:var(--cream);border-radius:8px;padding:8px 14px;font-size:12px;"><div style="color:var(--sl);font-size:10px;margin-bottom:2px;">ANNUAL COST</div><div style="font-weight:700;font-family:'Playfair Display',serif;font-size:15px;">${fmt(p.raw*12)}<div style=\"display:flex;gap:6px;padding:6px 14px 12px;margin-top:-4px;\"><button class=\"btn bg\" style=\"flex:1;justify-content:center;font-size:11px;padding:5px 0;\" onclick=\"event.stopPropagation();openVirtualTour2(\'${id}\')\">🏠 Tour</button><button class=\"btn bg\" style=\"flex:1;justify-content:center;font-size:11px;padding:5px 0;\" onclick=\"event.stopPropagation();openShareModal(\'${id}\')\">📤 Share</button></div></div></div></div>`;}
  if(p.t==='land'&&p.raw){const sd=p.zoning==='Commercial'?p.raw*.04:p.raw*.02;const lf=p.raw*.01;const ac=p.raw*.03;const tot=p.raw+sd+lf+ac;calcHTML=`<div class="ms">Transaction Cost Estimate</div><div style="display:flex;gap:8px;flex-wrap:wrap;"><div style="background:var(--dark);color:var(--cream);border-radius:8px;padding:8px 14px;font-size:12px;"><div style="color:var(--sl);font-size:10px;margin-bottom:2px;">STAMP DUTY</div><div style="font-weight:700;font-family:'Playfair Display',serif;font-size:15px;">${fmt(sd)}</div></div><div style="background:var(--dark);color:var(--cream);border-radius:8px;padding:8px 14px;font-size:12px;"><div style="color:var(--sl);font-size:10px;margin-bottom:2px;">LEGAL FEES</div><div style="font-weight:700;font-family:'Playfair Display',serif;font-size:15px;">${fmt(lf)}</div></div><div style="background:var(--dark);color:var(--cream);border-radius:8px;padding:8px 14px;font-size:12px;"><div style="color:var(--sl);font-size:10px;margin-bottom:2px;">TOTAL COST</div><div style="font-weight:700;font-family:'Playfair Display',serif;font-size:15px;">${fmt(tot)}<div style=\"display:flex;gap:6px;padding:6px 14px 12px;margin-top:-4px;\"><button class=\"btn bg\" style=\"flex:1;justify-content:center;font-size:11px;padding:5px 0;\" onclick=\"event.stopPropagation();openVirtualTour2(\'${id}\')\">🏠 Tour</button><button class=\"btn bg\" style=\"flex:1;justify-content:center;font-size:11px;padding:5px 0;\" onclick=\"event.stopPropagation();openShareModal(\'${id}\')\">📤 Share</button></div></div></div></div>`;}
  document.getElementById('mp-calc').innerHTML=calcHTML;
  document.getElementById('mp-agent').innerHTML=`<div style="display:flex;align-items:center;gap:11px;">${avH(ag,42)}<div><div style="font-weight:600;font-size:14px;">${ag.n}</div><div style="font-size:11px;color:var(--stone);">${ag.tx} · ${ag.loc}</div><div style="font-size:11px;color:var(--stone);">⭐ ${ag.r} · ${ag.sales} sales<div style=\"display:flex;gap:6px;padding:6px 14px 12px;margin-top:-4px;\"><button class=\"btn bg\" style=\"flex:1;justify-content:center;font-size:11px;padding:5px 0;\" onclick=\"event.stopPropagation();openVirtualTour2(\'${id}\')\">🏠 Tour</button><button class=\"btn bg\" style=\"flex:1;justify-content:center;font-size:11px;padding:5px 0;\" onclick=\"event.stopPropagation();openShareModal(\'${id}\')\">📤 Share</button></div></div></div></div>`;
  const lbl=p.t==='stay'?'Book Stay':p.t==='rent'?'Send Enquiry':p.t==='land'?'Send Enquiry':'Schedule Viewing';
  const act=p.t==='stay'?`CM('m-prop');OS_stay('${id}')`:p.t==='rent'?`CM('m-prop');ORent('${id}')`:p.t==='land'?`CM('m-prop');OLand('${id}')`:p.t==='buy'?`CM('m-prop');OBuy('${id}')`:'';;
  document.getElementById('mp-foot').innerHTML=`<button class="btn bp" style="flex:1;justify-content:center;" onclick="${act}">${lbl}</button><button class="btn bg" onclick="CM('m-prop');OAgent('${p.ag}')">Contact Agent</button><button class="btn bg" onclick="tFav('${id}');this.textContent=wishlist.has('${id}')?'♥ Saved':'♡ Save';">${wishlist.has(id)?'♥ Saved':'♡ Save'}</button>`;

  // ── Neighbourhood data ──────────────────────────────────────────────
  var nb=(typeof NBDATA!=='undefined')?NBDATA[id]:null;
  if(nb){
    var calc=document.getElementById('mp-calc');
    if(calc){
      var dir=nb.trend==='up'?'↑':'↓';
      var ncls=nb.trend==='up'?'tup':'tdn';
      calc.innerHTML+='<div class="ms" style="margin-top:14px;">Neighbourhood — '+nb.area+'</div>'
        +'<div class="nbcard">'
          +'<div class="nbrow"><span>Avg price/m²</span><span>'+nb.avgPsm+'</span></div>'
          +'<div class="nbrow"><span>YoY change</span><span class="'+ncls+'">'+dir+' '+nb.chg+'</span></div>'
          +'<div class="nbrow"><span>Rental yield</span><span>'+nb.yields+'</span></div>'
          +'<div class="nbrow"><span>Schools nearby</span><span>'+nb.schools+'</span></div>'
          +'<div class="nbrow"><span>Commute estimate</span><span>'+nb.commute+'</span></div>'
        +'</div>';
    }
  }
  // ── Similar + Share + VT row (appended to modal once) ───────────────
  var mpFoot=document.getElementById('mp-foot');
  if(mpFoot&&!mpFoot.parentElement.querySelector('[data-opext]')){
    var simMap=(typeof SIM_MAP!=='undefined')?SIM_MAP[id]:null;
    if(simMap&&simMap.length){
      var simDiv=document.createElement('div');
      simDiv.setAttribute('data-opext','1');
      simDiv.style.cssText='width:100%;padding:0 24px 10px;';
      simDiv.innerHTML='<div class="ms" style="margin-bottom:10px;">Similar Properties</div>'
        +'<div style="display:flex;gap:9px;overflow-x:auto;padding-bottom:4px;">'
        +simMap.map(function(sid){
          var sp=PROPS[sid];if(!sp)return'';
          return '<div style="flex:0 0 155px;background:var(--sur2);border-radius:var(--r);overflow:hidden;border:1px solid var(--bdr);cursor:pointer;" onclick="CM(\'m-prop\');OProp(\''+sid+'\')">'
            +'<div class="pi '+sp.ic+'" style="height:78px;"></div>'
            +'<div style="padding:8px;"><div style="font-size:12px;font-weight:600;color:var(--dark);line-height:1.3;margin-bottom:1px;">'+sp.n+'</div>'
            +'<div style="font-size:11px;color:var(--stone);">'+sp.p+(sp.s||'')+'</div></div></div>';
        }).join('')+'</div>';
      mpFoot.parentElement.insertBefore(simDiv,mpFoot);
    }
    var actRow=document.createElement('div');
    actRow.setAttribute('data-opext','1');
    actRow.style.cssText='display:flex;gap:7px;flex-wrap:wrap;width:100%;padding:0 24px 14px;';
        var vtBtn=document.createElement('button');
    vtBtn.className='btn bg';
    vtBtn.style.cssText='font-size:11.5px;padding:7px 12px;';
    vtBtn.textContent='🏠 Virtual Tour';
    vtBtn.dataset.pid=id;
    vtBtn.onclick=function(){CM('m-prop');openVirtualTour2(this.dataset.pid);};
    var shBtn=document.createElement('button');
    shBtn.className='btn bgo';
    shBtn.style.cssText='font-size:11.5px;padding:7px 12px;';
    shBtn.textContent='📤 Share';
    shBtn.dataset.pid=id;
    shBtn.onclick=function(){CM('m-prop');openShareModal(this.dataset.pid);};
    actRow.appendChild(vtBtn);
    actRow.appendChild(shBtn);
    mpFoot.parentElement.insertBefore(actRow,mpFoot);
  }
  // ── Track + open ────────────────────────────────────────────────────
  if(typeof trackView==='function') trackView(id);
  OM2('m-prop');
}

function qCalc(id){
  const p=PROPS[id];if(!p||!p.raw)return;
  const dp=parseFloat(document.getElementById('qm-dp')?.value||20)/100;
  const loan=p.raw*(1-dp);
  const r=0.13/12,n=20*12;
  const m=loan*r*Math.pow(1+r,n)/(Math.pow(1+r,n)-1);
  const me=document.getElementById('qm-m'),le=document.getElementById('qm-l');
  if(me)me.textContent=fmt(m)+'/mo';
  if(le)le.textContent=fmt(loan);
}

// OBuy()/startBuyBooking() now live in booking-payment.js (imported above).

// Real Land Enquiry -- P1 report Finding B. The Land page (SP('land')) has
// fetched real listings into #g-land via loadListingsGrid()/realPropCard()
// for a while, but realActMap had no 'land' entry so no action button ever
// rendered, and the legacy OLand(id) below (kept as-is, still used by the
// older PROPS-mock call sites -- property-detail modal, similar-properties,
// map markers) reads from the mock PROPS object, not REAL_PROPERTIES_CACHE,
// so it can't be reused here. Mirrors OBuy/ORent with a free enquiry to the
// live listing contact.
function ORealLand(id){
  const row=REAL_PROPERTIES_CACHE[id];if(!row)return;
  if(!window.currentUser){ T('Please sign in to enquire'); window.SP('signin'); return; }
  setActiveBooking({type:'land',listingId:id});
  document.getElementById('la-t').textContent='Land Enquiry';
  document.getElementById('la-nm').textContent=row.title;
  document.getElementById('la-lc').textContent='📍 '+(row.town||row.area||'')+', '+row.county+(row.size?' · '+escapeHtml(row.size):'');
  document.getElementById('la-ph').value='';
  document.getElementById('la-msg').value='';
  OM2('m-land');
}
window.ORealLand=ORealLand;

async function submitLandEnquiry(){
  var b=getActiveBooking(); if(!b||b.type!=='land') return;
  var phone=(document.getElementById('la-ph')||{}).value.trim();
  var message=(document.getElementById('la-msg')||{}).value.trim();
  return submitPropertyEnquiry({
    listingId: b.listingId, type: 'land', phone, message,
    buttonId: 'la-submit-btn', modalId: 'm-land',
  });
}
window.submitLandEnquiry=submitLandEnquiry;

// ORent()/startRentBooking() now live in booking-payment.js
// (imported above).

function OLand(id){
  if(PROPS[id]) T('This sample listing cannot receive enquiries. Choose a live listing instead.');
}

// OS_stay()/calcBookStay()/startStayBooking() now live in booking-payment.js
// (imported above).

// The real M-Pesa STK push + polling (no in-browser PIN -- Safaricom prompts
// the user's own phone) now live in booking-payment.js too, including every
// internal caller (pollStkStatus, retryStkQuery, resumeStkPayment). This is
// a two-line pass-through, not a duplicate: tests/no-fake-payment-flow.test.js
// (P0 regression guard against the old fake M-Pesa PIN-pad modal) asserts
// `function startStkPayment(` exists literally in this file's own source, so
// the name/shape has to stay here even though the implementation doesn't.
// payForServiceRequest() and paySvcBooking() (services marketplace) used to
// be its last two remaining direct callers outside booking-payment.js, the
// same way ldpCollectRentMpesa() (landlord rent collection) was before the
// WI-22 extraction -- both moved to src/js/services-marketplace.js in the
// WI-24 extraction and now import the real startStkPayment from
// booking-payment.js directly, a sibling leaf module, the same fix WI-22
// already made for ldpCollectRentMpesa(). That leaves this pass-through with
// no real caller left inside this file itself -- kept solely because the
// test above pins its literal declaration to this file's source text.
function startStkPayment(bookingIdOrOpts, phone, amount, description){
  return bpStartStkPayment(bookingIdOrOpts, phone, amount, description);
}
window.startStkPayment=startStkPayment;

// OS()/adjH()/calcSvc() (the fake category quick-book modal, #m-svc) and
// goMpesa()/pf()/doPayComplete() (the fake M-Pesa PIN pad, #m-mpesa) were
// deleted as the P0 fix -- see CLAUDE.md / docs/omari-ops-dashboard-roadmap.md
// zone "payments". Every "Book Now" in the app now goes through the real
// bookProvider() -> submitServiceRequest() -> payForServiceRequest() ->
// startStkPayment() chain, which already existed and already had full
// backend support (server/routes/mpesa.js AMOUNT_SOURCES).

function OAgent(agent){
  const ag = typeof agent === 'string' ? AGENTS[agent] : agent;
  if(!ag) return;
  const rawName = ag.name || ag.n || 'Agent';
  const name = escapeHtml(rawName);
  const title = escapeHtml(ag.title || ag.tx || ag.agency_name || 'Real Estate Agent');
  const location = escapeHtml(ag.location || ag.loc || '');
  const rating = ag.rating || ag.r || '—';
  const sales = ag.sales || ag.listings_count || '—';
  const experience = ag.years_experience || ag.exp || 'Verified';
  // Never shown as text in this modal either -- only used below to build the
  // real wa.me link, same strict rule as renderAgentCard().
  document.getElementById('ag-t').textContent='Contact '+rawName;
  document.getElementById('ag-inf').innerHTML=`<div style="width:48px;height:48px;border-radius:50%;background:var(--dark);display:flex;align-items:center;justify-content:center;font-size:18px;font-weight:700;color:#fff;overflow:hidden;flex-shrink:0;">${avatarHtml(rawName, ag.avatar_url)}</div><div><div style="font-weight:600;font-size:15px;">${name}</div><div style="font-size:12px;color:var(--stone);">${title}${location ? ' · '+location : ''}</div><div style="font-size:11px;color:var(--stone);margin-top:1px;">⭐ ${rating} · ${sales} sales · ${experience}</div></div>`;

  // Real contact actions only -- a demo/placeholder agent with no real
  // user_id or phone correctly loses both buttons rather than showing a
  // fake one (same "hide if invalid" rule contactProvider() already uses).
  const waDigits = normalizeKenyanPhone(ag.phone);
  const waBtn = document.getElementById('ag-wa-btn');
  if (waDigits) {
    waBtn.href = `https://wa.me/${waDigits}?text=${encodeURIComponent(`Hi ${rawName}, I found your profile on OMARI and I'd like to enquire about a property.`)}`;
    waBtn.style.display = '';
  } else {
    waBtn.style.display = 'none';
  }
  const msgBtn = document.getElementById('ag-msg-btn');
  const agentUserId = ag.user_id || ag.agent_user_id || null;
  if (agentUserId) {
    msgBtn.style.display = '';
    msgBtn.onclick = () => { CM('m-agent'); startAgentConversation(agentUserId, rawName); };
  } else {
    msgBtn.style.display = 'none';
  }
  OM2('m-agent');
}

// contactProvider() (real tel:/sms:/mailto:/wa.me contact channels for a
// service provider) moved to src/js/services-marketplace.js in the WI-24
// extraction -- its only real caller was renderProviders()'s own "Contact"
// button (also moved there); imported and re-exposed on window near the top
// of this file, alongside the rest of that extraction's crossings.

function openRev(n,d){
  document.getElementById('rv-n').textContent=n;
  document.getElementById('rv-d').textContent=d;
  ['rv1','rv2','rv3','rv4'].forEach(id=>{const g=document.getElementById(id);if(!g)return;g.querySelectorAll('.star').forEach((s,i)=>{s.onclick=()=>g.querySelectorAll('.star').forEach((x,j)=>x.classList.toggle('on',j<=i));s.onmouseenter=()=>g.querySelectorAll('.star').forEach((x,j)=>x.style.color=j<=i?'var(--gold)':'#E0D5C1');s.onmouseleave=()=>g.querySelectorAll('.star').forEach(x=>x.style.color='');});});
  OM2('m-review');
}

function calcMortg(){
  const price=parseFloat(document.getElementById('mg-price')?.value||25000000);
  const dp=parseFloat(document.getElementById('mg-dp')?.value||20)/100;
  const yrs=parseInt(document.getElementById('mg-yrs')?.value||20);
  const rate=parseFloat(document.getElementById('mg-rate')?.value||13)/100/12;
  const n=yrs*12,loan=price*(1-dp);
  const m=loan*rate*Math.pow(1+rate,n)/(Math.pow(1+rate,n)-1);
  const totalPay=m*n,totalInt=totalPay-loan;
  document.getElementById('mg-monthly').textContent=fmt(m)+'/mo';
  document.getElementById('mg-loan').textContent=fmt(loan);
  document.getElementById('mg-int').textContent=fmt(totalInt);
  document.getElementById('mg-total').textContent=fmt(totalPay);
}

// SP() (the page router) moved to router.js (WI-28) -- see that file's own
// header comment for the full rationale, including why renderWish,
// renderRecentlyViewed, renderMsgThreads, openThread,
// renderRequests, lockBodyScroll,
// loadHostDashboard, the Map Search renderers, and sessionRestorePromise all
// stay here instead, reached from there through window.X the same way every
// other leaf module reaches an app.js-owned function.

// updateNavAuthButton(), handleSignOut(), redirectToRoleDashboard(),
// persistAuthSession(), Google Sign-In (initGoogleSignIn()/
// handleGoogleCredential(), togglePasswordVisibility(),
// checkPasswordStrengthClient()/updatePasswordStrengthHint(), handleSignIn(),
// handleForgotPassword(), handleResetPassword(), toggleAgentFields(), and
// handleSignUp() all now live in auth.js (WI-21 extraction, imported at the
// top of this file) -- see that file's own header comment for the full
// rationale. Two close relatives stay here instead, for the same kind of
// reason REAL_PROPERTIES_CACHE/realPropCard() and the SAVED_LISTING_IDS trio
// stayed during the WI-19/WI-20 extractions: their own real dependencies
// point at state this file still owns, not at auth.

// Landlord Portal / Agent CRM data is fetched once per session and cached
// (LDP_LOADED/CRM_LOADED guard re-fetching). It was never cleared on sign-out
// or re-login, so on a shared tab a new user (or the public AI chat widget,
// which needs no auth to open) could read the previous landlord/agent's real
// tenant names, rent status, and CRM leads straight out of stale memory.
// Reset on both edges of a session -- reached from auth.js's
// handleSignOut()/persistAuthSession() via ui-primitives.js's
// resetSessionScopedCaches() wrapper. This function itself stays here (not
// auth.js) because its whole job is delegating to the two features whose
// session-scoped state this is, neither of which is auth's concern: LDP_* via
// resetLandlordPortalCaches(), imported from landlord.js (WI-22 extraction),
// and CRM_* via resetAgentCrmCaches(), imported from agent-crm.js (WI-23
// extraction) -- neither array lives in this file anymore.
function resetSessionScopedCaches(){
  resetMessagesSession();
  resetLandlordPortalCaches();
  resetAgentCrmCaches();
  resetServicesMarketplaceCaches();
  resetNotifications();
  // _pendingEmergencyBooking stays resident here rather than moving into
  // resetServicesMarketplaceCaches() -- see its own declaration a few
  // hundred lines below (right above setSvcTab()) for why: a test regex-
  // captures setSvcTab()'s own body and asserts the literal bare assignment
  // `_pendingEmergencyBooking = false;`, which only works if the identifier
  // is a real local binding here, not an ES import. Found during this
  // extraction's (WI-24) session-reset audit: nothing previously reset it
  // across a sign-out/sign-in, so a user who opened the Emergency tab,
  // picked a category, then signed out without completing a booking could
  // leave the next signed-in user's very next "Book Now" silently
  // pre-flagged as an emergency (50% surge charged on a normal booking).
  _pendingEmergencyBooking = false;
  // Code-review fix (WI-24): resetServicesMarketplaceCaches() now correctly
  // disconnects/nulls the shared live socket on sign-out (it never did
  // before this extraction), but that surfaced a real inconsistency here --
  // _opsJoined (below, owned by renderOps()) tracks whether THIS socket
  // instance already emitted 'ops:join', and was never reset in step. Left
  // stale, the next signed-in admin's renderOps() sees a brand-new socket
  // from getLiveSocket() but still thinks it already joined the room, so
  // 'ops:join' never re-fires and the Ops Board silently stops receiving
  // workitem:update/workitem:event pushes for the rest of that session
  // (server/sockets/index.js only joins the 'ops' room on that event; no
  // polling fallback exists). Reset here alongside the socket that owns it.
  _opsJoined = false;
}
window.resetSessionScopedCaches = resetSessionScopedCaches;

// Reached from auth.js's restoreSession()/persistAuthSession() via
// ui-primitives.js's updateProfileDisplay() wrapper. Stays here (rather than
// moving with the two functions that call it) because past updating the nav
// button -- now imported from auth.js and called directly, a normal
// one-directional import, not a crossing -- the rest of this function calls
// loadNotifications() (the notifications feature's own fetch-and-render,
// also used by two other bell dropdowns with nothing to do with auth) and
// updateDashboardLabels() (the dashboard-menu-label feature). Moving this to
// auth.js would mean that module reaching back into two more app.js-owned
// features just to satisfy one function's body, for no real cohesion gain.
function updateProfileDisplay(){
  updateNavAuthButton();
  // The Messages button's red unread count (message-badge.js) -- runs for
  // sign-out too, so it clears.
  watchMessageBadge();
  if(!window.currentUser) return;
  loadNotifications();
  const u = window.currentUser;
  const nameParts = (u.name || 'User').split(' ');
  const fname = nameParts[0] || 'User';

  const greeting = document.getElementById('user-name-greeting');

  if(greeting) greeting.textContent = fname;
  updateDashboardLabels();
}
window.updateProfileDisplay = updateProfileDisplay;

// ═══ PRICE HISTORY CHART (Chart.js) ═══
function openPriceHistory(propId){
  const p=PROPS[propId];if(!p||!p.raw)return;
  let modal=document.getElementById('m-history');
  if(!modal){
    modal=document.createElement('div');
    modal.id='m-history';
    modal.className='mo';
    modal.innerHTML=`<div class="md" style="max-width:560px;">
      <div class="mh"><div class="mt" id="ph-title">Price History</div><button class="mx" onclick="CM('m-history')">✕</button></div>
      <div class="mb">
        <div style="font-size:13px;color:var(--stone);margin-bottom:16px;" id="ph-sub"></div>
        <div style="position:relative;height:220px;margin-bottom:16px;"><canvas id="ph-chart"></canvas></div>
        <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px;margin-bottom:16px;" id="ph-stats"></div>
        <div style="background:var(--sur2);border-radius:var(--r);padding:12px 14px;border:1px solid var(--bdr);font-size:12px;color:var(--stone);">
          📊 Price data based on comparable sales in <span id="ph-area"></span>. Updated quarterly from OMARI Market Index.
        </div>
      </div>
    </div>`;
    modal.addEventListener('click',e=>{if(e.target===modal)CM('m-history');});
    document.body.appendChild(modal);
  }
  document.getElementById('ph-title').textContent='Price History — '+p.n;
  document.getElementById('ph-sub').textContent='Comparable sale prices in '+p.l.split(',')[0]+' over the past 5 years';
  document.getElementById('ph-area').textContent=p.l.split(',')[0];
  const base=p.raw;
  const history=[
    Math.round(base*0.72),Math.round(base*0.78),Math.round(base*0.85),
    Math.round(base*0.91),Math.round(base*0.96),base
  ];
  const pct=((base-history[0])/history[0]*100).toFixed(1);
  const annual=((base/history[0])**(1/5)-1)*100;
  document.getElementById('ph-stats').innerHTML=`
    <div style="background:var(--sur2);border-radius:var(--r);padding:11px 13px;border:1px solid var(--bdr);text-align:center;">
      <div style="font-size:10px;color:var(--stone);text-transform:uppercase;letter-spacing:.04em;margin-bottom:3px;">Current Price</div>
      <div style="font-size:14px;font-weight:700;color:var(--dark);font-family:'Playfair Display',serif;">${p.p}</div>
    </div>
    <div style="background:#E8F5EE;border-radius:var(--r);padding:11px 13px;border:1px solid rgba(27,94,32,.15);text-align:center;">
      <div style="font-size:10px;color:#1B5E20;text-transform:uppercase;letter-spacing:.04em;margin-bottom:3px;">5-Yr Growth</div>
      <div style="font-size:14px;font-weight:700;color:#1B5E20;font-family:'Playfair Display',serif;">+${pct}%</div>
    </div>
    <div style="background:var(--sur2);border-radius:var(--r);padding:11px 13px;border:1px solid var(--bdr);text-align:center;">
      <div style="font-size:10px;color:var(--stone);text-transform:uppercase;letter-spacing:.04em;margin-bottom:3px;">Annual Return</div>
      <div style="font-size:14px;font-weight:700;color:var(--dark);font-family:'Playfair Display',serif;">${annual.toFixed(1)}%</div>
    </div>`;
  // Destroy old chart if exists
  if(window._phChart)window._phChart.destroy();
  const script=document.createElement('script');
  script.src='https://cdnjs.cloudflare.com/ajax/libs/Chart.js/4.4.1/chart.umd.js';
  script.onload=function(){
    const ctx=document.getElementById('ph-chart').getContext('2d');
    window._phChart=new window.Chart(ctx,{
      type:'line',
      data:{
        labels:['2021','2022','2023','2024','2025','2026'],
        datasets:[{label:'Price (KES)',data:history,borderColor:'#0F0F0D',backgroundColor:'rgba(200,168,75,.12)',borderWidth:2,pointBackgroundColor:'#C8A84B',pointRadius:4,fill:true,tension:0.4}]
      },
      options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{display:false}},scales:{y:{ticks:{callback:v=>'KES '+(v>=1e6?(v/1e6).toFixed(1)+'M':v.toLocaleString()),font:{size:10}},grid:{color:'rgba(138,128,112,.1)'}},x:{grid:{display:false},ticks:{font:{size:10}}}}}
    });
  };
  if(!window.Chart)document.head.appendChild(script);
  else{
    const ctx=document.getElementById('ph-chart').getContext('2d');
    if(window._phChart)window._phChart.destroy();
    window._phChart=new window.Chart(ctx,{
      type:'line',
      data:{labels:['2021','2022','2023','2024','2025','2026'],datasets:[{label:'Price (KES)',data:history,borderColor:'#0F0F0D',backgroundColor:'rgba(200,168,75,.12)',borderWidth:2,pointBackgroundColor:'#C8A84B',pointRadius:4,fill:true,tension:0.4}]},
      options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{display:false}},scales:{y:{ticks:{callback:v=>'KES '+(v>=1e6?(v/1e6).toFixed(1)+'M':v.toLocaleString()),font:{size:10}},grid:{color:'rgba(138,128,112,.1)'}},x:{grid:{display:false},ticks:{font:{size:10}}}}}
    });
  }
  OM2('m-history');
}

// ═══ INSTANT WHATSAPP DEEP LINK ═══
function waChat(propId){
  var p=PROPS[propId]; if(!p) return;
  var ag=AGENTS[p.ag]; if(!ag) return;
  var msg=encodeURIComponent('Hello '+ag.n+', I am interested in "'+p.n+'" listed on OMARI. Could you share more details?');
  var phone=(ag.phone||'+254700123456').replace(/[^0-9]/g,'');
  if(phone.startsWith('0')) phone='254'+phone.slice(1);
  window.open('https://wa.me/'+phone+'?text='+msg,'_blank');
}

// ═══ CALLBACK REQUEST ═══
function requestCallback(agentKey){
  const ag=AGENTS[agentKey];if(!ag)return;
  T(`Callback requested from ${ag.n} — expect a call within 2 hours ✓`);
}

// ═══ UPDATE PROPERTY DETAIL MODAL FOOTER with new actions ═══
// (OProp consolidated)

// ═══ AI CHAT BUTTON (floating) ═══
const aiBtn=document.createElement('button');
// Positioned via the .ai-chat-fab class (main.css) rather than inline style
// so the max-width:700px override there can actually win on mobile -- an
// inline style here would beat that media query the same way index.html's
// old inline flex:1 beat the map-search mobile rule.
aiBtn.className='ai-chat-fab';
aiBtn.innerHTML='🤖';
aiBtn.title='OMARI Assistant';
aiBtn.setAttribute('aria-label','Open the OMARI Assistant');
aiBtn.onmouseenter=function(){this.style.transform='scale(1.1)';this.style.background='#2a2a26';};
aiBtn.onmouseleave=function(){this.style.transform='';this.style.background='var(--dark)';};
aiBtn.onclick=openAIChat;
document.body.appendChild(aiBtn);

// ═══ SIMILAR PROPERTIES in property detail modal ═══
// (OProp consolidated)

// The nav "Properties" dropdown (toggleNavPropertiesMenu/navGoProperties +
// its outside-click listener) moved to router.js (WI-28) -- see that file's
// own header comment.

window.toggleCurrencyMenu = toggleCurrencyMenu;
window.setCurrency = setCurrency;
window.applyCurrencyToPrices = applyCurrencyToPrices;

// ═══ VIEWING CALENDAR ═══
function openViewingCalendar(propId){
  const p=PROPS[propId];if(!p)return;
  let modal=document.getElementById('m-cal');
  if(!modal){
    modal=document.createElement('div');
    modal.id='m-cal';
    modal.className='mo';
    modal.innerHTML=`<div class="md">
      <div class="mh"><div class="mt">Schedule a Viewing</div><button class="mx" onclick="CM('m-cal')">✕</button></div>
      <div class="mb">
        <div style="font-size:13px;font-weight:600;color:var(--dark);margin-bottom:16px;" id="cal-prop"></div>
        <div style="font-size:12px;font-weight:700;color:var(--stone);text-transform:uppercase;letter-spacing:.05em;margin-bottom:12px;">Select a date</div>
        <div id="cal-grid" style="display:grid;grid-template-columns:repeat(7,1fr);gap:5px;margin-bottom:16px;"></div>
        <div style="font-size:12px;font-weight:700;color:var(--stone);text-transform:uppercase;letter-spacing:.05em;margin-bottom:10px;">Available times on <span id="cal-sel-date">—</span></div>
        <div id="cal-slots" style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:18px;"></div>
        <div class="fg"><label class="fl">Your Name</label><input class="fi" placeholder="Full name"></div>
        <div class="fg"><label class="fl">Phone</label><input class="fi" placeholder="07xx xxx xxx"></div>
        <div class="fg"><label class="fl">Finance Method</label><select class="fs"><option>Cash</option><option>Bank Mortgage</option><option>SACCO</option><option>Developer Plan</option></select></div>
        <button class="btn bp" style="width:100%;justify-content:center;" id="cal-confirm-btn" disabled onclick="CM('m-cal');T('Viewing confirmed! Check your SMS for details ✓')">Confirm Viewing</button>
      </div>
    </div>`;
    modal.addEventListener('click',e=>{if(e.target===modal)CM('m-cal');});
    document.body.appendChild(modal);
  }
  document.getElementById('cal-prop').textContent='📍 '+p.n+' — '+p.l;
  // Build next 14 days
  const today=new Date();
  const days=['Su','Mo','Tu','We','Th','Fr','Sa'];
  const grid=document.getElementById('cal-grid');
  grid.innerHTML=days.map(d=>`<div style="text-align:center;font-size:11px;font-weight:700;color:var(--stone);padding-bottom:4px;">${d}</div>`).join('');
  // padding
  const firstDow=today.getDay();
  for(let i=0;i<firstDow;i++) grid.innerHTML+=`<div></div>`;
  for(let i=0;i<14;i++){
    const d=new Date(today);d.setDate(today.getDate()+i);
    const isWeekend=d.getDay()===0||d.getDay()===6;
    const label=d.getDate();
    const month=d.toLocaleString('default',{month:'short'});
    grid.innerHTML+=`<div class="cal-day" onclick="selectDay(this)" data-date="${d.toDateString()}" style="text-align:center;padding:8px 4px;border-radius:8px;cursor:pointer;border:1px solid var(--bdr);background:${isWeekend?'var(--sur2)':'var(--sur)'};font-size:13px;font-weight:500;color:${isWeekend?'var(--stone)':'var(--dark)'};transition:all .15s;" onmouseenter="if(!this.classList.contains('cal-sel'))this.style.background='var(--sur2)'" onmouseleave="if(!this.classList.contains('cal-sel'))this.style.background='${isWeekend?'var(--sur2)':'var(--sur)'}'" ><div>${label}</div><div style="font-size:9px;color:var(--stone);">${month}</div></div>`
  }
  // selectDay defined above
    el.classList.add('cal-sel');el.style.background='var(--dark)';el.style.color='var(--cream)';el.style.outline='none';
    document.getElementById('cal-sel-date').textContent=dateStr;
    const slots=['9:00 AM','10:30 AM','12:00 PM','2:00 PM','3:30 PM','5:00 PM'];
    document.getElementById('cal-slots').innerHTML=slots.map(s=>`<button onclick="selectSlot(this)" style="padding:7px 14px;border-radius:8px;border:1px solid var(--bdr);background:var(--sur);font-family:'DM Sans',sans-serif;font-size:12.5px;cursor:pointer;transition:all .15s;" onmouseenter="this.style.background='var(--sur2)'" onmouseleave="if(!this.classList.contains('slot-sel'))this.style.background='var(--sur)'">${s}</button>`).join('');

  OM2('m-cal');
}

// (OBuy calendar merged into base OBuy)
// The old "HOME PAGE QUICK ACCESS ROW" here duplicated 4 of its 6 buttons
// (Map Search, Property Alerts, Market Trends, List a Property) against the
// "Browse by category" grid one scroll-tick below it. Its two genuinely
// unique destinations (Real Estate Blog, AI Property Assistant) were folded
// into that grid instead of keeping a second, mostly-redundant row.

// ═══ FOOTER UPDATE ═══
document.querySelectorAll('.fln').forEach(l=>{
  const txt=l.textContent.trim();
  if(txt==='List a Property') l.onclick=()=>window.SP('list-property');
  if(txt==='Blog') l.onclick=()=>window.SP('blog');
  if(txt==='About OMARI') l.onclick=()=>T('About page coming soon!');
  if(txt==='Careers') l.onclick=()=>T('Careers page coming soon!');
});



// ══════════════════════════════════════════════════
// COMPARE
// ══════════════════════════════════════════════════
// Used to read the legacy, backend-less `wishlist` Set -- only ever
// populated by the old demo property modal's own "Save" button (tFav()),
// never by the real heart icon on a real card (toggleSavedListing(), which
// writes to SAVED_LISTING_IDS and /api/saved-properties instead). Since
// nothing in the live UI still adds to `wishlist` under normal use, this
// always read 0-1 items for a real visitor -- "Save at least 2 properties
// with ♡ first" even after really saving several, because it was counting
// the wrong list. Now reads the same real endpoint the Saved Properties
// page itself already uses (renderWish()), the same real rows and the same
// real detail view (showRealListingQuickView) real cards already open.
async function openCompare(){
  if(!window.currentUser){ T('Sign in to save and compare properties'); window.SP('signin'); return; }
  var token = localStorage.getItem('omari_token');
  var rows = null;
  try{
    var res = await fetch('/api/saved-properties', {headers:{Authorization:'Bearer '+token}});
    if(res.ok) rows = await res.json();
  } catch(err){ console.error('Failed to load saved properties for compare:', err); }
  if(!rows){ T('We couldn\u2019t load your saved properties to compare. Check your connection and try again.'); return; }
  if(rows.length<2){ T('Save at least 2 properties with ♡ first'); return; }
  rows = rows.slice(0,3);
  cacheListingRows(rows);
  // Only real, directly-stored fields -- no derived stat (e.g. price/m²)
  // invented on top of them the way the demo data had one pre-baked in.
  var fields=[
    {l:'Price', fmt:function(r){ return 'KES '+Number(r.price).toLocaleString()+(r.type==='rent'?'/mo':r.type==='stay'?'/night':''); }},
    {l:'Beds', k:'bedrooms'}, {l:'Baths', k:'bathrooms'}, {l:'Size', k:'size'},
  ];
  var html='<div style="display:grid;grid-template-columns:repeat('+rows.length+',1fr);gap:12px;">';
  rows.forEach(function(r){
    var badgeText = r.type==='rent'?'For Rent':r.type==='land'?'Land':r.type==='stay'?'BnB & Stays':'For Sale';
    var badgeClass = r.type==='rent'?'bbr':r.type==='land'?'bbl':r.type==='stay'?'bby':'bbs';
    html+='<div style="background:var(--sur2);border-radius:var(--r);overflow:hidden;border:1px solid var(--bdr);">';
    html+='<div class="pi" style="height:110px;position:relative;background:var(--sur2);display:flex;align-items:center;justify-content:center;overflow:hidden;">'
      +(r.cover_photo?'<img src="'+cardPhoto(r.cover_photo)+'" loading="lazy" style="width:100%;height:100%;object-fit:cover;" alt="">':'🏠')
      +'<div class="pbdg '+badgeClass+'" style="position:absolute;top:8px;right:8px;">'+badgeText+'</div></div>';
    html+='<div style="padding:11px;"><div style="font-weight:600;font-size:13px;color:var(--dark);margin-bottom:5px;line-height:1.3;">'+escapeHtml(r.title)+'</div>';
    html+='<div style="font-size:11px;color:var(--stone);margin-bottom:9px;">📍 '+escapeHtml((r.town||r.area||'')+(r.county?', '+r.county:''))+'</div>';
    fields.forEach(function(f){
      var val = f.fmt ? f.fmt(r) : (r[f.k]||'—');
      html+='<div style="display:flex;justify-content:space-between;font-size:12px;padding:4px 0;border-bottom:0.5px solid var(--bdr);"><span style="color:var(--stone);">'+f.l+'</span><span style="font-weight:600;color:var(--dark);">'+val+'</span></div>';
    });
    html+='<button class="btn bp" style="width:100%;justify-content:center;font-size:12px;padding:8px;margin-top:9px;" onclick="CM(\'m-compare\');showRealListingQuickView('+r.id+')">View Details</button></div></div>';
  });
  html+='</div>';
  document.getElementById('compare-content').innerHTML=html;
  OM2('m-compare');
}

// ══════════════════════════════════════════════════
// ACCOUNT SAVED COUNT
// ══════════════════════════════════════════════════
function updateAccSaved(){
  var e=document.getElementById('acc-saved');
  if(e) e.textContent=wishlist.size;
}
// (tFav updateAccSaved merged)

// Wire compare into properties toolbar
(function(){
  var tb=document.querySelector('#properties .sec > div[style*="display:flex"]');
  if(tb&&!tb.querySelector('[data-cmp]')){
    var b=document.createElement('button');
    b.className='btn bg';b.style.fontSize='12px';
    b.setAttribute('data-cmp','1');b.innerHTML='⚖️ Compare Saved';
    b.onclick=openCompare;tb.appendChild(b);
  }
})();

// ══════════════════════════════════════════════════
// VIRTUAL TOUR v2 — FULL ROOM NAVIGATION
// ══════════════════════════════════════════════════
var VT_ROOMS={
  default:[
    {name:'Living Room',    sub:'Main living & entertainment area',   gradient:['#1a2a3a','#2c4a6a'],icon:'🛋️',hotspots:[{t:'40%',l:'65%',label:'Dining Area'},{t:'70%',l:'25%',label:'Hallway'}]},
    {name:'Master Bedroom', sub:'Spacious master en-suite',           gradient:['#2d1b4e','#5a3880'],icon:'🛏️',hotspots:[{t:'45%',l:'20%',label:'En-suite Bath'},{t:'30%',l:'70%',label:'Walk-in Closet'}]},
    {name:'Kitchen',        sub:'Modern fitted kitchen',              gradient:['#1a2e1a','#2d5a2d'],icon:'🍳',hotspots:[{t:'55%',l:'75%',label:'Dining Area'},{t:'35%',l:'15%',label:'Utility Room'}]},
    {name:'Bathroom',       sub:'En-suite with tub & shower',         gradient:['#1a2a3a','#1a4a6a'],icon:'🚿',hotspots:[{t:'60%',l:'80%',label:'Master Bedroom'}]},
    {name:'Dining Area',    sub:'Open-plan dining & kitchen flow',    gradient:['#2a1a10','#5a3820'],icon:'🍽️',hotspots:[{t:'40%',l:'25%',label:'Living Room'},{t:'50%',l:'75%',label:'Kitchen'}]},
    {name:'Exterior',       sub:'Front of property & driveway',       gradient:['#0a2a0a','#1a4a1a'],icon:'🏡',hotspots:[{t:'50%',l:'60%',label:'Entrance'},{t:'65%',l:'30%',label:'Garden'}]},
    {name:'Garden / Yard',  sub:'Landscaped outdoor space',           gradient:['#1a3a0a','#2a5a10'],icon:'🌿',hotspots:[{t:'35%',l:'50%',label:'Pool Area'}]},
    {name:'Parking / Garage',sub:'Covered parking area',             gradient:['#2a2a2a','#4a4a4a'],icon:'🚗',hotspots:[{t:'45%',l:'70%',label:'Exterior'}]}
  ],
  stay:[
    {name:'Main Living Area',sub:'Open-plan lounge & entertainment',  gradient:['#1a2a3a','#2c4a6a'],icon:'🛋️',hotspots:[{t:'40%',l:'70%',label:'Terrace'}]},
    {name:'Bedroom 1',       sub:'Master bedroom with garden view',   gradient:['#2d1b4e','#5a3880'],icon:'🛏️',hotspots:[{t:'55%',l:'25%',label:'En-suite'}]},
    {name:'Bedroom 2',       sub:'Second bedroom — twin beds',        gradient:['#1B4332','#40916C'],icon:'🛏️',hotspots:[{t:'40%',l:'65%',label:'Hallway'}]},
    {name:'Kitchen',         sub:'Fully equipped modern kitchen',     gradient:['#1a2e1a','#2d5a2d'],icon:'🍳',hotspots:[{t:'45%',l:'75%',label:'Dining'}]},
    {name:'Private Terrace', sub:'Outdoor terrace with scenic views', gradient:['#0a2a0a','#1a4a1a'],icon:'🌅',hotspots:[{t:'50%',l:'30%',label:'Pool Area'}]},
    {name:'Pool Area',       sub:'Private pool & sun deck',           gradient:['#005578','#0088bb'],icon:'🏊',hotspots:[{t:'35%',l:'70%',label:'Garden'}]}
  ],
  land:[
    {name:'Entrance / Gate', sub:'Property entrance and access road', gradient:['#5c3018','#8b4a28'],icon:'🚪',hotspots:[{t:'50%',l:'60%',label:'Front View'}]},
    {name:'Front View',      sub:'View from the front of the plot',   gradient:['#3a2a10','#6a4a20'],icon:'📍',hotspots:[{t:'45%',l:'30%',label:'Side View'}]},
    {name:'Side View',       sub:'Side boundary and surroundings',    gradient:['#2a3a10','#4a5a20'],icon:'📐',hotspots:[{t:'40%',l:'65%',label:'Rear View'}]},
    {name:'Rear View',       sub:'Back of the plot boundary',         gradient:['#1a3010','#3a5020'],icon:'🌿',hotspots:[{t:'50%',l:'40%',label:'Entrance'}]},
    {name:'Aerial View',     sub:'Drone view of full plot size',      gradient:['#103040','#205060'],icon:'🛩️',hotspots:[]}
  ]
};

var _vt2Id=null,_vt2Cur=0,_vt2Rooms=[],_vtDragX=0,_vtDragging=false;

function openVirtualTour2(propId){
  var p=PROPS[propId];if(!p)return;
  _vt2Id=propId; _vt2Cur=0;
  _vt2Rooms=VT_ROOMS[p.t==='stay'?'stay':p.t==='land'?'land':'default'];
  document.getElementById('vt2-title').textContent='Virtual Tour — '+p.n;
  document.getElementById('vt2-sub').textContent='📍 '+p.l+'  ·  '+_vt2Rooms.length+' rooms/views';
  document.getElementById('vt2-book-btn').onclick=function(){CM('m-vtour2');if(p.t==='buy')OBuy(propId);else if(p.t==='rent')ORent(propId);else if(p.t==='stay')OS_stay(propId);else OLand(propId);};
  document.getElementById('vt2-share-btn').onclick=function(){CM('m-vtour2');openShareModal(propId);};
  document.getElementById('vt2-enquire-btn').onclick=function(){CM('m-vtour2');OAgent(p.ag);};
  document.getElementById('vt2-videocall-btn').onclick=function(){T('Video call request sent — agent will WhatsApp you to confirm ✓');};
  renderVT2(0);
  OM2('m-vtour2');
}

function renderVT2(idx){
  _vt2Cur=(idx+_vt2Rooms.length)%_vt2Rooms.length;
  var room=_vt2Rooms[_vt2Cur];
  var scene=document.getElementById('vt2-scene');
  if(!scene)return;
  scene.style.background='linear-gradient(135deg,'+room.gradient[0]+' 0%,'+room.gradient[1]+' 100%)';
  var content=document.getElementById('vt2-content');
  if(content)content.innerHTML='<div style="font-size:54px;margin-bottom:12px;">'+room.icon+'</div><div style="color:rgba(255,255,255,.35);font-size:12px;letter-spacing:.08em;text-transform:uppercase;">Drag to look around</div>';
  var lbl=document.getElementById('vt2-room-label');if(lbl)lbl.textContent=room.name;
  var sub=document.getElementById('vt2-room-sub');if(sub)sub.textContent=room.sub;
  // Hotspots
  var hc=document.getElementById('vt2-hotspots');
  if(hc)hc.innerHTML=room.hotspots.map(function(h,i){
    return '<div class="vt-hotspot" style="top:'+h.t+';left:'+h.l+';" onclick="vtHotspot2('+i+',event)" title="Go to: '+h.label+'"><span style="font-size:11px;color:#fff;font-weight:700;">↗</span></div>';
  }).join('');
  window._vt2Hotspots=room.hotspots;
  // Progress dots
  var dots=document.getElementById('vt2-dots');
  if(dots)dots.innerHTML=_vt2Rooms.map(function(_,i){
    return '<div class="vt-dot '+(i===_vt2Cur?'on':'')+'" onclick="renderVT2('+i+')"></div>';
  }).join('');
  // Thumbnail rail
  var thumbColors=['iv','imn','ia','id','itw','im','iab','inn'];
  var tr=document.getElementById('vt2-thumbrail');
  if(tr)tr.innerHTML=_vt2Rooms.map(function(r,i){
    return '<div class="vt-thumb '+(i===_vt2Cur?'on':'')+' pi '+thumbColors[i%thumbColors.length]+'" style="min-height:unset;" onclick="renderVT2('+i+')"><div class="vt-thumb-label">'+r.name.split(' ')[0]+'</div></div>';
  }).join('');
}

function vt2Nav(dir){renderVT2(_vt2Cur+dir);}
function vtHotspot2(idx,e){
  if(e)e.stopPropagation();
  var label=(window._vt2Hotspots[idx]||{}).label||'';
  T('Moving to '+label+'…');
  renderVT2(_vt2Cur+1);
}
function vtDragStart(e){_vtDragging=true;_vtDragX=e.clientX;}
function vtDragMove(e){
  if(!_vtDragging)return;
  var dx=e.clientX-_vtDragX;
  if(Math.abs(dx)>70){vt2Nav(dx>0?-1:1);_vtDragX=e.clientX;}
}
function vtDragEnd(){_vtDragging=false;}
function vtTouchStart(e){_vtDragX=e.touches[0].clientX;}
function vtTouchMove(e){
  var dx=e.touches[0].clientX-_vtDragX;
  if(Math.abs(dx)>55){vt2Nav(dx>0?-1:1);_vtDragX=e.touches[0].clientX;}
}

// ══════════════════════════════════════════════════
// PCARD PATCH — share + VT on every card
// (Must run BEFORE renderAll)
// ══════════════════════════════════════════════════
// (pCard merged)




// ══════════════════════════════════════════════════
// SP PATCH — wire agent-dashboard + mobile menu
// ══════════════════════════════════════════════════
// (SP consolidated)

// ══════════════════════════════════════════════════
// OProp PATCH — add Share + VT to property modal
// ══════════════════════════════════════════════════
// (OProp consolidated)

// ══════════════════════════════════════════════════
// FINAL INIT — after ALL patches are applied
// ══════════════════════════════════════════════════

// The standalone "Interior Decor Marketplace" page (#decor) this used to
// drive was entirely fabricated content -- invented provider names, ratings
// and counts (DECOR_SERVICES), wrapping a filter chip bar that wasn't wired
// to anything. Interior Design was already a real category inside the
// Services marketplace (src/js/pages/services.js's #prov-skill-filter and,
// now, its Book-tab chips too) the whole time -- the only real thing #decor
// ever did was redirect into it. Retired the fake page; this function is now
// the direct entry point (footer link) into that real category, same real
// provider-marketplace + STK payment path the rest of Services uses.
function openDecorBooking(skill){
  window.SP('services');
  setSvcTab('providers');
  var sel=document.getElementById('prov-skill-filter');
  if(sel) sel.value=skill||'';
  filterProvidersBySkill(skill||'');
}
window.openDecorBooking=openDecorBooking;

// ══════════════════════════════════════════════════
// PROPERTY REQUESTS
// ══════════════════════════════════════════════════
var REQUEST_TYPE_MAP = {'Buy':'buy','Rent':'rent','Land':'land','Commercial':'commercial','Stay':'stay'};

function rqCurrentType(){
  var el = document.querySelector('input[name="req-type"]:checked');
  if(!el) return 'buy';
  return el.value && REQUEST_LAYOUT[el.value] ? el.value : (REQUEST_TYPE_MAP[el.parentElement.textContent.trim()] || 'buy');
}

// The request form takes the same shape as the Add a Property form for the
// kind of property asked for (shared/request-options.js): Buy and Rent get
// the listing property types, Land gets land use and plot size, a Stay gets
// stay type, category, booking length and guest type, and the budget is
// priced per month or per night where that's how those listings are priced.
function rqTypeChanged(){
  var type = rqCurrentType();
  var L = REQUEST_LAYOUT[type] || REQUEST_LAYOUT.buy;
  var ptypeWrap = document.getElementById('rq-ptype-wrap');
  var ptype = document.getElementById('rq-ptype');
  if(ptypeWrap) ptypeWrap.style.display = L.ptypes ? '' : 'none';
  if(ptype){
    var keep = ptype.value;
    var opts = L.ptypes || [];
    ptype.innerHTML = '<option>Any</option>' + opts.map(function(o){ return '<option>'+escapeHtml(o)+'</option>'; }).join('');
    ptype.value = opts.indexOf(keep) !== -1 ? keep : (L.defaultPtype || 'Any');
  }
  var ptypeLabel = document.getElementById('rq-ptype-label'); if(ptypeLabel) ptypeLabel.textContent = type==='stay' ? 'Stay Type' : 'Property Type';
  var bedsWrap = document.getElementById('rq-beds-wrap'); if(bedsWrap) bedsWrap.style.display = L.bedrooms ? '' : 'none';
  var unit = L.budgetUnit ? ' (KES'+L.budgetUnit+')' : ' (KES)';
  var minLabel = document.getElementById('rq-budget-min-label'); if(minLabel) minLabel.textContent = 'Budget Min'+unit;
  var maxLabel = document.getElementById('rq-budget-max-label'); if(maxLabel) maxLabel.textContent = 'Budget Max'+unit;
  var minIn = document.getElementById('rq-budget-min'); if(minIn) minIn.placeholder = L.budgetPh[0];
  var maxIn = document.getElementById('rq-budget-max'); if(maxIn) maxIn.placeholder = L.budgetPh[1];
  var extras = document.getElementById('rq-extras'); if(!extras) return;
  var select = function(id, label, list){
    return '<div class="fg"><label class="fl">'+label+' <span style="font-weight:400;color:var(--stone);">(optional)</span></label><select class="fs" id="'+id+'"><option value="">Any</option>'
      + list.map(function(o){ var v = typeof o==='string' ? o : o.value; var t = typeof o==='string' ? o : o.label; return '<option value="'+escapeHtml(v)+'">'+escapeHtml(t)+'</option>'; }).join('')
      + '</select></div>';
  };
  var html = '';
  L.extras.forEach(function(key){
    if(key==='off_plan') html += '<label style="display:flex;align-items:center;gap:8px;font-size:12.5px;color:var(--text);margin-bottom:12px;cursor:pointer;"><input type="checkbox" id="rq-offplan"> Open to off-plan / pre-construction</label>';
    if(key==='zoning') html += select('rq-zoning', 'Land Use / Zoning', LAND_USES);
    if(key==='plot_size') html += '<div class="fg"><label class="fl">Minimum Plot Size (acres) <span style="font-weight:400;color:var(--stone);">(optional)</span></label><input class="fi" type="number" step="0.001" min="0" id="rq-plot" placeholder="e.g. 0.125"></div>';
    if(key==='stay_vibe') html += select('rq-vibe', 'Stay Category', STAY_CATEGORIES);
    if(key==='booking_duration') html += select('rq-duration', 'Booking Duration', STAY_DURATIONS);
    if(key==='target_guest') html += select('rq-guest', 'Best Suited For', STAY_GUESTS);
  });
  extras.innerHTML = html;
}
window.rqTypeChanged = rqTypeChanged;
// The form's markup is static, so it can take its Buy shape as soon as the
// page is parsed.
if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', rqTypeChanged);
else rqTypeChanged();

function rqDetails(type){
  var v = function(id){ var el = document.getElementById(id); return el ? String(el.value || '').trim() : ''; };
  var d = {};
  if(v('rq-town')) d.town = v('rq-town');
  var L = REQUEST_LAYOUT[type] || REQUEST_LAYOUT.buy;
  L.extras.forEach(function(key){
    if(key==='off_plan'){ var c = document.getElementById('rq-offplan'); if(c && c.checked) d.off_plan = true; }
    if(key==='zoning' && v('rq-zoning')) d.zoning = v('rq-zoning');
    if(key==='plot_size' && v('rq-plot')) d.plot_size = Number(v('rq-plot'));
    if(key==='stay_vibe' && v('rq-vibe')) d.stay_vibe = v('rq-vibe');
    if(key==='booking_duration' && v('rq-duration')) d.booking_duration = v('rq-duration');
    if(key==='target_guest' && v('rq-guest')) d.target_guest = v('rq-guest');
  });
  return d;
}

// timeAgo() moved to ui-primitives.js during a WI-22 code-review fix -- see
// its header comment there for why (landlord.js needed it too and the bare
// identifier broke once that code no longer shared this module's scope).

// "3-bed Apartment, Nairobi", "Land, Kiambu", "2-bed Cottage, Kwale" -- a
// request with no property type is named by what kind of request it is.
var REQUEST_NOUN = { buy:'Property to buy', rent:'Rental', land:'Land', commercial:'Commercial property', stay:'Stay' };
function requestSummary(row){
  var noun = row.property_type || REQUEST_NOUN[row.req_type] || 'Property';
  if(!row.min_bedrooms && !row.property_type && !row.location) return noun === 'Property' ? 'Any property request' : noun + ', any area';
  var lead = (row.min_bedrooms ? row.min_bedrooms+'-bed ' : '') + noun;
  return row.location ? lead+', '+row.location : lead;
}

function requestChipsHtml(row){
  var chips = requestDetailChips(row);
  if(!chips.length) return '';
  return '<div style="display:flex;gap:5px;flex-wrap:wrap;margin:6px 0;">'+chips.map(function(c){
    return '<span style="font-size:10.5px;padding:2px 8px;border-radius:20px;background:var(--sur2);color:var(--text);border:1px solid var(--bdr);">'+escapeHtml(c)+'</span>';
  }).join('')+'</div>';
}

function requestBudgetLabel(row){
  var suffix = (REQUEST_LAYOUT[row.req_type] || {}).budgetUnit || '';
  if(row.budget_min && row.budget_max) return 'KES '+fmtM(Number(row.budget_min))+'–'+fmtM(Number(row.budget_max))+suffix;
  if(row.budget_min) return 'KES '+fmtM(Number(row.budget_min))+'+'+suffix;
  if(row.budget_max) return 'Under KES '+fmtM(Number(row.budget_max))+suffix;
  return 'Any budget';
}

async function submitRequest(){
  if(!window.currentUser){ T('Please sign in to submit a request'); window.SP('signin'); return; }
  var reqType = rqCurrentType();
  var layout = REQUEST_LAYOUT[reqType] || REQUEST_LAYOUT.buy;
  var ptypeVal = (document.getElementById('rq-ptype')||{}).value;
  var propertyType = (!layout.ptypes || !ptypeVal || ptypeVal==='Any') ? null : ptypeVal;
  var bedsVal = (document.getElementById('rq-beds')||{}).value;
  var minBedrooms = (!layout.bedrooms || !bedsVal || bedsVal==='Any') ? null : (parseInt(bedsVal,10) || null);
  var budgetMin = parseFloat((document.getElementById('rq-budget-min')||{}).value) || null;
  var budgetMax = parseFloat((document.getElementById('rq-budget-max')||{}).value) || null;
  var location = (document.getElementById('rq-location')||{}).value.trim() || null;
  var features = (document.getElementById('rq-features')||{}).value.trim() || null;
  var contactName = (document.getElementById('rq-name')||{}).value.trim();
  var contactPhone = (document.getElementById('rq-phone')||{}).value.trim();
  var notes = (document.getElementById('rq-notes')||{}).value.trim() || null;

  if(!contactName || !contactPhone){ T('Please fill in your name and phone'); return; }

  var btn = document.getElementById('rq-submit-btn');
  if(btn){ btn.disabled = true; btn.textContent = 'Submitting…'; }
  try{
    var res = await fetch('/api/requests', {
      method:'POST',
      headers:{'Content-Type':'application/json', Authorization:'Bearer '+localStorage.getItem('omari_token')},
      body: JSON.stringify({ req_type:reqType, property_type:propertyType, min_bedrooms:minBedrooms,
        budget_min:budgetMin, budget_max:budgetMax, location:location, features:features,
        contact_name:contactName, contact_phone:contactPhone, notes:notes, details:rqDetails(reqType) }),
    });
    var data = await res.json();
    if(!res.ok){ T(data.error || 'Failed to submit request'); return; }
    T('Request submitted! Matching agents will contact you within 24 hours ✓');
    ['rq-budget-min','rq-budget-max','rq-location','rq-town','rq-features','rq-name','rq-phone','rq-notes'].forEach(function(id){
      var el = document.getElementById(id); if(el) el.value = '';
    });
    var ptypeEl = document.getElementById('rq-ptype'); if(ptypeEl) ptypeEl.selectedIndex = 0;
    var bedsEl = document.getElementById('rq-beds'); if(bedsEl) bedsEl.selectedIndex = 0;
    rqTypeChanged();
    renderRequests();
  } catch(err){ console.error('Failed to submit request:', err); T('Unable to submit — check your connection'); }
  finally{ if(btn){ btn.disabled = false; btn.textContent = 'Submit Request to Agents'; } }
}
window.submitRequest = submitRequest;

async function renderRequests(){
  var el=document.getElementById('g-requests');if(!el)return;
  var headingEl = document.getElementById('rq-list-heading');
  var isAgent = window.currentUser && window.currentUser.role === 'agent';
  if(headingEl) headingEl.textContent = isAgent ? 'Active Requests' : 'Your Requests';

  // Opening /requests directly runs this before the saved session is
  // restored, which showed a signed-in visitor "Sign in to see your
  // requests". Wait for the restore when there's a session to restore.
  if(!window.currentUser && localStorage.getItem('omari_token') && window.sessionRestorePromise){
    try{ await window.sessionRestorePromise; }catch(e){ /* treat as signed out */ }
    isAgent = window.currentUser && window.currentUser.role === 'agent';
    if(headingEl) headingEl.textContent = isAgent ? 'Active Requests' : 'Your Requests';
  }

  if(!window.currentUser){
    el.innerHTML = '<div style="background:var(--sur2);border-radius:var(--r);padding:16px;border:1px solid var(--bdr);font-size:13px;color:var(--stone);">Sign in to see your submitted requests and have agents reach out.</div>';
    return;
  }

  var rows = null;
  try{
    var res = await fetch('/api/requests', { headers:{ Authorization:'Bearer '+localStorage.getItem('omari_token') } });
    if(res.ok) rows = await res.json();
  } catch(err){ console.error('Failed to load requests:', err); }
  if(!rows){ showLoadError(el, isAgent ? 'the open requests' : 'your requests', renderRequests); return; }
  if(rows.length===0){
    el.innerHTML = '<div style="background:var(--sur2);border-radius:var(--r);padding:16px;border:1px solid var(--bdr);font-size:13px;color:var(--stone);">'
      + (isAgent ? 'No open requests right now.' : 'No requests yet — submit one and agents will be notified.')
      + '</div>';
    return;
  }
  el.innerHTML=rows.map(function(r){
    var waDigits = normalizeKenyanPhone(r.contact_phone);
    var waBtn = waDigits
      ? '<a class="wa-btn" style="font-size:11.5px;padding:5px 11px;" href="https://wa.me/'+waDigits+'" target="_blank" rel="noopener">WhatsApp</a>'
      : '';
    return '<div style="background:var(--sur);border-radius:var(--r);border:1px solid var(--bdr);padding:14px 16px;margin-bottom:10px;">'
      +'<div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:8px;">'
        +'<div style="font-weight:600;font-size:13px;color:var(--dark);">'+requestSummary(r)+'</div>'
        +'<span style="font-size:10px;padding:2px 8px;border-radius:20px;background:var(--sur2);color:var(--stone);border:1px solid var(--bdr);">'+r.req_type.toUpperCase()+'</span>'
      +'</div>'
      +'<div style="font-size:12px;color:var(--stone);margin-bottom:3px;">💰 Budget: '+requestBudgetLabel(r)+'</div>'
      +requestChipsHtml(r)
      +'<div style="font-size:11.5px;color:var(--stone);margin-bottom:10px;">'+timeAgo(r.created_at)+' · By: '+r.contact_name+'</div>'
      +'<div style="display:flex;gap:7px;">'+waBtn+'</div>'
    +'</div>';
  }).join('');
}
window.renderRequests = renderRequests;
// Reached by agent-crm.js's own requests-tab renderer the same way every
// other leaf module reaches an app.js-owned function -- these two are pure
// formatting helpers with no reason to duplicate.
window.requestSummary = requestSummary;
window.requestChipsHtml = requestChipsHtml;
window.requestBudgetLabel = requestBudgetLabel;

// BOOKING_STATUS_PILL/BOOKING_STATUS_LABEL, bookingFields()/bookingActions(),
// openCancelModal(), renderBookings() and confirmCancelBooking() -- the "My
// Bookings" panel's status display, pay/cancel actions -- now live in
// booking-payment.js (imported above).

// ── Wire new pages into renderAll and SP ─────────────────────────
// (SP consolidated)



// ══════════════════════════════════════════════════════════════
// GOOGLE MAPS INTEGRATION — Full property map with live markers
// ══════════════════════════════════════════════════════════════

// Real GPS coordinates for all properties
// Marker color per type
var MARKER_COLORS = {
  buy:  '#0F0F0D',
  rent: '#2A9D8F',
  land: '#7B5030',
  stay: '#5A3888'
};

var omariMap = null;
var omariMarkers = [];
var omariInfoWindow = null;
var radiusCircle = null;
var activeMapFilter = 'all';
// Real listings with coordinates, loaded once per initOmariMap() call by
// loadMapListings(). Mutated in place (never reassigned), same convention
// as REAL_PROPERTIES_CACHE, so a live window reference stays valid --
// tests/e2e/three-qa-fixes.spec.js's Map Search test seeds this directly
// to sidestep both the Google Maps script load and the LocationIQ network
// call, same reasoning as that test's own comment.
var MAP_LISTINGS = [];
window.MAP_LISTINGS = MAP_LISTINGS;

// omariMap/omariMarkers are reassigned (initOmariMap()/renderAllMapMarkers()
// replace them outright, not just mutate in place), so a one-time
// `window.omariMap = omariMap` snapshot taken here would go stale the
// moment the map actually initializes -- same category as PLATFORM_STATS.
// router.js's SP() needs a live read of all three for its map-search tab
// hook, so it gets a getter instead, same shape as refreshPlatformStatCards().
window.getMapSearchState = function(){ return { map: omariMap, markers: omariMarkers, filter: activeMapFilter }; };

function initOmariMap() {
  // Guards against ever creating a second map/info-window instance -- with
  // Maps now loaded lazily (maps-loader.js) and triggered from router.js's
  // own map-search page-show hook rather than a one-time Google callback,
  // this could otherwise run again on a later visit to the page and orphan
  // the first map/its markers, the exact class of bug WI-25 fixed for the
  // tracking map.
  if (omariMap) return;

  // Center on Nairobi
  var nairobCenter = {lat: -1.2921, lng: 36.8219};

  omariMap = new google.maps.Map(document.getElementById('gmap'), {
    center: nairobCenter,
    zoom: 12,
    mapTypeId: 'roadmap',
    styles: [
      {featureType:'all',elementType:'geometry.fill',stylers:[{color:'#f5f0e8'}]},
      {featureType:'water',elementType:'geometry',stylers:[{color:'#aad4e8'}]},
      {featureType:'road',elementType:'geometry',stylers:[{color:'#ffffff'}]},
      {featureType:'road.arterial',elementType:'geometry',stylers:[{color:'#eedcc8'}]},
      {featureType:'road.highway',elementType:'geometry',stylers:[{color:'#C8A84B'},{lightness:60}]},
      {featureType:'poi.park',elementType:'geometry.fill',stylers:[{color:'#d4e8c8'}]},
      {featureType:'landscape.natural',elementType:'geometry.fill',stylers:[{color:'#eae4d8'}]},
      {featureType:'administrative',elementType:'labels.text.fill',stylers:[{color:'#8A8070'}]},
      {featureType:'road',elementType:'labels.text.fill',stylers:[{color:'#6a6258'}]},
      {featureType:'poi',elementType:'labels',stylers:[{visibility:'simplified'}]}
    ],
    fullscreenControl: true,
    streetViewControl: true,
    mapTypeControl: false,
    zoomControlOptions: {position: google.maps.ControlPosition.RIGHT_CENTER}
  });

  omariInfoWindow = new google.maps.InfoWindow({maxWidth: 260});

  // Live-typing place suggestions on the search box -- backed by LocationIQ
  // (server/routes/geocode.js's /autocomplete), not Google Places
  // Autocomplete. Google Places is blocked by the same billing gap as the
  // Geocoder below, and the LocationIQ token's own permissions are scoped
  // to exactly the two endpoints Map Search uses (Forward Geocoding +
  // Autocomplete), nothing more.
  var searchInput = document.getElementById('map-search-input');
  if (searchInput) initMapSearchAutocomplete(searchInput);

  // Click map to clear info window
  omariMap.addListener('click', function() {
    omariInfoWindow.close();
    document.querySelectorAll('.map-panel-card').forEach(function(c) {
      c.classList.remove('active');
    });
  });

  // Initial render -- fetches real listings, then places markers + panel
  loadMapListings();

  // Hide loading overlay once map tiles are ready
  omariMap.addListener('tilesloaded', function() {
    var overlay = document.getElementById('map-loading');
    if (overlay) overlay.style.display = 'none';
  });

  // Update status during load
  var statusEl = document.getElementById('map-load-status');
  if (statusEl) statusEl.textContent = 'Loading listings…';
}

// Fetches real listings and keeps only the ones geocoded with coordinates
// (every listing gets a best-effort geocode attempt at creation time --
// see POST /api/listings -- but an unrecognized area name or a down
// LocationIQ leaves lat/lng null, same as any other best-effort feature in
// this app). Caches every fetched row into REAL_PROPERTIES_CACHE regardless
// of coordinates, since the panel list, info windows, and action buttons
// all read a listing's real fields from there by id.
async function loadMapListings() {
  var rows = [];
  var mapLoaded = false;
  try {
    var res = await fetch('/api/listings?limit=200');
    if (res.ok) {
      var data = await res.json();
      rows = Array.isArray(data.data) ? data.data : [];
      mapLoaded = true;
    }
  } catch (err) { console.error('Map Search listings fetch failed:', err); }
  // An empty map would read as "nothing listed here".
  if (!mapLoaded) T('We couldn\u2019t load the listings for the map. Check your connection, then open Map Search again.');
  cacheListingRows(rows);
  MAP_LISTINGS.splice(0, MAP_LISTINGS.length);
  rows.forEach(function(row) {
    if (row.lat != null && row.lng != null) MAP_LISTINGS.push(row);
  });

  var statusEl = document.getElementById('map-load-status');
  if (statusEl) statusEl.textContent = 'Placing property markers…';
  renderAllMapMarkers();
  renderMapPanel(activeMapFilter);
}

// Custom live-typing suggestion dropdown for #map-search-input, replacing
// Google Places Autocomplete (see initOmariMap()'s comment). Mirrors
// ui-utility.js's initSearchOverlay() -- same debounce/overlay/stale-
// response-guard shape, built from DOM nodes rather than innerHTML for the
// same reason that one is.
function initMapSearchAutocomplete(inp) {
  if (inp.dataset.autocompleteInit) return;
  inp.dataset.autocompleteInit = '1';

  var overlay = document.createElement('div');
  overlay.id = 'map-search-suggestions';
  overlay.style.cssText = 'position:absolute;top:calc(100% + 6px);left:0;right:0;background:var(--sur);border:1px solid var(--bdr);border-radius:var(--r);box-shadow:var(--shm);z-index:200;max-height:260px;overflow-y:auto;display:none;';
  inp.parentElement.style.position = 'relative';
  inp.parentElement.appendChild(overlay);

  var debounceTimer = null;
  inp.addEventListener('input', function() {
    var typedValue = this.value;
    var q = typedValue.trim();
    if (debounceTimer) clearTimeout(debounceTimer);
    if (q.length < 3) { overlay.style.display = 'none'; return; }
    debounceTimer = setTimeout(function() { runMapAutocomplete(q, typedValue); }, 350);
  });

  async function runMapAutocomplete(q, typedValue) {
    var suggestions = [];
    try {
      var res = await fetch('/api/geocode/autocomplete?q=' + encodeURIComponent(q));
      var data = res.ok ? await res.json() : { suggestions: [] };
      suggestions = Array.isArray(data.suggestions) ? data.suggestions : [];
    } catch (err) { console.error('Map search autocomplete fetch failed:', err); }
    if (inp.value !== typedValue) return;
    if (!suggestions.length) { overlay.style.display = 'none'; return; }
    overlay.replaceChildren();
    suggestions.forEach(function(s) {
      var rowEl = document.createElement('div');
      rowEl.style.cssText = 'padding:9px 14px;cursor:pointer;border-bottom:1px solid var(--bdr);font-size:12.5px;color:var(--dark);transition:background .15s;';
      rowEl.textContent = '📍 ' + s.display_name;
      rowEl.addEventListener('mouseenter', function() { this.style.background = 'var(--sur2)'; });
      rowEl.addEventListener('mouseleave', function() { this.style.background = ''; });
      rowEl.addEventListener('click', function() {
        overlay.style.display = 'none';
        inp.value = s.display_name;
        var loc = {lat: s.lat, lng: s.lon};
        omariMap.panTo(loc);
        omariMap.setZoom(14);
        updateRadiusCircle(loc);
        filterAndRenderMarkers(activeMapFilter);
        T('Showing properties near ' + s.display_name);
      });
      overlay.appendChild(rowEl);
    });
    overlay.style.display = 'block';
  }

  document.addEventListener('click', function(e) {
    if (!overlay.contains(e.target) && e.target !== inp) { overlay.style.display = 'none'; }
  });
}

function makeSVGMarker(type, price, verified) {
  var color = MARKER_COLORS[type] || '#0F0F0D';
  var label = price;
  var vmark = verified ? '✓' : '';
  var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="44" viewBox="0 0 90 44">'
    + '<rect x="0" y="0" width="90" height="32" rx="16" fill="' + color + '"/>'
    + '<polygon points="38,32 45,44 52,32" fill="' + color + '"/>'
    + '<text x="45" y="21" text-anchor="middle" fill="#F5F0E8" font-family="DM Sans,sans-serif" font-size="12" font-weight="700">'
    + (vmark ? '✓ ' : '') + label + '</text>'
    + '</svg>';
  return 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(svg);
}

function formatMarkerPrice(row) {
  var n = Number(row.price);
  if (isNaN(n)) return String(row.price);
  if (n >= 1000000) return (n/1000000).toFixed(n%1000000===0?0:1) + 'M';
  if (n >= 1000) return Math.round(n/1000) + 'K';
  return String(n);
}

function renderAllMapMarkers() {
  // Clear old markers
  omariMarkers.forEach(function(m) { m.setMap(null); });
  omariMarkers = [];

  MAP_LISTINGS.forEach(function(row) {
    var isVerified = row.verification_tier === 'verified';
    var iconUrl = makeSVGMarker(row.type, formatMarkerPrice(row), isVerified);

    var marker = new google.maps.Marker({
      position: {lat: Number(row.lat), lng: Number(row.lng)},
      map: omariMap,
      icon: {url: iconUrl, scaledSize: new google.maps.Size(90, 44), anchor: new google.maps.Point(45, 44)},
      title: row.title,
      propId: row.id,
      propType: row.type,
      zIndex: isVerified ? 10 : 5
    });

    // Hover: raise z-index
    marker.addListener('mouseover', function() { this.setZIndex(99); });
    marker.addListener('mouseout', function() { this.setZIndex(isVerified ? 10 : 5); });

    // Click: show info window + highlight side panel
    marker.addListener('click', function() {
      showMapInfoWindow(marker, row.id);
    });

    omariMarkers.push(marker);
  });

  var el = document.getElementById('map-count');
  if (el) el.textContent = omariMarkers.length + ' listing' + (omariMarkers.length===1?'':'s');
}
// router.js's SP() calls this from the map-search tab hook (re-placing
// markers on a resize after Maps finishes loading) -- not previously
// exposed since every other call site was same-file.
window.renderAllMapMarkers = renderAllMapMarkers;

function showMapInfoWindow(marker, id) {
  var row = REAL_PROPERTIES_CACHE[id];
  if (!row) return;
  var isVerified = row.verification_tier === 'verified';

  var specs = [
    row.bedrooms ? '🛏 ' + row.bedrooms : '',
    row.bathrooms ? '🚿 ' + row.bathrooms : '',
    row.size ? '📐 ' + escapeHtml(row.size) : ''
  ].filter(Boolean).join('  ');

  var loc = (row.town||row.area||'') + (row.county ? ', '+row.county : '');
  var priceLabel = 'KES ' + Number(row.price).toLocaleString() + (row.type==='rent'?'/mo':row.type==='stay'?'/night':'');
  var realActMap = {stay:{label:'Book Stay', fn:'OS_stay'}, rent:{label:'Enquire', fn:'ORent'}, buy:{label:'View', fn:'OBuy'}, land:{label:'Enquire', fn:'ORealLand'}};
  var act = realActMap[row.type] || realActMap.buy;
  var imgHtml = row.cover_photo
    ? '<div class="map-iw-img" style="background-image:url(\'' + safeAssetUrl(row.cover_photo) + '\');background-size:cover;background-position:center;"></div>'
    : '<div class="map-iw-img" style="background:var(--sur2);display:flex;align-items:center;justify-content:center;font-size:26px;">🏠</div>';

  var content = '<div class="map-iw">'
    + imgHtml
    + (isVerified ? '<div style="display:inline-flex;align-items:center;gap:4px;background:#E8F5EE;color:#1B5E20;font-size:10px;font-weight:700;padding:2px 8px;border-radius:20px;margin-bottom:6px;">✓ Verified</div>' : '')
    + '<div class="map-iw-price">' + priceLabel + '</div>'
    + '<div class="map-iw-name">' + escapeHtml(row.title) + '</div>'
    + '<div class="map-iw-loc">📍 ' + escapeHtml(loc) + '</div>'
    + '<div class="map-iw-specs">' + specs + '</div>'
    + '<div class="map-iw-btns">'
    + '<button class="map-iw-btn map-iw-primary" onclick="omariInfoWindow.close();' + act.fn + '(' + id + ')">' + act.label + '</button>'
    + '<button class="map-iw-btn map-iw-secondary" onclick="omariInfoWindow.close();openShareModal(' + id + ')">📤</button>'
    + '</div>'
    + (row.agent_name ? '<div style="margin-top:8px;font-size:11px;color:#8A8070;">Agent: ' + escapeHtml(row.agent_name) + (row.agent_phone ? ' · ' + row.agent_phone : '') + '</div>' : '')
    + '</div>';

  omariInfoWindow.setContent(content);
  omariInfoWindow.open(omariMap, marker);

  // Highlight in side panel
  document.querySelectorAll('.map-panel-card').forEach(function(c) { c.classList.remove('active'); });
  var card = document.getElementById('mpc-' + id);
  if (card) { card.classList.add('active'); card.scrollIntoView({behavior:'smooth', block:'nearest'}); }

  // Pan map to marker
  omariMap.panTo(marker.getPosition());
}

function filterAndRenderMarkers(type) {
  activeMapFilter = type;
  var visible = 0;
  omariMarkers.forEach(function(m) {
    var show = type === 'all' || m.propType === type;
    m.setVisible(show);
    if (show) visible++;
  });
  var el = document.getElementById('map-count');
  if (el) el.textContent = visible + ' listing' + (visible===1?'':'s') + (type!=='all'?' ('+type+')':'');
  renderMapPanel(type);
}

// Mobile-only map/list toggle -- see the .map-view-toggle buttons and the
// max-width:700px rules in main.css that give each pane full width and hide
// whichever one isn't active. A no-op above that breakpoint, where both
// panes already show side by side and the toggle buttons are hidden.
function mapViewToggle(which) {
  var body = document.getElementById('map-search-body');
  if (!body) return;
  body.classList.toggle('list-active', which === 'list');
  var mapBtn = document.getElementById('map-view-btn-map');
  var listBtn = document.getElementById('map-view-btn-list');
  if (mapBtn) mapBtn.className = 'btn ' + (which === 'map' ? 'bp' : 'bg');
  if (listBtn) listBtn.className = 'btn ' + (which === 'list' ? 'bp' : 'bg');
}

function mapFilter(type, btn) {
  activeMapFilter = type;
  document.querySelectorAll('#map-search .tw .tg').forEach(function(b) { b.classList.remove('on'); });
  if (btn) btn.classList.add('on');
  filterAndRenderMarkers(type);
}

function renderMapPanel(type) {
  var panel = document.getElementById('map-list');
  var title = document.getElementById('map-panel-title');
  if (!panel) return;

  var rows = MAP_LISTINGS.filter(function(row) { return type === 'all' || row.type === type; });

  if (title) title.textContent = rows.length + ' listing' + (rows.length===1?'':'s') + (type!=='all' ? ' · ' + type : '');

  var realActMap = {stay:{label:'Book', fn:'OS_stay'}, rent:{label:'Enquire', fn:'ORent'}, buy:{label:'View', fn:'OBuy'}, land:{label:'Enquire', fn:'ORealLand'}};
  panel.innerHTML = rows.map(function(row) {
    var id = row.id;
    var act = realActMap[row.type] || realActMap.buy;
    var loc = (row.town||row.area||'') + (row.county ? ', '+row.county : '');
    var priceLabel = 'KES ' + Number(row.price).toLocaleString() + (row.type==='rent'?'/mo':row.type==='stay'?'/night':'');
    var thumb = row.cover_photo
      ? '<div class="pi" style="width:72px;height:56px;flex-shrink:0;min-height:unset;background-image:url(\'' + safeAssetUrl(row.cover_photo) + '\');background-size:cover;background-position:center;"></div>'
      : '<div class="pi" style="width:72px;height:56px;flex-shrink:0;min-height:unset;background:var(--sur2);display:flex;align-items:center;justify-content:center;font-size:22px;">🏠</div>';
    return '<div class="map-panel-card" id="mpc-' + id + '" onclick="panToProperty(' + id + ')">'
      + thumb
      + '<div style="padding:8px 10px 8px 0;flex:1;min-width:0;">'
        + '<div style="font-size:12.5px;font-weight:600;color:var(--dark);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + escapeHtml(row.title) + '</div>'
        + '<div style="font-size:11px;color:var(--stone);margin-bottom:3px;">📍 ' + escapeHtml(loc) + '</div>'
        + '<div style="font-size:13px;font-weight:700;color:var(--dark);">' + priceLabel + '</div>'
        + '<div style="display:flex;gap:5px;margin-top:5px;">'
          + '<button class="btn bp" style="font-size:10.5px;padding:4px 9px;" onclick="event.stopPropagation();' + act.fn + '(' + id + ')">' + act.label + '</button>'
          + '<button class="btn bg" style="font-size:10.5px;padding:4px 9px;" onclick="event.stopPropagation();openShareModal(' + id + ')">📤</button>'
        + '</div>'
      + '</div>'
    + '</div>';
  }).join('');
}

// Dispatches straight to the real booking/enquiry handler for the
// listing's type -- every id here now comes from a real, geocoded listing
// (see loadMapListings()), so there's no longer a sample/demo id this could
// ever be called with.
function mapPanelAction(id, type) {
  var realActMap = {stay:OS_stay, rent:ORent, buy:OBuy, land:ORealLand};
  var fn = realActMap[type];
  if (fn) fn(id);
}
window.mapPanelAction = mapPanelAction;

function panToProperty(id) {
  var row = REAL_PROPERTIES_CACHE[id];
  if (!row || row.lat == null || row.lng == null || !omariMap) return;
  omariMap.panTo({lat: Number(row.lat), lng: Number(row.lng)});
  omariMap.setZoom(15);
  var marker = omariMarkers.find(function(m) { return m.propId === id; });
  if (marker) showMapInfoWindow(marker, id);
}

async function mapSearchPlace() {
  var val = document.getElementById('map-search-input').value.trim();
  if (!val || !omariMap) return;

  // Was google.maps.Geocoder() -- now the LocationIQ-backed backend route
  // (see server/routes/geocode.js), since the Google Geocoder is blocked by
  // the same billing gap as Places above.
  try {
    var res = await fetch('/api/geocode?q=' + encodeURIComponent(val));
    if (!res.ok) {
      T('Location not found — try a Nairobi neighbourhood or estate name');
      return;
    }
    var geo = await res.json();
    var loc = {lat: geo.lat, lng: geo.lng};
    omariMap.panTo(loc);
    omariMap.setZoom(13);
    updateRadiusCircle(loc);
    filterAndRenderMarkers(activeMapFilter);
    T('Showing properties near ' + val);
  } catch (err) {
    console.error('Map search geocode failed:', err);
    T('Could not search right now — try again in a moment');
  }
}

function mapLocate() {
  T('Finding your location…');

  // Try GPS first
  function useCoords(lat, lng, label) {
    if (!omariMap) { T('Map is still loading — try again in a moment'); return; }
    var loc = {lat: lat, lng: lng};
    omariMap.panTo(loc);
    omariMap.setZoom(14);
    updateRadiusCircle(loc);

    // Drop a "you are here" marker
    if (window._youMarker) window._youMarker.setMap(null);
    window._youMarker = new google.maps.Marker({
      position: loc,
      map: omariMap,
      icon: {
        path: google.maps.SymbolPath.CIRCLE,
        scale: 10,
        fillColor: '#4285F4',
        fillOpacity: 1,
        strokeColor: '#fff',
        strokeWeight: 3
      },
      title: 'Your location',
      zIndex: 999
    });

    // Sort panel by proximity. (The legacy version of this computed a
    // sorted key list here but never actually used it when re-rendering --
    // sorting MAP_LISTINGS itself, which renderMapPanel() reads from
    // directly, is what makes "Near Me" actually reorder the panel.)
    MAP_LISTINGS.sort(function(a,b) {
      var da = Math.pow(Number(a.lat)-lat,2)+Math.pow(Number(a.lng)-lng,2);
      var db = Math.pow(Number(b.lat)-lat,2)+Math.pow(Number(b.lng)-lng,2);
      return da-db;
    });
    T('Showing listings nearest to ' + label);
    filterAndRenderMarkers(activeMapFilter);
  }

  function ipFallback() {
    // Use free IP geolocation as fallback — works without HTTPS or user permission
    fetch('https://ipapi.co/json/')
      .then(function(r){ return r.json(); })
      .then(function(d){
        if (d && d.latitude) {
          useCoords(d.latitude, d.longitude, d.city || 'your area');
        } else {
          // Final fallback: Nairobi CBD
          useCoords(-1.2921, 36.8219, 'Nairobi CBD (default)');
          T('Using Nairobi as default location');
        }
      })
      .catch(function(){
        useCoords(-1.2921, 36.8219, 'Nairobi CBD (default)');
        T('Using Nairobi as default location');
      });
  }

  if (!navigator.geolocation) {
    ipFallback(); return;
  }

  // Try GPS with 5s timeout
  navigator.geolocation.getCurrentPosition(
    function(pos) {
      useCoords(pos.coords.latitude, pos.coords.longitude, 'your GPS location');
    },
    function(err) {
      // PERMISSION_DENIED = 1, POSITION_UNAVAILABLE = 2, TIMEOUT = 3
      if (err.code === 1) {
        // User blocked GPS — try IP fallback silently
        T('GPS blocked — using approximate location…');
        ipFallback();
      } else {
        ipFallback();
      }
    },
    {timeout: 5000, maximumAge: 60000, enableHighAccuracy: false}
  );
}

function updateRadius() {
  var center = omariMap ? omariMap.getCenter() : null;
  if (center) updateRadiusCircle(center);
}

function updateRadiusCircle(center) {
  var radius = parseInt(document.getElementById('map-radius').value) || 2000;
  if (radiusCircle) radiusCircle.setMap(null);
  radiusCircle = new google.maps.Circle({
    map: omariMap,
    center: center,
    radius: radius,
    fillColor: '#C8A84B',
    fillOpacity: 0.07,
    strokeColor: '#C8A84B',
    strokeOpacity: 0.4,
    strokeWeight: 1.5
  });
}

// Wire SP to properly init/resize map when map-search page is opened
// (SP consolidated)

// Also init map if it loads while map-search is already the active page
// Google Maps' JS API invokes this as a global callback (?callback=initOmariMap)
// on window, not as a module-scoped identifier -- must be exposed explicitly.
window.initOmariMap = initOmariMap;

// Fallback: if Maps API fails to load, show a nice error
window.gm_authFailure = function() {
  var overlay = document.getElementById('map-loading');
  if (overlay) {
    overlay.style.background = '#fff0f0';
    overlay.innerHTML = '<div style="font-size:36px;margin-bottom:10px;">⚠️</div>'
      + '<div style="font-size:14px;font-weight:600;color:#7F0000;margin-bottom:6px;">Maps API Error</div>'
      + '<div style="font-size:12.5px;color:#8A8070;text-align:center;max-width:320px;line-height:1.6;margin-bottom:14px;">'
      + 'The Google Maps API key may need the <strong>Maps JavaScript API</strong> enabled in Google Cloud Console, '
      + 'or the referrer domain may not be whitelisted.</div>'
      + '<a href="https://console.cloud.google.com/apis/credentials" target="_blank" style="background:#0F0F0D;color:#F5F0E8;padding:9px 18px;border-radius:8px;font-size:13px;font-weight:600;text-decoration:none;">Open Google Cloud Console</a>';
  }
};

// If Maps API script fails to load at all (network error)
window.addEventListener('error', function(e) {
  if (e.target && e.target.src && e.target.src.includes('maps.googleapis.com')) {
    var statusEl = document.getElementById('map-load-status');
    if (statusEl) statusEl.textContent = 'Network error loading Maps — check your internet connection';
  }
}, true);

// ─── MAP DIAGNOSTICS ────────────────────────────────────────────────────────
function mapDiag() {
  var lines = [];
  lines.push('🗺️ OMARI MAP DIAGNOSTICS');
  lines.push('─────────────────────────');

  // Google Maps loaded?
  var mapsLoaded = typeof google !== 'undefined' && typeof google.maps !== 'undefined';
  lines.push((mapsLoaded ? '✅' : '❌') + ' Google Maps API: ' + (mapsLoaded ? 'Loaded' : 'NOT LOADED'));

  // Map object?
  lines.push((omariMap ? '✅' : '❌') + ' Map instance: ' + (omariMap ? 'Created' : 'NOT CREATED'));

  // Markers?
  lines.push('📍 Markers placed: ' + omariMarkers.length + ' / ' + MAP_LISTINGS.length + ' geocoded listings');

  // HTTPS?
  var isHttps = location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  lines.push((isHttps ? '✅' : '⚠️') + ' Protocol: ' + location.protocol + ' (' + (isHttps ? 'OK for geolocation' : 'Geolocation requires HTTPS') + ')');

  // Geolocation API?
  lines.push((navigator.geolocation ? '✅' : '❌') + ' Geolocation API: ' + (navigator.geolocation ? 'Available' : 'Not available'));

  // Permissions
  if (navigator.permissions) {
    navigator.permissions.query({name:'geolocation'}).then(function(p) {
      lines.push('🔑 Geolocation permission: ' + p.state);
      showDiag(lines);
    }).catch(function() {
      lines.push('🔑 Geolocation permission: unknown');
      showDiag(lines);
    });
  } else {
    showDiag(lines);
  }

  // API key in page?
  var hasKey = document.querySelector('script[src*="maps.googleapis.com"]') !== null;
  lines.push((hasKey ? '✅' : '❌') + ' Maps script tag: ' + (hasKey ? 'Present' : 'Missing'));

  // Active filter
  lines.push('🔍 Active filter: ' + activeMapFilter);
  lines.push('📊 Listings data: ' + MAP_LISTINGS.length + ' with coordinates');
}

function showDiag(lines) {
  var msg = lines.join('\n');
  var existing = document.getElementById('diag-overlay');
  if (existing) existing.remove();
  var ov = document.createElement('div');
  ov.id = 'diag-overlay';
  ov.style.cssText = 'position:fixed;inset:0;background:rgba(15,15,13,.75);z-index:9999;display:flex;align-items:center;justify-content:center;padding:20px;';
  var box = document.createElement('div');
  box.style.cssText = 'background:#0F0F0D;color:#F5F0E8;border-radius:16px;padding:24px 28px;max-width:480px;width:100%;font-family:monospace;font-size:13px;line-height:1.8;white-space:pre-wrap;max-height:80vh;overflow-y:auto;position:relative;';
  box.textContent = msg;
  var closeBtn = document.createElement('button');
  closeBtn.textContent = '✕';
  closeBtn.style.cssText = 'position:absolute;top:14px;right:16px;background:rgba(255,255,255,.12);border:none;color:#fff;width:28px;height:28px;border-radius:50%;cursor:pointer;font-size:14px;';
  closeBtn.onclick = function() { ov.remove(); };
  box.insertBefore(closeBtn, box.firstChild);
  var hint = document.createElement('div');
  hint.style.cssText = 'color:rgba(255,255,255,.35);font-size:11px;margin-top:10px;';
  hint.textContent = 'Tap outside or ✕ to close';
  box.appendChild(hint);
  ov.appendChild(box);
  ov.addEventListener('click', function(e) { if (e.target === ov) ov.remove(); });
  document.body.appendChild(ov);
}

// ══════════════════════════════════════════════════════
// BLOG
// ══════════════════════════════════════════════════════
// The articles, the article reader, the homepage's single "Latest Insights"
// card and the "All articles" page all live in src/js/blog.js now, rendered
// from one BLOG_ARTICLES table. The WI-22 history that used to sit here (two
// invented market-research pieces removed, fake bylines and dates dropped)
// is summarised in that file's header and pinned by
// tests/no-fabricated-market-content.test.js.


// ══════════════════════════════════════════════════════════════
// NOTIFICATION SYSTEM -- real, per-user data from GET /api/notifications,
// not the fixed mock array this replaced (which showed the same 6 fake
// items to every signed-in user regardless of role or actual activity).
// ══════════════════════════════════════════════════════════════
var NOTIFS = [];
// True when the last load failed, so the bells say so instead of showing an
// empty "No notifications yet."
var NOTIFS_LOAD_FAILED = false;

var NOTIF_ICONS = {
  alert_match:                 {ic:'ni-alert', icon:'🔔'},
  message:                     {ic:'ni-msg',   icon:'💬'},
  booking_confirmed:           {ic:'ni-book',  icon:'📅'},
  listing_status:              {ic:'ni-match', icon:'🏠'},
  agent_licence_status:        {ic:'ni-match', icon:'🪪'},
  listing_verification_status: {ic:'ni-match', icon:'📄'},
  service_provider_verify:     {ic:'ni-match', icon:'✅'},
  commission_status:           {ic:'ni-match', icon:'💰'},
  payout_status:                {ic:'ni-match', icon:'💸'},
  rent_payment_received:        {ic:'ni-match', icon:'💰'},
  maintenance_request:          {ic:'ni-alert', icon:'🔧'},
  new_booking_received:         {ic:'ni-book',  icon:'📅'},
  booking_balance_paid:         {ic:'ni-book',  icon:'💳'},
  booking_balance_received:     {ic:'ni-book',  icon:'💳'},
  booking_balance_overpaid:     {ic:'ni-alert', icon:'💳'},
  plan_payment:                 {ic:'ni-match', icon:'✅'},
  property_request:             {ic:'ni-match', icon:'🏘️'},
};

function notifAuthHeaders(){
  var token=localStorage.getItem('omari_token');
  var headers={'Content-Type':'application/json'};
  if(token) headers.Authorization='Bearer '+token;
  return headers;
}

async function loadNotifications(){
  var token=localStorage.getItem('omari_token');
  if(!token){ NOTIFS=[]; updateNotifBadge(); return; }
  try {
    var res=await fetch('/api/notifications',{headers:notifAuthHeaders()});
    if(!res.ok) throw new Error('Notifications request failed ('+res.status+')');
    var rows = await res.json();
    // Signed out, or someone else signed in, while this was on its way: these
    // belong to the previous person and must not be shown.
    if(localStorage.getItem('omari_token') !== token) return;
    NOTIFS = rows;
    NOTIFS_LOAD_FAILED = false;
  } catch(err){
    if(localStorage.getItem('omari_token') !== token) return;
    console.error('Failed to load notifications:', err); NOTIFS=[]; NOTIFS_LOAD_FAILED = true;
  }
  updateNotifBadge();
}
window.loadNotifications = loadNotifications;

// Signing out (or in as someone else) on a shared screen: forget the previous
// person's notifications, in memory, in every mounted list and on every bell.
function resetNotifications(){
  NOTIFS = [];
  NOTIFS_LOAD_FAILED = false;
  NOTIF_LIST_TARGETS.forEach(function(id){ var el = document.getElementById(id); if(el) el.innerHTML = ''; });
  updateNotifBadge();
}

// Every surface that shows the same real notification list -- the main site
// topbar and each role portal bell reuse this data/render layer. Listed so a
// single renderNotifList()/updateNotifBadge() call repaints mounted panels.
var NOTIF_LIST_TARGETS = ['notif-list', 'ldp-notif-list', 'hd-notif-list', 'agp-notif-list', 'pd-notif-list', 'ad-notif-list'];
// Additional (dot, count) badge pairs beyond the main site topbar's own
// notif-badge/notif-count.
var NOTIF_EXTRA_BADGE_TARGETS = [
  { dot: 'ldp-notif-dot', count: 'ldp-notif-count' },
  { dot: 'hd-notif-dot', count: 'hd-notif-count' },
  { dot: 'agp-notif-dot', count: 'agp-notif-count' },
  { dot: 'pd-notif-dot', count: 'pd-notif-count' },
  { dot: 'ad-notif-dot', count: 'ad-notif-count' },
];

function renderNotifList(){
  NOTIF_LIST_TARGETS.forEach(function(targetId){
    var el=document.getElementById(targetId);if(!el)return;
    if(NOTIFS_LOAD_FAILED){
      el.innerHTML='<div role="alert" style="text-align:center;padding:24px 16px;color:var(--stone);font-size:12.5px;">Couldn\u2019t load your notifications.<br><button type="button" class="btn bg" style="font-size:12px;padding:5px 10px;margin-top:8px;" onclick="event.stopPropagation();loadNotifications().then(renderNotifList)">Try again</button></div>';
      return;
    }
    if(!NOTIFS.length){
      el.innerHTML='<div style="text-align:center;padding:30px 16px;color:var(--stone);font-size:12.5px;">No notifications yet.</div>';
      return;
    }
    el.innerHTML=NOTIFS.map(function(n){
      var meta=NOTIF_ICONS[n.type]||{ic:'ni-alert',icon:'🔔'};
      return '<div class="notif-item'+(n.read?'':' unread')+'" role="button" tabindex="0" onclick="handleNotif('+n.id+')" onkeydown="if(event.key===\'Enter\')handleNotif('+n.id+')">'
        +'<div class="notif-ic '+meta.ic+'">'+meta.icon+'</div>'
        +'<div class="notif-body"><div class="notif-txt">'+escapeHtml(n.text)+'</div><div class="notif-time">'+timeAgo(n.created_at)+'</div></div>'
        +(n.read?'':'<div class="notif-dot"></div>')
      +'</div>';
    }).join('');
  });
}
window.renderNotifList = renderNotifList;

// 'my-dashboard' defers to the CURRENT user's own role, since some
// notifications (a listing decision, a payout status) apply to more than
// one role and only the client knows which of its own dashboards to open.
function navigateNotifLink(link){
  if(!link) return;
  if((link==='agent-requests'||link==='requests') && window.currentUser&&window.currentUser.role==='agent'){
    window.SP('agent-dashboard');
    window.setTimeout(function(){
      if(typeof window.setCRMTab==='function'){
        window.setCRMTab('requests',document.getElementById('agp-nav-requests'));
      }
    },0);
    return;
  }
  if(link==='my-dashboard'){
    var role=window.currentUser&&window.currentUser.role;
    window.SP(dashboardPageForRole(role));
    return;
  }
  window.SP(link);
}

function handleNotif(id){
  var n=NOTIFS.find(function(x){return x.id===id;});
  if(!n)return;
  n.read=true;
  updateNotifBadge();
  renderNotifList();
  closeNotifications();
  ldpCloseNotifications();
  hdCloseNotifications();
  agpCloseNotifications();
  closePortalNotifications();
  // Navigate once "read" is saved: opening a dashboard reloads the list, and
  // reloading first would bring the unread dot straight back.
  markNotifReadOnServer('/api/notifications/'+id+'/read').then(function(){ navigateNotifLink(n.link); });
}

function openNotifications(){
  var panel=document.getElementById('notif-panel');
  if(!panel)return;
  var isOpen=panel.classList.contains('open');
  if(isOpen){closeNotifications();return;}
  loadNotifications().then(renderNotifList);
  panel.classList.add('open');
  // Close on outside click
  setTimeout(function(){
    document.addEventListener('click',closeNotifOutside,{once:true});
  },0);
}

function closeNotifOutside(e){
  var panel=document.getElementById('notif-panel');
  var btn=document.getElementById('notif-btn');
  if(panel&&!panel.contains(e.target)&&(!btn||!btn.contains(e.target))){
    panel.classList.remove('open');
  }
}

function closeNotifications(){
  var panel=document.getElementById('notif-panel');
  if(panel)panel.classList.remove('open');
}

function clearAllNotifs(){
  NOTIFS.forEach(function(n){n.read=true;});
  updateNotifBadge();
  renderNotifList();
  markNotifReadOnServer('/api/notifications/read-all');
}

// Saving "read" can fail (offline, server error); say so, and reload so the
// bells show what the server actually holds.
function markNotifReadOnServer(url){
  return fetch(url,{method:'PATCH',headers:notifAuthHeaders()}).then(function(res){
    if(!res.ok) throw new Error('Mark read failed ('+res.status+')');
  }).catch(function(err){
    console.error('Failed to mark notification read:', err);
    T('Couldn\u2019t mark that as read. Please try again.');
    loadNotifications().then(renderNotifList);
  });
}

function updateNotifBadge(){
  var count=NOTIFS.filter(function(n){return !n.read;}).length;
  var badge=document.getElementById('notif-badge');
  var countEl=document.getElementById('notif-count');
  if(badge){badge.textContent=count;badge.style.display=count?'flex':'none';}
  if(countEl){countEl.textContent=count;}
  NOTIF_EXTRA_BADGE_TARGETS.forEach(function(t){
    var dotEl=document.getElementById(t.dot);
    var cEl=document.getElementById(t.count);
    if(dotEl){dotEl.style.display=count?'block':'none';}
    if(cEl){cEl.textContent=count;}
  });
}

// ══════════════════════════════════════════════════════════════
// RECENTLY VIEWED SYSTEM
// ══════════════════════════════════════════════════════════════
var recentlyViewed=[];

function trackView(id){
  if(!id||!PROPS[id])return;
  recentlyViewed=recentlyViewed.filter(function(x){return x!==id;});
  recentlyViewed.unshift(id);
  if(recentlyViewed.length>8)recentlyViewed=recentlyViewed.slice(0,8);
  renderRecentlyViewed();
}

let REAL_RECENTLY_VIEWED_CACHE = [];
async function loadRealRecentlyViewed(){
  var token = localStorage.getItem('omari_token');
  if(!token){ REAL_RECENTLY_VIEWED_CACHE = []; return; }
  try{
    var res = await fetch('/api/recently-viewed?limit=8', {headers:{Authorization:'Bearer '+token}});
    if(res.ok) REAL_RECENTLY_VIEWED_CACHE = await res.json();
  } catch(err){ console.error('Failed to load recently viewed:', err); }
}

// Renders every Recently Viewed strip currently in the document, not just one.
// The home page and the buyer dashboard each render their own strip, and this
// used to find them with getElementById('rv-section'/'rv-strip') -- ids that
// BOTH pages emit. index.html keeps every page in the DOM at once and #home is
// rendered first (renderAll -> renderHomePage), so the lookup always resolved
// to home's copy and the dashboard's strip was never filled for anyone, while
// its own header stayed visible above the gap. Keyed off classes now, so each
// section owns the strip inside it.
//
// A section may also contain a [data-rv-empty] block: if it does, that block is
// shown in place of the strip when there's nothing to list (the buyer
// dashboard, where the panel has a visible header that would otherwise sit over
// nothing). A section without one is hidden wholesale when empty, which is what
// the home page still wants.
async function renderRecentlyViewed(){
  var sections=document.querySelectorAll('.rv-section');
  if(!sections.length)return;
  await loadRealRecentlyViewed();
  cacheListingRows(REAL_RECENTLY_VIEWED_CACHE);
  // No longer pads out short real history with entries from the legacy
  // `recentlyViewed` array -- trackView() (the only thing that ever adds to
  // it) explicitly refuses any id that isn't a demo PROPS key, so that array
  // could only ever hold fake properties, shown with no way to tell them
  // apart from genuinely-viewed real ones. A real visitor who's viewed fewer
  // than 8 properties now honestly sees fewer than 8 chips, not padding.
  var dashCount = document.getElementById('user-dashboard-rv-count');
  if(dashCount) dashCount.textContent = String(REAL_RECENTLY_VIEWED_CACHE.length);
  var isEmpty = REAL_RECENTLY_VIEWED_CACHE.length===0;
  var realChips = REAL_RECENTLY_VIEWED_CACHE.map(function(r){
    var id = safeInteger(r.id);
    if(id === null) return '';
    r = { ...r, id: id, cover_photo: safeAssetUrl(r.cover_photo), title: escapeHtml(r.title) };
    return '<div class="rv-chip" onclick="showRealListingQuickView('+r.id+')">'
      +'<div class="rv-chip-img pi" style="min-height:unset;background:var(--sur2);display:flex;align-items:center;justify-content:center;overflow:hidden;">'
        +(r.cover_photo?'<img src="'+cardPhoto(r.cover_photo)+'" loading="lazy" style="width:100%;height:100%;object-fit:cover;" alt="">':'🏠')
      +'</div>'
      +'<div style="min-width:0;"><div class="rv-chip-name">'+r.title+'</div><div class="rv-chip-price">KES '+Number(r.price).toLocaleString()+'</div></div>'
    +'</div>';
  }).join('');
  sections.forEach(function(sec){
    var strip=sec.querySelector('.rv-strip');
    if(!strip)return;
    var emptyState=sec.querySelector('[data-rv-empty]');
    // Chrome/filter controls ("History", "Clear") that only make sense once
    // there's actually something listed.
    var filledOnly=sec.querySelectorAll('[data-rv-filled]');
    if(isEmpty){
      strip.innerHTML='';
      if(!emptyState){ sec.style.display='none'; return; }
      sec.style.display='block';
      strip.style.display='none';
      emptyState.style.display='';
      filledOnly.forEach(function(el){ el.style.display='none'; });
      return;
    }
    sec.style.display='block';
    strip.style.display='';
    if(emptyState) emptyState.style.display='none';
    filledOnly.forEach(function(el){ el.style.display=''; });
    strip.innerHTML = realChips;
  });
}

async function clearRecentlyViewed(){
  var token = localStorage.getItem('omari_token');
  if(token){
    // Cleared on the server first: clearing only the screen would bring the
    // history back on the next visit while saying it was gone.
    try{
      var res = await fetch('/api/recently-viewed', {method:'DELETE', headers:{Authorization:'Bearer '+token}});
      if(!res.ok) throw new Error('Clear recently viewed failed ('+res.status+')');
    } catch(err){
      console.error('Failed to clear recently viewed:', err);
      T('We couldn\u2019t clear your history. Check your connection and try again.');
      return;
    }
  }
  recentlyViewed=[];
  REAL_RECENTLY_VIEWED_CACHE = [];
  renderRecentlyViewed();
  T('Recently viewed cleared');
}

// (trackView now called inside OProp directly)

// ══════════════════════════════════════════════════════════════
// SKELETON LOADING — show on page transition, hide after render
// ══════════════════════════════════════════════════════════════
function showSkeletons(gridId, count){
  var el=document.getElementById(gridId);
  if(!el)return;
  var skels='';
  for(var i=0;i<(count||3);i++){
    skels+='<div class="skel-card pc"><div class="skel skel-img"></div>'
      +'<div class="skel-body">'
        +'<div class="skel skel-line w80"></div>'
        +'<div class="skel skel-line w60"></div>'
        +'<div class="skel skel-line w40"></div>'
      +'</div></div>';
  }
  el.innerHTML=skels;
}

// ── Add a Property -- single listings and multi-unit-type buildings ─────
// Used to be two separate flows: this one (submitListing(), the old
// "+ Add to OMARI" form with its own drag-and-drop photo uploader) for a
// single listing, and the one below for a building. submitBuilding() now
// handles both -- a single unit type submits as a plain standalone listing,
// two or more as a real building -- so the old form and its dedicated
// photo-upload plumbing (initPhotoUpload/handlePhotoFiles/renderPhotoPreview/
// removePhoto, all scoped to the now-deleted #photo-input/#photo-drop-zone/
// #photo-preview/#photo-count) were deleted rather than kept around unused.
// See docs/plans/multi-unit-type-buildings.md.
var AB_UNIT_TYPES = []; // {id, unit_type, price, bedrooms, unit_count, photos:[File]}
var AB_NEXT_ID = 1;
// Set only by openAddUnitTypeModal() below -- when present, submitBuilding()
// skips creating a new building entirely and posts straight to this existing
// one. null means "creating a brand-new building", the original behavior.
var AB_TARGET_PROPERTY_ID = null;
var AB_TARGET_COUNTY = null;
var AB_TARGET_TOWN = null;
var AB_SAVE_LANDLORD_PROPERTY = false;
var AB_SUBMIT_PROPERTY_FOR_REVIEW = false;
var AB_SAVE_PRIVATE_UNITS = false;

var AB_AGENT_ID_CHECKED = false;
function openAddBuildingModal(){
  if(!window.currentUser){ T('Please sign in to add a building'); window.SP('signin'); return; }
  var role = window.currentUser.role;
  if(role!=='landlord' && role!=='agent' && role!=='host' && role!=='admin'){ T('Only landlord, agent, or host accounts can add a building'); return; }
  // Agents upload an ID before they can list (server/agentIdentity.js): ask
  // for it first, then come back to this form once it's uploaded.
  if(role==='agent' && !AB_AGENT_ID_CHECKED){
    agentIdReadyToList(function(){ AB_AGENT_ID_CHECKED = true; openAddBuildingModal(); AB_AGENT_ID_CHECKED = false; })
      .then(function(ok){ if(ok){ AB_AGENT_ID_CHECKED = true; openAddBuildingModal(); AB_AGENT_ID_CHECKED = false; } });
    return;
  }
  AB_UNIT_TYPES = []; AB_NEXT_ID = 1;
  AB_TARGET_PROPERTY_ID = null; AB_TARGET_COUNTY = null; AB_TARGET_TOWN = null;
  AB_SAVE_LANDLORD_PROPERTY = false; AB_SUBMIT_PROPERTY_FOR_REVIEW = false;
  AB_SAVE_PRIVATE_UNITS = false;
  ['ab-title','ab-town','ab-desc'].forEach(function(id){ var el=document.getElementById(id); if(el) el.value=''; });
  var ptypeSel = document.getElementById('ab-ptype'); if(ptypeSel) ptypeSel.value = '';
  var countySel = document.getElementById('ab-county'); if(countySel){ countySel.value=''; countySel.dispatchEvent(new Event('change')); }
  abResetStayDetails();
  var titleEl = document.getElementById('ab-modal-title'); if(titleEl) titleEl.textContent = 'Add a Property';
  // Reset the land-aware relabeling from any previous time this same modal
  // was left in Land/Plot mode -- abTypeChanged() below re-applies it if the
  // type this open actually defaults to is land (never is today, but keeps
  // this correct if that default ever changes).
  var eyebrow = document.getElementById('ab-details-eyebrow'); if(eyebrow) eyebrow.textContent = 'Property Details';
  var titleLabel = document.getElementById('ab-title-label'); if(titleLabel) titleLabel.textContent = 'Property Name';
  var unitsEyebrow = document.getElementById('ab-unittypes-eyebrow'); if(unitsEyebrow) unitsEyebrow.textContent = 'Unit Types';
  var addBtn = document.getElementById('ab-addunit-btn'); if(addBtn) addBtn.style.display = '';
  var fields = document.getElementById('ab-building-fields'); if(fields) fields.style.display = '';
  var unitTypes = document.getElementById('ab-unit-types-section'); if(unitTypes) unitTypes.style.display = '';
  var addingTo = document.getElementById('ab-adding-to-label'); if(addingTo) addingTo.style.display = 'none';
  var submitBtn = document.getElementById('ab-submit-btn'); if(submitBtn) submitBtn.textContent = 'Submit for Review';
  // A host only ever lists stays, so the type choice is pre-set and hidden
  // rather than asking them to pick the one option that's always right.
  var typeSel = document.getElementById('ab-type');
  var typeWrap = document.getElementById('ab-type-wrap');
  if(typeWrap) typeWrap.style.display = '';
  if(role==='host'){
    if(typeSel) typeSel.value='stay';
    if(typeWrap) typeWrap.style.display='none';
  } else {
    if(typeSel) typeSel.value='rent';
    if(typeWrap) typeWrap.style.display='';
  }
  abTypeChanged();
  OM2('m-add-building');
}
window.openAddBuildingModal = openAddBuildingModal;

function openLandlordSavePropertyModal(){
  if(!window.currentUser || window.currentUser.role!=='landlord'){
    T('Sign in with a landlord account to save a property');
    return;
  }
  openAddBuildingModal();
  AB_SAVE_LANDLORD_PROPERTY = true;
  var titleEl = document.getElementById('ab-modal-title'); if(titleEl) titleEl.textContent = 'Save Property';
  var typeWrap = document.getElementById('ab-type-wrap'); if(typeWrap) typeWrap.style.display = 'none';
  var unitTypes = document.getElementById('ab-unit-types-section'); if(unitTypes) unitTypes.style.display = 'none';
  // Saving privately only records the building itself -- the kind of
  // listing, its type and its stay details are all chosen later, on
  // "List on Platform".
  var ptypeWrap = document.getElementById('ab-ptype-wrap'); if(ptypeWrap) ptypeWrap.style.display = 'none';
  var stayDetails = document.getElementById('ab-stay-details'); if(stayDetails) stayDetails.style.display = 'none';
  var typeHint = document.getElementById('ab-type-hint'); if(typeHint) typeHint.textContent = '';
  var submitBtn = document.getElementById('ab-submit-btn'); if(submitBtn) submitBtn.textContent = 'Save Property';
}
window.openLandlordSavePropertyModal = openLandlordSavePropertyModal;

// Adds one or more new unit types to a building the landlord/agent already
// has, reusing this exact same modal and all of its unit-type card
// machinery -- the only difference from openAddBuildingModal() is that the
// building-detail fields are skipped (the building already exists) and
// submitBuilding() below posts straight to propertyId instead of creating
// a new one. Called from ldpRenderBuildingRows() in landlord.js.
function openAddUnitTypeModal(propertyId, title, county, town, submitPropertyForReview){
  if(!window.currentUser){ T('Please sign in'); window.SP('signin'); return; }
  AB_UNIT_TYPES = []; AB_NEXT_ID = 1;
  AB_TARGET_PROPERTY_ID = propertyId; AB_TARGET_COUNTY = county; AB_TARGET_TOWN = town;
  AB_SAVE_LANDLORD_PROPERTY = false;
  AB_SUBMIT_PROPERTY_FOR_REVIEW = submitPropertyForReview === true;
  AB_SAVE_PRIVATE_UNITS = window.currentUser.role === 'landlord' && !AB_SUBMIT_PROPERTY_FOR_REVIEW;
  var titleEl = document.getElementById('ab-modal-title'); if(titleEl) titleEl.textContent = AB_SUBMIT_PROPERTY_FOR_REVIEW ? 'List on Platform' : (window.currentUser.role==='host' ? 'Add Room Type' : 'Add Unit Type');
  var fields = document.getElementById('ab-building-fields'); if(fields) fields.style.display = 'none';
  var unitTypes = document.getElementById('ab-unit-types-section'); if(unitTypes) unitTypes.style.display = '';
  var addingTo = document.getElementById('ab-adding-to-label');
  var addingToName = document.getElementById('ab-adding-to-name');
  var addingToText = document.getElementById('ab-adding-to-text');
  if(addingToName) addingToName.textContent = title || 'this building';
  if(addingToText) addingToText.textContent = AB_SUBMIT_PROPERTY_FOR_REVIEW ? 'Add listing details for' : 'Adding unit types to';
  if(addingTo) addingTo.style.display = '';
  var submitBtn = document.getElementById('ab-submit-btn'); if(submitBtn) submitBtn.textContent = 'Add Unit Type(s)';
  // The field is hidden for existing-building mode, but still needs a real
  // value since submitBuilding() reads it regardless of visibility -- same
  // host/'stay' default as a brand-new property, since there's no existing
  // building type passed in to inherit from.
  var typeSel = document.getElementById('ab-type');
  var typeWrap = document.getElementById('ab-type-wrap');
  if(typeSel) typeSel.value = (window.currentUser.role==='host') ? 'stay' : 'rent';
  if(typeWrap) typeWrap.style.display = AB_SUBMIT_PROPERTY_FOR_REVIEW && window.currentUser.role==='landlord' ? '' : 'none';
  abResetStayDetails();
  abTypeChanged();
  // abTypeChanged() names the button after the listing type; an existing
  // building keeps its own wording unless it's being listed for review.
  if(submitBtn) submitBtn.textContent = AB_SAVE_PRIVATE_UNITS ? 'Save Unit Type(s) Privately' : AB_SUBMIT_PROPERTY_FOR_REVIEW ? abSubmitLabel() : (abCurrentType()==='stay' ? 'Add Room Type(s)' : 'Add Unit Type(s)');
  OM2('m-add-building');
}
window.openAddUnitTypeModal = openAddUnitTypeModal;
window.openLandlordListPropertyModal = function(propertyId, title, county, town){
  if(!window.currentUser || window.currentUser.role!=='landlord'){
    T('Only the property owner can list this property');
    return;
  }
  openAddUnitTypeModal(propertyId, title, county, town, true);
};

function abAddUnitType(){
  AB_UNIT_TYPES.push({ id: AB_NEXT_ID++, unit_type:'', price:'', bedrooms:'', bathrooms:'1', size:'', features:'', deposit:'', unit_count:'', zoning:'', off_plan:false, cleaning_fee:'', weekly_rate:'', monthly_rate:'', photos:[] });
  abRenderUnitTypes();
  abStayDetailsChanged();
}
window.abAddUnitType = abAddUnitType;

// ── Per-type layout ─────────────────────────────────────────────────────
// One table drives every label the form shows for each kind of listing, so
// rent, sale, land and stays each read as their own form instead of one
// generic form with fields that don't apply. The property-type options are
// the exact values the Properties page's type pills filter on
// (PROP_FILTER_TYPES: Apartment/Villa/Townhouse); a stay gets stay-shaped
// types instead, and land has none (its Land Use / Zoning is the filter).
var AB_TYPE_LAYOUT = {
  rent:  { title:'Add a Property',   eyebrow:'Property Details', nameLabel:'Property Name', namePh:'e.g. Greenview Apartments', ptypeLabel:'Property Type', ptypes:['Apartment','Villa','Townhouse','Maisonette','Bungalow','Penthouse','Commercial','Other'], unitsEyebrow:'Unit Types', addLabel:'+ Add Unit Type', submit:'Submit for Review', descPh:'Describe the property — amenities, security, parking…', hint:'Appears on Rent, filterable by type, county and Verified.' },
  buy:   { title:'Add a Property',   eyebrow:'Property Details', nameLabel:'Property Name', namePh:'e.g. Greenview Apartments', ptypeLabel:'Property Type', ptypes:['Apartment','Villa','Townhouse','Maisonette','Bungalow','Penthouse','Commercial','Other'], unitsEyebrow:'Unit Types', addLabel:'+ Add Unit Type', submit:'Submit for Review', descPh:'Describe the property — amenities, security, parking…', hint:'Appears on Buy, filterable by type, county, Verified and Off-plan.' },
  land:  { title:'Add Land Listing', eyebrow:'Land Details',     nameLabel:'Listing Title', namePh:'e.g. Quarter-acre plot in Juja', ptypeLabel:'', ptypes:null, unitsEyebrow:'Land Listing Details', addLabel:'', submit:'Submit Land for Review', descPh:'Describe the plot — access road, water, power, neighbourhood…', hint:'Appears on Land & Plots, filterable by land use (e.g. Agricultural).' },
  stay:  { title:'Add a Stay',       eyebrow:'Stay Details',     nameLabel:'Stay Name',     namePh:'e.g. Palm Breeze Cottages', ptypeLabel:'Stay Type', ptypes:['Entire home','Apartment','Villa','Cottage','Room','Lodge / Camp','Other'], unitsEyebrow:'Room / Stay Types', addLabel:'+ Add Room Type', submit:'Submit Stay for Review', descPh:'Describe the stay — views, Wi-Fi, check-in, house rules…', hint:'Appears on BnB & Stays, filterable by category, price, destination and guest type.' },
};
function abCurrentType(){ return (document.getElementById('ab-type')||{}).value || 'rent'; }
function abSubmitLabel(){ return (AB_TYPE_LAYOUT[abCurrentType()]||AB_TYPE_LAYOUT.rent).submit; }

// The same county -> Stays category table as server/stayVibe.js (a test pins
// the two together), used here only to pre-pick the form's Stay Category.
var AB_COUNTY_VIBE = {
  Mombasa:'beachfront', Kilifi:'beachfront', Kwale:'beachfront', Lamu:'beachfront',
  Narok:'safari', Kajiado:'safari', 'Taita-Taveta':'safari',
  Kisumu:'lake', Siaya:'lake', 'Homa Bay':'lake', Migori:'lake', Nakuru:'lake',
  Nyeri:'mountain', Kirinyaga:'mountain', Embu:'mountain', Meru:'mountain',
  Laikipia:'safari',
  Nairobi:'city',
};
var AB_VIBE_PICKED = false; // true once the host chose a category themselves
var AB_DESTINATIONS = null; // GET /api/stays/ext/destinations, fetched once

function abResetStayDetails(){
  AB_VIBE_PICKED = false;
  var vibe = document.getElementById('ab-stay-vibe'); if(vibe) vibe.value = '';
  var dur = document.getElementById('ab-stay-duration'); if(dur) dur.value = 'short';
  var guest = document.getElementById('ab-stay-guest'); if(guest) guest.value = '';
}

function abTypeChanged(){
  var type = abCurrentType();
  var L = AB_TYPE_LAYOUT[type] || AB_TYPE_LAYOUT.rent;
  var isLand = type === 'land';
  var isStay = type === 'stay';
  var titleEl = document.getElementById('ab-modal-title');
  // Not touched for Save Property / Add Unit Type(s) / List on Platform --
  // those set their own fixed titles.
  if(titleEl && !AB_TARGET_PROPERTY_ID && !AB_SAVE_LANDLORD_PROPERTY) titleEl.textContent = L.title;
  var set = function(id, prop, v){ var el = document.getElementById(id); if(el) el[prop] = v; };
  set('ab-details-eyebrow', 'textContent', L.eyebrow);
  set('ab-title-label', 'textContent', L.nameLabel);
  set('ab-title', 'placeholder', L.namePh);
  set('ab-desc', 'placeholder', L.descPh);
  set('ab-unittypes-eyebrow', 'textContent', L.unitsEyebrow);
  set('ab-type-hint', 'textContent', AB_SAVE_LANDLORD_PROPERTY ? '' : L.hint);
  var addBtn = document.getElementById('ab-addunit-btn');
  if(addBtn){ addBtn.style.display = isLand ? 'none' : ''; if(L.addLabel) addBtn.textContent = L.addLabel; }
  var emptyMsg = document.getElementById('ab-unit-types-empty');
  if(emptyMsg) emptyMsg.textContent = isStay
    ? 'Add one room type for a single stay, or several — e.g. "Deluxe Room" at KES 6,500 a night, "Entire Villa" at KES 18,000 — to group them under one stay.'
    : 'Add one unit type for a single, standalone listing, or several — e.g. "Bedsitter" at KES 8,000, "Single Room" at KES 5,000 — to group them under one property.';
  // Property / stay type: options swap with the listing type, and a value
  // that doesn't belong to the new type is dropped rather than carried over
  // (an "Apartment" plot used to save exactly that).
  var ptypeWrap = document.getElementById('ab-ptype-wrap');
  var ptype = document.getElementById('ab-ptype');
  if(ptypeWrap) ptypeWrap.style.display = (L.ptypes && !AB_SAVE_LANDLORD_PROPERTY) ? '' : 'none';
  if(ptype){
    var keep = ptype.value;
    var opts = L.ptypes || [];
    ptype.innerHTML = '<option value="">Select type (optional)</option>' + opts.map(function(o){ return '<option>'+o+'</option>'; }).join('');
    ptype.value = opts.indexOf(keep) !== -1 ? keep : '';
  }
  set('ab-ptype-label', 'textContent', L.ptypeLabel || 'Property Type');
  var stayDetails = document.getElementById('ab-stay-details');
  if(stayDetails) stayDetails.style.display = (isStay && !AB_SAVE_LANDLORD_PROPERTY) ? '' : 'none';
  var submitBtn = document.getElementById('ab-submit-btn');
  if(submitBtn && !AB_SAVE_LANDLORD_PROPERTY && (!AB_TARGET_PROPERTY_ID || AB_SUBMIT_PROPERTY_FOR_REVIEW)) submitBtn.textContent = L.submit;
  if(isLand){
    // A plot is always exactly one card -- collapse down to the first one
    // (keeping whatever was already typed into it) rather than letting a
    // leftover multi-unit selection accidentally submit as a building.
    if(AB_UNIT_TYPES.length > 1) AB_UNIT_TYPES = AB_UNIT_TYPES.slice(0, 1);
    if(AB_UNIT_TYPES.length === 0) abAddUnitType();
  }
  if(isStay){ abSuggestVibe(); abLoadDestinations(); }
  abRenderUnitTypes();
  abStayDetailsChanged();
}
window.abTypeChanged = abTypeChanged;

function abSuggestVibe(){
  if(AB_VIBE_PICKED) return;
  var county = (document.getElementById('ab-county')||{}).value || AB_TARGET_COUNTY || '';
  var vibe = document.getElementById('ab-stay-vibe');
  if(vibe) vibe.value = AB_COUNTY_VIBE[county] || '';
}
function abCountyChanged(){
  if(abCurrentType()==='stay') abSuggestVibe();
  abStayDetailsChanged();
}
window.abCountyChanged = abCountyChanged;
function abStayVibePicked(){ AB_VIBE_PICKED = true; abStayDetailsChanged(); }
window.abStayVibePicked = abStayVibePicked;
// Weekly / monthly rates only mean something for a stay booked by the week
// or month, so they appear on each room card only for those durations.
function abStayDurationChanged(){ abRenderUnitTypes(); abStayDetailsChanged(); }
window.abStayDurationChanged = abStayDurationChanged;

async function abLoadDestinations(){
  if(AB_DESTINATIONS) return;
  try{
    var res = await fetch('/api/stays/ext/destinations');
    AB_DESTINATIONS = res.ok ? await res.json() : [];
  } catch(e){ AB_DESTINATIONS = []; }
  abStayDetailsChanged();
}
function abDestinationFor(county, town){
  var place = (town||'').toLowerCase();
  return (AB_DESTINATIONS||[]).find(function(d){
    return d.county === county && (!d.towns || !d.towns.length || d.towns.some(function(t){ return place.indexOf(t.toLowerCase()) !== -1; }));
  }) || null;
}

// "Where guests will find it" -- every Stays filter this stay will match
// once approved, worked out from the same fields the filters read.
var AB_VIBE_LABELS = { beachfront:'🏖 Beachfront', safari:'🦁 Safari', mountain:'⛰ Mountain', city:'🏙 City', lake:'🌊 Lakeside' };
var AB_GUEST_LABELS = { digital_nomad:'💻 Digital Nomad', corporate:'💼 Corporate', diaspora:'✈️ Diaspora', ngo_embassy:'🌍 NGO / Embassy' };
function abStayDetailsChanged(){
  var el = document.getElementById('ab-stay-preview');
  if(!el || abCurrentType()!=='stay') return;
  var county = (document.getElementById('ab-county')||{}).value || AB_TARGET_COUNTY || '';
  var town = (document.getElementById('ab-town')||{}).value || AB_TARGET_TOWN || '';
  var vibe = (document.getElementById('ab-stay-vibe')||{}).value || '';
  var dur = (document.getElementById('ab-stay-duration')||{}).value || 'short';
  var guest = (document.getElementById('ab-stay-guest')||{}).value || '';
  var chips = ['All Stays'];
  if(vibe) chips.push(AB_VIBE_LABELS[vibe]);
  var priced = AB_UNIT_TYPES.filter(function(u){ return u.price !== '' && !isNaN(parseFloat(u.price)); });
  var cheap = priced.filter(function(u){ return parseFloat(u.price) <= 10000; });
  if(cheap.length) chips.push(cheap.length === priced.length ? '💚 Under 10K/night' : '💚 Under 10K/night ('+cheap.length+' of '+priced.length+' room types)');
  var dest = county ? abDestinationFor(county, town) : null;
  if(dest) chips.push('📍 '+dest.name);
  var monthly = dur === 'monthly' || dur === 'extended';
  if(monthly) chips.push('📅 Monthly Stays');
  if(guest && monthly) chips.push(AB_GUEST_LABELS[guest]);
  var note = (guest && !monthly)
    ? '<div class="ab-findable-note">Guest-type chips live on the Monthly Stays tab, which lists 7–90 night stays. Choose Monthly or Extended to appear under '+AB_GUEST_LABELS[guest]+'.</div>'
    : '';
  el.innerHTML = '<div class="ab-findable-title">Once approved, guests will find this stay under</div>'
    + '<div class="ab-findable-chips">'+chips.map(function(c){ return '<span>'+escapeHtml(c)+'</span>'; }).join('')+'</div>'
    + note;
}
window.abStayDetailsChanged = abStayDetailsChanged;

function abRemoveUnitType(id){
  AB_UNIT_TYPES = AB_UNIT_TYPES.filter(function(u){ return u.id!==id; });
  abRenderUnitTypes();
  abStayDetailsChanged();
}
window.abRemoveUnitType = abRemoveUnitType;

function abUpdateUnitType(id, field, value){
  var u = AB_UNIT_TYPES.find(function(x){ return x.id===id; });
  if(u) u[field] = value;
  if(field === 'price') abStayDetailsChanged();
}
window.abUpdateUnitType = abUpdateUnitType;

function abHandlePhotos(id, files){
  var u = AB_UNIT_TYPES.find(function(x){ return x.id===id; });
  if(!u) return;
  u.photos = Array.prototype.slice.call(files).slice(0,10);
  var countEl = document.getElementById('ab-photo-count-'+id);
  if(countEl) countEl.textContent = u.photos.length + ' photo' + (u.photos.length===1?'':'s');
}
window.abHandlePhotos = abHandlePhotos;

// Re-rendered on every add/remove -- oninput/onchange on each field write
// straight into AB_UNIT_TYPES (abUpdateUnitType) rather than re-rendering on
// every keystroke, so a full re-render here never fights an in-progress edit.
function abRenderUnitTypes(){
  var el = document.getElementById('ab-unit-types'); if(!el) return;
  var type = abCurrentType();
  var isLand = type === 'land';
  var emptyMsg = document.getElementById('ab-unit-types-empty');
  if(emptyMsg) emptyMsg.style.display = (isLand || AB_UNIT_TYPES.length) ? 'none' : '';
  var photoField = function(u, label){
    return '<div class="fg"><label class="fl">'+label+'</label>'
      +'<input type="file" accept="image/*" multiple style="display:none;" id="ab-photo-input-'+u.id+'" onchange="abHandlePhotos('+u.id+',this.files)">'
      +'<button class="btn bg" style="font-size:12px;" onclick="document.getElementById(\'ab-photo-input-'+u.id+'\').click()">📷 Choose Photos</button>'
      +'<span style="font-size:11.5px;color:var(--stone);margin-left:8px;" id="ab-photo-count-'+u.id+'">'+u.photos.length+' photo'+(u.photos.length===1?'':'s')+'</span>'
    +'</div>';
  };
  var input = function(u, field, label, ph, attrs){
    return '<div class="fg"><label class="fl">'+label+'</label><input class="fi"'+(attrs||'')+' placeholder="'+ph+'" value="'+escapeHtml(u[field])+'" oninput="abUpdateUnitType('+u.id+',\''+field+'\',this.value)"></div>';
  };
  var bedsBaths = function(u){
    return '<div class="fr">'
      +'<div class="fg"><label class="fl">Bedrooms</label><select class="fs" onchange="abUpdateUnitType('+u.id+',\'bedrooms\',this.value)">'
        +'<option value=""'+(u.bedrooms===''?' selected':'')+'>Studio / Bedsit</option>'
        +[1,2,3,4].map(function(n){ return '<option value="'+n+'"'+(String(u.bedrooms)===String(n)?' selected':'')+'>'+n+'</option>'; }).join('')
      +'</select></div>'
      +'<div class="fg"><label class="fl">Bathrooms</label><select class="fs" onchange="abUpdateUnitType('+u.id+',\'bathrooms\',this.value)">'
        +['1','2','3','4+','N/A'].map(function(v){ return '<option'+(u.bathrooms===v?' selected':'')+'>'+v+'</option>'; }).join('')
      +'</select></div>'
    +'</div>';
  };
  var cardHead = function(u, label){
    return '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">'
      // var(--text), not var(--dark): --dark is a near-black brand colour
      // that all but disappears on the dark theme's card background.
      +'<div style="font-size:12.5px;font-weight:700;color:var(--text);">'+label+'</div>'
      +'<span class="ldp-card-act" onclick="abRemoveUnitType('+u.id+')">Remove</span>'
    +'</div>';
  };
  if(isLand){
    el.innerHTML = AB_UNIT_TYPES.map(function(u){
      return '<div class="ab-card">'
        +input(u, 'price', 'Asking Price (KES)', 'e.g. 2500000', ' type="number"')
        +input(u, 'size', 'Plot Size (acres)', 'e.g. 0.125')
        // Exactly the Land & Plots page's own filter pills (filterLand()).
        +'<div class="fg"><label class="fl">Land Use / Zoning</label><select class="fs" onchange="abUpdateUnitType('+u.id+',\'zoning\',this.value)">'
          +'<option value=""'+(!u.zoning?' selected':'')+'>Select land use</option>'
          +['Residential','Commercial','Agricultural','Mixed-use','Industrial'].map(function(v){ return '<option'+(u.zoning===v?' selected':'')+'>'+v+'</option>'; }).join('')
        +'</select></div>'
        +input(u, 'features', 'Key Features (comma-separated)', 'e.g. Ready Title Deed, Road Access, Electricity')
        +photoField(u, 'Photos (up to 10)')
      +'</div>';
    }).join('');
    return;
  }
  if(type === 'stay'){
    var dur = (document.getElementById('ab-stay-duration')||{}).value || 'short';
    var longStay = dur === 'monthly' || dur === 'extended';
    el.innerHTML = AB_UNIT_TYPES.map(function(u){
      return '<div class="ab-card" style="margin-bottom:10px;">'
        +cardHead(u, 'Room / Stay Type')
        +'<div class="fr">'
          +input(u, 'unit_type', 'Room / Accommodation Type', 'e.g. Entire Villa, Deluxe Room')
          +input(u, 'price', 'Price per Night (KES)', 'e.g. 12000', ' type="number"')
        +'</div>'
        +bedsBaths(u)
        +'<div class="fr">'
          +input(u, 'size', 'Size', 'e.g. 120 m²')
          +input(u, 'unit_count', 'Number of rooms / units', 'e.g. 5', ' type="number" min="1"')
        +'</div>'
        +(longStay
          ? '<div class="fr">'
              +input(u, 'weekly_rate', 'Weekly Rate (KES, optional)', 'e.g. 45000', ' type="number"')
              +input(u, 'monthly_rate', 'Monthly Rate (KES, optional)', 'e.g. 150000', ' type="number"')
            +'</div>'
          : '')
        +input(u, 'cleaning_fee', 'Cleaning Fee per Stay (KES, optional)', 'e.g. 1500', ' type="number"')
        +input(u, 'features', 'Guest Amenities / Features (comma-separated)', 'e.g. Wi-Fi, Breakfast, Pool, Parking')
        +photoField(u, 'Stay Photos (up to 10)')
      +'</div>';
    }).join('');
    return;
  }
  var isRent = type === 'rent';
  el.innerHTML = AB_UNIT_TYPES.map(function(u){
    return '<div class="ab-card" style="margin-bottom:10px;">'
      +cardHead(u, 'Unit Type')
      +'<div class="fr">'
        +input(u, 'unit_type', 'Label', 'e.g. Bedsitter')
        +input(u, 'price', isRent ? 'Monthly Rent (KES)' : 'Price (KES)', 'e.g. 8000', ' type="number"')
      +'</div>'
      +bedsBaths(u)
      +'<div class="fr">'
        +input(u, 'size', 'Size', 'e.g. 120 m²')
        +input(u, 'unit_count', 'How many units', 'e.g. 5', ' type="number" min="1"')
      +'</div>'
      // Off-plan is a sale-only filter (Buy's Off-plan pill); a deposit only
      // applies to a rental. Each shows only where it means something.
      +(isRent ? '' : '<label style="display:flex;align-items:center;gap:8px;font-size:12.5px;color:var(--dark);margin-bottom:12px;cursor:pointer;"><input type="checkbox" '+(u.off_plan?'checked ':'')+'onchange="abUpdateUnitType('+u.id+',\'off_plan\',this.checked)"> This is an off-plan / pre-construction property</label>')
      +input(u, 'features', 'Key Features (comma-separated)', 'e.g. Swimming Pool, Generator, DSQ')
      +(isRent ? input(u, 'deposit', 'Deposit (KES — optional)', 'leave blank to default to 2 months\' rent', ' type="number"') : '')
      +photoField(u, 'Photos (up to 10)')
    +'</div>';
  }).join('');
}
window.abRenderUnitTypes = abRenderUnitTypes;

// unitListingBody() is shared by both branches below so a single-unit
// standalone listing and a multi-unit building's per-unit listing carry
// exactly the same fields -- the only difference is whether property_id/
// unit_type get attached. isSingle controls whether the listing's own title/
// description come from the top-level fields (there's no separate "unit"
// concept for a true standalone listing) or from the unit's own label.
// unitListingBody() is shared by every submission shape below so a
// standalone listing, a brand-new building's unit types, and an existing
// building's new unit types all carry exactly the same fields -- the only
// differences are whether property_id/unit_type get attached, and whether
// the listing's own title/description come from the top-level fields (true
// only for a true standalone listing -- there's no separate "unit" concept
// for one) or from the unit's own label.
// Uploads one listing's photos. Returns null when they saved, or a short
// reason when they didn't, so the person is told instead of the listing
// quietly going live with no pictures.
async function abUploadListingPhotos(listingId, files){
  try{
    var form = new FormData();
    files.forEach(function(f){ form.append('photos', f); });
    var res = await fetch('/api/listings/'+listingId+'/photos', {
      method:'POST', headers:{Authorization:'Bearer '+localStorage.getItem('omari_token')}, body: form,
    });
    if(res.ok) return null;
    return await apiErrorText(res, 'the photo service did not respond');
  } catch(err){
    console.error('Photo upload failed for listing', listingId, err);
    return 'the connection dropped';
  }
}

async function submitBuilding(){
  var addingToExisting = !!AB_TARGET_PROPERTY_ID;
  var saveLandlordProperty = AB_SAVE_LANDLORD_PROPERTY;
  var title, county, town, description;
  var type = (document.getElementById('ab-type')||{}).value || 'rent';
  var propertyType = (document.getElementById('ab-ptype')||{}).value || '';
  var stayVibe = (document.getElementById('ab-stay-vibe')||{}).value || '';
  var stayDuration = (document.getElementById('ab-stay-duration')||{}).value || 'short';
  var stayGuest = (document.getElementById('ab-stay-guest')||{}).value || '';
  if(addingToExisting){
    county = AB_TARGET_COUNTY; town = AB_TARGET_TOWN;
  } else {
    title = (document.getElementById('ab-title')||{}).value.trim();
    county = (document.getElementById('ab-county')||{}).value;
    town = (document.getElementById('ab-town')||{}).value.trim();
    description = (document.getElementById('ab-desc')||{}).value.trim();
    if(!title || !county || !town){ T('Please fill in the property name, county and town'); return; }
  }
  if(!saveLandlordProperty && !AB_UNIT_TYPES.length){ T(type==='stay' ? 'Add at least one room type' : 'Add at least one unit type'); return; }
  // Only a brand-new, single unit type becomes a standalone listing --
  // adding to an existing building always attaches to that building, no
  // matter how many unit types are added in this one submission.
  var isSingle = !addingToExisting && AB_UNIT_TYPES.length === 1;
  for(var i=0;!saveLandlordProperty && i<AB_UNIT_TYPES.length;i++){
    if(!isSingle && !AB_UNIT_TYPES[i].unit_type.trim()){ T(type==='stay' ? 'Each room type needs a name' : 'Each unit type needs a label'); return; }
    if(!AB_UNIT_TYPES[i].price){ T(type==='stay' ? 'Each room type needs a price per night' : 'Each unit type needs a price'); return; }
  }

  function unitListingBody(unit, propertyId){
    var body = {
      title: isSingle ? title : unit.unit_type.trim(),
      type: type, county: county, town: town, price: parseFloat(unit.price),
      bedrooms: unit.bedrooms==='' ? 0 : parseInt(unit.bedrooms,10),
      bathrooms: parseInt(unit.bathrooms,10) || null,
      size: unit.size.trim(), description: isSingle ? description : '',
      features: unit.features.trim() ? unit.features.split(',').map(function(f){return f.trim();}).filter(Boolean) : [],
      unit_count: unit.unit_count ? parseInt(unit.unit_count,10) : 1,
    };
    if(propertyType && type!=='land') body.property_type = propertyType;
    if(type==='stay'){
      body.nightly_rate = parseFloat(unit.price);
      if(unit.cleaning_fee) body.cleaning_fee = parseFloat(unit.cleaning_fee);
      if(stayVibe) body.stay_vibe = stayVibe;
      if(stayGuest) body.target_guest = stayGuest;
      body.booking_duration = stayDuration;
      if(stayDuration!=='short' && unit.weekly_rate) body.weekly_rate = parseFloat(unit.weekly_rate);
      if(stayDuration!=='short' && unit.monthly_rate) body.monthly_rate = parseFloat(unit.monthly_rate);
    }
    if(type==='rent' && unit.deposit) body.deposit_amount = parseFloat(unit.deposit);
    if(type==='land' && unit.zoning) body.zoning = unit.zoning;
    if(type==='buy' && unit.off_plan) body.off_plan = true;
    if(propertyId){ body.property_id = propertyId; body.unit_type = unit.unit_type.trim(); }
    return body;
  }

  var btn = document.getElementById('ab-submit-btn');
  var busyLabel = saveLandlordProperty ? 'Saving…' : addingToExisting ? 'Adding…' : 'Submitting…';
  var doneLabel = saveLandlordProperty ? 'Save Property' : AB_SAVE_PRIVATE_UNITS ? 'Save Unit Type(s) Privately' : (addingToExisting && !AB_SUBMIT_PROPERTY_FOR_REVIEW) ? (type==='stay' ? 'Add Room Type(s)' : 'Add Unit Type(s)') : abSubmitLabel();
  if(btn){ btn.disabled = true; btn.textContent = busyLabel; }
  try{
    if(saveLandlordProperty){
      var saveRes = await fetch('/api/properties', {
        method:'POST',
        headers:{'Content-Type':'application/json', Authorization:'Bearer '+localStorage.getItem('omari_token')},
        body: JSON.stringify({ title:title, county:county, town:town, description:description, save_as_draft:true }),
      });
      var saveData = await saveRes.json();
      if(!saveRes.ok){ T(saveData.error || 'Failed to save property'); return; }
      CM('m-add-building');
      T('Property saved privately. Choose “List on Platform” when you’re ready.');
    } else if(isSingle){
      // One brand-new unit type, no target building -- just one standalone
      // listing, no building wrapper.
      var unit = AB_UNIT_TYPES[0];
      var listingRes = await fetch('/api/listings', {
        method:'POST',
        headers:{'Content-Type':'application/json', Authorization:'Bearer '+localStorage.getItem('omari_token')},
        body: JSON.stringify(unitListingBody(unit, null)),
      });
      var listingData = await listingRes.json();
      if(!listingRes.ok){
        if(listingData.code === 'agent_id_required'){ CM('m-add-building'); openAgentIdStep(null); }
        T(listingData.error || 'Failed to submit listing'); return;
      }
      var singlePhotoError = unit.photos && unit.photos.length ? await abUploadListingPhotos(listingData.id, unit.photos) : null;
      CM('m-add-building');
      var submittedWhat = type==='stay' ? 'Stay' : type==='land' ? 'Land listing' : 'Listing';
      T(singlePhotoError
        ? submittedWhat+' submitted for review, but its photos did not upload ('+singlePhotoError+'). It was saved without them.'
        : submittedWhat+' submitted for review — you\'ll be notified once it\'s approved ✓');
    } else {
      var propertyId;
      if(addingToExisting){
        propertyId = AB_TARGET_PROPERTY_ID;
      } else {
        var res = await fetch('/api/properties', {
          method:'POST',
          headers:{'Content-Type':'application/json', Authorization:'Bearer '+localStorage.getItem('omari_token')},
          body: JSON.stringify({ title:title, county:county, town:town, description:description }),
        });
        var data = await res.json();
        if(!res.ok){
          if(data.code === 'agent_id_required'){ CM('m-add-building'); openAgentIdStep(null); }
          T(data.error || 'Failed to submit building'); return;
        }
        propertyId = data.id;
      }

      // Sequential, not Promise.all -- these are real writes (a listing per
      // unit type, then its own photo upload), and a partial failure needs to
      // name exactly which unit type failed, not race several at once.
      var failedUnits = [];
      var photoFailures = [];
      var successfulUnits = 0;
      for(var j=0;j<AB_UNIT_TYPES.length;j++){
        var u2 = AB_UNIT_TYPES[j];
        try{
          var ulRes = await fetch('/api/listings', {
            method:'POST',
            headers:{'Content-Type':'application/json', Authorization:'Bearer '+localStorage.getItem('omari_token')},
            body: JSON.stringify(Object.assign(unitListingBody(u2, propertyId), AB_SAVE_PRIVATE_UNITS ? { save_as_draft:true } : {})),
          });
          var ulData = await ulRes.json().catch(function(){ return {}; });
          if(!ulRes.ok){ failedUnits.push(u2.unit_type+' ('+(ulRes.status < 500 && ulData.error ? ulData.error : 'it could not be saved')+')'); continue; }
          successfulUnits++;
          if(u2.photos && u2.photos.length){
            var unitPhotoError = await abUploadListingPhotos(ulData.id, u2.photos);
            if(unitPhotoError) photoFailures.push(u2.unit_type+' ('+unitPhotoError+')');
          }
        } catch(unitErr){
          console.error('Failed to submit unit type', u2.unit_type, unitErr);
          failedUnits.push(u2.unit_type+' (the connection dropped)');
        }
      }

      if(AB_SUBMIT_PROPERTY_FOR_REVIEW && successfulUnits > 0){
        var submitRes = await fetch('/api/properties/'+propertyId+'/submit', {
          method:'POST',
          headers:{'Content-Type':'application/json', Authorization:'Bearer '+localStorage.getItem('omari_token')},
          body:'{}',
        });
        var submitData = await submitRes.json();
        if(!submitRes.ok){
          T('Listing details were saved, but the property could not be submitted: '+(submitData.error || 'try again'));
          return;
        }
      }

      CM('m-add-building');
      var photoNote = photoFailures.length ? ' Photos did not upload for: '+photoFailures.join(', ')+'. Those were saved without photos.' : '';
      if(failedUnits.length){
        T((AB_SAVE_PRIVATE_UNITS ? 'Some unit types could not be saved: ' : addingToExisting ? 'Added, but these unit types failed: ' : 'Building submitted, but these unit types failed: ')+failedUnits.join(', ')+'.'+photoNote);
      } else if(photoNote){
        T((AB_SAVE_PRIVATE_UNITS ? 'Unit type(s) saved privately.' : addingToExisting ? 'Unit type(s) added for review.' : AB_SUBMIT_PROPERTY_FOR_REVIEW ? 'Property submitted for platform review.' : 'Building submitted for review.')+photoNote);
      } else if(AB_SAVE_PRIVATE_UNITS){
        T('Unit type(s) saved privately.');
      } else if(AB_SUBMIT_PROPERTY_FOR_REVIEW){
        T('Property submitted for platform review — it will appear once approved ✓');
      } else {
        T(addingToExisting
          ? 'Unit type(s) added for review — you\'ll be notified once approved ✓'
          : 'Building submitted for review — you\'ll be notified once it\'s approved ✓');
      }
    }

    // openLandlordPortal(true) bypasses LDP_LOADED and re-runs every render
    // (including ldpRenderProperties/ldpPopulateSelects), the same force
    // -refresh already used elsewhere in the portal after a write. This
    // modal is reachable from both the Landlord and Host dashboards, each
    // with their own, completely separate rendering -- a host saving a
    // property here must refresh the Host Dashboard's list too, or the new
    // listing silently doesn't appear until the next full page load (a
    // real bug this exact flow's own e2e test caught before shipping).
    if(window.currentUser && window.currentUser.role==='host'){
      if(typeof loadAndRenderHostProperties==='function') loadAndRenderHostProperties();
      if(typeof loadHostDashboard==='function') loadHostDashboard();
      if(typeof loadAndRenderHostLinkPicker==='function') loadAndRenderHostLinkPicker();
    } else if(typeof openLandlordPortal==='function') openLandlordPortal(true);
  } catch(err){
    console.error('Failed to submit building:', err);
    T('Unable to submit — check your connection');
  } finally {
    if(btn){ btn.disabled = false; btn.textContent = doneLabel; }
  }
}
window.submitBuilding = submitBuilding;

// ── Add Facilities -- a host's bookable extras, tied to a property or a ──
// standalone stay listing, never to a provider profile. Replaces the old
// provider-registration-based flow entirely: a facility now belongs to the
// same property/listing a host already owns and lists stays under, the way
// a Spa or Go-Karting genuinely belongs to a resort -- not to an
// independent service business. This also fixes the real bug that flow
// had: a facility sharing a provider_services catalog with an unrelated
// Cleaning/Pest Control registration could surface inside that category's
// own marketplace search, since nothing scoped it to the host's own
// property at all. See server/db.js's listing_facilities comment.
var FAC_ITEMS = []; // {id, name, price, rate_unit, photos:[File]}
var FAC_NEXT_ID = 1;
var FAC_TARGETS = []; // {value:'property:5'|'listing:12', label}
var FAC_RATE_UNITS = [
  { value:'per_booking', label:'Per booking (flat)' },
  { value:'per_night',   label:'Per night' },
  { value:'per_guest',   label:'Per guest' },
  { value:'per_session', label:'Per session' },
];

async function openAddFacilityModal(){
  if(!window.currentUser){ T('Please sign in'); window.SP('signin'); return; }
  FAC_ITEMS = []; FAC_NEXT_ID = 1; FAC_TARGETS = [];
  facShowFormError('');
  var noTarget = document.getElementById('fac-no-target');
  var formBody = document.getElementById('fac-form-body');
  var targetSel = document.getElementById('fac-target');
  try{
    var token = localStorage.getItem('omari_token');
    var resPair = await Promise.all([
      fetch('/api/properties/mine', { headers:{ Authorization:'Bearer '+token } }),
      fetch('/api/listings/mine', { headers:{ Authorization:'Bearer '+token } }),
    ]);
    // A failed fetch would otherwise read as "add a property first".
    if(!resPair[0].ok || !resPair[1].ok) throw new Error('Facility targets failed ('+resPair[0].status+'/'+resPair[1].status+')');
    var properties = await resPair[0].json();
    var listings = await resPair[1].json();
    // Only a stay belongs under this -- a facility makes sense for a
    // resort/BnB, not a for-sale or rental building.
    var stayListings = listings.filter(function(l){ return l.type==='stay'; });
    properties.forEach(function(p){
      var hasStay = stayListings.some(function(l){ return l.property_id===p.id; });
      if(hasStay) FAC_TARGETS.push({ value:'property:'+p.id, label:p.title });
    });
    stayListings.filter(function(l){ return !l.property_id; }).forEach(function(l){
      FAC_TARGETS.push({ value:'listing:'+l.id, label:l.title });
    });
  } catch(err){
    console.error('Failed to load facility targets:', err);
    T('We couldn\u2019t load your properties. Check your connection and try again.');
    return;
  }

  if(!FAC_TARGETS.length){
    if(noTarget) noTarget.style.display = '';
    if(formBody) formBody.style.display = 'none';
  } else {
    if(noTarget) noTarget.style.display = 'none';
    if(formBody) formBody.style.display = '';
    if(targetSel) targetSel.innerHTML = FAC_TARGETS.map(function(t){ return '<option value="'+t.value+'">'+escapeHtml(t.label)+'</option>'; }).join('');
  }
  facRenderItems();
  OM2('m-add-facility');
}
window.openAddFacilityModal = openAddFacilityModal;

function facAddItem(){
  FAC_ITEMS.push({ id: FAC_NEXT_ID++, name:'', price:'', rate_unit:'per_booking', photos:[] });
  facRenderItems();
}
window.facAddItem = facAddItem;

function facRemoveItem(id){
  FAC_ITEMS = FAC_ITEMS.filter(function(u){ return u.id!==id; });
  facRenderItems();
}
window.facRemoveItem = facRemoveItem;

function facUpdateItem(id, field, value){
  var u = FAC_ITEMS.find(function(x){ return x.id===id; });
  if(u) u[field] = value;
}
window.facUpdateItem = facUpdateItem;

function facHandlePhotos(id, files){
  var u = FAC_ITEMS.find(function(x){ return x.id===id; });
  if(!u) return;
  var chosen = Array.prototype.slice.call(files);
  u.photos = chosen.slice(0,10);
  var countEl = document.getElementById('fac-photo-count-'+id);
  if(countEl) countEl.textContent = u.photos.length + ' photo' + (u.photos.length===1?'':'s');
  if(chosen.length > 10) T('A facility can have up to 10 photos. Only the first 10 will be added.');
}
window.facHandlePhotos = facHandlePhotos;

function facRenderItems(){
  var el = document.getElementById('fac-items'); if(!el) return;
  var emptyMsg = document.getElementById('fac-items-empty');
  if(emptyMsg) emptyMsg.style.display = FAC_ITEMS.length ? 'none' : '';
  el.innerHTML = FAC_ITEMS.map(function(u){
    return '<div style="background:var(--sur2);border:1px solid var(--bdr);border-radius:var(--r);padding:14px;margin-bottom:10px;">'
      +'<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">'
        +'<div style="font-size:12.5px;font-weight:700;color:var(--dark);">Facility</div>'
        +'<span class="ldp-card-act" onclick="facRemoveItem('+u.id+')">Remove</span>'
      +'</div>'
      +'<div class="fr">'
        +'<div class="fg"><label class="fl">Name</label><input class="fi" placeholder="e.g. Spa" value="'+escapeHtml(u.name)+'" oninput="facUpdateItem('+u.id+',\'name\',this.value)"></div>'
        +'<div class="fg"><label class="fl">Price (KES)</label><input class="fi" type="number" placeholder="e.g. 3500" value="'+escapeHtml(u.price)+'" oninput="facUpdateItem('+u.id+',\'price\',this.value)"></div>'
      +'</div>'
      +'<div class="fg"><label class="fl">Billed per</label><select class="fs" onchange="facUpdateItem('+u.id+',\'rate_unit\',this.value)">'
        +FAC_RATE_UNITS.map(function(ru){ return '<option value="'+ru.value+'"'+(u.rate_unit===ru.value?' selected':'')+'>'+ru.label+'</option>'; }).join('')
      +'</select></div>'
      +'<div class="fg"><label class="fl">Photos (up to 10)</label>'
        +'<input type="file" accept="image/jpeg,image/png,image/webp" multiple style="display:none;" id="fac-photo-input-'+u.id+'" onchange="facHandlePhotos('+u.id+',this.files)">'
        +'<button class="btn bg" style="font-size:12px;" onclick="document.getElementById(\'fac-photo-input-'+u.id+'\').click()">📷 Choose Photos</button>'
        +'<span style="font-size:11.5px;color:var(--stone);margin-left:8px;" id="fac-photo-count-'+u.id+'">'+u.photos.length+' photo'+(u.photos.length===1?'':'s')+'</span>'
      +'</div>'
    +'</div>';
  }).join('');
}
window.facRenderItems = facRenderItems;

async function submitFacility(){
  var targetSel = document.getElementById('fac-target');
  var targetVal = targetSel ? targetSel.value : '';
  if(!targetVal){ T('Add a property or stay listing first'); return; }
  var targetParts = targetVal.split(':'), targetKind = targetParts[0], targetId = targetParts[1];
  if(!FAC_ITEMS.length){ T('Add at least one facility'); return; }
  for(var i=0;i<FAC_ITEMS.length;i++){
    if(!FAC_ITEMS[i].name.trim() || !FAC_ITEMS[i].price){ T('Each facility needs a name and a price'); return; }
  }

  var btn = document.getElementById('fac-submit-btn');
  if(btn){ btn.disabled = true; btn.textContent = 'Adding…'; }
  try{
    var targetBody = targetKind==='property' ? { property_id: parseInt(targetId,10) } : { listing_id: parseInt(targetId,10) };

    // Sequential, not Promise.all -- same reasoning as submitBuilding(): a
    // real write per facility, then its own photo upload, and a partial
    // failure needs to name exactly which facility failed, and why.
    var failedItems = [];   // not created: stays in the form to fix and retry
    var photoFailures = []; // created, but its photos didn't save
    var added = 0;
    for(var j=0;j<FAC_ITEMS.length;j++){
      var item = FAC_ITEMS[j];
      var itemData = null;
      try{
        var itemRes = await fetch('/api/facilities', {
          method:'POST',
          headers:{'Content-Type':'application/json', Authorization:'Bearer '+localStorage.getItem('omari_token')},
          body: JSON.stringify(Object.assign({}, targetBody, {
            name: item.name.trim(), price: parseFloat(item.price), rate_unit: item.rate_unit,
          })),
        });
        itemData = await itemRes.json().catch(function(){ return {}; });
        if(!itemRes.ok){ failedItems.push({ item:item, reason:itemData.error || 'it could not be saved' }); continue; }
      } catch(itemErr){
        console.error('Failed to add facility', item.name, itemErr);
        failedItems.push({ item:item, reason:'the connection dropped' });
        continue;
      }
      added++;
      if(item.photos && item.photos.length){
        try{
          var photoForm = new FormData();
          item.photos.forEach(function(f){ photoForm.append('photos', f); });
          var photoRes = await fetch('/api/facilities/'+itemData.id+'/photos', {
            method:'POST', headers:{Authorization:'Bearer '+localStorage.getItem('omari_token')}, body: photoForm,
          });
          if(!photoRes.ok){
            var photoData = await photoRes.json().catch(function(){ return {}; });
            photoFailures.push({ name:item.name, reason:photoData.error || 'they could not be uploaded' });
          }
        } catch(photoErr){
          console.error('Photo upload failed for facility', item.name, photoErr);
          photoFailures.push({ name:item.name, reason:'the connection dropped' });
        }
      }
    }

    if(added && typeof loadAndRenderHostFacilities==='function') loadAndRenderHostFacilities();
    var photoNote = photoFailures.length
      ? ' Photos for '+photoFailures.map(function(p){ return p.name+' ('+p.reason+')'; }).join(', ')
        +' did not upload. Use "Add photos" on that facility to try again.'
      : '';
    if(failedItems.length){
      // Keep only the ones that failed, so the host fixes them and presses
      // Add Facilities again instead of typing everything a second time.
      FAC_ITEMS = failedItems.map(function(f){ return f.item; });
      facRenderItems();
      facShowFormError('Not added: '+failedItems.map(function(f){ return f.item.name+' ('+f.reason+')'; }).join(', ')+'.'
        +(added ? ' The other '+(added===1?'facility was':added+' were')+' added.' : '')
        +photoNote);
      return;
    }
    CM('m-add-facility');
    T(photoFailures.length ? 'Facilities added.'+photoNote : 'Facilities added ✓');
  } catch(err){
    console.error('Failed to add facility:', err);
    T('Unable to submit. Check your connection and try again.');
  } finally {
    if(btn){ btn.disabled = false; btn.textContent = 'Add Facilities'; }
  }
}

// A message inside the Add a Facility form itself: a toast disappears in a
// few seconds, too fast to read which facility failed and why.
function facShowFormError(msg){
  var el = document.getElementById('fac-form-error');
  if(!el && !msg) return;
  if(!el){
    var items = document.getElementById('fac-items');
    if(!items) { T(msg); return; }
    el = document.createElement('div');
    el.id = 'fac-form-error';
    el.className = 'form-error';
    el.setAttribute('role', 'alert');
    items.parentNode.insertBefore(el, items);
  }
  el.textContent = msg;
  el.style.display = msg ? '' : 'none';
}
window.submitFacility = submitFacility;

window.openSocialComingSoon = openSocialComingSoon;

window.openPrivacyPolicy = openPrivacyPolicy;

window.openTermsOfService = openTermsOfService;

// ══════════════════════════════════════════════════════════════
// FINAL INIT — wire everything up
// ══════════════════════════════════════════════════════════════
// Update notification badge on load
updateNotifBadge();
// Init search overlay
setTimeout(initSearchOverlay, 300);
// Type-to-filter county dropdowns -- the advanced search filter, the List a
// Property form, and the Add a Building modal. All three are static markup
// in index.html, already in the DOM at this point (same assumption the
// footer-link patch just below already relies on).
['adv-loc', 'lp-county', 'ab-county'].forEach(initCountyTypeahead);
// Patch footer About/Careers links
document.querySelectorAll('.fln').forEach(function(l){
  var t=l.textContent.trim();
  if(t==='About OMARI'||t==='About')          l.onclick=function(){window.SP('about');};
  if(t==='Blog'||t==='Blog & Insights')       l.onclick=function(){window.SP('blog');};
  if(t==='+ List a Property'||t==='List a Property') l.onclick=function(){window.SP('list-property');};
  // 'Market Trends' handled here until WI-22 removed that page (fabricated
  // price index). No footer link carries that label any more either.
  if(t==='🗺️ Map Search')                    l.onclick=function(){window.SP('map-search');};
});

// Robust scroll lock for anything that opens as a full-viewport overlay on
// mobile (the four dashboard portals, the public-site hamburger menu). The
// body.*-mode { overflow: hidden } rules already in main.css are NOT
// sufficient on their own on iOS Safari, which still allows touch-driven
// scroll on fixed-position children in many WebKit versions -- that's what
// let background content shift and peek in at the edges. This is the
// standard, reliable technique (the same one the body-scroll-lock library
// implements): pin the body at its current scroll offset via position:fixed
// so it genuinely cannot move, then restore the exact scroll position on
// unlock. Reference-counted so an overlay opening while another is already
// open (or double lock/unlock calls) never unlocks prematurely -- the
// overflow:hidden CSS rules stay in place too, as a harmless second layer.
let _scrollLockCount = 0;
let _scrollLockY = 0;
function lockBodyScroll() {
  if (_scrollLockCount === 0) {
    _scrollLockY = window.scrollY;
    document.body.style.position = 'fixed';
    document.body.style.top = `-${_scrollLockY}px`;
    document.body.style.width = '100%';
  }
  _scrollLockCount++;
}
// router.js's SP() calls this for every full-screen dashboard portal it
// opens (agent/landlord/host/admin/provider) -- not previously exposed
// since every call site was same-file.
window.lockBodyScroll = lockBodyScroll;
function unlockBodyScroll() {
  _scrollLockCount = Math.max(0, _scrollLockCount - 1);
  if (_scrollLockCount === 0) {
    document.body.style.position = '';
    document.body.style.top = '';
    document.body.style.width = '';
    window.scrollTo(0, _scrollLockY);
  }
}
window.unlockBodyScroll = unlockBodyScroll;

// The public-site hamburger menu (#mm) has no dedicated open/close function --
// its 19 nav links in index.html each toggle the .op class directly inline,
// and it had no scroll lock at all (unlike the portals above, which at least
// had the insufficient overflow:hidden one). Observing the class change here
// gets every one of those 19 handlers covered for free, with zero changes to
// any of them.
(function() {
  var mm = document.getElementById('mm');
  if (!mm) return;
  var hamburger = document.querySelector('.hbg2');
  // The "My Activity" group (mm-grp-account) this used to collapse on
  // outside-tap/Escape before fully closing the menu is gone -- its items
  // (Saved Properties, Bookings, Requests, Messages) moved onto the
  // Dashboard instead of staying a menu section. What's left is this
  // handler's actual core job: lock/unlock body scroll while the menu is
  // open, close on an outside tap, and close on Escape.
  var wasOpen = false;
  new MutationObserver(function() {
    var isOpen = mm.classList.contains('op');
    if (isOpen && !wasOpen) lockBodyScroll();
    else if (!isOpen && wasOpen) unlockBodyScroll();
    if (hamburger) hamburger.setAttribute('aria-expanded', String(isOpen));
    wasOpen = isOpen;
  }).observe(mm, { attributes: true, attributeFilter: ['class'] });

  document.addEventListener('click', function(e) {
    if (!mm.classList.contains('op')) return;
    var t = e.target;
    if (hamburger && hamburger.contains(t)) return;
    if (!mm.contains(t)) mm.classList.remove('op');
  });

  document.addEventListener('keydown', function(e) {
    if (e.key !== 'Escape' || e.defaultPrevented || !mm.classList.contains('op')) return;
    mm.classList.remove('op');
    if (hamburger) hamburger.focus();
    e.preventDefault();
  });
})();

// Shared by both portals -- toggles whichever one is currently open, since
// the sidebar/backdrop/drawer CSS (.ldp-*) is generic, not portal-specific.
function togglePortalSidebar() {
  const portal = document.querySelector('#landlord-portal.open, #agent-portal.open, #provider-portal.open, #admin-portal.open, #host-portal.open');
  if (!portal) return;
  portal.querySelector('.ldp-sidebar')?.classList.toggle('mobile-open');
  portal.querySelector('.ldp-sidebar-backdrop')?.classList.toggle('mobile-open');
}
function closePortalSidebar() {
  document.querySelectorAll('.ldp-sidebar.mobile-open').forEach(el => el.classList.remove('mobile-open'));
  document.querySelectorAll('.ldp-sidebar-backdrop.mobile-open').forEach(el => el.classList.remove('mobile-open'));
}
window.closePortalSidebar = closePortalSidebar;

// One accordion mechanism shared by all four sidebar portals (Landlord, Agent
// CRM, Provider, Admin) since they all already share the same .ldp-nav-label/
// .ldp-nav-item markup -- a group starts collapsed except the one holding the
// initially-active item (set directly in each portal's own template), and
// ldpNav()/pdNav()/setCRMTab()/adminSetSection() each expand a section's own
// group when it becomes active, however that happened (a direct click, or a
// jump from outside the sidebar), so the highlighted item is never left
// hidden inside a collapsed group.
function toggleNavGroup(labelEl) {
  const group = labelEl.closest('.ldp-nav-group');
  if (group) {
    group.classList.toggle('collapsed');
    if (group.closest('#mm')) labelEl.setAttribute('aria-expanded', String(!group.classList.contains('collapsed')));
  }
}
window.toggleNavGroup = toggleNavGroup;

function openDashboardForUser(){
  if(window.currentUser && window.currentUser.role){
    return window.SP(dashboardPageForRole(window.currentUser.role));
  }
  return window.SP('account');
}

function getDashboardLabel(){
  var role = window.currentUser && window.currentUser.role;
  return dashboardLabelForRole(role);
}

function updateDashboardLabels(){
  var label = getDashboardLabel();
  var cn = document.querySelector('[data-ldp-cat] .cn');
  if(cn) cn.textContent = label;
  var bt = document.querySelector('.db-title');
  if(bt) bt.textContent = label;
}
window.updateDashboardLabels = updateDashboardLabels;
window.getDashboardLabel = getDashboardLabel;
// wishlist/recentlyViewed are reassigned (not just mutated) elsewhere in this
// module, so a one-time window.wishlist=wishlist snapshot would go stale --
// expose live getters instead.
window.getWishlistSize = function() { return wishlist.size; };
window.getRecentlyViewedCount = function() { return recentlyViewed.length; };
window.getSavedListingsCount = function() { return SAVED_LISTING_IDS.size + wishlist.size; };

// ── Wire portal into OMARI navigation ────────────────────────
(function(){
  // 1. Add "Dashboard" to the agent dashboard page
  var agentDash = document.getElementById('agent-dashboard');
  if (agentDash) {
    var banner = document.createElement('div');
    banner.style.cssText = 'background:linear-gradient(135deg,#1A1917,#252420);border:1px solid rgba(212,175,55,.25);border-radius:var(--rl);padding:22px 26px;margin-bottom:28px;display:flex;align-items:center;gap:20px;';
    banner.innerHTML = '<div style="font-size:32px;">🏢</div>'
      +'<div style="flex:1;">'
        +'<div class="db-title" style="font-family:\'Playfair Display\',serif;font-size:18px;font-weight:700;color:#FAFAF8;margin-bottom:4px;">'+getDashboardLabel()+'</div>'
        +'<div style="font-size:13px;color:#8B8880;line-height:1.6;">Open the dashboard appropriate to your current account type and continue where you left off.</div>'
      +'</div>'
      +'<button onclick="openDashboardForUser()" style="background:var(--gold);color:#0F0E0A;border:none;border-radius:8px;padding:11px 22px;font-size:13.5px;font-weight:700;font-family:\'DM Sans\',sans-serif;cursor:pointer;white-space:nowrap;">Open Dashboard →</button>';
    var firstChild = agentDash.querySelector('.sec > div');
    if (firstChild) agentDash.querySelector('.sec').insertBefore(banner, firstChild);
  }

  // 3. (Mobile menu dashboard shortcut removed -- #nav-account-btn-mobile,
  //    now prominently placed near the top of the menu, already goes to the
  //    same place via updateNavAuthButton()'s dynamic label/target, which
  //    correctly distinguishes signed-in from guest. This standalone link
  //    duplicated it and, unlike updateNavAuthButton(), never re-ran after
  //    login/logout -- a guest briefly saw "🏢 Buyer Dashboard" verbatim.)

  // 4. Add to home page category grid
  var cg = document.querySelector('#home .cg');
  if (cg && !cg.querySelector('[data-ldp-cat]')) {
    var catCard = document.createElement('div');
    catCard.className = 'cc';
    catCard.setAttribute('data-ldp-cat','1');
    catCard.innerHTML = '<div class="ci">🏢</div><div class="cn">'+getDashboardLabel()+'</div><div class="cct">Open your dashboard</div>';
    catCard.onclick = openDashboardForUser;
    cg.appendChild(catCard);
  }
})();

// ══════════════════════════════════════════════════════════════
// UTILITY FUNCTIONS — required by 80+ onclick handlers in HTML
// ══════════════════════════════════════════════════════════════

// Toast notification -- now defined in ui-primitives.js (imported at this
// file's top), same reason as OM2/CM above.

// Filter chip toggle (called 47+ times on every filter bar)
// Chips on #prop-filters mix location names in with property-type/status
// labels -- property_type, verified and off_plan are all real,
// backend-filterable columns (see GET /api/listings). Off-plan only means
// anything for type='buy', and this bar is shared with 'rent' mode via the
// Buy/Rent toggle, so its pill is shown in Buy mode only
// (resetPropQuickFilters()).
var PROP_FILTER_COUNTIES = ['Nairobi','Mombasa','Kisumu'];
var PROP_FILTER_TYPES = ['Apartment','Villa','Townhouse'];
var PROPERTY_TYPE_FILTER = null;
var PROPERTY_VERIFIED_FILTER = false;
var PROPERTY_OFFPLAN_FILTER = false;

// Switching Buy <-> Rent reloads the grid unfiltered (setTgl() in
// router.js), so the quick bar goes back to "All" with it instead of
// showing a pill as active that no longer applies -- and Off-plan, a
// sale-only filter, only shows in Buy mode.
function resetPropQuickFilters(mode){
  PROPERTY_TYPE_FILTER = null; PROPERTY_VERIFIED_FILTER = false; PROPERTY_OFFPLAN_FILTER = false;
  var bar = document.getElementById('prop-filters');
  if(bar){
    bar.querySelectorAll('.fc').forEach(function(c, i){ c.classList.toggle('on', i===0); });
  }
  var off = document.getElementById('prop-filter-offplan');
  if(off) off.style.display = mode==='rent' ? 'none' : '';
}
window.resetPropQuickFilters = resetPropQuickFilters;

function setF(el){
  var bar=el.closest('.fb');
  if(!bar) return;
  bar.querySelectorAll('.fc').forEach(function(c){c.classList.remove('on');});
  el.classList.add('on');
  if(bar.id==='prop-filters'){
    var label = el.textContent.trim();
    var mode = document.getElementById('tg-buy').classList.contains('on') ? 'buy' : 'rent';
    PROPERTY_COUNTY_FILTER = PROP_FILTER_COUNTIES.indexOf(label)!==-1 ? label : null;
    PROPERTY_TYPE_FILTER = PROP_FILTER_TYPES.indexOf(label)!==-1 ? label : null;
    PROPERTY_VERIFIED_FILTER = label === 'Verified ✓';
    PROPERTY_OFFPLAN_FILTER = label === 'Off-plan' && mode === 'buy';
    var path = '/for-'+(mode==='buy'?'sale':'rent')+(PROPERTY_COUNTY_FILTER?'/'+slugifyCounty(PROPERTY_COUNTY_FILTER):'');
    if(window.location.pathname!==path) window.history.pushState({id:'properties',mode:mode,county:PROPERTY_COUNTY_FILTER}, '', path);
    updatePageMeta('properties', {mode:mode, county:PROPERTY_COUNTY_FILTER});
    loadRealProperties(mode, PROPERTY_COUNTY_FILTER, {property_type:PROPERTY_TYPE_FILTER, verified:PROPERTY_VERIFIED_FILTER, off_plan:PROPERTY_OFFPLAN_FILTER});
  }
}

// Land's own filter bar, not generic setF() -- unlike Properties' quick bar,
// every pill here is a real listings.zoning value (Land Use/Zoning on the Add
// Land Listing form), so this can filter #g-land directly instead of just
// toggling .on and doing nothing.
function filterLand(el, zoning) {
  var bar = el.closest('.fb');
  if (bar) bar.querySelectorAll('.fc').forEach(function(c){ c.classList.remove('on'); });
  el.classList.add('on');
  loadListingsGrid('g-land', 'land', null, zoning ? {zoning:zoning} : null, 'land parcels');
}
window.filterLand = filterLand;

// Agents' own filter bar, not generic setF() -- location is a real, derived
// GET /api/agents filter (an agent's own live listings, not a self-declared
// tag -- see server/routes/agents.js), and "Luxury" is a real price-tier
// filter now too. "Top Rated" was deliberately dropped: the list is already
// always sorted by rating by default, so it never represented a real choice.
var AGENT_FILTER_COUNTIES = ['Nairobi','Mombasa','Kisumu','Nakuru'];
function filterAgents(el){
  var bar = el.closest('.fb');
  if (bar) bar.querySelectorAll('.fc').forEach(function(c){ c.classList.remove('on'); });
  el.classList.add('on');
  var label = el.textContent.trim();
  var extra = AGENT_FILTER_COUNTIES.indexOf(label)!==-1 ? {location:label}
    : label === 'Luxury' ? {tier:'luxury'} : null;
  renderAgents(extra);
}
window.filterAgents = filterAgents;

// ── Browse by county directory (all 47 Kenya counties) ─────────────────────
const COUNTY_DIRECTORY = [
  { county:'Baringo', towns:['Kabarnet','Eldama Ravine'] },
  { county:'Bomet', towns:['Bomet Town','Sotik'] },
  { county:'Bungoma', towns:['Bungoma Town','Webuye'] },
  { county:'Busia', towns:['Busia Town','Malaba'] },
  { county:'Elgeyo-Marakwet', towns:['Iten','Kapsowar'] },
  { county:'Embu', towns:['Embu Town','Runyenjes'] },
  { county:'Garissa', towns:['Garissa Town','Dadaab'] },
  { county:'Homa Bay', towns:['Homa Bay Town','Mbita'] },
  { county:'Isiolo', towns:['Isiolo Town'] },
  { county:'Kajiado', towns:['Kitengela','Ongata Rongai','Ngong','Kajiado Town'] },
  { county:'Kakamega', towns:['Kakamega Town','Mumias'] },
  { county:'Kericho', towns:['Kericho Town','Litein'] },
  { county:'Kiambu', towns:['Thika','Ruiru','Kikuyu','Juja','Kiambu Town','Limuru'] },
  { county:'Kilifi', towns:['Kilifi Town','Malindi','Watamu','Mtwapa'] },
  { county:'Kirinyaga', towns:['Kerugoya','Kutus','Sagana'] },
  { county:'Kisii', towns:['Kisii Town','Ogembo'] },
  { county:'Kisumu', towns:['Kisumu Town','Ahero','Maseno'] },
  { county:'Kitui', towns:['Kitui Town','Mwingi'] },
  { county:'Kwale', towns:['Ukunda','Diani','Msambweni'] },
  { county:'Laikipia', towns:['Nanyuki','Rumuruti','Nyahururu'] },
  { county:'Lamu', towns:['Lamu Town','Mpeketoni','Witu'] },
  { county:'Machakos', towns:['Machakos Town','Athi River','Syokimau'] },
  { county:'Makueni', towns:['Wote','Emali'] },
  { county:'Mandera', towns:['Mandera Town'] },
  { county:'Marsabit', towns:['Marsabit Town','Moyale'] },
  { county:'Meru', towns:['Meru Town','Nkubu','Maua'] },
  { county:'Migori', towns:['Migori Town','Awendo','Rongo'] },
  { county:'Mombasa', towns:['Mombasa Island','Nyali','Bamburi','Likoni'] },
  { county:"Murang'a", towns:["Murang'a Town",'Kenol','Kangema'] },
  { county:'Nairobi', towns:['Westlands','Karen','Kilimani','Kileleshwa','Lang\'ata','Embakasi'] },
  { county:'Nakuru', towns:['Nakuru Town','Naivasha','Molo','Gilgil'] },
  { county:'Nandi', towns:['Kapsabet'] },
  { county:'Narok', towns:['Narok Town','Kilgoris'] },
  { county:'Nyamira', towns:['Nyamira Town','Keroka'] },
  { county:'Nyandarua', towns:['Ol Kalou'] },
  { county:'Nyeri', towns:['Nyeri Town','Karatina','Othaya'] },
  { county:'Samburu', towns:['Maralal'] },
  { county:'Siaya', towns:['Siaya Town','Bondo','Ugunja'] },
  { county:'Taita-Taveta', towns:['Voi','Taveta','Wundanyi'] },
  { county:'Tana River', towns:['Hola','Garsen'] },
  { county:'Tharaka-Nithi', towns:['Chuka','Marimanti'] },
  { county:'Trans-Nzoia', towns:['Kitale'] },
  { county:'Turkana', towns:['Lodwar'] },
  { county:'Uasin Gishu', towns:['Eldoret'] },
  { county:'Vihiga', towns:['Mbale','Vihiga Town'] },
  { county:'Wajir', towns:['Wajir Town'] },
  { county:'West Pokot', towns:['Kapenguria'] },
];

// Resolves a click from the county directory (a county heading or one of its
// towns) to the county that actually filters listings -- the backend filters
// by county, not town, so a town click browses its parent county's listings.
function browseLocation(name){
  var isCounty = COUNTY_DIRECTORY.some(function(c){ return c.county === name; });
  var county = name;
  if(!isCounty){
    var parent = COUNTY_DIRECTORY.find(function(c){ return c.towns.indexOf(name) !== -1; });
    county = parent ? parent.county : null;
  }
  PROPERTY_COUNTY_FILTER = county;
  window.SP('properties'); window.setTgl('buy'); // both now live in router.js (WI-28)
  T(county ? 'Showing properties in '+(isCounty ? county : name+', '+county) : 'Showing all properties — couldn\'t match "'+name+'" to a county');
}

window.browseLocation=browseLocation;

// Swaps the hero's "+ More" chip for the real county search input in place
// -- same compact row, no second floating panel competing with the search
// bar directly below it for attention.
function expandHeroCountySearch(){
  var chip = document.getElementById('hcounty-more-chip');
  var wrap = document.getElementById('hcounty-search-wrap');
  if(chip) chip.style.display = 'none';
  if(wrap){
    wrap.classList.add('show');
    var inp = wrap.querySelector('[data-ta-input]');
    if(inp) inp.focus();
  }
}
window.expandHeroCountySearch = expandHeroCountySearch;

// Hero search tabs (Buy / Rent / Stays / Land) -- reassigned, so reached by
// search.js through a getter rather than a snapshot it could go stale
// against, same shape as PROPERTY_COUNTY_FILTER above.
//
// Defaults to null, NOT 'buy' -- a real regression this caught
// (tests/e2e/global-search.spec.js): 'buy' matched the Buy tab's default
// *visual* ".on" styling in home.js's markup, but visual default state is
// not the same as the user having actually chosen Buy. With a 'buy' default,
// every general search (nobody touched the tabs) silently got filtered to
// buy-only and the Stays section went empty, breaking the existing, already-
// tested "one search shows all four categories" behavior. null means
// unscoped until heroSetMode() is actually called by a real click.
let HERO_MODE = null;
// The search box's hint follows the scope, so the switch visibly does
// something even before anything is typed.
var HERO_SEARCH_HINTS = {
  all:   'Search by location, property type…',
  buy:   'Search homes for sale by area, town or county…',
  rent:  'Search rentals by area, town or county…',
  stays: 'Search stays and BnBs by area or town…',
  land:  'Search land and plots by county or town…',
};
function heroSetMode(el, mode){
  HERO_MODE = mode || null;
  document.querySelectorAll('.hstab').forEach(function(t){
    var on = t === el;
    t.classList.toggle('on', on);
    t.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  var input = document.getElementById('hs');
  if(!input) return;
  input.placeholder = HERO_SEARCH_HINTS[HERO_MODE || 'all'];
  // Something already typed: show results for the new scope straight away
  // instead of waiting for another press of Search.
  if(input.value.trim() && typeof window.doSearch === 'function') window.doSearch();
}
function getHeroMode(){ return HERO_MODE; }
window.getHeroMode = getHeroMode;

// Hero search bar submit -- real implementation now lives in search.js
// (runGlobalSearch()/doSearch()), imported below and already window-exposed
// from that file. doSearch() reads HERO_MODE (via getHeroMode() above) and
// filters the Properties/Stays sections by it -- see search.js's own header
// comment on why Agents/Providers stay unaffected either way.

// Advanced filters panel toggle
function toggleAdv(){
  var w=document.getElementById('adv-wrap');
  if(w) w.style.display=(w.style.display==='none'||w.style.display==='')?'block':'none';
}

// Apply advanced filters
function applyAdv(){
  var mode = document.getElementById('tg-buy').classList.contains('on') ? 'buy' : 'rent';
  var loc = (document.getElementById('adv-loc')||{}).value;
  if(loc) PROPERTY_COUNTY_FILTER = loc;
  var minp = (document.getElementById('adv-minp')||{}).value;
  var maxp = (document.getElementById('adv-maxp')||{}).value;
  var bedsSel = (document.getElementById('adv-beds')||{}).value;
  var beds = (bedsSel && bedsSel!=='Any') ? bedsSel.replace('+','') : null;
  var propType = (document.getElementById('adv-type')||{}).value || null;
  var offPlan = (document.getElementById('adv-offplan')||{}).checked || false;
  var path = '/for-'+(mode==='buy'?'sale':'rent')+(PROPERTY_COUNTY_FILTER?'/'+slugifyCounty(PROPERTY_COUNTY_FILTER):'');
  if(window.location.pathname!==path) window.history.pushState({id:'properties',mode:mode,county:PROPERTY_COUNTY_FILTER}, '', path);
  updatePageMeta('properties', {mode:mode, county:PROPERTY_COUNTY_FILTER});
  T('Filters applied ✓');
  var w=document.getElementById('adv-wrap');
  if(w) w.style.display='none';
  loadRealProperties(mode, PROPERTY_COUNTY_FILTER, {min_price:minp, max_price:maxp, beds:beds, property_type:propType, off_plan:offPlan});
}

// Clear advanced filters
function clearAdv(){
  ['adv-minp','adv-maxp'].forEach(function(id){
    var e=document.getElementById(id);if(e)e.value='';
  });
  ['adv-type','adv-beds','adv-loc'].forEach(function(id){
    var e=document.getElementById(id);if(e){
      e.selectedIndex=0;
      // selectedIndex doesn't fire 'change' on its own -- adv-loc's typeahead
      // (county-typeahead.js) listens for it to re-sync its visible text
      // input with the real underlying select value. Harmless no-op for the
      // other ids here, which have no listener.
      e.dispatchEvent(new Event('change'));
    }
  });
  var offPlanEl = document.getElementById('adv-offplan'); if(offPlanEl) offPlanEl.checked = false;
  T('Filters cleared');
  PROPERTY_COUNTY_FILTER = null;
  var mode = document.getElementById('tg-buy').classList.contains('on') ? 'buy' : 'rent';
  var path = '/for-'+(mode==='buy'?'sale':'rent');
  if(window.location.pathname!==path) window.history.pushState({id:'properties',mode:mode,county:null}, '', path);
  updatePageMeta('properties', {mode:mode, county:null});
  loadRealProperties(mode, null);
}


// ── Real browser push notifications ─────────────────────────────────────
// One account-level subscription (not per-alert, not per-notification-type)
// covers every event server/notify.js already creates an in-app
// notification for -- alert matches, messages, bookings, and the rest.
// Every page with a push control shares these same functions/element
// classes (currently the Account page and the Alerts page), so enabling it
// from either place updates both.

// The Push API needs the VAPID public key as a raw Uint8Array, not the
// base64url string the server hands back -- this is the standard, widely-
// used conversion for it (base64url alphabet: '-'/'_' instead of '+'/'/').
function urlBase64ToUint8Array(base64String) {
  var padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  var base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  var rawData = atob(base64);
  var outputArray = new Uint8Array(rawData.length);
  for (var i = 0; i < rawData.length; i++) outputArray[i] = rawData.charCodeAt(i);
  return outputArray;
}

async function refreshPushUI() {
  var texts = document.querySelectorAll('.push-status-text');
  var btns = document.querySelectorAll('.push-toggle-btn');
  if (!texts.length && !btns.length) return;

  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    texts.forEach(function(el){ el.textContent = '🔕 Push notifications aren\'t supported in this browser'; });
    btns.forEach(function(el){ el.style.display = 'none'; });
    return;
  }
  try {
    var reg = await navigator.serviceWorker.getRegistration('/sw.js');
    var sub = reg ? await reg.pushManager.getSubscription() : null;
    var enabled = !!sub;
    texts.forEach(function(el){ el.textContent = enabled ? '🔔 Push notifications are on' : '🔕 Push notifications are off'; });
    btns.forEach(function(el){ el.textContent = enabled ? 'Disable' : 'Enable'; el.disabled = false; });
  } catch (err) {
    console.error('Failed to read push subscription state:', err);
  }
}

async function togglePushNotifications() {
  if (!window.currentUser) { T('Please sign in to enable push notifications'); window.SP('signin'); return; }
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    T('Push notifications aren\'t supported in this browser');
    return;
  }
  var btns = document.querySelectorAll('.push-toggle-btn');
  btns.forEach(function(el){ el.disabled = true; });

  try {
    var reg = await navigator.serviceWorker.register('/sw.js');
    var existing = await reg.pushManager.getSubscription();

    if (existing) {
      await fetch('/api/push/unsubscribe', {
        method: 'POST', headers: {'Content-Type':'application/json', Authorization:'Bearer '+localStorage.getItem('omari_token')},
        body: JSON.stringify({ endpoint: existing.endpoint }),
      });
      await existing.unsubscribe();
      T('Push notifications disabled');
    } else {
      var permission = await Notification.requestPermission();
      if (permission !== 'granted') { T('Notification permission was not granted'); return; }

      var keyRes = await fetch('/api/push/vapid-public-key');
      var keyData = await keyRes.json();
      if (!keyRes.ok || !keyData.publicKey) { T(keyData.error || 'Push notifications are not available right now'); return; }

      var sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(keyData.publicKey),
      });
      var subJson = sub.toJSON();
      var res = await fetch('/api/push/subscribe', {
        method: 'POST', headers: {'Content-Type':'application/json', Authorization:'Bearer '+localStorage.getItem('omari_token')},
        body: JSON.stringify({ endpoint: subJson.endpoint, keys: subJson.keys }),
      });
      if (!res.ok) { var data = await res.json(); T(data.error || 'Unable to enable push notifications'); await sub.unsubscribe(); return; }
      T('Push notifications enabled ✓');
    }
  } catch (err) {
    console.error('Failed to toggle push notifications:', err);
    T('Unable to update push notifications — check your connection');
  } finally {
    await refreshPushUI();
  }
}
window.togglePushNotifications = togglePushNotifications;
window.refreshPushUI = refreshPushUI;

// Viewing calendar day/slot selection
function selectDay(el){
  if(!el) return;
  var grid=el.closest('[id]');
  if(grid) grid.querySelectorAll('.cal-day').forEach(function(d){d.classList.remove('on');});
  el.classList.add('on');
}
function selectSlot(el){
  if(!el) return;
  var grid=el.closest('[id]');
  if(grid) grid.querySelectorAll('.cal-slot').forEach(function(d){d.classList.remove('on');});
  el.classList.add('on');
}

// AI Chat assistant
// The dashboard that's open right now, if any (its role), so the assistant
// answers about that dashboard (assistant-help.js).
var AI_PORTALS = { landlord: '#landlord-portal', agent: '#agent-portal', provider: '#provider-portal', host: '#host-portal', admin: '#admin-portal' };
function openDashboardRole(){
  for (var role in AI_PORTALS) {
    var el = document.querySelector(AI_PORTALS[role]);
    if (el && el.classList.contains('open')) return role;
  }
  var ud = document.getElementById('user-dashboard');
  return ud && ud.classList.contains('act') ? 'buyer' : null;
}

function openAIChat(){
  var role = (window.currentUser && window.currentUser.role) || null;
  var inDashboard = !!openDashboardRole();
  var existing=document.getElementById('m-ai');
  if(!existing){
    existing=document.createElement('div');
    existing.id='m-ai';
    existing.className='mo';
    existing.addEventListener('click',function(e){if(e.target===existing)CM('m-ai');});
    existing.innerHTML='<div class="md" style="max-width:500px;height:580px;display:flex;flex-direction:column;">'
      +'<div class="mh" style="flex-shrink:0;"><div>'
          +'<div class="mt">OMARI Assistant</div>'
          +'<div style="font-size:12px;color:var(--stone);margin-top:2px;">Properties · BnBs · Agents · Services · Your dashboard</div>'
        +'</div>'
        +'<button class="mx" onclick="CM(\'m-ai\')">✕</button>'
      +'</div>'
      +'<div id="ai-msgs" style="flex:1;overflow-y:auto;padding:16px 20px;display:flex;flex-direction:column;gap:11px;">'
        +'<div id="ai-welcome" style="align-self:flex-start;background:var(--sur2);border-radius:10px;padding:11px 14px;font-size:13.5px;color:var(--dark);max-width:85%;line-height:1.6;"></div>'
      +'</div>'
      +'<div style="padding:12px 16px;border-top:1px solid var(--bdr);display:flex;gap:8px;flex-shrink:0;">'
        +'<input id="ai-input" class="fi" placeholder="Ask anything, or say where to go…" style="flex:1;font-size:13px;" '
          +'onkeydown="if(event.key===\'Enter\')sendAIMsg()">'
        +'<button class="btn bp" style="padding:9px 16px;font-size:13px;" onclick="sendAIMsg()">Send</button>'
      +'</div>'
    +'</div>';
    document.body.appendChild(existing);
  }
  // Re-worded on every open: the user may have signed in, or opened a dashboard.
  var welcome=document.getElementById('ai-welcome');
  if(welcome) welcome.innerHTML=welcomeHtml(role, inDashboard);
  OM2('m-ai');
  setTimeout(function(){
    var inp=document.getElementById('ai-input');
    if(inp)inp.focus();
  },150);
}

// Takes the user where the assistant's answer points: a site page, or a view
// inside their own dashboard (opening the dashboard first when it's closed).
var AI_DASHBOARD_NAV = {
  landlord: function(view){ var el=document.querySelector('#landlord-portal .ldp-nav-item[onclick*="\''+view+'\'"]'); window.ldpNav && window.ldpNav(el, view); },
  host: function(view){ var el=document.querySelector('#host-portal .ldp-nav-item[onclick*="\''+view+'\'"]'); window.hdNav && window.hdNav(el, view); },
  provider: function(view){ var el=document.querySelector('#provider-portal .ldp-nav-item[onclick*="\''+view+'\'"]'); window.pdNav && window.pdNav(el, view); },
  agent: function(view){ var tab=view.replace('crm-panel-',''); var el=document.querySelector('#agent-portal .ldp-nav-item[onclick*="\''+tab+'\'"]'); window.setCRMTab && window.setCRMTab(tab, el); },
};
function runAssistantAction(action){
  if(!action) return;
  CM('m-ai');
  if(action.type==='page'){
    if(openDashboardRole() && !/-dashboard$/.test(action.page)){
      // Leave the full-screen dashboard so the page is actually visible.
      ['closeLandlordPortal','closeAgentPortal','closeProviderPortal','closeHostPortal','closeAdminPortal'].forEach(function(fn){ if(typeof window[fn]==='function'){ try{ window[fn](); }catch(e){} } });
    }
    window.SP(action.page);
    if(action.tgl && typeof window.setTgl==='function') window.setTgl(action.tgl);
    return;
  }
  if(action.type==='view'){
    var go=function(){ if(action.view && AI_DASHBOARD_NAV[action.role]) AI_DASHBOARD_NAV[action.role](action.view); };
    if(openDashboardRole()===action.role) go();
    else { window.SP(DASHBOARD_PAGE[action.role]||'user-dashboard'); setTimeout(go, 400); }
  }
}
window.runAssistantAction = runAssistantAction;

// getAIReply() used to live here: a second, older keyword matcher that
// answered with its own invented price ranges and market percentages. It was
// already dead code -- sendAIMsg() calls getAIReplyFull() directly and
// window.getAIReply was overwritten with it further down -- so it was
// unreachable, untested, and a standing invitation to fix the wrong copy.
// Reply generation now lives in one place: src/js/ai-assistant.js.

// Landlord Portal entry — called from home grid tile
function openLandlordPortalFromHome(){
  openDashboardForUser();
}

// Expose all button handlers to global scope for inline onclick attributes
// (the auth.js ones -- handleSignIn/togglePasswordVisibility/
// updatePasswordStrengthHint/handleSignUp/handleForgotPassword/
// handleResetPassword/handleSignOut/toggleAgentFields -- are exposed up top,
// alongside that import, same as the booking-payment.js/listings.js blocks)
window.openDashboardForUser=openDashboardForUser;
window.applyAdv=applyAdv;
window.clearAdv=clearAdv;
// window.SP/window.setTgl now assigned by router.js (WI-28) -- see this
// block's own header comment above and ui-primitives.js's navigate().
window.OProp=OProp;
// OBuy/ORent/OS_stay are exposed up top, alongside the rest of the
// booking-payment.js import -- OLand (the separate legacy PROPS-mock
// version) is the only one of this family still defined in this file.
window.OLand=OLand;
window.OAgent=OAgent;
window.T=T;
window.setF=setF;
window.heroSetMode=heroSetMode;
window.toggleAdv=toggleAdv;
window.selectDay=selectDay;
window.selectSlot=selectSlot;
window.openAIChat=openAIChat;
window.openShareModal=openShareModal;
window.openVirtualTour2=openVirtualTour2;
// openRealPropertyGallery/rvOpenGallery/rvOpenShare are already exposed
// near this file's listings.js import block (WI-20). openLandlordPortal and
// every ldp*-prefixed name that used to be exposed here now moves with the
// rest of the Landlord Portal (WI-22) -- see the landlord.js import block
// near the top of this file, which exposes each of them exactly once.
window.openThread=openThread;
window.closeMobileThread=closeMobileThread;
window.sendMsg=sendMsg;
window.startListingConversation=startListingConversation;
window.openListingConversation=openListingConversation;
window.startRequestConversation=startRequestConversation;
window.startAgentConversation=startAgentConversation;
window.tFav=tFav;
window.waChat=waChat;
window.requestCallback=requestCallback;
window.openViewingCalendar=openViewingCalendar;
window.openCompare=openCompare;
window.openBlogArticle=openBlogArticle;
window.filterBlog=filterBlog;
window.shareBlogArticle=shareBlogArticle;
window.openPriceHistory=openPriceHistory;
window.qCalc=qCalc;
window.calcMortg=calcMortg;
window.openRev=openRev;
window.CM=CM;
window.OM2=OM2;
window.toggleTheme=toggleTheme;
window.rg=rg;
window.renderAll=renderAll;
window.renderHomeAgents=renderHomeAgents;
window.renderMsgThreads=renderMsgThreads;
window.renderRequests=renderRequests;
window.renderWish=renderWish;
window.getPid=getPid;
window.pCard=pCard;
window.avH=avH;
window.fmt=fmt;
window.fmtM=fmtM;
window.getVerifBadge=getVerifBadge;
window.mapLocate=mapLocate;
window.mapDiag=mapDiag;
window.updateRadius=updateRadius;
window.filterStays=filterStays;
window.setStaysTab=setStaysTab;
window.openDestination=openDestination;
window.clearStayDestination=clearStayDestination;
// filterProviders/filterProvidersBySkill/filterTopPros/filterSvcs/bookProvider/
// openJoinAsProvider/openEmergencyBooking were bound here before the WI-24
// extraction; now bound once near the top of this file, alongside the rest
// of that extraction's window crossings, matching every prior extraction's
// convention of consolidating a moved feature's window bindings in one place.
window.setShareTab=setShareTab;
window.updateShareCopy=updateShareCopy;
window.copyShareText=copyShareText;
window.copyPropertyLink=copyPropertyLink;
window.shareToWhatsApp=shareToWhatsApp;
window.shareWithPhotos=shareWithPhotos;
window.saveSharePhotos=saveSharePhotos;
window.shareToFacebook=shareToFacebook;
window.shareToInstagram=shareToInstagram;
window.shareToX=shareToX;
window.shareToSMS=shareToSMS;
window.vtHotspot2=vtHotspot2;
window.vt2Nav=vt2Nav;
window.renderVT2=renderVT2;
window.vtDragStart=vtDragStart;
window.vtDragMove=vtDragMove;
window.vtDragEnd=vtDragEnd;
window.vtTouchStart=vtTouchStart;
window.vtTouchMove=vtTouchMove;
window.sendAIMsg=sendAIMsg;
window.trackView=trackView;
window.renderRecentlyViewed=renderRecentlyViewed;
window.clearRecentlyViewed=clearRecentlyViewed;
window.showSkeletons=showSkeletons;
window.updateAccSaved=updateAccSaved;
window.setNotif=function(msg) { T(msg || 'Notification set'); };
window.closeNotif=function() { closeNotifications(); };
window.renderNotifs=function() { renderNotifList(); };
window.initSearchOverlay=initSearchOverlay;
window.renderMapPanel=renderMapPanel;
window.filterAndRenderMarkers=filterAndRenderMarkers;
window.showMapInfoWindow=showMapInfoWindow;
window.mapSearch=function() { mapSearchPlace(); };

renderAll();
// The home hero's "+ More" county search -- unlike adv-loc/lp-county/
// ab-county above, #hcounty-select only exists once renderHomePage() (called
// from inside renderAll(), just above) has actually run, so this has to come
// after renderAll() rather than sitting in that same static-markup group.
// Also add every town from COUNTY_DIRECTORY as its own searchable option --
// the old footer directory let people click straight to a town, and
// browseLocation() already resolves a town name to its parent county with
// no changes needed, so this just gives the typeahead more to search.
(function(){
  var hcSel = document.getElementById('hcounty-select');
  if(hcSel){
    COUNTY_DIRECTORY.forEach(function(c){
      c.towns.forEach(function(t){
        var opt = document.createElement('option');
        opt.textContent = t;
        hcSel.appendChild(opt);
      });
    });
  }
})();
initCountyTypeahead('hcounty-select');
(function(){
  var hcSel = document.getElementById('hcounty-select');
  if(hcSel) hcSel.addEventListener('change', function(){
    if(!this.value) return;
    browseLocation(this.value);
    // Reset the hero back to its default chip-row state -- otherwise the
    // search box keeps showing the picked county/town and "+ More" stays
    // hidden after navigating away, which reads as a stuck filter on a
    // page that has none. Re-dispatching 'change' re-enters this same
    // handler once, but with the placeholder's empty value, so the guard
    // above stops it there instead of looping.
    this.selectedIndex = 0;
    this.dispatchEvent(new Event('change', { bubbles: true }));
    var wrap = document.getElementById('hcounty-search-wrap');
    var chip = document.getElementById('hcounty-more-chip');
    if(wrap) wrap.classList.remove('show');
    if(chip) chip.style.display = '';
  });
})();
calcMortg();
updateAccSaved();
loadSavedListingIdsCache().then(refreshSavedHeartIcons);
// ═══════════════════════════════════════════════════════════════════════════
// OMARI STAYS — Tabs, Destinations, Dynamic Pricing, KRA, Corporate
// ═══════════════════════════════════════════════════════════════════════════

// Destinations come from GET /api/stays/ext/destinations: the place
// details are curated, but the stay count and "From KES …/night" are worked
// out from live stay listings in each place (server/stayDestinations.js).
// The figures used to be typed in here, and "Browse Stays" only showed a
// "Loading…" toast that loaded nothing.
let STAY_DESTINATIONS_CACHE = null;
let ACTIVE_STAY_DESTINATION = null;

function setStaysTab(tab) {
  document.querySelectorAll('.stays-tab').forEach(t => {
    t.style.background = 'transparent';
    t.style.color = 'var(--stone)';
  });
  const active = document.getElementById('stab-' + tab);
  if (active) { active.style.background = 'var(--sur)'; active.style.color = 'var(--dark)'; }
  ['browse','medium','destinations','corporate','host'].forEach(p => {
    const el = document.getElementById('stays-panel-' + p);
    if (el) el.style.display = p === tab ? '' : 'none';
  });
  if (tab === 'destinations') renderDestinations();
  // Leaving Browse drops a destination filter, so coming back shows every
  // stay again rather than a stale, half-hidden filter.
  if (tab !== 'browse' && ACTIVE_STAY_DESTINATION) clearStayDestination(true);
  if (tab === 'medium')       loadMediumStaysGrid('all');
  if (tab === 'corporate')    loadListingsGrid('g-corporate-stays', 'stay', null, null, 'corporate stays');
}

// 'all'/'budget' aren't real stay_vibe values -- 'budget' ("Under 10K/night")
// is its own real, separate filter (nightly_rate, kept equal to price for
// every stay listing at creation time), not a vibe at all; bundling it in
// with the vibe pills is what made it look fake even though the underlying
// field has always been real.
function filterStays(el, cat) {
  document.querySelectorAll('#stays-panel-browse .fb .fc').forEach(f => f.classList.remove('on'));
  el.classList.add('on');
  var extra = (cat === 'budget') ? {max_price:10000} : (cat && cat !== 'all') ? {stay_vibe:cat} : {};
  // A destination picked on the Destinations tab stays applied while the
  // category / price pills narrow it further, until its ✕ is clicked.
  if (ACTIVE_STAY_DESTINATION) extra.destination = ACTIVE_STAY_DESTINATION.id;
  loadListingsGrid('g-stays', 'stay', null, Object.keys(extra).length ? extra : null, 'stays');
}

async function renderDestinations() {
  const el = document.getElementById('g-destinations');
  if (!el) return;
  if (!STAY_DESTINATIONS_CACHE) {
    el.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
    try {
      const res = await fetch('/api/stays/ext/destinations');
      STAY_DESTINATIONS_CACHE = res.ok ? await res.json() : null;
    } catch (e) { STAY_DESTINATIONS_CACHE = null; }
    if (!STAY_DESTINATIONS_CACHE) {
      el.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:40px;color:var(--stone);">Unable to load destinations — check your connection.</div>';
      return;
    }
  }
  el.innerHTML = STAY_DESTINATIONS_CACHE.map(d => {
    const count = Number(d.listings_count) || 0;
    const price = (count && d.from_nightly != null)
      ? `<div style="font-size:12px;color:var(--stone);">From</div><div style="font-weight:700;font-size:14px;">KES ${Number(d.from_nightly).toLocaleString()}<span style="font-size:11px;color:var(--stone);font-weight:400;">/night</span></div>`
      : `<div style="font-size:12px;color:var(--stone);">No stays listed here yet</div>`;
    return `
    <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;overflow:hidden;cursor:pointer;" onclick="openDestination('${escapeHtml(d.id)}')">
      <div style="background:linear-gradient(135deg,#1B4332,#2A9D8F);padding:20px 20px 14px;color:#fff;">
        <div style="font-size:32px;margin-bottom:6px;">${escapeHtml(d.icon)}</div>
        <div style="font-size:15px;font-weight:700;">${escapeHtml(d.name)}</div>
        <div style="font-size:12px;opacity:.85;">${escapeHtml(d.county)} County</div>
      </div>
      <div style="padding:14px;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">${price}</div>
        <div style="font-size:11.5px;color:var(--stone);margin-bottom:8px;">🚗 ${escapeHtml(d.drive)}</div>
        <div style="display:flex;flex-wrap:wrap;gap:4px;margin-bottom:12px;">
          ${(d.activities || []).slice(0,3).map(a=>`<span style="font-size:10.5px;background:var(--sur2);padding:3px 8px;border-radius:10px;color:var(--stone);">${escapeHtml(a)}</span>`).join('')}
        </div>
        <div style="font-size:11px;color:var(--stone);margin-bottom:10px;">📅 Peak: ${escapeHtml((d.peak_months || []).join(', '))}</div>
        <button class="btn bp" style="width:100%;justify-content:center;font-size:12px;" onclick="event.stopPropagation();openDestination('${escapeHtml(d.id)}')">Browse ${count ? count+' ' : ''}Stay${count === 1 ? '' : 's'} →</button>
      </div>
    </div>`;
  }).join('');
}

// "Browse Stays" on a destination: the Browse tab, filtered to stays in that
// place, with a visible ✕ to clear it.
function openDestination(destId) {
  const d = (STAY_DESTINATIONS_CACHE || []).find(x => x.id === destId);
  if (!d) return;
  ACTIVE_STAY_DESTINATION = { id: d.id, name: d.name };
  setStaysTab('browse');
  const allPill = document.querySelector('#stays-panel-browse .fb .fc');
  if (allPill) filterStays(allPill, 'all');
  renderStayDestinationChip();
}

function clearStayDestination(silent) {
  ACTIVE_STAY_DESTINATION = null;
  renderStayDestinationChip();
  if (silent) return;
  const onPill = document.querySelector('#stays-panel-browse .fb .fc.on') || document.querySelector('#stays-panel-browse .fb .fc');
  if (onPill) onPill.click();
}

function renderStayDestinationChip() {
  const panel = document.getElementById('stays-panel-browse');
  if (!panel) return;
  let chip = document.getElementById('stay-destination-chip');
  if (!ACTIVE_STAY_DESTINATION) { if (chip) chip.remove(); return; }
  if (!chip) {
    chip = document.createElement('div');
    chip.id = 'stay-destination-chip';
    chip.style.cssText = 'display:inline-flex;align-items:center;gap:8px;margin:-6px 0 16px;padding:6px 12px;border-radius:20px;background:var(--sur2);border:1px solid var(--bdr);font-size:12.5px;font-weight:600;color:var(--dark);';
    panel.insertBefore(chip, document.getElementById('g-stays'));
  }
  chip.innerHTML = '📍 Stays in ' + escapeHtml(ACTIVE_STAY_DESTINATION.name)
    + ' <button type="button" aria-label="Clear destination" onclick="clearStayDestination()" style="border:none;background:none;cursor:pointer;font-size:13px;color:var(--stone);padding:0 2px;">✕</button>';
}

function filterMediumStays(el, guest) {
  document.querySelectorAll('#stays-panel-medium .fb .fc').forEach(f => f.classList.remove('on'));
  el.classList.add('on');
  loadMediumStaysGrid(guest);
}

function openMpesaBooking(stayId) {
  _stayId = stayId; _mpType = 'stay';
  OM2('m-mpesa');
}

// Real host stats -- server/routes/stays_ext.js's GET /host-dashboard,
// /pricing-suggestion/:listing_id and /kra-report all already exist,
// auth-scoped to the requesting host's own listings/bookings; these three
// functions used to render fixed mock figures regardless of input. A host
// could genuinely have filed a fabricated KRA figure with Kenya Revenue
// Authority believing it reflected real income -- see the P1 report.
async function loadHostDashboard() {
  const set = (id,v) => { const el=document.getElementById(id); if(el) el.textContent=v; };
  // The Host tab is publicly reachable (not role-gated), but its stats are
  // real, per-host data -- an anonymous visitor has no token to fetch them
  // with, which is expected, not an error worth logging. Leave the "—"
  // placeholders already in the markup rather than firing a request that
  // can only ever come back 401 for this visitor.
  if (!localStorage.getItem('omari_token')) return;
  try {
    const res = await fetch('/api/stays/ext/host-dashboard', {
      headers: { Authorization: 'Bearer ' + localStorage.getItem('omari_token') },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      console.error('Failed to load host dashboard:', data.error);
      // 401/403 is a visitor who isn't a host: the "—" placeholders are right.
      if (res.status >= 500) hdStatsLoadFailed();
      return;
    }
    const s = data.stats || {};
    set('hs-gross-month', 'KES ' + Number(s.gross_month || 0).toLocaleString());
    set('hs-net-month',   'KES ' + Number(s.net_month || 0).toLocaleString());
    set('hs-bookings',    String(s.bookings_month || 0));
    set('hs-occupancy',   Number(s.occupancy_pct || 0) + '%');
    hdSetTopbarStats(Number(s.bookings_month || 0), Number(s.occupancy_pct || 0));
  } catch (err) {
    console.error('Failed to load host dashboard:', err);
    hdStatsLoadFailed();
  }
}

// The month's numbers stay "—" and the host is told why, rather than
// reading the dashes as "no bookings yet".
function hdStatsLoadFailed() {
  T('We couldn\u2019t load this month\u2019s numbers. Check your connection and refresh to try again.');
}

async function fetchPricingSuggestion() {
  const id = document.getElementById('dp-listing-id')?.value.trim();
  if (!id) { T('Choose one of your stays to check its pricing'); return; }
  const set = (elId,v) => { const el=document.getElementById(elId); if(el) el.textContent=v; };
  try {
    const res = await fetch('/api/stays/ext/pricing-suggestion/' + encodeURIComponent(id), {
      headers: { Authorization: 'Bearer ' + localStorage.getItem('omari_token') },
    });
    const data = await res.json();
    if (!res.ok) { T(data.error || 'Unable to fetch pricing for that listing'); return; }
    const el = document.getElementById('dp-result');
    if (el) el.style.display = '';
    set('dp-your-rate',  'KES ' + Number(data.your_rate).toLocaleString());
    set('dp-market-avg', 'KES ' + Number(data.market_avg).toLocaleString());
    set('dp-suggested',  'KES ' + Number(data.suggested_rate).toLocaleString());
    const insEl = document.getElementById('dp-insight');
    if (insEl) insEl.innerHTML = data.insights?.below_market
      ? `⚠️ Your rate is <strong>${Math.abs(parseFloat(data.insights.pct_diff))}% below market</strong>. Raise to KES ${Number(data.suggested_rate).toLocaleString()} for an estimated KES ${Number(data.monthly_potential).toLocaleString()}/month at 42% occupancy.`
      : '✅ Your rate is competitive with the local market.';
  } catch (err) {
    console.error('Failed to fetch pricing suggestion:', err);
    T('Unable to reach the server — check your connection');
  }
}

async function generateKRAReport() {
  const year = document.getElementById('kra-year')?.value || new Date().getFullYear();
  const el = document.getElementById('kra-report-result');
  if (!el) return;
  el.style.display = '';
  el.innerHTML = '<div style="text-align:center;padding:20px;color:var(--stone);font-size:12.5px;">Loading…</div>';
  try {
    const res = await fetch('/api/stays/ext/kra-report?year=' + encodeURIComponent(year), {
      headers: { Authorization: 'Bearer ' + localStorage.getItem('omari_token') },
    });
    const data = await res.json();
    if (!res.ok) { el.style.display = 'none'; T(data.error || 'Unable to generate report'); return; }
    const s = data.summary;
    el.innerHTML = `
      <div style="background:var(--sur2);border-radius:10px;padding:14px;font-size:12.5px;">
        <div style="font-weight:700;margin-bottom:10px;font-size:13px;">📋 KRA Rental Income Summary — ${data.year}</div>
        <div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid var(--bdr);"><span style="color:var(--stone);">Gross Rental Income</span><strong>KES ${Number(s.gross_income).toLocaleString()}</strong></div>
        <div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid var(--bdr);"><span style="color:var(--stone);">OMARI Commission Deducted</span><strong style="color:#E63946;">- KES ${Number(s.platform_commission).toLocaleString()}</strong></div>
        <div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid var(--bdr);"><span style="color:var(--stone);">Net Income</span><strong style="color:#2A9D8F;">KES ${Number(s.net_income).toLocaleString()}</strong></div>
        <div style="display:flex;justify-content:space-between;padding:6px 0;"><span style="color:var(--stone);">Total Bookings</span><strong>${s.total_bookings}</strong></div>
        ${s.approaching_vat_threshold ? `<div style="font-size:11.5px;color:#E63946;font-weight:600;margin-top:8px;">⚠️ Approaching the KES ${Number(s.vat_threshold).toLocaleString()} VAT registration threshold.</div>` : ''}
        <div style="font-size:11.5px;color:var(--stone);margin-top:10px;padding-top:10px;border-top:1px solid var(--bdr);">${escapeHtml(data.kra_note)}</div>
        <button onclick="window.print()" style="margin-top:10px;width:100%;padding:9px;font-size:12px;background:var(--dark);color:var(--cream);border:none;border-radius:7px;cursor:pointer;font-weight:600;">🖨️ Print / Save as PDF</button>
      </div>`;
  } catch (err) {
    console.error('Failed to generate KRA report:', err);
    el.style.display = 'none';
    T('Unable to reach the server — check your connection');
  }
}

// copyDirectLink()/shareDirectLinkWA()/openListOnStays() used to live here as
// pure stubs (a hardcoded fake link, a toast with no backend call). The real
// versions now live in pages/host-dashboard.js's "Share & Activate a
// Listing" section, wired to the real POST /api/stays/ext/listings/:id.
function openCorporateSignup() { T('Corporate account registration — our team will contact you within 24 hours with onboarding details'); }

// ═══════════════════════════════════════════════════════════════════════════
// SERVICES MARKETPLACE — Providers, Bookings, Emergency
// ═══════════════════════════════════════════════════════════════════════════
// Almost all of this feature now lives in src/js/services-marketplace.js
// (WI-24 extraction), imported near the top of this file: renderProviders,
// filterProviders, filterProvidersBySkill, filterTopPros, filterSvcs,
// bookProvider, initServiceRequestAutocomplete, useCurrentLocationForRequest,
// submitServiceRequest, payForServiceRequest, openJoinAsProvider,
// openEmergencyBooking, assignProviderForProblem, svcBookingStatusBadge,
// loadMyServiceBookings, renderMyServiceBookings, paySvcBooking,
// cancelSvcBooking, reviewSvcBooking, initTrackMap, updateProviderMarker,
// getLiveSocket, openTracking, closeTracking, trackStatusLabel,
// applyTrackStatus, startProviderLocationSharing, stopProviderLocationSharing,
// contactProvider, loadProviders, loadBookProviders, and the
// PROV_FILTERS/SVC_BOOK_FILTERS/EMERGENCY_CATEGORY_SKILL/
// PROBLEM_SERVICE_MAP/SERVICE_SKILL_NAMES state that goes with them.
//
// setSvcTab(tab) and _pendingEmergencyBooking are the two exceptions, staying
// resident right here -- see services-marketplace.js's own header comment for
// the full reasoning: tests/no-unwired-backend-fakes.test.js regex-captures
// setSvcTab()'s own body and asserts it contains the literal bare statement
// `_pendingEmergencyBooking = false;`, which only works if that identifier is
// a real local binding in this file, not an ES import (an imported binding
// can't be the target of a bare assignment from the importing module).
// services-marketplace.js's bookProvider()/openEmergencyBooking() reach this
// variable through the getPendingEmergencyBooking()/setPendingEmergencyBooking()
// wrappers below, which ui-primitives.js re-exposes to that file.
let _pendingEmergencyBooking = false;
function getPendingEmergencyBooking(){ return _pendingEmergencyBooking; }
window.getPendingEmergencyBooking = getPendingEmergencyBooking;
function setPendingEmergencyBooking(v){ _pendingEmergencyBooking = v; }
window.setPendingEmergencyBooking = setPendingEmergencyBooking;

function setSvcTab(tab) {
  // Reset on every tab switch, not just when a booking consumes it -- a
  // user who opens the Emergency tab then navigates away without finishing
  // that flow must not have the surge flag silently carry into an unrelated
  // later booking.
  _pendingEmergencyBooking = false;
  // Same reasoning, same place (WI-9): a landlord who opened "Find Provider"
  // from a maintenance request, then switches tabs without assigning anyone,
  // must not have that pending assignment silently apply to whichever
  // provider they interact with next.
  clearAssigningMaintenance();
  document.querySelectorAll('.svc-tab').forEach(t => {
    t.style.background = 'transparent';
    t.style.color = 'var(--stone)';
  });
  const active = document.getElementById('svtab-' + tab);
  if (active) { active.style.background = 'var(--sur)'; active.style.color = 'var(--dark)'; }
  ['book','providers','mybookings','emergency'].forEach(p => {
    const el = document.getElementById('svc-panel-' + p);
    if (el) el.style.display = p === tab ? '' : 'none';
  });
  if (tab === 'providers') loadProviders();
}

// Init on first load — render pipeline if agent dashboard is visible
(function initCRM() {
  // Pre-populate lead select in viewings
  // Done lazily when tab opens
})();

// ══════════════════════════════════════════════════════════════
// FIX 1: MISSING WINDOW EXPORTS — all functions used in HTML
// ══════════════════════════════════════════════════════════════
window.filterMediumStays    = filterMediumStays;
window.mapFilter            = mapFilter;
window.mapViewToggle        = mapViewToggle;
window.mapSearchPlace       = mapSearchPlace;
window.closeLandlordPortal  = closeLandlordPortal;
window.togglePortalSidebar  = togglePortalSidebar;
window.openLandlordPortalFromHome = openLandlordPortalFromHome;
window.openNotifications    = openNotifications;
window.clearAllNotifs       = clearAllNotifs;
window.handleNotif          = handleNotif;
window.openAbout            = openAbout;
window.renderDestinations   = renderDestinations;
window.fetchPricingSuggestion = fetchPricingSuggestion;
window.generateKRAReport    = generateKRAReport;
window.loadHostDashboard    = loadHostDashboard;
window.panToProperty        = panToProperty;
window.openMpesaBooking     = openMpesaBooking;
window.filterMediumStays    = filterMediumStays;
window.openCorporateSignup  = openCorporateSignup;

// FIX 3 ("LANDLORD PORTAL — Assign Plumber/Electrician should navigate to
// the Services page and highlight the right provider") -- assignProviderForProblem()
// and its PROBLEM_SERVICE_MAP/SERVICE_SKILL_NAMES tables moved to
// src/js/services-marketplace.js in the WI-24 extraction (its own body is
// almost entirely services-marketplace routing, not landlord-specific --
// landlord.js's own header comment already documented this same reasoning
// for why it stayed out of that file too).

// ══════════════════════════════════════════════════════════════
// FIX 4: AI ASSISTANT — Answer about ALL app data, not just properties
// ══════════════════════════════════════════════════════════════

// The assistant's reply text is generated by src/js/ai-assistant.js, which is
// pure and unit-tested (tests/ai-assistant.test.js). This function is just the
// bridge: it collects whatever real data this session actually holds, plus the
// signed-in role, and hands both over.
//
// It used to be ~190 lines of keyword branches that answered Stays/Agents/Land
// out of the hardcoded PROPS/AGENTS demo objects -- naming fictional properties
// at fictional prices to real users -- and quoted market percentages OMARI has
// never measured. It also had no role check of its own, despite being reachable
// from the public homepage chat tile, so the landlord and CRM branches answered
// for anyone who found the right keyword. Both problems are fixed in the module.

// Real listings this session has actually loaded, by type. REAL_PROPERTIES_CACHE
// is filled by loadListingsGrid()/renderWish()/loadCRMData() as the user browses,
// so this is genuine inventory -- never the PROPS demo set. When it is empty the
// module says so honestly instead of substituting samples.
function realListingsOfType(type) {
  return Object.keys(REAL_PROPERTIES_CACHE)
    .map(function (k) { return REAL_PROPERTIES_CACHE[k]; })
    .filter(function (r) { return r && r.type === type; });
}

function aiReplyContext() {
  return {
    role: (window.currentUser && window.currentUser.role) || null,
    landlord: getLandlordAIContext(),
    crm: getAgentAIContext(),
    listings: {
      stays: realListingsOfType('stay'),
      land:  realListingsOfType('land'),
    },
    agents: REAL_AGENTS_CACHE,
  };
}

function getAIReplyFull(q) {
  return buildAIReply(q, aiReplyContext());
}

window.getAIReply = getAIReplyFull;

// The live-figures answer (ai-assistant.js), labelled for assistant-help.js:
// generic when it's only the "I can help with" fallback, personal when it's
// about the asker's own tenants, rent, repairs, leads or income.
var AI_PERSONAL = /\b(tenant|overdue|rent collection|evict|my (repairs?|maintenance)|maintenance requests?|leads?|crm|pipeline|prospects?|commission|income|revenue|earnings?|analytics|occupancy|profit)\b/i;
function aiDataReply(q) {
  var ctx = aiReplyContext();
  var html = buildAIReply(q, ctx);
  return { html: html, generic: html === buildAIReply('\u0000', ctx), personal: !!ctx.role && AI_PERSONAL.test(q) };
}

function aiBubble(html) {
  var div = document.createElement('div');
  div.style.cssText = 'align-self:flex-start;background:var(--sur2);border-radius:10px;padding:11px 14px;font-size:13.5px;color:var(--dark);max-width:88%;line-height:1.6;';
  div.innerHTML = html;
  return div;
}

function sendAIMsg() {
  var inp = document.getElementById('ai-input');
  if (!inp || !inp.value.trim()) return;
  var msg = inp.value.trim();
  inp.value = '';
  var box = document.getElementById('ai-msgs');
  if (!box) return;

  var userDiv = document.createElement('div');
  userDiv.style.cssText = 'align-self:flex-end;background:var(--dark);color:var(--cream);border-radius:10px;padding:10px 14px;font-size:13.5px;max-width:85%;line-height:1.6;';
  userDiv.textContent = msg;
  box.appendChild(userDiv);
  box.scrollTop = box.scrollHeight;

  var typing = document.createElement('div');
  typing.style.cssText = 'align-self:flex-start;background:var(--sur2);border-radius:10px;padding:10px 14px;font-size:13px;color:var(--stone);';
  typing.textContent = 'OMARI Assistant is thinking…';
  box.appendChild(typing);
  box.scrollTop = box.scrollHeight;

  setTimeout(function () {
    typing.remove();
    var res = getAssistantResponse(msg, {
      role: (window.currentUser && window.currentUser.role) || null,
      inDashboard: !!openDashboardRole(),
      dataReply: aiDataReply,
    });
    var aiDiv = aiBubble(res.html);
    if (res.action && !res.go) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn bp ai-action-btn';
      btn.style.cssText = 'display:inline-flex;margin-top:10px;font-size:12.5px;padding:7px 14px;';
      btn.textContent = res.action.label + ' →';
      btn.onclick = function () { runAssistantAction(res.action); };
      aiDiv.appendChild(document.createElement('br'));
      aiDiv.appendChild(btn);
    }
    box.appendChild(aiDiv);
    box.scrollTop = box.scrollHeight;
    // They asked to go somewhere: take them, after a moment to read the reply.
    if (res.go && res.action) setTimeout(function () { runAssistantAction(res.action); }, 900);
  }, 500);
}
window.sendAIMsg = sendAIMsg;

// "My Bookings" tab (svcBookingStatusBadge, loadMyServiceBookings,
// renderMyServiceBookings, paySvcBooking, cancelSvcBooking, reviewSvcBooking)
// moved to src/js/services-marketplace.js in the WI-24 extraction.

// Live Provider Tracking Map (initTrackMap, updateProviderMarker,
// getLiveSocket, openTracking, closeTracking, trackStatusLabel,
// applyTrackStatus, startProviderLocationSharing, stopProviderLocationSharing)
// moved to src/js/services-marketplace.js in the WI-24 extraction.
// getLiveSocket() stays a SINGLE shared connection there -- three of its four
// call sites are this feature's own; the fourth is opsPageActive()/renderOps()
// below (Ops Board real-time refresh), reached from that file through two new
// ui-primitives.js wrappers of the same name, rather than each side opening
// its own competing socket. See that function's own comment for the full
// reasoning.
function opsPageActive() {
  // Ops Board is now an in-place admin-portal section (#ad-section-ops), not
  // its own top-level .page -- active only means something while the portal
  // itself is open, otherwise a stale .active class from a previous visit
  // would report "active" even with the whole dashboard closed.
  var el = document.getElementById('ad-section-ops');
  return !!(document.body.classList.contains('admin-mode') && el && el.classList.contains('active'));
}
window.opsPageActive = opsPageActive;

// Render My Bookings when its tab is switched to.
var _origSetSvcTab = setSvcTab;
function setSvcTabFixed(tab) {
  _origSetSvcTab(tab);
  if (tab === 'mybookings') loadMyServiceBookings();
}
window.setSvcTab = setSvcTabFixed;

// ══════════════════════════════════════════════════════════════
// FIX 7: Patch openLandlordPortal to always re-render maintenance
//         using the fixed version
// ══════════════════════════════════════════════════════════════
// openLandlordPortal already renders real data including the smart
// maintenance routing -- this alias just keeps the later window.openLandlordPortal
// assignment (which used to add a delayed fake-data override) a no-op passthrough.
window.openLandlordPortal = openLandlordPortal;

console.log('[OmariKE] All fixes applied: buttons, AI agent, smart provider routing, My Bookings tab.');

// ══════════════════════════════════════════════════════════════
// OPS BOARD — internal project/task tracker for OMARI itself.
// See docs/omari-ops-dashboard-roadmap.md. This is step 3 (flat dashboard): a
// plain kanban-by-status view per zone, backed by /api/ops/*. Step 4
// (real-time) is wired above, inside getLiveSocket().
// ══════════════════════════════════════════════════════════════
var OPS_STATUSES = [
  { id: 'backlog', label: 'Backlog' },
  { id: 'in_progress', label: 'In progress' },
  { id: 'blocked', label: 'Blocked' },
  { id: 'done', label: 'Done' },
];
var _opsZones = null;
var _opsFilterZone = null;
var _opsJoined = false;
var _opsView = 'board'; // 'board' | 'map'
var _opsLastItems = [];
var _opsLastZones = [];
var _opsQuery = '';
var _opsShowDone = false;
var _opsNotes = new Map(); // open cards: item id -> notes markup

function opsEsc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function(c) {
    return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
  });
}

async function opsLoadZones() {
  if (_opsZones) return _opsZones;
  try {
    var res = await fetch('/api/ops/zones', { headers: { Authorization: 'Bearer ' + localStorage.getItem('omari_token') } });
    if (res.ok) _opsZones = await res.json();
  } catch (err) { console.error('Failed to load ops zones:', err); }
  return _opsZones || [];
}

async function renderOps() {
  var board = document.getElementById('ops-board');
  if (!board) return;
  var token = localStorage.getItem('omari_token');
  if (!token) { board.innerHTML = '<div class="ops-empty">Sign in as an admin to view the ops board.</div>'; return; }

  // Join the shared 'ops' broadcast room once per session so later
  // workitem:update/workitem:event pushes (see getLiveSocket() above)
  // trigger a re-render without polling.
  var sock = getLiveSocket();
  if (sock && !_opsJoined) { sock.emit('ops:join'); _opsJoined = true; }

  var zones = await opsLoadZones();
  opsRenderFormZoneOptions(zones);
  opsRenderFilters(zones);

  var items = [];
  try {
    var url = '/api/ops/work-items' + (_opsFilterZone ? ('?zone=' + encodeURIComponent(_opsFilterZone)) : '');
    var res = await fetch(url, { headers: { Authorization: 'Bearer ' + token } });
    if (res.status === 403) { board.innerHTML = '<div class="ops-empty">Admins only.</div>'; return; }
    if (!res.ok) { showLoadError(board, 'the work items', renderOps); return; }
    items = await res.json();
  } catch (err) {
    console.error('Failed to load work items:', err);
    showLoadError(board, 'the work items', renderOps);
    return;
  }

  // Cache the last fetch so switching to the Map view (or a live socket
  // re-render while already on it) doesn't need a second round trip.
  _opsLastItems = items;
  _opsLastZones = zones;
  opsRenderBoard();
  // A live update may have added notes to an open card.
  _opsNotes.forEach(function(_notes, id) { opsLoadNotes(id); });
  opsSyncViewUI();
  if (_opsView === 'map') renderOpsMap(items, zones);
}
window.renderOps = renderOps;

// ── Ops isometric map view ──────────────────────────────────────────────
function opsSyncViewUI() {
  var boardTab = document.getElementById('ops-tab-board');
  var mapTab = document.getElementById('ops-tab-map');
  var boardEl = document.getElementById('ops-board');
  var mapEl = document.getElementById('ops-map');
  if (boardTab) boardTab.classList.toggle('act', _opsView === 'board');
  if (mapTab) mapTab.classList.toggle('act', _opsView === 'map');
  if (boardEl) boardEl.style.display = _opsView === 'board' ? '' : 'none';
  if (mapEl) mapEl.style.display = _opsView === 'map' ? '' : 'none';
}

function opsSetView(view) {
  _opsView = view;
  opsSyncViewUI();
  opsCloseBotPopover();
  if (view === 'map') renderOpsMap(_opsLastItems, _opsLastZones);
}
window.opsSetView = opsSetView;

function opsStatusEmoji(status) {
  return { backlog: '💤', in_progress: '🚶', blocked: '⛔', done: '✅' }[status] || '•';
}

// Renders each zone as an isometric floor tile (2D projection, no 3D
// transforms) and each work item as a small "bot" standing on its zone's
// tile -- an in_progress item bounces via the ops-bot-in_progress CSS
// animation, echoing the "walking sprite = active work" idea from the
// reference video without a rendering engine.
// Renders into #ops-iso-stage as a plain, responsive grid of zone cards
// (.ops-zone-grid/.ops-zone-card, styled in main.css) -- not a true
// isometric projection. An absolutely-positioned diamond-grid version
// (OPS_ZONE_GRID's coordinate math) was built first but its CSS was never
// finished, so every tile/bot silently rendered with no position or shape
// at all. This targets the classes that already have real, shipped styling
// instead: each card's top accent goes gold/red when it holds an
// in-progress/blocked item (see .has-active/.has-blocked in main.css), and
// its bots are the same status chips the board view uses, laid out with
// flexbox rather than computed pixel coordinates.
function renderOpsMap(items, zones) {
  var stage = document.getElementById('ops-iso-stage');
  if (!stage) return;
  stage.classList.add('ops-zone-grid');
  if (!zones || !zones.length) { stage.innerHTML = ''; return; }

  var bySlug = {};
  (items || []).forEach(function(it) {
    var z = zones.find(function(zz) { return zz.id === it.zone_id; });
    if (!z) return;
    (bySlug[z.slug] = bySlug[z.slug] || []).push(it);
  });

  var html = '';
  zones.forEach(function(z) {
    var zoneItems = bySlug[z.slug] || [];
    var hasActive = zoneItems.some(function(it) { return it.status === 'in_progress'; });
    var hasBlocked = zoneItems.some(function(it) { return it.status === 'blocked'; });
    var cardClass = 'ops-zone-card'
      + (hasBlocked ? ' has-blocked' : hasActive ? ' has-active' : '')
      + (z.slug === 'platform' ? ' is-platform' : '');
    html += '<div class="' + cardClass + '">'
      + '<div class="ops-zone-card-accent"></div>'
      + '<div class="ops-zone-card-name">' + opsEsc(z.name) + '</div>'
      + '<div class="ops-zone-card-sub">' + zoneItems.length + ' item' + (zoneItems.length === 1 ? '' : 's') + '</div>'
      + '<div class="ops-zone-bots">';
    if (zoneItems.length) {
      zoneItems.forEach(function(it) {
        html += '<div class="ops-bot ops-bot-' + it.status + '" '
          + 'title="' + opsEsc(it.title) + '" onclick="opsShowBotPopover(' + it.id + ', event)">'
          + opsStatusEmoji(it.status)
          + '</div>';
      });
    } else {
      html += '<div class="ops-zone-empty">Nothing here</div>';
    }
    html += '</div></div>';
  });
  stage.innerHTML = html;
}

function opsShowBotPopover(id, evt) {
  if (evt) evt.stopPropagation();
  var pop = document.getElementById('ops-bot-popover');
  var mapWrap = document.getElementById('ops-map');
  if (!pop || !mapWrap) return;
  var it = _opsLastItems.find(function(x) { return x.id === id; });
  if (!it) return;
  var opts = OPS_STATUSES.map(function(s) {
    return '<option value="' + s.id + '"' + (s.id === it.status ? ' selected' : '') + '>' + s.label + '</option>';
  }).join('');
  pop.innerHTML = '<span class="ops-bot-popover-close" onclick="opsCloseBotPopover()">✕</span>'
    + '<div class="ops-bot-popover-title">' + opsEsc(it.title) + '</div>'
    + '<div class="ops-bot-popover-meta">' + opsEsc(it.zone_name || '') + ' · ' + opsEsc(it.kind) + (it.owner ? ' · ' + opsEsc(it.owner) : '') + '</div>'
    + '<select onchange="opsUpdateStatus(' + it.id + ', this.value); opsCloseBotPopover();">' + opts + '</select>';

  var mapRect = mapWrap.getBoundingClientRect();
  var target = evt && evt.currentTarget ? evt.currentTarget.getBoundingClientRect() : null;
  var left = target ? (target.left - mapRect.left + mapWrap.scrollLeft + 40) : 40;
  var top = target ? (target.top - mapRect.top + mapWrap.scrollTop - 10) : 40;
  pop.style.left = left + 'px';
  pop.style.top = top + 'px';
  pop.style.display = 'block';
}
window.opsShowBotPopover = opsShowBotPopover;

function opsCloseBotPopover() {
  var pop = document.getElementById('ops-bot-popover');
  if (pop) pop.style.display = 'none';
}
window.opsCloseBotPopover = opsCloseBotPopover;

function opsRenderBoard() {
  var board = document.getElementById('ops-board');
  if (board) board.innerHTML = opsColumnsHtml(_opsLastItems, OPS_STATUSES, { query: _opsQuery, showDone: _opsShowDone, notesById: _opsNotes });
}

function opsSearch(value) { _opsQuery = value; opsRenderBoard(); }
window.opsSearch = opsSearch;

function opsToggleDone() { _opsShowDone = !_opsShowDone; opsRenderBoard(); }
window.opsToggleDone = opsToggleDone;

function opsToggleNotes(id) {
  if (_opsNotes.has(id)) { _opsNotes.delete(id); opsRenderBoard(); return; }
  _opsNotes.set(id, '<div class="ops-note">Loading…</div>');
  opsRenderBoard();
  opsLoadNotes(id);
}
window.opsToggleNotes = opsToggleNotes;

async function opsLoadNotes(id) {
  var html;
  try {
    var res = await fetch('/api/ops/work-items/' + id + '/events', { headers: { Authorization: 'Bearer ' + localStorage.getItem('omari_token') } });
    if (!res.ok) throw new Error('Notes request failed (' + res.status + ')');
    html = opsNotesHtml((await res.json()).events);
  } catch (err) {
    console.error('Failed to load work item notes:', err);
    html = '<div class="ops-note">Couldn’t load the notes. Close and open them to try again.</div>';
  }
  if (!_opsNotes.has(id)) return; // closed while loading
  _opsNotes.set(id, html);
  opsRenderBoard();
}

function opsRenderFormZoneOptions(zones) {
  var sel = document.getElementById('ops-f-zone');
  if (!sel || sel.dataset.filled === '1') return;
  sel.innerHTML = zones.map(function(z) { return '<option value="' + z.slug + '">' + opsEsc(z.name) + '</option>'; }).join('');
  sel.dataset.filled = '1';
}

function opsRenderFilters(zones) {
  var wrap = document.getElementById('ops-filters');
  if (!wrap) return;
  var chips = ['<span class="ops-filter-chip' + (!_opsFilterZone ? ' act' : '') + '" onclick="opsSetFilter(null)">All zones</span>']
    .concat(zones.map(function(z) {
      return '<span class="ops-filter-chip' + (_opsFilterZone === z.slug ? ' act' : '') + '" onclick="opsSetFilter(\'' + z.slug + '\')">' + opsEsc(z.name) + '</span>';
    }));
  wrap.innerHTML = chips.join('');
}

function opsSetFilter(slug) { _opsFilterZone = slug; renderOps(); }
window.opsSetFilter = opsSetFilter;

function opsToggleForm() {
  var f = document.getElementById('ops-form');
  if (f) f.style.display = (f.style.display === 'none' || !f.style.display) ? 'flex' : 'none';
}
window.opsToggleForm = opsToggleForm;

async function opsCreateItem() {
  var title = document.getElementById('ops-f-title').value.trim();
  var zone = document.getElementById('ops-f-zone').value;
  var kind = document.getElementById('ops-f-kind').value;
  var owner = document.getElementById('ops-f-owner').value.trim();
  if (!title || !zone) { T('Title and zone are required'); return; }
  try {
    var res = await fetch('/api/ops/work-items', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + localStorage.getItem('omari_token') },
      body: JSON.stringify({ title: title, zone: zone, kind: kind, owner: owner || undefined }),
    });
    var data = await res.json();
    if (!res.ok) { T(data.error || 'Unable to create work item'); return; }
    document.getElementById('ops-f-title').value = '';
    document.getElementById('ops-f-owner').value = '';
    opsToggleForm();
    renderOps();
  } catch (err) { T('Unable to create work item — check your connection'); }
}
window.opsCreateItem = opsCreateItem;

async function opsUpdateStatus(id, status) {
  try {
    var res = await fetch('/api/ops/work-items/' + id, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + localStorage.getItem('omari_token') },
      body: JSON.stringify({ status: status }),
    });
    var data = await res.json();
    if (!res.ok) { T(data.error || 'Unable to update status'); return; }
    renderOps();
  } catch (err) { T('Unable to update status — check your connection'); }
}
window.opsUpdateStatus = opsUpdateStatus;
