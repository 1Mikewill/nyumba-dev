// ── Admin dashboard — Audit Log (read-only) ─────────────────────────────────
// Extracted from src/js/pages/admin-dashboard.js (WI-33). See admin-ui.js's
// header comment for the extraction rationale shared by every admin-*.js
// section module.

import { escapeHtml } from './rendering.js';
import { showLoadError } from './ui-primitives.js';
import { adAuthHeaders, adminIsAuthError, adminShowAuthRequired, renderAdminListSummary, renderAdminTable } from './admin-ui.js';

let ADMIN_AUDIT = [];
let ADMIN_AUDIT_TOTAL = 0;
const ADMIN_AUDIT_LIMIT = 25;
let ADMIN_AUDIT_OFFSET = 0;
let ADMIN_AUDIT_ACTION_FILTER = '';
let ADMIN_AUDIT_SUMMARY = {};

const AUDIT_ACTION_LABELS = {
  'listing.status': 'Listing status changed',
  'agent_licence.status': 'Agent licence status changed',
  'service_provider.verify': 'Provider verification changed',
  'user.suspend': 'User suspension changed',
  'user.role': 'User role changed',
  'user.contact_view': 'User contact details viewed',
  'user.export': 'Users exported to CSV',
  'user.invite_admin': 'Admin access given',
  'user.permissions': 'Admin permissions changed',
};

export async function loadAdminAudit() {
  const listEl = document.getElementById('ad-audit');
  if (listEl) listEl.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try {
    const qs = new URLSearchParams({
      limit: ADMIN_AUDIT_LIMIT, offset: ADMIN_AUDIT_OFFSET,
      ...(ADMIN_AUDIT_ACTION_FILTER ? { action: ADMIN_AUDIT_ACTION_FILTER } : {}),
    });
    const res = await fetch(`/api/admin/audit-log?${qs}`, { headers: adAuthHeaders() });
    if (adminIsAuthError(res.status)) { adminShowAuthRequired('ad-audit'); return; }
    if (!res.ok) { showLoadError(listEl, 'the audit log', loadAdminAudit); return; }
    const data = await res.json();
    ADMIN_AUDIT = data.data || [];
    ADMIN_AUDIT_TOTAL = data.total || 0;
    ADMIN_AUDIT_SUMMARY = data.summary || {};
  } catch (err) {
    console.error('Failed to load audit log:', err);
    showLoadError(listEl, 'the audit log', loadAdminAudit);
    return;
  }
  renderAdminAudit();
}

export function renderAdminAudit() {
  const el = document.getElementById('ad-audit');
  const pageInfo = document.getElementById('ad-audit-page-info');
  if (pageInfo) {
    const from = ADMIN_AUDIT_TOTAL === 0 ? 0 : ADMIN_AUDIT_OFFSET + 1;
    const to = Math.min(ADMIN_AUDIT_OFFSET + ADMIN_AUDIT_LIMIT, ADMIN_AUDIT_TOTAL);
    pageInfo.textContent = `${from}–${to} of ${ADMIN_AUDIT_TOTAL}`;
  }
  const prevBtn = document.getElementById('ad-audit-prev');
  const nextBtn = document.getElementById('ad-audit-next');
  if (prevBtn) prevBtn.disabled = ADMIN_AUDIT_OFFSET === 0;
  if (nextBtn) nextBtn.disabled = ADMIN_AUDIT_OFFSET + ADMIN_AUDIT_LIMIT >= ADMIN_AUDIT_TOTAL;
  if (!el) return;

  const s = ADMIN_AUDIT_SUMMARY;
  const summaryHtml = renderAdminListSummary({
    cards: [{ label: 'Matching actions', value: ADMIN_AUDIT_TOTAL }],
    trend: s.trend, trendOpts: { title: 'Admin actions, last 30 days', unitLabel: 'action' },
    breakdowns: [{ data: s.action, title: 'By action type', unitLabel: 'action' }],
  });

  const tableHtml = renderAdminTable({
    headers: ['Action', 'Admin', 'Target', 'Details', 'Date'],
    offset: ADMIN_AUDIT_OFFSET,
    emptyMessage: 'No admin actions recorded yet.',
    rows: ADMIN_AUDIT.map(a => {
      // a.details arrives already parsed -- Postgres's json column type round-trips
      // through the pg driver and res.json() as a plain object, never a string.
      let details = '';
      if (a.details && typeof a.details === 'object') {
        details = Object.entries(a.details).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(', ');
      }
      return [
        escapeHtml(AUDIT_ACTION_LABELS[a.action] || a.action),
        `${escapeHtml(a.admin_name || 'Unknown admin')}<div style="font-size:11px;color:var(--stone);">${escapeHtml(a.admin_email || '—')}</div>`,
        `${escapeHtml(a.target_type)} #${a.target_id}`,
        details ? escapeHtml(details) : '—',
        new Date(a.created_at).toLocaleString('en-KE', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }),
      ];
    }),
  });
  el.innerHTML = summaryHtml + tableHtml;
}

export function adminAuditFilterAction(value) { ADMIN_AUDIT_ACTION_FILTER = value; ADMIN_AUDIT_OFFSET = 0; loadAdminAudit(); }
export function adminAuditPage(direction) { ADMIN_AUDIT_OFFSET = Math.max(0, ADMIN_AUDIT_OFFSET + direction * ADMIN_AUDIT_LIMIT); loadAdminAudit(); }
