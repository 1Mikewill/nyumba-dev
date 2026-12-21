// ── Admin dashboard — Inspection Requests (OMARI Verified) ────────────────
// Hosts ask OMARI to inspect a stay from Host Dashboard -> Pricing & Reports.
// The queue lists each request with the host's contact details, oldest first;
// an admin books the inspection, marks it done, or declines it with a reason.
// The host is notified at each step and sees the status on their dashboard.
// Same shape as admin-licences.js.

import { escapeHtml } from './rendering.js';
import { showLoadError } from './ui-primitives.js';
import { adAuthHeaders, adminIsAuthError, adminShowAuthRequired, renderAdminListSummary, renderAdminTable } from './admin-ui.js';
import { refreshAdminCounts } from './admin-counts.js';
import { INSPECTION_STATUS_LABEL } from '../../shared/inspection-requests.js';
import { STAY_TIERS, STAY_TIER_INFO, normalizeStayTier } from '../../shared/stay-tiers.js';

let ADMIN_INSPECTIONS = [];
let ADMIN_INSPECTIONS_TOTAL = 0;
let ADMIN_INSPECTIONS_SUMMARY = {};
const ADMIN_INSPECTIONS_LIMIT = 20;
let ADMIN_INSPECTIONS_OFFSET = 0;
let ADMIN_INSPECTION_STATUS_FILTER = 'pending';

const fmtDate = d => new Date(d).toLocaleDateString('en-KE', { year: 'numeric', month: 'short', day: 'numeric' });

export async function loadAdminInspections(status) {
  if (status) { ADMIN_INSPECTION_STATUS_FILTER = status; ADMIN_INSPECTIONS_OFFSET = 0; }
  const listEl = document.getElementById('ad-inspections');
  if (listEl) listEl.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try {
    const qs = new URLSearchParams({ status: ADMIN_INSPECTION_STATUS_FILTER, limit: ADMIN_INSPECTIONS_LIMIT, offset: ADMIN_INSPECTIONS_OFFSET });
    const res = await fetch(`/api/admin/inspection-requests?${qs}`, { headers: adAuthHeaders() });
    if (adminIsAuthError(res.status)) { adminShowAuthRequired('ad-inspections'); return; }
    if (!res.ok) { showLoadError(listEl, 'inspection requests', loadAdminInspections); return; }
    const data = await res.json();
    ADMIN_INSPECTIONS = data.data || [];
    ADMIN_INSPECTIONS_TOTAL = data.total || 0;
    ADMIN_INSPECTIONS_SUMMARY = data.summary || {};
  } catch (err) {
    console.error('Failed to load inspection requests:', err);
    showLoadError(listEl, 'inspection requests', loadAdminInspections);
    return;
  }
  renderAdminInspections();
  refreshAdminCounts();
}

export function adminInspectionsPage(direction) {
  ADMIN_INSPECTIONS_OFFSET = Math.max(0, ADMIN_INSPECTIONS_OFFSET + direction * ADMIN_INSPECTIONS_LIMIT);
  loadAdminInspections();
}

export function renderAdminInspections() {
  const el = document.getElementById('ad-inspections');
  const pageInfo = document.getElementById('ad-inspections-page-info');
  if (pageInfo) {
    const from = ADMIN_INSPECTIONS_TOTAL === 0 ? 0 : ADMIN_INSPECTIONS_OFFSET + 1;
    const to = Math.min(ADMIN_INSPECTIONS_OFFSET + ADMIN_INSPECTIONS_LIMIT, ADMIN_INSPECTIONS_TOTAL);
    pageInfo.textContent = `${from}–${to} of ${ADMIN_INSPECTIONS_TOTAL}`;
  }
  const prevBtn = document.getElementById('ad-inspections-prev');
  const nextBtn = document.getElementById('ad-inspections-next');
  if (prevBtn) prevBtn.disabled = ADMIN_INSPECTIONS_OFFSET === 0;
  if (nextBtn) nextBtn.disabled = ADMIN_INSPECTIONS_OFFSET + ADMIN_INSPECTIONS_LIMIT >= ADMIN_INSPECTIONS_TOTAL;
  if (!el) return;

  const filter = ADMIN_INSPECTION_STATUS_FILTER;
  const s = ADMIN_INSPECTIONS_SUMMARY;
  const summaryHtml = renderAdminListSummary({
    cards: [{ label: `Requests (${INSPECTION_STATUS_LABEL[filter] || filter})`, value: ADMIN_INSPECTIONS_TOTAL }],
    trend: s.trend, trendOpts: { title: 'Inspection requests, last 30 days', unitLabel: 'request' },
    breakdowns: [{ data: s.status, title: 'By status (all requests)', unitLabel: 'request' }],
  });

  const tableHtml = renderAdminTable({
    headers: ['Host', 'Stay', 'Host’s note', 'Asked', 'Our note', 'Actions'],
    offset: ADMIN_INSPECTIONS_OFFSET,
    emptyMessage: `No ${(INSPECTION_STATUS_LABEL[filter] || filter).toLowerCase()} inspection requests.`,
    rows: ADMIN_INSPECTIONS.map(r => {
      const id = Number(r.id);
      const contact = [r.host_email, r.host_phone].filter(Boolean).map(escapeHtml).join(', ');
      return [
        `${escapeHtml(r.host_name)}<div style="font-size:11px;color:var(--stone);">${contact}</div>`,
        `${escapeHtml(r.listing_title)}<div style="font-size:11px;color:var(--stone);">${escapeHtml([r.listing_town, r.listing_county].filter(Boolean).join(', '))}</div>`,
        r.note ? escapeHtml(r.note) : '—',
        fmtDate(r.created_at),
        r.admin_note ? escapeHtml(r.admin_note) : '—',
        `<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
          ${filter === 'done' ? stayTierPicker(r) : ''}
          ${filter === 'pending' ? `<button class="btn bp" style="font-size:12px;" onclick="adminBookInspection(${id})">Book inspection</button>` : ''}
          ${filter === 'pending' || filter === 'scheduled' ? `<button class="btn bg" style="font-size:12px;" onclick="adminSetInspectionStatus(${id},'done')">Mark inspected</button>` : ''}
          ${filter === 'pending' || filter === 'scheduled' ? `<button class="btn bg" style="font-size:12px;" onclick="adminDeclineInspection(${id})">Decline</button>` : ''}
          ${filter !== 'pending' ? `<button class="btn bg" style="font-size:12px;" onclick="adminSetInspectionStatus(${id},'pending')">Back to waiting</button>` : ''}
        </div>`,
      ];
    }),
  });
  el.innerHTML = summaryHtml + tableHtml;
}

// An inspected stay's badge (shared/stay-tiers.js): Listed, Verified or
// Select. The host is told when it changes.
function stayTierPicker(r) {
  const listingId = Number(r.listing_id);
  const current = normalizeStayTier(r.stay_tier);
  return `<label style="font-size:11px;color:var(--stone);display:flex;align-items:center;gap:5px;">Badge
    <select class="fi ad-stay-tier" data-listing-id="${listingId}" style="font-size:12px;padding:4px 6px;width:auto;" onchange="adminSetStayTier(${listingId}, this.value)">
      ${STAY_TIERS.map(t => `<option value="${t}"${t === current ? ' selected' : ''}>${STAY_TIER_INFO[t].label}</option>`).join('')}
    </select></label>`;
}

export async function adminSetStayTier(listingId, tier) {
  try {
    const res = await fetch(`/api/admin/stays/${Number(listingId)}/tier`, {
      method: 'PATCH', headers: adAuthHeaders(), body: JSON.stringify({ tier }),
    });
    const data = await res.json().catch(() => ({}));
    if (typeof window.T === 'function') window.T(res.ok ? data.message : (data.error || 'Failed to update the badge'));
    await loadAdminInspections();
  } catch (err) {
    console.error(err);
    if (typeof window.T === 'function') window.T('Unable to update. Check your connection and try again.');
  }
}

export async function adminSetInspectionStatus(id, status, adminNote) {
  try {
    const res = await fetch(`/api/admin/inspection-requests/${Number(id)}`, {
      method: 'PATCH', headers: adAuthHeaders(), body: JSON.stringify({ status, admin_note: adminNote || '' }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { if (typeof window.T === 'function') window.T(data.error || 'Failed to update'); return; }
    if (typeof window.T === 'function') window.T(data.message);
    await loadAdminInspections();
  } catch (err) {
    console.error(err);
    if (typeof window.T === 'function') window.T('Unable to update. Check your connection and try again.');
  }
}

// The note is shown to the host, so it's where the date and time go.
export function adminBookInspection(id) {
  const when = window.prompt('When is the inspection? The host sees this (e.g. Thursday 12 Dec, 10am).', '');
  if (when === null) return;
  adminSetInspectionStatus(id, 'scheduled', when);
}

export function adminDeclineInspection(id) {
  const reason = window.prompt('Why is it declined? The host sees this.', '');
  if (reason === null) return;
  adminSetInspectionStatus(id, 'declined', reason);
}

export function adminSetInspectionTab(status, el) {
  document.querySelectorAll('.ad-inspection-tab').forEach(t => {
    t.style.background = 'transparent';
    t.style.color = 'var(--stone)';
  });
  if (el) { el.style.background = 'var(--sur2)'; el.style.color = 'var(--dark)'; }
  loadAdminInspections(status);
}
