import { escapeHtml } from '../rendering.js';

let ADMIN_LISTINGS = [];
let ADMIN_STATUS_FILTER = 'pending';

function adAuthHeaders() {
  const token = localStorage.getItem('omari_token');
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  return headers;
}

// A 401/403 (stale/expired token, session revoked mid-session, etc.) must
// not be shown as "no results" -- that reads as "this queue is genuinely
// empty" when the real problem is the request never even ran.
function adminIsAuthError(status) { return status === 401 || status === 403; }
function adminShowAuthRequired(elId) {
  const el = document.getElementById(elId);
  if (el) el.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Sign in with an admin account to view this page.</div>';
}

// ── Overview ─────────────────────────────────────────────────────────────
function fmtKES(n) { return 'KES ' + Number(n || 0).toLocaleString(); }

function statCard(label, value, sub) {
  return `
  <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:18px;">
    <div style="font-size:11.5px;color:var(--stone);text-transform:uppercase;letter-spacing:.04em;">${escapeHtml(label)}</div>
    <div style="font-size:24px;font-weight:700;margin-top:6px;">${escapeHtml(String(value))}</div>
    ${sub ? `<div style="font-size:11.5px;color:var(--stone);margin-top:4px;">${escapeHtml(sub)}</div>` : ''}
  </div>`;
}

// Shared hover tooltip for both charts below -- one floating element, moved
// and re-labeled per mark, matching interaction.md's "one tooltip" pattern.
// textContent, never innerHTML, for the label itself: it may carry a county
// name or a date that ultimately traces back to API data.
function adminChartTooltipShow(evt, text) {
  let tip = document.getElementById('ad-chart-tooltip');
  if (!tip) {
    tip = document.createElement('div');
    tip.id = 'ad-chart-tooltip';
    tip.style.cssText = 'position:fixed;pointer-events:none;background:var(--dark);color:#fff;font-size:11.5px;font-weight:600;padding:5px 9px;border-radius:6px;z-index:999;white-space:nowrap;transform:translate(-50%,-130%);';
    document.body.appendChild(tip);
  }
  tip.textContent = text;
  tip.style.left = evt.clientX + 'px';
  tip.style.top = evt.clientY + 'px';
  tip.style.display = 'block';
}
function adminChartTooltipHide() {
  const tip = document.getElementById('ad-chart-tooltip');
  if (tip) tip.style.display = 'none';
  const crosshair = document.getElementById('ad-trend-crosshair');
  if (crosshair) crosshair.style.opacity = '0';
}

const TREND_LINE_COLOR = '#A8882B'; // --gm, the app's own darker gold accent -- clears 3:1 on white (validated)
const TREND_AREA_FILL = 'rgba(200,168,75,0.10)'; // --gold at ~10% opacity, per the area-fill spec
const COUNTY_BAR_COLOR = '#2563EB'; // already used elsewhere in this app (status color) -- distinct hue from the trend chart

function renderBookingsTrendChart(trend) {
  const W = 660, H = 160, padL = 34, padR = 10, padT = 12, baseY = 132;
  const plotW = W - padL - padR;
  const counts = trend.map(d => d.count);
  const yMax = Math.max(...counts, 1);
  const niceMax = yMax <= 4 ? 4 : Math.ceil(yMax * 1.15);
  const step = trend.length > 1 ? plotW / (trend.length - 1) : 0;
  const xFor = i => padL + i * step;
  const yFor = c => baseY - (c / niceMax) * (baseY - padT);

  const points = trend.map((d, i) => [xFor(i), yFor(d.count)]);
  const linePath = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L${points[points.length - 1][0].toFixed(1)},${baseY} L${points[0][0].toFixed(1)},${baseY} Z`;

  const gridTicks = [0, Math.round(niceMax / 2), niceMax];
  const gridlines = gridTicks.map(t => {
    const y = yFor(t);
    return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="#e1e0d9" stroke-width="1"/>
      <text x="${padL - 6}" y="${(y + 3).toFixed(1)}" font-size="9.5" fill="var(--stone)" text-anchor="end">${t}</text>`;
  }).join('');

  const hitRects = trend.map((d, i) => {
    const x = xFor(i) - step / 2;
    const label = new Date(d.day + 'T00:00:00Z').toLocaleDateString('en-KE', { month: 'short', day: 'numeric' });
    return `<rect x="${x.toFixed(1)}" y="${padT}" width="${(step || plotW).toFixed(1)}" height="${(baseY - padT).toFixed(1)}" fill="transparent"
      onmouseenter="window.adminChartTooltipShow(event,'${label}: ${d.count} booking${d.count === 1 ? '' : 's'}');window.adminTrendCrosshair(${xFor(i).toFixed(1)})"
      onmousemove="window.adminChartTooltipShow(event,'${label}: ${d.count} booking${d.count === 1 ? '' : 's'}')"
      onmouseleave="window.adminChartTooltipHide()"/>`;
  }).join('');

  const last = points[points.length - 1];

  return `
  <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:18px;margin-bottom:14px;">
    <div style="font-size:13px;font-weight:700;margin-bottom:2px;">Bookings, last 30 days</div>
    <div style="font-size:11.5px;color:var(--stone);margin-bottom:10px;">${trend.reduce((a, d) => a + d.count, 0)} total &middot; hover a day for the exact count</div>
    <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block;" role="img" aria-label="Bookings created per day over the last 30 days">
      ${gridlines}
      <path d="${areaPath}" fill="${TREND_AREA_FILL}" stroke="none"/>
      <path d="${linePath}" fill="none" stroke="${TREND_LINE_COLOR}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
      <circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="4" fill="${TREND_LINE_COLOR}" stroke="var(--sur)" stroke-width="2"/>
      <line id="ad-trend-crosshair" x1="0" y1="${padT}" x2="0" y2="${baseY}" stroke="var(--stone)" stroke-width="1" opacity="0" style="transition:opacity .1s;"/>
      ${hitRects}
    </svg>
  </div>`;
}

function adminTrendCrosshair(x) {
  const line = document.getElementById('ad-trend-crosshair');
  if (!line) return;
  line.setAttribute('x1', x); line.setAttribute('x2', x);
  line.style.opacity = '1';
}

function renderListingsByCountyChart(payload) {
  const rows = payload.data || [];
  const total = payload.total || 0;
  if (!rows.length) {
    return `<div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:18px;margin-bottom:14px;color:var(--stone);font-size:12.5px;">No live listings yet -- county breakdown will appear once some go live.</div>`;
  }
  const max = Math.max(...rows.map(r => r.count));
  const bars = rows.map(r => {
    const pct = Math.max((r.count / max) * 100, 4); // floor so a count of 1 next to a large max stays visible/hoverable
    const safeCounty = escapeHtml(r.county || 'Unknown');
    return `
    <div style="display:flex;align-items:center;gap:10px;margin-bottom:7px;">
      <div style="width:100px;flex-shrink:0;font-size:11.5px;color:var(--stone);text-align:right;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${safeCounty}">${safeCounty}</div>
      <div style="flex:1;background:var(--sur2);border-radius:4px;height:18px;">
        <div style="width:${pct.toFixed(1)}%;height:18px;background:${COUNTY_BAR_COLOR};border-radius:0 4px 4px 0;transition:filter .1s;"
          onmouseenter="this.style.filter='brightness(1.12)';window.adminChartTooltipShow(event,'${safeCounty}: ${r.count} listing${r.count === 1 ? '' : 's'}')"
          onmousemove="window.adminChartTooltipShow(event,'${safeCounty}: ${r.count} listing${r.count === 1 ? '' : 's'}')"
          onmouseleave="this.style.filter='';window.adminChartTooltipHide()"></div>
      </div>
      <div style="width:28px;flex-shrink:0;font-size:11.5px;font-weight:600;">${r.count}</div>
    </div>`;
  }).join('');

  const moreCount = total - rows.length;
  return `
  <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:18px;margin-bottom:14px;">
    <div style="font-size:13px;font-weight:700;margin-bottom:2px;">Live listings by county</div>
    <div style="font-size:11.5px;color:var(--stone);margin-bottom:12px;">Top ${rows.length} of ${total} ${total === 1 ? 'county' : 'counties'} with a live listing</div>
    ${bars}
    ${moreCount > 0 ? `<div style="font-size:11px;color:var(--stone);margin-top:4px;">+ ${moreCount} more ${moreCount === 1 ? 'county' : 'counties'} not shown</div>` : ''}
  </div>`;
}

async function loadAdminOverview() {
  const el = document.getElementById('ad-overview');
  if (el) el.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try {
    const res = await fetch('/api/admin/overview', { headers: adAuthHeaders() });
    if (res.status === 401 || res.status === 403) {
      if (el) el.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Sign in with an admin account to view this page.</div>';
      return;
    }
    if (!res.ok) throw new Error('Failed to load overview');
    renderAdminOverview(await res.json());
  } catch (err) {
    console.error('Failed to load admin overview:', err);
    if (el) el.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Unable to load overview — check your connection.</div>';
  }
}

function renderAdminOverview(o) {
  const el = document.getElementById('ad-overview');
  if (!el) return;
  const byRole = Object.entries(o.users.byRole || {}).map(([r, n]) => `${r}: ${n}`).join(' · ');
  const listingStatus = Object.entries(o.listings.byStatus || {}).map(([s, n]) => `${s}: ${n}`).join(' · ') || 'none yet';
  const bookingStatus = Object.entries(o.bookings.byStatus || {}).map(([s, n]) => `${s}: ${n}`).join(' · ') || 'none yet';
  const mpesaStatus = Object.entries(o.mpesa.byStatus || {}).map(([s, n]) => `${s}: ${n}`).join(' · ') || 'none yet';
  const svcStatus = Object.entries(o.serviceBookings.byStatus || {}).map(([s, n]) => `${s}: ${n}`).join(' · ') || 'none yet';
  const pendingListings = o.listings.byStatus?.pending || 0;
  const pendingLicences = o.agentLicences.byStatus?.pending || 0;

  el.innerHTML = `
  <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:14px;margin-bottom:14px;">
    ${statCard('Total Users', o.users.total, byRole || 'no users yet')}
    ${statCard('Suspended Users', o.users.suspended)}
    ${statCard('Listings', Object.values(o.listings.byStatus || {}).reduce((a, b) => a + b, 0), listingStatus)}
    ${statCard('Pending Moderation', pendingListings + pendingLicences, `${pendingListings} listings · ${pendingLicences} licences`)}
    ${statCard('Bookings', Object.values(o.bookings.byStatus || {}).reduce((a, b) => a + b, 0), bookingStatus)}
    ${statCard('Paid Booking Revenue', fmtKES(o.bookings.paidRevenue))}
    ${statCard('M-Pesa Transactions', Object.values(o.mpesa.byStatus || {}).reduce((a, b) => a + b, 0), mpesaStatus)}
    ${statCard('M-Pesa Confirmed Revenue', fmtKES(o.mpesa.successAmount))}
    ${statCard('Service Bookings', Object.values(o.serviceBookings.byStatus || {}).reduce((a, b) => a + b, 0), svcStatus)}
    ${statCard('Service Providers', o.serviceProviders.total, `${o.serviceProviders.unverified} unverified`)}
  </div>
  <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:14px;align-items:start;">
    ${renderBookingsTrendChart(o.bookingsTrend || [])}
    ${renderListingsByCountyChart(o.listingsByCounty || { data: [], total: 0 })}
  </div>`;
}

async function loadAdminListings(status) {
  ADMIN_STATUS_FILTER = status || ADMIN_STATUS_FILTER;
  const listEl = document.getElementById('ad-listings');
  if (listEl) listEl.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try {
    const res = await fetch(`/api/admin/listings?status=${ADMIN_STATUS_FILTER}`, { headers: adAuthHeaders() });
    if (adminIsAuthError(res.status)) { adminShowAuthRequired('ad-listings'); return; }
    ADMIN_LISTINGS = res.ok ? await res.json() : [];
  } catch (err) {
    console.error('Failed to load admin listings:', err);
    ADMIN_LISTINGS = [];
  }
  renderAdminListings();
  const badge = document.getElementById('ad-pending-count');
  if (badge && ADMIN_STATUS_FILTER === 'pending') badge.textContent = ADMIN_LISTINGS.length;
}

// Fraud/plausibility signals (server/routes/admin.js, computed fresh per
// request, never persisted) -- rendered as a warning strip so an admin sees
// the concrete numbers before clicking Approve, not just a bare "suspicious".
function renderListingFlagsStrip(flags) {
  if (!flags) return '';
  const items = [];
  if (flags.price) {
    const p = flags.price;
    const word = p.direction === 'high' ? 'above' : 'below';
    items.push(`⚠️ Price is ${p.ratio}× the median of ${p.comparableCount} comparable listings in this county (${word} the typical range)`);
  }
  if (flags.duplicatePhotos) {
    const d = flags.duplicatePhotos;
    items.push(`⚠️ Shares ${d.sharedCount} photo(s) with "${escapeHtml(d.listingTitle)}" (listing #${d.listingId}, different agent)`);
  }
  if (flags.duplicateDescription) {
    const d = flags.duplicateDescription;
    items.push(`⚠️ Description is ${Math.round(d.similarity * 100)}% similar to "${escapeHtml(d.listingTitle)}" (listing #${d.listingId}, different agent)`);
  }
  if (!items.length) return '';
  return `<div style="background:rgba(230,126,34,.1);border:1px solid rgba(230,126,34,.3);border-radius:8px;padding:8px 12px;margin-top:8px;font-size:11.5px;color:#E67E22;display:flex;flex-direction:column;gap:3px;">${items.join('')}</div>`;
}

function renderAdminListings() {
  const el = document.getElementById('ad-listings');
  if (!el) return;
  if (!ADMIN_LISTINGS.length) {
    el.innerHTML = `<div style="text-align:center;padding:40px;color:var(--stone);">No ${ADMIN_STATUS_FILTER} listings.</div>`;
    return;
  }
  el.innerHTML = ADMIN_LISTINGS.map(l => {
    const flagsStrip = renderListingFlagsStrip(l.flags);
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
        ${flagsStrip}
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
    if (adminIsAuthError(res.status)) { adminShowAuthRequired('ad-licences'); return; }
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

let ADMIN_VERIFICATIONS = [];
let ADMIN_VERIFICATION_STATUS_FILTER = 'pending';

async function loadAdminVerifications(status) {
  ADMIN_VERIFICATION_STATUS_FILTER = status || ADMIN_VERIFICATION_STATUS_FILTER;
  const listEl = document.getElementById('ad-verifications');
  if (listEl) listEl.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try {
    const res = await fetch(`/api/admin/listing-verifications?status=${ADMIN_VERIFICATION_STATUS_FILTER}`, { headers: adAuthHeaders() });
    if (adminIsAuthError(res.status)) { adminShowAuthRequired('ad-verifications'); return; }
    ADMIN_VERIFICATIONS = res.ok ? await res.json() : [];
  } catch (err) {
    console.error('Failed to load listing verifications:', err);
    ADMIN_VERIFICATIONS = [];
  }
  renderAdminVerifications();
  const badge = document.getElementById('ad-verification-pending-count');
  if (badge && ADMIN_VERIFICATION_STATUS_FILTER === 'pending') badge.textContent = ADMIN_VERIFICATIONS.length;
}

function renderAdminVerifications() {
  const el = document.getElementById('ad-verifications');
  if (!el) return;
  if (!ADMIN_VERIFICATIONS.length) {
    el.innerHTML = `<div style="text-align:center;padding:40px;color:var(--stone);">No ${ADMIN_VERIFICATION_STATUS_FILTER} verification submissions.</div>`;
    return;
  }
  el.innerHTML = ADMIN_VERIFICATIONS.map(v => {
    v = {
      ...v,
      listing_title: escapeHtml(v.listing_title),
      county: escapeHtml(v.county),
      town: escapeHtml(v.town),
      agent_name: escapeHtml(v.agent_name),
      agent_email: escapeHtml(v.agent_email),
      agent_phone: escapeHtml(v.agent_phone),
      filename: escapeHtml(v.filename),
      document_type: escapeHtml(v.document_type),
      rejection_reason: escapeHtml(v.rejection_reason),
    };
    return `
    <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:18px;margin-bottom:12px;display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;">
      <div style="flex:1;min-width:240px;">
        <div style="font-size:14px;font-weight:600;">${v.listing_title}</div>
        <div style="font-size:12px;color:var(--stone);margin-top:2px;">${v.town}, ${v.county} · KES ${Number(v.price).toLocaleString()}</div>
        <div style="font-size:11.5px;color:var(--stone);margin-top:6px;">Submitted by <strong>${v.agent_name}</strong> (${v.agent_email}${v.agent_phone ? ', ' + v.agent_phone : ''})</div>
        <div style="font-size:12.5px;margin-top:8px;">Document: <strong>${v.document_type.replace(/_/g, ' ')}</strong> · <a href="#" onclick="adminDownloadVerificationFile(${v.id});return false;" style="color:var(--gold);">${v.filename} ↓</a></div>
        ${v.status === 'rejected' && v.rejection_reason ? `<div style="font-size:11.5px;color:#E63946;margin-top:4px;">Reason: ${v.rejection_reason}</div>` : ''}
        <div style="font-size:11px;color:var(--stone);margin-top:6px;">Submitted ${new Date(v.created_at).toLocaleDateString('en-KE', { year: 'numeric', month: 'short', day: 'numeric' })}</div>
      </div>
      <div style="display:flex;gap:8px;align-items:center;">
        ${ADMIN_VERIFICATION_STATUS_FILTER !== 'verified' ? `<button class="btn bp" style="font-size:12px;" onclick="adminSetVerificationStatus(${v.id},'verified')">Approve</button>` : ''}
        ${ADMIN_VERIFICATION_STATUS_FILTER !== 'rejected' ? `<button class="btn bg" style="font-size:12px;" onclick="adminRejectVerification(${v.id})">Reject</button>` : ''}
        ${ADMIN_VERIFICATION_STATUS_FILTER !== 'pending' ? `<button class="btn bg" style="font-size:12px;" onclick="adminSetVerificationStatus(${v.id},'pending')">Reset to Pending</button>` : ''}
      </div>
    </div>`;
  }).join('');
}

async function adminSetVerificationStatus(id, status, reason) {
  try {
    const res = await fetch(`/api/admin/listing-verifications/${id}/status`, {
      method: 'PATCH', headers: adAuthHeaders(), body: JSON.stringify({ status, rejection_reason: reason }),
    });
    const data = await res.json();
    if (!res.ok) { if (typeof window.T === 'function') window.T(data.error || 'Failed to update'); return; }
    if (typeof window.T === 'function') window.T(data.message);
    await loadAdminVerifications();
  } catch (err) {
    console.error(err);
    if (typeof window.T === 'function') window.T('Unable to update — check your connection');
  }
}

function adminRejectVerification(id) {
  const reason = window.prompt('Reason for rejection (shown to the submitter):', '');
  if (reason === null) return;
  adminSetVerificationStatus(id, 'rejected', reason);
}

function adminSetVerificationTab(status, el) {
  document.querySelectorAll('.ad-verification-tab').forEach(t => {
    t.style.background = 'transparent';
    t.style.color = 'var(--stone)';
  });
  if (el) { el.style.background = 'var(--sur2)'; el.style.color = 'var(--dark)'; }
  loadAdminVerifications(status);
}

// The file route sits behind requireAuth, so a bare <a href> can't carry the
// Authorization header -- fetch as a blob and hand the browser an object URL,
// same approach as the landlord portal's document downloads (ldpDownloadDocument).
async function adminDownloadVerificationFile(id) {
  try {
    const res = await fetch(`/api/admin/listing-verifications/${id}/file`, { headers: adAuthHeaders() });
    if (!res.ok) { if (typeof window.T === 'function') window.T('Unable to download document'); return; }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const record = ADMIN_VERIFICATIONS.find(v => v.id === id);
    a.href = url; a.download = record ? record.filename : 'document';
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
  } catch (err) {
    console.error(err);
    if (typeof window.T === 'function') window.T('Unable to download — check your connection');
  }
}

function adminSetSection(section, el) {
  document.querySelectorAll('.ad-section-tab').forEach(t => {
    t.style.color = 'var(--stone)';
    t.style.borderBottomColor = 'transparent';
  });
  if (el) { el.style.color = 'var(--dark)'; el.style.borderBottomColor = 'var(--dark)'; }
  const overviewEl = document.getElementById('ad-section-overview');
  const listingsEl = document.getElementById('ad-section-listings');
  const licencesEl = document.getElementById('ad-section-licences');
  const verificationsEl = document.getElementById('ad-section-verifications');
  const providersEl = document.getElementById('ad-section-providers');
  const bookingsEl = document.getElementById('ad-section-bookings');
  const mpesaEl = document.getElementById('ad-section-mpesa');
  const auditEl = document.getElementById('ad-section-audit');
  const usersEl = document.getElementById('ad-section-users');
  if (overviewEl) overviewEl.style.display = section === 'overview' ? '' : 'none';
  if (listingsEl) listingsEl.style.display = section === 'listings' ? '' : 'none';
  if (licencesEl) licencesEl.style.display = section === 'licences' ? '' : 'none';
  if (verificationsEl) verificationsEl.style.display = section === 'verifications' ? '' : 'none';
  if (providersEl) providersEl.style.display = section === 'providers' ? '' : 'none';
  if (bookingsEl) bookingsEl.style.display = section === 'bookings' ? '' : 'none';
  if (mpesaEl) mpesaEl.style.display = section === 'mpesa' ? '' : 'none';
  if (auditEl) auditEl.style.display = section === 'audit' ? '' : 'none';
  if (usersEl) usersEl.style.display = section === 'users' ? '' : 'none';
  if (section === 'overview') loadAdminOverview(); // cheap aggregate query -- always refresh on entry
  if (section === 'providers' && !providersEl.dataset.loaded) { providersEl.dataset.loaded = '1'; loadAdminProviders(); }
  if (section === 'bookings' && !bookingsEl.dataset.loaded) { bookingsEl.dataset.loaded = '1'; loadAdminBookings(); }
  if (section === 'mpesa' && !mpesaEl.dataset.loaded) { mpesaEl.dataset.loaded = '1'; loadAdminMpesa(); }
  if (section === 'audit' && !auditEl.dataset.loaded) { auditEl.dataset.loaded = '1'; loadAdminAudit(); }
  if (section === 'users' && !usersEl.dataset.loaded) { usersEl.dataset.loaded = '1'; loadAdminUsers(); }
}

// ── Service Providers ───────────────────────────────────────────────────
let ADMIN_PROVIDERS = [];
let ADMIN_PROVIDERS_TOTAL = 0;
const ADMIN_PROVIDERS_LIMIT = 20;
let ADMIN_PROVIDERS_OFFSET = 0;
let ADMIN_PROVIDERS_VERIFIED_FILTER = 'false'; // default to the review queue, not the whole directory
let adminProvidersSearchTimer = null;
let ADMIN_PROVIDERS_SEARCH = '';

async function loadAdminProviders() {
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
    const data = res.ok ? await res.json() : { data: [], total: 0 };
    ADMIN_PROVIDERS = data.data || [];
    ADMIN_PROVIDERS_TOTAL = data.total || 0;
  } catch (err) {
    console.error('Failed to load service providers:', err);
    ADMIN_PROVIDERS = []; ADMIN_PROVIDERS_TOTAL = 0;
  }
  renderAdminProviders();
}

function renderAdminProviders() {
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
  if (!ADMIN_PROVIDERS.length) {
    el.innerHTML = `<div style="text-align:center;padding:40px;color:var(--stone);">No providers match this search/filter.</div>`;
    return;
  }
  el.innerHTML = ADMIN_PROVIDERS.map(p => {
    const skills = (() => { try { return (Array.isArray(p.skills) ? p.skills : JSON.parse(p.skills || '[]')).map(escapeHtml).join(', '); } catch { return ''; } })();
    return `
    <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:18px;margin-bottom:12px;display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;">
      <div style="flex:1;min-width:220px;">
        <div style="font-size:14px;font-weight:600;">${escapeHtml(p.name)} ${p.verified ? '<span style="background:#2A9D8F;color:#fff;border-radius:10px;padding:1px 8px;font-size:10.5px;margin-left:4px;">VERIFIED</span>' : ''}</div>
        <div style="font-size:12px;color:var(--stone);margin-top:2px;">${escapeHtml(p.user_email)}${p.phone ? ' · ' + escapeHtml(p.phone) : ''}${p.location ? ' · ' + escapeHtml(p.location) : ''}</div>
        <div style="font-size:11.5px;color:var(--stone);margin-top:6px;">${skills || 'No skills listed'}</div>
        <div style="font-size:11px;color:var(--stone);margin-top:4px;">Applied ${new Date(p.created_at).toLocaleDateString('en-KE', { year: 'numeric', month: 'short', day: 'numeric' })} · ${Number(p.jobs_completed) || 0} jobs completed</div>
      </div>
      <div style="display:flex;gap:8px;align-items:center;">
        <button class="btn ${p.verified ? 'bg' : 'bp'}" style="font-size:12px;" onclick="adminToggleProviderVerified(${p.id}, ${!p.verified})">${p.verified ? 'Revoke Verification' : 'Verify'}</button>
      </div>
    </div>`;
  }).join('');
}

function adminProvidersSearch(value) {
  clearTimeout(adminProvidersSearchTimer);
  adminProvidersSearchTimer = setTimeout(() => {
    ADMIN_PROVIDERS_SEARCH = value.trim();
    ADMIN_PROVIDERS_OFFSET = 0;
    loadAdminProviders();
  }, 300);
}

function adminProvidersFilterVerified(value) {
  ADMIN_PROVIDERS_VERIFIED_FILTER = value;
  ADMIN_PROVIDERS_OFFSET = 0;
  loadAdminProviders();
}

function adminProvidersPage(direction) {
  ADMIN_PROVIDERS_OFFSET = Math.max(0, ADMIN_PROVIDERS_OFFSET + direction * ADMIN_PROVIDERS_LIMIT);
  loadAdminProviders();
}

async function adminToggleProviderVerified(id, verified) {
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

// ── Bookings (read-only oversight) ─────────────────────────────────────
let ADMIN_BOOKINGS = [];
let ADMIN_BOOKINGS_TOTAL = 0;
const ADMIN_BOOKINGS_LIMIT = 20;
let ADMIN_BOOKINGS_OFFSET = 0;
let ADMIN_BOOKINGS_STATUS = '';
let ADMIN_BOOKINGS_PAYMENT_STATUS = '';
let ADMIN_BOOKINGS_SEARCH = '';
let adminBookingsSearchTimer = null;

async function loadAdminBookings() {
  const listEl = document.getElementById('ad-bookings');
  if (listEl) listEl.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try {
    const qs = new URLSearchParams({
      limit: ADMIN_BOOKINGS_LIMIT, offset: ADMIN_BOOKINGS_OFFSET,
      ...(ADMIN_BOOKINGS_SEARCH ? { search: ADMIN_BOOKINGS_SEARCH } : {}),
      ...(ADMIN_BOOKINGS_STATUS ? { status: ADMIN_BOOKINGS_STATUS } : {}),
      ...(ADMIN_BOOKINGS_PAYMENT_STATUS ? { payment_status: ADMIN_BOOKINGS_PAYMENT_STATUS } : {}),
    });
    const res = await fetch(`/api/admin/bookings?${qs}`, { headers: adAuthHeaders() });
    if (adminIsAuthError(res.status)) { adminShowAuthRequired('ad-bookings'); return; }
    const data = res.ok ? await res.json() : { data: [], total: 0 };
    ADMIN_BOOKINGS = data.data || [];
    ADMIN_BOOKINGS_TOTAL = data.total || 0;
  } catch (err) {
    console.error('Failed to load bookings:', err);
    ADMIN_BOOKINGS = []; ADMIN_BOOKINGS_TOTAL = 0;
  }
  renderAdminBookings();
}

function renderAdminBookings() {
  const el = document.getElementById('ad-bookings');
  const pageInfo = document.getElementById('ad-bookings-page-info');
  if (pageInfo) {
    const from = ADMIN_BOOKINGS_TOTAL === 0 ? 0 : ADMIN_BOOKINGS_OFFSET + 1;
    const to = Math.min(ADMIN_BOOKINGS_OFFSET + ADMIN_BOOKINGS_LIMIT, ADMIN_BOOKINGS_TOTAL);
    pageInfo.textContent = `${from}–${to} of ${ADMIN_BOOKINGS_TOTAL}`;
  }
  const prevBtn = document.getElementById('ad-bookings-prev');
  const nextBtn = document.getElementById('ad-bookings-next');
  if (prevBtn) prevBtn.disabled = ADMIN_BOOKINGS_OFFSET === 0;
  if (nextBtn) nextBtn.disabled = ADMIN_BOOKINGS_OFFSET + ADMIN_BOOKINGS_LIMIT >= ADMIN_BOOKINGS_TOTAL;
  if (!el) return;
  if (!ADMIN_BOOKINGS.length) {
    el.innerHTML = `<div style="text-align:center;padding:40px;color:var(--stone);">No bookings match this search/filter.</div>`;
    return;
  }
  const payColor = { paid: '#2A9D8F', unpaid: '#C8A84B' };
  el.innerHTML = ADMIN_BOOKINGS.map(b => `
    <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:18px;margin-bottom:12px;display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;">
      <div style="flex:1;min-width:220px;">
        <div style="font-size:14px;font-weight:600;">${escapeHtml(b.reference)} <span style="font-weight:400;color:var(--stone);">· ${escapeHtml(b.type)} · ${escapeHtml(b.status)}</span></div>
        <div style="font-size:12px;color:var(--stone);margin-top:2px;">${escapeHtml(b.listing_title || 'Listing removed')}</div>
        <div style="font-size:11.5px;color:var(--stone);margin-top:6px;">${escapeHtml(b.user_name || 'Unknown')} (${escapeHtml(b.user_email || '—')})</div>
        <div style="font-size:11px;color:var(--stone);margin-top:4px;">${new Date(b.created_at).toLocaleDateString('en-KE', { year: 'numeric', month: 'short', day: 'numeric' })}${b.mpesa_ref ? ' · M-Pesa ref ' + escapeHtml(b.mpesa_ref) : ''}</div>
      </div>
      <div style="text-align:right;min-width:120px;flex-shrink:0;">
        <div style="font-size:14px;font-weight:700;">${fmtKES(b.total_amount)}</div>
        <div style="font-size:11.5px;font-weight:600;color:${payColor[b.payment_status] || 'var(--stone)'};margin-top:4px;">${escapeHtml(b.payment_status)}</div>
      </div>
    </div>`).join('');
}

function adminBookingsSearch(value) {
  clearTimeout(adminBookingsSearchTimer);
  adminBookingsSearchTimer = setTimeout(() => { ADMIN_BOOKINGS_SEARCH = value.trim(); ADMIN_BOOKINGS_OFFSET = 0; loadAdminBookings(); }, 300);
}
function adminBookingsFilterStatus(value) { ADMIN_BOOKINGS_STATUS = value; ADMIN_BOOKINGS_OFFSET = 0; loadAdminBookings(); }
function adminBookingsFilterPayment(value) { ADMIN_BOOKINGS_PAYMENT_STATUS = value; ADMIN_BOOKINGS_OFFSET = 0; loadAdminBookings(); }
function adminBookingsPage(direction) { ADMIN_BOOKINGS_OFFSET = Math.max(0, ADMIN_BOOKINGS_OFFSET + direction * ADMIN_BOOKINGS_LIMIT); loadAdminBookings(); }

// ── M-Pesa transactions (read-only oversight) ───────────────────────────
let ADMIN_MPESA = [];
let ADMIN_MPESA_TOTAL = 0;
const ADMIN_MPESA_LIMIT = 20;
let ADMIN_MPESA_OFFSET = 0;
let ADMIN_MPESA_STATUS = '';
let ADMIN_MPESA_SEARCH = '';
let adminMpesaSearchTimer = null;

async function loadAdminMpesa() {
  const listEl = document.getElementById('ad-mpesa');
  if (listEl) listEl.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try {
    const qs = new URLSearchParams({
      limit: ADMIN_MPESA_LIMIT, offset: ADMIN_MPESA_OFFSET,
      ...(ADMIN_MPESA_SEARCH ? { search: ADMIN_MPESA_SEARCH } : {}),
      ...(ADMIN_MPESA_STATUS ? { status: ADMIN_MPESA_STATUS } : {}),
    });
    const res = await fetch(`/api/admin/mpesa-transactions?${qs}`, { headers: adAuthHeaders() });
    if (adminIsAuthError(res.status)) { adminShowAuthRequired('ad-mpesa'); return; }
    const data = res.ok ? await res.json() : { data: [], total: 0 };
    ADMIN_MPESA = data.data || [];
    ADMIN_MPESA_TOTAL = data.total || 0;
  } catch (err) {
    console.error('Failed to load M-Pesa transactions:', err);
    ADMIN_MPESA = []; ADMIN_MPESA_TOTAL = 0;
  }
  renderAdminMpesa();
}

function renderAdminMpesa() {
  const el = document.getElementById('ad-mpesa');
  const pageInfo = document.getElementById('ad-mpesa-page-info');
  if (pageInfo) {
    const from = ADMIN_MPESA_TOTAL === 0 ? 0 : ADMIN_MPESA_OFFSET + 1;
    const to = Math.min(ADMIN_MPESA_OFFSET + ADMIN_MPESA_LIMIT, ADMIN_MPESA_TOTAL);
    pageInfo.textContent = `${from}–${to} of ${ADMIN_MPESA_TOTAL}`;
  }
  const prevBtn = document.getElementById('ad-mpesa-prev');
  const nextBtn = document.getElementById('ad-mpesa-next');
  if (prevBtn) prevBtn.disabled = ADMIN_MPESA_OFFSET === 0;
  if (nextBtn) nextBtn.disabled = ADMIN_MPESA_OFFSET + ADMIN_MPESA_LIMIT >= ADMIN_MPESA_TOTAL;
  if (!el) return;
  if (!ADMIN_MPESA.length) {
    el.innerHTML = `<div style="text-align:center;padding:40px;color:var(--stone);">No transactions match this search/filter.</div>`;
    return;
  }
  const statusColor = { success: '#2A9D8F', pending: '#C8A84B', failed: '#E63946' };
  el.innerHTML = ADMIN_MPESA.map(m => `
    <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:18px;margin-bottom:12px;display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;">
      <div style="flex:1;min-width:220px;">
        <div style="font-size:14px;font-weight:600;">${escapeHtml(m.phone)} <span style="font-weight:700;color:${statusColor[m.status] || 'var(--stone)'};">· ${escapeHtml(m.status)}</span></div>
        <div style="font-size:12px;color:var(--stone);margin-top:2px;">${escapeHtml(m.description || '')}${m.booking_reference ? ' · Booking ' + escapeHtml(m.booking_reference) : ''}</div>
        <div style="font-size:11.5px;color:var(--stone);margin-top:6px;">${m.mpesa_receipt ? 'Receipt: ' + escapeHtml(m.mpesa_receipt) : 'No receipt yet'}</div>
        <div style="font-size:11px;color:var(--stone);margin-top:4px;">${new Date(m.created_at).toLocaleString('en-KE', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</div>
      </div>
      <div style="text-align:right;min-width:120px;flex-shrink:0;">
        <div style="font-size:14px;font-weight:700;">${fmtKES(m.amount)}</div>
      </div>
    </div>`).join('');
}

function adminMpesaSearch(value) {
  clearTimeout(adminMpesaSearchTimer);
  adminMpesaSearchTimer = setTimeout(() => { ADMIN_MPESA_SEARCH = value.trim(); ADMIN_MPESA_OFFSET = 0; loadAdminMpesa(); }, 300);
}
function adminMpesaFilterStatus(value) { ADMIN_MPESA_STATUS = value; ADMIN_MPESA_OFFSET = 0; loadAdminMpesa(); }
function adminMpesaPage(direction) { ADMIN_MPESA_OFFSET = Math.max(0, ADMIN_MPESA_OFFSET + direction * ADMIN_MPESA_LIMIT); loadAdminMpesa(); }

// ── Audit Log (read-only) ────────────────────────────────────────────────
let ADMIN_AUDIT = [];
let ADMIN_AUDIT_TOTAL = 0;
const ADMIN_AUDIT_LIMIT = 25;
let ADMIN_AUDIT_OFFSET = 0;
let ADMIN_AUDIT_ACTION_FILTER = '';

const AUDIT_ACTION_LABELS = {
  'listing.status': 'Listing status changed',
  'agent_licence.status': 'Agent licence status changed',
  'service_provider.verify': 'Provider verification changed',
  'user.suspend': 'User suspension changed',
  'user.role': 'User role changed',
};

async function loadAdminAudit() {
  const listEl = document.getElementById('ad-audit');
  if (listEl) listEl.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try {
    const qs = new URLSearchParams({
      limit: ADMIN_AUDIT_LIMIT, offset: ADMIN_AUDIT_OFFSET,
      ...(ADMIN_AUDIT_ACTION_FILTER ? { action: ADMIN_AUDIT_ACTION_FILTER } : {}),
    });
    const res = await fetch(`/api/admin/audit-log?${qs}`, { headers: adAuthHeaders() });
    if (adminIsAuthError(res.status)) { adminShowAuthRequired('ad-audit'); return; }
    const data = res.ok ? await res.json() : { data: [], total: 0 };
    ADMIN_AUDIT = data.data || [];
    ADMIN_AUDIT_TOTAL = data.total || 0;
  } catch (err) {
    console.error('Failed to load audit log:', err);
    ADMIN_AUDIT = []; ADMIN_AUDIT_TOTAL = 0;
  }
  renderAdminAudit();
}

function renderAdminAudit() {
  const el = document.getElementById('ad-audit');
  const pageInfo = document.getElementById('ad-audit-page-info');
  if (pageInfo) {
    const from = ADMIN_AUDIT_TOTAL === 0 ? 0 : ADMIN_AUDIT_OFFSET + 1;
    const to = Math.min(ADMIN_AUDIT_OFFSET + ADMIN_AUDIT_LIMIT, ADMIN_AUDIT_TOTAL);
    pageInfo.textContent = `${from}–${to} of ${ADMIN_AUDIT_TOTAL}`;
  }
  const prevBtn = document.getElementById('ad-audit-prev');
  const nextBtn = document.getElementById('ad-audit-next');
  if (prevBtn) prevBtn.disabled = ADMIN_AUDIT_OFFSET === 0;
  if (nextBtn) nextBtn.disabled = ADMIN_AUDIT_OFFSET + ADMIN_AUDIT_LIMIT >= ADMIN_AUDIT_TOTAL;
  if (!el) return;
  if (!ADMIN_AUDIT.length) {
    el.innerHTML = `<div style="text-align:center;padding:40px;color:var(--stone);">No admin actions recorded yet.</div>`;
    return;
  }
  el.innerHTML = ADMIN_AUDIT.map(a => {
    // a.details arrives already parsed -- Postgres's json column type round-trips
    // through the pg driver and res.json() as a plain object, never a string.
    let details = '';
    if (a.details && typeof a.details === 'object') {
      details = Object.entries(a.details).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(', ');
    }
    return `
    <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:16px 18px;margin-bottom:10px;">
      <div style="font-size:13.5px;font-weight:600;">${escapeHtml(AUDIT_ACTION_LABELS[a.action] || a.action)}</div>
      <div style="font-size:12px;color:var(--stone);margin-top:2px;">${escapeHtml(a.admin_name || 'Unknown admin')} (${escapeHtml(a.admin_email || '—')}) · ${escapeHtml(a.target_type)} #${a.target_id}</div>
      ${details ? `<div style="font-size:11.5px;color:var(--stone);margin-top:4px;">${escapeHtml(details)}</div>` : ''}
      <div style="font-size:11px;color:var(--stone);margin-top:4px;">${new Date(a.created_at).toLocaleString('en-KE', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</div>
    </div>`;
  }).join('');
}

function adminAuditFilterAction(value) { ADMIN_AUDIT_ACTION_FILTER = value; ADMIN_AUDIT_OFFSET = 0; loadAdminAudit(); }
function adminAuditPage(direction) { ADMIN_AUDIT_OFFSET = Math.max(0, ADMIN_AUDIT_OFFSET + direction * ADMIN_AUDIT_LIMIT); loadAdminAudit(); }

// ── Users ────────────────────────────────────────────────────────────────
const USER_ROLES = ['buyer', 'agent', 'landlord', 'provider', 'admin'];
let ADMIN_USERS = [];
let ADMIN_USERS_TOTAL = 0;
const ADMIN_USERS_LIMIT = 20;
let ADMIN_USERS_OFFSET = 0;
let ADMIN_USERS_SEARCH = '';
let ADMIN_USERS_ROLE = '';
let ADMIN_USERS_SUSPENDED = '';
let adminUsersSearchTimer = null;

async function loadAdminUsers() {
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
    const data = res.ok ? await res.json() : { data: [], total: 0 };
    ADMIN_USERS = data.data || [];
    ADMIN_USERS_TOTAL = data.total || 0;
  } catch (err) {
    console.error('Failed to load users:', err);
    ADMIN_USERS = []; ADMIN_USERS_TOTAL = 0;
  }
  renderAdminUsers();
}

function renderAdminUsers() {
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
  if (!ADMIN_USERS.length) {
    el.innerHTML = `<div style="text-align:center;padding:40px;color:var(--stone);">No users match this search/filter.</div>`;
    return;
  }
  const roleOptions = USER_ROLES.map(r => `<option value="${r}">${r}</option>`).join('');
  el.innerHTML = ADMIN_USERS.map(u => {
    const name = escapeHtml(u.name);
    const email = escapeHtml(u.email);
    const phone = escapeHtml(u.phone || '');
    return `
    <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:18px;margin-bottom:12px;display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;align-items:center;">
      <div style="flex:1;min-width:220px;">
        <div style="font-size:14px;font-weight:600;">${name} ${u.suspended ? '<span style="background:#E63946;color:#fff;border-radius:10px;padding:1px 8px;font-size:10.5px;margin-left:4px;">SUSPENDED</span>' : ''}</div>
        <div style="font-size:12px;color:var(--stone);margin-top:2px;">${email}${phone ? ' · ' + phone : ''}</div>
        <div style="font-size:11px;color:var(--stone);margin-top:4px;">Joined ${new Date(u.created_at).toLocaleDateString('en-KE', { year: 'numeric', month: 'short', day: 'numeric' })} · ${escapeHtml(u.provider || 'local')}${u.verified ? ' · Verified' : ''}</div>
      </div>
      <div style="display:flex;gap:8px;align-items:center;">
        <select class="fi" style="font-size:12px;padding:6px 8px;" onchange="adminChangeUserRole(${u.id}, this.value)">${roleOptions.replace(`value="${u.role}"`, `value="${u.role}" selected`)}</select>
        <button class="btn ${u.suspended ? 'bp' : 'bg'}" style="font-size:12px;" onclick="adminToggleUserSuspend(${u.id}, ${!u.suspended})">${u.suspended ? 'Reactivate' : 'Suspend'}</button>
      </div>
    </div>`;
  }).join('');
}

function adminUsersSearch(value) {
  clearTimeout(adminUsersSearchTimer);
  adminUsersSearchTimer = setTimeout(() => {
    ADMIN_USERS_SEARCH = value.trim();
    ADMIN_USERS_OFFSET = 0;
    loadAdminUsers();
  }, 300);
}

function adminUsersFilterRole(value) {
  ADMIN_USERS_ROLE = value;
  ADMIN_USERS_OFFSET = 0;
  loadAdminUsers();
}

function adminUsersFilterSuspended(value) {
  ADMIN_USERS_SUSPENDED = value;
  ADMIN_USERS_OFFSET = 0;
  loadAdminUsers();
}

function adminUsersPage(direction) {
  ADMIN_USERS_OFFSET = Math.max(0, ADMIN_USERS_OFFSET + direction * ADMIN_USERS_LIMIT);
  loadAdminUsers();
}

async function adminToggleUserSuspend(id, suspended) {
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

async function adminChangeUserRole(id, role) {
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

// Referenced from onclick="" attributes in the template below, which run in
// global scope -- must be exposed explicitly since this is a separate module.
window.adminChartTooltipShow = adminChartTooltipShow;
window.adminChartTooltipHide = adminChartTooltipHide;
window.adminTrendCrosshair = adminTrendCrosshair;
window.adminSetTab = adminSetTab;
window.adminSetListingStatus = adminSetListingStatus;
window.adminSetLicenceTab = adminSetLicenceTab;
window.adminSetLicenceStatus = adminSetLicenceStatus;
window.adminRejectLicence = adminRejectLicence;
window.adminSetVerificationTab = adminSetVerificationTab;
window.adminSetVerificationStatus = adminSetVerificationStatus;
window.adminRejectVerification = adminRejectVerification;
window.adminDownloadVerificationFile = adminDownloadVerificationFile;
window.adminSetSection = adminSetSection;
window.adminAuditFilterAction = adminAuditFilterAction;
window.adminAuditPage = adminAuditPage;
window.adminBookingsSearch = adminBookingsSearch;
window.adminBookingsFilterStatus = adminBookingsFilterStatus;
window.adminBookingsFilterPayment = adminBookingsFilterPayment;
window.adminBookingsPage = adminBookingsPage;
window.adminMpesaSearch = adminMpesaSearch;
window.adminMpesaFilterStatus = adminMpesaFilterStatus;
window.adminMpesaPage = adminMpesaPage;
window.adminProvidersSearch = adminProvidersSearch;
window.adminProvidersFilterVerified = adminProvidersFilterVerified;
window.adminProvidersPage = adminProvidersPage;
window.adminToggleProviderVerified = adminToggleProviderVerified;
window.adminUsersSearch = adminUsersSearch;
window.adminUsersFilterRole = adminUsersFilterRole;
window.adminUsersFilterSuspended = adminUsersFilterSuspended;
window.adminUsersPage = adminUsersPage;
window.adminToggleUserSuspend = adminToggleUserSuspend;
window.adminChangeUserRole = adminChangeUserRole;

export function renderAdminDashboardPage() {
  const root = document.getElementById('admin-dashboard');
  if (!root || root.dataset.rendered === '1') return;
  root.dataset.rendered = '1';
  root.innerHTML = `
    <div class="sec">
      <div style="display:flex;gap:24px;margin-bottom:24px;border-bottom:1px solid var(--bdr);overflow-x:auto;overflow-y:hidden;-webkit-overflow-scrolling:touch;">
        <div class="ad-section-tab" style="cursor:pointer;padding:0 0 12px;font-size:15px;font-weight:700;color:var(--dark);border-bottom:2px solid var(--dark);white-space:nowrap;flex-shrink:0;" onclick="adminSetSection('overview', this)">Overview</div>
        <div class="ad-section-tab" style="cursor:pointer;padding:0 0 12px;font-size:15px;font-weight:700;color:var(--stone);border-bottom:2px solid transparent;white-space:nowrap;flex-shrink:0;" onclick="adminSetSection('listings', this)">Listings</div>
        <div class="ad-section-tab" style="cursor:pointer;padding:0 0 12px;font-size:15px;font-weight:700;color:var(--stone);border-bottom:2px solid transparent;white-space:nowrap;flex-shrink:0;" onclick="adminSetSection('licences', this)">
          Agent Licences <span id="ad-licence-pending-count" style="background:#E63946;color:#fff;border-radius:10px;padding:1px 8px;font-size:11px;margin-left:4px;">0</span>
        </div>
        <div class="ad-section-tab" style="cursor:pointer;padding:0 0 12px;font-size:15px;font-weight:700;color:var(--stone);border-bottom:2px solid transparent;white-space:nowrap;flex-shrink:0;" onclick="adminSetSection('verifications', this)">
          Listing Verifications <span id="ad-verification-pending-count" style="background:#E63946;color:#fff;border-radius:10px;padding:1px 8px;font-size:11px;margin-left:4px;">0</span>
        </div>
        <div class="ad-section-tab" style="cursor:pointer;padding:0 0 12px;font-size:15px;font-weight:700;color:var(--stone);border-bottom:2px solid transparent;white-space:nowrap;flex-shrink:0;" onclick="adminSetSection('providers', this)">Service Providers</div>
        <div class="ad-section-tab" style="cursor:pointer;padding:0 0 12px;font-size:15px;font-weight:700;color:var(--stone);border-bottom:2px solid transparent;white-space:nowrap;flex-shrink:0;" onclick="adminSetSection('bookings', this)">Bookings</div>
        <div class="ad-section-tab" style="cursor:pointer;padding:0 0 12px;font-size:15px;font-weight:700;color:var(--stone);border-bottom:2px solid transparent;white-space:nowrap;flex-shrink:0;" onclick="adminSetSection('mpesa', this)">Payments</div>
        <div class="ad-section-tab" style="cursor:pointer;padding:0 0 12px;font-size:15px;font-weight:700;color:var(--stone);border-bottom:2px solid transparent;white-space:nowrap;flex-shrink:0;" onclick="adminSetSection('users', this)">Users</div>
        <div class="ad-section-tab" style="cursor:pointer;padding:0 0 12px;font-size:15px;font-weight:700;color:var(--stone);border-bottom:2px solid transparent;white-space:nowrap;flex-shrink:0;" onclick="adminSetSection('audit', this)">Audit Log</div>
      </div>

      <div id="ad-section-overview">
        <div style="margin-bottom:24px;">
          <div class="st" style="margin-bottom:4px;">Platform <span>Overview</span></div>
          <div class="ssub">A live snapshot of users, listings, bookings, and payments across the platform.</div>
        </div>
        <div id="ad-overview"></div>
      </div>

      <div id="ad-section-listings" style="display:none">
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

      <div id="ad-section-verifications" style="display:none">
        <div style="margin-bottom:24px;">
          <div class="st" style="margin-bottom:4px;">Listing Ownership <span>Verification</span></div>
          <div class="ssub">Review title deeds and lease agreements submitted for a listing. Approving here flips the listing's real Verified badge on; rejecting requires a reason the submitter will see.</div>
        </div>
        <div style="display:flex;gap:8px;margin-bottom:20px;">
          <div class="ad-verification-tab ad-tab-active" style="cursor:pointer;padding:8px 16px;border-radius:8px;background:var(--sur2);font-size:13px;font-weight:600;" onclick="adminSetVerificationTab('pending', this)">Pending</div>
          <div class="ad-verification-tab" style="cursor:pointer;padding:8px 16px;border-radius:8px;font-size:13px;font-weight:600;color:var(--stone);" onclick="adminSetVerificationTab('verified', this)">Verified</div>
          <div class="ad-verification-tab" style="cursor:pointer;padding:8px 16px;border-radius:8px;font-size:13px;font-weight:600;color:var(--stone);" onclick="adminSetVerificationTab('rejected', this)">Rejected</div>
        </div>
        <div id="ad-verifications"></div>
      </div>

      <div id="ad-section-providers" style="display:none">
        <div style="margin-bottom:24px;">
          <div class="st" style="margin-bottom:4px;">Service Provider <span>Verification</span></div>
          <div class="ssub">Providers stay hidden from the public marketplace until verified here — this is the only way to turn that on.</div>
        </div>
        <div style="display:flex;gap:8px;margin-bottom:16px;flex-wrap:wrap;">
          <input class="fi" style="flex:1;min-width:200px;" type="text" placeholder="Search name, email, or location…" oninput="adminProvidersSearch(this.value)">
          <select class="fi" style="width:auto;" onchange="adminProvidersFilterVerified(this.value)">
            <option value="false" selected>Unverified only</option>
            <option value="true">Verified only</option>
            <option value="">All providers</option>
          </select>
        </div>
        <div id="ad-providers"></div>
        <div style="display:flex;justify-content:center;align-items:center;gap:16px;margin-top:16px;">
          <button class="btn bg" id="ad-providers-prev" style="font-size:12px;" onclick="adminProvidersPage(-1)">← Prev</button>
          <span id="ad-providers-page-info" style="font-size:12px;color:var(--stone);">0–0 of 0</span>
          <button class="btn bg" id="ad-providers-next" style="font-size:12px;" onclick="adminProvidersPage(1)">Next →</button>
        </div>
      </div>

      <div id="ad-section-bookings" style="display:none">
        <div style="margin-bottom:24px;">
          <div class="st" style="margin-bottom:4px;">Booking <span>Oversight</span></div>
          <div class="ssub">Read-only view across every user's bookings — status changes/payment overrides aren't done here.</div>
        </div>
        <div style="display:flex;gap:8px;margin-bottom:16px;flex-wrap:wrap;">
          <input class="fi" style="flex:1;min-width:200px;" type="text" placeholder="Search reference, buyer, or listing…" oninput="adminBookingsSearch(this.value)">
          <select class="fi" style="width:auto;" onchange="adminBookingsFilterStatus(this.value)">
            <option value="">All statuses</option>
            <option value="pending">Pending</option>
            <option value="confirmed">Confirmed</option>
            <option value="cancelled">Cancelled</option>
            <option value="completed">Completed</option>
          </select>
          <select class="fi" style="width:auto;" onchange="adminBookingsFilterPayment(this.value)">
            <option value="">All payments</option>
            <option value="paid">Paid</option>
            <option value="unpaid">Unpaid</option>
          </select>
        </div>
        <div id="ad-bookings"></div>
        <div style="display:flex;justify-content:center;align-items:center;gap:16px;margin-top:16px;">
          <button class="btn bg" id="ad-bookings-prev" style="font-size:12px;" onclick="adminBookingsPage(-1)">← Prev</button>
          <span id="ad-bookings-page-info" style="font-size:12px;color:var(--stone);">0–0 of 0</span>
          <button class="btn bg" id="ad-bookings-next" style="font-size:12px;" onclick="adminBookingsPage(1)">Next →</button>
        </div>
      </div>

      <div id="ad-section-mpesa" style="display:none">
        <div style="margin-bottom:24px;">
          <div class="st" style="margin-bottom:4px;">M-Pesa <span>Payments</span></div>
          <div class="ssub">Every STK push attempt and its resolution — useful for investigating a stuck or failed payment.</div>
        </div>
        <div style="display:flex;gap:8px;margin-bottom:16px;flex-wrap:wrap;">
          <input class="fi" style="flex:1;min-width:200px;" type="text" placeholder="Search phone, receipt, or checkout ID…" oninput="adminMpesaSearch(this.value)">
          <select class="fi" style="width:auto;" onchange="adminMpesaFilterStatus(this.value)">
            <option value="">All statuses</option>
            <option value="pending">Pending</option>
            <option value="success">Success</option>
            <option value="failed">Failed</option>
          </select>
        </div>
        <div id="ad-mpesa"></div>
        <div style="display:flex;justify-content:center;align-items:center;gap:16px;margin-top:16px;">
          <button class="btn bg" id="ad-mpesa-prev" style="font-size:12px;" onclick="adminMpesaPage(-1)">← Prev</button>
          <span id="ad-mpesa-page-info" style="font-size:12px;color:var(--stone);">0–0 of 0</span>
          <button class="btn bg" id="ad-mpesa-next" style="font-size:12px;" onclick="adminMpesaPage(1)">Next →</button>
        </div>
      </div>

      <div id="ad-section-users" style="display:none">
        <div style="margin-bottom:24px;">
          <div class="st" style="margin-bottom:4px;">User <span>Management</span></div>
          <div class="ssub">Search and manage every account on the platform — change roles or suspend access.</div>
        </div>
        <div style="display:flex;gap:8px;margin-bottom:16px;flex-wrap:wrap;">
          <input class="fi" style="flex:1;min-width:200px;" type="text" placeholder="Search name or email…" oninput="adminUsersSearch(this.value)">
          <select class="fi" style="width:auto;" onchange="adminUsersFilterRole(this.value)">
            <option value="">All roles</option>
            <option value="buyer">Buyer</option>
            <option value="agent">Agent</option>
            <option value="landlord">Landlord</option>
            <option value="provider">Provider</option>
            <option value="admin">Admin</option>
          </select>
          <select class="fi" style="width:auto;" onchange="adminUsersFilterSuspended(this.value)">
            <option value="">All accounts</option>
            <option value="false">Active only</option>
            <option value="true">Suspended only</option>
          </select>
        </div>
        <div id="ad-users"></div>
        <div style="display:flex;justify-content:center;align-items:center;gap:16px;margin-top:16px;">
          <button class="btn bg" id="ad-users-prev" style="font-size:12px;" onclick="adminUsersPage(-1)">← Prev</button>
          <span id="ad-users-page-info" style="font-size:12px;color:var(--stone);">0–0 of 0</span>
          <button class="btn bg" id="ad-users-next" style="font-size:12px;" onclick="adminUsersPage(1)">Next →</button>
        </div>
      </div>

      <div id="ad-section-audit" style="display:none">
        <div style="margin-bottom:24px;">
          <div class="st" style="margin-bottom:4px;">Audit <span>Log</span></div>
          <div class="ssub">Every moderation action taken through this dashboard, and which admin took it.</div>
        </div>
        <div style="display:flex;gap:8px;margin-bottom:16px;flex-wrap:wrap;">
          <select class="fi" style="width:auto;" onchange="adminAuditFilterAction(this.value)">
            <option value="">All actions</option>
            <option value="listing.status">Listing status changed</option>
            <option value="agent_licence.status">Agent licence status changed</option>
            <option value="service_provider.verify">Provider verification changed</option>
            <option value="user.suspend">User suspension changed</option>
            <option value="user.role">User role changed</option>
          </select>
        </div>
        <div id="ad-audit"></div>
        <div style="display:flex;justify-content:center;align-items:center;gap:16px;margin-top:16px;">
          <button class="btn bg" id="ad-audit-prev" style="font-size:12px;" onclick="adminAuditPage(-1)">← Prev</button>
          <span id="ad-audit-page-info" style="font-size:12px;color:var(--stone);">0–0 of 0</span>
          <button class="btn bg" id="ad-audit-next" style="font-size:12px;" onclick="adminAuditPage(1)">Next →</button>
        </div>
      </div>
    </div>
  `;
  loadAdminOverview();
  loadAdminListings('pending');
  loadAdminLicences('pending');
  loadAdminVerifications('pending');
}
