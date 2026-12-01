// Landlord -> tenant messages and rent reminders (Landlord Portal, Messages
// and Rent Collection views; routes in server/routes/tenant-messages.js).
//
// Tenants here are records a landlord keeps (server/db.js `tenants`), not
// OMARI accounts, so a message can't simply be a `messages` row the way a
// buyer/agent conversation is. Every send is stored once per tenant in
// tenant_messages, with what actually happened on each channel:
//
//   email     OMARI's own address, with the landlord as Reply-To so a tenant's
//             email reply reaches the landlord directly. 'sent', 'logged'
//             (no SMTP configured on this server, so nothing left it), or
//             'failed'.
//   app       The tenant's own OMARI inbox, as a normal `messages` row on the
//             tenant's listing, so the tenant can reply in the app and the
//             reply shows up in the landlord's tenant thread. Only for an
//             account linked by linkedAccounts() below. 'delivered'.
//   whatsapp  Opened on the landlord's own phone with the text filled in
//   sms       (wa.me / sms: links built in the browser). OMARI never learns
//             whether the landlord actually pressed send, so these are only
//             ever recorded as 'opened'.
//
// Rent reminders are always per tenant and cover every charge that tenant
// still owes, each listed with its own Paybill account number, because the
// Paybill reconciliation flow allocates a receipt by exact invoice reference
// (server/routes/landlord-mpesa.js). The amounts come from addRentBalances(),
// the same balance the Rent view shows, so a partly paid charge is reminded
// for what's left, not its full amount.

import { db } from './db.js';
import { sendMail } from './mailer.js';
import { renderEmailHtml, escapeHtml } from './emailTemplates.js';
import { addRentBalances } from './rentPayments.js';
import { publishMessageCreated } from './routes/messages.js';
import { logLandlordActivity } from './landlordActivity.js';
import { reportError } from './errors.js';

export const MAX_BODY_LENGTH = 2000;
// Most tenants one broadcast or one bulk reminder run may email. Every one of
// these emails goes out from OMARI's own address, so a runaway send damages
// delivery for every landlord, not just this one. A bulk reminder run with
// more tenants than this reminds the first batch; running it again reaches
// the rest, since the first batch is then inside its cooldown.
export const BROADCAST_CAP = 50;
// A landlord can't email or in-app remind the same tenant again within this
// window. WhatsApp and SMS are exempt: they go from the landlord's own phone.
export const REMINDER_COOLDOWN_HOURS = 24;
// Automatic reminders: at most one every few days per tenant, at most a few
// per charge, and only in daytime Nairobi hours.
export const AUTO_REMINDER_INTERVAL_DAYS = 3;
export const AUTO_REMINDER_MAX_PER_CHARGE = 3;
export const AUTO_REMINDER_START_HOUR = 8;
export const AUTO_REMINDER_END_HOUR = 20;
const AUTO_REMINDER_SWEEP_LIMIT = 200;
const SEND_CONCURRENCY = 4;
const CURRENT_TENANT_STATUSES = ['active', 'notice'];
export const MANUAL_CHANNELS = ['whatsapp', 'sms'];

// ── Dates (Kenya time) ──────────────────────────────────────────────────────
// Due dates are Kenyan calendar dates, so "today" is Nairobi's date, not the
// server's: a UTC server would otherwise call a charge overdue three hours
// late every day.
const NAIROBI_DATE = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Nairobi', year: 'numeric', month: '2-digit', day: '2-digit',
});
const NAIROBI_HOUR = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Nairobi', hour: '2-digit', hourCycle: 'h23' });

export function nairobiDate(now = new Date()) {
  return NAIROBI_DATE.format(now);
}

export function nairobiHour(now = new Date()) {
  return Number(NAIROBI_HOUR.format(now));
}

// rent_payments.due_date is a DATE column. node-postgres turns one into a JS
// Date at local midnight built from the stored digits, so local getters give
// back exactly the stored date (same reasoning as yearMonth() in
// server/routes/landlord.js). Strings pass through.
export function dateOnly(value) {
  if (!value) return null;
  if (typeof value === 'string') return value.slice(0, 10);
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
  }
  return null;
}

// ── Text ────────────────────────────────────────────────────────────────────
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function formatKes(amount) {
  return `KES ${Math.round(Number(amount) || 0).toLocaleString('en-KE')}`;
}

export function periodLabel(period) {
  const match = /^(\d{4})-(\d{2})$/.exec(String(period || ''));
  if (!match || !MONTHS[Number(match[2]) - 1]) return String(period || 'Rent');
  return `${MONTHS[Number(match[2]) - 1]} ${match[1]}`;
}

export function dayLabel(value) {
  const date = dateOnly(value);
  if (!date) return '';
  const [year, month, day] = date.split('-').map(Number);
  return `${day} ${MONTHS[month - 1].slice(0, 3)} ${year}`;
}

export function firstName(name) {
  return String(name || '').trim().split(/\s+/)[0] || '';
}

export function propertyLabel(listingTitle, unitLabel) {
  const title = String(listingTitle || '').trim() || 'your home';
  const unit = String(unitLabel || '').trim();
  return unit ? `${title} (${unit})` : title;
}

export function chargeState(dueDate, today) {
  const due = dateOnly(dueDate);
  if (!due) return 'due now';
  if (due < today) return `overdue since ${dayLabel(due)}`;
  if (due === today) return 'due today';
  return `due ${dayLabel(due)}`;
}

export function rentReminderText({ tenantName, landlordName, property, charges, paybillShortcode, today }) {
  const total = charges.reduce((sum, charge) => sum + Number(charge.remaining_balance || 0), 0);
  const lines = charges.map(charge => {
    const account = paybillShortcode && charge.payment_reference ? `, account no. ${charge.payment_reference}` : '';
    return `- ${periodLabel(charge.period)}: ${formatKes(charge.remaining_balance)}, ${chargeState(charge.due_date, today)}${account}`;
  });
  const howToPay = paybillShortcode
    ? `Pay by M-Pesa to Paybill ${paybillShortcode}, using the account number shown for each month.`
    : 'Please pay as usual and keep your M-Pesa confirmation message.';
  return [
    `Hi ${firstName(tenantName) || 'there'}, this is a rent reminder from ${landlordName || 'your landlord'} for ${property}.`,
    '',
    `Balance: ${formatKes(total)}`,
    ...lines,
    '',
    howToPay,
    'If you have already paid, please ignore this message or reply with your M-Pesa code. Thank you.',
  ].join('\n');
}

export function cleanMessageBody(value) {
  const body = typeof value === 'string' ? value.replace(/\r\n/g, '\n').trim() : '';
  if (!body) return { error: 'Write a message first' };
  if (body.length > MAX_BODY_LENGTH) return { error: `Messages can be at most ${MAX_BODY_LENGTH} characters` };
  return { body };
}

export function normalizeEmail(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return email || null;
}

// For tenants.email. Blank means "no email", not an error.
export function cleanTenantEmail(value) {
  if (value === undefined || value === null) return { ok: true, email: null };
  if (typeof value !== 'string') return { ok: false };
  const email = normalizeEmail(value);
  if (!email) return { ok: true, email: null };
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false };
  return { ok: true, email };
}

// ── Channel bookkeeping ─────────────────────────────────────────────────────
// A reminder only counts toward a cooldown when it actually reached the
// tenant through OMARI. A logged-only or failed email reached nobody, so it
// mustn't lock the landlord out of trying again.
export function reachedTenant(row) {
  const channels = row.channels || {};
  return channels.email === 'sent' || channels.app === 'delivered';
}

function latest(rows, predicate) {
  return rows.filter(predicate).reduce((max, row) => Math.max(max, new Date(row.created_at).getTime()), 0);
}

export function manualCooldownUntil(history, now = new Date()) {
  const last = latest(history, reachedTenant);
  if (!last) return null;
  const until = last + REMINDER_COOLDOWN_HOURS * 3600 * 1000;
  return until > now.getTime() ? new Date(until) : null;
}

export function autoReminderDue(history, dueChargeIds, now = new Date()) {
  if (!dueChargeIds.length) return false;
  const lastAttempt = latest(history, row => row.trigger === 'auto' || reachedTenant(row));
  if (lastAttempt && now.getTime() - lastAttempt < AUTO_REMINDER_INTERVAL_DAYS * 86400 * 1000) return false;
  return dueChargeIds.some(id => history.filter(row =>
    row.trigger === 'auto' && (row.rent_payment_ids || []).map(Number).includes(Number(id))
  ).length < AUTO_REMINDER_MAX_PER_CHARGE);
}

export function presentTenantMessage(row) {
  return {
    id: `tm-${row.id}`,
    tm_id: row.id,
    tenant_id: row.tenant_id,
    direction: 'out',
    source: 'omari',
    kind: row.kind,
    trigger: row.trigger,
    audience: row.audience,
    body: row.body,
    channels: row.channels || {},
    amount_due: row.amount_due == null ? null : Number(row.amount_due),
    rent_payment_ids: (row.rent_payment_ids || []).map(Number),
    created_at: row.created_at,
  };
}

// ── Lookups ─────────────────────────────────────────────────────────────────
// In-app delivery only goes to an account that was created through Google
// sign-in with exactly the tenant's email. Email/password sign-up never
// proves the person owns the address (there is no verification step), so
// matching on email alone would let anyone who registered with a tenant's
// address read that tenant's messages and rent balances. A tenant without
// such an account still gets every message by email.
export async function linkedAccounts(tenants, dbOrTrx = db) {
  const emails = [...new Set(tenants.map(t => normalizeEmail(t.email)).filter(Boolean))];
  const linked = new Map();
  if (!emails.length) return linked;
  const users = await dbOrTrx('users')
    .whereIn(dbOrTrx.raw('lower(email)'), emails)
    .where({ provider: 'google', suspended: false })
    .select('id', 'email', 'name');
  const byEmail = new Map(users.map(user => [normalizeEmail(user.email), user]));
  for (const tenant of tenants) {
    const user = byEmail.get(normalizeEmail(tenant.email));
    if (user && Number(user.id) !== Number(tenant.landlord_id)) linked.set(tenant.id, user);
  }
  return linked;
}

export async function currentTenants(landlordId, { tenantIds = null } = {}, dbOrTrx = db) {
  let query = dbOrTrx('tenants').where({ landlord_id: landlordId }).whereIn('status', CURRENT_TENANT_STATUSES);
  if (tenantIds) query = query.whereIn('id', tenantIds);
  return query.orderBy('name', 'asc');
}

export function isCurrentTenant(tenant) {
  return CURRENT_TENANT_STATUSES.includes(tenant?.status);
}

export async function listingTitles(listingIds, dbOrTrx = db) {
  const ids = [...new Set(listingIds.filter(id => id != null))];
  if (!ids.length) return new Map();
  const rows = await dbOrTrx('listings').whereIn('id', ids).select('id', 'title');
  return new Map(rows.map(row => [row.id, row.title]));
}

// Every charge each tenant still owes, oldest first. A 'paid' row never has
// anything left (mark-paid refuses invoices with Paybill allocations, and a
// fully allocated invoice is settled), so it's filtered out in SQL.
export async function unpaidChargesByTenant(landlordId, tenantIds, dbOrTrx = db) {
  const byTenant = new Map();
  if (!tenantIds.length) return byTenant;
  const rows = await dbOrTrx('rent_payments')
    .where({ landlord_id: landlordId })
    .whereIn('tenant_id', tenantIds)
    .whereNot({ status: 'paid' })
    .select('id', 'tenant_id', 'amount', 'status', 'period', 'due_date', 'payment_reference');
  const balanced = await addRentBalances(rows, dbOrTrx);
  for (const row of balanced) {
    if (!(row.remaining_balance > 0)) continue;
    const list = byTenant.get(row.tenant_id) || [];
    list.push({
      id: row.id,
      period: row.period,
      due_date: dateOnly(row.due_date),
      amount: Number(row.amount),
      remaining_balance: row.remaining_balance,
      payment_reference: row.payment_reference,
    });
    byTenant.set(row.tenant_id, list);
  }
  for (const list of byTenant.values()) {
    list.sort((a, b) => String(a.due_date).localeCompare(String(b.due_date)) || a.id - b.id);
  }
  return byTenant;
}

export async function reminderHistoryByTenant(tenantIds, dbOrTrx = db) {
  const byTenant = new Map();
  if (!tenantIds.length) return byTenant;
  const rows = await dbOrTrx('tenant_messages')
    .whereIn('tenant_id', tenantIds)
    .where({ kind: 'rent_reminder' })
    .where('created_at', '>', dbOrTrx.raw("now() - interval '180 days'"))
    .select('id', 'tenant_id', 'trigger', 'channels', 'rent_payment_ids', 'created_at');
  for (const row of rows) {
    const list = byTenant.get(row.tenant_id) || [];
    list.push(row);
    byTenant.set(row.tenant_id, list);
  }
  return byTenant;
}

// Only a Paybill whose Safaricom URL registration succeeded with the
// landlord's own Daraja credentials goes into a reminder. A shortcode that
// was typed in but never registered could be a typo, and telling tenants to
// pay into it would send real rent to the wrong business.
export async function registeredPaybill(landlordId, dbOrTrx = db) {
  const account = await dbOrTrx('landlord_mpesa_accounts')
    .where({ landlord_id: landlordId, registration_status: 'registered' })
    .select('shortcode')
    .first();
  return account?.shortcode || null;
}

export async function getReminderSettings(landlordId, dbOrTrx = db) {
  const row = await dbOrTrx('landlord_reminder_settings').where({ landlord_id: landlordId }).first();
  return { auto_remind: !!row?.auto_remind };
}

export async function setReminderSettings(landlordId, { auto_remind }, dbOrTrx = db) {
  const existing = await dbOrTrx('landlord_reminder_settings').where({ landlord_id: landlordId }).first();
  if (existing) {
    await dbOrTrx('landlord_reminder_settings').where({ id: existing.id }).update({ auto_remind, updated_at: new Date() });
  } else {
    await dbOrTrx('landlord_reminder_settings').insert({ landlord_id: landlordId, auto_remind });
  }
  return getReminderSettings(landlordId, dbOrTrx);
}

// ── Delivery ────────────────────────────────────────────────────────────────
function tenantEmail({ to, subject, heading, body, landlord }) {
  const landlordName = landlord.name || 'Your landlord';
  const who = escapeHtml(landlordName);
  return {
    to,
    subject,
    text: `${body}\n\n--\nSent by ${landlordName} through OMARI. Reply to this email to reach them directly.`,
    html: renderEmailHtml({
      preheader: escapeHtml(body.replace(/\s+/g, ' ').slice(0, 110)),
      heading: escapeHtml(heading),
      bodyHtml: escapeHtml(body).replace(/\n/g, '<br>'),
      footerHtml: `Sent by ${who} through OMARI.<br>Reply to this email to reach ${who} directly.`,
    }),
    replyTo: landlord.email || undefined,
  };
}

// Sends one message to one tenant on every automatic channel it has (email,
// linked OMARI inbox) and records the outcome. Never throws for a delivery
// failure: a failed email is recorded as 'failed' on the row, so the
// landlord sees it in the thread instead of the whole request failing.
export async function deliverToTenant({
  landlord, tenant, listingTitle, linkedUser = null, body,
  kind = 'message', trigger = 'manual', audience = 'tenant',
  rentPaymentIds = null, amountDue = null,
}, dbOrTrx = db) {
  const property = propertyLabel(listingTitle, tenant.unit_label);
  const reminder = kind === 'rent_reminder';
  const subject = reminder
    ? `Rent reminder: ${formatKes(amountDue)} for ${property}`
    : `Message from ${landlord.name || 'your landlord'} about ${property}`;
  const heading = reminder ? 'Rent reminder' : `A message about ${property}`;

  const channels = {};
  const email = normalizeEmail(tenant.email);
  if (email) {
    try {
      const result = await sendMail(tenantEmail({ to: email, subject, heading, body, landlord }));
      channels.email = result?.devMode ? 'logged' : 'sent';
    } catch (err) {
      channels.email = 'failed';
      reportError(err, { route: 'tenant message email', userId: landlord.id, detail: `tenant ${tenant.id}` });
    }
  }

  let appMessageId = null;
  if (linkedUser) {
    try {
      const [{ id }] = await dbOrTrx('messages').insert({
        sender_id: landlord.id, recipient_id: linkedUser.id, listing_id: tenant.listing_id, body,
      }).returning('id');
      appMessageId = id;
      channels.app = 'delivered';
      await publishMessageCreated({
        id, sender_id: landlord.id, recipient_id: linkedUser.id, listing_id: tenant.listing_id,
        provider_id: null, request_id: null,
      });
    } catch (err) {
      // Same reason as the email branch above -- a failure here must not
      // throw the whole send, or an already-sent email (channels.email
      // above) would get silently lost with no tenant_messages row at all,
      // and a landlord retry would email the tenant a duplicate.
      channels.app = 'failed';
      reportError(err, { route: 'tenant message in-app delivery', userId: landlord.id, detail: `tenant ${tenant.id}` });
    }
  }

  const [row] = await dbOrTrx('tenant_messages').insert({
    landlord_id: landlord.id,
    tenant_id: tenant.id,
    kind, trigger, audience, body,
    channels: JSON.stringify(channels),
    rent_payment_ids: rentPaymentIds ? JSON.stringify(rentPaymentIds.map(Number)) : null,
    amount_due: amountDue,
    app_message_id: appMessageId,
  }).returning('*');
  return row;
}

// Records a message the landlord is sending from their own phone (WhatsApp
// or SMS). Nothing leaves OMARI; this only keeps the thread complete.
export async function recordManualSend({
  landlordId, tenant, channel, body, kind = 'message',
  rentPaymentIds = null, amountDue = null,
}, dbOrTrx = db) {
  const [row] = await dbOrTrx('tenant_messages').insert({
    landlord_id: landlordId,
    tenant_id: tenant.id,
    kind, trigger: 'manual', audience: 'tenant', body,
    channels: JSON.stringify({ [channel]: 'opened' }),
    rent_payment_ids: rentPaymentIds ? JSON.stringify(rentPaymentIds.map(Number)) : null,
    amount_due: amountDue,
  }).returning('*');
  return row;
}

export async function mapWithConcurrency(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

export function countChannels(rows) {
  const counts = { sent: 0, logged: 0, failed: 0, app: 0 };
  for (const row of rows) {
    const channels = row.channels || {};
    if (channels.email === 'sent') counts.sent++;
    else if (channels.email === 'logged') counts.logged++;
    else if (channels.email === 'failed') counts.failed++;
    if (channels.app === 'delivered') counts.app++;
  }
  return counts;
}

// ── Rent reminders ──────────────────────────────────────────────────────────
// Everything a reminder run needs about each current tenant who owes rent.
// dueOnly limits it to tenants with at least one charge due today or earlier
// (bulk and automatic reminders never nag about rent that isn't due yet; a
// landlord can still remind one tenant early by hand).
export async function planRentReminders(landlordId, { now = new Date(), tenantIds = null, dueOnly = true } = {}, dbOrTrx = db) {
  const today = nairobiDate(now);
  const tenants = await currentTenants(landlordId, { tenantIds }, dbOrTrx);
  const charges = await unpaidChargesByTenant(landlordId, tenants.map(t => t.id), dbOrTrx);
  const owing = tenants
    .map(tenant => {
      const all = charges.get(tenant.id) || [];
      return { tenant, charges: all, dueCharges: all.filter(charge => charge.due_date && charge.due_date <= today) };
    })
    .filter(item => item.charges.length && (!dueOnly || item.dueCharges.length));
  const owingTenants = owing.map(item => item.tenant);
  const [links, history, titles] = await Promise.all([
    linkedAccounts(owingTenants, dbOrTrx),
    reminderHistoryByTenant(owingTenants.map(t => t.id), dbOrTrx),
    listingTitles(owingTenants.map(t => t.listing_id), dbOrTrx),
  ]);
  return owing.map(item => ({
    ...item,
    linkedUser: links.get(item.tenant.id) || null,
    history: history.get(item.tenant.id) || [],
    listingTitle: titles.get(item.tenant.listing_id) || null,
    today,
  }));
}

export function reminderForPlan(plan, { landlordName, paybillShortcode }) {
  const amountDue = plan.charges.reduce((sum, charge) => sum + Number(charge.remaining_balance || 0), 0);
  const text = rentReminderText({
    tenantName: plan.tenant.name,
    landlordName,
    property: propertyLabel(plan.listingTitle, plan.tenant.unit_label),
    charges: plan.charges,
    paybillShortcode,
    today: plan.today,
  });
  return { text, amountDue, rentPaymentIds: plan.charges.map(charge => charge.id) };
}

export function hasAutomaticChannel(plan) {
  return !!normalizeEmail(plan.tenant.email) || !!plan.linkedUser;
}

// Reminds every eligible tenant of one landlord through OMARI's own channels.
// `eligible(plan)` decides who's due a reminder (the manual cooldown for a
// landlord's own bulk run, autoReminderDue() for the automatic sweep).
export async function remindOwingTenants(landlordId, { now = new Date(), trigger = 'manual', limit = BROADCAST_CAP, eligible }, dbOrTrx = db) {
  const plans = await planRentReminders(landlordId, { now }, dbOrTrx);
  const unreachable = [];
  const skippedRecent = [];
  const toSend = [];
  for (const plan of plans) {
    if (!hasAutomaticChannel(plan)) {
      unreachable.push({ tenant_id: plan.tenant.id, name: plan.tenant.name, phone: plan.tenant.phone });
    } else if (!eligible(plan)) {
      skippedRecent.push(plan.tenant.id);
    } else {
      toSend.push(plan);
    }
  }
  const batch = toSend.slice(0, Math.max(0, limit));
  if (!batch.length) {
    return { rows: [], unreachable, skipped_recent: skippedRecent.length, remaining: toSend.length };
  }
  const [landlord, paybillShortcode] = await Promise.all([
    dbOrTrx('users').where({ id: landlordId }).select('id', 'name', 'email').first(),
    registeredPaybill(landlordId, dbOrTrx),
  ]);
  const rows = await mapWithConcurrency(batch, SEND_CONCURRENCY, plan => {
    const { text, amountDue, rentPaymentIds } = reminderForPlan(plan, { landlordName: landlord?.name, paybillShortcode });
    return deliverToTenant({
      landlord, tenant: plan.tenant, listingTitle: plan.listingTitle, linkedUser: plan.linkedUser,
      body: text, kind: 'rent_reminder', trigger, rentPaymentIds, amountDue,
    }, dbOrTrx);
  });
  return { rows, unreachable, skipped_recent: skippedRecent.length, remaining: toSend.length - batch.length };
}

// The hourly sweep (server/index.js). For every landlord who turned
// automatic reminders on: each current tenant with rent due today or
// earlier gets an email/in-app reminder, then another every
// AUTO_REMINDER_INTERVAL_DAYS while it stays unpaid, at most
// AUTO_REMINDER_MAX_PER_CHARGE automatic reminders per charge, and only
// between 08:00 and 20:00 Nairobi time. WhatsApp/SMS are never automatic:
// they need the landlord's own phone.
export async function sendAutomaticRentReminders({ now = new Date(), limit = AUTO_REMINDER_SWEEP_LIMIT } = {}, dbOrTrx = db) {
  const hour = nairobiHour(now);
  if (hour < AUTO_REMINDER_START_HOUR || hour >= AUTO_REMINDER_END_HOUR) return { reminded: 0, quiet_hours: true };
  const landlordIds = await dbOrTrx('landlord_reminder_settings').where({ auto_remind: true }).pluck('landlord_id');
  let reminded = 0;
  for (const landlordId of landlordIds) {
    if (reminded >= limit) break;
    try {
      const result = await remindOwingTenants(landlordId, {
        now,
        trigger: 'auto',
        limit: Math.min(BROADCAST_CAP, limit - reminded),
        eligible: plan => autoReminderDue(plan.history, plan.dueCharges.map(charge => charge.id), now),
      }, dbOrTrx);
      if (result.rows.length) {
        reminded += result.rows.length;
        await logLandlordActivity(dbOrTrx, landlordId, 'rent_reminders_auto', {
          reminded: result.rows.length, ...countChannels(result.rows),
        });
      }
    } catch (err) {
      reportError(err, { route: 'automatic rent reminders', userId: landlordId });
    }
  }
  return { reminded };
}
