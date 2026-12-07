// ── Admin dashboard — Users ─────────────────────────────────────────────────
// Extracted from src/js/pages/admin-dashboard.js (WI-33). See admin-ui.js's
// header comment for the extraction rationale shared by every admin-*.js
// section module.

import { escapeHtml } from './rendering.js';
import { showLoadError } from './ui-primitives.js';
import { adAuthHeaders, adminIsAuthError, adminShowAuthRequired, renderAdminListSummary, renderAdminTable } from './admin-ui.js';

export const USER_ROLES = ['buyer', 'agent', 'landlord', 'provider', 'host', 'admin'];
let ADMIN_USERS = [];
let ADMIN_USERS_TOTAL = 0;
const ADMIN_USERS_LIMIT = 20;
let ADMIN_USERS_OFFSET = 0;
let ADMIN_USERS_SEARCH = '';
let ADMIN_USERS_ROLE = '';
let ADMIN_USERS_SUSPENDED = '';
let adminUsersSearchTimer = null;
let ADMIN_USERS_SUMMARY = {};

export async function loadAdminUsers() {
  const listEl = document.getElementById('ad-users');
  if (listEl) listEl.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try {
    const qs = new URLSearchParams({
      limit: ADMIN_USERS_LIMIT, offset: ADMIN_USERS_OFFSET,
      ...(ADMIN_USERS_SEARCH ? { search: ADMIN_USERS_SEARCH } : {}),
      ...(ADMIN_USERS_ROLE ? { role: ADMIN_USERS_ROLE } : {}),
      ...(ADMIN_USERS_SUSPENDED ? { suspended: ADMIN_USERS_SUSPENDED } : {}),
    });
    const res = await fetch(`/api/admin/users?${qs}`, { headers: adAuthHeaders() });
    if (adminIsAuthError(res.status)) { adminShowAuthRequired('ad-users'); return; }
    if (!res.ok) { showLoadError(listEl, 'users', loadAdminUsers); return; }
    const data = await res.json();
    ADMIN_USERS = data.data || [];
    ADMIN_USERS_TOTAL = data.total || 0;
    ADMIN_USERS_SUMMARY = data.summary || {};
  } catch (err) {
    console.error('Failed to load users:', err);
    showLoadError(listEl, 'users', loadAdminUsers);
    return;
  }
  renderAdminUsers();
}

export function renderAdminUsers() {
  const el = document.getElementById('ad-users');
  const pageInfo = document.getElementById('ad-users-page-info');
  if (pageInfo) {
    const from = ADMIN_USERS_TOTAL === 0 ? 0 : ADMIN_USERS_OFFSET + 1;
    const to = Math.min(ADMIN_USERS_OFFSET + ADMIN_USERS_LIMIT, ADMIN_USERS_TOTAL);
    pageInfo.textContent = `${from}–${to} of ${ADMIN_USERS_TOTAL}`;
  }
  const prevBtn = document.getElementById('ad-users-prev');
  const nextBtn = document.getElementById('ad-users-next');
  if (prevBtn) prevBtn.disabled = ADMIN_USERS_OFFSET === 0;
  if (nextBtn) nextBtn.disabled = ADMIN_USERS_OFFSET + ADMIN_USERS_LIMIT >= ADMIN_USERS_TOTAL;
  if (!el) return;

  const s = ADMIN_USERS_SUMMARY;
  const summaryHtml = renderAdminListSummary({
    cards: [{ label: 'Matching users', value: ADMIN_USERS_TOTAL }],
    trend: s.trend, trendOpts: { title: 'Users joined, last 30 days', unitLabel: 'user' },
    breakdowns: [
      { data: s.role, title: 'By role', unitLabel: 'user' },
      { data: s.suspended, title: 'By status', unitLabel: 'user' },
    ],
  });

  const roleOptions = USER_ROLES.map(r => `<option value="${r}">${r}</option>`).join('');
  const tableHtml = renderAdminTable({
    headers: ['User', 'Contact', 'Joined', 'Role', 'Actions'],
    offset: ADMIN_USERS_OFFSET,
    emptyMessage: 'No users match this search/filter.',
    rows: ADMIN_USERS.map(u => {
      const subActive = u.subscription_status === 'active';
      return [
        `${escapeHtml(u.name)}${u.suspended ? ' <span style="background:#E63946;color:#fff;border-radius:10px;padding:1px 8px;font-size:10.5px;">SUSPENDED</span>' : ''}${u.role === 'landlord' && subActive ? ' <span style="background:#2A9D8F;color:#fff;border-radius:10px;padding:1px 8px;font-size:10.5px;">RENT PREMIUM</span>' : ''}`,
        `${escapeHtml(u.email)}${u.phone ? '<div style="font-size:11px;color:var(--stone);">' + escapeHtml(u.phone) + '</div>' : ''}`,
        `${new Date(u.created_at).toLocaleDateString('en-KE', { year: 'numeric', month: 'short', day: 'numeric' })}<div style="font-size:11px;color:var(--stone);">${escapeHtml(u.provider || 'local')}${u.verified ? ' · Verified' : ''}</div>`,
        `<select class="fi" style="font-size:12px;padding:6px 8px;" onchange="adminChangeUserRole(${u.id}, this.value)">${roleOptions.replace(`value="${u.role}"`, `value="${u.role}" selected`)}</select>`,
        `<div style="display:flex;gap:6px;flex-wrap:wrap;">${u.role === 'landlord' ? `<button class="btn ${subActive ? 'bg' : 'bp'}" style="font-size:12px;" onclick="adminToggleLandlordSubscription(${u.id}, ${!subActive})">${subActive ? 'Deactivate' : 'Activate'} Premium</button>` : ''}<button class="btn ${u.suspended ? 'bp' : 'bg'}" style="font-size:12px;" onclick="adminToggleUserSuspend(${u.id}, ${!u.suspended})">${u.suspended ? 'Reactivate' : 'Suspend'}</button></div>`,
      ];
    }),
  });
  el.innerHTML = summaryHtml + tableHtml;
}

export function adminUsersSearch(value) {
  clearTimeout(adminUsersSearchTimer);
  adminUsersSearchTimer = setTimeout(() => {
    ADMIN_USERS_SEARCH = value.trim();
    ADMIN_USERS_OFFSET = 0;
    loadAdminUsers();
  }, 300);
}

export function adminUsersFilterRole(value) {
  ADMIN_USERS_ROLE = value;
  ADMIN_USERS_OFFSET = 0;
  loadAdminUsers();
}

export function adminUsersFilterSuspended(value) {
  ADMIN_USERS_SUSPENDED = value;
  ADMIN_USERS_OFFSET = 0;
  loadAdminUsers();
}

export function adminUsersPage(direction) {
  ADMIN_USERS_OFFSET = Math.max(0, ADMIN_USERS_OFFSET + direction * ADMIN_USERS_LIMIT);
  loadAdminUsers();
}

export async function adminToggleUserSuspend(id, suspended) {
  if (suspended && !window.confirm('Suspend this account? They will be immediately signed out everywhere and unable to sign back in.')) return;
  try {
    const res = await fetch(`/api/admin/users/${id}/suspend`, {
      method: 'PATCH', headers: adAuthHeaders(), body: JSON.stringify({ suspended }),
    });
    const data = await res.json();
    if (!res.ok) { if (typeof window.T === 'function') window.T(data.error || 'Failed to update'); return; }
    if (typeof window.T === 'function') window.T(data.message);
    await loadAdminUsers();
  } catch (err) {
    console.error(err);
    if (typeof window.T === 'function') window.T('Unable to update — check your connection');
  }
}

export async function adminToggleLandlordSubscription(id, active) {
  try {
    const res = await fetch(`/api/admin/landlords/${id}/subscription`, {
      method: 'PATCH', headers: adAuthHeaders(), body: JSON.stringify({ active }),
    });
    const data = await res.json();
    if (!res.ok) { if (typeof window.T === 'function') window.T(data.error || 'Failed to update'); return; }
    if (typeof window.T === 'function') window.T(data.message);
    await loadAdminUsers();
  } catch (err) {
    console.error(err);
    if (typeof window.T === 'function') window.T('Unable to update — check your connection');
  }
}

export async function adminChangeUserRole(id, role) {
  try {
    const res = await fetch(`/api/admin/users/${id}/role`, {
      method: 'PATCH', headers: adAuthHeaders(), body: JSON.stringify({ role }),
    });
    const data = await res.json();
    if (!res.ok) { if (typeof window.T === 'function') window.T(data.error || 'Failed to update'); await loadAdminUsers(); return; }
    if (typeof window.T === 'function') window.T(data.message);
    await loadAdminUsers();
  } catch (err) {
    console.error(err);
    if (typeof window.T === 'function') window.T('Unable to update — check your connection');
    await loadAdminUsers();
  }
}
