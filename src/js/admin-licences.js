// ── Admin dashboard — Agent Licences (EARB) verification ───────────────────
// Extracted from src/js/pages/admin-dashboard.js (WI-33). See admin-ui.js's
// header comment for the extraction rationale shared by every admin-*.js
// section module.

import { escapeHtml } from './rendering.js';
import { showLoadError } from './ui-primitives.js';
import { adAuthHeaders, adminIsAuthError, adminShowAuthRequired, renderAdminListSummary, renderAdminTable } from './admin-ui.js';

let ADMIN_LICENCES = [];
let ADMIN_LICENCES_TOTAL = 0;
let ADMIN_LICENCES_SUMMARY = {};
const ADMIN_LICENCES_LIMIT = 20;
let ADMIN_LICENCES_OFFSET = 0;
let ADMIN_LICENCE_STATUS_FILTER = 'pending';

export async function loadAdminLicences(status) {
  if (status) { ADMIN_LICENCE_STATUS_FILTER = status; ADMIN_LICENCES_OFFSET = 0; }
  const listEl = document.getElementById('ad-licences');
  if (listEl) listEl.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try {
    const qs = new URLSearchParams({ status: ADMIN_LICENCE_STATUS_FILTER, limit: ADMIN_LICENCES_LIMIT, offset: ADMIN_LICENCES_OFFSET });
    const res = await fetch(`/api/admin/agent-licences?${qs}`, { headers: adAuthHeaders() });
    if (adminIsAuthError(res.status)) { adminShowAuthRequired('ad-licences'); return; }
    if (!res.ok) { showLoadError(listEl, 'agent licences', loadAdminLicences); return; }
    const data = await res.json();
    ADMIN_LICENCES = data.data || [];
    ADMIN_LICENCES_TOTAL = data.total || 0;
    ADMIN_LICENCES_SUMMARY = data.summary || {};
  } catch (err) {
    console.error('Failed to load agent licences:', err);
    showLoadError(listEl, 'agent licences', loadAdminLicences);
    return;
  }
  renderAdminLicences();
  const badge = document.getElementById('ad-licence-pending-count');
  if (badge && ADMIN_LICENCE_STATUS_FILTER === 'pending') badge.textContent = ADMIN_LICENCES_TOTAL;
}
export function adminLicencesPage(direction) { ADMIN_LICENCES_OFFSET = Math.max(0, ADMIN_LICENCES_OFFSET + direction * ADMIN_LICENCES_LIMIT); loadAdminLicences(); }

export function renderAdminLicences() {
  const el = document.getElementById('ad-licences');
  const pageInfo = document.getElementById('ad-licences-page-info');
  if (pageInfo) {
    const from = ADMIN_LICENCES_TOTAL === 0 ? 0 : ADMIN_LICENCES_OFFSET + 1;
    const to = Math.min(ADMIN_LICENCES_OFFSET + ADMIN_LICENCES_LIMIT, ADMIN_LICENCES_TOTAL);
    pageInfo.textContent = `${from}–${to} of ${ADMIN_LICENCES_TOTAL}`;
  }
  const prevBtn = document.getElementById('ad-licences-prev');
  const nextBtn = document.getElementById('ad-licences-next');
  if (prevBtn) prevBtn.disabled = ADMIN_LICENCES_OFFSET === 0;
  if (nextBtn) nextBtn.disabled = ADMIN_LICENCES_OFFSET + ADMIN_LICENCES_LIMIT >= ADMIN_LICENCES_TOTAL;
  if (!el) return;

  const s = ADMIN_LICENCES_SUMMARY;
  const summaryHtml = renderAdminListSummary({
    cards: [{ label: `Matching licences (${ADMIN_LICENCE_STATUS_FILTER})`, value: ADMIN_LICENCES_TOTAL }],
    trend: s.trend, trendOpts: { title: 'Licences submitted, last 30 days', unitLabel: 'licence' },
    breakdowns: [{ data: s.status, title: 'By status (all licences)', unitLabel: 'licence' }],
  });

  const today = new Date();
  const tableHtml = renderAdminTable({
    headers: ['Agent', 'EARB No', 'Issued / Expires', 'EARB Check', 'Reason', 'Submitted', 'Actions'],
    offset: ADMIN_LICENCES_OFFSET,
    emptyMessage: `No ${ADMIN_LICENCE_STATUS_FILTER} licence submissions.`,
    rows: ADMIN_LICENCES.map(l => {
      const expired = l.expiry_date && new Date(l.expiry_date) < today;
      // members.estateagentsboard.or.ke's own directory is search-in-page, not
      // URL-parameterized -- link to the directory itself and let the admin
      // search it, rather than guess at a query-string format that could 404.
      const directoryUrl = 'https://members.estateagentsboard.or.ke/directory';
      const checkedCell = l.earb_checked_at
        ? `<span style="color:#2A9D8F;">✓ Checked ${new Date(l.earb_checked_at).toLocaleDateString('en-KE', { year: 'numeric', month: 'short', day: 'numeric' })}</span>`
        : `<button class="btn bg" style="font-size:12px;" onclick="adminMarkEarbChecked(${l.id})">Mark checked</button>`;
      return [
        `${escapeHtml(l.agent_name)}${l.agency_name ? ' · ' + escapeHtml(l.agency_name) : ''}<div style="font-size:11px;color:var(--stone);">${escapeHtml(l.agent_email)}${l.agent_phone ? ', ' + escapeHtml(l.agent_phone) : ''}</div>`,
        `${l.earb_number ? escapeHtml(l.earb_number) : '—'} <a href="${directoryUrl}" target="_blank" rel="noopener" style="color:var(--gold);">Look up ↗</a>`,
        `<span style="color:${expired ? '#E63946' : 'inherit'};">${l.issue_date ? new Date(l.issue_date).toLocaleDateString('en-KE', { year: 'numeric', month: 'short', day: 'numeric' }) : '—'} – ${l.expiry_date ? new Date(l.expiry_date).toLocaleDateString('en-KE', { year: 'numeric', month: 'short', day: 'numeric' }) : '—'}${expired ? ' (EXPIRED)' : ''}</span>`,
        checkedCell,
        l.status === 'rejected' && l.rejection_reason ? `<span style="color:#E63946;">${escapeHtml(l.rejection_reason)}</span>` : '—',
        new Date(l.created_at).toLocaleDateString('en-KE', { year: 'numeric', month: 'short', day: 'numeric' }),
        `<div style="display:flex;gap:6px;flex-wrap:wrap;">
          ${ADMIN_LICENCE_STATUS_FILTER !== 'verified' ? `<button class="btn bp" style="font-size:12px;" onclick="adminSetLicenceStatus(${l.id},'verified')" ${l.earb_checked_at ? '' : 'disabled title="Mark checked against the EARB directory first"'}>Approve</button>` : ''}
          ${ADMIN_LICENCE_STATUS_FILTER !== 'rejected' ? `<button class="btn bg" style="font-size:12px;" onclick="adminRejectLicence(${l.id})">Reject</button>` : ''}
          ${ADMIN_LICENCE_STATUS_FILTER !== 'pending' ? `<button class="btn bg" style="font-size:12px;" onclick="adminSetLicenceStatus(${l.id},'pending')">Reset</button>` : ''}
        </div>`,
      ];
    }),
  });
  el.innerHTML = summaryHtml + tableHtml;
}

export async function adminSetLicenceStatus(id, status, reason) {
  try {
    const res = await fetch(`/api/admin/agent-licences/${id}/status`, {
      method: 'PATCH', headers: adAuthHeaders(), body: JSON.stringify({ status, rejection_reason: reason }),
    });
    const data = await res.json();
    if (!res.ok) { if (typeof window.T === 'function') window.T(data.error || 'Failed to update'); return; }
    if (typeof window.T === 'function') window.T(data.message);
    await loadAdminLicences();
  } catch (err) {
    console.error(err);
    if (typeof window.T === 'function') window.T('Unable to update — check your connection');
  }
}

export async function adminMarkEarbChecked(id) {
  try {
    const res = await fetch(`/api/admin/agent-licences/${id}/earb-check`, { method: 'PATCH', headers: adAuthHeaders() });
    const data = await res.json();
    if (!res.ok) { if (typeof window.T === 'function') window.T(data.error || 'Failed to update'); return; }
    if (typeof window.T === 'function') window.T(data.message);
    await loadAdminLicences();
  } catch (err) {
    console.error(err);
    if (typeof window.T === 'function') window.T('Unable to update — check your connection');
  }
}

export function adminRejectLicence(id) {
  const reason = window.prompt('Reason for rejection (shown to the agent):', '');
  if (reason === null) return;
  adminSetLicenceStatus(id, 'rejected', reason);
}

export function adminSetLicenceTab(status, el) {
  document.querySelectorAll('.ad-licence-tab').forEach(t => {
    t.style.background = 'transparent';
    t.style.color = 'var(--stone)';
  });
  if (el) { el.style.background = 'var(--sur2)'; el.style.color = 'var(--dark)'; }
  loadAdminLicences(status);
}
