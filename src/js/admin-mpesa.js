// ── Admin dashboard — M-Pesa transactions (read-only oversight) ─────────────
// Extracted from src/js/pages/admin-dashboard.js (WI-33). See admin-ui.js's
// header comment for the extraction rationale shared by every admin-*.js
// section module.

import { escapeHtml } from './rendering.js';
import { showLoadError } from './ui-primitives.js';
import { adAuthHeaders, adminIsAuthError, adminShowAuthRequired, fmtKES, renderAdminListSummary, renderAdminTable } from './admin-ui.js';

let ADMIN_MPESA = [];
let ADMIN_MPESA_TOTAL = 0;
const ADMIN_MPESA_LIMIT = 20;
let ADMIN_MPESA_OFFSET = 0;
let ADMIN_MPESA_STATUS = '';
let ADMIN_MPESA_SEARCH = '';
let adminMpesaSearchTimer = null;
let ADMIN_MPESA_SUMMARY = {};

export async function loadAdminMpesa() {
  const listEl = document.getElementById('ad-mpesa');
  if (listEl) listEl.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try {
    const qs = new URLSearchParams({
      limit: ADMIN_MPESA_LIMIT, offset: ADMIN_MPESA_OFFSET,
      ...(ADMIN_MPESA_SEARCH ? { search: ADMIN_MPESA_SEARCH } : {}),
      ...(ADMIN_MPESA_STATUS ? { status: ADMIN_MPESA_STATUS } : {}),
    });
    const res = await fetch(`/api/admin/mpesa-transactions?${qs}`, { headers: adAuthHeaders() });
    if (adminIsAuthError(res.status)) { adminShowAuthRequired('ad-mpesa'); return; }
    if (!res.ok) { showLoadError(listEl, 'M-Pesa transactions', loadAdminMpesa); return; }
    const data = await res.json();
    ADMIN_MPESA = data.data || [];
    ADMIN_MPESA_TOTAL = data.total || 0;
    ADMIN_MPESA_SUMMARY = data.summary || {};
  } catch (err) {
    console.error('Failed to load M-Pesa transactions:', err);
    showLoadError(listEl, 'M-Pesa transactions', loadAdminMpesa);
    return;
  }
  renderAdminMpesa();
}

export function renderAdminMpesa() {
  const el = document.getElementById('ad-mpesa');
  const pageInfo = document.getElementById('ad-mpesa-page-info');
  if (pageInfo) {
    const from = ADMIN_MPESA_TOTAL === 0 ? 0 : ADMIN_MPESA_OFFSET + 1;
    const to = Math.min(ADMIN_MPESA_OFFSET + ADMIN_MPESA_LIMIT, ADMIN_MPESA_TOTAL);
    pageInfo.textContent = `${from}–${to} of ${ADMIN_MPESA_TOTAL}`;
  }
  const prevBtn = document.getElementById('ad-mpesa-prev');
  const nextBtn = document.getElementById('ad-mpesa-next');
  if (prevBtn) prevBtn.disabled = ADMIN_MPESA_OFFSET === 0;
  if (nextBtn) nextBtn.disabled = ADMIN_MPESA_OFFSET + ADMIN_MPESA_LIMIT >= ADMIN_MPESA_TOTAL;
  if (!el) return;

  const s = ADMIN_MPESA_SUMMARY;
  const summaryHtml = renderAdminListSummary({
    cards: [
      { label: 'Matching transactions', value: ADMIN_MPESA_TOTAL },
      { label: 'Successful revenue (matching)', value: fmtKES(s.revenue) },
    ],
    trend: s.trend, trendOpts: { title: 'M-Pesa attempts, last 30 days', unitLabel: 'transaction' },
    breakdowns: [{ data: s.status, title: 'By status', unitLabel: 'transaction' }],
  });

  const statusColor = { success: 'var(--d-green,#2A9D8F)', pending: '#C8A84B', failed: 'var(--d-red,#E63946)' };
  const tableHtml = renderAdminTable({
    headers: ['Phone', 'Status', 'Description', 'Receipt', 'Amount', 'Date'],
    offset: ADMIN_MPESA_OFFSET,
    emptyMessage: 'No transactions match this search/filter.',
    rows: ADMIN_MPESA.map(m => [
      escapeHtml(m.phone),
      `<span style="font-weight:600;color:${statusColor[m.status] || 'var(--stone)'};text-transform:capitalize;">${escapeHtml(m.status)}</span>`,
      `${escapeHtml(m.description || '—')}${m.booking_reference ? '<div style="font-size:11px;color:var(--stone);">Booking ' + escapeHtml(m.booking_reference) + '</div>' : ''}`,
      m.mpesa_receipt ? escapeHtml(m.mpesa_receipt) : '—',
      `<strong>${fmtKES(m.amount)}</strong>`,
      new Date(m.created_at).toLocaleString('en-KE', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }),
    ]),
  });
  el.innerHTML = summaryHtml + tableHtml;
}

export function adminMpesaSearch(value) {
  clearTimeout(adminMpesaSearchTimer);
  adminMpesaSearchTimer = setTimeout(() => { ADMIN_MPESA_SEARCH = value.trim(); ADMIN_MPESA_OFFSET = 0; loadAdminMpesa(); }, 300);
}
export function adminMpesaFilterStatus(value) { ADMIN_MPESA_STATUS = value; ADMIN_MPESA_OFFSET = 0; loadAdminMpesa(); }
export function adminMpesaPage(direction) { ADMIN_MPESA_OFFSET = Math.max(0, ADMIN_MPESA_OFFSET + direction * ADMIN_MPESA_LIMIT); loadAdminMpesa(); }
