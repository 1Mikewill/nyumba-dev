// ── Host Dashboard ───────────────────────────────────────────────────────
// First real slice of the host role (brainstormed, then planned, in this
// same session): a host is a hotel/corporate-stays operator -- formalizing
// what the app already informally called "a host" (any agent/landlord with
// a stay-type listing, see app.js's loadHostDashboard()/the Stays page's
// Host tab). Deliberately scoped to the ROOMS side only for this pass --
// corporate facilities/bookable services are an explicit, separate
// follow-up, not bundled in here.
//
// Reuses existing, already-tested infrastructure rather than building new
// backend: the multi-unit-type buildings feature (a hotel IS a building,
// a room type IS a unit type -- openAddBuildingModal()/openAddUnitTypeModal()
// in app.js work unchanged for a host) and the Stays extension's own
// GET /api/stays/ext/host-dashboard stats endpoint, already real and
// already tested, just never had its own dedicated page -- only a tab
// buried in the public Stays page. loadHostDashboard() in app.js already
// knows how to fill #hs-gross-month/#hs-net-month/#hs-bookings/#hs-occupancy;
// this page reuses those exact ids rather than duplicating that fetch.

import { hasTour } from '../../../shared/property-tour.js';
import { escapeHtml, avatarHtml } from '../rendering.js';
import { listingInterestText } from '../listing-interest.js';
import { portalInboxViewHtml, openPortalInbox } from '../portal-inbox.js';
import { VIDEO_CONSENT_TEXT, videoStatusText } from '../video-trust.js';
import { canShareFiles, preparePhotoFiles, sharePhotoSources, sharePhotosNative } from '../share-photos.js';
import { pricingListingOptions } from '../listing-pickers.js';
import { T, navigate, unlockBodyScroll, closePortalSidebar, loadNotifications, renderNotifList, showLoadError, balanceLoadFailed, crmAuthHeaders, apiErrorText } from '../ui-primitives.js';
import { DEFAULT_STAY_COMMISSION_RATE, STAY_GUEST_SERVICE_FEE_RATE, formatRatePct } from '../../../shared/commission-rates.js';
import {
  STAY_DEPOSIT_PERCENT_OPTIONS, DEFAULT_STAY_DEPOSIT_PERCENT, MIN_STAY_DEPOSIT_PERCENT, STAY_BOOKING_FEE_SHARE_PERCENT,
} from '../../../shared/stay-pricing.js';
import { hostStayPaymentSummary, kes } from '../stay-payment-state.js';
import { dealDates, dealOffer, videoPlatformLabel } from '../stay-deals.js';
import { nairobiDateString } from '../../../shared/stay-pricing.js';
import { formatYmd } from '../plan-state.js';
import { kraYearRange } from './stays.js';
import { INSPECTION_STATUS_LABEL } from '../../../shared/inspection-requests.js';
import { STAY_TIERS, STAY_TIER_INFO, normalizeStayTier } from '../../../shared/stay-tiers.js';
import { facilityThumbHtml, facilityPhotoUrls } from '../facility-photos.js';

const GUEST_FEE_PCT = formatRatePct(STAY_GUEST_SERVICE_FEE_RATE);

// What the host pays OMARI on a booking made today. Starts at the standard
// rate and is replaced from GET /api/stays/ext/host-dashboard/booking-settings
// (loadAndRenderHostPayments, which runs when the dashboard opens): during
// OMARI's launch free period commission is 0 until freeUntil.
let HD_COMMISSION = {
  rate: DEFAULT_STAY_COMMISSION_RATE,
  standard: DEFAULT_STAY_COMMISSION_RATE,
  freeUntil: null,
  feeShare: STAY_BOOKING_FEE_SHARE_PERCENT,
};

// "4% commission", or "no commission until 28 Feb 2027 (then 4%)".
export function hostCommissionPhrase(c = HD_COMMISSION) {
  if (Number(c.rate) === 0 && c.freeUntil) {
    return `no commission until ${formatYmd(c.freeUntil)} (then ${formatRatePct(c.standard)})`;
  }
  return `${formatRatePct(c.rate)} commission`;
}

// OMARI's fees, as the deposit advice words them.
export function hostFeesPhrase(c = HD_COMMISSION) {
  if (Number(c.rate) === 0) return `the guest's ${GUEST_FEE_PCT} service fee, about ${c.feeShare}% of the total, while you pay no commission`;
  return `your ${formatRatePct(c.rate)} commission and the guest's ${GUEST_FEE_PCT} service fee, about ${c.feeShare}% of the total`;
}

function hdApplyCommissionTerms(data) {
  if (!data || data.commission_rate === undefined || data.commission_rate === null) return;
  HD_COMMISSION = {
    rate: Number(data.commission_rate),
    standard: data.standard_commission_rate != null ? Number(data.standard_commission_rate) : DEFAULT_STAY_COMMISSION_RATE,
    freeUntil: data.commission_free_until || null,
    feeShare: Number.isFinite(Number(data.booking_fee_share_percent)) ? Number(data.booking_fee_share_percent) : STAY_BOOKING_FEE_SHARE_PERCENT,
  };
  const link = document.getElementById('hd-link-commission');
  if (link) link.textContent = hostCommissionPhrase();
  const fees = document.getElementById('hd-advice-fees');
  if (fees) fees.textContent = hostFeesPhrase();
  const share = document.getElementById('hd-advice-share');
  if (share) share.textContent = String(HD_COMMISSION.feeShare);
}
const KRA_YEAR_OPTIONS = kraYearRange().map(y => `<option value="${y}">${y}</option>`).join('');

// Sidebar-portal shell, same shape as Provider/Landlord/Agent/Admin
// (.ldp-sidebar/.ldp-main/.ldp-topbar/.ldp-content/.ldp-view, toggleNavGroup()/
// hdNav() mirroring pdNav()/ldpNav()) -- raised directly by the user, who
// wanted this page "on the same shared portal shell as the others... for
// consistency" after noticing it was still a plain scrolling page while the
// other four roles got the full portal treatment. Every id below is
// unchanged from the single-page version (host-stats-row, host-props-full,
// host-link-listing, direct-link-display, dp-*, kra-*) -- the loader
// functions further down this file read them by id regardless of which
// .ldp-view currently has `active`, so splitting the content across views
// needed no changes to any of them, only to this render function.
export function renderHostDashboardPage() {
  const root = document.getElementById('host-dashboard');
  if (!root || root.dataset.rendered === '1') return;
  root.dataset.rendered = '1';
  root.innerHTML = `
    <div id="host-portal">

      <div class="ldp-sidebar-backdrop" onclick="togglePortalSidebar()"></div>

      <aside class="ldp-sidebar">
        <div class="ldp-logo">
          <img class="ldp-logo-mark" src="/omari-mark.png" alt="OMARI" style="object-fit:cover;">
          <div>
            <div class="ldp-logo-text">OMARI</div>
            <div class="ldp-logo-sub">Host Dashboard</div>
          </div>
          <button class="ldp-exit" onclick="closeHostPortal()" title="Back to OMARI">✕</button>
        </div>

        <div class="ldp-nav">
          <div class="ldp-nav-group">
            <div class="ldp-nav-label" onclick="toggleNavGroup(this)">Overview <span class="ldp-nav-chevron">▾</span></div>
            <div class="ldp-nav-group-items">
              <div class="ldp-nav-item ldp-active" onclick="hdNav(this,'hd-dashboard')">
                <span class="ldp-nav-icon">⊞</span> Dashboard
              </div>
              <!-- In the group that's always open, so the unread count shows. -->
              <div class="ldp-nav-item" id="hd-nav-messages" onclick="hdNav(this,'hd-messages')">
                <span class="ldp-nav-icon">💬</span> Messages
                <span class="ldp-badge" id="hd-badge-msgs" style="display:none;"></span>
              </div>
            </div>
          </div>

          <div class="ldp-nav-group collapsed">
            <div class="ldp-nav-label" onclick="toggleNavGroup(this)">Business <span class="ldp-nav-chevron">▾</span></div>
            <div class="ldp-nav-group-items">
              <div class="ldp-nav-item" onclick="hdNav(this,'hd-sharing')">
                <span class="ldp-nav-icon">🔗</span> Listings &amp; Sharing
              </div>
              <div class="ldp-nav-item" onclick="hdNav(this,'hd-bookings')">
                <span class="ldp-nav-icon">📅</span> Bookings
              </div>
              <div class="ldp-nav-item" onclick="hdNav(this,'hd-facilities')">
                <span class="ldp-nav-icon">🤝</span> Facilities
              </div>
              <div class="ldp-nav-item" onclick="hdNav(this,'hd-promote')">
                <span class="ldp-nav-icon">🏷️</span> Deals &amp; Videos
              </div>
            </div>
          </div>

          <div class="ldp-nav-group collapsed">
            <div class="ldp-nav-label" onclick="toggleNavGroup(this)">Finance <span class="ldp-nav-chevron">▾</span></div>
            <div class="ldp-nav-group-items">
              <div class="ldp-nav-item" onclick="hdNav(this,'hd-payments')">
                <span class="ldp-nav-icon">💳</span> Payments &amp; Deposits
              </div>
              <div class="ldp-nav-item" onclick="hdNav(this,'hd-pricing')">
                <span class="ldp-nav-icon">💹</span> Pricing &amp; Reports
              </div>
            </div>
          </div>

          <div class="ldp-nav-group collapsed">
            <div class="ldp-nav-label" onclick="toggleNavGroup(this)">Account <span class="ldp-nav-chevron">▾</span></div>
            <div class="ldp-nav-group-items">
              <div class="ldp-nav-item" onclick="openAccountPanel()">
                <span class="ldp-nav-icon">👤</span> Profile
              </div>
            </div>
          </div>
        </div>

        <div class="ldp-user">
          <div class="ldp-avatar" id="hd-user-avatar" role="button" tabindex="0" title="My account" onclick="openAccountPanel()" style="cursor:pointer;">—</div>
          <div>
            <div class="ldp-user-name" id="hd-user-name">—</div>
            <div class="ldp-user-role">Host</div>
          </div>
        </div>
      </aside>

      <div class="ldp-main">
        <div class="ldp-topbar">
          <div class="ldp-hamburger" onclick="togglePortalSidebar()">☰</div>
          <div id="hd-topbar-info">
            <div class="ldp-topbar-title">Host Dashboard</div>
            <div class="ldp-topbar-sub">Manage your rooms and room types across every property you operate.</div>
          </div>
          <div class="ldp-topbar-right">
            <!-- Same NOTIFS/loadNotifications()/renderNotifList()/handleNotif()
                 data layer as the main site's own bell and the Landlord
                 Portal's (WI-34) -- a second mounted panel, not a second
                 notification concept (WI-42). See app.js's own
                 NOTIF_LIST_TARGETS/NOTIF_EXTRA_BADGE_TARGETS. -->
            <div class="ldp-icon-btn" onclick="toggleTheme()" title="Toggle dark mode"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg></div>
            <div class="ldp-icon-btn" id="hd-notif-btn" onclick="hdToggleNotifications(event)">
              🔔<div class="ldp-dot" id="hd-notif-dot" style="display:none;"></div>
              <div class="ldp-notif-panel" id="hd-notif-panel" onclick="event.stopPropagation()">
                <div class="notif-header">
                  <div class="notif-title">Notifications <span id="hd-notif-count" style="background:var(--sur2);color:var(--stone);font-size:11px;padding:1px 7px;border-radius:20px;margin-left:5px;font-weight:600;">0</span></div>
                  <div class="notif-clear" onclick="clearAllNotifs()">Mark all read</div>
                </div>
                <div class="notif-list" id="hd-notif-list"></div>
              </div>
            </div>
            <button class="ldp-btn-outline" onclick="closeHostPortal()">← Exit Portal</button>
          </div>
        </div>

        <div class="ldp-content" id="hd-content-area">

          <!-- ── VIEW: DASHBOARD ── -->
          <div class="ldp-view active" id="hd-dashboard">
            <!-- .ldp-stats (not an inline grid style) so this gets the same
                 already-proven responsive behavior the other dashboards'
                 stat rows do: 4 columns -> 2 -> 1 as the viewport narrows
                 (see .ldp-stats in main.css). The inline style this used to
                 have had no way for a @media rule to reach it, which is why
                 it crammed into one row at phone width while Landlord's
                 identical 4-stat layout didn't. -->
            <div id="host-stats-row" class="ldp-stats">
              <div class="trend-card"><div class="trend-area">Gross — This Month</div><div class="trend-price" id="hs-gross-month">—</div></div>
              <div class="trend-card"><div class="trend-area">Net — This Month</div><div class="trend-price" id="hs-net-month">—</div></div>
              <div class="trend-card"><div class="trend-area">Bookings — This Month</div><div class="trend-price" id="hs-bookings">—</div></div>
              <div class="trend-card"><div class="trend-area">Occupancy</div><div class="trend-price" id="hs-occupancy">—</div></div>
            </div>

            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;flex-wrap:wrap;gap:10px;">
              <div style="font-family:'Playfair Display',serif;font-size:19px;font-weight:700;color:var(--dark);">My Properties</div>
              <button class="btn bg" style="background:var(--sur2);" onclick="openAddBuildingModal()">🏢 Add BnBs/Stays</button>
            </div>
            <div id="host-props-full"></div>
          </div>

          <!-- ── VIEW: LISTINGS & SHARING ── -->
          <div class="ldp-view" id="hd-sharing">
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;">
              <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:20px;">
                <div style="font-weight:700;font-size:14px;margin-bottom:4px;">+ List on OMARI Stays</div>
                <div style="font-size:12.5px;color:var(--stone);margin-bottom:14px;">Pick a room type below, then activate it for short or medium-term stay bookings in one click.</div>
                <select class="fi" id="host-link-listing" style="width:100%;margin-bottom:12px;font-size:12.5px;" onchange="onHostLinkListingChange()"></select>
                <div style="display:flex;gap:8px;margin-bottom:8px;">
                  <input class="fi" id="hcfg-weekly" type="number" placeholder="Weekly rate (optional)" style="flex:1;font-size:12.5px;">
                  <input class="fi" id="hcfg-monthly" type="number" placeholder="Monthly rate (optional)" style="flex:1;font-size:12.5px;">
                </div>
                <select class="fi" id="hcfg-guest" style="width:100%;margin-bottom:8px;font-size:12.5px;">
                  <option value="">Best for (optional)</option>
                  <option value="digital_nomad">Digital Nomad</option>
                  <option value="corporate">Corporate</option>
                  <option value="diaspora">Diaspora</option>
                  <option value="ngo_embassy">NGO / Embassy</option>
                  <option value="tourist">Tourist</option>
                </select>
                <div style="display:flex;gap:8px;margin-bottom:8px;">
                  <input class="fi" id="hcfg-minnights" type="number" min="1" placeholder="Min nights" style="flex:1;font-size:12.5px;">
                  <input class="fi" id="hcfg-maxnights" type="number" min="1" placeholder="Max nights" style="flex:1;font-size:12.5px;">
                </div>
                <input class="fi" id="hcfg-wifi" type="number" placeholder="Wifi speed, Mbps (optional)" style="width:100%;margin-bottom:12px;font-size:12.5px;">
                <button class="btn bp" style="width:100%;justify-content:center;font-size:13px;" id="host-configure-btn" onclick="configureStayListing()">Configure Stay Listing →</button>
              </div>
              <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:20px;">
                <div style="font-weight:700;font-size:14px;margin-bottom:4px;">🔗 Your Direct Booking Link</div>
                <div style="font-size:12.5px;color:var(--stone);margin-bottom:12px;">Share on WhatsApp, Instagram, with repeat guests — you pay <strong id="hd-link-commission">${hostCommissionPhrase()}</strong> on every booking.</div>
                <div style="background:var(--sur2);border-radius:8px;padding:10px 14px;font-size:12px;font-family:monospace;color:var(--dark);margin-bottom:10px;word-break:break-all;" id="direct-link-display">Select a listing above</div>
                <div style="display:flex;gap:7px;">
                  <button class="btn bg" style="flex:1;justify-content:center;font-size:11.5px;" onclick="copyDirectLink()">📋 Copy Link</button>
                  <button class="btn bg" style="flex:1;justify-content:center;font-size:11.5px;" onclick="shareDirectLinkWA()">📱 WhatsApp</button>
                </div>
              </div>
            </div>
          </div>

          <!-- ── VIEW: BOOKINGS ── -->
          <div class="ldp-view" id="hd-bookings">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;flex-wrap:wrap;gap:10px;">
              <div style="font-family:'Playfair Display',serif;font-size:19px;font-weight:700;color:var(--dark);">Bookings</div>
              <label style="display:flex;align-items:center;gap:8px;font-size:12.5px;color:var(--stone);cursor:pointer;">
                <input type="checkbox" id="hd-pref-new_booking_received" onchange="hdToggleBookingNotifPref(this.checked)">
                Notify me of new bookings
              </label>
            </div>
            <div id="host-bookings-full"></div>
          </div>

          <!-- ── VIEW: FACILITIES ── -->
          ${portalInboxViewHtml('hd-messages', 'hd-msg-mount', 'Conversations with guests about your stays.')}

          <div class="ldp-view" id="hd-facilities">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;flex-wrap:wrap;gap:10px;">
              <div style="font-family:'Playfair Display',serif;font-size:19px;font-weight:700;color:var(--dark);">Facilities</div>
              <button class="btn bg" style="background:var(--sur2);" onclick="openAddFacilityModal()">🤝 Add a Facility</button>
            </div>
            <div id="host-facilities-full"></div>
          </div>

          <!-- ── VIEW: DEALS & VIDEOS ── -->
          <div class="ldp-view" id="hd-promote">
            <div class="hd-pay-grid">
              <div class="hd-card">
                <div class="hd-card-title">🏷️ Seasonal deals</div>
                <div class="hd-card-sub">Run a holiday or off-season deal. Guests see your normal price struck through, and the deal price is charged for every booked night it covers.</div>
                <div class="hd-form">
                  <label class="fl" for="hd-deal-listing">Which stay</label>
                  <select class="fi" id="hd-deal-listing"></select>
                  <label class="fl" for="hd-deal-name">Deal name</label>
                  <input class="fi" id="hd-deal-name" maxlength="60" placeholder="e.g. Christmas Special">
                  <div class="hd-form-row">
                    <div><label class="fl" for="hd-deal-start">First night</label><input class="fi" type="date" id="hd-deal-start"></div>
                    <div><label class="fl" for="hd-deal-end">Last night</label><input class="fi" type="date" id="hd-deal-end"></div>
                  </div>
                  <div class="hd-form-row">
                    <div><label class="fl" for="hd-deal-type">Discount</label>
                      <select class="fi" id="hd-deal-type" onchange="hdDealTypeChanged()"><option value="percent">Percentage off</option><option value="price">New nightly price</option></select></div>
                    <div><label class="fl" for="hd-deal-value" id="hd-deal-value-label">Percentage off</label><input class="fi" type="number" min="1" id="hd-deal-value" placeholder="e.g. 20"></div>
                  </div>
                  <button class="btn bp" style="width:100%;justify-content:center;" id="hd-deal-add" onclick="hdAddDeal()">Add deal</button>
                </div>
                <div id="hd-deals-list" class="hd-promo-list"></div>
              </div>
              <div class="hd-card">
                <div class="hd-card-title">▶️ Videos</div>
                <div class="hd-card-sub">Add links to your videos of a stay on YouTube, TikTok, Instagram or Facebook. They show on the listing and open on that platform, up to 6 per stay.</div>
                <div class="hd-form">
                  <label class="fl" for="hd-video-listing">Which stay</label>
                  <select class="fi" id="hd-video-listing"></select>
                  <label class="fl" for="hd-video-url">Video link</label>
                  <input class="fi" id="hd-video-url" placeholder="https://www.youtube.com/watch?v=…">
                  <label class="fl" for="hd-video-caption">Caption (optional)</label>
                  <input class="fi" id="hd-video-caption" maxlength="120" placeholder="e.g. Sunset from the balcony">
                  <label style="display:flex;gap:8px;align-items:flex-start;font-size:12.5px;margin:4px 0 10px;"><input type="checkbox" id="hd-video-consent" style="margin-top:2px;"> <span>${VIDEO_CONSENT_TEXT}</span></label>
                  <button class="btn bp" style="width:100%;justify-content:center;" id="hd-video-add" onclick="hdAddVideo()">Add video</button>
                  <div class="hd-card-sub" style="margin:8px 0 0;">Videos show on a stay once its ownership is verified. Guests can report a video, which hides it until OMARI checks it.</div>
                </div>
                <div id="hd-videos-list" class="hd-promo-list"></div>
              </div>
            </div>
          </div>

          <!-- ── VIEW: PAYMENTS & DEPOSITS ── -->
          <div class="ldp-view" id="hd-payments">
            <div class="hd-pay-grid">
              <div class="hd-card">
                <div class="hd-card-title" data-help="deposit">💳 Deposit to book</div>
                <div class="hd-card-sub">How much guests pay through OMARI when they book. The rest is due at check-in: they pay it in the app before they arrive, or to you in person.</div>
                <div class="hd-dep-options" id="hd-dep-options" role="radiogroup" aria-label="Deposit to book">
                  ${STAY_DEPOSIT_PERCENT_OPTIONS.map(p => `<button type="button" class="hd-dep-opt" role="radio" aria-checked="false" data-pct="${p}" onclick="hdSetDepositPercent(${p})">${p === 100 ? 'Full payment' : p + '%'}</button>`).join('')}
                </div>
                <!-- Any other whole percentage, 0 to 100. -->
                <div class="hd-dep-custom">
                  <label for="hd-dep-custom-input">Or choose your own</label>
                  <span class="hd-dep-custom-field"><input type="number" class="fi" id="hd-dep-custom-input" min="${MIN_STAY_DEPOSIT_PERCENT}" max="100" step="1" inputmode="numeric" placeholder="e.g. 40" onkeydown="if(event.key==='Enter'){event.preventDefault();hdSaveCustomDeposit();}"><span aria-hidden="true">%</span></span>
                  <button type="button" class="btn bg" onclick="hdSaveCustomDeposit()">Save</button>
                </div>
                <div class="hd-dep-msg" id="hd-dep-msg" aria-live="polite"></div>
                <div class="hd-advice">
                  <div class="hd-advice-title">Our advice</div>
                  <p>Keep <strong>full payment</strong> if most of your stays are one or two nights. A guest who doesn't turn up has already paid for the whole stay.</p>
                  <p>If guests usually stay a week or longer, <strong>30%</strong> works well. A smaller amount up front makes a long stay easier to book, and the balance is collected before or at check-in. If a guest doesn't turn up, the deposit is all you'll have been paid.</p>
                  <p><strong>0%</strong> makes booking easiest, but nothing reaches you until check-in: if a guest doesn't turn up, you're paid nothing for those nights.</p>
                  <p class="hd-advice-foot">Your choice applies to every booking, however soon the stay starts. OMARI's fees (<span id="hd-advice-fees">${hostFeesPhrase()}</span>) are always paid when booking. So at 0%, or anything below about <span id="hd-advice-share">${HD_COMMISSION.feeShare}</span>%, guests pay just those fees to book. Changes apply to new bookings only.</p>
                </div>
              </div>
              <div class="hd-card">
                <div class="hd-card-title" data-help="balance">💰 Your balance</div>
                <div class="hd-bal-row"><span>Available to withdraw</span><strong id="hd-bal-available">—</strong></div>
                <div class="hd-bal-row"><span>Held until check-in</span><strong id="hd-bal-pending">—</strong></div>
                <button class="btn bp" style="width:100%;justify-content:center;margin-top:12px;font-size:13px;" onclick="hdWithdraw()">↗ Withdraw</button>
                <div class="hd-card-sub" style="margin-top:8px;margin-bottom:0;">Sends to: <strong id="hd-payout-current">your account's M-Pesa number</strong></div>
                <div class="hd-card-sub" style="margin-top:12px;margin-bottom:0;">Your share of what guests pay in the app is held until their check-in date, then becomes available to withdraw to your payout details. Balances guests pay you in person never pass through OMARI; mark them received on the booking.</div>
              </div>
              <div class="hd-card">
                <div class="hd-card-title">🏦 Payout details</div>
                <div class="hd-card-sub">Where OMARI sends your withdrawals: an M-Pesa number, your business Paybill, or a Till.</div>
                <label class="fl" for="hd-po-method">Send my payouts to</label>
                <select class="fi" id="hd-po-method" onchange="hdPayoutMethodChanged()" style="width:100%;margin-bottom:10px;">
                  <option value="mpesa">M-Pesa number</option>
                  <option value="paybill">Paybill</option>
                  <option value="till">Till (Buy Goods)</option>
                </select>
                <div id="hd-po-mpesa">
                  <label class="fl" for="hd-po-phone">M-Pesa number</label>
                  <input class="fi" id="hd-po-phone" type="tel" inputmode="tel" placeholder="0712 345 678" style="width:100%;margin-bottom:10px;">
                </div>
                <div id="hd-po-business" style="display:none;">
                  <label class="fl" for="hd-po-business-number" id="hd-po-business-label">Paybill number</label>
                  <input class="fi" id="hd-po-business-number" inputmode="numeric" placeholder="e.g. 247247" style="width:100%;margin-bottom:10px;">
                </div>
                <div id="hd-po-account" style="display:none;">
                  <label class="fl" for="hd-po-account-number">Account number at the Paybill</label>
                  <input class="fi" id="hd-po-account-number" maxlength="13" placeholder="Up to 13 letters or digits" style="width:100%;margin-bottom:10px;">
                </div>
                <label class="fl" for="hd-po-name">Name on the account (optional)</label>
                <input class="fi" id="hd-po-name" maxlength="60" placeholder="e.g. Teirah Stays Ltd" style="width:100%;margin-bottom:10px;">
                <div id="hd-po-password-wrap">
                  <label class="fl" for="hd-po-password">Your OMARI password</label>
                  <input class="fi" id="hd-po-password" type="password" autocomplete="current-password" style="width:100%;margin-bottom:10px;">
                </div>
                <button type="button" class="btn bp" style="width:100%;justify-content:center;font-size:13px;" onclick="hdSavePayoutMethod()">Save payout details</button>
                <div class="hd-dep-msg" id="hd-po-msg" aria-live="polite"></div>
                <div class="hd-card-sub" style="margin-top:10px;margin-bottom:0;">For your safety, withdrawals in the first 48 hours after you change these details wait for OMARI to check them, and we email you about every change.</div>
              </div>
            </div>
          </div>

          <!-- ── VIEW: PRICING & REPORTS ── -->
          <div class="ldp-view" id="hd-pricing">
            <div style="display:grid;grid-template-columns:1.5fr 1fr;gap:20px;align-items:start;">
              <div>
                <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:20px;margin-bottom:16px;">
                  <div style="font-weight:700;font-size:14px;margin-bottom:4px;">💹 Dynamic Pricing Suggestions</div>
                  <div style="font-size:12.5px;color:var(--stone);margin-bottom:14px;">See how your rate compares to comparable properties nearby</div>
                  <div style="display:flex;gap:8px;margin-bottom:12px;">
                    <select class="fi" id="dp-listing-id" style="flex:1;font-size:12.5px;" onchange="fetchPricingSuggestion()" aria-label="Your stay"><option value="">Loading your stays…</option></select>
                    <button class="btn bg" style="font-size:12.5px;" onclick="fetchPricingSuggestion()">Check →</button>
                  </div>
                  <div id="dp-result" style="display:none;">
                    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:12px;">
                      <div style="background:var(--sur2);border-radius:8px;padding:10px;text-align:center;">
                        <div style="font-size:11px;color:var(--stone);margin-bottom:3px;">YOUR RATE</div>
                        <div style="font-weight:700;color:var(--dark);" id="dp-your-rate">—</div>
                      </div>
                      <div style="background:var(--sur2);border-radius:8px;padding:10px;text-align:center;">
                        <div style="font-size:11px;color:var(--stone);margin-bottom:3px;">MARKET AVG</div>
                        <div style="font-weight:700;color:var(--dark);" id="dp-market-avg">—</div>
                      </div>
                      <div style="background:#E8F5E9;border-radius:8px;padding:10px;text-align:center;">
                        <div style="font-size:11px;color:#1B4332;margin-bottom:3px;">SUGGESTED</div>
                        <div style="font-weight:700;color:#1B4332;" id="dp-suggested">—</div>
                      </div>
                    </div>
                    <div id="dp-insight" style="font-size:12.5px;color:var(--stone);"></div>
                  </div>
                </div>

                <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:20px;">
                  <div style="font-weight:700;font-size:14px;margin-bottom:4px;">🏅 OMARI stay badges</div>
                  <div style="font-size:12px;color:var(--stone);margin-bottom:12px;">Guests see the badge on your stay's card. Select stays show first in stay results and are featured.</div>
                  <div style="display:flex;flex-direction:column;gap:10px;">
                    ${STAY_TIERS.map(t => `<div class="hd-tier hd-tier-${t}">
                      <span class="stay-tier stay-tier-${t}">${STAY_TIER_INFO[t].icon ? STAY_TIER_INFO[t].icon + ' ' : ''}${STAY_TIER_INFO[t].label}</span>
                      <div style="font-size:11.5px;color:var(--stone);margin-top:5px;">${STAY_TIER_INFO[t].about}</div>
                    </div>`).join('')}
                  </div>
                  <div id="hd-tier-mine" class="hd-tier-mine"></div>
                  <!-- A real request now (hdRequestInspection below): it waits in
                       the admin dashboard's Inspection Requests queue, and the
                       host sees where it stands here. -->
                  <div class="hd-insp" id="hd-insp">
                    <div class="hd-insp-title">Ask OMARI to inspect a stay</div>
                    <div class="hd-insp-sub" style="margin-bottom:8px;">OMARI visits and checks it. If it passes, it gets the OMARI Verified badge.</div>
                    <label class="fl" for="hd-insp-listing">Which stay</label>
                    <select class="fi" id="hd-insp-listing"></select>
                    <label class="fl" for="hd-insp-note" style="margin-top:8px;">Anything we should know (optional)</label>
                    <textarea class="fi" id="hd-insp-note" rows="2" maxlength="500" placeholder="e.g. Best days to visit, or who will meet the inspector"></textarea>
                    <button class="btn bp" id="hd-insp-btn" style="width:100%;justify-content:center;margin-top:10px;font-size:12.5px;" onclick="hdRequestInspection()">Request Property Inspection →</button>
                    <div id="hd-insp-list" class="hd-insp-list"></div>
                  </div>
                </div>
              </div>
              <div>
                <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:20px;">
                  <div style="font-weight:700;font-size:14px;margin-bottom:4px;">🧾 KRA Tax Report</div>
                  <div style="font-size:12.5px;color:var(--stone);margin-bottom:14px;">One-click annual rental income export, formatted for KRA self-assessment. VAT threshold alerts included.</div>
                  <div style="display:flex;gap:8px;margin-bottom:12px;">
                    <select class="fi" id="kra-year" style="flex:1;font-size:12.5px;">
                      ${KRA_YEAR_OPTIONS}
                    </select>
                    <button class="btn bg" style="font-size:12.5px;" onclick="generateKRAReport()">Generate →</button>
                  </div>
                  <div id="kra-report-result" style="display:none;font-size:12.5px;line-height:1.7;"></div>
                </div>
              </div>
            </div>
          </div>

        </div>
      </div>
    </div>
  `;

  const name = (window.currentUser && window.currentUser.name) || 'Host';
  const nameEl = document.getElementById('hd-user-name'); if (nameEl) nameEl.textContent = name;
  const avEl = document.getElementById('hd-user-avatar');
  if (avEl) avEl.innerHTML = avatarHtml(name, window.currentUser?.avatar_url);
}

// Mirrors pdNav()/ldpNav()'s dispatch shape, scoped to #host-portal
// specifically so it can never affect another portal's nav-item/view state.
function hdNav(navEl, viewId) {
  closePortalSidebar();
  const portal = document.getElementById('host-portal');
  if (!portal) return;
  if (navEl) {
    portal.querySelectorAll('.ldp-nav-item').forEach(n => n.classList.remove('ldp-active'));
    navEl.classList.add('ldp-active');
    const grp = navEl.closest('.ldp-nav-group'); if (grp) grp.classList.remove('collapsed');
  }
  portal.querySelectorAll('.ldp-view').forEach(v => v.classList.remove('active'));
  const target = document.getElementById(viewId);
  if (target) target.classList.add('active');
  if (viewId === 'hd-payments') loadAndRenderHostPayments();
  if (viewId === 'hd-pricing') loadAndRenderHostInspections();
  if (viewId === 'hd-promote') loadAndRenderHostPromote();
  if (viewId === 'hd-messages') openPortalInbox('hd-msg-mount');
  window.viewChanged?.();

  const titles = {
    'hd-dashboard': ['Host Dashboard', hdDashboardSubtitle()],
    'hd-sharing': ['Listings & Sharing', 'Activate a room type for stay bookings and share its direct link.'],
    'hd-bookings': ['Bookings', 'Every booking request across your room types, newest first.'],
    'hd-messages': ['Messages', 'Conversations with guests about your stays.'],
    'hd-facilities': ['Facilities', 'Bookable extras guests can add to their stay.'],
    'hd-payments': ['Payments & Deposits', 'Choose how guests pay to book, and withdraw what you have earned.'],
    'hd-promote': ['Deals & Videos', 'Run seasonal deals and show guests videos of your stays.'],
    'hd-pricing': ['Pricing & Reports', 'Compare your rates, review verification tiers, and export KRA tax reports.'],
  };
  const info = document.getElementById('hd-topbar-info');
  if (info && titles[viewId]) {
    info.innerHTML = '<div class="ldp-topbar-title">' + titles[viewId][0] + '</div>'
      + '<div class="ldp-topbar-sub">' + titles[viewId][1] + '</div>';
  }
}
window.hdNav = hdNav;

// WI-47: a real, data-driven line instead of the same fixed sentence every
// time -- mirrors Provider Dashboard's own pdDashboardSubtitle(). Fed by
// app.js's loadHostDashboard() via hdSetTopbarStats() below, since that's
// where the real stats (GET /api/stays/ext/host-dashboard) already live --
// no new fetch here.
let _hdBookingsMonth = 0, _hdOccupancyPct = 0;
function hdDashboardSubtitle() {
  if (_hdBookingsMonth === 0) return 'Manage your rooms and room types across every property you operate.';
  return _hdBookingsMonth + (_hdBookingsMonth === 1 ? ' booking' : ' bookings') + ' this month · ' + _hdOccupancyPct + '% occupancy.';
}
export function hdSetTopbarStats(bookingsMonth, occupancyPct) {
  _hdBookingsMonth = bookingsMonth; _hdOccupancyPct = occupancyPct;
  const dash = document.getElementById('hd-dashboard');
  const info = document.getElementById('hd-topbar-info');
  if (dash && info && dash.classList.contains('active')) {
    info.innerHTML = '<div class="ldp-topbar-title">Host Dashboard</div>'
      + '<div class="ldp-topbar-sub">' + hdDashboardSubtitle() + '</div>';
  }
}

// Leaves the host portal and goes back to the public site. Mirrors
// closeProviderPortal()/closeLandlordPortal().
export function closeHostPortal() {
  document.getElementById('host-portal')?.classList.remove('open');
  document.body.classList.remove('host-mode');
  unlockBodyScroll();
  closePortalSidebar();
  if (document.getElementById('host-dashboard')?.classList.contains('act')) {
    navigate('home');
  }
}
window.closeHostPortal = closeHostPortal;

// Fetches the host's own buildings + their room-type listings and renders
// them grouped -- same underlying data openAddBuildingModal()/
// openAddUnitTypeModal() write to, just read back here. Occupancy shown is
// the aggregate figure from the real stats endpoint (#hs-occupancy above),
// not a per-room-type figure -- unlike the Landlord Portal's tenant-based
// occupancy, a host's occupancy comes from bookings, which aren't tracked
// per unit-type listing yet, so showing a fabricated per-room "occupied"
// status here would be dishonest. Room types instead show their real price
// and review status, which is what's actually known per row today.
// How many guests a stay sleeps, set in place. The homepage's guest filter
// uses it; a stay without one still shows and the host confirms.
function guestsFieldHtml(l) {
  return '<label style="font-size:12px;white-space:nowrap;">Sleeps <input type="number" min="1" max="500" inputmode="numeric" class="fi" style="width:64px;padding:6px 8px;display:inline-block;" value="'
    + (Number(l.max_guests) || '') + '" aria-label="Guests ' + escapeHtml(l.title) + ' sleeps" onchange="saveStayGuests(' + Number(l.id) + ',this)"></label>';
}

window.saveStayGuests = async function (id, input) {
  const n = Number(input.value);
  if (!Number.isInteger(n) || n < 1 || n > 500) { T('Enter how many guests this stay sleeps, from 1 to 500'); return; }
  input.disabled = true;
  try {
    const res = await fetch('/api/listings/' + id, { method: 'PUT', headers: crmAuthHeaders(), body: JSON.stringify({ max_guests: n }) });
    T(res.ok ? 'Saved ✓' : await apiErrorText(res, 'Could not save this. Please try again.'));
  } catch (err) {
    console.error('Failed to save guests:', err);
    T('Could not save this. Check your connection and try again.');
  } finally { input.disabled = false; }
};

export async function loadAndRenderHostProperties() {
  const el = document.getElementById('host-props-full');
  if (!el) return;
  el.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try {
    const token = localStorage.getItem('omari_token');
    const [propsRes, listingsRes] = await Promise.all([
      fetch('/api/properties/mine', { headers: { Authorization: 'Bearer ' + token } }),
      fetch('/api/listings/mine', { headers: { Authorization: 'Bearer ' + token } }),
    ]);
    const buildings = propsRes.ok ? await propsRes.json() : [];
    const listings = listingsRes.ok ? await listingsRes.json() : [];
    // A single-unit-type submission (see submitBuilding() in app.js) creates
    // a plain listing with no property_id at all -- a real standalone
    // listing, not a building. Those would otherwise be invisible here.
    const standalone = listings.filter(function(l) { return !l.property_id; });

    if (!buildings.length && !standalone.length) {
      el.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);font-size:13px;">No BnBs or stays yet. Use "Add BnBs/Stays" to list your first one.</div>';
      return;
    }

    const standaloneHtml = standalone.length
      ? '<div style="background:var(--sur);border:1px solid var(--bdr);border-radius:var(--rl);margin-bottom:16px;overflow:hidden;">'
        + '<table class="ldp-table"><tbody>' + standalone.map(function(l) {
            const lStatus = l.status === 'live' ? 'Active' : l.status === 'pending' ? 'Pending Review' : l.status;
          const verificationStatus = l.verification_tier && l.verification_tier !== 'unverified'
            ? ' · Ownership ' + (l.verification_tier === 'verified' ? 'verified' : l.verification_tier === 'rejected' ? 'verification rejected' : 'verification pending')
            : '';
          return '<tr><td>🏠 ' + escapeHtml(l.title) + '</td>'
            + '<td>KES ' + Number(l.price).toLocaleString() + '/night</td>'
            + '<td>' + guestsFieldHtml(l) + '</td>'
            + '<td><span class="ldp-pill ' + (l.status === 'live' ? 'high' : 'mid') + '"><span class="ldp-dot2"></span>' + lStatus + '</span>' + escapeHtml(verificationStatus) + '</td>'
            + '<td style="font-size:12px;color:var(--stone);white-space:nowrap;">' + escapeHtml(listingInterestText(l)) + '</td>'
            + (l.status === 'archived' ? '<td></td>' : '<td><span class="ldp-card-act" onclick="openTourEditor(' + Number(l.id) + ')">🚪 ' + (hasTour(l) ? 'Edit tour' : 'Add tour') + '</span></td>')
            + '</tr>';
          }).join('') + '</tbody></table>'
      + '</div>'
      : '';

    el.innerHTML = buildings.map(function(b) {
      var units = listings.filter(function(l) { return l.property_id === b.id; });
      var bStatus = b.status === 'live' ? 'Active' : b.status === 'pending' ? 'Pending Review' : b.status;
      var addUnitOnclick = "openAddUnitTypeModal(" + b.id + ",'" + escapeHtml(b.title).replace(/'/g, "\\'") + "','"
        + escapeHtml(b.county || '') + "','" + escapeHtml(b.town || '') + "')";
      var unitRows = units.map(function(u) {
        var uStatus = u.status === 'live' ? 'Active' : u.status === 'pending' ? 'Pending Review' : u.status;
        var verificationStatus = u.verification_tier && u.verification_tier !== 'unverified'
          ? ' · Ownership ' + (u.verification_tier === 'verified' ? 'verified' : u.verification_tier === 'rejected' ? 'verification rejected' : 'verification pending')
          : '';
        return '<tr><td style="padding-left:24px;">' + escapeHtml(u.unit_type || u.title) + '</td>'
          + '<td>KES ' + Number(u.price).toLocaleString() + '/night</td>'
            + '<td>' + guestsFieldHtml(u) + '</td>'
          + '<td><span class="ldp-pill ' + (u.status === 'live' ? 'high' : 'mid') + '"><span class="ldp-dot2"></span>' + uStatus + '</span>' + escapeHtml(verificationStatus) + '</td>'
          + '<td style="font-size:12px;color:var(--stone);white-space:nowrap;">' + escapeHtml(listingInterestText(u)) + '</td>'
            + (u.status === 'archived' ? '<td></td>' : '<td><span class="ldp-card-act" onclick="openTourEditor(' + Number(u.id) + ')">🚪 ' + (hasTour(u) ? 'Edit tour' : 'Add tour') + '</span></td>')
        + '</tr>';
      }).join('');
      return '<div style="background:var(--sur);border:1px solid var(--bdr);border-radius:var(--rl);margin-bottom:16px;overflow:hidden;">'
        + '<div style="padding:14px 18px;background:var(--sur2);display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">'
          + '<div><div style="font-weight:700;color:var(--dark);">🏨 ' + escapeHtml(b.title) + '</div>'
          + '<div style="font-size:12px;color:var(--stone);">📍 ' + escapeHtml((b.area || b.town || '') + ', ' + (b.county || '')) + '</div></div>'
          + '<div style="display:flex;align-items:center;gap:10px;">'
            + '<span class="ldp-pill ' + (b.status === 'live' ? 'high' : 'mid') + '"><span class="ldp-dot2"></span>' + bStatus + '</span>'
            + '<span class="ldp-card-act" onclick="' + addUnitOnclick + '">+ Add Room Type</span>'
          + '</div>'
        + '</div>'
        + (units.length
            ? '<table class="ldp-table"><tbody>' + unitRows + '</tbody></table>'
            : '<div style="padding:14px 18px;font-size:12.5px;color:var(--stone);">No room types yet.</div>')
      + '</div>';
    }).join('') + standaloneHtml;
  } catch (err) {
    console.error('Failed to load host properties:', err);
    el.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Unable to load — check your connection</div>';
  }
}
window.loadAndRenderHostProperties = loadAndRenderHostProperties;

// Fetches every booking against the host's own stay listings, any status --
// a pipeline view, not the income figure #hs-bookings already shows (that one
// deliberately counts paid-only; see GET /api/stays/ext/host-dashboard).
// WI-42: previously a host had no way to see WHO booked, only a monthly count.
export async function loadAndRenderHostBookings() {
  const el = document.getElementById('host-bookings-full');
  if (!el) return;
  el.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try {
    const token = localStorage.getItem('omari_token');
    const [res, prefRes] = await Promise.all([
      fetch('/api/stays/ext/host-dashboard/bookings', { headers: { Authorization: 'Bearer ' + token } }),
      fetch('/api/stays/ext/host-dashboard/notification-preferences', { headers: { Authorization: 'Bearer ' + token } }),
    ]);
    const prefCb = document.getElementById('hd-pref-new_booking_received');
    if (prefCb && prefRes.ok) prefCb.checked = (await prefRes.json()).new_booking_received !== false;
    // A server error goes to the catch below, not "No bookings yet".
    if (!res.ok) throw new Error('Host bookings request failed (' + res.status + ')');
    const bookings = await res.json();
    if (!bookings.length) {
      el.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);font-size:13px;">No bookings yet.</div>';
      return;
    }
    // Money per booking comes from hostStayPaymentSummary() (shared with the
    // guest's own views via stay-payment-state.js): for a deposit booking,
    // what's been paid, what's still due at check-in and how it was settled,
    // plus what the host earns after OMARI's commission.
    el.innerHTML = '<div style="background:var(--sur);border:1px solid var(--bdr);border-radius:var(--rl);overflow:hidden;">'
      + '<table class="ldp-table"><tbody>' + bookings.map(function(b) {
          var summary = hostStayPaymentSummary(b);
          var dates = b.check_in && b.check_out
            ? new Date(b.check_in).toLocaleDateString() + ' – ' + new Date(b.check_out).toLocaleDateString()
            : '—';
          var id = Number(b.id);
          var action = summary.canMarkBalanceReceived && Number.isSafeInteger(id)
            ? '<button type="button" class="ldp-card-act hd-mark-balance" data-booking-id="' + id + '" onclick="hdMarkBalanceReceived(' + id + ')">Mark balance received</button>'
            : '';
          // Up to the day before check-in; the server checks this again.
          var starts = b.check_in ? new Date(b.check_in) : null;
          if (!['cancelled', 'completed'].includes(b.status) && starts && starts > new Date() && Number.isSafeInteger(id)) {
            action += '<button type="button" class="ldp-card-act hd-cancel-booking" onclick="hdCancelBooking(' + id + ')">Cancel booking</button>';
          }
          return '<tr data-booking-id="' + (Number.isSafeInteger(id) ? id : '') + '"><td>' + escapeHtml(b.guest_name || 'Guest') + '<div style="font-size:11px;color:var(--stone);">' + escapeHtml(b.listing_title) + '</div></td>'
            + '<td>' + dates + (b.guests ? ' · ' + Number(b.guests) + ' guest' + (b.guests === 1 ? '' : 's') : '') + '</td>'
            + '<td>' + kes(b.total_amount) + summary.lines.map(function(line) { return '<div class="hd-bk-line">' + escapeHtml(line) + '</div>'; }).join('') + '</td>'
            + '<td><span class="ldp-pill ' + summary.pill.cls + '"><span class="ldp-dot2"></span>' + summary.pill.label + '</span></td>'
            + '<td>' + action + '</td>'
          + '</tr>';
        }).join('') + '</tbody></table>'
    + '</div>';
  } catch (err) {
    console.error('Failed to load host bookings:', err);
    el.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Unable to load — check your connection</div>';
  }
}
window.loadAndRenderHostBookings = loadAndRenderHostBookings;

// ── Payments & Deposits ───────────────────────────────────────────────────
// The deposit setting (GET/PUT /api/stays/ext/host-dashboard/booking-settings)
// and the host's own ledger balance (GET /api/payouts/balance), with the same
// withdrawal path the agent, landlord and provider dashboards already use.

function hdAuthHeaders() {
  const headers = { 'Content-Type': 'application/json' };
  const token = localStorage.getItem('omari_token');
  if (token) headers.Authorization = 'Bearer ' + token;
  return headers;
}

// What a guest pays to book at this deposit, in words.
export function depositChoiceText(pct, feeShare = HD_COMMISSION.feeShare) {
  const n = Number(pct);
  if (n >= 100) return 'Guests pay the full amount when they book.';
  if (n < feeShare) {
    return `Guests pay only OMARI's booking fee (about ${feeShare}% of the total) when they book. Everything you earn is due at check-in.`;
  }
  return `Guests pay ${n}% when they book and the rest by check-in.`;
}

function hdRenderDepositChoice(pct) {
  let matched = false;
  document.querySelectorAll('#hd-dep-options .hd-dep-opt').forEach(btn => {
    const on = Number(btn.dataset.pct) === Number(pct);
    if (on) matched = true;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-checked', on ? 'true' : 'false');
  });
  // A percentage that isn't a quick pick shows in the box instead.
  const custom = document.getElementById('hd-dep-custom-input');
  if (custom) custom.value = matched ? '' : String(pct);
  const msg = document.getElementById('hd-dep-msg');
  if (msg) msg.textContent = depositChoiceText(pct);
}

export function hdSaveCustomDeposit() {
  const input = document.getElementById('hd-dep-custom-input');
  const raw = input ? input.value.trim() : '';
  const n = Number(raw);
  if (raw === '' || !Number.isInteger(n) || n < MIN_STAY_DEPOSIT_PERCENT || n > 100) {
    T(`Enter a whole number from ${MIN_STAY_DEPOSIT_PERCENT} to 100`);
    if (input) input.focus();
    return;
  }
  hdSetDepositPercent(n);
}
window.hdSaveCustomDeposit = hdSaveCustomDeposit;

export async function loadAndRenderHostPayments() {
  hdRenderDepositChoice(DEFAULT_STAY_DEPOSIT_PERCENT);
  try {
    const [settingsRes, balanceRes, methodRes] = await Promise.all([
      fetch('/api/stays/ext/host-dashboard/booking-settings', { headers: hdAuthHeaders() }),
      fetch('/api/payouts/balance', { headers: hdAuthHeaders() }),
      fetch('/api/payouts/method', { headers: hdAuthHeaders() }),
    ]);
    if (settingsRes.ok) {
      const settings = await settingsRes.json();
      hdApplyCommissionTerms(settings);
      hdRenderDepositChoice(settings.deposit_percent);
    }
    // The default shown above would otherwise look like the host's saved choice.
    else hdDepositLoadFailed();
    if (balanceRes.ok) {
      const bal = await balanceRes.json();
      const set = (id, v) => { const el = document.getElementById(id); if (el) { el.textContent = kes(v); el.title = ''; } };
      set('hd-bal-available', bal.available);
      set('hd-bal-pending', bal.pending);
    } else {
      balanceLoadFailed(['hd-bal-available', 'hd-bal-pending']);
    }
    // Where withdrawals go (GET /api/payouts/method).
    if (methodRes.ok) hdRenderPayoutMethod(await methodRes.json());
    else hdPayoutMessage('We couldn\u2019t load your payout details. Refresh to try again before changing them.');
  } catch (err) {
    console.error('Failed to load host payments:', err);
    hdDepositLoadFailed();
    balanceLoadFailed(['hd-bal-available', 'hd-bal-pending']);
  }
}

function hdDepositLoadFailed() {
  const msg = document.getElementById('hd-dep-msg');
  if (msg) msg.textContent = 'We couldn\u2019t load your saved deposit setting, so the choice above may not be yours. Refresh to try again before changing it.';
}
window.loadAndRenderHostPayments = loadAndRenderHostPayments;

export async function hdSetDepositPercent(pct) {
  try {
    const res = await fetch('/api/stays/ext/host-dashboard/booking-settings', {
      method: 'PUT', headers: hdAuthHeaders(), body: JSON.stringify({ deposit_percent: pct }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { T(data.error || 'Unable to save your deposit setting'); return; }
    hdApplyCommissionTerms(data);
    hdRenderDepositChoice(data.deposit_percent);
    const saved = Number(data.deposit_percent);
    T(saved >= 100 ? 'Guests now pay in full when they book'
      : saved < HD_COMMISSION.feeShare ? 'Guests now pay only OMARI\u2019s booking fee to book'
      : `Guests now pay a ${saved}% deposit to book`);
  } catch (err) {
    console.error('Failed to save deposit setting:', err);
    T('Unable to reach the server — check your connection');
  }
}
window.hdSetDepositPercent = hdSetDepositPercent;

// ── Payout details (GET/PUT /api/payouts/method) ─────────────────────────
function hdPayoutMessage(text) {
  const msg = document.getElementById('hd-po-msg');
  if (msg) msg.textContent = text;
}

export function hdPayoutMethodChanged() {
  const method = document.getElementById('hd-po-method')?.value || 'mpesa';
  const show = (id, on) => { const el = document.getElementById(id); if (el) el.style.display = on ? '' : 'none'; };
  show('hd-po-mpesa', method === 'mpesa');
  show('hd-po-business', method !== 'mpesa');
  show('hd-po-account', method === 'paybill');
  const label = document.getElementById('hd-po-business-label');
  if (label) label.textContent = method === 'till' ? 'Till number' : 'Paybill number';
}
window.hdPayoutMethodChanged = hdPayoutMethodChanged;

export function payoutHoldText(holdUntil) {
  if (!holdUntil) return '';
  const when = new Date(holdUntil);
  if (Number.isNaN(when.getTime())) return '';
  return 'Your payout details changed recently, so withdrawals wait for OMARI to check them until '
    + when.toLocaleString('en-KE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Nairobi' }) + '.';
}

function hdRenderPayoutMethod(data) {
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v || ''; };
  const method = data.method || 'mpesa';
  const select = document.getElementById('hd-po-method');
  if (select) select.value = method;
  set('hd-po-phone', data.phone ? '0' + String(data.phone).replace(/^254/, '') : '');
  set('hd-po-business-number', data.business_number);
  set('hd-po-account-number', data.account_number);
  set('hd-po-name', data.account_name);
  set('hd-po-password', '');
  const pw = document.getElementById('hd-po-password-wrap');
  if (pw) pw.style.display = data.needs_password === false ? 'none' : '';
  const cur = document.getElementById('hd-payout-current');
  if (cur) cur.textContent = data.description || 'no payout details yet';
  hdPayoutMethodChanged();
  const notes = [];
  if (!data.saved && data.description) notes.push('Using the M-Pesa number on your account until you save other details.');
  if (method !== 'mpesa' && data.b2b_enabled === false) notes.push('Payouts to a Paybill or Till aren\u2019t switched on yet. Withdrawals will work once they are, or switch back to an M-Pesa number.');
  const hold = payoutHoldText(data.hold_until);
  if (hold) notes.push(hold);
  hdPayoutMessage(notes.join(' '));
}

export async function hdSavePayoutMethod() {
  const val = id => (document.getElementById(id)?.value || '').trim();
  const body = {
    method: val('hd-po-method') || 'mpesa',
    phone: val('hd-po-phone'),
    business_number: val('hd-po-business-number'),
    account_number: val('hd-po-account-number'),
    account_name: val('hd-po-name'),
    password: document.getElementById('hd-po-password')?.value || '',
  };
  try {
    const res = await fetch('/api/payouts/method', { method: 'PUT', headers: hdAuthHeaders(), body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { hdPayoutMessage(data.error || 'Unable to save your payout details'); T(data.error || 'Unable to save your payout details'); return; }
    T(data.changed ? 'Payout details saved. We\u2019ve emailed you about the change.' : 'Payout details saved');
    const fresh = await fetch('/api/payouts/method', { headers: hdAuthHeaders() });
    if (fresh.ok) hdRenderPayoutMethod(await fresh.json());
  } catch (err) {
    console.error('Failed to save payout details:', err);
    T('Unable to reach the server — check your connection');
  }
}
window.hdSavePayoutMethod = hdSavePayoutMethod;

export async function hdWithdraw() {
  const available = document.getElementById('hd-bal-available')?.textContent || '';
  const amountStr = prompt('Withdraw how much? (KES)' + (available ? '\nAvailable: ' + available : ''));
  if (!amountStr) return;
  const amount = Number(String(amountStr).replace(/[,\s]/g, ''));
  if (!Number.isFinite(amount) || amount <= 0) { T('Enter a valid amount'); return; }
  try {
    const res = await fetch('/api/payouts', { method: 'POST', headers: hdAuthHeaders(), body: JSON.stringify({ amount }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      T(res.status === 503 ? 'Withdrawals are not switched on yet. Your balance is safe and will be ready when they are.' : (data.error || 'Unable to withdraw'));
      return;
    }
    T(data.status === 'pending_approval'
      ? (data.hold_reason === 'new_payout_details'
        ? 'Withdrawal submitted. Your payout details changed recently, so OMARI will check it first.'
        : 'Withdrawal submitted — awaiting admin approval.')
      : 'Withdrawal on its way to ' + (data.destination || 'your M-Pesa') + '.');
    loadAndRenderHostPayments();
  } catch (err) {
    console.error('Withdrawal failed:', err);
    T('Unable to reach the server — check your connection');
  }
}
window.hdWithdraw = hdWithdraw;

// The guest paid the balance to the host in person. Nothing moves through
// OMARI; the booking just stops showing a balance due (and stops asking the
// guest to pay it in the app).
export async function hdMarkBalanceReceived(bookingId) {
  if (!confirm('Mark this balance as received? Only do this once you have the money from the guest.')) return;
  try {
    const res = await fetch('/api/stays/ext/host-dashboard/bookings/' + encodeURIComponent(bookingId) + '/balance-received', {
      method: 'PATCH', headers: hdAuthHeaders(),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { T(data.error || 'Unable to update this booking'); loadAndRenderHostBookings(); return; }
    T('Balance marked as received');
    loadAndRenderHostBookings();
  } catch (err) {
    console.error('Failed to mark balance received:', err);
    T('Unable to reach the server — check your connection');
  }
}
window.hdMarkBalanceReceived = hdMarkBalanceReceived;

// The host can't take this guest. The guest gets everything back.
export async function hdCancelBooking(bookingId) {
  const reason = prompt('Cancel this booking? The guest gets back everything they paid through OMARI, and you earn nothing from it.\n\nTell the guest why:');
  if (reason === null) return;
  try {
    const res = await fetch('/api/stays/ext/host-dashboard/bookings/' + encodeURIComponent(bookingId) + '/cancel', {
      method: 'PATCH', headers: { ...hdAuthHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify({ reason }),
    });
    const data = await res.json().catch(() => ({}));
    T(res.ok ? 'Booking cancelled. The guest has been told.' : (data.error || 'Unable to cancel this booking'));
    loadAndRenderHostBookings();
  } catch (err) {
    console.error('Failed to cancel booking:', err);
    T('Unable to reach the server — check your connection');
  }
}
window.hdCancelBooking = hdCancelBooking;

// ── Deals & Videos ────────────────────────────────────────────────────────
// Seasonal deals (/api/stays/ext/host-dashboard/deals) and video links
// (/api/stays/ext/host-dashboard/videos) for the host's stay listings. The
// server checks everything; these forms only collect it.

async function hdStayListings() {
  const res = await fetch('/api/listings/mine', { headers: hdAuthHeaders() });
  if (!res.ok) throw new Error('Listings request failed (' + res.status + ')');
  const rows = await res.json();
  return rows.filter(l => l.type === 'stay');
}

function hdFillListingSelect(id, listings, withAll) {
  const sel = document.getElementById(id);
  if (!sel) return;
  const keep = sel.value;
  sel.innerHTML = (withAll ? '<option value="">All my stays</option>' : '')
    + listings.map(l => '<option value="' + Number(l.id) + '">' + escapeHtml(l.title) + ' · KES ' + Number(l.nightly_rate || l.price).toLocaleString() + '/night</option>').join('');
  if (keep && [...sel.options].some(o => o.value === keep)) sel.value = keep;
}

function hdRenderDeals(deals) {
  const el = document.getElementById('hd-deals-list');
  if (!el) return;
  if (!deals.length) { el.innerHTML = '<div class="hd-promo-empty">No deals running or coming up.</div>'; return; }
  const today = nairobiDateString();
  el.innerHTML = deals.map(d => {
    const live = d.starts_on <= today && d.ends_on >= today;
    return '<div class="hd-promo-item" data-deal-id="' + Number(d.id) + '">'
      + '<div style="flex:1;min-width:0;">'
        + '<div class="hd-promo-title">' + escapeHtml(d.name) + ' <span class="ldp-pill ' + (live ? 'high' : 'mid') + '"><span class="ldp-dot2"></span>' + (live ? 'Live now' : 'Upcoming') + '</span></div>'
        + '<div class="hd-promo-sub">' + escapeHtml(dealOffer(d)) + ' · ' + escapeHtml(dealDates(d)) + ' · ' + escapeHtml(d.listing_title || 'All my stays') + '</div>'
      + '</div>'
      + '<button type="button" class="ldp-card-act" onclick="hdDeleteDeal(' + Number(d.id) + ')">Remove</button>'
    + '</div>';
  }).join('');
}

function hdRenderVideos(videos) {
  const el = document.getElementById('hd-videos-list');
  if (!el) return;
  if (!videos.length) { el.innerHTML = '<div class="hd-promo-empty">No videos yet.</div>'; return; }
  el.innerHTML = videos.map(v => '<div class="hd-promo-item" data-video-id="' + Number(v.id) + '">'
    + '<div style="flex:1;min-width:0;">'
      + '<div class="hd-promo-title">▶ ' + escapeHtml(videoPlatformLabel(v.platform)) + (v.caption ? ' · ' + escapeHtml(v.caption) : '') + '</div>'
      + '<div class="hd-promo-sub">' + escapeHtml(v.listing_title) + '</div>'
      + (videoStatusText(v.status, { verified: v.listing_verified === true }) ? '<div class="hd-promo-sub" style="color:#C8A84B;font-weight:600;">' + escapeHtml(videoStatusText(v.status, { verified: v.listing_verified === true })) + '</div>' : '')
    + '</div>'
    + (v.status === 'reported' || v.status === 'removed' ? '' : '<button type="button" class="ldp-card-act" onclick="hdDeleteVideo(' + Number(v.id) + ')">Remove</button>')
  + '</div>').join('');
}

export async function loadAndRenderHostPromote() {
  try {
    const [listings, dealsRes, videosRes] = await Promise.all([
      hdStayListings(),
      fetch('/api/stays/ext/host-dashboard/deals', { headers: hdAuthHeaders() }),
      fetch('/api/stays/ext/host-dashboard/videos', { headers: hdAuthHeaders() }),
    ]);
    hdFillListingSelect('hd-deal-listing', listings, true);
    hdFillListingSelect('hd-video-listing', listings, false);
    // "No deals yet" would be wrong when they just couldn't be fetched.
    if (dealsRes.ok) hdRenderDeals(await dealsRes.json());
    else showLoadError('hd-deals-list', 'your deals', loadAndRenderHostPromote);
    if (videosRes.ok) hdRenderVideos(await videosRes.json());
    else showLoadError('hd-videos-list', 'your videos', loadAndRenderHostPromote);
  } catch (err) {
    console.error('Failed to load deals and videos:', err);
    showLoadError('hd-deals-list', 'your deals', loadAndRenderHostPromote);
    showLoadError('hd-videos-list', 'your videos', loadAndRenderHostPromote);
  }
}
window.loadAndRenderHostPromote = loadAndRenderHostPromote;

export function hdDealTypeChanged() {
  const type = document.getElementById('hd-deal-type')?.value;
  const label = document.getElementById('hd-deal-value-label');
  const input = document.getElementById('hd-deal-value');
  if (label) label.textContent = type === 'price' ? 'Deal price per night (KES)' : 'Percentage off';
  if (input) input.placeholder = type === 'price' ? 'e.g. 6400' : 'e.g. 20';
}
window.hdDealTypeChanged = hdDealTypeChanged;

export async function hdAddDeal() {
  const type = document.getElementById('hd-deal-type')?.value || 'percent';
  const value = document.getElementById('hd-deal-value')?.value;
  const body = {
    listing_id: document.getElementById('hd-deal-listing')?.value || null,
    name: document.getElementById('hd-deal-name')?.value || '',
    starts_on: document.getElementById('hd-deal-start')?.value || '',
    ends_on: document.getElementById('hd-deal-end')?.value || '',
    discount_type: type,
    [type === 'price' ? 'deal_price' : 'percent_off']: value === '' ? null : Number(value),
  };
  try {
    const res = await fetch('/api/stays/ext/host-dashboard/deals', { method: 'POST', headers: hdAuthHeaders(), body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { T(data.error || 'Unable to add the deal'); return; }
    T('Deal added — guests will see it on your listing');
    ['hd-deal-name', 'hd-deal-start', 'hd-deal-end', 'hd-deal-value'].forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
    loadAndRenderHostPromote();
  } catch (err) {
    console.error('Failed to add deal:', err);
    T('Unable to reach the server — check your connection');
  }
}
window.hdAddDeal = hdAddDeal;

export async function hdDeleteDeal(id) {
  if (!confirm('Remove this deal? Bookings already made with it keep their price.')) return;
  try {
    const res = await fetch('/api/stays/ext/host-dashboard/deals/' + encodeURIComponent(id), { method: 'DELETE', headers: hdAuthHeaders() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { T(data.error || 'Unable to remove the deal'); return; }
    T('Deal removed');
    loadAndRenderHostPromote();
  } catch (err) {
    console.error('Failed to remove deal:', err);
    T('Unable to reach the server — check your connection');
  }
}
window.hdDeleteDeal = hdDeleteDeal;

export async function hdAddVideo() {
  const body = {
    listing_id: document.getElementById('hd-video-listing')?.value || null,
    url: document.getElementById('hd-video-url')?.value || '',
    caption: document.getElementById('hd-video-caption')?.value || '',
    consent: document.getElementById('hd-video-consent')?.checked === true,
  };
  if (!body.consent) { T('Tick the box to confirm this is your own video and everyone in it agreed to be shown'); return; }
  try {
    const res = await fetch('/api/stays/ext/host-dashboard/videos', { method: 'POST', headers: hdAuthHeaders(), body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { T(data.error || 'Unable to add the video'); return; }
    T('Video added to your listing');
    ['hd-video-url', 'hd-video-caption'].forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
    const consent = document.getElementById('hd-video-consent'); if (consent) consent.checked = false;
    loadAndRenderHostPromote();
  } catch (err) {
    console.error('Failed to add video:', err);
    T('Unable to reach the server — check your connection');
  }
}
window.hdAddVideo = hdAddVideo;

export async function hdDeleteVideo(id) {
  if (!confirm('Remove this video from your listing?')) return;
  try {
    const res = await fetch('/api/stays/ext/host-dashboard/videos/' + encodeURIComponent(id), { method: 'DELETE', headers: hdAuthHeaders() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { T(data.error || 'Unable to remove the video'); return; }
    T('Video removed');
    loadAndRenderHostPromote();
  } catch (err) {
    console.error('Failed to remove video:', err);
    T('Unable to reach the server — check your connection');
  }
}
window.hdDeleteVideo = hdDeleteVideo;

// Fetches every facility the host owns across every property/stay listing
// (GET /api/facilities/mine already attaches each one's parent title) and
// groups them under that property/listing, same "owner sees everything"
// idea as loadAndRenderHostProperties() above -- there's no review queue
// here (see server/db.js's listing_facilities comment), so "everything"
// just means both live and hidden, not a pending/rejected distinction.
export async function loadAndRenderHostFacilities() {
  const el = document.getElementById('host-facilities-full');
  if (!el) return;
  el.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try {
    const token = localStorage.getItem('omari_token');
    const res = await fetch('/api/facilities/mine', { headers: { Authorization: 'Bearer ' + token } });
    if (!res.ok) { el.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Unable to load — check your connection</div>'; return; }
    const items = await res.json();

    if (!items.length) {
      el.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);font-size:13px;">No facilities added yet. Use "Add a Facility" to list your first one — a Spa, Go-Karting, a Conference Room, or any other bookable extra.</div>';
      return;
    }

    // Group by parent (property_title if it has one, else the standalone
    // listing's own title) so Sawela Resort's Spa and Go-Karting show under
    // one "Sawela Resort" card, not as two unrelated rows.
    const groups = new Map();
    items.forEach(function(it) {
      const groupKey = it.property_title || it.listing_title || 'Unknown';
      if (!groups.has(groupKey)) groups.set(groupKey, []);
      groups.get(groupKey).push(it);
    });

    const cards = Array.from(groups.entries()).map(function([title, facilities]) {
      const rows = facilities.map(function(it) {
        // rate_unit is allowlisted server-side now (server/routes/facilities.js),
        // same defense-in-depth reasoning as booking-payment.js's own fix for
        // this exact field (OMARI REVIEWER finding, Low -- same root cause as
        // the High finding there, just /mine only ever returns the caller's
        // own rows today, so this one was lower severity). status is also now
        // a real enum ('live'/'hidden') -- normalized rather than trusted raw
        // into the onclick string below, since the old value went straight
        // into a JS string literal, not just HTML.
        const rateLabels = { per_booking: 'per booking', per_night: 'per night', per_guest: 'per guest', per_session: 'per session' };
        const rateLabel = 'KES ' + Number(it.price).toLocaleString() + ' ' + (rateLabels[it.rate_unit] || escapeHtml(String(it.rate_unit)));
        const safeStatus = it.status === 'live' ? 'live' : 'hidden';
        const photoCount = facilityPhotoUrls(it).length;
        const thumb = facilityThumbHtml(it, 44)
          || '<button type="button" class="fac-thumb fac-thumb-empty" style="width:44px;height:44px;" onclick="facAddPhotos(' + it.id + ')" aria-label="Add photos of ' + escapeHtml(it.name) + '" title="Add photos">📷</button>';
        return '<tr><td style="width:56px;">' + thumb + '</td>'
          + '<td>' + escapeHtml(it.name) + '<div style="font-size:11.5px;color:var(--stone);">' + (photoCount ? photoCount + ' photo' + (photoCount === 1 ? '' : 's') : 'No photos yet') + '</div></td>'
          + '<td>' + rateLabel + '</td>'
          + '<td><span class="ldp-pill ' + (safeStatus === 'live' ? 'high' : 'mid') + '"><span class="ldp-dot2"></span>' + (safeStatus === 'live' ? 'Visible' : 'Hidden') + '</span></td>'
          + '<td><span class="ldp-card-act" onclick="facToggleStatus(' + it.id + ',\'' + safeStatus + '\')">' + (safeStatus === 'live' ? 'Hide' : 'Unhide') + '</span>'
          + ' &nbsp;<span class="ldp-card-act" onclick="facAddPhotos(' + it.id + ')">Add photos</span>'
          + ' &nbsp;<span class="ldp-card-act" onclick="facDeleteItem(' + it.id + ')">Delete</span></td>'
        + '</tr>';
      }).join('');
      return '<div style="background:var(--sur);border:1px solid var(--bdr);border-radius:var(--rl);overflow:hidden;margin-bottom:14px;">'
        + '<div style="padding:14px 18px;background:var(--sur2);font-weight:700;color:var(--dark);">🤝 ' + escapeHtml(title) + '</div>'
        + '<table class="ldp-table"><tbody>' + rows + '</tbody></table>'
      + '</div>';
    }).join('');

    el.innerHTML = cards;
  } catch (err) {
    console.error('Failed to load host facilities:', err);
    el.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Unable to load — check your connection</div>';
  }
}

// Hide/Unhide and Delete actions on an existing facility -- live here
// rather than in app.js's submit-time openAddFacilityModal()/submitFacility()
// pair, since they act on a facility already shown in this exact list, not
// on the add-facility modal's own state.
export async function facToggleStatus(id, currentStatus) {
  const token = localStorage.getItem('omari_token');
  const nextStatus = currentStatus === 'live' ? 'hidden' : 'live';
  try {
    const res = await fetch('/api/facilities/' + id, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ status: nextStatus }),
    });
    if (!res.ok) { T(await facErrorText(res, 'That facility could not be updated. Please try again.')); return; }
    loadAndRenderHostFacilities();
  } catch (err) {
    console.error('Failed to update facility status:', err);
    T('Unable to update — check your connection');
  }
}
window.facToggleStatus = facToggleStatus;

export async function facDeleteItem(id) {
  const token = localStorage.getItem('omari_token');
  try {
    const res = await fetch('/api/facilities/' + id, { method: 'DELETE', headers: { Authorization: 'Bearer ' + token } });
    if (!res.ok) { T(await facErrorText(res, 'That facility could not be deleted. Please try again.')); return; }
    loadAndRenderHostFacilities();
  } catch (err) {
    console.error('Failed to delete facility:', err);
    T('Unable to delete — check your connection');
  }
}
window.facDeleteItem = facDeleteItem;

// The server's own reason when it gave one (a 400 says exactly what was
// wrong), otherwise the fallback.
async function facErrorText(res, fallback) {
  try { const data = await res.json(); if (data && typeof data.error === 'string' && data.error) return data.error; } catch { /* not JSON */ }
  return fallback;
}

// "Add photos" on a facility row: also how a host retries after the
// photos chosen in "Add a Facility" failed to upload.
export function facAddPhotos(id) {
  let input = document.getElementById('fac-add-photos-input');
  if (!input) {
    input = document.createElement('input');
    input.type = 'file';
    input.id = 'fac-add-photos-input';
    input.accept = 'image/jpeg,image/png,image/webp';
    input.multiple = true;
    input.style.display = 'none';
    document.body.appendChild(input);
  }
  input.value = '';
  input.onchange = function () { facUploadPhotos(id, input.files); };
  input.click();
}
window.facAddPhotos = facAddPhotos;

export async function facUploadPhotos(id, files) {
  const list = Array.from(files || []);
  if (!list.length) return;
  if (list.length > 10) { T('Choose up to 10 photos at a time.'); return; }
  const form = new FormData();
  list.forEach(function (f) { form.append('photos', f); });
  T('Uploading ' + list.length + ' photo' + (list.length === 1 ? '' : 's') + '…');
  try {
    const res = await fetch('/api/facilities/' + id + '/photos', {
      method: 'POST', headers: { Authorization: 'Bearer ' + localStorage.getItem('omari_token') }, body: form,
    });
    if (!res.ok) { T(await facErrorText(res, 'The photos could not be uploaded. Please try again.')); return; }
    T('Photos added ✓');
    loadAndRenderHostFacilities();
  } catch (err) {
    console.error('Failed to upload facility photos:', err);
    T('The photos could not be uploaded. Check your connection and try again.');
  }
}
window.loadAndRenderHostFacilities = loadAndRenderHostFacilities;

// ── Inspection requests ──────────────────────────────────
// The host picks a stay and asks OMARI to inspect it; the request waits in
// the admin dashboard's Inspection Requests queue. Each request's status
// shows here, so the host knows it was received and what happened next.
export async function loadAndRenderHostInspections() {
  const sel = document.getElementById('hd-insp-listing');
  const list = document.getElementById('hd-insp-list');
  if (!sel || !list) return;
  try {
    const token = localStorage.getItem('omari_token');
    const headers = { Authorization: 'Bearer ' + token };
    const [listingsRes, requestsRes] = await Promise.all([
      fetch('/api/listings/mine', { headers }),
      fetch('/api/stays/ext/host-dashboard/inspection-requests', { headers }),
    ]);
    if (!listingsRes.ok || !requestsRes.ok) throw new Error('Inspection data request failed (' + listingsRes.status + '/' + requestsRes.status + ')');
    const stays = (await listingsRes.json()).filter(l => l.type === 'stay');
    const requests = await requestsRes.json();
    const keep = sel.value;
    sel.innerHTML = stays.length
      ? stays.map(l => '<option value="' + Number(l.id) + '">' + escapeHtml(l.unit_type || l.title) + '</option>').join('')
      : '<option value="">No stays yet. Add one first.</option>';
    if (keep && stays.some(l => String(l.id) === keep)) sel.value = keep;
    const btn = document.getElementById('hd-insp-btn');
    if (btn) btn.disabled = !stays.length;
    // Each stay's badge today, so the host knows where they stand.
    const mine = document.getElementById('hd-tier-mine');
    if (mine) {
      mine.innerHTML = stays.length
        ? '<div class="hd-insp-list-title">Your stays</div>' + stays.map(function (l) {
            const tier = normalizeStayTier(l.stay_tier);
            return '<div class="hd-insp-item"><div class="hd-insp-stay" style="flex:1;min-width:0;">' + escapeHtml(l.unit_type || l.title) + '</div>'
              + '<span class="stay-tier stay-tier-' + tier + '">' + (STAY_TIER_INFO[tier].icon ? STAY_TIER_INFO[tier].icon + ' ' : '') + STAY_TIER_INFO[tier].label + '</span></div>';
          }).join('')
        : '';
    }
    list.innerHTML = requests.length
      ? '<div class="hd-insp-list-title">Your requests</div>' + requests.map(function (r) {
          const tone = r.status === 'done' ? 'high' : r.status === 'declined' ? 'low' : 'mid';
          return '<div class="hd-insp-item" data-request-id="' + Number(r.id) + '">'
            + '<div style="flex:1;min-width:0;"><div class="hd-insp-stay">' + escapeHtml(r.listing_title) + '</div>'
            + '<div class="hd-insp-sub">Asked ' + new Date(r.created_at).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' })
            + (r.admin_note ? ' · ' + escapeHtml(r.admin_note) : '') + '</div></div>'
            + '<span class="ldp-pill ' + tone + '"><span class="ldp-dot2"></span>' + escapeHtml(INSPECTION_STATUS_LABEL[r.status] || r.status) + '</span>'
          + '</div>';
        }).join('')
      : '';
  } catch (err) {
    console.error('Failed to load inspection requests:', err);
    showLoadError(list, 'your inspection requests', loadAndRenderHostInspections);
  }
}
window.loadAndRenderHostInspections = loadAndRenderHostInspections;

export async function hdRequestInspection() {
  const sel = document.getElementById('hd-insp-listing');
  const noteEl = document.getElementById('hd-insp-note');
  const btn = document.getElementById('hd-insp-btn');
  const listingId = Number(sel && sel.value);
  if (!listingId) { T('Choose which stay to inspect'); return; }
  if (btn) { btn.disabled = true; btn.textContent = 'Sending…'; }
  try {
    const res = await fetch('/api/stays/ext/host-dashboard/inspection-requests', {
      method: 'POST', headers: hdAuthHeaders(),
      body: JSON.stringify({ listing_id: listingId, note: noteEl ? noteEl.value : '' }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { T(data.error || 'The request could not be sent. Please try again.'); return; }
    if (noteEl) noteEl.value = '';
    T(data.message || 'Inspection requested.');
    await loadAndRenderHostInspections();
  } catch (err) {
    console.error('Failed to request an inspection:', err);
    T('The request could not be sent. Check your connection and try again.');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Request Property Inspection →'; }
  }
}
window.hdRequestInspection = hdRequestInspection;

// ── Share & Activate a Listing ──────────────────────────────────────────
// Replaces two cards that used to live on the public Stays page's Host tab
// and were pure fakes -- copyDirectLink()/shareDirectLinkWA() copied a
// hardcoded 'omari.co.ke/stay/my-property-12' string, and "Configure Stay
// Listing" was a toast with no backend call behind it at all. The backend
// for this was already real and already tested
// (POST /api/stays/ext/listings/:id, server/routes/stays_ext.js) -- it sets
// a listing's type to 'stay' and generates a real, deterministic
// direct_booking_link from the listing's own title and id. It just had no
// button wired to it. Both cards here act on whichever of the host's own
// listings is selected in the shared #host-link-listing picker, since a
// host can have more than one room type.
let HOST_LINK_LISTINGS = [];

function renderDirectLinkDisplay(listing) {
  const el = document.getElementById('direct-link-display');
  if (!el) return;
  if (!listing) { el.textContent = 'Select a listing above'; return; }
  el.textContent = listing.direct_booking_link
    ? listing.direct_booking_link
    : 'Not configured yet — click "Configure Stay Listing"';
}

export async function loadAndRenderHostLinkPicker() {
  const sel = document.getElementById('host-link-listing');
  if (!sel) return;
  try {
    const token = localStorage.getItem('omari_token');
    const res = await fetch('/api/listings/mine', { headers: { Authorization: 'Bearer ' + token } });
    if (!res.ok) throw new Error('Listings request failed (' + res.status + ')');
    HOST_LINK_LISTINGS = await res.json();
    renderPricingListingPicker();
    if (!HOST_LINK_LISTINGS.length) {
      sel.innerHTML = '<option value="">No listings yet — add a property first</option>';
      renderDirectLinkDisplay(null);
      return;
    }
    sel.innerHTML = HOST_LINK_LISTINGS.map(function(l) {
      return '<option value="' + l.id + '">' + escapeHtml(l.unit_type || l.title) + '</option>';
    }).join('');
    renderDirectLinkDisplay(HOST_LINK_LISTINGS[0]);
  } catch (err) {
    // Not "No listings yet -- add a property first".
    console.error('Failed to load listings for the direct link picker:', err);
    sel.innerHTML = '<option value="">Couldn\u2019t load your listings. Refresh to try again.</option>';
    renderDirectLinkDisplay(null);
    const dp = document.getElementById('dp-listing-id');
    if (dp) dp.innerHTML = '<option value="">Couldn\u2019t load your stays. Refresh to try again.</option>';
  }
}
window.loadAndRenderHostLinkPicker = loadAndRenderHostLinkPicker;

// Dynamic Pricing's stay picker: the host chooses one of their own stays
// rather than typing its listing id. With one stay it's picked for them.
function renderPricingListingPicker() {
  const sel = document.getElementById('dp-listing-id');
  if (!sel) return;
  const keep = sel.value;
  const opts = pricingListingOptions(HOST_LINK_LISTINGS);
  sel.innerHTML = opts.html;
  if (keep && sel.querySelector('option[value="' + keep + '"]')) sel.value = keep;
  else if (opts.selected) sel.value = opts.selected;
}

export function onHostLinkListingChange() {
  const sel = document.getElementById('host-link-listing');
  if (!sel) return;
  const listing = HOST_LINK_LISTINGS.find(function(l) { return String(l.id) === sel.value; });
  renderDirectLinkDisplay(listing || null);
  // Fetch its photos now, so "Share on WhatsApp" can send them on the tap.
  if (listing && canShareFiles()) preparePhotoFiles(listing);
}
window.onHostLinkListingChange = onHostLinkListingChange;

export async function configureStayListing() {
  const sel = document.getElementById('host-link-listing');
  const id = sel && sel.value;
  if (!id) { T('Add a property first, then come back to configure it for stays'); return; }
  const btn = document.getElementById('host-configure-btn');
  if (btn) { btn.disabled = true; btn.textContent = 'Configuring…'; }
  try {
    const token = localStorage.getItem('omari_token');
    // Everything here is optional -- leaving them all blank keeps the old
    // "just activate it" behavior (server defaults min_nights=1/max_nights=90).
    const body = {};
    const weekly = document.getElementById('hcfg-weekly')?.value;
    const monthly = document.getElementById('hcfg-monthly')?.value;
    const guest = document.getElementById('hcfg-guest')?.value;
    const minNights = document.getElementById('hcfg-minnights')?.value;
    const maxNights = document.getElementById('hcfg-maxnights')?.value;
    const wifi = document.getElementById('hcfg-wifi')?.value;
    if (weekly) body.weekly_rate = parseFloat(weekly);
    if (monthly) body.monthly_rate = parseFloat(monthly);
    if (guest) body.target_guest = guest;
    if (minNights) body.min_nights = parseInt(minNights, 10);
    if (maxNights) body.max_nights = parseInt(maxNights, 10);
    if (wifi) body.wifi_speed_mbps = parseInt(wifi, 10);
    const res = await fetch('/api/stays/ext/listings/' + encodeURIComponent(id), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) { T(data.error || 'Unable to configure this listing'); return; }
    const listing = HOST_LINK_LISTINGS.find(function(l) { return String(l.id) === String(id); });
    if (listing) listing.direct_booking_link = data.direct_booking_link;
    renderDirectLinkDisplay(listing);
    T('Listing activated for stay bookings ✓');
  } catch (err) {
    console.error('Failed to configure stay listing:', err);
    T('Unable to reach the server — check your connection');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Configure Stay Listing →'; }
  }
}
window.configureStayListing = configureStayListing;

function selectedLinkListing() {
  const sel = document.getElementById('host-link-listing');
  if (!sel) return null;
  return HOST_LINK_LISTINGS.find(function(l) { return String(l.id) === sel.value; }) || null;
}

export function copyDirectLink() {
  const listing = selectedLinkListing();
  if (!listing || !listing.direct_booking_link) { T('Configure this listing for stays first to get its link'); return; }
  const link = listing.direct_booking_link;
  navigator.clipboard?.writeText(link).then(function() {
    T('Direct booking link copied! Bookings through this link pay ' + hostCommissionPhrase() + ' ✓');
  });
}
window.copyDirectLink = copyDirectLink;

// Same photo sharing as the listing share modal (src/js/share-photos.js): on
// a device that can share files the stay's photos go with the link through
// the share sheet; elsewhere wa.me carries the link, which previews with the
// stay's photos.
export async function shareDirectLinkWA() {
  const listing = selectedLinkListing();
  if (!listing || !listing.direct_booking_link) { T('Configure this listing for stays first to get its link'); return; }
  const message = 'Book my stay directly at ' + listing.direct_booking_link + ' — M-Pesa accepted, instant confirmation';
  if (sharePhotoSources(listing).length && canShareFiles()) {
    const outcome = await sharePhotosNative(listing, message);
    if (outcome === 'shared' || outcome === 'cancelled') return;
    if (outcome === 'retry') { T('Photos are ready. Tap again to send them.'); return; }
  }
  window.open('https://wa.me/?text=' + encodeURIComponent(message), '_blank');
}

// Host Dashboard bell dropdown (WI-42) -- same NOTIFS/loadNotifications()/
// renderNotifList()/handleNotif() data layer as the main site's own bell and
// the Landlord Portal's (WI-34), mirrored function-for-function from
// landlord.js's ldpToggleNotifications()/ldpCloseNotifOutside()/
// ldpCloseNotifications(). A second mounted panel, not a second notification
// concept -- see app.js's own NOTIF_LIST_TARGETS/NOTIF_EXTRA_BADGE_TARGETS.
export function hdToggleNotifications(e) {
  if (e) e.stopPropagation();
  const panel = document.getElementById('hd-notif-panel');
  if (!panel) return;
  if (panel.classList.contains('open')) { hdCloseNotifications(); return; }
  loadNotifications().then(renderNotifList);
  panel.classList.add('open');
  setTimeout(function() {
    document.addEventListener('click', hdCloseNotifOutside, { once: true });
  }, 0);
}
window.hdToggleNotifications = hdToggleNotifications;

function hdCloseNotifOutside(e) {
  const panel = document.getElementById('hd-notif-panel');
  const btn = document.getElementById('hd-notif-btn');
  if (panel && !panel.contains(e.target) && (!btn || !btn.contains(e.target))) {
    panel.classList.remove('open');
  }
}

// Exported: app.js's own handleNotif() (the shared renderNotifList() markup's
// onclick="handleNotif(...)" target, for every mounted bell) calls this
// directly to keep closing every portal's panel unconditionally, the same
// way it already does for ldpCloseNotifications().
export function hdCloseNotifications() {
  const panel = document.getElementById('hd-notif-panel');
  if (panel) panel.classList.remove('open');
}

// The Bookings tab's own single checkbox (WI-42) -- only one preference key
// matters here, unlike the Landlord Portal's five-checkbox Settings panel, so
// this saves immediately on change rather than needing its own Save button.
export async function hdToggleBookingNotifPref(checked) {
  const box = document.getElementById('hd-pref-new_booking_received');
  try {
    const token = localStorage.getItem('omari_token');
    const res = await fetch('/api/stays/ext/host-dashboard/notification-preferences', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ new_booking_received: checked }),
    });
    if (!res.ok) throw new Error('Saving the preference failed (' + res.status + ')');
    T(checked ? 'You\u2019ll be notified of new bookings' : 'New-booking alerts turned off');
  } catch (err) {
    // Put the box back so it shows what is actually saved.
    console.error('Failed to save booking notification preference:', err);
    if (box) box.checked = !checked;
    T('We couldn\u2019t save that setting. Check your connection and try again.');
  }
}
window.hdToggleBookingNotifPref = hdToggleBookingNotifPref;
window.shareDirectLinkWA = shareDirectLinkWA;
