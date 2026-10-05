// ── Profile photo reports (admin dashboard, "Profile Photos" section) ───────
// Photos go live without approval, so this queue is where reported photos get
// reviewed. An admin removes a photo that breaks the rules, which is a strike on
// the account, or dismisses the reports and leaves the photo up.

import { escapeHtml, avatarHtml } from './rendering.js';
import { T, crmAuthHeaders } from './ui-primitives.js';

const ROLE_LABEL = { agent: 'Agent', provider: 'Service provider' };

export async function loadAdminAvatarReports() {
  const el = document.getElementById('ad-avatars');
  if (!el) return;
  el.innerHTML = '<div style="color:var(--stone);font-size:13px;padding:20px 0;">Loading reported photos…</div>';
  try {
    const res = await fetch('/api/admin/avatar-reports', { headers: crmAuthHeaders() });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const rows = await res.json();
    const badge = document.getElementById('ad-avatar-report-count');
    if (badge) badge.textContent = rows.length;
    el.innerHTML = rows.length
      ? rows.map(renderRow).join('')
      : '<div style="color:var(--stone);font-size:13px;padding:20px 0;">No photos have been reported.</div>';
  } catch (err) {
    console.error('Failed to load photo reports:', err);
    el.innerHTML = '<div style="color:var(--stone);font-size:13px;padding:20px 0;">Unable to load reported photos right now.</div>';
  }
}

function renderRow(r) {
  const reportCount = Number(r.open_reports) || 0;
  const reasons = (r.reasons || []).slice(0, 3).map(x => '“' + escapeHtml(x) + '”').join(', ');
  const strikes = Number(r.avatar_removed_count) || 0;
  const status = r.avatar_blocked
    ? 'Uploads turned off'
    : (strikes ? `${strikes} earlier removal${strikes > 1 ? 's' : ''}` : 'No earlier removals');
  return `<div style="display:flex;gap:14px;align-items:flex-start;background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:14px;margin-bottom:10px;flex-wrap:wrap;">
    <div class="ldp-avatar" style="width:56px;height:56px;flex-shrink:0;overflow:hidden;">${avatarHtml(r.name, r.avatar_url)}</div>
    <div style="flex:1;min-width:200px;">
      <div style="font-weight:600;font-size:13.5px;">${escapeHtml(r.name)} <span style="font-weight:400;color:var(--stone);font-size:12px;">· ${escapeHtml(ROLE_LABEL[r.role] || r.role)}</span></div>
      <div style="font-size:12px;color:var(--stone);margin-top:3px;">${reportCount} open report${reportCount === 1 ? '' : 's'} · ${status}</div>
      ${reasons ? `<div style="font-size:12px;margin-top:6px;">Reasons: ${reasons}</div>` : ''}
    </div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;">
      <button class="btn bp" style="font-size:12px;" onclick="adminRemoveAvatar(${Number(r.user_id)})">Remove photo</button>
      <button class="btn bg" style="font-size:12px;" onclick="adminDismissAvatarReports(${Number(r.user_id)})">Dismiss reports</button>
    </div>
  </div>`;
}

async function act(path) {
  try {
    const res = await fetch(path, { method: 'POST', headers: crmAuthHeaders() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { T(data.error || 'Could not complete that action'); return null; }
    await loadAdminAvatarReports();
    return data;
  } catch (err) {
    console.error(err);
    T('Unable to complete that action — check your connection');
    return null;
  }
}

export async function adminRemoveAvatar(userId) {
  if (!confirm('Remove this profile photo? It counts as a strike on the account.')) return;
  const data = await act(`/api/admin/avatar-reports/${Number(userId)}/remove`);
  if (!data) return;
  T(data.upload_blocked ? 'Photo removed. Uploads are now turned off for this account.' : 'Photo removed');
}

export async function adminDismissAvatarReports(userId) {
  const data = await act(`/api/admin/avatar-reports/${Number(userId)}/dismiss`);
  if (data) T('Reports dismissed');
}

window.adminRemoveAvatar = adminRemoveAvatar;
window.adminDismissAvatarReports = adminDismissAvatarReports;
