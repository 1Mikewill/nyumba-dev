let ADMIN_LISTINGS = [];
let ADMIN_STATUS_FILTER = 'pending';

function adAuthHeaders() {
  const token = localStorage.getItem('nyumba_token');
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  return headers;
}

async function loadAdminListings(status) {
  ADMIN_STATUS_FILTER = status || ADMIN_STATUS_FILTER;
  const listEl = document.getElementById('ad-listings');
  if (listEl) listEl.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try {
    const res = await fetch(`/api/admin/listings?status=${ADMIN_STATUS_FILTER}`, { headers: adAuthHeaders() });
    ADMIN_LISTINGS = res.ok ? await res.json() : [];
  } catch (err) {
    console.error('Failed to load admin listings:', err);
    ADMIN_LISTINGS = [];
  }
  renderAdminListings();
  const badge = document.getElementById('ad-pending-count');
  if (badge && ADMIN_STATUS_FILTER === 'pending') badge.textContent = ADMIN_LISTINGS.length;
}

function renderAdminListings() {
  const el = document.getElementById('ad-listings');
  if (!el) return;
  if (!ADMIN_LISTINGS.length) {
    el.innerHTML = `<div style="text-align:center;padding:40px;color:var(--stone);">No ${ADMIN_STATUS_FILTER} listings.</div>`;
    return;
  }
  el.innerHTML = ADMIN_LISTINGS.map(l => `
    <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:18px;margin-bottom:12px;display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;">
      <div style="flex:1;min-width:220px;">
        <div style="font-size:14px;font-weight:600;">${l.title}</div>
        <div style="font-size:12px;color:var(--stone);margin-top:2px;">${l.type} · ${l.area || l.town}, ${l.county} · KES ${Number(l.price).toLocaleString()}</div>
        <div style="font-size:11.5px;color:var(--stone);margin-top:6px;">Submitted by <strong>${l.agent_name}</strong> (${l.agent_email}${l.agent_phone ? ', ' + l.agent_phone : ''})</div>
        <div style="font-size:11px;color:var(--stone);margin-top:2px;">${new Date(l.created_at).toLocaleDateString('en-KE', { year: 'numeric', month: 'short', day: 'numeric' })}</div>
      </div>
      <div style="display:flex;gap:8px;align-items:center;">
        ${ADMIN_STATUS_FILTER !== 'live' ? `<button class="btn bp" style="font-size:12px;" onclick="adminSetListingStatus(${l.id},'live')">Approve</button>` : ''}
        ${ADMIN_STATUS_FILTER !== 'rejected' ? `<button class="btn bg" style="font-size:12px;" onclick="adminSetListingStatus(${l.id},'rejected')">Reject</button>` : ''}
        ${ADMIN_STATUS_FILTER !== 'pending' ? `<button class="btn bg" style="font-size:12px;" onclick="adminSetListingStatus(${l.id},'pending')">Reset to Pending</button>` : ''}
      </div>
    </div>`).join('');
}

async function adminSetListingStatus(id, status) {
  try {
    const res = await fetch(`/api/admin/listings/${id}/status`, {
      method: 'PATCH', headers: adAuthHeaders(), body: JSON.stringify({ status }),
    });
    const data = await res.json();
    if (!res.ok) { if (typeof window.T === 'function') window.T(data.error || 'Failed to update'); return; }
    if (typeof window.T === 'function') window.T(data.message);
    await loadAdminListings();
  } catch (err) {
    console.error(err);
    if (typeof window.T === 'function') window.T('Unable to update — check your connection');
  }
}

function adminSetTab(status, el) {
  document.querySelectorAll('.ad-tab').forEach(t => {
    t.style.background = 'transparent';
    t.style.color = 'var(--stone)';
  });
  if (el) { el.style.background = 'var(--sur2)'; el.style.color = 'var(--dark)'; }
  loadAdminListings(status);
}

// Referenced from onclick="" attributes in the template below, which run in
// global scope -- must be exposed explicitly since this is a separate module.
window.adminSetTab = adminSetTab;
window.adminSetListingStatus = adminSetListingStatus;

export function renderAdminDashboardPage() {
  const root = document.getElementById('admin-dashboard');
  if (!root || root.dataset.rendered === '1') return;
  root.dataset.rendered = '1';
  root.innerHTML = `
    <div class="sec">
      <div style="margin-bottom:24px;">
        <div class="st" style="margin-bottom:4px;">Listing <span>Moderation</span></div>
        <div class="ssub">Review and approve properties submitted by agents and landlords before they go live.</div>
      </div>
      <div style="display:flex;gap:8px;margin-bottom:20px;">
        <div class="ad-tab ad-tab-active" style="cursor:pointer;padding:8px 16px;border-radius:8px;background:var(--sur2);font-size:13px;font-weight:600;" onclick="adminSetTab('pending', this)">
          Pending <span id="ad-pending-count" style="background:#E63946;color:#fff;border-radius:10px;padding:1px 8px;font-size:11px;margin-left:4px;">0</span>
        </div>
        <div class="ad-tab" style="cursor:pointer;padding:8px 16px;border-radius:8px;font-size:13px;font-weight:600;color:var(--stone);" onclick="adminSetTab('live', this)">Live</div>
        <div class="ad-tab" style="cursor:pointer;padding:8px 16px;border-radius:8px;font-size:13px;font-weight:600;color:var(--stone);" onclick="adminSetTab('rejected', this)">Rejected</div>
      </div>
      <div id="ad-listings"></div>
    </div>
  `;
  loadAdminListings('pending');
}
