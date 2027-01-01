// ── Admin dashboard — Ledger (read-only reconciliation) ────────────────────
// Extracted from src/js/pages/admin-dashboard.js (WI-33). See admin-ui.js's
// header comment for the extraction rationale shared by every admin-*.js
// section module.

import { escapeHtml } from './rendering.js';
import { showLoadError } from './ui-primitives.js';
import { adAuthHeaders, adminIsAuthError, adminShowAuthRequired, fmtKES, renderAdminListSummary, renderAdminTable } from './admin-ui.js';

export async function loadAdminLedgerAccounts() {
  const el = document.getElementById('ad-ledger-accounts');
  if (el) el.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try {
    const res = await fetch('/api/admin/ledger/accounts?limit=100', { headers: adAuthHeaders() });
    if (adminIsAuthError(res.status)) { adminShowAuthRequired('ad-ledger-accounts'); return; }
    if (!res.ok) { showLoadError(el, 'the ledger accounts', loadAdminLedgerAccounts); return; }
    const data = await res.json();
    renderAdminLedgerAccounts(data.data || [], data.summary || {}, data.total || 0);
  } catch (err) {
    console.error('Failed to load ledger accounts:', err);
    showLoadError(el, 'the ledger accounts', loadAdminLedgerAccounts);
  }
}

export function renderAdminLedgerAccounts(accounts, summary, total) {
  const el = document.getElementById('ad-ledger-accounts');
  if (!el) return;
  const s = summary || {};
  const summaryHtml = renderAdminListSummary({
    cards: [
      { label: 'Ledger accounts', value: total },
      { label: 'Total available', value: fmtKES(s.totalAvailable) },
      { label: 'Total pending', value: fmtKES(s.totalPending) },
    ],
    breakdowns: [{ data: s.owner_type, title: 'By account type', unitLabel: 'account' }],
  });
  const tableHtml = renderAdminTable({
    headers: ['Owner', 'Type', 'Available', 'Pending'],
    emptyMessage: 'No ledger accounts yet.',
    rows: accounts.map(a => [
      a.owner_name ? escapeHtml(a.owner_name) + (a.owner_email ? ' (' + escapeHtml(a.owner_email) + ')' : '') : (a.owner_type === 'platform' ? 'Platform' : a.owner_type === 'mpesa_suspense' ? 'M-Pesa Suspense' : '—'),
      escapeHtml(a.owner_type),
      `KES ${Number(a.available_balance).toLocaleString()}`,
      `KES ${Number(a.pending_balance).toLocaleString()}`,
    ]),
  });
  el.innerHTML = summaryHtml + tableHtml;
}

export async function adminRunLedgerReconcile() {
  const el = document.getElementById('ad-ledger-reconcile');
  if (el) el.innerHTML = '<div style="text-align:center;padding:20px;color:var(--stone);">Checking…</div>';
  try {
    const res = await fetch('/api/admin/ledger/reconcile', { headers: adAuthHeaders() });
    const data = await res.json();
    if (!res.ok) { if (el) el.innerHTML = `<div style="color:var(--d-red,#E63946);">${escapeHtml(data.error || 'Reconciliation failed')}</div>`; return; }
    if (!el) return;
    if (data.drifted_count === 0) {
      el.innerHTML = `<div style="color:var(--d-green,#2A9D8F);font-weight:600;">✓ All ${data.checked} accounts reconcile cleanly — no drift found.</div>`;
    } else {
      el.innerHTML = `<div style="color:var(--d-red,#E63946);font-weight:600;margin-bottom:8px;">⚠ ${data.drifted_count} of ${data.checked} accounts have drifted:</div>`
        + data.drifted.map(d => `<div style="font-size:12px;color:var(--stone);margin-bottom:4px;">Account #${d.account_id} (${escapeHtml(d.owner_type)}) — computed available KES ${d.computed.available.toLocaleString()} vs actual KES ${d.actual.available.toLocaleString()}, computed pending KES ${d.computed.pending.toLocaleString()} vs actual KES ${d.actual.pending.toLocaleString()}</div>`).join('');
    }
  } catch (err) {
    console.error(err);
    if (el) el.innerHTML = '<div style="color:var(--d-red,#E63946);">Unable to reach the server — check your connection.</div>';
  }
}
