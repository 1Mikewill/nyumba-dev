// ── Admin dashboard — shared chart/table/pager/auth helpers ────────────────
// Extracted from src/js/pages/admin-dashboard.js (WI-33), same pattern as
// ai-assistant.js and landlord-portal.js before it: pure, reusable building
// blocks shared across every admin list tab (Listings, Agent Licences,
// Listing Verifications, Commissions, Payouts, Ledger, Service Providers,
// Bookings, M-Pesa, Audit Log, Users), pulled out of one 1,993-line file into
// something each of those sections can import instead of re-implementing.
//
// No fetches, no DOM mutation beyond what a caller explicitly hands an
// element id to write into (the chart tooltip singleton, and the
// "sign in required" placeholder) -- everything else here just returns an
// HTML string built from the data it's given.

import { escapeHtml } from './rendering.js';
import { SECTION_KEYS, listAllows } from '../../shared/permissions.js';

export function adAuthHeaders() {
  const token = localStorage.getItem('omari_token');
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  return headers;
}

// A 401/403 (stale/expired token, session revoked mid-session, etc.) must
// not be shown as "no results" -- that reads as "this queue is genuinely
// empty" when the real problem is the request never even ran.
export function adminIsAuthError(status) { return status === 401 || status === 403; }

// What this admin may do (GET /api/admin/access). The server checks every
// request; this only decides what is drawn, so a restricted admin simply never
// sees a section they can't use, and nothing says they are restricted.
export const adminAccess = { loaded: false, owner: false, permissions: [] };
export function adminCan(key) {
  if (!adminAccess.loaded) return true; // not known yet: draw everything, the server decides
  if (key === 'owner') return adminAccess.owner;
  if (adminAccess.owner) return true;
  return listAllows(adminAccess.permissions, key);
}
export function adminCanOpen(section) {
  const key = SECTION_KEYS[section];
  return key === undefined || key === null ? true : adminCan(key);
}
export async function loadAdminAccess() {
  try {
    const res = await fetch('/api/admin/access', { headers: adAuthHeaders() });
    if (!res.ok) return adminAccess;
    const data = await res.json();
    adminAccess.loaded = true;
    adminAccess.owner = !!data.is_owner;
    adminAccess.permissions = Array.isArray(data.permissions) ? data.permissions : [];
    applyAdminAccess();
  } catch { /* the server still decides every request */ }
  return adminAccess;
}
// Hides menu entries the admin can't open, and a menu group left empty.
export function applyAdminAccess() {
  const portal = document.getElementById('admin-portal');
  if (!portal) return;
  portal.querySelectorAll('.ldp-nav-item').forEach(item => {
    const m = /adminSetSection\('([\w-]+)'/.exec(item.getAttribute('onclick') || '');
    if (m) item.hidden = !adminCanOpen(m[1]);
  });
  portal.querySelectorAll('.ldp-nav-group').forEach(group => {
    group.hidden = ![...group.querySelectorAll('.ldp-nav-item')].some(i => !i.hidden);
  });
}

export function adminShowAuthRequired(elId) {
  const el = document.getElementById(elId);
  // A signed-in admin who is refused is told nothing about why; only someone not signed in is asked to sign in.
  const words = adminAccess.loaded ? 'Nothing to show here.' : 'Sign in with an admin account to view this page.';
  if (el) el.innerHTML = `<div style="text-align:center;padding:40px;color:var(--stone);">${words}</div>`;
}

// ── Overview ─────────────────────────────────────────────────────────────
export function fmtKES(n) { return 'KES ' + Number(n || 0).toLocaleString(); }

export function statCard(label, value, sub, className = '') {
  const classes = className ? `class="${className}"` : '';
  const cardStyle = className ? '' : 'background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:18px;';
  const labelStyle = className ? '' : 'font-size:11.5px;color:var(--stone);text-transform:uppercase;letter-spacing:.04em;';
  const valueStyle = className ? '' : 'font-size:24px;font-weight:700;margin-top:6px;';
  const subStyle = className ? '' : 'font-size:11.5px;color:var(--stone);margin-top:4px;';
  const summary = Array.isArray(sub)
    ? `<div class="ad-summary-chips">${sub.map(({ label: chipLabel, value: chipValue }) => `<span class="ad-summary-chip"><span>${escapeHtml(chipLabel)}</span>${chipValue === '' ? '' : `<strong>${escapeHtml(String(chipValue))}</strong>`}</span>`).join('')}</div>`
    : escapeHtml(sub || '');
  return `
  <div ${classes} style="${cardStyle}">
    <div class="ad-metric-label" style="${labelStyle}">${escapeHtml(label)}</div>
    <div class="ad-metric-value" style="${valueStyle}">${escapeHtml(String(value))}</div>
    ${sub ? `<div class="ad-metric-sub" style="${subStyle}">${summary}</div>` : ''}
  </div>`;
}

// Shared hover tooltip for both charts below -- one floating element, moved
// and re-labeled per mark, matching interaction.md's "one tooltip" pattern.
// textContent, never innerHTML, for the label itself: it may carry a county
// name or a date that ultimately traces back to API data.
export function adminChartTooltipShow(evt, text) {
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
export function adminChartTooltipTouch(evt, text, crosshairId, crosshairX) {
  adminChartTooltipShow(evt, text);
  if (crosshairId) window.adminTrendCrosshair(crosshairId, crosshairX);
  clearTimeout(_adminTooltipTouchTimer);
  _adminTooltipTouchTimer = setTimeout(adminChartTooltipHide, 2000);
}

export function adminChartTooltipHide() {
  const tip = document.getElementById('ad-chart-tooltip');
  if (tip) tip.style.display = 'none';
  const crosshair = document.getElementById('ad-trend-crosshair');
  if (crosshair) crosshair.style.opacity = '0';
}

const TREND_LINE_COLOR = '#A8882B'; // --gm, the app's own darker gold accent -- clears 3:1 on white (validated)
const TREND_AREA_FILL = 'rgba(200,168,75,0.10)'; // --gold at ~10% opacity, per the area-fill spec
const COUNTY_BAR_COLOR = '#2563EB'; // already used elsewhere in this app (status color) -- distinct hue from the trend chart

export function adminTrendCrosshair(id, x) {
  const line = document.getElementById(id);
  if (!line) return;
  line.setAttribute('x1', x); line.setAttribute('x2', x);
  line.style.opacity = '1';
}

export function renderListingsByCountyChart(payload) {
  const rows = payload.data || [];
  const total = payload.total || 0;
  if (!rows.length) {
    return `<div class="ad-overview-chart-card" style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:18px;margin-bottom:14px;color:var(--stone);font-size:12.5px;">No live listings yet -- county breakdown will appear once some go live.</div>`;
  }
  const max = Math.max(...rows.map(r => r.count));
  const bars = rows.map(r => {
    const pct = Math.max((r.count / max) * 100, 4); // floor so a count of 1 next to a large max stays visible/hoverable
    const safeCounty = escapeHtml(r.county || 'Unknown');
    return `
    <div class="ad-overview-county-row" style="display:flex;align-items:center;gap:10px;margin-bottom:7px;">
    <div class="ad-overview-county-label" style="width:100px;flex-shrink:0;font-size:11.5px;color:var(--stone);text-align:right;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${safeCounty}">${safeCounty}</div>
    <div class="ad-overview-county-track" style="flex:1;background:var(--sur2);border-radius:4px;height:18px;">
        <div style="width:${pct.toFixed(1)}%;height:18px;background:${COUNTY_BAR_COLOR};border-radius:0 4px 4px 0;transition:filter .1s;"
          onmouseenter="this.style.filter='brightness(1.12)';window.adminChartTooltipShow(event,'${safeCounty}: ${r.count} listing${r.count === 1 ? '' : 's'}')"
          onmousemove="window.adminChartTooltipShow(event,'${safeCounty}: ${r.count} listing${r.count === 1 ? '' : 's'}')"
          onmouseleave="this.style.filter='';window.adminChartTooltipHide()"
          ontouchstart="window.adminChartTooltipTouch(event,'${safeCounty}: ${r.count} listing${r.count === 1 ? '' : 's'}')"></div>
      </div>
      <div class="ad-overview-county-value" style="width:28px;flex-shrink:0;font-size:11.5px;font-weight:600;">${r.count}</div>
    </div>`;
  }).join('');

  const moreCount = total - rows.length;
  return `
  <div class="ad-overview-chart-card" style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:18px;margin-bottom:14px;">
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
export function renderTrendChart(trend, { title, unitLabel = 'item', color = TREND_LINE_COLOR, fill = TREND_AREA_FILL } = {}) {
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
  <div class="ad-overview-chart-card" style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:18px;">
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
export function adminColorFor(key) { return ADMIN_STATUS_PALETTE[key] || '#7C7264'; }
export function adminLabelFor(key) { return key === 'true' ? 'Yes' : key === 'false' ? 'No' : key === 'none' ? 'None' : String(key).replace(/_/g, ' '); }

// Generalizes renderListingsByCountyChart's horizontal-bar pattern into a
// reusable status/category breakdown for any admin list's summary object
// (summary.status, summary.role, summary.action, etc.).
export function renderBreakdownChart(breakdown, { title, unitLabel = 'item' } = {}) {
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
export function renderAdminListSummary({ cards = [], trend = null, trendOpts = {}, breakdowns = [] } = {}) {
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
export function renderAdminTable({ headers, rows, offset = 0, emptyMessage = 'No records match this search/filter.' }) {
  if (!rows.length) {
    return `<div style="text-align:center;padding:40px;color:var(--stone);">${escapeHtml(emptyMessage)}</div>`;
  }
  const headHtml = `<th style="width:44px;">#</th>` + headers.map(h => `<th>${escapeHtml(h)}</th>`).join('');
  const bodyHtml = rows.map((cells, i) => `<tr><td style="color:var(--stone);">${offset + i + 1}</td>${cells.map(c => `<td>${c}</td>`).join('')}</tr>`).join('');
  return `<div class="hscroll-fade" style="overflow-x:auto;"><table class="ldp-table"><thead><tr>${headHtml}</tr></thead><tbody>${bodyHtml}</tbody></table></div>`;
}

// Shared "Prev/Next of Total" pager, used under every table -- identical
// markup already hand-duplicated per tab; centralized here instead.
export function renderAdminPager({ idPrefix, offset, limit, total }) {
  const from = total === 0 ? 0 : offset + 1;
  const to = Math.min(offset + limit, total);
  return `<div style="display:flex;justify-content:center;align-items:center;gap:16px;margin-top:16px;">
    <button class="btn bg" id="${idPrefix}-prev" style="font-size:12px;" onclick="${idPrefix}Page(-1)" ${offset === 0 ? 'disabled' : ''}>← Prev</button>
    <span style="font-size:12px;color:var(--stone);">${from}–${to} of ${total}</span>
    <button class="btn bg" id="${idPrefix}-next" style="font-size:12px;" onclick="${idPrefix}Page(1)" ${offset + limit >= total ? 'disabled' : ''}>Next →</button>
  </div>`;
}
