import { escapeHtml } from '../rendering.js';

let ADMIN_LISTINGS = [];
let ADMIN_LISTINGS_TOTAL = 0;
let ADMIN_LISTINGS_SUMMARY = {};
const ADMIN_LISTINGS_LIMIT = 20;
let ADMIN_LISTINGS_OFFSET = 0;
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
  // A TouchEvent has no clientX/clientY of its own -- the position lives on
  // its first touch point instead.
  const point = evt.touches && evt.touches[0] ? evt.touches[0] : evt;
  tip.textContent = text;
  tip.style.left = point.clientX + 'px';
  tip.style.top = point.clientY + 'px';
  tip.style.display = 'block';
}

// Touch has no hover/mouseleave, so tapping a mark shows the tooltip once
// and this auto-hides it shortly after -- otherwise it would linger on
// screen with nothing to dismiss it until the next tap elsewhere.
let _adminTooltipTouchTimer = null;
function adminChartTooltipTouch(evt, text, crosshairId, crosshairX) {
  adminChartTooltipShow(evt, text);
  if (crosshairId) window.adminTrendCrosshair(crosshairId, crosshairX);
  clearTimeout(_adminTooltipTouchTimer);
  _adminTooltipTouchTimer = setTimeout(adminChartTooltipHide, 2000);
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

function adminTrendCrosshair(id, x) {
  const line = document.getElementById(id);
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
          onmouseleave="this.style.filter='';window.adminChartTooltipHide()"
          ontouchstart="window.adminChartTooltipTouch(event,'${safeCounty}: ${r.count} listing${r.count === 1 ? '' : 's'}')"></div>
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

// ── Shared list-view components (table, summary strip, charts) ─────────────
// Every admin list tab (Bookings, Payments, Users, Payouts, Commissions,
// Listings, Agent Licences, Listing Verifications, Service Providers, Audit
// Log, Ledger) follows the same shape now: a summary strip, an optional
// trend/breakdown chart pair, then a real numbered <table> instead of a
// stack of cards -- built once here rather than 11 near-duplicate times.
let adminChartInstanceCounter = 0;

// A reusable line chart for any admin list's summary.trend array (used by
// Overview's own bookings trend, and every list tab's summary block below).
// idSuffix must be unique per chart
// instance -- every list tab's container stays in the DOM (just hidden) once
// rendered, so a literal shared id would collide across tabs.
function renderTrendChart(trend, { title, unitLabel = 'item', color = TREND_LINE_COLOR, fill = TREND_AREA_FILL } = {}) {
  if (!trend || !trend.length) return '';
  const idSuffix = 'c' + (adminChartInstanceCounter++);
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

  const crosshairId = 'ad-trend-crosshair-' + idSuffix;
  const hitRects = trend.map((d, i) => {
    const x = xFor(i) - step / 2;
    const label = new Date(d.day + 'T00:00:00Z').toLocaleDateString('en-KE', { month: 'short', day: 'numeric' });
    const tip = `${label}: ${d.count} ${unitLabel}${d.count === 1 ? '' : 's'}`;
    return `<rect x="${x.toFixed(1)}" y="${padT}" width="${(step || plotW).toFixed(1)}" height="${(baseY - padT).toFixed(1)}" fill="transparent"
      onmouseenter="window.adminChartTooltipShow(event,'${tip}');window.adminTrendCrosshair('${crosshairId}',${xFor(i).toFixed(1)})"
      onmousemove="window.adminChartTooltipShow(event,'${tip}')"
      onmouseleave="window.adminChartTooltipHide()"
      ontouchstart="window.adminChartTooltipTouch(event,'${tip}','${crosshairId}',${xFor(i).toFixed(1)})"/>`;
  }).join('');

  const last = points[points.length - 1];
  const total = trend.reduce((a, d) => a + d.count, 0);

  return `
  <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:18px;">
    <div style="font-size:13px;font-weight:700;margin-bottom:2px;">${escapeHtml(title)}</div>
    <div style="font-size:11.5px;color:var(--stone);margin-bottom:10px;">${total} total, last 30 days &middot; tap or hover a day for the exact count</div>
    <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block;" role="img" aria-label="${escapeHtml(title)}">
      ${gridlines}
      <path d="${areaPath}" fill="${fill}" stroke="none"/>
      <path d="${linePath}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
      <circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="4" fill="${color}" stroke="var(--sur)" stroke-width="2"/>
      <line id="${crosshairId}" x1="0" y1="${padT}" x2="0" y2="${baseY}" stroke="var(--stone)" stroke-width="1" opacity="0" style="transition:opacity .1s;"/>
      ${hitRects}
    </svg>
  </div>`;
}

// A default label/color palette so callers rarely need to supply their own --
// falls back to a stable, deterministic color for any status not listed.
const ADMIN_STATUS_PALETTE = {
  pending: '#C8A84B', pending_approval: '#C8A84B', confirmed: '#2563EB', processing: '#2563EB',
  live: '#2A9D8F', verified: '#2A9D8F', paid: '#2A9D8F', success: '#2A9D8F', completed: '#2A9D8F', active: '#2A9D8F', posted: '#2A9D8F', true: '#2A9D8F',
  rejected: '#E63946', cancelled: '#E63946', failed: '#E63946', unpaid: '#9C6B1F', overdue: '#E63946', suspended: '#E63946', reversed: '#8B8880', false: '#8B8880', lapsed: '#8B8880', none: '#8B8880',
};
function adminColorFor(key) { return ADMIN_STATUS_PALETTE[key] || '#7C7264'; }
function adminLabelFor(key) { return key === 'true' ? 'Yes' : key === 'false' ? 'No' : key === 'none' ? 'None' : String(key).replace(/_/g, ' '); }

// Generalizes renderListingsByCountyChart's horizontal-bar pattern into a
// reusable status/category breakdown for any admin list's summary object
// (summary.status, summary.role, summary.action, etc.).
function renderBreakdownChart(breakdown, { title, unitLabel = 'item' } = {}) {
  const entries = Object.entries(breakdown || {}).sort((a, b) => b[1] - a[1]);
  if (!entries.length) {
    return `<div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:18px;color:var(--stone);font-size:12.5px;">${escapeHtml(title)}: no data yet.</div>`;
  }
  const max = Math.max(...entries.map(([, n]) => n));
  const bars = entries.map(([key, n]) => {
    const pct = Math.max((n / max) * 100, 4);
    const label = escapeHtml(adminLabelFor(key));
    const color = adminColorFor(key);
    const tip = `${label}: ${n} ${unitLabel}${n === 1 ? '' : 's'}`;
    return `
    <div style="display:flex;align-items:center;gap:10px;margin-bottom:7px;">
      <div style="width:100px;flex-shrink:0;font-size:11.5px;color:var(--stone);text-align:right;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-transform:capitalize;" title="${label}">${label}</div>
      <div style="flex:1;background:var(--sur2);border-radius:4px;height:18px;">
        <div style="width:${pct.toFixed(1)}%;height:18px;background:${color};border-radius:0 4px 4px 0;transition:filter .1s;"
          onmouseenter="this.style.filter='brightness(1.12)';window.adminChartTooltipShow(event,'${tip}')"
          onmousemove="window.adminChartTooltipShow(event,'${tip}')"
          onmouseleave="this.style.filter='';window.adminChartTooltipHide()"
          ontouchstart="window.adminChartTooltipTouch(event,'${tip}')"></div>
      </div>
      <div style="width:32px;flex-shrink:0;font-size:11.5px;font-weight:600;">${n}</div>
    </div>`;
  }).join('');
  return `
  <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:18px;">
    <div style="font-size:13px;font-weight:700;margin-bottom:12px;">${escapeHtml(title)}</div>
    ${bars}
  </div>`;
}

// Renders the standard summary+analytics block every list tab shares: a stat
// strip (count cards, from `cards`) followed by an optional trend chart and
// one or more breakdown charts, side by side. Any of the three sections is
// silently omitted if the caller has nothing to show for it (e.g. a queue
// with no meaningful revenue figure).
function renderAdminListSummary({ cards = [], trend = null, trendOpts = {}, breakdowns = [] } = {}) {
  const cardsHtml = cards.length
    ? `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:14px;margin-bottom:14px;">${cards.map(c => statCard(c.label, c.value, c.sub)).join('')}</div>`
    : '';
  const chartPanels = [];
  if (trend && trend.some(d => d.count > 0)) chartPanels.push(renderTrendChart(trend, trendOpts));
  breakdowns.forEach(b => chartPanels.push(renderBreakdownChart(b.data, { title: b.title, unitLabel: b.unitLabel })));
  const chartsHtml = chartPanels.length
    ? `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:14px;align-items:start;margin-bottom:16px;">${chartPanels.join('')}</div>`
    : '';
  return cardsHtml + chartsHtml;
}

// A real numbered <table> (using the existing Landlord Portal table style,
// .ldp-table, for visual consistency rather than inventing a second table
// look) instead of a stack of cards -- `offset` lets the "#" column number
// correctly across pages, not restart at 1 on every page. `rows` is an array
// of already-built arrays of cell HTML strings, one per column in `headers`.
function renderAdminTable({ headers, rows, offset = 0, emptyMessage = 'No records match this search/filter.' }) {
  if (!rows.length) {
    return `<div style="text-align:center;padding:40px;color:var(--stone);">${escapeHtml(emptyMessage)}</div>`;
  }
  const headHtml = `<th style="width:44px;">#</th>` + headers.map(h => `<th>${escapeHtml(h)}</th>`).join('');
  const bodyHtml = rows.map((cells, i) => `<tr><td style="color:var(--stone);">${offset + i + 1}</td>${cells.map(c => `<td>${c}</td>`).join('')}</tr>`).join('');
  return `<div class="hscroll-fade" style="overflow-x:auto;"><table class="ldp-table"><thead><tr>${headHtml}</tr></thead><tbody>${bodyHtml}</tbody></table></div>`;
}

// Shared "Prev/Next of Total" pager, used under every table -- identical
// markup already hand-duplicated per tab; centralized here instead.
function renderAdminPager({ idPrefix, offset, limit, total }) {
  const from = total === 0 ? 0 : offset + 1;
  const to = Math.min(offset + limit, total);
  return `<div style="display:flex;justify-content:center;align-items:center;gap:16px;margin-top:16px;">
    <button class="btn bg" id="${idPrefix}-prev" style="font-size:12px;" onclick="${idPrefix}Page(-1)" ${offset === 0 ? 'disabled' : ''}>← Prev</button>
    <span style="font-size:12px;color:var(--stone);">${from}–${to} of ${total}</span>
    <button class="btn bg" id="${idPrefix}-next" style="font-size:12px;" onclick="${idPrefix}Page(1)" ${offset + limit >= total ? 'disabled' : ''}>Next →</button>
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
    ${renderTrendChart(o.bookingsTrend || [], { title: 'Bookings, last 30 days', unitLabel: 'booking' })}
    ${renderListingsByCountyChart(o.listingsByCounty || { data: [], total: 0 })}
  </div>`;
}

async function loadAdminListings(status) {
  if (status) { ADMIN_STATUS_FILTER = status; ADMIN_LISTINGS_OFFSET = 0; }
  const listEl = document.getElementById('ad-listings');
  if (listEl) listEl.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try {
    const qs = new URLSearchParams({ status: ADMIN_STATUS_FILTER, limit: ADMIN_LISTINGS_LIMIT, offset: ADMIN_LISTINGS_OFFSET });
    const res = await fetch(`/api/admin/listings?${qs}`, { headers: adAuthHeaders() });
    if (adminIsAuthError(res.status)) { adminShowAuthRequired('ad-listings'); return; }
    const data = res.ok ? await res.json() : { data: [], total: 0, summary: {} };
    ADMIN_LISTINGS = data.data || [];
    ADMIN_LISTINGS_TOTAL = data.total || 0;
    ADMIN_LISTINGS_SUMMARY = data.summary || {};
  } catch (err) {
    console.error('Failed to load admin listings:', err);
    ADMIN_LISTINGS = []; ADMIN_LISTINGS_TOTAL = 0; ADMIN_LISTINGS_SUMMARY = {};
  }
  renderAdminListings();
  const badge = document.getElementById('ad-pending-count');
  if (badge && ADMIN_STATUS_FILTER === 'pending') badge.textContent = ADMIN_LISTINGS_TOTAL;
}
function adminListingsPage(direction) { ADMIN_LISTINGS_OFFSET = Math.max(0, ADMIN_LISTINGS_OFFSET + direction * ADMIN_LISTINGS_LIMIT); loadAdminListings(); }

// Fraud/plausibility signals (server/routes/admin/listings.js, computed fresh per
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
  const pageInfo = document.getElementById('ad-listings-page-info');
  if (pageInfo) {
    const from = ADMIN_LISTINGS_TOTAL === 0 ? 0 : ADMIN_LISTINGS_OFFSET + 1;
    const to = Math.min(ADMIN_LISTINGS_OFFSET + ADMIN_LISTINGS_LIMIT, ADMIN_LISTINGS_TOTAL);
    pageInfo.textContent = `${from}–${to} of ${ADMIN_LISTINGS_TOTAL}`;
  }
  const prevBtn = document.getElementById('ad-listings-prev');
  const nextBtn = document.getElementById('ad-listings-next');
  if (prevBtn) prevBtn.disabled = ADMIN_LISTINGS_OFFSET === 0;
  if (nextBtn) nextBtn.disabled = ADMIN_LISTINGS_OFFSET + ADMIN_LISTINGS_LIMIT >= ADMIN_LISTINGS_TOTAL;
  if (!el) return;

  const s = ADMIN_LISTINGS_SUMMARY;
  const summaryHtml = renderAdminListSummary({
    cards: [{ label: `Matching listings (${ADMIN_STATUS_FILTER})`, value: ADMIN_LISTINGS_TOTAL }],
    trend: s.trend, trendOpts: { title: 'Listings submitted, last 30 days', unitLabel: 'listing' },
    breakdowns: [{ data: s.status, title: 'By status (all listings)', unitLabel: 'listing' }],
  });

  const tableHtml = renderAdminTable({
    headers: ['Listing', 'Agent', 'Price', 'Submitted', 'Flags', 'Actions'],
    offset: ADMIN_LISTINGS_OFFSET,
    emptyMessage: `No ${ADMIN_STATUS_FILTER} listings.`,
    rows: ADMIN_LISTINGS.map(l => [
      `<strong>${escapeHtml(l.title)}</strong><div style="font-size:11px;color:var(--stone);">${escapeHtml(l.type)} · ${escapeHtml(l.area || l.town)}, ${escapeHtml(l.county)}</div>`,
      `${escapeHtml(l.agent_name)}<div style="font-size:11px;color:var(--stone);">${escapeHtml(l.agent_email)}${l.agent_phone ? ', ' + escapeHtml(l.agent_phone) : ''}</div>`,
      `KES ${Number(l.price).toLocaleString()}`,
      new Date(l.created_at).toLocaleDateString('en-KE', { year: 'numeric', month: 'short', day: 'numeric' }),
      renderListingFlagsStrip(l.flags) || '—',
      `<div style="display:flex;gap:6px;flex-wrap:wrap;">
        ${ADMIN_STATUS_FILTER !== 'live' ? `<button class="btn bp" style="font-size:12px;" onclick="adminSetListingStatus(${l.id},'live')">Approve</button>` : ''}
        ${ADMIN_STATUS_FILTER !== 'rejected' ? `<button class="btn bg" style="font-size:12px;" onclick="adminSetListingStatus(${l.id},'rejected')">Reject</button>` : ''}
        ${ADMIN_STATUS_FILTER !== 'pending' ? `<button class="btn bg" style="font-size:12px;" onclick="adminSetListingStatus(${l.id},'pending')">Reset</button>` : ''}
        ${ADMIN_STATUS_FILTER === 'live' ? `<button class="btn ${l.featured ? 'bda' : 'bg'}" style="font-size:12px;" onclick="adminSetListingFeatured(${l.id},${!l.featured})">${l.featured ? '★ Unfeature' : '☆ Feature'}</button>` : ''}
      </div>`,
    ]),
  });
  el.innerHTML = summaryHtml + tableHtml;
}

async function adminSetListingFeatured(id, featured) {
  try {
    const res = await fetch(`/api/admin/listings/${id}/featured`, {
      method: 'PATCH', headers: adAuthHeaders(), body: JSON.stringify({ featured }),
    });
    const data = await res.json();
    if (!res.ok) { if (typeof window.T === 'function') window.T(data.error || 'Failed to update'); return; }
    if (typeof window.T === 'function') window.T(data.message);
    await loadAdminListings();
  } catch (err) {
    console.error(err);
  }
}
window.adminSetListingFeatured = adminSetListingFeatured;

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
let ADMIN_LICENCES_TOTAL = 0;
let ADMIN_LICENCES_SUMMARY = {};
const ADMIN_LICENCES_LIMIT = 20;
let ADMIN_LICENCES_OFFSET = 0;
let ADMIN_LICENCE_STATUS_FILTER = 'pending';

async function loadAdminLicences(status) {
  if (status) { ADMIN_LICENCE_STATUS_FILTER = status; ADMIN_LICENCES_OFFSET = 0; }
  const listEl = document.getElementById('ad-licences');
  if (listEl) listEl.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try {
    const qs = new URLSearchParams({ status: ADMIN_LICENCE_STATUS_FILTER, limit: ADMIN_LICENCES_LIMIT, offset: ADMIN_LICENCES_OFFSET });
    const res = await fetch(`/api/admin/agent-licences?${qs}`, { headers: adAuthHeaders() });
    if (adminIsAuthError(res.status)) { adminShowAuthRequired('ad-licences'); return; }
    const data = res.ok ? await res.json() : { data: [], total: 0, summary: {} };
    ADMIN_LICENCES = data.data || [];
    ADMIN_LICENCES_TOTAL = data.total || 0;
    ADMIN_LICENCES_SUMMARY = data.summary || {};
  } catch (err) {
    console.error('Failed to load agent licences:', err);
    ADMIN_LICENCES = []; ADMIN_LICENCES_TOTAL = 0; ADMIN_LICENCES_SUMMARY = {};
  }
  renderAdminLicences();
  const badge = document.getElementById('ad-licence-pending-count');
  if (badge && ADMIN_LICENCE_STATUS_FILTER === 'pending') badge.textContent = ADMIN_LICENCES_TOTAL;
}
function adminLicencesPage(direction) { ADMIN_LICENCES_OFFSET = Math.max(0, ADMIN_LICENCES_OFFSET + direction * ADMIN_LICENCES_LIMIT); loadAdminLicences(); }

function renderAdminLicences() {
  const el = document.getElementById('ad-licences');
  const pageInfo = document.getElementById('ad-licences-page-info');
  if (pageInfo) {
    const from = ADMIN_LICENCES_TOTAL === 0 ? 0 : ADMIN_LICENCES_OFFSET + 1;
    const to = Math.min(ADMIN_LICENCES_OFFSET + ADMIN_LICENCES_LIMIT, ADMIN_LICENCES_TOTAL);
    pageInfo.textContent = `${from}–${to} of ${ADMIN_LICENCES_TOTAL}`;
  }
  const prevBtn = document.getElementById('ad-licences-prev');
  const nextBtn = document.getElementById('ad-licences-next');
  if (prevBtn) prevBtn.disabled = ADMIN_LICENCES_OFFSET === 0;
  if (nextBtn) nextBtn.disabled = ADMIN_LICENCES_OFFSET + ADMIN_LICENCES_LIMIT >= ADMIN_LICENCES_TOTAL;
  if (!el) return;

  const s = ADMIN_LICENCES_SUMMARY;
  const summaryHtml = renderAdminListSummary({
    cards: [{ label: `Matching licences (${ADMIN_LICENCE_STATUS_FILTER})`, value: ADMIN_LICENCES_TOTAL }],
    trend: s.trend, trendOpts: { title: 'Licences submitted, last 30 days', unitLabel: 'licence' },
    breakdowns: [{ data: s.status, title: 'By status (all licences)', unitLabel: 'licence' }],
  });

  const today = new Date();
  const tableHtml = renderAdminTable({
    headers: ['Agent', 'EARB No', 'Issued / Expires', 'Reason', 'Submitted', 'Actions'],
    offset: ADMIN_LICENCES_OFFSET,
    emptyMessage: `No ${ADMIN_LICENCE_STATUS_FILTER} licence submissions.`,
    rows: ADMIN_LICENCES.map(l => {
      const expired = l.expiry_date && new Date(l.expiry_date) < today;
      const lookupUrl = 'https://www.google.com/search?q=' + encodeURIComponent(`EARB Estate Agents Registration Board ${l.earb_number || ''}`);
      return [
        `${escapeHtml(l.agent_name)}${l.agency_name ? ' · ' + escapeHtml(l.agency_name) : ''}<div style="font-size:11px;color:var(--stone);">${escapeHtml(l.agent_email)}${l.agent_phone ? ', ' + escapeHtml(l.agent_phone) : ''}</div>`,
        `<a href="${lookupUrl}" target="_blank" rel="noopener" style="color:var(--gold);">${l.earb_number ? escapeHtml(l.earb_number) : '—'} ↗</a>`,
        `<span style="color:${expired ? '#E63946' : 'inherit'};">${l.issue_date ? new Date(l.issue_date).toLocaleDateString('en-KE', { year: 'numeric', month: 'short', day: 'numeric' }) : '—'} – ${l.expiry_date ? new Date(l.expiry_date).toLocaleDateString('en-KE', { year: 'numeric', month: 'short', day: 'numeric' }) : '—'}${expired ? ' (EXPIRED)' : ''}</span>`,
        l.status === 'rejected' && l.rejection_reason ? `<span style="color:#E63946;">${escapeHtml(l.rejection_reason)}</span>` : '—',
        new Date(l.created_at).toLocaleDateString('en-KE', { year: 'numeric', month: 'short', day: 'numeric' }),
        `<div style="display:flex;gap:6px;flex-wrap:wrap;">
          ${ADMIN_LICENCE_STATUS_FILTER !== 'verified' ? `<button class="btn bp" style="font-size:12px;" onclick="adminSetLicenceStatus(${l.id},'verified')">Approve</button>` : ''}
          ${ADMIN_LICENCE_STATUS_FILTER !== 'rejected' ? `<button class="btn bg" style="font-size:12px;" onclick="adminRejectLicence(${l.id})">Reject</button>` : ''}
          ${ADMIN_LICENCE_STATUS_FILTER !== 'pending' ? `<button class="btn bg" style="font-size:12px;" onclick="adminSetLicenceStatus(${l.id},'pending')">Reset</button>` : ''}
        </div>`,
      ];
    }),
  });
  el.innerHTML = summaryHtml + tableHtml;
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
let ADMIN_VERIFICATIONS_TOTAL = 0;
let ADMIN_VERIFICATIONS_SUMMARY = {};
const ADMIN_VERIFICATIONS_LIMIT = 20;
let ADMIN_VERIFICATIONS_OFFSET = 0;
let ADMIN_VERIFICATION_STATUS_FILTER = 'pending';

async function loadAdminVerifications(status) {
  if (status) { ADMIN_VERIFICATION_STATUS_FILTER = status; ADMIN_VERIFICATIONS_OFFSET = 0; }
  const listEl = document.getElementById('ad-verifications');
  if (listEl) listEl.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try {
    const qs = new URLSearchParams({ status: ADMIN_VERIFICATION_STATUS_FILTER, limit: ADMIN_VERIFICATIONS_LIMIT, offset: ADMIN_VERIFICATIONS_OFFSET });
    const res = await fetch(`/api/admin/listing-verifications?${qs}`, { headers: adAuthHeaders() });
    if (adminIsAuthError(res.status)) { adminShowAuthRequired('ad-verifications'); return; }
    const data = res.ok ? await res.json() : { data: [], total: 0, summary: {} };
    ADMIN_VERIFICATIONS = data.data || [];
    ADMIN_VERIFICATIONS_TOTAL = data.total || 0;
    ADMIN_VERIFICATIONS_SUMMARY = data.summary || {};
  } catch (err) {
    console.error('Failed to load listing verifications:', err);
    ADMIN_VERIFICATIONS = []; ADMIN_VERIFICATIONS_TOTAL = 0; ADMIN_VERIFICATIONS_SUMMARY = {};
  }
  renderAdminVerifications();
  const badge = document.getElementById('ad-verification-pending-count');
  if (badge && ADMIN_VERIFICATION_STATUS_FILTER === 'pending') badge.textContent = ADMIN_VERIFICATIONS_TOTAL;
}
function adminVerificationsPage(direction) { ADMIN_VERIFICATIONS_OFFSET = Math.max(0, ADMIN_VERIFICATIONS_OFFSET + direction * ADMIN_VERIFICATIONS_LIMIT); loadAdminVerifications(); }

function renderAdminVerifications() {
  const el = document.getElementById('ad-verifications');
  const pageInfo = document.getElementById('ad-verifications-page-info');
  if (pageInfo) {
    const from = ADMIN_VERIFICATIONS_TOTAL === 0 ? 0 : ADMIN_VERIFICATIONS_OFFSET + 1;
    const to = Math.min(ADMIN_VERIFICATIONS_OFFSET + ADMIN_VERIFICATIONS_LIMIT, ADMIN_VERIFICATIONS_TOTAL);
    pageInfo.textContent = `${from}–${to} of ${ADMIN_VERIFICATIONS_TOTAL}`;
  }
  const prevBtn = document.getElementById('ad-verifications-prev');
  const nextBtn = document.getElementById('ad-verifications-next');
  if (prevBtn) prevBtn.disabled = ADMIN_VERIFICATIONS_OFFSET === 0;
  if (nextBtn) nextBtn.disabled = ADMIN_VERIFICATIONS_OFFSET + ADMIN_VERIFICATIONS_LIMIT >= ADMIN_VERIFICATIONS_TOTAL;
  if (!el) return;

  const s = ADMIN_VERIFICATIONS_SUMMARY;
  const summaryHtml = renderAdminListSummary({
    cards: [{ label: `Matching verifications (${ADMIN_VERIFICATION_STATUS_FILTER})`, value: ADMIN_VERIFICATIONS_TOTAL }],
    trend: s.trend, trendOpts: { title: 'Verifications submitted, last 30 days', unitLabel: 'submission' },
    breakdowns: [{ data: s.status, title: 'By status (all submissions)', unitLabel: 'submission' }],
  });

  const tableHtml = renderAdminTable({
    headers: ['Listing', 'Agent', 'Document', 'Reason', 'Submitted', 'Actions'],
    offset: ADMIN_VERIFICATIONS_OFFSET,
    emptyMessage: `No ${ADMIN_VERIFICATION_STATUS_FILTER} verification submissions.`,
    rows: ADMIN_VERIFICATIONS.map(v => [
      `<strong>${escapeHtml(v.listing_title)}</strong><div style="font-size:11px;color:var(--stone);">${escapeHtml(v.town)}, ${escapeHtml(v.county)} · KES ${Number(v.price).toLocaleString()}</div>`,
      `${escapeHtml(v.agent_name)}<div style="font-size:11px;color:var(--stone);">${escapeHtml(v.agent_email)}${v.agent_phone ? ', ' + escapeHtml(v.agent_phone) : ''}</div>`,
      `${escapeHtml(String(v.document_type).replace(/_/g, ' '))}<div style="font-size:11px;"><a href="#" onclick="adminDownloadVerificationFile(${v.id});return false;" style="color:var(--gold);">${escapeHtml(v.filename)} ↓</a></div>`,
      v.status === 'rejected' && v.rejection_reason ? `<span style="color:#E63946;">${escapeHtml(v.rejection_reason)}</span>` : '—',
      new Date(v.created_at).toLocaleDateString('en-KE', { year: 'numeric', month: 'short', day: 'numeric' }),
      `<div style="display:flex;gap:6px;flex-wrap:wrap;">
        ${ADMIN_VERIFICATION_STATUS_FILTER !== 'verified' ? `<button class="btn bp" style="font-size:12px;" onclick="adminSetVerificationStatus(${v.id},'verified')">Approve</button>` : ''}
        ${ADMIN_VERIFICATION_STATUS_FILTER !== 'rejected' ? `<button class="btn bg" style="font-size:12px;" onclick="adminRejectVerification(${v.id})">Reject</button>` : ''}
        ${ADMIN_VERIFICATION_STATUS_FILTER !== 'pending' ? `<button class="btn bg" style="font-size:12px;" onclick="adminSetVerificationStatus(${v.id},'pending')">Reset</button>` : ''}
      </div>`,
    ]),
  });
  el.innerHTML = summaryHtml + tableHtml;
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

// ── Commissions (verification queue) ────────────────────────────────────
let ADMIN_COMMISSIONS = [];
let ADMIN_COMMISSIONS_TOTAL = 0;
let ADMIN_COMMISSIONS_SUMMARY = {};
const ADMIN_COMMISSIONS_LIMIT = 20;
let ADMIN_COMMISSIONS_OFFSET = 0;
let ADMIN_COMMISSION_STATUS_FILTER = 'pending';

async function loadAdminCommissions(status) {
  if (status) { ADMIN_COMMISSION_STATUS_FILTER = status; ADMIN_COMMISSIONS_OFFSET = 0; }
  const listEl = document.getElementById('ad-commissions');
  if (listEl) listEl.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try {
    const qs = new URLSearchParams({ status: ADMIN_COMMISSION_STATUS_FILTER, limit: ADMIN_COMMISSIONS_LIMIT, offset: ADMIN_COMMISSIONS_OFFSET });
    const res = await fetch(`/api/admin/commissions?${qs}`, { headers: adAuthHeaders() });
    if (adminIsAuthError(res.status)) { adminShowAuthRequired('ad-commissions'); return; }
    const data = res.ok ? await res.json() : { data: [], total: 0, summary: {} };
    ADMIN_COMMISSIONS = data.data || [];
    ADMIN_COMMISSIONS_TOTAL = data.total || 0;
    ADMIN_COMMISSIONS_SUMMARY = data.summary || {};
  } catch (err) {
    console.error('Failed to load commissions:', err);
    ADMIN_COMMISSIONS = []; ADMIN_COMMISSIONS_TOTAL = 0; ADMIN_COMMISSIONS_SUMMARY = {};
  }
  renderAdminCommissions();
  const badge = document.getElementById('ad-commission-pending-count');
  if (badge && ADMIN_COMMISSION_STATUS_FILTER === 'pending') badge.textContent = ADMIN_COMMISSIONS_TOTAL;
}
function adminCommissionsPage(direction) { ADMIN_COMMISSIONS_OFFSET = Math.max(0, ADMIN_COMMISSIONS_OFFSET + direction * ADMIN_COMMISSIONS_LIMIT); loadAdminCommissions(); }

function renderAdminCommissions() {
  const el = document.getElementById('ad-commissions');
  const pageInfo = document.getElementById('ad-commissions-page-info');
  if (pageInfo) {
    const from = ADMIN_COMMISSIONS_TOTAL === 0 ? 0 : ADMIN_COMMISSIONS_OFFSET + 1;
    const to = Math.min(ADMIN_COMMISSIONS_OFFSET + ADMIN_COMMISSIONS_LIMIT, ADMIN_COMMISSIONS_TOTAL);
    pageInfo.textContent = `${from}–${to} of ${ADMIN_COMMISSIONS_TOTAL}`;
  }
  const prevBtn = document.getElementById('ad-commissions-prev');
  const nextBtn = document.getElementById('ad-commissions-next');
  if (prevBtn) prevBtn.disabled = ADMIN_COMMISSIONS_OFFSET === 0;
  if (nextBtn) nextBtn.disabled = ADMIN_COMMISSIONS_OFFSET + ADMIN_COMMISSIONS_LIMIT >= ADMIN_COMMISSIONS_TOTAL;
  if (!el) return;

  const s = ADMIN_COMMISSIONS_SUMMARY;
  const summaryHtml = renderAdminListSummary({
    cards: [
      { label: `Matching commissions (${ADMIN_COMMISSION_STATUS_FILTER})`, value: ADMIN_COMMISSIONS_TOTAL },
      { label: 'Verified & credited (all time)', value: fmtKES(s.revenue) },
    ],
    trend: s.trend, trendOpts: { title: 'Commissions recorded, last 30 days', unitLabel: 'commission' },
    breakdowns: [{ data: s.status, title: 'By status (all commissions)', unitLabel: 'commission' }],
  });

  const tableHtml = renderAdminTable({
    headers: ['Deal', 'Agent', 'Property / Rate / Commission', 'Reason', 'Recorded', 'Actions'],
    offset: ADMIN_COMMISSIONS_OFFSET,
    emptyMessage: `No ${ADMIN_COMMISSION_STATUS_FILTER} commission submissions.`,
    rows: ADMIN_COMMISSIONS.map(c => [
      `${escapeHtml(String(c.deal_type).charAt(0).toUpperCase() + String(c.deal_type).slice(1))} deal`,
      `${escapeHtml(c.agent_name)}<div style="font-size:11px;color:var(--stone);">${escapeHtml(c.agent_email)}${c.agent_phone ? ', ' + escapeHtml(c.agent_phone) : ''}</div>`,
      `KES ${Number(c.property_price).toLocaleString()} · ${(Number(c.commission_rate) * 100).toFixed(1)}% · <strong>${fmtKES(c.commission_amount)}</strong>`,
      c.status === 'rejected' && c.rejection_reason ? `<span style="color:#E63946;">${escapeHtml(c.rejection_reason)}</span>` : '—',
      new Date(c.created_at).toLocaleDateString('en-KE', { year: 'numeric', month: 'short', day: 'numeric' }),
      `<div style="display:flex;gap:6px;flex-wrap:wrap;">
        ${ADMIN_COMMISSION_STATUS_FILTER === 'pending' ? `<button class="btn bp" style="font-size:12px;" onclick="adminSetCommissionStatus(${c.id},'verified')">Verify &amp; Credit</button>` : ''}
        ${ADMIN_COMMISSION_STATUS_FILTER === 'pending' ? `<button class="btn bg" style="font-size:12px;" onclick="adminRejectCommission(${c.id})">Reject</button>` : ''}
        ${ADMIN_COMMISSION_STATUS_FILTER === 'rejected' ? `<button class="btn bg" style="font-size:12px;" onclick="adminSetCommissionStatus(${c.id},'pending')">Reopen</button>` : ''}
      </div>`,
    ]),
  });
  el.innerHTML = summaryHtml + tableHtml;
}

async function adminSetCommissionStatus(id, status, reason) {
  try {
    const res = await fetch(`/api/admin/commissions/${id}/status`, {
      method: 'PATCH', headers: adAuthHeaders(), body: JSON.stringify({ status, rejection_reason: reason }),
    });
    const data = await res.json();
    if (!res.ok) { if (typeof window.T === 'function') window.T(data.error || 'Failed to update'); return; }
    if (typeof window.T === 'function') window.T(data.message);
    await loadAdminCommissions();
  } catch (err) {
    console.error(err);
    if (typeof window.T === 'function') window.T('Unable to update — check your connection');
  }
}

function adminRejectCommission(id) {
  const reason = window.prompt('Reason for rejection (shown to the agent):', '');
  if (reason === null) return;
  adminSetCommissionStatus(id, 'rejected', reason);
}

function adminSetCommissionTab(status, el) {
  document.querySelectorAll('.ad-commission-tab').forEach(t => {
    t.style.background = 'transparent';
    t.style.color = 'var(--stone)';
  });
  if (el) { el.style.background = 'var(--sur2)'; el.style.color = 'var(--dark)'; }
  loadAdminCommissions(status);
}

// ── Payouts (approval queue) ────────────────────────────────────────────
let ADMIN_PAYOUTS = [];
let ADMIN_PAYOUTS_TOTAL = 0;
let ADMIN_PAYOUTS_SUMMARY = {};
const ADMIN_PAYOUTS_LIMIT = 20;
let ADMIN_PAYOUTS_OFFSET = 0;
let ADMIN_PAYOUT_STATUS_FILTER = 'pending_approval';

async function loadAdminPayouts(status) {
  if (status) { ADMIN_PAYOUT_STATUS_FILTER = status; ADMIN_PAYOUTS_OFFSET = 0; }
  const listEl = document.getElementById('ad-payouts');
  if (listEl) listEl.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try {
    const qs = new URLSearchParams({ status: ADMIN_PAYOUT_STATUS_FILTER, limit: ADMIN_PAYOUTS_LIMIT, offset: ADMIN_PAYOUTS_OFFSET });
    const res = await fetch(`/api/admin/payouts?${qs}`, { headers: adAuthHeaders() });
    if (adminIsAuthError(res.status)) { adminShowAuthRequired('ad-payouts'); return; }
    const data = res.ok ? await res.json() : { data: [], total: 0, summary: {} };
    ADMIN_PAYOUTS = data.data || [];
    ADMIN_PAYOUTS_TOTAL = data.total || 0;
    ADMIN_PAYOUTS_SUMMARY = data.summary || {};
  } catch (err) {
    console.error('Failed to load payouts:', err);
    ADMIN_PAYOUTS = []; ADMIN_PAYOUTS_TOTAL = 0; ADMIN_PAYOUTS_SUMMARY = {};
  }
  renderAdminPayouts();
  const badge = document.getElementById('ad-payout-pending-count');
  if (badge && ADMIN_PAYOUT_STATUS_FILTER === 'pending_approval') badge.textContent = ADMIN_PAYOUTS_TOTAL;
}
function adminPayoutsPage(direction) { ADMIN_PAYOUTS_OFFSET = Math.max(0, ADMIN_PAYOUTS_OFFSET + direction * ADMIN_PAYOUTS_LIMIT); loadAdminPayouts(); }

function renderAdminPayouts() {
  const el = document.getElementById('ad-payouts');
  const pageInfo = document.getElementById('ad-payouts-page-info');
  if (pageInfo) {
    const from = ADMIN_PAYOUTS_TOTAL === 0 ? 0 : ADMIN_PAYOUTS_OFFSET + 1;
    const to = Math.min(ADMIN_PAYOUTS_OFFSET + ADMIN_PAYOUTS_LIMIT, ADMIN_PAYOUTS_TOTAL);
    pageInfo.textContent = `${from}–${to} of ${ADMIN_PAYOUTS_TOTAL}`;
  }
  const prevBtn = document.getElementById('ad-payouts-prev');
  const nextBtn = document.getElementById('ad-payouts-next');
  if (prevBtn) prevBtn.disabled = ADMIN_PAYOUTS_OFFSET === 0;
  if (nextBtn) nextBtn.disabled = ADMIN_PAYOUTS_OFFSET + ADMIN_PAYOUTS_LIMIT >= ADMIN_PAYOUTS_TOTAL;
  if (!el) return;

  const s = ADMIN_PAYOUTS_SUMMARY;
  const summaryHtml = renderAdminListSummary({
    cards: [
      { label: `Matching payouts (${ADMIN_PAYOUT_STATUS_FILTER.replace(/_/g, ' ')})`, value: ADMIN_PAYOUTS_TOTAL },
      { label: 'Completed payouts (all time)', value: fmtKES(s.revenue) },
    ],
    trend: s.trend, trendOpts: { title: 'Payouts requested, last 30 days', unitLabel: 'payout' },
    breakdowns: [{ data: s.status, title: 'By status (all payouts)', unitLabel: 'payout' }],
  });

  const statusColor = { pending_approval: '#C8A84B', processing: '#2563EB', completed: '#2A9D8F', failed: '#E63946', rejected: '#E63946' };
  const tableHtml = renderAdminTable({
    headers: ['Requester', 'Type', 'Destination / Ref', 'Amount', 'Status', 'Requested', 'Actions'],
    offset: ADMIN_PAYOUTS_OFFSET,
    emptyMessage: `No payouts in status "${ADMIN_PAYOUT_STATUS_FILTER}".`,
    rows: ADMIN_PAYOUTS.map(p => [
      `${escapeHtml(p.requester_name)}<div style="font-size:11px;color:var(--stone);">${escapeHtml(p.requester_email)}</div>`,
      // Withdrawals and guest refunds share this queue. An admin approving a
      // transfer needs to see which one they are looking at: a refund is
      // money going back to a guest for a cancelled booking, not earnings.
      p.kind === 'refund'
        ? `<span style="font-weight:600;color:#C8A84B;">Refund</span>${p.booking_id ? `<div style="font-size:11px;color:var(--stone);">Booking #${escapeHtml(String(p.booking_id))}</div>` : ''}`
        : '<span style="color:var(--stone);">Withdrawal</span>',
      `${escapeHtml(p.destination_phone)}<div style="font-size:11px;color:var(--stone);">Ref ${escapeHtml(p.reference)}</div>`,
      `<strong>${fmtKES(p.amount)}</strong>`,
      `<span style="font-weight:600;color:${statusColor[p.status] || 'var(--stone)'};text-transform:capitalize;">${escapeHtml(p.status.replace(/_/g, ' '))}</span>${p.failure_reason ? `<div style="font-size:11px;color:#E63946;">${escapeHtml(p.failure_reason)}</div>` : ''}`,
      new Date(p.created_at).toLocaleDateString('en-KE', { year: 'numeric', month: 'short', day: 'numeric' }),
      p.status === 'pending_approval'
        ? `<div style="display:flex;gap:6px;flex-wrap:wrap;"><button class="btn bp" style="font-size:12px;" onclick="adminApprovePayout(${p.id})">Approve</button><button class="btn bg" style="font-size:12px;" onclick="adminRejectPayout(${p.id})">Reject</button></div>`
        : '—',
    ]),
  });
  el.innerHTML = summaryHtml + tableHtml;
}

async function adminApprovePayout(id) {
  try {
    const res = await fetch(`/api/admin/payouts/${id}/approve`, { method: 'PATCH', headers: adAuthHeaders() });
    const data = await res.json();
    if (!res.ok) { if (typeof window.T === 'function') window.T(data.error || 'Failed to approve'); return; }
    if (typeof window.T === 'function') window.T(data.message);
    await loadAdminPayouts();
  } catch (err) {
    console.error(err);
    if (typeof window.T === 'function') window.T('Unable to approve — check your connection');
  }
}

async function adminRejectPayout(id) {
  const reason = window.prompt('Reason for rejection (funds are released back to the requester):', '');
  if (reason === null) return;
  try {
    const res = await fetch(`/api/admin/payouts/${id}/reject`, {
      method: 'PATCH', headers: adAuthHeaders(), body: JSON.stringify({ reason }),
    });
    const data = await res.json();
    if (!res.ok) { if (typeof window.T === 'function') window.T(data.error || 'Failed to reject'); return; }
    if (typeof window.T === 'function') window.T(data.message);
    await loadAdminPayouts();
  } catch (err) {
    console.error(err);
    if (typeof window.T === 'function') window.T('Unable to reject — check your connection');
  }
}

function adminSetPayoutTab(status, el) {
  document.querySelectorAll('.ad-payout-tab').forEach(t => {
    t.style.background = 'transparent';
    t.style.color = 'var(--stone)';
  });
  if (el) { el.style.background = 'var(--sur2)'; el.style.color = 'var(--dark)'; }
  loadAdminPayouts(status);
}

// ── Ledger (read-only reconciliation) ───────────────────────────────────
async function loadAdminLedgerAccounts() {
  const el = document.getElementById('ad-ledger-accounts');
  if (el) el.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try {
    const res = await fetch('/api/admin/ledger/accounts?limit=100', { headers: adAuthHeaders() });
    if (adminIsAuthError(res.status)) { adminShowAuthRequired('ad-ledger-accounts'); return; }
    const data = res.ok ? await res.json() : { data: [], total: 0, summary: {} };
    renderAdminLedgerAccounts(data.data || [], data.summary || {}, data.total || 0);
  } catch (err) {
    console.error('Failed to load ledger accounts:', err);
    if (el) el.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Unable to load ledger accounts.</div>';
  }
}

function renderAdminLedgerAccounts(accounts, summary, total) {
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

async function adminRunLedgerReconcile() {
  const el = document.getElementById('ad-ledger-reconcile');
  if (el) el.innerHTML = '<div style="text-align:center;padding:20px;color:var(--stone);">Checking…</div>';
  try {
    const res = await fetch('/api/admin/ledger/reconcile', { headers: adAuthHeaders() });
    const data = await res.json();
    if (!res.ok) { if (el) el.innerHTML = `<div style="color:#E63946;">${escapeHtml(data.error || 'Reconciliation failed')}</div>`; return; }
    if (!el) return;
    if (data.drifted_count === 0) {
      el.innerHTML = `<div style="color:#2A9D8F;font-weight:600;">✓ All ${data.checked} accounts reconcile cleanly — no drift found.</div>`;
    } else {
      el.innerHTML = `<div style="color:#E63946;font-weight:600;margin-bottom:8px;">⚠ ${data.drifted_count} of ${data.checked} accounts have drifted:</div>`
        + data.drifted.map(d => `<div style="font-size:12px;color:var(--stone);margin-bottom:4px;">Account #${d.account_id} (${escapeHtml(d.owner_type)}) — computed available KES ${d.computed.available.toLocaleString()} vs actual KES ${d.actual.available.toLocaleString()}, computed pending KES ${d.computed.pending.toLocaleString()} vs actual KES ${d.actual.pending.toLocaleString()}</div>`).join('');
    }
  } catch (err) {
    console.error(err);
    if (el) el.innerHTML = '<div style="color:#E63946;">Unable to reach the server — check your connection.</div>';
  }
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

// Same dispatch shape as ldpNav()/pdNav() (see app.js / provider-dashboard.js),
// scoped to #admin-portal so it can never affect another portal's nav-item/
// view state. Kept as one function -- rather than split chrome-switching into
// a new adNav() plus this for data-loading -- since every one of its 16 call
// sites (all inline onclick="adminSetSection(...)" in the sidebar markup
// above) already uses this exact name and signature.
function adminSetSection(section, el) {
  var portal = document.getElementById('admin-portal');
  if (portal) {
    portal.querySelectorAll('.ldp-nav-item').forEach(function(n) { n.classList.remove('ldp-active'); });
    if (el) {
      el.classList.add('ldp-active');
      var grp = el.closest('.ldp-nav-group'); if (grp) grp.classList.remove('collapsed');
    }
    portal.querySelectorAll('.ldp-view').forEach(function(v) { v.classList.remove('active'); });
    var target = document.getElementById('ad-section-' + section);
    if (target) target.classList.add('active');
  }
  var titles = {
    overview: ['Overview', 'A live snapshot of users, listings, bookings, and payments across the platform.'],
    listings: ['Listings', 'Review and moderate every property listing on the platform.'],
    licences: ['Agent Licences', 'Verify EARB credentials before an agent earns a Verified badge.'],
    verifications: ['Listing Verifications', 'Review ownership documents and fraud/plausibility signals.'],
    providers: ['Service Providers', 'Verify service providers before they appear in the public marketplace.'],
    bookings: ['Bookings', 'Every property and stay booking made on the platform.'],
    mpesa: ['Payments', 'Every M-Pesa STK transaction, read-only by design.'],
    commissions: ['Commissions', 'Review and verify agent commission claims before they post to the ledger.'],
    payouts: ['Payouts', 'Approve or reject payout requests above the auto-approval threshold.'],
    ledger: ['Ledger', 'Real double-entry account balances, reconciled against posted transactions.'],
    users: ['Users', 'Search, manage roles, and suspend/reactivate any account.'],
    audit: ['Audit Log', 'Every moderation action taken through this dashboard, and which admin took it.'],
    ops: ['Ops Board', "Internal tracker for OMARI's own build — visible to admins only."],
  };
  var info = document.getElementById('ad-topbar-info');
  if (info && titles[section]) {
    info.innerHTML = '<div class="ldp-topbar-title">' + titles[section][0] + '</div>'
      + '<div class="ldp-topbar-sub">' + titles[section][1] + '</div>';
  }
  var ca = document.getElementById('ad-content-area');
  if (ca) ca.scrollTop = 0;

  const providersEl = document.getElementById('ad-section-providers');
  const bookingsEl = document.getElementById('ad-section-bookings');
  const mpesaEl = document.getElementById('ad-section-mpesa');
  const commissionsEl = document.getElementById('ad-section-commissions');
  const payoutsEl = document.getElementById('ad-section-payouts');
  const ledgerEl = document.getElementById('ad-section-ledger');
  const auditEl = document.getElementById('ad-section-audit');
  const usersEl = document.getElementById('ad-section-users');
  if (section === 'overview') loadAdminOverview(); // cheap aggregate query -- always refresh on entry
  if (section === 'providers' && !providersEl.dataset.loaded) { providersEl.dataset.loaded = '1'; loadAdminProviders(); }
  if (section === 'bookings' && !bookingsEl.dataset.loaded) { bookingsEl.dataset.loaded = '1'; loadAdminBookings(); }
  if (section === 'mpesa' && !mpesaEl.dataset.loaded) { mpesaEl.dataset.loaded = '1'; loadAdminMpesa(); }
  if (section === 'commissions') loadAdminCommissions(); // has its own pending-count badge, refresh every visit
  if (section === 'payouts') loadAdminPayouts(); // same -- badge needs to stay current
  if (section === 'ledger' && !ledgerEl.dataset.loaded) { ledgerEl.dataset.loaded = '1'; loadAdminLedgerAccounts(); }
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
let ADMIN_PROVIDERS_SUMMARY = {};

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
    const data = res.ok ? await res.json() : { data: [], total: 0, summary: {} };
    ADMIN_PROVIDERS = data.data || [];
    ADMIN_PROVIDERS_TOTAL = data.total || 0;
    ADMIN_PROVIDERS_SUMMARY = data.summary || {};
  } catch (err) {
    console.error('Failed to load service providers:', err);
    ADMIN_PROVIDERS = []; ADMIN_PROVIDERS_TOTAL = 0; ADMIN_PROVIDERS_SUMMARY = {};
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
        `${escapeHtml(p.name)}${p.verified ? ' <span style="background:#2A9D8F;color:#fff;border-radius:10px;padding:1px 8px;font-size:10.5px;">VERIFIED</span>' : ''}`,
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
let ADMIN_BOOKINGS_SUMMARY = {};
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
    const data = res.ok ? await res.json() : { data: [], total: 0, summary: {} };
    ADMIN_BOOKINGS = data.data || [];
    ADMIN_BOOKINGS_TOTAL = data.total || 0;
    ADMIN_BOOKINGS_SUMMARY = data.summary || {};
  } catch (err) {
    console.error('Failed to load bookings:', err);
    ADMIN_BOOKINGS = []; ADMIN_BOOKINGS_TOTAL = 0; ADMIN_BOOKINGS_SUMMARY = {};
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

  const s = ADMIN_BOOKINGS_SUMMARY;
  const summaryHtml = renderAdminListSummary({
    cards: [
      { label: 'Matching bookings', value: ADMIN_BOOKINGS_TOTAL },
      { label: 'Paid revenue (matching)', value: fmtKES(s.revenue) },
    ],
    trend: s.trend, trendOpts: { title: 'Bookings created, last 30 days', unitLabel: 'booking' },
    breakdowns: [
      { data: s.status, title: 'By status', unitLabel: 'booking' },
      { data: s.payment_status, title: 'By payment status', unitLabel: 'booking' },
    ],
  });

  const payColor = { paid: '#2A9D8F', unpaid: '#C8A84B' };
  const tableHtml = renderAdminTable({
    headers: ['Reference', 'Type / Status', 'Listing', 'Buyer', 'Date', 'Amount', 'Payment'],
    offset: ADMIN_BOOKINGS_OFFSET,
    emptyMessage: 'No bookings match this search/filter.',
    rows: ADMIN_BOOKINGS.map(b => [
      `<strong>${escapeHtml(b.reference)}</strong>${b.mpesa_ref ? '<div style="font-size:11px;color:var(--stone);">M-Pesa ' + escapeHtml(b.mpesa_ref) + '</div>' : ''}`,
      `${escapeHtml(b.type)}<div style="font-size:11px;color:var(--stone);text-transform:capitalize;">${escapeHtml(b.status)}</div>`,
      escapeHtml(b.listing_title || 'Listing removed'),
      `${escapeHtml(b.user_name || 'Unknown')}<div style="font-size:11px;color:var(--stone);">${escapeHtml(b.user_email || '—')}</div>`,
      new Date(b.created_at).toLocaleDateString('en-KE', { year: 'numeric', month: 'short', day: 'numeric' }),
      `<strong>${fmtKES(b.total_amount)}</strong>`,
      `<span style="font-weight:600;color:${payColor[b.payment_status] || 'var(--stone)'};text-transform:capitalize;">${escapeHtml(b.payment_status)}</span>`,
    ]),
  });

  el.innerHTML = summaryHtml + tableHtml;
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
let ADMIN_MPESA_SUMMARY = {};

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
    const data = res.ok ? await res.json() : { data: [], total: 0, summary: {} };
    ADMIN_MPESA = data.data || [];
    ADMIN_MPESA_TOTAL = data.total || 0;
    ADMIN_MPESA_SUMMARY = data.summary || {};
  } catch (err) {
    console.error('Failed to load M-Pesa transactions:', err);
    ADMIN_MPESA = []; ADMIN_MPESA_TOTAL = 0; ADMIN_MPESA_SUMMARY = {};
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

  const s = ADMIN_MPESA_SUMMARY;
  const summaryHtml = renderAdminListSummary({
    cards: [
      { label: 'Matching transactions', value: ADMIN_MPESA_TOTAL },
      { label: 'Successful revenue (matching)', value: fmtKES(s.revenue) },
    ],
    trend: s.trend, trendOpts: { title: 'M-Pesa attempts, last 30 days', unitLabel: 'transaction' },
    breakdowns: [{ data: s.status, title: 'By status', unitLabel: 'transaction' }],
  });

  const statusColor = { success: '#2A9D8F', pending: '#C8A84B', failed: '#E63946' };
  const tableHtml = renderAdminTable({
    headers: ['Phone', 'Status', 'Description', 'Receipt', 'Amount', 'Date'],
    offset: ADMIN_MPESA_OFFSET,
    emptyMessage: 'No transactions match this search/filter.',
    rows: ADMIN_MPESA.map(m => [
      escapeHtml(m.phone),
      `<span style="font-weight:600;color:${statusColor[m.status] || 'var(--stone)'};text-transform:capitalize;">${escapeHtml(m.status)}</span>`,
      `${escapeHtml(m.description || '—')}${m.booking_reference ? '<div style="font-size:11px;color:var(--stone);">Booking ' + escapeHtml(m.booking_reference) + '</div>' : ''}`,
      m.mpesa_receipt ? escapeHtml(m.mpesa_receipt) : '—',
      `<strong>${fmtKES(m.amount)}</strong>`,
      new Date(m.created_at).toLocaleString('en-KE', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }),
    ]),
  });
  el.innerHTML = summaryHtml + tableHtml;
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
let ADMIN_AUDIT_SUMMARY = {};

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
    const data = res.ok ? await res.json() : { data: [], total: 0, summary: {} };
    ADMIN_AUDIT = data.data || [];
    ADMIN_AUDIT_TOTAL = data.total || 0;
    ADMIN_AUDIT_SUMMARY = data.summary || {};
  } catch (err) {
    console.error('Failed to load audit log:', err);
    ADMIN_AUDIT = []; ADMIN_AUDIT_TOTAL = 0; ADMIN_AUDIT_SUMMARY = {};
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

  const s = ADMIN_AUDIT_SUMMARY;
  const summaryHtml = renderAdminListSummary({
    cards: [{ label: 'Matching actions', value: ADMIN_AUDIT_TOTAL }],
    trend: s.trend, trendOpts: { title: 'Admin actions, last 30 days', unitLabel: 'action' },
    breakdowns: [{ data: s.action, title: 'By action type', unitLabel: 'action' }],
  });

  const tableHtml = renderAdminTable({
    headers: ['Action', 'Admin', 'Target', 'Details', 'Date'],
    offset: ADMIN_AUDIT_OFFSET,
    emptyMessage: 'No admin actions recorded yet.',
    rows: ADMIN_AUDIT.map(a => {
      // a.details arrives already parsed -- Postgres's json column type round-trips
      // through the pg driver and res.json() as a plain object, never a string.
      let details = '';
      if (a.details && typeof a.details === 'object') {
        details = Object.entries(a.details).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(', ');
      }
      return [
        escapeHtml(AUDIT_ACTION_LABELS[a.action] || a.action),
        `${escapeHtml(a.admin_name || 'Unknown admin')}<div style="font-size:11px;color:var(--stone);">${escapeHtml(a.admin_email || '—')}</div>`,
        `${escapeHtml(a.target_type)} #${a.target_id}`,
        details ? escapeHtml(details) : '—',
        new Date(a.created_at).toLocaleString('en-KE', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }),
      ];
    }),
  });
  el.innerHTML = summaryHtml + tableHtml;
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
let ADMIN_USERS_SUMMARY = {};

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
    const data = res.ok ? await res.json() : { data: [], total: 0, summary: {} };
    ADMIN_USERS = data.data || [];
    ADMIN_USERS_TOTAL = data.total || 0;
    ADMIN_USERS_SUMMARY = data.summary || {};
  } catch (err) {
    console.error('Failed to load users:', err);
    ADMIN_USERS = []; ADMIN_USERS_TOTAL = 0; ADMIN_USERS_SUMMARY = {};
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

async function adminToggleLandlordSubscription(id, active) {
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
window.adminChartTooltipTouch = adminChartTooltipTouch;
window.adminChartTooltipHide = adminChartTooltipHide;
window.adminTrendCrosshair = adminTrendCrosshair;
window.adminSetTab = adminSetTab;
window.adminListingsPage = adminListingsPage;
window.adminSetListingStatus = adminSetListingStatus;
window.adminSetLicenceTab = adminSetLicenceTab;
window.adminLicencesPage = adminLicencesPage;
window.adminSetLicenceStatus = adminSetLicenceStatus;
window.adminRejectLicence = adminRejectLicence;
window.adminSetVerificationTab = adminSetVerificationTab;
window.adminVerificationsPage = adminVerificationsPage;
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
window.adminToggleLandlordSubscription = adminToggleLandlordSubscription;
window.adminChangeUserRole = adminChangeUserRole;
window.adminCommissionsPage = adminCommissionsPage;
window.adminSetCommissionStatus = adminSetCommissionStatus;
window.adminRejectCommission = adminRejectCommission;
window.adminSetCommissionTab = adminSetCommissionTab;
window.adminPayoutsPage = adminPayoutsPage;
window.adminApprovePayout = adminApprovePayout;
window.adminRejectPayout = adminRejectPayout;
window.adminSetPayoutTab = adminSetPayoutTab;
window.adminRunLedgerReconcile = adminRunLedgerReconcile;

export function renderAdminDashboardPage() {
  const root = document.getElementById('admin-dashboard');
  if (!root || root.dataset.rendered === '1') return;
  root.dataset.rendered = '1';
  root.innerHTML = `
    <div id="admin-portal">

      <div class="ldp-sidebar-backdrop" onclick="togglePortalSidebar()"></div>

      <aside class="ldp-sidebar">
        <div class="ldp-logo">
          <img class="ldp-logo-mark" src="/omari-globe.png" alt="OMARI" style="object-fit:cover;">
          <div>
            <div class="ldp-logo-text">OMARI</div>
            <div class="ldp-logo-sub">Admin Dashboard</div>
          </div>
          <button class="ldp-exit" onclick="closeAdminPortal()" title="Back to OMARI">✕</button>
        </div>

        <div class="ldp-nav">
          <div class="ldp-nav-group">
            <div class="ldp-nav-label" onclick="toggleNavGroup(this)">Overview <span class="ldp-nav-chevron">▾</span></div>
            <div class="ldp-nav-group-items">
              <div class="ldp-nav-item ldp-active" onclick="adminSetSection('overview', this)">
                <span class="ldp-nav-icon">⊞</span> Overview
              </div>
            </div>
          </div>

          <div class="ldp-nav-group collapsed">
            <div class="ldp-nav-label" onclick="toggleNavGroup(this)">Moderation <span class="ldp-nav-chevron">▾</span></div>
            <div class="ldp-nav-group-items">
              <div class="ldp-nav-item" onclick="adminSetSection('listings', this)">
                <span class="ldp-nav-icon">🏘</span> Listings
              </div>
              <div class="ldp-nav-item" onclick="adminSetSection('licences', this)">
                <span class="ldp-nav-icon">🎖</span> Agent Licences
                <span class="ldp-badge" id="ad-licence-pending-count">0</span>
              </div>
              <div class="ldp-nav-item" onclick="adminSetSection('verifications', this)">
                <span class="ldp-nav-icon">✅</span> Listing Verifications
                <span class="ldp-badge" id="ad-verification-pending-count">0</span>
              </div>
              <div class="ldp-nav-item" onclick="adminSetSection('providers', this)">
                <span class="ldp-nav-icon">🔧</span> Service Providers
              </div>
            </div>
          </div>

          <div class="ldp-nav-group collapsed">
            <div class="ldp-nav-label" onclick="toggleNavGroup(this)">Finance <span class="ldp-nav-chevron">▾</span></div>
            <div class="ldp-nav-group-items">
              <div class="ldp-nav-item" onclick="adminSetSection('bookings', this)">
                <span class="ldp-nav-icon">📅</span> Bookings
              </div>
              <div class="ldp-nav-item" onclick="adminSetSection('mpesa', this)">
                <span class="ldp-nav-icon">💳</span> Payments
              </div>
              <div class="ldp-nav-item" onclick="adminSetSection('commissions', this)">
                <span class="ldp-nav-icon">💰</span> Commissions
                <span class="ldp-badge" id="ad-commission-pending-count">0</span>
              </div>
              <div class="ldp-nav-item" onclick="adminSetSection('payouts', this)">
                <span class="ldp-nav-icon">↗</span> Payouts
                <span class="ldp-badge" id="ad-payout-pending-count">0</span>
              </div>
              <div class="ldp-nav-item" onclick="adminSetSection('ledger', this)">
                <span class="ldp-nav-icon">📊</span> Ledger
              </div>
            </div>
          </div>

          <div class="ldp-nav-group collapsed">
            <div class="ldp-nav-label" onclick="toggleNavGroup(this)">Users <span class="ldp-nav-chevron">▾</span></div>
            <div class="ldp-nav-group-items">
              <div class="ldp-nav-item" onclick="adminSetSection('users', this)">
                <span class="ldp-nav-icon">👥</span> Users
              </div>
              <div class="ldp-nav-item" onclick="adminSetSection('audit', this)">
                <span class="ldp-nav-icon">🧾</span> Audit Log
              </div>
            </div>
          </div>

          <div class="ldp-nav-group collapsed">
            <div class="ldp-nav-label" onclick="toggleNavGroup(this)">System <span class="ldp-nav-chevron">▾</span></div>
            <div class="ldp-nav-group-items">
              <div class="ldp-nav-item" onclick="adminSetSection('ops', this); renderOps();">
                <span class="ldp-nav-icon">🗺</span> Ops Board
              </div>
            </div>
          </div>
        </div>

        <div class="ldp-user">
          <div class="ldp-avatar" id="ad-user-avatar">—</div>
          <div>
            <div class="ldp-user-name" id="ad-user-name">—</div>
            <div class="ldp-user-role">Admin</div>
          </div>
        </div>
      </aside>

      <div class="ldp-main">
        <div class="ldp-topbar">
          <div class="ldp-hamburger" onclick="togglePortalSidebar()">☰</div>
          <div id="ad-topbar-info">
            <div class="ldp-topbar-title">Overview</div>
            <div class="ldp-topbar-sub">A live snapshot of users, listings, bookings, and payments across the platform.</div>
          </div>
          <div class="ldp-topbar-right">
            <button class="ldp-btn-outline" onclick="closeAdminPortal()">← Exit Portal</button>
          </div>
        </div>

        <div class="ldp-content" id="ad-content-area">

      <div id="ad-section-overview" class="ldp-view active">
        <div style="margin-bottom:24px;">
          <div class="st" style="margin-bottom:4px;">Platform <span>Overview</span></div>
          <div class="ssub">A live snapshot of users, listings, bookings, and payments across the platform.</div>
        </div>
        <div id="ad-overview"></div>
      </div>

      <div id="ad-section-listings" class="ldp-view">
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
        <div style="display:flex;justify-content:center;align-items:center;gap:16px;margin-top:16px;">
          <button class="btn bg" id="ad-listings-prev" style="font-size:12px;" onclick="adminListingsPage(-1)">← Prev</button>
          <span id="ad-listings-page-info" style="font-size:12px;color:var(--stone);">0–0 of 0</span>
          <button class="btn bg" id="ad-listings-next" style="font-size:12px;" onclick="adminListingsPage(1)">Next →</button>
        </div>
      </div>

      <div id="ad-section-licences" class="ldp-view">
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
        <div style="display:flex;justify-content:center;align-items:center;gap:16px;margin-top:16px;">
          <button class="btn bg" id="ad-licences-prev" style="font-size:12px;" onclick="adminLicencesPage(-1)">← Prev</button>
          <span id="ad-licences-page-info" style="font-size:12px;color:var(--stone);">0–0 of 0</span>
          <button class="btn bg" id="ad-licences-next" style="font-size:12px;" onclick="adminLicencesPage(1)">Next →</button>
        </div>
      </div>

      <div id="ad-section-verifications" class="ldp-view">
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
        <div style="display:flex;justify-content:center;align-items:center;gap:16px;margin-top:16px;">
          <button class="btn bg" id="ad-verifications-prev" style="font-size:12px;" onclick="adminVerificationsPage(-1)">← Prev</button>
          <span id="ad-verifications-page-info" style="font-size:12px;color:var(--stone);">0–0 of 0</span>
          <button class="btn bg" id="ad-verifications-next" style="font-size:12px;" onclick="adminVerificationsPage(1)">Next →</button>
        </div>
      </div>

      <div id="ad-section-providers" class="ldp-view">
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

      <div id="ad-section-bookings" class="ldp-view">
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

      <div id="ad-section-mpesa" class="ldp-view">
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

      <div id="ad-section-commissions" class="ldp-view">
        <div style="margin-bottom:24px;">
          <div class="st" style="margin-bottom:4px;">Commission <span>Verification</span></div>
          <div class="ssub">Verifying an agent's self-reported deal posts a real ledger credit to their balance — nothing is paid out until you do.</div>
        </div>
        <div style="display:flex;gap:8px;margin-bottom:16px;">
          <div class="ad-commission-tab" style="cursor:pointer;padding:8px 16px;border-radius:8px;background:var(--sur2);font-size:13px;font-weight:600;" onclick="adminSetCommissionTab('pending', this)">Pending</div>
          <div class="ad-commission-tab" style="cursor:pointer;padding:8px 16px;border-radius:8px;font-size:13px;font-weight:600;color:var(--stone);" onclick="adminSetCommissionTab('verified', this)">Verified</div>
          <div class="ad-commission-tab" style="cursor:pointer;padding:8px 16px;border-radius:8px;font-size:13px;font-weight:600;color:var(--stone);" onclick="adminSetCommissionTab('rejected', this)">Rejected</div>
        </div>
        <div id="ad-commissions"></div>
        <div style="display:flex;justify-content:center;align-items:center;gap:16px;margin-top:16px;">
          <button class="btn bg" id="ad-commissions-prev" style="font-size:12px;" onclick="adminCommissionsPage(-1)">← Prev</button>
          <span id="ad-commissions-page-info" style="font-size:12px;color:var(--stone);">0–0 of 0</span>
          <button class="btn bg" id="ad-commissions-next" style="font-size:12px;" onclick="adminCommissionsPage(1)">Next →</button>
        </div>
      </div>

      <div id="ad-section-payouts" class="ldp-view">
        <div style="margin-bottom:24px;">
          <div class="st" style="margin-bottom:4px;">Payout <span>Approval</span></div>
          <div class="ssub">Payouts of KES 10,000 or more wait here for one-tap approval before any M-Pesa B2C request fires. Funds are already reserved the moment a request is made.</div>
        </div>
        <div style="display:flex;gap:8px;margin-bottom:16px;">
          <div class="ad-payout-tab" style="cursor:pointer;padding:8px 16px;border-radius:8px;background:var(--sur2);font-size:13px;font-weight:600;" onclick="adminSetPayoutTab('pending_approval', this)">Pending Approval</div>
          <div class="ad-payout-tab" style="cursor:pointer;padding:8px 16px;border-radius:8px;font-size:13px;font-weight:600;color:var(--stone);" onclick="adminSetPayoutTab('processing', this)">Processing</div>
          <div class="ad-payout-tab" style="cursor:pointer;padding:8px 16px;border-radius:8px;font-size:13px;font-weight:600;color:var(--stone);" onclick="adminSetPayoutTab('completed', this)">Completed</div>
          <div class="ad-payout-tab" style="cursor:pointer;padding:8px 16px;border-radius:8px;font-size:13px;font-weight:600;color:var(--stone);" onclick="adminSetPayoutTab('failed', this)">Failed</div>
          <div class="ad-payout-tab" style="cursor:pointer;padding:8px 16px;border-radius:8px;font-size:13px;font-weight:600;color:var(--stone);" onclick="adminSetPayoutTab('rejected', this)">Rejected</div>
        </div>
        <div id="ad-payouts"></div>
        <div style="display:flex;justify-content:center;align-items:center;gap:16px;margin-top:16px;">
          <button class="btn bg" id="ad-payouts-prev" style="font-size:12px;" onclick="adminPayoutsPage(-1)">← Prev</button>
          <span id="ad-payouts-page-info" style="font-size:12px;color:var(--stone);">0–0 of 0</span>
          <button class="btn bg" id="ad-payouts-next" style="font-size:12px;" onclick="adminPayoutsPage(1)">Next →</button>
        </div>
      </div>

      <div id="ad-section-ledger" class="ldp-view">
        <div style="margin-bottom:24px;">
          <div class="st" style="margin-bottom:4px;">Ledger <span>Reconciliation</span></div>
          <div class="ssub">Read-only — every balance here is only ever changed by a posted ledger transaction, never edited directly.</div>
        </div>
        <div class="ldp-card" style="margin-bottom:16px;padding:16px;">
          <button class="btn bp" style="font-size:12.5px;margin-bottom:12px;" onclick="adminRunLedgerReconcile()">Run Reconciliation Check</button>
          <div id="ad-ledger-reconcile"></div>
        </div>
        <div id="ad-ledger-accounts"></div>
      </div>

      <div id="ad-section-users" class="ldp-view">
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

      <div id="ad-section-audit" class="ldp-view">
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

      <!-- Ops Board: an in-place portal section like every other item above,
           not a separate top-level page reached by leaving the dashboard --
           see the (removed) goToOps()/closeAdminPortal() bridge this replaced.
           Its own view-state (Board/Map toggle, filters, live socket join) is
           all keyed off child element ids and untouched by living here instead
           of inside its own #ops .page wrapper. -->
      <div id="ad-section-ops" class="ldp-view">
        <div class="shdr ops-header" style="align-items:center;margin-bottom:20px;">
          <div>
            <div class="st" style="margin-bottom:4px;">Ops <span>board</span></div>
            <div class="ssub">Internal tracker for OMARI's own build — visible to admins only</div>
          </div>
          <div class="ops-header-actions">
            <div class="ops-view-tabs">
              <button id="ops-tab-board" class="ops-view-tab act" onclick="opsSetView('board')">Board</button>
              <button id="ops-tab-map" class="ops-view-tab" onclick="opsSetView('map')">Map</button>
            </div>
            <button class="btn bg" onclick="opsToggleForm()">+ New work item</button>
          </div>
        </div>

        <div id="ops-form" class="ops-form" style="display:none;">
          <input id="ops-f-title" class="ops-input" placeholder="Work item title" />
          <select id="ops-f-zone" class="ops-input"></select>
          <select id="ops-f-kind" class="ops-input">
            <option value="feature">Feature</option>
            <option value="bug">Bug</option>
            <option value="chore">Chore</option>
          </select>
          <input id="ops-f-owner" class="ops-input" placeholder="Owner (optional)" />
          <button class="btn bp" onclick="opsCreateItem()">Add</button>
        </div>

        <div id="ops-filters" class="ops-filters"></div>
        <div id="ops-board" class="ops-board">Loading…</div>

        <div id="ops-map" class="ops-map" style="display:none;" onclick="opsCloseBotPopover()">
          <div id="ops-iso-stage" class="ops-iso-stage"></div>
          <div id="ops-bot-popover" class="ops-bot-popover" style="display:none;" onclick="event.stopPropagation()"></div>
          <div class="ops-map-legend">
            <span><i class="ops-legend-dot ops-dot-backlog"></i>Backlog</span>
            <span><i class="ops-legend-dot ops-dot-progress"></i>In progress</span>
            <span><i class="ops-legend-dot ops-dot-blocked"></i>Blocked</span>
            <span><i class="ops-legend-dot ops-dot-done"></i>Done</span>
          </div>
        </div>
      </div>

        </div>
      </div>
    </div>
  `;

  var adName = (window.currentUser && window.currentUser.name) || 'Admin';
  var adNameEl = document.getElementById('ad-user-name'); if (adNameEl) adNameEl.textContent = adName;
  var adAvEl = document.getElementById('ad-user-avatar');
  if (adAvEl) adAvEl.textContent = adName.split(' ').map(function(w) { return w[0]; }).join('').slice(0, 2).toUpperCase();

  loadAdminOverview();
  loadAdminListings('pending');
  loadAdminLicences('pending');
  loadAdminVerifications('pending');
  loadAdminCommissions('pending');
  loadAdminPayouts('pending_approval');
}
