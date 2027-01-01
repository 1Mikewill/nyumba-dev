// ── Admin dashboard — Service Provider verification ─────────────────────────
// Extracted from src/js/pages/admin-dashboard.js (WI-33). See admin-ui.js's
// header comment for the extraction rationale shared by every admin-*.js
// section module.

import { escapeHtml } from './rendering.js';
import { showLoadError } from './ui-primitives.js';
import { adAuthHeaders, adminIsAuthError, adminShowAuthRequired, renderAdminListSummary, renderAdminTable } from './admin-ui.js';
import { refreshAdminCounts } from './admin-counts.js';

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
    if (!res.ok) { showLoadError(listEl, 'service providers', loadAdminProviders); return; }
    const data = await res.json();
    ADMIN_PROVIDERS = data.data || [];
    ADMIN_PROVIDERS_TOTAL = data.total || 0;
    ADMIN_PROVIDERS_SUMMARY = data.summary || {};
  } catch (err) {
    console.error('Failed to load service providers:', err);
    showLoadError(listEl, 'service providers', loadAdminProviders);
    return;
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
        `${escapeHtml(p.name)}${p.verified ? ' <span style="background:var(--f-green,#2A9D8F);color:#fff;border-radius:10px;padding:1px 8px;font-size:10.5px;">VERIFIED</span>' : ''}`,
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

// ── Provider verification queue (document review) ───────────────────────────
// Real submission-and-review pipeline, mirroring admin-verifications.js's
// listing-ownership queue exactly (see that file's header comment). The
// directory + boolean toggle above stays as a manual override; this is now
// the primary path -- see server/routes/admin/providers.js's comment on
// GET /service-providers for the full reasoning.
let ADMIN_PROVIDER_VERIFICATIONS = [];
let ADMIN_PROVIDER_VERIFICATIONS_TOTAL = 0;
let ADMIN_PROVIDER_VERIFICATIONS_SUMMARY = {};
const ADMIN_PROVIDER_VERIFICATIONS_LIMIT = 20;
let ADMIN_PROVIDER_VERIFICATIONS_OFFSET = 0;
let ADMIN_PROVIDER_VERIFICATION_STATUS_FILTER = 'pending';

export async function loadAdminProviderVerifications(status) {
  if (status) { ADMIN_PROVIDER_VERIFICATION_STATUS_FILTER = status; ADMIN_PROVIDER_VERIFICATIONS_OFFSET = 0; }
  const listEl = document.getElementById('ad-provider-verifications');
  if (listEl) listEl.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try {
    const qs = new URLSearchParams({ status: ADMIN_PROVIDER_VERIFICATION_STATUS_FILTER, limit: ADMIN_PROVIDER_VERIFICATIONS_LIMIT, offset: ADMIN_PROVIDER_VERIFICATIONS_OFFSET });
    const res = await fetch(`/api/admin/provider-verifications?${qs}`, { headers: adAuthHeaders() });
    if (adminIsAuthError(res.status)) { adminShowAuthRequired('ad-provider-verifications'); return; }
    if (!res.ok) { showLoadError(listEl, 'provider verifications', loadAdminProviderVerifications); return; }
    const data = await res.json();
    ADMIN_PROVIDER_VERIFICATIONS = data.data || [];
    ADMIN_PROVIDER_VERIFICATIONS_TOTAL = data.total || 0;
    ADMIN_PROVIDER_VERIFICATIONS_SUMMARY = data.summary || {};
  } catch (err) {
    console.error('Failed to load provider verifications:', err);
    showLoadError(listEl, 'provider verifications', loadAdminProviderVerifications);
    return;
  }
  renderAdminProviderVerifications();
  refreshAdminCounts();
}
export function adminProviderVerificationsPage(direction) { ADMIN_PROVIDER_VERIFICATIONS_OFFSET = Math.max(0, ADMIN_PROVIDER_VERIFICATIONS_OFFSET + direction * ADMIN_PROVIDER_VERIFICATIONS_LIMIT); loadAdminProviderVerifications(); }

export function renderAdminProviderVerifications() {
  const el = document.getElementById('ad-provider-verifications');
  const pageInfo = document.getElementById('ad-provider-verifications-page-info');
  if (pageInfo) {
    const from = ADMIN_PROVIDER_VERIFICATIONS_TOTAL === 0 ? 0 : ADMIN_PROVIDER_VERIFICATIONS_OFFSET + 1;
    const to = Math.min(ADMIN_PROVIDER_VERIFICATIONS_OFFSET + ADMIN_PROVIDER_VERIFICATIONS_LIMIT, ADMIN_PROVIDER_VERIFICATIONS_TOTAL);
    pageInfo.textContent = `${from}–${to} of ${ADMIN_PROVIDER_VERIFICATIONS_TOTAL}`;
  }
  const prevBtn = document.getElementById('ad-provider-verifications-prev');
  const nextBtn = document.getElementById('ad-provider-verifications-next');
  if (prevBtn) prevBtn.disabled = ADMIN_PROVIDER_VERIFICATIONS_OFFSET === 0;
  if (nextBtn) nextBtn.disabled = ADMIN_PROVIDER_VERIFICATIONS_OFFSET + ADMIN_PROVIDER_VERIFICATIONS_LIMIT >= ADMIN_PROVIDER_VERIFICATIONS_TOTAL;
  if (!el) return;

  const s = ADMIN_PROVIDER_VERIFICATIONS_SUMMARY;
  const summaryHtml = renderAdminListSummary({
    cards: [{ label: `Matching submissions (${ADMIN_PROVIDER_VERIFICATION_STATUS_FILTER})`, value: ADMIN_PROVIDER_VERIFICATIONS_TOTAL }],
    trend: s.trend, trendOpts: { title: 'Verifications submitted, last 30 days', unitLabel: 'submission' },
    breakdowns: [{ data: s.status, title: 'By status (all submissions)', unitLabel: 'submission' }],
  });

  const tableHtml = renderAdminTable({
    headers: ['Provider', 'Contact', 'Document', 'Reason', 'Submitted', 'Actions'],
    offset: ADMIN_PROVIDER_VERIFICATIONS_OFFSET,
    emptyMessage: `No ${ADMIN_PROVIDER_VERIFICATION_STATUS_FILTER} verification submissions.`,
    rows: ADMIN_PROVIDER_VERIFICATIONS.map(v => [
      `<strong>${escapeHtml(v.provider_name)}</strong>${v.location ? '<div style="font-size:11px;color:var(--stone);">' + escapeHtml(v.location) + '</div>' : ''}`,
      `${escapeHtml(v.user_name)}<div style="font-size:11px;color:var(--stone);">${escapeHtml(v.user_email)}${v.provider_phone ? ', ' + escapeHtml(v.provider_phone) : ''}</div>`,
      adminProviderDocCell(v),
      v.status === 'rejected' && v.rejection_reason ? `<span style="color:var(--d-red,#E63946);">${escapeHtml(v.rejection_reason)}</span>` : '—',
      new Date(v.created_at).toLocaleDateString('en-KE', { year: 'numeric', month: 'short', day: 'numeric' }),
      `<div style="display:flex;gap:6px;flex-wrap:wrap;">
        ${ADMIN_PROVIDER_VERIFICATION_STATUS_FILTER !== 'verified' ? `<button class="btn bp" style="font-size:12px;" onclick="adminSetProviderVerificationStatus(${v.id},'verified')">Approve</button>` : ''}
        ${ADMIN_PROVIDER_VERIFICATION_STATUS_FILTER !== 'rejected' ? `<button class="btn bg" style="font-size:12px;" onclick="adminRejectProviderVerification(${v.id})">Reject</button>` : ''}
        ${ADMIN_PROVIDER_VERIFICATION_STATUS_FILTER !== 'pending' ? `<button class="btn bg" style="font-size:12px;" onclick="adminSetProviderVerificationStatus(${v.id},'pending')">Reset</button>` : ''}
      </div>`,
    ]),
  });
  el.innerHTML = summaryHtml + tableHtml;
}

// A provider needs two verified documents: an ID, and a trade permit or a
// certificate from an accredited institution. Each row is one of them; the
// cell says which, who issued a certificate, where the other document
// stands, and opens each file privately.
const ADMIN_PROVIDER_DOC_STATUS_WORD = { pending: 'waiting for review', verified: 'verified', rejected: 'not accepted' };
function adminProviderDocCell(v) {
  const slotWord = v.slot === 'identity' ? 'ID' : 'Trade permit or certificate';
  const files = (v.files || []).map(f => `<a href="#" onclick="adminOpenProviderVerificationFile(${Number(v.id)},${Number(f.index)});return false;" style="color:var(--gold);">${escapeHtml(f.filename)}</a>`).join(', ');
  const otherWord = v.slot === 'identity' ? 'Trade permit or certificate' : 'ID';
  const other = v.other_document
    ? `${otherWord}: ${ADMIN_PROVIDER_DOC_STATUS_WORD[v.other_document.status] || escapeHtml(v.other_document.status)}`
    : `${otherWord}: not uploaded yet`;
  return `<strong>${slotWord}</strong><div style="font-size:11.5px;">${escapeHtml(v.document_label || String(v.document_type).replace(/_/g, ' '))}${v.issuer ? ' from ' + escapeHtml(v.issuer) : ''}</div>`
    + `<div style="font-size:11px;">${files || '<span style="color:var(--stone);">No file</span>'}</div>`
    + `<div style="font-size:11px;color:var(--stone);">${other}</div>`;
}

export async function adminSetProviderVerificationStatus(id, status, reason) {
  try {
    const res = await fetch(`/api/admin/provider-verifications/${id}/status`, {
      method: 'PATCH', headers: adAuthHeaders(), body: JSON.stringify({ status, rejection_reason: reason }),
    });
    const data = await res.json();
    if (!res.ok) { if (typeof window.T === 'function') window.T(data.error || 'Failed to update'); return; }
    if (typeof window.T === 'function') window.T(data.message);
    await loadAdminProviderVerifications();
  } catch (err) {
    console.error(err);
    if (typeof window.T === 'function') window.T('Unable to update — check your connection');
  }
}

export function adminRejectProviderVerification(id) {
  const reason = window.prompt('Reason for rejection (shown to the provider):', '');
  if (reason === null) return;
  adminSetProviderVerificationStatus(id, 'rejected', reason);
}

export function adminSetProviderVerificationTab(status, el) {
  document.querySelectorAll('.ad-provider-verification-tab').forEach(t => {
    t.style.background = 'transparent';
    t.style.color = 'var(--stone)';
  });
  if (el) { el.style.background = 'var(--sur2)'; el.style.color = 'var(--text)'; }
  loadAdminProviderVerifications(status);
}

// Opens one file of a submission in a new tab (images and PDFs render inline).
export async function adminOpenProviderVerificationFile(id, index) {
  try {
    const res = await fetch(`/api/admin/provider-verifications/${Number(id)}/files/${Number(index)}`, { headers: adAuthHeaders() });
    if (!res.ok) { if (typeof window.T === 'function') window.T('Unable to open the document'); return; }
    const url = URL.createObjectURL(await res.blob());
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (err) {
    console.error(err);
    if (typeof window.T === 'function') window.T('Unable to open the document. Check your connection and try again.');
  }
}

// The file route sits behind requireAuth, so a bare <a href> can't carry the
// Authorization header -- fetch as a blob and hand the browser an object URL,
// same approach as admin-verifications.js's adminDownloadVerificationFile.
export async function adminDownloadProviderVerificationFile(id) {
  try {
    const res = await fetch(`/api/admin/provider-verifications/${id}/file`, { headers: adAuthHeaders() });
    if (!res.ok) { if (typeof window.T === 'function') window.T('Unable to download document'); return; }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const record = ADMIN_PROVIDER_VERIFICATIONS.find(v => v.id === id);
    a.href = url; a.download = record ? record.filename : 'document';
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
  } catch (err) {
    console.error(err);
    if (typeof window.T === 'function') window.T('Unable to download — check your connection');
  }
}
