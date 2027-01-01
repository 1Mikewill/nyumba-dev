// ── Admin dashboard — Bookings (oversight, cancelling, hand-sent refunds) ────────────────────────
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

const refundDue = b => b.status === 'cancelled' && b.payment_status === 'paid' && Number(b.refund_amount) > 0 && !b.refund_status;

function refundNote(b) {
  if (b.status !== 'cancelled' || !(Number(b.refund_amount) > 0)) return '';
  const label = b.refund_status === 'completed' ? 'Refunded' : b.refund_status ? 'Refund ' + b.refund_status.replace('_', ' ') : 'Refund due';
  const color = refundDue(b) ? 'var(--d-red,#E63946)' : 'var(--stone)';
  return `<div style="font-size:11px;font-weight:600;color:${color};">${escapeHtml(label)}: ${fmtKES(b.refund_amount)}${refundDue(b) && b.user_phone ? ' to ' + escapeHtml(b.user_phone) : ''}</div>`;
}

function bookingButtons(b) {
  const id = Number(b.id);
  if (refundDue(b)) return `<button class="btn bp" style="font-size:12px;" onclick="adminRecordRefund(${id})">Record refund sent</button>`;
  if (b.type === 'stay' && !['cancelled', 'completed'].includes(b.status)) return `<button class="btn bg" style="font-size:12px;" onclick="adminCancelBooking(${id})">Cancel</button>`;
  return '—';
}

async function adminBookingAction(path, method, body) {
  const say = message => { if (typeof window.T === 'function') window.T(message); };
  try {
    const res = await fetch(`/api/admin/bookings/${path}`, { method, headers: adAuthHeaders(), body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    say(res.ok ? data.message : (data.error || 'Unable to update this booking'));
    await loadAdminBookings();
  } catch (err) {
    console.error(err);
    say('Unable to reach the server — check your connection');
  }
}

export function adminCancelBooking(id) {
  const reason = window.prompt('Cancel this stay? The guest is owed back everything they paid through OMARI. They will see this reason:', '');
  if (reason !== null) return adminBookingAction(`${id}/cancel`, 'PATCH', { reason });
}

// Records money already sent from OMARI's own M-Pesa. It sends nothing.
export function adminRecordRefund(id) {
  const mpesa_ref = window.prompt('This only records a refund you have already sent by M-Pesa. Enter its M-Pesa code:', '');
  if (mpesa_ref !== null) return adminBookingAction(`${id}/refund-sent`, 'POST', { mpesa_ref });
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

  const payColor = { paid: 'var(--d-green,#2A9D8F)', unpaid: '#C8A84B' };
  const tableHtml = renderAdminTable({
    headers: ['Reference', 'Type / Status', 'Listing', 'Buyer', 'Date', 'Amount', 'Payment', 'Actions'],
    offset: ADMIN_BOOKINGS_OFFSET,
    emptyMessage: 'No bookings match this search/filter.',
    rows: ADMIN_BOOKINGS.map(b => [
      `<strong>${escapeHtml(b.reference)}</strong>${b.mpesa_ref ? '<div style="font-size:11px;color:var(--stone);">M-Pesa ' + escapeHtml(b.mpesa_ref) + '</div>' : ''}`,
      `${escapeHtml(b.type)}<div style="font-size:11px;color:var(--stone);text-transform:capitalize;">${escapeHtml(b.status)}${b.cancelled_by ? ' (' + escapeHtml(b.cancelled_by) + ')' : ''}</div>`,
      escapeHtml(b.listing_title || 'Listing removed'),
      `${escapeHtml(b.user_name || 'Unknown')}<div style="font-size:11px;color:var(--stone);">${escapeHtml(b.user_email || '—')}</div>`,
      new Date(b.created_at).toLocaleDateString('en-KE', { year: 'numeric', month: 'short', day: 'numeric' }),
      `<strong>${fmtKES(b.total_amount)}</strong>`,
      `<span style="font-weight:600;color:${payColor[b.payment_status] || 'var(--stone)'};text-transform:capitalize;">${escapeHtml(b.payment_status)}</span>${refundNote(b)}`,
      bookingButtons(b),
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
