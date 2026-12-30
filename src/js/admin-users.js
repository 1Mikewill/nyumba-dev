// ── Admin dashboard — Users ─────────────────────────────────────────────────
// The chosen Users design ("Admin UI options"): summary tiles, search and role
// buttons, a user table (a short list on a phone), and a details panel (a
// sheet that slides up on a phone). Contact details stay hidden until an admin
// presses Show; the server records every look.
// Extracted from src/js/pages/admin-dashboard.js (WI-33). See admin-ui.js's
// header comment for the extraction rationale shared by every admin-*.js
// section module.

import { escapeHtml, safeAssetUrl } from './rendering.js';
import { showLoadError } from './ui-primitives.js';
import { adAuthHeaders, adminIsAuthError, adminShowAuthRequired, adminCan } from './admin-ui.js';
import { PERMISSION_GROUPS, PERMISSION_PRESETS } from '../../shared/permissions.js';
import { downloadCsv } from './download.js';

export const USER_ROLES = ['buyer', 'agent', 'landlord', 'provider', 'host', 'admin'];
// The role buttons, in the order of the design (then the two it doesn't show).
const ROLE_BUTTONS = [['', 'All'], ['agent', 'Agents'], ['landlord', 'Landlords'], ['provider', 'Providers'], ['buyer', 'Buyers'], ['host', 'Hosts'], ['admin', 'Admins']];
const ROLE_NAMES = { agent: 'Agents', buyer: 'Buyers', provider: 'Providers', landlord: 'Landlords', host: 'Hosts', admin: 'Admins' };
const ROLE_BAR = { agent: '#C8A84B', buyer: '#1D4E89', provider: '#5E8C61', landlord: '#B5654A', host: '#7B6AA3', admin: '#8A8070' };

let ADMIN_USERS = [];
let ADMIN_USERS_TOTAL = 0;
const ADMIN_USERS_LIMIT = 20;
let ADMIN_USERS_OFFSET = 0;
let ADMIN_USERS_SEARCH = '';
let ADMIN_USERS_ROLE = '';
let ADMIN_USERS_SUSPENDED = '';
let adminUsersSearchTimer = null;
let OVERALL = null;
let SELECTED = null;        // id of the user in the details panel
let DETAIL = null;          // { id, ... } from GET /users/:id for the selected user
let REVEALED = null;        // { id, email, phone } -- only ever one person at a time
let MENU_ID = null;         // id whose ⋯ menu is open

const toast = words => { if (typeof window.T === 'function') window.T(words); };
const number = n => Number(n || 0).toLocaleString('en-KE');
// The person's profile photo when they have one (verified agents and providers
// only, never a blocked one), otherwise their initials. A photo that fails to
// load turns back into the initials.
function avatarInner(u) {
  const src = safeAssetUrl(u.avatar_url);
  const text = initials(u.name);
  return src
    ? `<img src="${escapeHtml(src)}" alt="Profile photo of ${escapeHtml(u.name)}" loading="lazy" data-initials="${escapeHtml(text)}" onerror="this.replaceWith(document.createTextNode(this.dataset.initials))">`
    : escapeHtml(text);
}
const initials = name => String(name || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?';
const longDate = d => new Date(d).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' });
const shortDate = d => new Date(d).toLocaleDateString('en-KE', { day: 'numeric', month: 'short' });
const via = u => (u.provider === 'google' ? 'Google' : 'email');
const roleLabel = role => escapeHtml(String(role || '').replace(/_/g, ' '));
const byId = id => ADMIN_USERS.find(u => u.id === id);
const filtersQuery = () => new URLSearchParams({
  ...(ADMIN_USERS_SEARCH ? { search: ADMIN_USERS_SEARCH } : {}),
  ...(ADMIN_USERS_ROLE ? { role: ADMIN_USERS_ROLE } : {}),
  ...(ADMIN_USERS_SUSPENDED ? { suspended: ADMIN_USERS_SUSPENDED } : {}),
});

export async function loadAdminUsers() {
  const listEl = document.getElementById('ad-users');
  if (listEl) listEl.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try {
    const qs = filtersQuery();
    qs.set('limit', ADMIN_USERS_LIMIT); qs.set('offset', ADMIN_USERS_OFFSET);
    const res = await fetch(`/api/admin/users?${qs}`, { headers: adAuthHeaders() });
    if (adminIsAuthError(res.status)) { adminShowAuthRequired('ad-users'); return; }
    if (!res.ok) { showLoadError(listEl, 'users', loadAdminUsers); return; }
    const data = await res.json();
    ADMIN_USERS = data.data || [];
    ADMIN_USERS_TOTAL = data.total || 0;
    OVERALL = data.overall || null;
  } catch (err) {
    console.error('Failed to load users:', err);
    showLoadError(listEl, 'users', loadAdminUsers);
    return;
  }
  if (!byId(SELECTED)) { SELECTED = ADMIN_USERS[0]?.id ?? null; REVEALED = null; }
  DETAIL = null;
  renderAdminUsers();
  if (SELECTED) loadDetail(SELECTED);
}

async function loadDetail(id) {
  try {
    const res = await fetch(`/api/admin/users/${id}`, { headers: adAuthHeaders() });
    if (!res.ok) return;
    const detail = await res.json();
    if (id === SELECTED) { DETAIL = detail; renderPanel(); }
  } catch (err) { console.error('Failed to load user details:', err); }
}

// Opening the Users page starts clean: nothing revealed, no menu open.
export function adminUsersEntered() {
  REVEALED = null; MENU_ID = null;
  loadAdminUsers();
}

// ── Summary (C2) ─────────────────────────────────────────────────────────────
function summaryHtml() {
  const o = OVERALL;
  if (!o) return '';
  const trend = o.trend || [];
  const top = Math.max(...trend.map(d => d.count), 1);
  const bars = trend.map(d => `<span style="height:${Math.round((d.count / top) * 100)}%" title="${escapeHtml(shortDate(d.day))}: ${d.count} joined"></span>`).join('');
  const roles = Object.entries(o.byRole || {}).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  const roleTotal = roles.reduce((sum, [, n]) => sum + n, 0) || 1;
  const segments = roles.map(([role, n]) => `<span style="width:${(n / roleTotal) * 100}%;background:${ROLE_BAR[role] || '#8A8070'}"></span>`).join('');
  const words = roles.map(([role, n]) => `<span>${escapeHtml(ROLE_NAMES[role] || role)} <b>${number(n)}</b></span>`).join('');
  const waiting = o.agentsWaiting || 0;
  const review = `<button type="button" class="adu-link" onclick="adminOpenSection('${o.reviewSection || 'licences'}')">Review now</button>`;
  return '<div class="adu-tiles">'
    + `<div class="adu-tile adu-tile--total"><div><div class="adu-label">Total users</div><div class="adu-big" data-users="total">${number(o.total)}</div>`
    + `<div class="adu-up">+${number(o.joinedLast30Days)} in the last 30 days</div></div><div class="adu-bars" role="img" aria-label="People who joined per day, last 30 days">${bars}</div></div>`
    + `<div class="adu-tile adu-tile--roles"><div class="adu-label">By role</div><div class="adu-rolebar" role="img" aria-label="Users by role">${segments}</div><div class="adu-rolewords">${words}</div></div>`
    + '<div class="adu-tile adu-tile--attn"><div class="adu-label">Needs your attention</div>'
    + `<div class="adu-big" data-users="waiting">${number(waiting)}</div>`
    + `<div class="adu-note">${waiting === 1 ? 'agent waiting' : 'agents waiting'} for verification</div>${waiting > 0 ? review : ''}</div>`
    + '</div>'
    // The phone header: the same numbers, folded into one dark block.
    + `<div class="adu-mhead"><div><div class="adu-mtitle">Users</div><div class="adu-msub"><b>${number(o.total)}</b> people · <b class="adu-good">+${number(o.joinedLast30Days)}</b> this month</div></div>`
    + (waiting > 0 ? `<button type="button" class="adu-mpill" onclick="adminOpenSection('${o.reviewSection || 'licences'}')">${number(waiting)} ${waiting === 1 ? 'agent' : 'agents'}<br>to verify</button>` : '')
    + '</div>';
}

function roleButtonsHtml() {
  const counts = OVERALL?.byRole || {};
  return ROLE_BUTTONS.map(([value, label]) => {
    const n = value ? counts[value] || 0 : OVERALL?.total || 0;
    return `<button type="button" class="adu-chip${ADMIN_USERS_ROLE === value ? ' is-on' : ''}" aria-pressed="${ADMIN_USERS_ROLE === value}" onclick="adminUsersFilterRole('${value}')">${label}<span class="adu-chip-n"> ${number(n)}</span></button>`;
  }).join('');
}

// ── List (A4 table on a laptop, B4 short list on a phone) ───────────────────
function contactHtml(u) {
  if (REVEALED?.id === u.id) {
    return `<div class="adu-contact">${escapeHtml(REVEALED.email)}${REVEALED.phone ? '<br>' + escapeHtml(REVEALED.phone) : ''}</div>`;
  }
  return `<div class="adu-contact">${escapeHtml(u.email_masked)}${u.phone_masked ? '<br>' + escapeHtml(u.phone_masked) : ''}</div>`
    + (adminCan('users.contact') ? `<button type="button" class="adu-show" onclick="adminUserReveal(${u.id})">Show</button>` : '');
}

// Suspending or reactivating an admin is the owner's call alone.
function canFreeze(u) { return adminCan('users.manage') && (u.role !== 'admin' || !!OVERALL?.isOwner); }

function menuHtml(u) {
  const subActive = u.subscription_status === 'active';
  const items = [
    `<button type="button" role="menuitem" onclick="adminUserOpen(${u.id})">View details</button>`,
    u.role === 'agent' ? `<button type="button" role="menuitem" onclick="adminUserReview(${u.id})">Review agent</button>` : '',
    u.role === 'landlord' ? `<button type="button" role="menuitem" onclick="adminToggleLandlordSubscription(${u.id}, ${!subActive})">${subActive ? 'Deactivate' : 'Activate'} Premium</button>` : '',
    canFreeze(u) ? `<button type="button" role="menuitem" class="${u.suspended ? '' : 'is-danger'}" onclick="adminToggleUserSuspend(${u.id}, ${!u.suspended})">${u.suspended ? 'Reactivate' : 'Suspend'}</button>` : '',
  ].join('');
  return `<div class="adu-menu" role="menu">${items}</div>`;
}

function tableHtml() {
  const rows = ADMIN_USERS.map(u => {
    const subActive = u.subscription_status === 'active';
    return `<tr class="adu-tr${u.id === SELECTED ? ' is-selected' : ''}" onclick="adminUserOpen(${u.id})">`
      + `<td><div class="adu-who"><span class="adu-avatar">${avatarInner(u)}</span><span><span class="adu-name">${escapeHtml(u.name)}</span>`
      + `${u.suspended ? ' <span class="adu-flag adu-flag--stop">SUSPENDED</span>' : ''}${u.role === 'landlord' && subActive ? ' <span class="adu-flag adu-flag--good">RENT PREMIUM</span>' : ''}`
      + `<span class="adu-via">via ${via(u)}${u.verified ? ' · Verified' : ''}</span></span></div></td>`
      + `<td onclick="event.stopPropagation()"><div class="adu-contactcell">${contactHtml(u)}</div></td>`
      + `<td><span class="adu-role adu-role--${escapeHtml(u.role)}">${roleLabel(u.role)}</span></td>`
      + `<td class="adu-nowrap">${escapeHtml(longDate(u.created_at))}</td>`
      + `<td class="adu-actions-cell" onclick="event.stopPropagation()"><button type="button" class="adu-more" aria-label="Actions for ${escapeHtml(u.name)}" aria-haspopup="menu" aria-expanded="${MENU_ID === u.id}" onclick="adminUserMenu(${u.id})">⋯</button>${MENU_ID === u.id ? menuHtml(u) : ''}</td></tr>`;
  }).join('');
  return '<table class="adu-table"><thead><tr><th>User</th><th>Contact</th><th>Role</th><th>Joined</th><th><span class="adu-sr">Actions</span></th></tr></thead>'
    + `<tbody>${rows}</tbody></table>`;
}

function shortListHtml() {
  return '<div class="adu-rows">' + ADMIN_USERS.map(u => `<button type="button" class="adu-row" onclick="adminUserOpen(${u.id}, true)">`
    + `<span class="adu-avatar adu-avatar--row">${avatarInner(u)}</span>`
    + `<span class="adu-row-main"><span class="adu-row-top"><span class="adu-name">${escapeHtml(u.name)}${u.suspended ? ' <span class="adu-flag adu-flag--stop">SUSPENDED</span>' : ''}</span><span class="adu-via">${escapeHtml(shortDate(u.created_at))}</span></span>`
    + `<span class="adu-via">${roleLabel(u.role)} · ${escapeHtml(u.email_masked)}</span></span>`
    + '<span class="adu-chev" aria-hidden="true">›</span></button>').join('') + '</div>';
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
  // Only the owner sees the control that makes someone an admin.
  const inviteBtn = document.getElementById('adu-invite-btn');
  if (inviteBtn) inviteBtn.hidden = !OVERALL?.isOwner;
  const exportBtn = document.getElementById('adu-export-btn');
  if (exportBtn) exportBtn.hidden = !adminCan('users.contact');
  if (!OVERALL?.isOwner) { const f = document.getElementById('adu-invite'); if (f) f.hidden = true; }
  const summaryEl = document.getElementById('adu-summary');
  if (summaryEl) summaryEl.innerHTML = summaryHtml();
  const rolesEl = document.getElementById('adu-roles');
  if (rolesEl) rolesEl.innerHTML = roleButtonsHtml();
  if (!el) return;
  el.innerHTML = ADMIN_USERS.length
    ? tableHtml() + shortListHtml()
    : '<div style="text-align:center;padding:40px;color:var(--stone);">No users match this search/filter.</div>';
  renderPanel();
}

// ── What an admin may do (owner only) ───────────────────────────────────────
// The tick boxes, grouped by area, with three shortcuts that only tick boxes.
function permissionBoxes(scope, selected = []) {
  const on = new Set(selected);
  const presets = PERMISSION_PRESETS.map(p => `<button type="button" class="adu-chip" onclick="adminPermissionPreset('${scope}', '${p.id}')">${escapeHtml(p.label)}</button>`).join('');
  const groups = PERMISSION_GROUPS.map(g => `<fieldset class="adu-perm-group"><legend>${escapeHtml(g.label)}</legend>`
    + g.keys.map(k => `<label class="adu-perm"><input type="checkbox" name="${scope}" value="${k.key}"${on.has(k.key) ? ' checked' : ''}><span>${escapeHtml(k.label)}</span></label>`).join('')
    + '</fieldset>').join('');
  return `<div class="adu-perms" id="${scope}-box"><div class="adu-perm-presets"><span class="adu-fine">Quick start:</span>${presets}<button type="button" class="adu-chip" onclick="adminPermissionPreset('${scope}', 'none')">Clear</button></div>${groups}</div>`;
}
const ticked = scope => [...document.querySelectorAll(`input[name="${scope}"]:checked`)].map(i => i.value);

// Shown only to the owner, for another admin.
function permissionsPanel(u, d) {
  if (u.role !== 'admin' || !OVERALL?.isOwner || !d?.permissions || u.id === window.currentUser?.id) return '';
  return '<div class="adu-field"><label>What this admin may do</label>'
    + permissionBoxes('adu-perm', d.permissions)
    + `<button type="button" class="adu-primary" onclick="adminSavePermissions(${u.id})">Save</button></div>`;
}

export function adminPermissionPreset(scope, id) {
  const keys = id === 'none' ? [] : PERMISSION_PRESETS.find(p => p.id === id)?.keys || [];
  document.querySelectorAll(`input[name="${scope}"]`).forEach(box => { box.checked = keys.includes(box.value); });
}

export async function adminSavePermissions(id) {
  try {
    const res = await fetch(`/api/admin/users/${id}/permissions`, { method: 'PATCH', headers: adAuthHeaders(), body: JSON.stringify({ permissions: ticked('adu-perm') }) });
    const data = await res.json().catch(() => ({}));
    if (res.ok && DETAIL?.id === id) DETAIL.permissions = data.permissions;
    toast(res.ok ? 'Saved. It takes effect on their next click.' : (data.error || 'Could not save'));
  } catch { toast('Could not save. Check your connection.'); }
}

// ── Details panel (B5) ──────────────────────────────────────────────────────
function renderPanel() {
  const el = document.getElementById('adu-panel');
  if (!el) return;
  const u = byId(SELECTED);
  if (!u) { el.innerHTML = '<div class="adu-empty">Pick someone from the list to see their details.</div>'; return; }
  const d = DETAIL && DETAIL.id === u.id ? DETAIL : null;
  const subActive = u.subscription_status === 'active';
  const shown = REVEALED?.id === u.id;
  const contact = shown
    ? `<div class="adu-row2"><span>Email</span><span>${escapeHtml(REVEALED.email)}</span></div>`
      + `<div class="adu-row2"><span>Phone</span><span>${escapeHtml(REVEALED.phone || 'Not given')}</span></div>`
      + '<div class="adu-fine">Viewing contact details is logged in the audit log</div>'
    : `<div class="adu-hidden"><div class="adu-contact">${escapeHtml(u.email_masked)}${u.phone_masked ? '<br>' + escapeHtml(u.phone_masked) : ''}</div>`
      + (adminCan('users.contact') ? `<button type="button" class="adu-show" onclick="adminUserReveal(${u.id})">Show</button>` : '') + '</div>';
  const statusLabel = d ? d.status_label : '…';
  const statusName = u.role === 'agent' ? 'Agent status' : u.role === 'provider' ? 'Provider status' : 'Account status';
  // Only the owner can give or take away admin, so for everyone else the menu
  // has no "admin" option, and an admin's own role is shown but can't be changed.
  const isOwner = !!OVERALL?.isOwner;
  const roleOptions = USER_ROLES.filter(r => isOwner || r !== 'admin' || u.role === 'admin')
    .map(r => `<option value="${r}"${r === u.role ? ' selected' : ''}>${r}</option>`).join('');
  const roleLocked = !adminCan('users.manage') || (!isOwner && u.role === 'admin');
  const verify = u.role === 'agent'
    ? `<button type="button" class="adu-primary" ${d?.review ? `onclick="adminUserReview(${u.id})"` : 'disabled'} title="${d?.review ? '' : 'This agent has nothing waiting to be reviewed'}">Verify agent</button>`
    : '';
  const premium = u.role === 'landlord'
    ? `<button type="button" class="adu-secondary" onclick="adminToggleLandlordSubscription(${u.id}, ${!subActive})">${subActive ? 'Deactivate' : 'Activate'} Premium</button>` : '';
  el.innerHTML = '<div class="adu-grip" aria-hidden="true"></div>'
    + `<div class="adu-p-head"><span class="adu-avatar adu-avatar--big">${avatarInner(u)}</span>`
    + `<div class="adu-p-who"><div class="adu-p-name">${escapeHtml(u.name)}</div><div class="adu-fine">${roleLabel(u.role).replace(/^./, c => c.toUpperCase())} · joined ${escapeHtml(longDate(u.created_at))}</div></div>`
    + '<button type="button" class="adu-close" aria-label="Close" onclick="adminUserClose()">✕</button></div>'
    + `<div class="adu-contactbox">${contact}</div>`
    + '<div class="adu-stats">'
    + `<div><b data-users="listings">${d ? number(d.listings) : '…'}</b><span>Listings</span></div>`
    + `<div><b>${d ? number(d.claimed_requests) : '…'}</b><span>Claimed requests</span></div>`
    + `<div><b class="adu-status">${escapeHtml(statusLabel)}</b><span>${statusName}</span></div></div>`
    + `<div class="adu-field"><label for="adu-role-select">Role</label><select id="adu-role-select" class="adu-select"${roleLocked ? ' disabled' : ''} onchange="adminChangeUserRole(${u.id}, this.value)">${roleOptions}</select></div>`
    + permissionsPanel(u, d)
    + `<div class="adu-p-actions">${verify}${premium}${canFreeze(u) ? `<button type="button" class="${u.suspended ? 'adu-secondary' : 'adu-danger'}" onclick="adminToggleUserSuspend(${u.id}, ${!u.suspended})">${u.suspended ? 'Reactivate' : 'Suspend'}</button>` : ''}</div>`;
}

export function adminUserOpen(id, sheet = false) {
  MENU_ID = null;
  if (SELECTED !== id) { SELECTED = id; DETAIL = null; REVEALED = REVEALED?.id === id ? REVEALED : null; loadDetail(id); }
  // On a narrow screen the panel is a sheet that only appears when asked for.
  if (sheet || window.matchMedia('(max-width: 1100px)').matches) document.getElementById('adu-layout')?.classList.add('is-open');
  renderAdminUsers();
  document.querySelector('#adu-panel .adu-close')?.focus({ preventScroll: true });
}

export function adminUserClose() {
  document.getElementById('adu-layout')?.classList.remove('is-open');
}

export function adminUserMenu(id) {
  MENU_ID = MENU_ID === id ? null : id;
  renderAdminUsers();
}

export async function adminUserReveal(id) {
  try {
    const res = await fetch(`/api/admin/users/${id}/reveal`, { method: 'POST', headers: adAuthHeaders() });
    if (adminIsAuthError(res.status)) { toast('Sign in again to see contact details'); return; }
    const data = await res.json();
    if (!res.ok) { toast(data.error || 'Could not load contact details'); return; }
    SELECTED = id;
    REVEALED = { id, email: data.email, phone: data.phone };
    renderAdminUsers();
    if (!DETAIL || DETAIL.id !== id) loadDetail(id);
  } catch (err) {
    console.error(err);
    toast('Unable to load contact details — check your connection');
  }
}

// "Verify agent" / "Review agent": the licence or ID check this agent is waiting on.
export async function adminUserReview(id) {
  if (!DETAIL || DETAIL.id !== id) {
    try {
      const res = await fetch(`/api/admin/users/${id}`, { headers: adAuthHeaders() });
      DETAIL = res.ok ? await res.json() : null;
    } catch { DETAIL = null; }
  }
  if (DETAIL?.review) { adminUserClose(); window.adminOpenSection(DETAIL.review); }
  else toast('This agent has nothing waiting to be reviewed');
}

export function adminToggleInvite() {
  const form = document.getElementById('adu-invite');
  if (!form) return;
  form.hidden = !form.hidden;
  const perms = document.getElementById('adu-invite-perms');
  if (perms && !perms.innerHTML) perms.innerHTML = permissionBoxes('adu-invite-perm', []);
  if (!form.hidden) form.querySelector('input')?.focus();
}

export async function adminInviteAdmin(event) {
  event.preventDefault();
  const input = document.getElementById('adu-invite-email');
  const email = input?.value.trim();
  if (!email) return false;
  const permissions = ticked('adu-invite-perm');
  if (!window.confirm(permissions.length ? `Make ${email} an admin who may do the things you ticked?` : `Make ${email} an admin who can do nothing yet? You can tick what they may do afterwards.`)) return false;
  try {
    const res = await fetch('/api/admin/users/invite-admin', { method: 'POST', headers: adAuthHeaders(), body: JSON.stringify({ email, permissions }) });
    const data = await res.json();
    toast(res.ok ? data.message : (data.error || 'Could not give admin access'));
    if (res.ok) { input.value = ''; document.getElementById('adu-invite').hidden = true; await loadAdminUsers(); }
  } catch (err) {
    console.error(err);
    toast('Unable to invite — check your connection');
  }
  return false;
}

export async function adminExportUsers() {
  try {
    await downloadCsv(`/api/admin/users/export.csv?${filtersQuery()}`, 'omari-users.csv', adAuthHeaders());
  } catch (err) {
    console.error(err);
    toast('Unable to export — check your connection');
  }
}

// ── Search, filters, paging ─────────────────────────────────────────────────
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

// Close the ⋯ menu on a click elsewhere, and the sheet on Escape.
document.addEventListener('click', event => {
  if (MENU_ID !== null && !event.target.closest('.adu-actions-cell')) { MENU_ID = null; renderAdminUsers(); }
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  if (MENU_ID !== null) { MENU_ID = null; renderAdminUsers(); }
  adminUserClose();
});

// ── Changes ─────────────────────────────────────────────────────────────────
export async function adminToggleUserSuspend(id, suspended) {
  MENU_ID = null;
  if (suspended && !window.confirm('Suspend this account? They will be immediately signed out everywhere and unable to sign back in.')) return;
  try {
    const res = await fetch(`/api/admin/users/${id}/suspend`, {
      method: 'PATCH', headers: adAuthHeaders(), body: JSON.stringify({ suspended }),
    });
    const data = await res.json();
    if (!res.ok) { toast(data.error || 'Failed to update'); return; }
    toast(data.message);
    await loadAdminUsers();
  } catch (err) {
    console.error(err);
    toast('Unable to update — check your connection');
  }
}

export async function adminToggleLandlordSubscription(id, active) {
  MENU_ID = null;
  try {
    const res = await fetch(`/api/admin/landlords/${id}/subscription`, {
      method: 'PATCH', headers: adAuthHeaders(), body: JSON.stringify({ active }),
    });
    const data = await res.json();
    if (!res.ok) { toast(data.error || 'Failed to update'); return; }
    toast(data.message);
    await loadAdminUsers();
  } catch (err) {
    console.error(err);
    toast('Unable to update — check your connection');
  }
}

export async function adminChangeUserRole(id, role) {
  if (role === 'admin' && !window.confirm('Give this person full admin access to OMARI?')) { renderAdminUsers(); return; }
  try {
    const res = await fetch(`/api/admin/users/${id}/role`, {
      method: 'PATCH', headers: adAuthHeaders(), body: JSON.stringify({ role }),
    });
    const data = await res.json();
    if (!res.ok) { toast(data.error || 'Failed to update'); await loadAdminUsers(); return; }
    toast(data.message);
    await loadAdminUsers();
  } catch (err) {
    console.error(err);
    toast('Unable to update — check your connection');
    await loadAdminUsers();
  }
}
