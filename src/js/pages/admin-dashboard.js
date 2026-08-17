import { escapeHtml } from '../rendering.js';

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
  el.innerHTML = ADMIN_LISTINGS.map(l => {
    l = {
      ...l,
      title: escapeHtml(l.title),
      type: escapeHtml(l.type),
      area: escapeHtml(l.area),
      town: escapeHtml(l.town),
      county: escapeHtml(l.county),
      agent_name: escapeHtml(l.agent_name),
      agent_email: escapeHtml(l.agent_email),
      agent_phone: escapeHtml(l.agent_phone),
    };
    return `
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
    </div>`;
  }).join('');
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

let ADMIN_LICENCES = [];
let ADMIN_LICENCE_STATUS_FILTER = 'pending';

async function loadAdminLicences(status) {
  ADMIN_LICENCE_STATUS_FILTER = status || ADMIN_LICENCE_STATUS_FILTER;
  const listEl = document.getElementById('ad-licences');
  if (listEl) listEl.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try {
    const res = await fetch(`/api/admin/agent-licences?status=${ADMIN_LICENCE_STATUS_FILTER}`, { headers: adAuthHeaders() });
    ADMIN_LICENCES = res.ok ? await res.json() : [];
  } catch (err) {
    console.error('Failed to load agent licences:', err);
    ADMIN_LICENCES = [];
  }
  renderAdminLicences();
  const badge = document.getElementById('ad-licence-pending-count');
  if (badge && ADMIN_LICENCE_STATUS_FILTER === 'pending') badge.textContent = ADMIN_LICENCES.length;
}

function renderAdminLicences() {
  const el = document.getElementById('ad-licences');
  if (!el) return;
  if (!ADMIN_LICENCES.length) {
    el.innerHTML = `<div style="text-align:center;padding:40px;color:var(--stone);">No ${ADMIN_LICENCE_STATUS_FILTER} licence submissions.</div>`;
    return;
  }
  const today = new Date();
  el.innerHTML = ADMIN_LICENCES.map(l => {
    l = {
      ...l,
      agent_name: escapeHtml(l.agent_name),
      agency_name: escapeHtml(l.agency_name),
      agent_email: escapeHtml(l.agent_email),
      agent_phone: escapeHtml(l.agent_phone),
      earb_number: escapeHtml(l.earb_number),
      rejection_reason: escapeHtml(l.rejection_reason),
    };
    const expired = l.expiry_date && new Date(l.expiry_date) < today;
    const lookupUrl = 'https://www.google.com/search?q=' + encodeURIComponent(`EARB Estate Agents Registration Board ${l.earb_number || ''}`);
    return `
    <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:18px;margin-bottom:12px;display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;">
      <div style="flex:1;min-width:240px;">
        <div style="font-size:14px;font-weight:600;">${l.agent_name}${l.agency_name ? ' · ' + l.agency_name : ''}</div>
        <div style="font-size:12px;color:var(--stone);margin-top:2px;">${l.agent_email}${l.agent_phone ? ', ' + l.agent_phone : ''}</div>
        <div style="font-size:12.5px;margin-top:8px;">EARB No: <strong>${l.earb_number || '—'}</strong></div>
        <div style="font-size:11.5px;color:${expired ? '#E63946' : 'var(--stone)'};margin-top:2px;">
          Issued ${l.issue_date ? new Date(l.issue_date).toLocaleDateString('en-KE', { year: 'numeric', month: 'short', day: 'numeric' }) : '—'}
          · Expires ${l.expiry_date ? new Date(l.expiry_date).toLocaleDateString('en-KE', { year: 'numeric', month: 'short', day: 'numeric' }) : '—'}
          ${expired ? ' · EXPIRED' : ''}
        </div>
        ${l.status === 'rejected' && l.rejection_reason ? `<div style="font-size:11.5px;color:#E63946;margin-top:4px;">Reason: ${l.rejection_reason}</div>` : ''}
        <div style="font-size:11px;color:var(--stone);margin-top:6px;">Submitted ${new Date(l.created_at).toLocaleDateString('en-KE', { year: 'numeric', month: 'short', day: 'numeric' })} · <a href="${lookupUrl}" target="_blank" rel="noopener" style="color:var(--gold);">Look up on EARB ↗</a></div>
      </div>
      <div style="display:flex;gap:8px;align-items:center;">
        ${ADMIN_LICENCE_STATUS_FILTER !== 'verified' ? `<button class="btn bp" style="font-size:12px;" onclick="adminSetLicenceStatus(${l.id},'verified')">Approve</button>` : ''}
        ${ADMIN_LICENCE_STATUS_FILTER !== 'rejected' ? `<button class="btn bg" style="font-size:12px;" onclick="adminRejectLicence(${l.id})">Reject</button>` : ''}
        ${ADMIN_LICENCE_STATUS_FILTER !== 'pending' ? `<button class="btn bg" style="font-size:12px;" onclick="adminSetLicenceStatus(${l.id},'pending')">Reset to Pending</button>` : ''}
      </div>
    </div>`;
  }).join('');
}

async function adminSetLicenceStatus(id, status, reason) {
  try {
    const res = await fetch(`/api/admin/agent-licences/${id}/status`, {
      method: 'PATCH', headers: adAuthHeaders(), body: JSON.stringify({ status, rejection_reason: reason }),
    });
    const data = await res.json();
    if (!res.ok) { if (typeof window.T === 'function') window.T(data.error || 'Failed to update'); return; }
    if (typeof window.T === 'function') window.T(data.message);
    await loadAdminLicences();
  } catch (err) {
    console.error(err);
    if (typeof window.T === 'function') window.T('Unable to update — check your connection');
  }
}

function adminRejectLicence(id) {
  const reason = window.prompt('Reason for rejection (shown to the agent):', '');
  if (reason === null) return;
  adminSetLicenceStatus(id, 'rejected', reason);
}

function adminSetLicenceTab(status, el) {
  document.querySelectorAll('.ad-licence-tab').forEach(t => {
    t.style.background = 'transparent';
    t.style.color = 'var(--stone)';
  });
  if (el) { el.style.background = 'var(--sur2)'; el.style.color = 'var(--dark)'; }
  loadAdminLicences(status);
}

function adminSetSection(section, el) {
  document.querySelectorAll('.ad-section-tab').forEach(t => {
    t.style.color = 'var(--stone)';
    t.style.borderBottomColor = 'transparent';
  });
  if (el) { el.style.color = 'var(--dark)'; el.style.borderBottomColor = 'var(--dark)'; }
  const listingsEl = document.getElementById('ad-section-listings');
  const licencesEl = document.getElementById('ad-section-licences');
  if (listingsEl) listingsEl.style.display = section === 'listings' ? '' : 'none';
  if (licencesEl) licencesEl.style.display = section === 'licences' ? '' : 'none';
}

// Referenced from onclick="" attributes in the template below, which run in
// global scope -- must be exposed explicitly since this is a separate module.
window.adminSetTab = adminSetTab;
window.adminSetListingStatus = adminSetListingStatus;
window.adminSetLicenceTab = adminSetLicenceTab;
window.adminSetLicenceStatus = adminSetLicenceStatus;
window.adminRejectLicence = adminRejectLicence;
window.adminSetSection = adminSetSection;

export function renderAdminDashboardPage() {
  const root = document.getElementById('admin-dashboard');
  if (!root || root.dataset.rendered === '1') return;
  root.dataset.rendered = '1';
  root.innerHTML = `
    <div class="sec">
      <div style="display:flex;gap:24px;margin-bottom:24px;border-bottom:1px solid var(--bdr);">
        <div class="ad-section-tab" style="cursor:pointer;padding:0 0 12px;font-size:15px;font-weight:700;color:var(--dark);border-bottom:2px solid var(--dark);" onclick="adminSetSection('listings', this)">Listings</div>
        <div class="ad-section-tab" style="cursor:pointer;padding:0 0 12px;font-size:15px;font-weight:700;color:var(--stone);border-bottom:2px solid transparent;" onclick="adminSetSection('licences', this)">
          Agent Licences <span id="ad-licence-pending-count" style="background:#E63946;color:#fff;border-radius:10px;padding:1px 8px;font-size:11px;margin-left:4px;">0</span>
        </div>
      </div>

      <div id="ad-section-listings">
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

      <div id="ad-section-licences" style="display:none">
        <div style="margin-bottom:24px;">
          <div class="st" style="margin-bottom:4px;">EARB Licence <span>Verification</span></div>
          <div class="ssub">Review agent-submitted EARB licence numbers. Approving here flips the agent's Verified badge on; rejecting requires a reason the agent will see.</div>
        </div>
        <div style="display:flex;gap:8px;margin-bottom:20px;">
          <div class="ad-licence-tab ad-tab-active" style="cursor:pointer;padding:8px 16px;border-radius:8px;background:var(--sur2);font-size:13px;font-weight:600;" onclick="adminSetLicenceTab('pending', this)">Pending</div>
          <div class="ad-licence-tab" style="cursor:pointer;padding:8px 16px;border-radius:8px;font-size:13px;font-weight:600;color:var(--stone);" onclick="adminSetLicenceTab('verified', this)">Verified</div>
          <div class="ad-licence-tab" style="cursor:pointer;padding:8px 16px;border-radius:8px;font-size:13px;font-weight:600;color:var(--stone);" onclick="adminSetLicenceTab('rejected', this)">Rejected</div>
        </div>
        <div id="ad-licences"></div>
      </div>
    </div>
  `;
  loadAdminListings('pending');
  loadAdminLicences('pending');
}
