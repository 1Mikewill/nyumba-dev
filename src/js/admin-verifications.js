// ── Admin dashboard — Listing ownership verification ───────────────────────
// Extracted from src/js/pages/admin-dashboard.js (WI-33). See admin-ui.js's
// header comment for the extraction rationale shared by every admin-*.js
// section module.

import { escapeHtml } from './rendering.js';
import { showLoadError } from './ui-primitives.js';
import { adAuthHeaders, adminIsAuthError, adminShowAuthRequired, renderAdminListSummary, renderAdminTable } from './admin-ui.js';

let ADMIN_VERIFICATIONS = [];
let ADMIN_VERIFICATIONS_TOTAL = 0;
let ADMIN_VERIFICATIONS_SUMMARY = {};
const ADMIN_VERIFICATIONS_LIMIT = 20;
let ADMIN_VERIFICATIONS_OFFSET = 0;
let ADMIN_VERIFICATION_STATUS_FILTER = 'pending';

export async function loadAdminVerifications(status) {
  if (status) { ADMIN_VERIFICATION_STATUS_FILTER = status; ADMIN_VERIFICATIONS_OFFSET = 0; }
  const listEl = document.getElementById('ad-verifications');
  if (listEl) listEl.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try {
    const qs = new URLSearchParams({ status: ADMIN_VERIFICATION_STATUS_FILTER, limit: ADMIN_VERIFICATIONS_LIMIT, offset: ADMIN_VERIFICATIONS_OFFSET });
    const res = await fetch(`/api/admin/listing-verifications?${qs}`, { headers: adAuthHeaders() });
    if (adminIsAuthError(res.status)) { adminShowAuthRequired('ad-verifications'); return; }
    if (!res.ok) { showLoadError(listEl, 'listing verifications', loadAdminVerifications); return; }
    const data = await res.json();
    ADMIN_VERIFICATIONS = data.data || [];
    ADMIN_VERIFICATIONS_TOTAL = data.total || 0;
    ADMIN_VERIFICATIONS_SUMMARY = data.summary || {};
  } catch (err) {
    console.error('Failed to load listing verifications:', err);
    showLoadError(listEl, 'listing verifications', loadAdminVerifications);
    return;
  }
  renderAdminVerifications();
  const badge = document.getElementById('ad-verification-pending-count');
  if (badge && ADMIN_VERIFICATION_STATUS_FILTER === 'pending') badge.textContent = ADMIN_VERIFICATIONS_TOTAL;
}
export function adminVerificationsPage(direction) { ADMIN_VERIFICATIONS_OFFSET = Math.max(0, ADMIN_VERIFICATIONS_OFFSET + direction * ADMIN_VERIFICATIONS_LIMIT); loadAdminVerifications(); }

export function renderAdminVerifications() {
  const el = document.getElementById('ad-verifications');
  const pageInfo = document.getElementById('ad-verifications-page-info');
  if (pageInfo) {
    const from = ADMIN_VERIFICATIONS_TOTAL === 0 ? 0 : ADMIN_VERIFICATIONS_OFFSET + 1;
    const to = Math.min(ADMIN_VERIFICATIONS_OFFSET + ADMIN_VERIFICATIONS_LIMIT, ADMIN_VERIFICATIONS_TOTAL);
    pageInfo.textContent = `${from}–${to} of ${ADMIN_VERIFICATIONS_TOTAL}`;
  }
  const prevBtn = document.getElementById('ad-verifications-prev');
  const nextBtn = document.getElementById('ad-verifications-next');
  if (prevBtn) prevBtn.disabled = ADMIN_VERIFICATIONS_OFFSET === 0;
  if (nextBtn) nextBtn.disabled = ADMIN_VERIFICATIONS_OFFSET + ADMIN_VERIFICATIONS_LIMIT >= ADMIN_VERIFICATIONS_TOTAL;
  if (!el) return;

  const s = ADMIN_VERIFICATIONS_SUMMARY;
  const summaryHtml = renderAdminListSummary({
    cards: [{ label: `Matching verifications (${ADMIN_VERIFICATION_STATUS_FILTER})`, value: ADMIN_VERIFICATIONS_TOTAL }],
    trend: s.trend, trendOpts: { title: 'Verifications submitted, last 30 days', unitLabel: 'submission' },
    breakdowns: [{ data: s.status, title: 'By status (all submissions)', unitLabel: 'submission' }],
  });

  const tableHtml = renderAdminTable({
    headers: ['Listing', 'Agent', 'Document', 'Reason', 'Submitted', 'Actions'],
    offset: ADMIN_VERIFICATIONS_OFFSET,
    emptyMessage: `No ${ADMIN_VERIFICATION_STATUS_FILTER} verification submissions.`,
    rows: ADMIN_VERIFICATIONS.map(v => [
      `<strong>${escapeHtml(v.listing_title)}</strong><div style="font-size:11px;color:var(--stone);">${escapeHtml(v.town)}, ${escapeHtml(v.county)} · KES ${Number(v.price).toLocaleString()}</div>`,
      `${escapeHtml(v.agent_name)}<div style="font-size:11px;color:var(--stone);">${escapeHtml(v.agent_email)}${v.agent_phone ? ', ' + escapeHtml(v.agent_phone) : ''}</div>`,
      `${escapeHtml(String(v.document_type).replace(/_/g, ' '))}<div style="font-size:11px;"><a href="#" onclick="adminDownloadVerificationFile(${v.id});return false;" style="color:var(--gold);">${escapeHtml(v.filename)} ↓</a></div>`,
      v.status === 'rejected' && v.rejection_reason ? `<span style="color:#E63946;">${escapeHtml(v.rejection_reason)}</span>` : '—',
      new Date(v.created_at).toLocaleDateString('en-KE', { year: 'numeric', month: 'short', day: 'numeric' }),
      `<div style="display:flex;gap:6px;flex-wrap:wrap;">
        ${ADMIN_VERIFICATION_STATUS_FILTER !== 'verified' ? `<button class="btn bp" style="font-size:12px;" onclick="adminSetVerificationStatus(${v.id},'verified')">Approve</button>` : ''}
        ${ADMIN_VERIFICATION_STATUS_FILTER !== 'rejected' ? `<button class="btn bg" style="font-size:12px;" onclick="adminRejectVerification(${v.id})">Reject</button>` : ''}
        ${ADMIN_VERIFICATION_STATUS_FILTER !== 'pending' ? `<button class="btn bg" style="font-size:12px;" onclick="adminSetVerificationStatus(${v.id},'pending')">Reset</button>` : ''}
      </div>`,
    ]),
  });
  el.innerHTML = summaryHtml + tableHtml;
}

export async function adminSetVerificationStatus(id, status, reason) {
  try {
    const res = await fetch(`/api/admin/listing-verifications/${id}/status`, {
      method: 'PATCH', headers: adAuthHeaders(), body: JSON.stringify({ status, rejection_reason: reason }),
    });
    const data = await res.json();
    if (!res.ok) { if (typeof window.T === 'function') window.T(data.error || 'Failed to update'); return; }
    if (typeof window.T === 'function') window.T(data.message);
    await loadAdminVerifications();
  } catch (err) {
    console.error(err);
    if (typeof window.T === 'function') window.T('Unable to update — check your connection');
  }
}

export function adminRejectVerification(id) {
  const reason = window.prompt('Reason for rejection (shown to the submitter):', '');
  if (reason === null) return;
  adminSetVerificationStatus(id, 'rejected', reason);
}

export function adminSetVerificationTab(status, el) {
  document.querySelectorAll('.ad-verification-tab').forEach(t => {
    t.style.background = 'transparent';
    t.style.color = 'var(--stone)';
  });
  if (el) { el.style.background = 'var(--sur2)'; el.style.color = 'var(--dark)'; }
  loadAdminVerifications(status);
}

// The file route sits behind requireAuth, so a bare <a href> can't carry the
// Authorization header -- fetch as a blob and hand the browser an object URL,
// same approach as the landlord portal's document downloads (ldpDownloadDocument).
export async function adminDownloadVerificationFile(id) {
  try {
    const res = await fetch(`/api/admin/listing-verifications/${id}/file`, { headers: adAuthHeaders() });
    if (!res.ok) { if (typeof window.T === 'function') window.T('Unable to download document'); return; }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const record = ADMIN_VERIFICATIONS.find(v => v.id === id);
    a.href = url; a.download = record ? record.filename : 'document';
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
  } catch (err) {
    console.error(err);
    if (typeof window.T === 'function') window.T('Unable to download — check your connection');
  }
}
