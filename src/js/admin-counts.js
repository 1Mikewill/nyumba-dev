// The admin sidebar's "waiting for you" numbers. All of them come from one
// request (server/routes/admin/pending-counts.js), asked when the dashboard
// opens, every minute, on returning to the tab, and after any queue reloads
// (which every approve/reject does). Nothing is asked while the tab is hidden
// or the dashboard is closed.

import { adAuthHeaders } from './admin-ui.js';

export const ADMIN_COUNTS_REFRESH_MS = 60 * 1000;

// Sidebar badge -> the counts it adds up. Disputes are handled inside the
// Service Providers section, so they show on that badge.
const BADGES = {
  'ad-listing-pending-count': ['listings'],
  'ad-property-pending-count': ['properties'],
  'ad-avatar-report-count': ['avatar_reports'],
  'ad-video-report-count': ['video_reports'],
  'ad-licence-pending-count': ['licences'],
  'ad-verification-pending-count': ['listing_verifications'],
  'ad-inspection-pending-count': ['inspection_requests'],
  'ad-agent-id-pending-count': ['agent_ids'],
  'ad-provider-verification-pending-count': ['provider_verifications', 'service_disputes'],
  'ad-service-item-pending-count': ['service_items'],
  'ad-commission-pending-count': ['commissions'],
  'ad-payout-pending-count': ['payouts'],
  'ad-paybill-pending-count': ['paybill_payments'],
};
// A closed menu group hides its badges, so its heading carries their total
// (main.css shows it only while the group is closed).
const GROUP_TOTALS = {
  'ad-moderation-total': ['ad-listing-pending-count', 'ad-property-pending-count', 'ad-avatar-report-count',
    'ad-licence-pending-count', 'ad-agent-id-pending-count', 'ad-inspection-pending-count', 'ad-verification-pending-count',
    'ad-provider-verification-pending-count', 'ad-video-report-count', 'ad-service-item-pending-count'],
  'ad-finance-total': ['ad-commission-pending-count', 'ad-payout-pending-count', 'ad-paybill-pending-count'],
};
// The number on a queue's own "Pending" tab, shown even when it is 0.
const TAB_COUNTS = {
  'ad-pending-count': 'listings',
  'ad-property-pending-tab-count': 'properties',
};

// A red badge only ever means something is waiting.
function showBadge(id, total) {
  const badge = document.getElementById(id);
  if (!badge) return;
  badge.textContent = total;
  if (badge.style) badge.style.display = total > 0 ? '' : 'none';
}

export function applyAdminCounts(counts) {
  const sum = names => names.reduce((total, name) => total + (Number(counts[name]) || 0), 0);
  for (const [id, names] of Object.entries(BADGES)) showBadge(id, sum(names));
  for (const [id, badges] of Object.entries(GROUP_TOTALS)) showBadge(id, sum(badges.flatMap(badge => BADGES[badge])));
  for (const [id, name] of Object.entries(TAB_COUNTS)) {
    const el = document.getElementById(id);
    if (el) el.textContent = Number(counts[name]) || 0;
  }
}

function dashboardIsShowing() {
  return !document.hidden && Boolean(document.getElementById('admin-portal')?.classList?.contains('open'));
}

let queued = null;
let latest = 0;

// Several queues load together when the dashboard opens; they share one request.
export function refreshAdminCounts() {
  if (queued) return;
  queued = setTimeout(async () => {
    queued = null;
    if (!dashboardIsShowing()) return;
    const request = ++latest;
    try {
      const res = await fetch('/api/admin/pending-counts', { headers: adAuthHeaders() });
      if (!res.ok) return;
      const counts = await res.json();
      if (request === latest) applyAdminCounts(counts);
    } catch (err) {
      // Keep the last numbers; the next tick tries again.
      console.error('Failed to refresh admin counts:', err);
    }
  }, 150);
}

let timer = null;
let alsoRefresh = () => {};

// alsoRefreshNow runs on each tick for whatever else on screen should stay
// current (the Overview cards).
export function startAdminCounts(alsoRefreshNow) {
  if (alsoRefreshNow) alsoRefresh = alsoRefreshNow;
  if (!timer) {
    const tick = () => {
      if (!dashboardIsShowing()) return;
      refreshAdminCounts();
      alsoRefresh();
    };
    timer = setInterval(tick, ADMIN_COUNTS_REFRESH_MS);
    document.addEventListener('visibilitychange', tick);
  }
  refreshAdminCounts();
}
