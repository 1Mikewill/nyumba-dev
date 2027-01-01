// ── Admin dashboard — Payout approval queue ─────────────────────────────────
// Extracted from src/js/pages/admin-dashboard.js (WI-33). See admin-ui.js's
// header comment for the extraction rationale shared by every admin-*.js
// section module.

import { adAuthHeaders, adminIsAuthError, adminShowAuthRequired, fmtKES, renderAdminListSummary, renderAdminTable } from './admin-ui.js';
import { refreshAdminCounts } from './admin-counts.js';
import { escapeHtml } from './rendering.js';
import { showLoadError } from './ui-primitives.js';

let ADMIN_PAYOUTS = [];
let ADMIN_PAYOUTS_TOTAL = 0;
let ADMIN_PAYOUTS_SUMMARY = {};
const ADMIN_PAYOUTS_LIMIT = 20;
let ADMIN_PAYOUTS_OFFSET = 0;
let ADMIN_PAYOUT_STATUS_FILTER = 'pending_approval';

export async function loadAdminPayouts(status) {
  if (status) { ADMIN_PAYOUT_STATUS_FILTER = status; ADMIN_PAYOUTS_OFFSET = 0; }
  const listEl = document.getElementById('ad-payouts');
  if (listEl) listEl.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try {
    const qs = new URLSearchParams({ status: ADMIN_PAYOUT_STATUS_FILTER, limit: ADMIN_PAYOUTS_LIMIT, offset: ADMIN_PAYOUTS_OFFSET });
    const res = await fetch(`/api/admin/payouts?${qs}`, { headers: adAuthHeaders() });
    if (adminIsAuthError(res.status)) { adminShowAuthRequired('ad-payouts'); return; }
    if (!res.ok) { showLoadError(listEl, 'payouts', loadAdminPayouts); return; }
    const data = await res.json();
    ADMIN_PAYOUTS = data.data || [];
    ADMIN_PAYOUTS_TOTAL = data.total || 0;
    ADMIN_PAYOUTS_SUMMARY = data.summary || {};
  } catch (err) {
    console.error('Failed to load payouts:', err);
    showLoadError(listEl, 'payouts', loadAdminPayouts);
    return;
  }
  renderAdminPayouts();
  refreshAdminCounts();
}
export function adminPayoutsPage(direction) { ADMIN_PAYOUTS_OFFSET = Math.max(0, ADMIN_PAYOUTS_OFFSET + direction * ADMIN_PAYOUTS_LIMIT); loadAdminPayouts(); }

// Where the money goes: an M-Pesa number, or a Paybill/Till for withdrawals
// to a business account (server/payoutMethods.js). Rows from before payout
// details existed have only destination_phone.
export function payoutDestinationText(p) {
  if (p.destination_type === 'paybill') return `Paybill ${p.destination_business_number} · Acc ${p.destination_account_number}`;
  if (p.destination_type === 'till') return `Till ${p.destination_business_number}`;
  return p.destination_phone || '';
}

export function renderAdminPayouts() {
  const el = document.getElementById('ad-payouts');
  const pageInfo = document.getElementById('ad-payouts-page-info');
  if (pageInfo) {
    const from = ADMIN_PAYOUTS_TOTAL === 0 ? 0 : ADMIN_PAYOUTS_OFFSET + 1;
    const to = Math.min(ADMIN_PAYOUTS_OFFSET + ADMIN_PAYOUTS_LIMIT, ADMIN_PAYOUTS_TOTAL);
    pageInfo.textContent = `${from}–${to} of ${ADMIN_PAYOUTS_TOTAL}`;
  }
  const prevBtn = document.getElementById('ad-payouts-prev');
  const nextBtn = document.getElementById('ad-payouts-next');
  if (prevBtn) prevBtn.disabled = ADMIN_PAYOUTS_OFFSET === 0;
  if (nextBtn) nextBtn.disabled = ADMIN_PAYOUTS_OFFSET + ADMIN_PAYOUTS_LIMIT >= ADMIN_PAYOUTS_TOTAL;
  if (!el) return;

  const s = ADMIN_PAYOUTS_SUMMARY;
  const summaryHtml = renderAdminListSummary({
    cards: [
      { label: `Matching payouts (${ADMIN_PAYOUT_STATUS_FILTER.replace(/_/g, ' ')})`, value: ADMIN_PAYOUTS_TOTAL },
      { label: 'Completed payouts (all time)', value: fmtKES(s.revenue) },
    ],
    trend: s.trend, trendOpts: { title: 'Payouts requested, last 30 days', unitLabel: 'payout' },
    breakdowns: [{ data: s.status, title: 'By status (all payouts)', unitLabel: 'payout' }],
  });

  const statusColor = { pending_approval: '#C8A84B', processing: 'var(--d-blue,#2563EB)', completed: 'var(--d-green,#2A9D8F)', failed: 'var(--d-red,#E63946)', rejected: 'var(--d-red,#E63946)' };
  const tableHtml = renderAdminTable({
    headers: ['Requester', 'Type', 'Destination / Ref', 'Amount', 'Status', 'Requested', 'Actions'],
    offset: ADMIN_PAYOUTS_OFFSET,
    emptyMessage: `No payouts in status "${ADMIN_PAYOUT_STATUS_FILTER}".`,
    rows: ADMIN_PAYOUTS.map(p => [
      `${escapeHtml(p.requester_name)}<div style="font-size:11px;color:var(--stone);">${escapeHtml(p.requester_email)}</div>`,
      // Withdrawals and guest refunds share this queue. An admin approving a
      // transfer needs to see which one they are looking at: a refund is
      // money going back to a guest for a cancelled booking, not earnings.
      p.kind === 'refund'
        ? `<span style="font-weight:600;color:#C8A84B;">Refund</span>${p.booking_id ? `<div style="font-size:11px;color:var(--stone);">Booking #${escapeHtml(String(p.booking_id))}</div>` : ''}`
        : '<span style="color:var(--stone);">Withdrawal</span>',
      `${escapeHtml(payoutDestinationText(p))}<div style="font-size:11px;color:var(--stone);">Ref ${escapeHtml(p.reference)}</div>${p.hold_reason === 'new_payout_details' ? '<div style="font-size:11px;color:#C8A84B;font-weight:600;">Payout details changed in the last 48 hours: confirm with the requester first</div>' : ''}`,
      `<strong>${fmtKES(p.amount)}</strong>`,
      `<span style="font-weight:600;color:${statusColor[p.status] || 'var(--stone)'};text-transform:capitalize;">${escapeHtml(p.status.replace(/_/g, ' '))}</span>${p.failure_reason ? `<div style="font-size:11px;color:var(--d-red,#E63946);">${escapeHtml(p.failure_reason)}</div>` : ''}`,
      new Date(p.created_at).toLocaleDateString('en-KE', { year: 'numeric', month: 'short', day: 'numeric' }),
      p.status === 'pending_approval'
        ? `<div style="display:flex;gap:6px;flex-wrap:wrap;"><button class="btn bp" style="font-size:12px;" onclick="adminApprovePayout(${p.id})">Approve</button><button class="btn bg" style="font-size:12px;" onclick="adminRejectPayout(${p.id})">Reject</button></div>`
        : '—',
    ]),
  });
  el.innerHTML = summaryHtml + tableHtml;
}

export async function adminApprovePayout(id) {
  try {
    const res = await fetch(`/api/admin/payouts/${id}/approve`, { method: 'PATCH', headers: adAuthHeaders() });
    const data = await res.json();
    if (!res.ok) { if (typeof window.T === 'function') window.T(data.error || 'Failed to approve'); return; }
    if (typeof window.T === 'function') window.T(data.message);
    await loadAdminPayouts();
  } catch (err) {
    console.error(err);
    if (typeof window.T === 'function') window.T('Unable to approve — check your connection');
  }
}

export async function adminRejectPayout(id) {
  const reason = window.prompt('Reason for rejection (funds are released back to the requester):', '');
  if (reason === null) return;
  try {
    const res = await fetch(`/api/admin/payouts/${id}/reject`, {
      method: 'PATCH', headers: adAuthHeaders(), body: JSON.stringify({ reason }),
    });
    const data = await res.json();
    if (!res.ok) { if (typeof window.T === 'function') window.T(data.error || 'Failed to reject'); return; }
    if (typeof window.T === 'function') window.T(data.message);
    await loadAdminPayouts();
  } catch (err) {
    console.error(err);
    if (typeof window.T === 'function') window.T('Unable to reject — check your connection');
  }
}

export function adminSetPayoutTab(status, el) {
  document.querySelectorAll('.ad-payout-tab').forEach(t => {
    t.style.background = 'transparent';
    t.style.color = 'var(--stone)';
  });
  if (el) { el.style.background = 'var(--sur2)'; el.style.color = 'var(--text)'; }
  loadAdminPayouts(status);
}
