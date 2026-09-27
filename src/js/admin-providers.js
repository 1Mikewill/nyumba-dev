// ── Admin dashboard — Service Provider verification ─────────────────────────
// Extracted from src/js/pages/admin-dashboard.js (WI-33). See admin-ui.js's
// header comment for the extraction rationale shared by every admin-*.js
// section module.

import { escapeHtml } from './rendering.js';
import { adAuthHeaders, adminIsAuthError, adminShowAuthRequired, renderAdminListSummary, renderAdminTable } from './admin-ui.js';

let ADMIN_PROVIDERS = [];
let ADMIN_PROVIDERS_TOTAL = 0;
const ADMIN_PROVIDERS_LIMIT = 20;
let ADMIN_PROVIDERS_OFFSET = 0;
let ADMIN_PROVIDERS_VERIFIED_FILTER = 'false'; // default to the review queue, not the whole directory
let adminProvidersSearchTimer = null;
let ADMIN_PROVIDERS_SEARCH = '';
let ADMIN_PROVIDERS_SUMMARY = {};

export async function loadAdminProviders() {
  const listEl = document.getElementById('ad-providers');
  if (listEl) listEl.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try {
    const qs = new URLSearchParams({
      limit: ADMIN_PROVIDERS_LIMIT, offset: ADMIN_PROVIDERS_OFFSET,
      ...(ADMIN_PROVIDERS_SEARCH ? { search: ADMIN_PROVIDERS_SEARCH } : {}),
      ...(ADMIN_PROVIDERS_VERIFIED_FILTER ? { verified: ADMIN_PROVIDERS_VERIFIED_FILTER } : {}),
    });
    const res = await fetch(`/api/admin/service-providers?${qs}`, { headers: adAuthHeaders() });
    if (adminIsAuthError(res.status)) { adminShowAuthRequired('ad-providers'); return; }
    const data = res.ok ? await res.json() : { data: [], total: 0, summary: {} };
    ADMIN_PROVIDERS = data.data || [];
    ADMIN_PROVIDERS_TOTAL = data.total || 0;
    ADMIN_PROVIDERS_SUMMARY = data.summary || {};
  } catch (err) {
    console.error('Failed to load service providers:', err);
    ADMIN_PROVIDERS = []; ADMIN_PROVIDERS_TOTAL = 0; ADMIN_PROVIDERS_SUMMARY = {};
  }
  renderAdminProviders();
}

export function renderAdminProviders() {
  const el = document.getElementById('ad-providers');
  const pageInfo = document.getElementById('ad-providers-page-info');
  if (pageInfo) {
    const from = ADMIN_PROVIDERS_TOTAL === 0 ? 0 : ADMIN_PROVIDERS_OFFSET + 1;
    const to = Math.min(ADMIN_PROVIDERS_OFFSET + ADMIN_PROVIDERS_LIMIT, ADMIN_PROVIDERS_TOTAL);
    pageInfo.textContent = `${from}–${to} of ${ADMIN_PROVIDERS_TOTAL}`;
  }
  const prevBtn = document.getElementById('ad-providers-prev');
  const nextBtn = document.getElementById('ad-providers-next');
  if (prevBtn) prevBtn.disabled = ADMIN_PROVIDERS_OFFSET === 0;
  if (nextBtn) nextBtn.disabled = ADMIN_PROVIDERS_OFFSET + ADMIN_PROVIDERS_LIMIT >= ADMIN_PROVIDERS_TOTAL;
  if (!el) return;

  const s = ADMIN_PROVIDERS_SUMMARY;
  const summaryHtml = renderAdminListSummary({
    cards: [{ label: 'Matching providers', value: ADMIN_PROVIDERS_TOTAL }],
    trend: s.trend, trendOpts: { title: 'Providers applied, last 30 days', unitLabel: 'provider' },
    breakdowns: [{ data: s.verified, title: 'By verification', unitLabel: 'provider' }],
  });

  const tableHtml = renderAdminTable({
    headers: ['Provider', 'Contact', 'Skills', 'Jobs done', 'Applied', 'Actions'],
    offset: ADMIN_PROVIDERS_OFFSET,
    emptyMessage: 'No providers match this search/filter.',
    rows: ADMIN_PROVIDERS.map(p => {
      const skills = (() => { try { return (Array.isArray(p.skills) ? p.skills : JSON.parse(p.skills || '[]')).map(escapeHtml).join(', '); } catch { return ''; } })();
      return [
        `${escapeHtml(p.name)}${p.verified ? ' <span style="background:#2A9D8F;color:#fff;border-radius:10px;padding:1px 8px;font-size:10.5px;">VERIFIED</span>' : ''}`,
        `${escapeHtml(p.user_email)}${p.phone ? '<div style="font-size:11px;color:var(--stone);">' + escapeHtml(p.phone) + '</div>' : ''}${p.location ? '<div style="font-size:11px;color:var(--stone);">' + escapeHtml(p.location) + '</div>' : ''}`,
        skills || '—',
        Number(p.jobs_completed) || 0,
        new Date(p.created_at).toLocaleDateString('en-KE', { year: 'numeric', month: 'short', day: 'numeric' }),
        `<button class="btn ${p.verified ? 'bg' : 'bp'}" style="font-size:12px;" onclick="adminToggleProviderVerified(${p.id}, ${!p.verified})">${p.verified ? 'Revoke' : 'Verify'}</button>`,
      ];
    }),
  });
  el.innerHTML = summaryHtml + tableHtml;
}

export function adminProvidersSearch(value) {
  clearTimeout(adminProvidersSearchTimer);
  adminProvidersSearchTimer = setTimeout(() => {
    ADMIN_PROVIDERS_SEARCH = value.trim();
    ADMIN_PROVIDERS_OFFSET = 0;
    loadAdminProviders();
  }, 300);
}

export function adminProvidersFilterVerified(value) {
  ADMIN_PROVIDERS_VERIFIED_FILTER = value;
  ADMIN_PROVIDERS_OFFSET = 0;
  loadAdminProviders();
}

export function adminProvidersPage(direction) {
  ADMIN_PROVIDERS_OFFSET = Math.max(0, ADMIN_PROVIDERS_OFFSET + direction * ADMIN_PROVIDERS_LIMIT);
  loadAdminProviders();
}

export async function adminToggleProviderVerified(id, verified) {
  try {
    const res = await fetch(`/api/admin/service-providers/${id}/verify`, {
      method: 'PATCH', headers: adAuthHeaders(), body: JSON.stringify({ verified }),
    });
    const data = await res.json();
    if (!res.ok) { if (typeof window.T === 'function') window.T(data.error || 'Failed to update'); return; }
    if (typeof window.T === 'function') window.T(data.message);
    await loadAdminProviders();
  } catch (err) {
    console.error(err);
    if (typeof window.T === 'function') window.T('Unable to update — check your connection');
  }
}
