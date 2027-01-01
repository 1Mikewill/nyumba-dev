// ── Service listings (admin dashboard, "Service Listings" section) ──────────
// The fixed-price services providers add from their dashboard ("Fix a
// leaking tap, KES 1,500 per job"). Each one waits here as Pending Review
// until an admin approves it (it goes live and customers can book it) or
// rejects it with a reason the provider sees. A service only goes live once
// its provider has a verified ID and a verified trade permit or accredited
// certificate (Service Providers section), so each row says whether that's
// done. The server queue (/api/admin/service-items) existed before this
// screen did, which is why providers' services used to sit unseen.
import { escapeHtml, safeAssetUrl } from './rendering.js';
import { refreshAdminCounts } from './admin-counts.js';
import { adAuthHeaders } from './admin-ui.js';

let SERVICE_ITEM_STATUS = 'pending';
const STATUS_LABEL = { pending: 'Waiting for review', live: 'Live', rejected: 'Rejected' };

export async function loadAdminServiceItems(status) {
  if (status) SERVICE_ITEM_STATUS = status;
  const el = document.getElementById('ad-service-items');
  if (!el) return;
  el.innerHTML = '<div style="color:var(--stone);font-size:13px;padding:20px 0;">Loading services…</div>';
  try {
    const res = await fetch(`/api/admin/service-items?status=${SERVICE_ITEM_STATUS}&limit=100`, { headers: adAuthHeaders() });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const { data, total } = await res.json();
    refreshAdminCounts();
    const tabs = ['pending', 'live', 'rejected'].map(s =>
      `<button class="btn ${s === SERVICE_ITEM_STATUS ? 'bp' : 'bg'}" style="font-size:12px;" onclick="loadAdminServiceItems('${s}')">${STATUS_LABEL[s]}</button>`).join('');
    el.innerHTML = `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px;">${tabs}</div>`
      + `<div style="font-size:12px;color:var(--stone);margin-bottom:10px;">${Number(total) || 0} ${Number(total) === 1 ? 'service' : 'services'}</div>`
      + (data.length
        ? data.map(renderServiceItemRow).join('')
        : `<div style="color:var(--stone);font-size:13px;padding:20px 0;">No ${STATUS_LABEL[SERVICE_ITEM_STATUS].toLowerCase()} services.</div>`);
  } catch (err) {
    console.error('Failed to load service listings:', err);
    el.innerHTML = '<div style="color:var(--stone);font-size:13px;padding:20px 0;">Unable to load service listings right now.</div>';
  }
}

export function renderServiceItemRow(r) {
  const id = Number(r.id);
  const photos = (Array.isArray(r.photos) ? r.photos : []).map(u => safeAssetUrl(u)).filter(Boolean).slice(0, 4);
  const docs = r.docs_complete
    ? '<span style="color:var(--d-green,#2A9D8F);font-weight:600;">✓ ID and permit verified</span>'
    : `<span style="color:var(--d-amber,#9C6B1F);font-weight:600;">Can’t go live yet: needs ${escapeHtml((r.docs_missing || []).join(' and '))}. Check Service Providers.</span>`;
  const actions = [];
  if (r.status !== 'live') actions.push(`<button class="btn bp" style="font-size:12px;"${r.docs_complete ? '' : ' disabled title="The provider’s documents aren’t verified yet"'} onclick="adminSetServiceItemStatus(${id},'live')">Approve</button>`);
  if (r.status !== 'rejected') actions.push(`<button class="btn bg" style="font-size:12px;" onclick="adminRejectServiceItem(${id})">Reject</button>`);
  if (r.status !== 'pending') actions.push(`<button class="btn bg" style="font-size:12px;" onclick="adminSetServiceItemStatus(${id},'pending')">Back to review</button>`);
  return `<div class="ad-svc-item" data-service-item-id="${id}" style="background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:14px;margin-bottom:10px;">
    <div style="font-weight:600;font-size:13.5px;">${escapeHtml(r.name)} · KES ${Number(r.price).toLocaleString()} / ${escapeHtml(r.rate_unit || 'job')}${r.capacity ? ` · up to ${Number(r.capacity)} people` : ''}</div>
    <div style="font-size:12px;color:var(--stone);margin-top:3px;">${escapeHtml(r.provider_name || 'Unknown provider')}${r.owner_email ? ' · ' + escapeHtml(r.owner_email) : ''}${r.owner_phone ? ' · ' + escapeHtml(r.owner_phone) : ''}</div>
    ${r.description ? `<div style="font-size:12.5px;margin-top:6px;">${escapeHtml(r.description)}</div>` : ''}
    ${photos.length ? `<div style="display:flex;gap:6px;margin-top:8px;">${photos.map(u => `<a href="${escapeHtml(u)}" target="_blank" rel="noopener noreferrer"><img alt="" src="${escapeHtml(u)}" style="width:64px;height:64px;object-fit:cover;border-radius:8px;"></a>`).join('')}</div>` : ''}
    ${r.review_note ? `<div style="font-size:12px;color:var(--stone);margin-top:6px;">Rejected because: ${escapeHtml(r.review_note)}</div>` : ''}
    <div style="font-size:12px;margin:8px 0 10px;">${docs}</div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;">${actions.join('')}</div>
  </div>`;
}

export async function adminSetServiceItemStatus(id, status, note) {
  try {
    const res = await fetch(`/api/admin/service-items/${Number(id)}/status`, {
      method: 'PATCH', headers: adAuthHeaders(), body: JSON.stringify({ status, note: note || '' }),
    });
    const data = await res.json().catch(() => ({}));
    if (typeof window.T === 'function') window.T(res.ok ? data.message : (data.error || 'Could not update the service'));
    await loadAdminServiceItems();
  } catch (err) {
    console.error(err);
    if (typeof window.T === 'function') window.T('Unable to update. Check your connection and try again.');
  }
}

export function adminRejectServiceItem(id) {
  const reason = window.prompt('Why is this service rejected? The provider sees this.', '');
  if (reason === null) return;
  if (!reason.trim()) { if (typeof window.T === 'function') window.T('Say why, so the provider can fix it.'); return; }
  adminSetServiceItemStatus(id, 'rejected', reason.trim());
}
