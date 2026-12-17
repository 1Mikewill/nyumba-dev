// ── Reported videos (admin dashboard, "Videos" section) ─────────────────────
// Linked videos on stays and provider portfolios that a report hid, or that
// the weekly check hid because the account behind the link changed
// (server/videoTrust.js). Restore puts a video back; Remove keeps it off for
// good and tells its owner.
import { escapeHtml, safeAssetUrl } from './rendering.js';
import { refreshAdminCounts } from './admin-counts.js';
import { T, crmAuthHeaders } from './ui-primitives.js';

const PLATFORM = { youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook' };

export async function loadAdminVideoReports() {
  const el = document.getElementById('ad-videos');
  if (!el) return;
  el.innerHTML = '<div style="color:var(--stone);font-size:13px;padding:20px 0;">Loading reported videos…</div>';
  try {
    const res = await fetch('/api/admin/video-reports', { headers: crmAuthHeaders() });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const rows = await res.json();
    refreshAdminCounts();
    el.innerHTML = rows.length
      ? rows.map(renderVideoReportRow).join('')
      : '<div style="color:var(--stone);font-size:13px;padding:20px 0;">No videos are waiting for a check.</div>';
  } catch (err) {
    console.error('Failed to load video reports:', err);
    el.innerHTML = '<div style="color:var(--stone);font-size:13px;padding:20px 0;">Unable to load reported videos right now.</div>';
  }
}

export function renderVideoReportRow(r) {
  const href = safeAssetUrl(r.url);
  const reasons = (r.reports || []).slice(0, 4)
    .map(x => '<li>' + escapeHtml(x.reporter) + (x.reason ? ': “' + escapeHtml(x.reason) + '”' : '') + '</li>').join('');
  const where = r.kind === 'portfolio' ? 'Service provider portfolio' : 'Stay: ' + (r.where || '');
  return `<div style="background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:14px;margin-bottom:10px;">
    <div style="font-weight:600;font-size:13.5px;">${escapeHtml(PLATFORM[r.platform] || 'Video')}${r.caption ? ' · ' + escapeHtml(r.caption) : ''}</div>
    <div style="font-size:12px;color:var(--stone);margin-top:3px;">${escapeHtml(where)} · ${escapeHtml(r.owner ? r.owner.name + ' (' + r.owner.email + ')' : 'Unknown owner')}${r.author_name ? ' · Posted by ' + escapeHtml(r.author_name) : ''}</div>
    ${href ? `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer nofollow" style="font-size:12px;word-break:break-all;">${escapeHtml(href)}</a>` : ''}
    <ul style="font-size:12px;margin:8px 0 10px 18px;padding:0;">${reasons}</ul>
    <div style="display:flex;gap:8px;flex-wrap:wrap;">
      <button class="btn bp" style="font-size:12px;" onclick="adminVideoReport('${r.kind === 'portfolio' ? 'portfolio' : 'listing'}',${Number(r.video_id)},'remove')">Remove video</button>
      <button class="btn bg" style="font-size:12px;" onclick="adminVideoReport('${r.kind === 'portfolio' ? 'portfolio' : 'listing'}',${Number(r.video_id)},'restore')">Restore it</button>
    </div>
  </div>`;
}

export async function adminVideoReport(kind, id, action) {
  if (action === 'remove' && !confirm('Remove this video for good? Its owner is told.')) return;
  try {
    const res = await fetch(`/api/admin/video-reports/${kind}/${Number(id)}/${action}`, { method: 'POST', headers: crmAuthHeaders() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { T(data.error || 'Could not complete that action'); return; }
    T(action === 'remove' ? 'Video removed' : 'Video restored');
    await loadAdminVideoReports();
  } catch (err) {
    console.error(err);
    T('Unable to complete that action — check your connection');
  }
}
window.adminVideoReport = adminVideoReport;
