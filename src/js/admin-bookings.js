// ── Admin dashboard — Bookings (read-only oversight) ────────────────────────
// Extracted from src/js/pages/admin-dashboard.js (WI-33). See admin-ui.js's
// header comment for the extraction rationale shared by every admin-*.js
// section module.

import { escapeHtml } from './rendering.js';
import { showLoadError } from './ui-primitives.js';
import { adAuthHeaders, adminIsAuthError, adminShowAuthRequired, fmtKES, renderAdminListSummary, renderAdminTable } from './admin-ui.js';

let ADMIN_BOOKINGS = [];
let ADMIN_BOOKINGS_TOTAL = 0;
let ADMIN_BOOKINGS_SUMMARY = {};
const ADMIN_BOOKINGS_LIMIT = 20;
let ADMIN_BOOKINGS_OFFSET = 0;
let ADMIN_BOOKINGS_STATUS = '';
let ADMIN_BOOKINGS_PAYMENT_STATUS = '';
let ADMIN_BOOKINGS_SEARCH = '';
let adminBookingsSearchTimer = null;

export async function loadAdminBookings() {
  const listEl = document.getElementById('ad-bookings');
  if (listEl) listEl.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try {
    const qs = new URLSearchParams({
      limit: ADMIN_BOOKINGS_LIMIT, offset: ADMIN_BOOKINGS_OFFSET,
      ...(ADMIN_BOOKINGS_SEARCH ? { search: ADMIN_BOOKINGS_SEARCH } : {}),
      ...(ADMIN_BOOKINGS_STATUS ? { status: ADMIN_BOOKINGS_STATUS } : {}),
      ...(ADMIN_BOOKINGS_PAYMENT_STATUS ? { payment_status: ADMIN_BOOKINGS_PAYMENT_STATUS } : {}),
    });
    const res = await fetch(`/api/admin/bookings?${qs}`, { headers: adAuthHeaders() });
    if (adminIsAuthError(res.status)) { adminShowAuthRequired('ad-bookings'); return; }
    if (!res.ok) { showLoadError(listEl, 'bookings', loadAdminBookings); return; }
    const data = await res.json();
    ADMIN_BOOKINGS = data.data || [];
    ADMIN_BOOKINGS_TOTAL = data.total || 0;
    ADMIN_BOOKINGS_SUMMARY = data.summary || {};
  } catch (err) {
    console.error('Failed to load bookings:', err);
    showLoadError(listEl, 'bookings', loadAdminBookings);
    return;
  }
  renderAdminBookings();
}

export function renderAdminBookings() {
  const el = document.getElementById('ad-bookings');
  const pageInfo = document.getElementById('ad-bookings-page-info');
  if (pageInfo) {
    const from = ADMIN_BOOKINGS_TOTAL === 0 ? 0 : ADMIN_BOOKINGS_OFFSET + 1;
    const to = Math.min(ADMIN_BOOKINGS_OFFSET + ADMIN_BOOKINGS_LIMIT, ADMIN_BOOKINGS_TOTAL);
    pageInfo.textContent = `${from}–${to} of ${ADMIN_BOOKINGS_TOTAL}`;
  }
  const prevBtn = document.getElementById('ad-bookings-prev');
  const nextBtn = document.getElementById('ad-bookings-next');
  if (prevBtn) prevBtn.disabled = ADMIN_BOOKINGS_OFFSET === 0;
  if (nextBtn) nextBtn.disabled = ADMIN_BOOKINGS_OFFSET + ADMIN_BOOKINGS_LIMIT >= ADMIN_BOOKINGS_TOTAL;
  if (!el) return;

  const s = ADMIN_BOOKINGS_SUMMARY;
  const summaryHtml = renderAdminListSummary({
    cards: [
      { label: 'Matching bookings', value: ADMIN_BOOKINGS_TOTAL },
      { label: 'Paid revenue (matching)', value: fmtKES(s.revenue) },
    ],
    trend: s.trend, trendOpts: { title: 'Bookings created, last 30 days', unitLabel: 'booking' },
    breakdowns: [
      { data: s.status, title: 'By status', unitLabel: 'booking' },
      { data: s.payment_status, title: 'By payment status', unitLabel: 'booking' },
    ],
  });

  const payColor = { paid: '#2A9D8F', unpaid: '#C8A84B' };
  const tableHtml = renderAdminTable({
    headers: ['Reference', 'Type / Status', 'Listing', 'Buyer', 'Date', 'Amount', 'Payment'],
    offset: ADMIN_BOOKINGS_OFFSET,
    emptyMessage: 'No bookings match this search/filter.',
    rows: ADMIN_BOOKINGS.map(b => [
      `<strong>${escapeHtml(b.reference)}</strong>${b.mpesa_ref ? '<div style="font-size:11px;color:var(--stone);">M-Pesa ' + escapeHtml(b.mpesa_ref) + '</div>' : ''}`,
      `${escapeHtml(b.type)}<div style="font-size:11px;color:var(--stone);text-transform:capitalize;">${escapeHtml(b.status)}</div>`,
      escapeHtml(b.listing_title || 'Listing removed'),
      `${escapeHtml(b.user_name || 'Unknown')}<div style="font-size:11px;color:var(--stone);">${escapeHtml(b.user_email || '—')}</div>`,
      new Date(b.created_at).toLocaleDateString('en-KE', { year: 'numeric', month: 'short', day: 'numeric' }),
      `<strong>${fmtKES(b.total_amount)}</strong>`,
      `<span style="font-weight:600;color:${payColor[b.payment_status] || 'var(--stone)'};text-transform:capitalize;">${escapeHtml(b.payment_status)}</span>`,
    ]),
  });

  el.innerHTML = summaryHtml + tableHtml;
}

export function adminBookingsSearch(value) {
  clearTimeout(adminBookingsSearchTimer);
  adminBookingsSearchTimer = setTimeout(() => { ADMIN_BOOKINGS_SEARCH = value.trim(); ADMIN_BOOKINGS_OFFSET = 0; loadAdminBookings(); }, 300);
}
export function adminBookingsFilterStatus(value) { ADMIN_BOOKINGS_STATUS = value; ADMIN_BOOKINGS_OFFSET = 0; loadAdminBookings(); }
export function adminBookingsFilterPayment(value) { ADMIN_BOOKINGS_PAYMENT_STATUS = value; ADMIN_BOOKINGS_OFFSET = 0; loadAdminBookings(); }
export function adminBookingsPage(direction) { ADMIN_BOOKINGS_OFFSET = Math.max(0, ADMIN_BOOKINGS_OFFSET + direction * ADMIN_BOOKINGS_LIMIT); loadAdminBookings(); }
