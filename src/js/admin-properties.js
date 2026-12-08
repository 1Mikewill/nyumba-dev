// ── Admin dashboard — Building moderation ───────────────────────────────

import { escapeHtml, safeAssetUrl } from './rendering.js';
import { adAuthHeaders, adminIsAuthError, adminShowAuthRequired, renderAdminListSummary, renderAdminTable } from './admin-ui.js';
import { refreshAdminCounts } from './admin-counts.js';

let ADMIN_PROPERTIES = [];
let ADMIN_PROPERTIES_TOTAL = 0;
let ADMIN_PROPERTIES_SUMMARY = {};
const ADMIN_PROPERTIES_LIMIT = 20;
let ADMIN_PROPERTIES_OFFSET = 0;
let ADMIN_PROPERTY_STATUS_FILTER = 'pending';

export async function loadAdminProperties(status) {
  if (status) {
    ADMIN_PROPERTY_STATUS_FILTER = status;
    ADMIN_PROPERTIES_OFFSET = 0;
  }
  const listEl = document.getElementById('ad-properties');
  if (listEl) listEl.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try {
    const qs = new URLSearchParams({
      status: ADMIN_PROPERTY_STATUS_FILTER,
      limit: ADMIN_PROPERTIES_LIMIT,
      offset: ADMIN_PROPERTIES_OFFSET,
    });
    const res = await fetch(`/api/admin/properties?${qs}`, { headers: adAuthHeaders() });
    if (adminIsAuthError(res.status)) {
      adminShowAuthRequired('ad-properties');
      const badge = document.getElementById('ad-property-pending-count');
      const tabCount = document.getElementById('ad-property-pending-tab-count');
      if (badge) badge.textContent = '—';
      if (tabCount) tabCount.textContent = '—';
      return;
    }
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `Failed to load buildings (${res.status})`);
    }
    const data = await res.json();
    ADMIN_PROPERTIES = data.data || [];
    ADMIN_PROPERTIES_TOTAL = data.total || 0;
    ADMIN_PROPERTIES_SUMMARY = data.summary || {};
  } catch (err) {
    console.error('Failed to load admin buildings:', err);
    ADMIN_PROPERTIES = [];
    ADMIN_PROPERTIES_TOTAL = 0;
    ADMIN_PROPERTIES_SUMMARY = {};
    if (listEl) listEl.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Unable to load buildings — check your connection and try again.</div>';
    const badge = document.getElementById('ad-property-pending-count');
    const tabCount = document.getElementById('ad-property-pending-tab-count');
    if (badge) badge.textContent = '—';
    if (tabCount) tabCount.textContent = '—';
    return;
  }
  renderAdminProperties();
  updatePendingCount();
  refreshAdminCounts();
}

function updatePendingCount() {
  const badge = document.getElementById('ad-property-pending-count');
  const tabCount = document.getElementById('ad-property-pending-tab-count');
  const pendingCount = ADMIN_PROPERTIES_SUMMARY.status?.pending;
  const count = pendingCount == null
    ? ADMIN_PROPERTY_STATUS_FILTER === 'pending' ? ADMIN_PROPERTIES_TOTAL : null
    : Number(pendingCount);
  if (count == null) return;
  if (badge) badge.textContent = count;
  if (tabCount) tabCount.textContent = count;
}

export function adminPropertiesPage(direction) {
  ADMIN_PROPERTIES_OFFSET = Math.max(0, ADMIN_PROPERTIES_OFFSET + direction * ADMIN_PROPERTIES_LIMIT);
  loadAdminProperties();
}

function renderUnitTypes(units = []) {
  if (!units.length) {
    return '<div style="color:var(--stone);">No unit types are attached to this building yet.</div>';
  }
  return `<div style="display:grid;gap:6px;">${units.map(unit => {
    const label = unit.unit_type || unit.title || 'Unit type';
    const details = [
      unit.type,
      unit.price == null ? null : `KES ${Number(unit.price).toLocaleString()}${unit.price_unit ? ` / ${unit.price_unit}` : ''}`,
      unit.unit_count ? `${unit.unit_count} units` : null,
    ].filter(Boolean).map(escapeHtml).join(' · ');
    return `<div style="padding:8px 10px;border-radius:8px;background:var(--sur2);">
      <strong>${escapeHtml(label)}</strong>
      ${details ? `<div style="font-size:11px;color:var(--stone);margin-top:2px;">${details}</div>` : ''}
      <div style="font-size:11px;margin-top:3px;">Listing status: <strong>${escapeHtml(unit.status || 'unknown')}</strong></div>
    </div>`;
  }).join('')}</div>`;
}

export function renderAdminProperties() {
  const el = document.getElementById('ad-properties');
  const pageInfo = document.getElementById('ad-properties-page-info');
  if (pageInfo) {
    const from = ADMIN_PROPERTIES_TOTAL === 0 ? 0 : ADMIN_PROPERTIES_OFFSET + 1;
    const to = Math.min(ADMIN_PROPERTIES_OFFSET + ADMIN_PROPERTIES_LIMIT, ADMIN_PROPERTIES_TOTAL);
    pageInfo.textContent = `${from}–${to} of ${ADMIN_PROPERTIES_TOTAL}`;
  }
  const prevBtn = document.getElementById('ad-properties-prev');
  const nextBtn = document.getElementById('ad-properties-next');
  if (prevBtn) prevBtn.disabled = ADMIN_PROPERTIES_OFFSET === 0;
  if (nextBtn) nextBtn.disabled = ADMIN_PROPERTIES_OFFSET + ADMIN_PROPERTIES_LIMIT >= ADMIN_PROPERTIES_TOTAL;
  if (!el) return;

  const summary = ADMIN_PROPERTIES_SUMMARY;
  const summaryHtml = renderAdminListSummary({
    cards: [{ label: `Matching buildings (${ADMIN_PROPERTY_STATUS_FILTER})`, value: ADMIN_PROPERTIES_TOTAL }],
    trend: summary.trend,
    trendOpts: { title: 'Buildings submitted, last 30 days', unitLabel: 'building' },
    breakdowns: [{ data: summary.status, title: 'By status (all buildings)', unitLabel: 'building' }],
  });
  const tableHtml = renderAdminTable({
    headers: ['Building', 'Owner', 'Submitted', 'Unit types and listing status', 'Building actions'],
    offset: ADMIN_PROPERTIES_OFFSET,
    emptyMessage: `No ${ADMIN_PROPERTY_STATUS_FILTER} buildings.`,
    rows: ADMIN_PROPERTIES.map(property => {
      const photos = [...new Set([property.cover_photo, ...(Array.isArray(property.photos) ? property.photos : [])]
        .map(safeAssetUrl)
        .filter(Boolean))];
      const photoGallery = photos.length
        ? `<details style="margin-bottom:6px;">
            <summary style="cursor:pointer;color:var(--stone);font-size:11px;">Review photos (${photos.length})</summary>
            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;">${photos.map((photo, index) =>
              `<img src="${escapeHtml(photo)}" alt="Building photo ${index + 1}" style="width:72px;height:54px;object-fit:cover;border-radius:6px;">`
            ).join('')}</div>
          </details>`
        : '';
      const location = [property.area, property.town, property.county].filter(Boolean).join(', ');
      const buildingCell = `${photoGallery}<strong>${escapeHtml(property.title)}</strong>
        <div style="font-size:11px;color:var(--stone);">${escapeHtml(location)}</div>
        ${property.description ? `<div style="font-size:11px;margin-top:5px;max-width:360px;">${escapeHtml(property.description)}</div>` : ''}`;
      const unitTypes = Array.isArray(property.unit_types) ? property.unit_types : [];
      const unitSummary = ['pending', 'live', 'rejected']
        .map(status => {
          const count = unitTypes.filter(unit => unit.status === status).length;
          return count ? `${count} ${status}` : null;
        })
        .filter(Boolean)
        .join(' · ') || 'No unit listings';
      const actions = `<div style="display:flex;gap:6px;flex-wrap:wrap;">
        ${ADMIN_PROPERTY_STATUS_FILTER !== 'live' ? `<button class="btn bp" style="font-size:12px;" onclick="adminSetPropertyStatus(${Number(property.id)},'live')">Approve building</button>` : ''}
        ${ADMIN_PROPERTY_STATUS_FILTER !== 'rejected' ? `<button class="btn bg" style="font-size:12px;" onclick="adminSetPropertyStatus(${Number(property.id)},'rejected')">Reject</button>` : ''}
        ${ADMIN_PROPERTY_STATUS_FILTER !== 'pending' ? `<button class="btn bg" style="font-size:12px;" onclick="adminSetPropertyStatus(${Number(property.id)},'pending')">Reset</button>` : ''}
      </div>`;
      return [
        buildingCell,
        `${escapeHtml(property.agent_name)}<div style="font-size:11px;color:var(--stone);">${escapeHtml(property.agent_email)}${property.agent_phone ? ', ' + escapeHtml(property.agent_phone) : ''}</div>`,
        new Date(property.created_at).toLocaleDateString('en-KE', { year: 'numeric', month: 'short', day: 'numeric' }),
        `<div style="font-size:11px;color:var(--stone);margin-bottom:6px;">${unitTypes.length} unit type${unitTypes.length === 1 ? '' : 's'} · ${escapeHtml(unitSummary)}</div>${renderUnitTypes(unitTypes)}`,
        actions,
      ];
    }),
  });
  el.innerHTML = `<div style="margin-bottom:14px;padding:12px 14px;border:1px solid var(--bdr);border-radius:10px;background:var(--sur);font-size:12px;">
    Approving a building does not approve its unit listings. Each unit listing must also be approved in Listings before it can appear publicly.
  </div>${summaryHtml}${tableHtml}`;
}

export async function adminSetPropertyStatus(id, status) {
  try {
    const res = await fetch(`/api/admin/properties/${id}/status`, {
      method: 'PATCH',
      headers: adAuthHeaders(),
      body: JSON.stringify({ status }),
    });
    const data = await res.json();
    if (!res.ok) {
      if (typeof window.T === 'function') window.T(data.error || 'Failed to update building');
      return;
    }
    if (typeof window.T === 'function') window.T(data.message);
    await loadAdminProperties();
  } catch (err) {
    console.error('Failed to update building status:', err);
    if (typeof window.T === 'function') window.T('Unable to update — check your connection');
  }
}

export function adminSetPropertyTab(status, el) {
  document.querySelectorAll('.ad-property-tab').forEach(tab => {
    tab.style.background = 'transparent';
    tab.style.color = 'var(--stone)';
  });
  if (el) {
    el.style.background = 'var(--sur2)';
    el.style.color = 'var(--dark)';
  }
  loadAdminProperties(status);
}
