// ── Landlord Portal — pure presentation logic ───────────────────────────
// No DOM/window access, so it can be unit-tested without importing app.js's
// side-effect bundle. Same pattern as routing.js, rendering.js and
// ai-assistant.js; app.js turns these plain objects into markup.
//
// WI-22. Two things in the portal told every landlord something untrue:
//
//  1. A hardcoded banner reading "Portfolio Manager · Active Subscription ·
//     Renews May 1, 2026". The real subscription state was already being
//     fetched (GET /api/landlord/subscription) but rendered into a different
//     element in Settings, so the dashboard's copy was simply false for anyone
//     who had never subscribed -- telling them they were paying for something
//     they weren't. subscriptionBanner() is now the single decision for both.
//
//  2. A topbar subtitle reading "Good morning, James · April 2026" -- someone
//     else's first name and a fixed month. ldpNav() always computed the real
//     greeting, but openLandlordPortal() never calls ldpNav(), so the portal
//     opened on the static markup and kept it until the landlord clicked a nav
//     item. topbarFor() is now shared by the initial render and every nav.

import { normalizeKenyanPhone } from './ui-primitives.js';

// What the dashboard subscription banner should say.
//
// `state` is 'ok' when the API answered and 'error' when it did not. An error
// deliberately renders a visible "unknown" rather than hiding the banner:
// showing nothing is how the stale "Active" went unnoticed for so long, and
// silently implying either answer is the bug this work item exists to remove.
export function subscriptionBanner(state, sub) {
  if (state === 'error') {
    return {
      status: 'unknown',
      badge: 'Subscription',
      title: 'Status unavailable',
      detail: "Couldn't reach the server to check your subscription — rent collection is unaffected.",
      action: null,
    };
  }

  if (sub && sub.active) {
    const amount = Number(sub.amount);
    const hasAmount = Number.isFinite(amount) && amount > 0;
    // A missing next_charge_at is left out entirely rather than filled with a
    // guessed renewal date -- an invented date here is exactly what the old
    // hardcoded "Renews May 1, 2026" was.
    const next = sub.next_charge_at ? formatDate(sub.next_charge_at) : null;
    return {
      status: 'active',
      badge: 'Rent Collection Premium',
      title: 'Active subscription' + (next ? ' · next charge ' + next : ''),
      detail: (hasAmount ? 'KES ' + amount.toLocaleString() + '/month. ' : '')
        + 'Manage or cancel it under Settings.',
      action: 'manage',
    };
  }

  return {
    status: 'inactive',
    badge: 'Free',
    title: 'No active subscription',
    detail: 'Rent collection works without one — the premium is a recurring fee, not a feature unlock.',
    action: 'plans',
  };
}

function formatDate(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('en-KE', { year: 'numeric', month: 'short', day: 'numeric' });
}

// Occupancy right now: units let over total units, capped so it never reads
// above 100%. 2026-12-21: the dashboard card divided tenants by properties,
// so one tenant in a 10-unit building read 100%.
export function occupancyFigures(overview) {
  var o = overview || {};
  var total = Number(o.total_units != null ? o.total_units : o.total_properties) || 0;
  var occupied = Math.min(Number(o.occupied_units) || 0, total);
  return { total: total, occupied: occupied, vacant: Math.max(total - occupied, 0), pct: total > 0 ? Math.round((occupied / total) * 100) : 0 };
}

const TITLES = {
  'ldp-dashboard': 'Landlord Dashboard',
  'ldp-properties': 'My Properties',
  'ldp-tenants': 'Tenants',
  'ldp-rent': 'Rent Collection',
  'ldp-income-statement': 'Income Statement',
  'ldp-analytics': 'Analytics',
  'ldp-maintenance': 'Maintenance Requests',
  'ldp-messages-v': 'Messages',
  'ldp-docs': 'Documents',
  'ldp-plan': 'My Plan',
  'ldp-settings': 'Settings',
};

function plural(n, singular, pluralForm) {
  return n === 1 ? singular : pluralForm;
}

/**
 * Topbar title + subtitle for one portal view.
 *
 * @param {string} viewId
 * @param {object} ctx
 *   ctx.userName        the signed-in landlord's full name (falsy -> neutral greeting)
 *   ctx.overview        { total_properties, monthly_income, outstanding }
 *   ctx.tenants         landlord's tenant rows
 *   ctx.maintenance     landlord's maintenance rows
 *   ctx.unreadMessages  count of unread threads
 *   ctx.now             injectable Date, so the greeting's month is testable
 * @returns {{title: string, sub: string}|null}
 */
export function topbarFor(viewId, ctx) {
  if (!TITLES[viewId]) return null;
  ctx = ctx || {};
  const overview = ctx.overview || {};
  const tenants = Array.isArray(ctx.tenants) ? ctx.tenants : [];
  const maintenance = Array.isArray(ctx.maintenance) ? ctx.maintenance : [];
  const total = Number(overview.total_properties) || 0;
  const income = Number(overview.monthly_income) || 0;
  const outstanding = Number(overview.outstanding) || 0;
  const openMaint = maintenance.filter(m => m.status !== 'completed' && m.status !== 'done').length;
  const activeTenants = tenants.filter(t => t.status === 'active').length;
  const now = ctx.now instanceof Date ? ctx.now : new Date();

  // "there" when the session has no name yet -- neutral and true, rather than
  // the previous hardcoded "James".
  const firstName = String(ctx.userName || '').trim().split(/\s+/)[0] || 'there';

  const subs = {
    'ldp-dashboard': 'Good day, ' + firstName + ' · ' + now.toLocaleDateString('en-KE', { month: 'long', year: 'numeric' }),
    'ldp-properties': total + ' ' + plural(total, 'property', 'properties') + ' listed',
    'ldp-tenants': activeTenants + ' active tenant(s) across ' + total + ' ' + plural(total, 'property', 'properties'),
    'ldp-rent': 'KES ' + income.toLocaleString() + ' collected · KES ' + outstanding.toLocaleString() + ' outstanding',
    'ldp-income-statement': 'Monthly income vs. expenses, per property',
    'ldp-analytics': 'Income, occupancy, and yield trends',
    'ldp-maintenance': openMaint + ' open request(s)',
    'ldp-messages-v': 'Inbox · ' + (Number(ctx.unreadMessages) || 0) + ' unread',
    'ldp-docs': 'Leases, receipts, compliance documents',
    'ldp-plan': 'What OMARI costs you, and paying for it',
    'ldp-settings': 'Account & notification preferences',
  };

  return { title: TITLES[viewId], sub: subs[viewId] || '' };
}

// ── Tenant messages and rent reminders ──────────────────────────────────
// Pure helpers for the Messages view's tenant threads and the Rent view's
// reminder buttons (src/js/landlord.js renders them; the server side is
// server/tenantMessaging.js). ui-primitives.js has no imports and no
// top-level DOM access, so pulling normalizeKenyanPhone from it keeps this
// module testable and keeps one Kenyan-phone rule in the browser.

export function tenantPhoneDigits(phone) {
  const digits = normalizeKenyanPhone(phone);
  return digits && digits.length >= 9 ? digits : null;
}

// wa.me opens WhatsApp (app or web) on whatever device the landlord is
// using, with the text filled in. OMARI never sees whether they press send.
export function whatsappLink(phone, text) {
  const digits = tenantPhoneDigits(phone);
  if (!digits) return null;
  return 'https://wa.me/' + digits + (text ? '?text=' + encodeURIComponent(text) : '');
}

// "?&body=" is the form both Android and iOS messaging apps accept.
export function smsLink(phone, text) {
  const digits = tenantPhoneDigits(phone);
  if (!digits) return null;
  return 'sms:+' + digits + (text ? '?&body=' + encodeURIComponent(text) : '');
}

const CHANNEL_LABELS = {
  email: {
    sent: { label: 'Emailed', tone: 'ok' },
    logged: { label: 'Email logged only, not sent (no email service on this server)', tone: 'warn' },
    failed: { label: 'Email failed to send', tone: 'bad' },
  },
  app: {
    delivered: { label: 'In their OMARI inbox', tone: 'ok' },
    failed: { label: 'Could not deliver to their OMARI inbox', tone: 'bad' },
  },
  whatsapp: { opened: { label: 'Opened in WhatsApp', tone: 'muted' } },
  sms: { opened: { label: 'Opened in SMS', tone: 'muted' } },
};

// What each channel of one sent message actually did, in a fixed order.
// Never says "sent" for a channel OMARI can't confirm.
export function channelSummary(channels) {
  const result = [];
  ['email', 'app', 'whatsapp', 'sms'].forEach(key => {
    const status = channels && channels[key];
    const entry = status && CHANNEL_LABELS[key][status];
    if (entry) result.push({ key, status, label: entry.label, tone: entry.tone });
  });
  return result;
}

// One toast line for a single send, from the channels the server recorded.
export function sendOutcome(channels, tenantName) {
  const who = String(tenantName || '').trim().split(/\s+/)[0] || 'your tenant';
  const c = channels || {};
  const parts = [];
  if (c.email === 'sent') parts.push('Emailed ' + who);
  if (c.email === 'logged') parts.push('Logged only: no real email is configured on this server');
  if (c.email === 'failed') parts.push('The email to ' + who + ' failed to send');
  if (c.app === 'delivered') parts.push('Delivered to ' + who + "'s OMARI inbox");
  if (c.app === 'failed') parts.push("Could not deliver to " + who + "'s OMARI inbox");
  if (c.whatsapp === 'opened') parts.push('Saved. Finish sending it in WhatsApp');
  if (c.sms === 'opened') parts.push('Saved. Finish sending it in your SMS app');
  return parts.join(' · ') || 'Saved';
}

// Toast for a message to several tenants or a bulk reminder run.
export function bulkOutcome(result, verb) {
  const r = result || {};
  const parts = [];
  const reached = Number(r.reached != null ? r.reached : r.reminded) || 0;
  verb = verb || 'Sent to';
  if (reached) parts.push(verb + ' ' + reached + ' tenant' + (reached === 1 ? '' : 's'));
  if (r.sent) parts.push(r.sent + ' emailed');
  if (r.logged) parts.push(r.logged + ' logged only (no real email is configured on this server)');
  if (r.failed) parts.push(r.failed + ' email' + (r.failed === 1 ? '' : 's') + ' failed');
  if (r.app) parts.push(r.app + ' in their OMARI inbox');
  if (r.skipped_recent) parts.push(r.skipped_recent + ' reminded in the last 24 hours, skipped');
  const unreachable = Array.isArray(r.unreachable) ? r.unreachable.length : 0;
  if (unreachable) parts.push(unreachable + ' with no email: use WhatsApp or SMS');
  if (r.remaining) parts.push(r.remaining + ' more still to remind: run it again');
  return parts.join(' · ') || 'Nobody needed a reminder';
}

export function shortAgo(value, now) {
  const then = new Date(value).getTime();
  if (!value || Number.isNaN(then)) return '';
  const mins = Math.floor(((now instanceof Date ? now : new Date()).getTime() - then) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return mins + 'm ago';
  const hours = Math.floor(mins / 60);
  if (hours < 24) return hours + 'h ago';
  return Math.floor(hours / 24) + 'd ago';
}

// What a tenant still owes, from GET /api/landlord/rent rows.
export function tenantBalance(rentRows, tenantId) {
  const open = (Array.isArray(rentRows) ? rentRows : []).filter(row => {
    if (Number(row.tenant_id) !== Number(tenantId)) return false;
    const status = row.display_status || row.status;
    const left = Number(row.remaining_balance != null ? row.remaining_balance : row.amount);
    return status !== 'paid' && left > 0;
  });
  return {
    total: open.reduce((sum, row) => sum + Number(row.remaining_balance != null ? row.remaining_balance : row.amount), 0),
    overdue: open.some(row => (row.display_status || row.status) === 'overdue'),
    count: open.length,
  };
}

// A reminder only "went out" if some channel actually carried it: an email
// that was sent, the tenant's OMARI inbox, or WhatsApp/SMS opened on the
// landlord's phone. A logged-only or failed email reached nobody.
function reminderWentOut(channels) {
  const c = channels || {};
  return c.email === 'sent' || c.app === 'delivered' || c.whatsapp === 'opened' || c.sms === 'opened';
}

// When a rent charge was last covered by a reminder that went out.
export function lastReminderFor(messages, rentPaymentId) {
  let latest = null;
  (Array.isArray(messages) ? messages : []).forEach(m => {
    if (m.kind !== 'rent_reminder' || !Array.isArray(m.rent_payment_ids)) return;
    if (!reminderWentOut(m.channels)) return;
    if (!m.rent_payment_ids.map(Number).includes(Number(rentPaymentId))) return;
    if (!latest || new Date(m.created_at) > new Date(latest)) latest = m.created_at;
  });
  return latest;
}

// The tenant list in the Messages view: newest conversation first, unread
// replies counted, tenants never messaged after them in name order.
export function tenantThreadList(tenants, messages) {
  const byTenant = new Map();
  (Array.isArray(messages) ? messages : []).forEach(m => {
    const list = byTenant.get(m.tenant_id) || [];
    list.push(m);
    byTenant.set(m.tenant_id, list);
  });
  return (Array.isArray(tenants) ? tenants : []).map(tenant => {
    const msgs = (byTenant.get(tenant.id) || []).slice().sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
    return {
      tenant,
      messages: msgs,
      last: msgs.length ? msgs[msgs.length - 1] : null,
      unread: msgs.filter(m => m.direction === 'in' && !m.read).length,
    };
  }).sort((a, b) => {
    if (a.last && b.last) return new Date(b.last.created_at) - new Date(a.last.created_at);
    if (a.last) return -1;
    if (b.last) return 1;
    return String(a.tenant.name || '').localeCompare(String(b.tenant.name || ''));
  });
}

function firstNameOf(name) {
  return String(name || '').trim().split(/\s+/)[0] || '';
}

export function tenantMessageTemplates({ tenantName, landlordName, property, paybill, rentCode, amountDue }) {
  const hi = 'Hi ' + (firstNameOf(tenantName) || 'there') + ', ';
  const sign = firstNameOf(landlordName) ? ' ' + firstNameOf(landlordName) : '';
  const place = String(property || '').trim() || 'your home';
  const owed = Number(amountDue) > 0 ? ' You currently owe KES ' + Number(amountDue).toLocaleString() + '.' : '';
  const instructions = paybill && rentCode
    ? [{ id: 'pay', label: 'Payment instructions', text: hi + 'to pay rent by M-Pesa choose Lipa na M-Pesa, then Pay Bill. Business number: ' + paybill + '. Account number: ' + rentCode + '. Use the same account number every month.' + owed + sign }]
    : [];
  return [
    ...instructions,
    { id: 'maintenance', label: 'Maintenance visit', text: hi + 'we need to arrange a maintenance visit at ' + place + '. Please reply with a day and time that suits you this week. Thank you.' + sign },
    { id: 'received', label: 'Payment received', text: hi + 'thank you. Your rent payment has been received and recorded.' + sign },
    { id: 'notice', label: 'General notice', text: hi },
  ];
}

// The month of the next rent due date: this month on the 1st itself,
// otherwise next month (charges are due on the 1st -- see
// POST /api/landlord/rent/generate).
export function nextRentMonthLabel(now) {
  const d = now instanceof Date ? now : new Date();
  const next = d.getDate() === 1 ? new Date(d.getFullYear(), d.getMonth(), 1) : new Date(d.getFullYear(), d.getMonth() + 1, 1);
  return next.toLocaleDateString('en-KE', { month: 'long', year: 'numeric' });
}

export function broadcastTemplates({ landlordName, now }) {
  const sign = firstNameOf(landlordName) ? ' ' + firstNameOf(landlordName) : '';
  return [
    { id: 'rent_due', label: 'Rent due soon', text: 'Dear tenants, a friendly reminder that rent for ' + nextRentMonthLabel(now) + ' is due on the 1st. Please pay on time and keep your M-Pesa confirmation message. Thank you.' + sign },
    { id: 'maintenance', label: 'Maintenance notice', text: 'Dear tenants, maintenance work is planned in the building this week. We will confirm the exact day and time in advance. Thank you for your patience.' + sign },
    { id: 'notice', label: 'General notice', text: 'Dear tenants, ' },
  ];
}
