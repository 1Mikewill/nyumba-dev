// ── Admin dashboard — Commission verification queue ─────────────────────────
// Extracted from src/js/pages/admin-dashboard.js (WI-33). See admin-ui.js's
// header comment for the extraction rationale shared by every admin-*.js
// section module.

import { escapeHtml } from './rendering.js';
import { showLoadError } from './ui-primitives.js';
import { adAuthHeaders, adminIsAuthError, adminShowAuthRequired, fmtKES, renderAdminListSummary, renderAdminTable } from './admin-ui.js';
import { refreshAdminCounts } from './admin-counts.js';

let ADMIN_COMMISSIONS = [];
let ADMIN_COMMISSIONS_TOTAL = 0;
let ADMIN_COMMISSIONS_SUMMARY = {};
const ADMIN_COMMISSIONS_LIMIT = 20;
let ADMIN_COMMISSIONS_OFFSET = 0;
let ADMIN_COMMISSION_STATUS_FILTER = 'pending';

export async function loadAdminCommissions(status) {
  if (status) { ADMIN_COMMISSION_STATUS_FILTER = status; ADMIN_COMMISSIONS_OFFSET = 0; }
  const listEl = document.getElementById('ad-commissions');
  if (listEl) listEl.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try {
    const qs = new URLSearchParams({ status: ADMIN_COMMISSION_STATUS_FILTER, limit: ADMIN_COMMISSIONS_LIMIT, offset: ADMIN_COMMISSIONS_OFFSET });
    const res = await fetch(`/api/admin/commissions?${qs}`, { headers: adAuthHeaders() });
    if (adminIsAuthError(res.status)) { adminShowAuthRequired('ad-commissions'); return; }
    if (!res.ok) { showLoadError(listEl, 'commissions', loadAdminCommissions); return; }
    const data = await res.json();
    ADMIN_COMMISSIONS = data.data || [];
    ADMIN_COMMISSIONS_TOTAL = data.total || 0;
    ADMIN_COMMISSIONS_SUMMARY = data.summary || {};
  } catch (err) {
    console.error('Failed to load commissions:', err);
    showLoadError(listEl, 'commissions', loadAdminCommissions);
    return;
  }
  renderAdminCommissions();
  refreshAdminCounts();
}
export function adminCommissionsPage(direction) { ADMIN_COMMISSIONS_OFFSET = Math.max(0, ADMIN_COMMISSIONS_OFFSET + direction * ADMIN_COMMISSIONS_LIMIT); loadAdminCommissions(); }

// OMARI pays commission only to Agora Prasis Group agents
// (server/companyAgents.js); anyone else's pending deal predates that rule
// and can only be rejected.
export function commissionAgentBadge(c) {
  return c.company_agent
    ? '<div style="font-size:11px;font-weight:600;color:var(--d-green,#2A9D8F);margin-top:2px;">Agora Prasis Group agent</div>'
    : '<div style="font-size:11px;font-weight:600;color:#C8A84B;margin-top:2px;">Independent agent: not paid through OMARI</div>';
}

export function renderAdminCommissions() {
  const el = document.getElementById('ad-commissions');
  const pageInfo = document.getElementById('ad-commissions-page-info');
  if (pageInfo) {
    const from = ADMIN_COMMISSIONS_TOTAL === 0 ? 0 : ADMIN_COMMISSIONS_OFFSET + 1;
    const to = Math.min(ADMIN_COMMISSIONS_OFFSET + ADMIN_COMMISSIONS_LIMIT, ADMIN_COMMISSIONS_TOTAL);
    pageInfo.textContent = `${from}–${to} of ${ADMIN_COMMISSIONS_TOTAL}`;
  }
  const prevBtn = document.getElementById('ad-commissions-prev');
  const nextBtn = document.getElementById('ad-commissions-next');
  if (prevBtn) prevBtn.disabled = ADMIN_COMMISSIONS_OFFSET === 0;
  if (nextBtn) nextBtn.disabled = ADMIN_COMMISSIONS_OFFSET + ADMIN_COMMISSIONS_LIMIT >= ADMIN_COMMISSIONS_TOTAL;
  if (!el) return;

  const s = ADMIN_COMMISSIONS_SUMMARY;
  const summaryHtml = renderAdminListSummary({
    cards: [
      { label: `Matching commissions (${ADMIN_COMMISSION_STATUS_FILTER})`, value: ADMIN_COMMISSIONS_TOTAL },
      { label: 'Verified & credited (all time)', value: fmtKES(s.revenue) },
    ],
    trend: s.trend, trendOpts: { title: 'Commissions recorded, last 30 days', unitLabel: 'commission' },
    breakdowns: [{ data: s.status, title: 'By status (all commissions)', unitLabel: 'commission' }],
  });

  const tableHtml = renderAdminTable({
    headers: ['Deal', 'Agent', 'Property / Rate / Commission', 'Reason', 'Recorded', 'Actions'],
    offset: ADMIN_COMMISSIONS_OFFSET,
    emptyMessage: `No ${ADMIN_COMMISSION_STATUS_FILTER} commission submissions.`,
    rows: ADMIN_COMMISSIONS.map(c => [
      `${escapeHtml(String(c.deal_type).charAt(0).toUpperCase() + String(c.deal_type).slice(1))} deal`,
      `${escapeHtml(c.agent_name)}<div style="font-size:11px;color:var(--stone);">${escapeHtml(c.agent_email)}${c.agent_phone ? ', ' + escapeHtml(c.agent_phone) : ''}</div>${commissionAgentBadge(c)}`,
      `KES ${Number(c.property_price).toLocaleString()} · ${(Number(c.commission_rate) * 100).toFixed(1)}% · <strong>${fmtKES(c.commission_amount)}</strong>`,
      c.status === 'rejected' && c.rejection_reason ? `<span style="color:var(--d-red,#E63946);">${escapeHtml(c.rejection_reason)}</span>` : '—',
      new Date(c.created_at).toLocaleDateString('en-KE', { year: 'numeric', month: 'short', day: 'numeric' }),
      `<div style="display:flex;gap:6px;flex-wrap:wrap;">
        ${ADMIN_COMMISSION_STATUS_FILTER === 'pending' && c.company_agent ? `<button class="btn bp" style="font-size:12px;" onclick="adminSetCommissionStatus(${c.id},'verified')">Verify &amp; Credit</button>` : ''}
        ${ADMIN_COMMISSION_STATUS_FILTER === 'pending' ? `<button class="btn bg" style="font-size:12px;" onclick="adminRejectCommission(${c.id})">Reject</button>` : ''}
        ${ADMIN_COMMISSION_STATUS_FILTER === 'rejected' ? `<button class="btn bg" style="font-size:12px;" onclick="adminSetCommissionStatus(${c.id},'pending')">Reopen</button>` : ''}
      </div>`,
    ]),
  });
  el.innerHTML = summaryHtml + tableHtml;
}

export async function adminSetCommissionStatus(id, status, reason) {
  try {
    const res = await fetch(`/api/admin/commissions/${id}/status`, {
      method: 'PATCH', headers: adAuthHeaders(), body: JSON.stringify({ status, rejection_reason: reason }),
    });
    const data = await res.json();
    if (!res.ok) { if (typeof window.T === 'function') window.T(data.error || 'Failed to update'); return; }
    if (typeof window.T === 'function') window.T(data.message);
    await loadAdminCommissions();
  } catch (err) {
    console.error(err);
    if (typeof window.T === 'function') window.T('Unable to update — check your connection');
  }
}

export function adminRejectCommission(id) {
  const reason = window.prompt('Reason for rejection (shown to the agent):', '');
  if (reason === null) return;
  adminSetCommissionStatus(id, 'rejected', reason);
}

export function adminSetCommissionTab(status, el) {
  document.querySelectorAll('.ad-commission-tab').forEach(t => {
    t.style.background = 'transparent';
    t.style.color = 'var(--stone)';
  });
  if (el) { el.style.background = 'var(--sur2)'; el.style.color = 'var(--text)'; }
  loadAdminCommissions(status);
}
