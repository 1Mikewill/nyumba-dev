// ── Admin dashboard — WI-46 service-booking disputes queue ─────────────────
// One queue for both a customer's deposit-refund request and a provider's
// disputed completion -- same submission-and-review shape as
// admin-providers.js's provider-verification queue (see that file's header
// comment), reused here rather than reinvented.

import { escapeHtml } from './rendering.js';
import { showLoadError } from './ui-primitives.js';
import { adAuthHeaders, adminIsAuthError, adminShowAuthRequired, renderAdminListSummary, renderAdminTable } from './admin-ui.js';

let ADMIN_SERVICE_DISPUTES = [];
let ADMIN_SERVICE_DISPUTES_TOTAL = 0;
let ADMIN_SERVICE_DISPUTES_SUMMARY = {};
const ADMIN_SERVICE_DISPUTES_LIMIT = 20;
let ADMIN_SERVICE_DISPUTES_OFFSET = 0;
let ADMIN_SERVICE_DISPUTES_STATUS_FILTER = 'pending';

export async function loadAdminServiceDisputes(status) {
  if (status) { ADMIN_SERVICE_DISPUTES_STATUS_FILTER = status; ADMIN_SERVICE_DISPUTES_OFFSET = 0; }
  const listEl = document.getElementById('ad-service-disputes');
  if (listEl) listEl.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try {
    const qs = new URLSearchParams({ status: ADMIN_SERVICE_DISPUTES_STATUS_FILTER, limit: ADMIN_SERVICE_DISPUTES_LIMIT, offset: ADMIN_SERVICE_DISPUTES_OFFSET });
    const res = await fetch(`/api/admin/service-disputes?${qs}`, { headers: adAuthHeaders() });
    if (adminIsAuthError(res.status)) { adminShowAuthRequired('ad-service-disputes'); return; }
    if (!res.ok) { showLoadError(listEl, 'service disputes', loadAdminServiceDisputes); return; }
    const data = await res.json();
    ADMIN_SERVICE_DISPUTES = data.data || [];
    ADMIN_SERVICE_DISPUTES_TOTAL = data.total || 0;
    ADMIN_SERVICE_DISPUTES_SUMMARY = data.summary || {};
  } catch (err) {
    console.error('Failed to load service disputes:', err);
    showLoadError(listEl, 'service disputes', loadAdminServiceDisputes);
    return;
  }
  renderAdminServiceDisputes();
  const badge = document.getElementById('ad-service-disputes-pending-count');
  if (badge && ADMIN_SERVICE_DISPUTES_STATUS_FILTER === 'pending') badge.textContent = ADMIN_SERVICE_DISPUTES_TOTAL;
}
export function adminServiceDisputesPage(direction) { ADMIN_SERVICE_DISPUTES_OFFSET = Math.max(0, ADMIN_SERVICE_DISPUTES_OFFSET + direction * ADMIN_SERVICE_DISPUTES_LIMIT); loadAdminServiceDisputes(); }

const DISPUTE_KIND_LABELS = { deposit_refund: 'Deposit refund', completion_dispute: 'Completion dispute' };

export function renderAdminServiceDisputes() {
  const el = document.getElementById('ad-service-disputes');
  const pageInfo = document.getElementById('ad-service-disputes-page-info');
  if (pageInfo) {
    const from = ADMIN_SERVICE_DISPUTES_TOTAL === 0 ? 0 : ADMIN_SERVICE_DISPUTES_OFFSET + 1;
    const to = Math.min(ADMIN_SERVICE_DISPUTES_OFFSET + ADMIN_SERVICE_DISPUTES_LIMIT, ADMIN_SERVICE_DISPUTES_TOTAL);
    pageInfo.textContent = `${from}–${to} of ${ADMIN_SERVICE_DISPUTES_TOTAL}`;
  }
  const prevBtn = document.getElementById('ad-service-disputes-prev');
  const nextBtn = document.getElementById('ad-service-disputes-next');
  if (prevBtn) prevBtn.disabled = ADMIN_SERVICE_DISPUTES_OFFSET === 0;
  if (nextBtn) nextBtn.disabled = ADMIN_SERVICE_DISPUTES_OFFSET + ADMIN_SERVICE_DISPUTES_LIMIT >= ADMIN_SERVICE_DISPUTES_TOTAL;
  if (!el) return;

  const s = ADMIN_SERVICE_DISPUTES_SUMMARY;
  const summaryHtml = renderAdminListSummary({
    cards: [{ label: `Matching disputes (${ADMIN_SERVICE_DISPUTES_STATUS_FILTER})`, value: ADMIN_SERVICE_DISPUTES_TOTAL }],
    trend: s.trend, trendOpts: { title: 'Disputes raised, last 30 days', unitLabel: 'dispute' },
    breakdowns: [{ data: s.kind, title: 'By kind (all disputes)', unitLabel: 'dispute' }],
  });

  const tableHtml = renderAdminTable({
    headers: ['Booking', 'Raised by', 'Kind', 'Reason', 'Evidence', 'Raised', 'Actions'],
    offset: ADMIN_SERVICE_DISPUTES_OFFSET,
    emptyMessage: `No ${ADMIN_SERVICE_DISPUTES_STATUS_FILTER} disputes.`,
    rows: ADMIN_SERVICE_DISPUTES.map(d => {
      let evidenceUrls = [];
      try { evidenceUrls = Array.isArray(d.evidence_urls) ? d.evidence_urls : JSON.parse(d.evidence_urls || '[]'); } catch { /* leave empty */ }
      return [
        `<strong>${escapeHtml(d.booking_reference || '')}</strong><div style="font-size:11px;color:var(--stone);">${escapeHtml(d.service_category || '')} · ${escapeHtml(d.booking_status || '')}</div>`,
        `${escapeHtml(d.raised_by_name)}<div style="font-size:11px;color:var(--stone);">${escapeHtml(d.raised_by_email)}</div>`,
        DISPUTE_KIND_LABELS[d.kind] || escapeHtml(d.kind),
        d.reason ? escapeHtml(d.reason) : '—',
        evidenceUrls.length
          ? evidenceUrls.map((_, i) => `<a href="#" onclick="adminDownloadServiceDisputeEvidence(${d.id},${i});return false;" style="color:var(--gold);">Photo ${i + 1} ↓</a>`).join(' · ')
          : '—',
        new Date(d.created_at).toLocaleDateString('en-KE', { year: 'numeric', month: 'short', day: 'numeric' }),
        `<div style="display:flex;gap:6px;flex-wrap:wrap;">
          ${ADMIN_SERVICE_DISPUTES_STATUS_FILTER === 'pending' ? `<button class="btn bp" style="font-size:12px;" onclick="adminSetServiceDisputeStatus(${d.id},'approved')">Approve</button>` : ''}
          ${ADMIN_SERVICE_DISPUTES_STATUS_FILTER === 'pending' ? `<button class="btn bg" style="font-size:12px;" onclick="adminRejectServiceDispute(${d.id})">Reject</button>` : ''}
        </div>`,
      ];
    }),
  });
  el.innerHTML = summaryHtml + tableHtml;
}

export async function adminSetServiceDisputeStatus(id, status, admin_notes) {
  try {
    const res = await fetch(`/api/admin/service-disputes/${id}/status`, {
      method: 'PATCH', headers: adAuthHeaders(), body: JSON.stringify({ status, admin_notes }),
    });
    const data = await res.json();
    if (!res.ok) { if (typeof window.T === 'function') window.T(data.error || 'Failed to update'); return; }
    if (typeof window.T === 'function') window.T(data.message);
    await loadAdminServiceDisputes();
  } catch (err) {
    console.error(err);
    if (typeof window.T === 'function') window.T('Unable to update — check your connection');
  }
}

export function adminRejectServiceDispute(id) {
  const reason = window.prompt('Reason for rejecting this dispute (internal note):', '');
  if (reason === null) return;
  adminSetServiceDisputeStatus(id, 'rejected', reason);
}

export function adminSetServiceDisputeTab(status, el) {
  document.querySelectorAll('.ad-service-dispute-tab').forEach(t => {
    t.style.background = 'transparent';
    t.style.color = 'var(--stone)';
  });
  if (el) { el.style.background = 'var(--sur2)'; el.style.color = 'var(--dark)'; }
  loadAdminServiceDisputes(status);
}

// Same authenticated-blob-download approach as
// adminDownloadProviderVerificationFile -- the route sits behind
// requireAuth+requireRole('admin'), so a bare <a href> can't carry the token.
export async function adminDownloadServiceDisputeEvidence(id, index) {
  try {
    const res = await fetch(`/api/admin/service-disputes/${id}/evidence/${index}`, { headers: adAuthHeaders() });
    if (!res.ok) { if (typeof window.T === 'function') window.T('Unable to download evidence'); return; }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `dispute-${id}-evidence-${index + 1}`;
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
  } catch (err) {
    console.error(err);
    if (typeof window.T === 'function') window.T('Unable to download — check your connection');
  }
}
