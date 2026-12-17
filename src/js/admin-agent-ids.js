// ── Admin dashboard — Agent IDs ─────────────────────────────────────────
// Agents upload a national ID or passport before they can list
// (server/agentIdentity.js). This queue shows each submission with the
// agent's contact details; an admin opens the files, then verifies or
// rejects with a reason the agent sees. Same shape as admin-inspections.js.

import { escapeHtml } from './rendering.js';
import { showLoadError } from './ui-primitives.js';
import { adAuthHeaders, adminIsAuthError, adminShowAuthRequired, renderAdminListSummary, renderAdminTable } from './admin-ui.js';
import { refreshAdminCounts } from './admin-counts.js';

const STATUS_LABEL = { pending: 'Waiting', verified: 'Verified', rejected: 'Rejected' };
const TYPE_LABEL = { national_id: 'National ID', passport: 'Passport' };
let ROWS = [];
let TOTAL = 0;
let SUMMARY = {};
const LIMIT = 20;
let OFFSET = 0;
let FILTER = 'pending';

const fmtDate = d => new Date(d).toLocaleDateString('en-KE', { year: 'numeric', month: 'short', day: 'numeric' });
const toast = msg => { if (typeof window.T === 'function') window.T(msg); };

export async function loadAdminAgentIds(status) {
  if (status) { FILTER = status; OFFSET = 0; }
  const listEl = document.getElementById('ad-agent-ids');
  if (listEl) listEl.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try {
    const qs = new URLSearchParams({ status: FILTER, limit: LIMIT, offset: OFFSET });
    const res = await fetch(`/api/admin/agent-id-documents?${qs}`, { headers: adAuthHeaders() });
    if (adminIsAuthError(res.status)) { adminShowAuthRequired('ad-agent-ids'); return; }
    if (!res.ok) { showLoadError(listEl, 'agent IDs', loadAdminAgentIds); return; }
    const data = await res.json();
    ROWS = data.data || [];
    TOTAL = data.total || 0;
    SUMMARY = data.summary || {};
  } catch (err) {
    console.error('Failed to load agent IDs:', err);
    showLoadError(listEl, 'agent IDs', loadAdminAgentIds);
    return;
  }
  renderAdminAgentIds();
  refreshAdminCounts();
}

export function adminAgentIdsPage(direction) {
  OFFSET = Math.max(0, OFFSET + direction * LIMIT);
  loadAdminAgentIds();
}

export function renderAdminAgentIds() {
  const el = document.getElementById('ad-agent-ids');
  const pageInfo = document.getElementById('ad-agent-ids-page-info');
  if (pageInfo) pageInfo.textContent = `${TOTAL === 0 ? 0 : OFFSET + 1}–${Math.min(OFFSET + LIMIT, TOTAL)} of ${TOTAL}`;
  const prev = document.getElementById('ad-agent-ids-prev');
  const next = document.getElementById('ad-agent-ids-next');
  if (prev) prev.disabled = OFFSET === 0;
  if (next) next.disabled = OFFSET + LIMIT >= TOTAL;
  if (!el) return;
  const summaryHtml = renderAdminListSummary({
    cards: [{ label: `Agent IDs (${STATUS_LABEL[FILTER] || FILTER})`, value: TOTAL }],
    trend: SUMMARY.trend, trendOpts: { title: 'Agent IDs uploaded, last 30 days', unitLabel: 'upload' },
    breakdowns: [{ data: SUMMARY.status, title: 'By status (all agents)', unitLabel: 'agent' }],
  });
  const tableHtml = renderAdminTable({
    headers: ['Agent', 'Document', 'Files', 'Uploaded', 'Reason', 'Actions'],
    offset: OFFSET,
    emptyMessage: `No ${(STATUS_LABEL[FILTER] || FILTER).toLowerCase()} agent IDs.`,
    rows: ROWS.map(r => {
      const id = Number(r.id);
      const contact = [r.agent_email, r.agent_phone].filter(Boolean).map(escapeHtml).join(', ');
      const files = (r.files || []).map(f => `<button class="btn bg" type="button" style="font-size:11.5px;padding:4px 8px;" onclick="adminViewAgentIdFile(${id},${Number(f.index)})">${escapeHtml(f.filename)}</button>`).join(' ');
      return [
        `${escapeHtml(r.agent_name)}<div style="font-size:11px;color:var(--stone);">${contact}</div>`,
        escapeHtml(TYPE_LABEL[r.document_type] || r.document_type),
        files || '—',
        fmtDate(r.updated_at),
        r.rejection_reason ? escapeHtml(r.rejection_reason) : '—',
        `<div style="display:flex;gap:6px;flex-wrap:wrap;">
          ${FILTER !== 'verified' ? `<button class="btn bp" style="font-size:12px;" onclick="adminSetAgentIdStatus(${id},'verified')">Verify</button>` : ''}
          ${FILTER !== 'rejected' ? `<button class="btn bg" style="font-size:12px;" onclick="adminRejectAgentId(${id})">Reject</button>` : ''}
          ${FILTER !== 'pending' ? `<button class="btn bg" style="font-size:12px;" onclick="adminSetAgentIdStatus(${id},'pending')">Back to waiting</button>` : ''}
        </div>`,
      ];
    }),
  });
  el.innerHTML = summaryHtml + tableHtml;
}

export async function adminSetAgentIdStatus(id, status, reason) {
  try {
    const res = await fetch(`/api/admin/agent-id-documents/${Number(id)}`, {
      method: 'PATCH', headers: adAuthHeaders(), body: JSON.stringify({ status, rejection_reason: reason || '' }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { toast(data.error || 'Failed to update'); return; }
    toast(data.message);
    await loadAdminAgentIds();
  } catch (err) {
    console.error(err);
    toast('Unable to update. Check your connection and try again.');
  }
}

export function adminRejectAgentId(id) {
  const reason = window.prompt('Why is this ID not accepted? The agent sees this (e.g. the photo is blurred, the name doesn’t match).', '');
  if (reason === null) return;
  adminSetAgentIdStatus(id, 'rejected', reason);
}

// The file route needs the admin's token, so fetch it as a blob.
export async function adminViewAgentIdFile(id, index) {
  try {
    const res = await fetch(`/api/admin/agent-id-documents/${Number(id)}/files/${Number(index)}`, { headers: adAuthHeaders() });
    if (!res.ok) { toast('Unable to open this file'); return; }
    const url = URL.createObjectURL(await res.blob());
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (err) {
    console.error(err);
    toast('Unable to open the file. Check your connection.');
  }
}

export function adminSetAgentIdTab(status, el) {
  document.querySelectorAll('.ad-agent-id-tab').forEach(t => { t.style.background = 'transparent'; t.style.color = 'var(--stone)'; });
  if (el) { el.style.background = 'var(--sur2)'; el.style.color = 'var(--dark)'; }
  loadAdminAgentIds(status);
}
