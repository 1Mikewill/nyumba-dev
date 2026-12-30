// Admin dashboard, Overview (the approved "Admin UI options" design): what is
// waiting for the admin, the money and the users first, then each area of the
// platform with a status bar, then bookings over 30 days and listings by county.

import { adAuthHeaders, fmtKES } from './admin-ui.js';
import { escapeHtml } from './rendering.js';

// Every queue that can be waiting on an admin (server/routes/admin/
// pending-counts.js): the words for it and the screen that clears it.
const QUEUES = {
  listings: ['listing', 'listings', 'listings'],
  properties: ['building', 'buildings', 'properties'],
  licences: ['agent licence', 'agent licences', 'licences'],
  agent_ids: ['agent ID', 'agent IDs', 'agent-ids'],
  listing_verifications: ['ownership check', 'ownership checks', 'verifications'],
  provider_verifications: ['provider document', 'provider documents', 'providers'],
  service_disputes: ['service dispute', 'service disputes', 'providers'],
  service_items: ['service listing', 'service listings', 'service-items'],
  inspection_requests: ['inspection request', 'inspection requests', 'inspections'],
  avatar_reports: ['photo report', 'photo reports', 'avatars'],
  video_reports: ['video report', 'video reports', 'videos'],
  payouts: ['payout to approve', 'payouts to approve', 'payouts'],
  paybill_payments: ['rent payment to check', 'rent payments to check', 'paybill'],
  commissions: ['commission', 'commissions', 'commissions'],
};

// Each area's statuses, grouped into done / waiting / stopped. Anything else is
// counted as "other", so the figures always add up to the total.
const AREAS = [
  { title: 'Listings', key: 'listings', section: 'listings', groups: [['live', ['live']], ['pending', ['pending']], ['rejected', ['rejected']]] },
  { title: 'Bookings', key: 'bookings', section: 'bookings', groups: [['confirmed', ['confirmed', 'completed', 'paid']], ['pending', ['pending']], ['cancelled', ['cancelled']]] },
  { title: 'M-Pesa payments', key: 'mpesa', section: 'mpesa', groups: [['success', ['success']], ['pending', ['pending']], ['failed', ['failed']]] },
  { title: 'Service bookings', key: 'serviceBookings', section: 'bookings', groups: [['done', ['completed']], ['open', ['pending', 'quoted', 'confirmed', 'in_progress']], ['cancelled', ['cancelled', 'declined']]] },
];
const TONES = ['good', 'wait', 'stop'];
const number = n => Number(n || 0).toLocaleString('en-KE');
const shortDay = day => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const goTo = section => `onclick="adminOpenSection('${section}')"`;

function waitingTile(counts) {
  if (!counts) {
    return '<div class="ado-tile ado-tile--wait"><div class="ado-label">Waiting for you</div><div class="ado-big">—</div><div class="ado-note">Couldn’t load what’s waiting. It tries again shortly.</div></div>';
  }
  const lines = Object.entries(QUEUES)
    .map(([name, [one, many, section]]) => ({ n: Number(counts[name]) || 0, one, many, section }))
    .filter(line => line.n > 0)
    .sort((a, b) => b.n - a.n);
  const total = lines.reduce((sum, line) => sum + line.n, 0);
  const rows = lines.map(line => `<button type="button" class="ado-queue" ${goTo(line.section)}>${number(line.n)} ${escapeHtml(line.n === 1 ? line.one : line.many)}</button>`).join('');
  return '<div class="ado-tile ado-tile--wait"><div class="ado-label">Waiting for you</div>'
    + `<div class="ado-big" data-overview="waiting">${number(total)}</div>`
    + `<div class="ado-queues">${rows || '<span class="ado-note">Nothing needs you right now.</span>'}</div></div>`;
}

function bars(trend, value, describe) {
  const top = Math.max(...trend.map(value), 1);
  return trend.map(day => {
    const v = value(day);
    return `<span class="ado-bar${v === top && v > 0 ? ' ado-bar--top' : ''}" style="height:${Math.round((v / top) * 100)}%" title="${escapeHtml(shortDay(day.day))}: ${escapeHtml(describe(v))}"></span>`;
  }).join('');
}

function moneyTile(o) {
  const trend = o.revenueTrend || [];
  return '<div class="ado-tile ado-tile--money"><div>'
    + '<div class="ado-label">Confirmed M-Pesa revenue</div>'
    + `<div class="ado-money" data-overview="revenue">${escapeHtml(fmtKES(o.mpesa.successAmount))}</div>`
    + (o.bookings?.paidRevenue != null ? `<div class="ado-note">Paid bookings: <b>${escapeHtml(fmtKES(o.bookings.paidRevenue))}</b></div>` : '') + '</div>'
    + (trend.length ? `<div class="ado-spark" role="img" aria-label="Confirmed M-Pesa revenue per day, last 30 days">${bars(trend, d => d.amount, fmtKES)}</div>` : '')
    + '</div>';
}

function usersTile(o) {
  const roles = Object.entries(o.users.byRole || {}).sort((a, b) => b[1] - a[1])
    .map(([role, n]) => `${number(n)} ${escapeHtml(role.replace(/_/g, ' '))}`).join(' · ');
  return '<div class="ado-tile ado-tile--users"><div class="ado-label">Users</div>'
    + `<div class="ado-big" data-overview="users">${number(o.users.total)}</div>`
    + `<div class="ado-note">${number(o.users.suspended)} suspended${o.serviceProviders ? ` · ${number(o.serviceProviders.unverified)} providers unverified` : ''}</div>`
    + (roles ? `<div class="ado-note">${roles}</div>` : '')
    + `<button type="button" class="ado-link" ${goTo('users')}>Manage users</button></div>`;
}

function areaCard(area, byStatus = {}) {
  const total = Object.values(byStatus).reduce((a, b) => a + Number(b), 0);
  const parts = area.groups.map(([label, statuses], i) => ({
    label, tone: TONES[i], n: statuses.reduce((sum, s) => sum + (Number(byStatus[s]) || 0), 0),
  }));
  const other = total - parts.reduce((sum, p) => sum + p.n, 0);
  const segments = parts.map(p => `<span class="ado-seg ado-seg--${p.tone}" style="width:${total ? (p.n / total) * 100 : 0}%"></span>`).join('');
  const words = parts.map(p => `<span><b>${number(p.n)}</b> ${p.label}</span>`).join('')
    + (other > 0 ? `<span><b>${number(other)}</b> other</span>` : '');
  return `<button type="button" class="ado-card ado-area" ${goTo(area.section)}>`
    + `<span class="ado-area-head"><span>${area.title}</span><span class="ado-area-total">${number(total)}</span></span>`
    + `<span class="ado-track" aria-hidden="true">${segments}</span>`
    + `<span class="ado-legend">${words}</span></button>`;
}

function bookingsChart(trend) {
  const total = trend.reduce((sum, d) => sum + d.count, 0);
  const busiest = trend.reduce((best, d) => (d.count > best.count ? d : best), { count: 0 });
  const summary = `${number(total)} booking${total === 1 ? '' : 's'}` + (busiest.count ? ` · busiest day ${shortDay(busiest.day)} (${number(busiest.count)})` : '');
  return '<section class="ado-card ado-chart"><h2>Bookings, last 30 days</h2>'
    + `<div class="ado-sub">${escapeHtml(summary)}</div>`
    + `<div class="ado-bars" role="img" aria-label="Bookings per day, last 30 days: ${escapeHtml(summary)}">${bars(trend, d => d.count, n => `${n} booking${n === 1 ? '' : 's'}`)}</div>`
    + (trend.length ? `<div class="ado-axis"><span>${escapeHtml(shortDay(trend[0].day))}</span><span>${escapeHtml(shortDay(trend[Math.floor(trend.length / 2)].day))}</span><span>Today</span></div>` : '')
    + '</section>';
}

function countyChart({ data = [], total = 0 } = {}) {
  const top = Math.max(...data.map(d => d.count), 1);
  const rows = data.map(d => `<div class="ado-county"><span>${escapeHtml(d.county || 'Not set')}</span>`
    + `<span class="ado-county-track"><span style="width:${Math.round((d.count / top) * 100)}%"></span></span><b>${number(d.count)}</b></div>`).join('');
  const more = total - data.length;
  return '<section class="ado-card ado-chart"><h2>Listings by county</h2>'
    + (rows || '<div class="ado-sub">No live listings yet.</div>')
    + (more > 0 ? `<div class="ado-sub">+${number(more)} more ${more === 1 ? 'county' : 'counties'}</div>` : '')
    + '</section>';
}

export function adminOverviewHtml(o, counts) {
  // The server sends only what this admin may see, so every part is optional.
  const byStatus = { listings: o.listings?.byStatus, bookings: o.bookings?.byStatus, mpesa: o.mpesa?.byStatus, serviceBookings: o.serviceBookings?.byStatus };
  const areas = AREAS.filter(area => byStatus[area.key]).map(area => areaCard(area, byStatus[area.key])).join('');
  const charts = (o.bookingsTrend ? bookingsChart(o.bookingsTrend) : '') + (o.listingsByCounty ? countyChart(o.listingsByCounty) : '');
  return `<div class="ado-tiles">${waitingTile(counts)}${o.mpesa ? moneyTile(o) : ''}${o.users ? usersTile(o) : ''}</div>`
    + (areas ? `<div class="ado-areas">${areas}</div>` : '')
    + (charts ? `<div class="ado-charts">${charts}</div>` : '');
}

const message = words => `<div style="text-align:center;padding:40px;color:var(--stone);">${words}</div>`;

export async function loadAdminOverview({ quiet = false } = {}) {
  const el = document.getElementById('ad-overview');
  if (el && !quiet) el.innerHTML = message('Loading…');
  try {
    const headers = adAuthHeaders();
    // A failed count must not take the rest of the page with it.
    const [res, counts] = await Promise.all([
      fetch('/api/admin/overview', { headers }),
      fetch('/api/admin/pending-counts', { headers }).then(r => (r.ok ? r.json() : null)).catch(() => null),
    ]);
    if (res.status === 401 || res.status === 403) {
      if (el) el.innerHTML = message('Sign in with an admin account to view this page.');
      return;
    }
    if (!res.ok) throw new Error('Failed to load overview');
    const overview = await res.json();
    if (el) el.innerHTML = adminOverviewHtml(overview, counts);
    const updated = document.getElementById('ado-updated');
    if (updated) updated.textContent = `Updated ${new Date().toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    console.error('Failed to load admin overview:', err);
    if (el && !quiet) el.innerHTML = message('Unable to load overview — check your connection.');
  }
}
