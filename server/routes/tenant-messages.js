// /api/landlord/tenant-messages -- the Landlord Portal's tenant messages and
// rent reminders. The delivery rules (channels, cooldowns, who counts as a
// linked OMARI account, what a reminder says) live in
// server/tenantMessaging.js; this file only validates requests, checks
// ownership, and shapes responses.
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { db } from '../db.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { reportError } from '../errors.js';
import { logLandlordActivity } from '../landlordActivity.js';
import {
  BROADCAST_CAP, MANUAL_CHANNELS, cleanMessageBody, currentTenants, isCurrentTenant,
  linkedAccounts, listingTitles, normalizeEmail, deliverToTenant, recordManualSend,
  mapWithConcurrency, countChannels, presentTenantMessage, planRentReminders,
  reminderForPlan, registeredPaybill, manualCooldownUntil, remindOwingTenants,
  getReminderSettings, setReminderSettings, chargeState, hasAutomaticChannel,
} from '../tenantMessaging.js';

const router = Router();
router.use(requireAuth, requireRole('landlord', 'admin'));

// Every send here can email a tenant from OMARI's own address, so it's
// throttled per landlord the same way POST /api/messages is.
const sendLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: Number(process.env.TENANT_MESSAGE_RATE_LIMIT_MAX) || 60,
  keyGenerator: req => String(req.user.id),
  message: { error: 'Too many messages sent. Please try again later.' },
});

const NO_CHANNEL_ERROR = 'There is no email or OMARI account on file for this tenant. Add their email, or send it by WhatsApp or SMS.';

function positiveId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function parseChannel(value) {
  const channel = value === undefined || value === null || value === '' ? 'auto' : value;
  return channel === 'auto' || MANUAL_CHANNELS.includes(channel) ? channel : null;
}

async function ownedTenant(req, res, rawId) {
  const tenantId = positiveId(rawId);
  if (!tenantId) { res.status(400).json({ error: 'tenant_id is required' }); return null; }
  const tenant = await db('tenants').where({ id: tenantId, landlord_id: req.user.id }).first();
  if (!tenant) { res.status(404).json({ error: 'Tenant not found' }); return null; }
  if (!isCurrentTenant(tenant)) { res.status(409).json({ error: 'This tenancy has ended' }); return null; }
  return tenant;
}

async function landlordContact(landlordId) {
  return db('users').where({ id: landlordId }).select('id', 'name', 'email').first();
}

// Messages in the regular OMARI inbox between this landlord and the linked
// accounts of their tenants, on each tenant's own listing: the tenant's
// replies, plus anything either side sent through the normal inbox. Rows a
// tenant_messages row already stands for (app_message_id) are left out so
// nothing shows twice.
async function appConversationRows(landlordId, tenants, links, knownAppIds) {
  const pairs = tenants
    .filter(tenant => links.has(tenant.id))
    .map(tenant => ({ tenantId: tenant.id, userId: links.get(tenant.id).id, listingId: tenant.listing_id }));
  if (!pairs.length) return [];
  const rows = await db('messages')
    .whereNull('provider_id')
    .whereNull('request_id')
    .where(query => {
      for (const pair of pairs) {
        query.orWhere(inner => inner
          .where('listing_id', pair.listingId)
          .andWhere(people => people
            .where({ sender_id: landlordId, recipient_id: pair.userId })
            .orWhere({ sender_id: pair.userId, recipient_id: landlordId })));
      }
    })
    .orderBy('created_at', 'desc')
    .limit(500);
  // messages rows have no tenant_id of their own -- a reply is only ever
  // identified by listing + the other person's user id, so two tenant
  // records on the same listing that resolve to the same linked account
  // (e.g. a duplicate entry, or one person on two leases) are genuinely
  // ambiguous: there is no way to know which tenant record a given reply
  // was "for". Sorting by tenant id first makes the Map's last-write-wins
  // behavior land on the most-recently-added tenant record deterministically,
  // instead of depending on whatever order `tenants` happened to arrive in.
  const tenantFor = new Map(
    [...pairs].sort((a, b) => a.tenantId - b.tenantId).map(pair => [`${pair.listingId}:${pair.userId}`, pair.tenantId])
  );
  return rows
    .filter(row => !knownAppIds.has(row.id))
    .map(row => {
      const outbound = Number(row.sender_id) === Number(landlordId);
      const otherId = outbound ? row.recipient_id : row.sender_id;
      return {
        id: `app-${row.id}`,
        message_id: row.id,
        tenant_id: tenantFor.get(`${row.listing_id}:${otherId}`),
        direction: outbound ? 'out' : 'in',
        source: 'app',
        kind: 'message',
        body: row.body,
        channels: outbound ? { app: 'delivered' } : {},
        read: !!row.read,
        created_at: row.created_at,
      };
    })
    .filter(row => row.tenant_id);
}

// GET /api/landlord/tenant-messages -- every current tenant's conversation:
// what the landlord sent through OMARI (with per-channel outcomes) and, for
// tenants with a linked OMARI account, the in-app conversation including the
// tenant's replies. `contacts` tells the portal which channels each tenant
// can be reached on; `links` lets it keep linked conversations out of the
// generic Inquiries list.
router.get('/', async (req, res) => {
  try {
    const landlordId = req.user.id;
    const tenants = await currentTenants(landlordId);
    const [links, outbound, settings] = await Promise.all([
      linkedAccounts(tenants),
      db('tenant_messages').where({ landlord_id: landlordId }).orderBy('created_at', 'desc').limit(1000),
      getReminderSettings(landlordId),
    ]);
    const currentIds = new Set(tenants.map(t => t.id));
    const knownAppIds = new Set(outbound.map(row => row.app_message_id).filter(Boolean));
    const app = await appConversationRows(landlordId, tenants, links, knownAppIds);
    const messages = [
      ...outbound.filter(row => currentIds.has(row.tenant_id)).map(presentTenantMessage),
      ...app,
    ].sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
    res.json({
      messages,
      contacts: tenants.map(tenant => ({
        tenant_id: tenant.id,
        has_email: !!normalizeEmail(tenant.email),
        app_linked: links.has(tenant.id),
      })),
      links: tenants.filter(t => links.has(t.id)).map(t => ({ tenant_id: t.id, user_id: links.get(t.id).id, listing_id: t.listing_id })),
      settings,
    });
  } catch (err) { reportError(err, { route: 'GET /api/landlord/tenant-messages', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// POST /api/landlord/tenant-messages
//   { tenant_id, body, channel }            one tenant. channel 'auto' (the
//                                           default) sends by email and/or the
//                                           tenant's OMARI inbox; 'whatsapp' or
//                                           'sms' only records a message the
//                                           landlord is sending from their phone.
//   { scope: 'all'|'listing', listing_id, body }
//                                           every current tenant (of one
//                                           listing), by email/OMARI inbox only.
router.post('/', sendLimit, async (req, res) => {
  try {
    const landlordId = req.user.id;
    const cleaned = cleanMessageBody(req.body?.body);
    if (cleaned.error) return res.status(400).json({ error: cleaned.error });
    const channel = parseChannel(req.body?.channel);
    if (!channel) return res.status(400).json({ error: 'channel must be auto, whatsapp or sms' });

    const scope = req.body?.scope;
    if (scope !== undefined) {
      if (scope !== 'all' && scope !== 'listing') return res.status(400).json({ error: 'scope must be "all" or "listing"' });
      if (channel !== 'auto') return res.status(400).json({ error: 'A message to several tenants goes by email and OMARI inbox only' });
      let tenants = await currentTenants(landlordId);
      let listingId = null;
      if (scope === 'listing') {
        listingId = positiveId(req.body?.listing_id);
        if (!listingId) return res.status(400).json({ error: 'listing_id is required for scope "listing"' });
        const owns = await db('listings').where({ id: listingId, agent_id: landlordId }).first();
        if (!owns) return res.status(403).json({ error: 'Not your property' });
        tenants = tenants.filter(t => t.listing_id === listingId);
      }
      if (!tenants.length) return res.status(400).json({ error: 'There are no current tenants to message' });
      const links = await linkedAccounts(tenants);
      const reachable = tenants.filter(t => normalizeEmail(t.email) || links.has(t.id));
      const unreachable = tenants
        .filter(t => !normalizeEmail(t.email) && !links.has(t.id))
        .map(t => ({ tenant_id: t.id, name: t.name, phone: t.phone }));
      if (reachable.length > BROADCAST_CAP) {
        return res.status(400).json({ error: `This would email ${reachable.length} tenants, but one message can reach at most ${BROADCAST_CAP}. Send it one property at a time.` });
      }
      const [landlord, titles] = await Promise.all([
        landlordContact(landlordId),
        listingTitles(reachable.map(t => t.listing_id)),
      ]);
      const rows = await mapWithConcurrency(reachable, 4, tenant => deliverToTenant({
        landlord, tenant, listingTitle: titles.get(tenant.listing_id), linkedUser: links.get(tenant.id) || null,
        body: cleaned.body, audience: scope,
      }));
      const counts = countChannels(rows);
      await logLandlordActivity(db, landlordId, 'tenant_broadcast', {
        scope, listing_id: listingId, reached: rows.length, unreachable: unreachable.length, ...counts,
      });
      return res.status(201).json({ reached: rows.length, ...counts, unreachable, messages: rows.map(presentTenantMessage) });
    }

    const tenant = await ownedTenant(req, res, req.body?.tenant_id);
    if (!tenant) return;
    let row;
    if (channel === 'auto') {
      const linkedUser = (await linkedAccounts([tenant])).get(tenant.id) || null;
      if (!normalizeEmail(tenant.email) && !linkedUser) return res.status(422).json({ error: NO_CHANNEL_ERROR, code: 'no_channel' });
      const [landlord, titles] = await Promise.all([landlordContact(landlordId), listingTitles([tenant.listing_id])]);
      row = await deliverToTenant({ landlord, tenant, listingTitle: titles.get(tenant.listing_id), linkedUser, body: cleaned.body });
    } else {
      row = await recordManualSend({ landlordId, tenant, channel, body: cleaned.body });
    }
    await logLandlordActivity(db, landlordId, 'tenant_message_sent', {
      tenant_id: tenant.id, name: tenant.name, listing_id: tenant.listing_id, channels: row.channels,
    });
    res.status(201).json({ message: presentTenantMessage(row) });
  } catch (err) { reportError(err, { route: 'POST /api/landlord/tenant-messages', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// POST /api/landlord/tenant-messages/:id/channels { channel: 'whatsapp'|'sms' }
// -- the landlord also sent an existing message from their own phone.
router.post('/:id/channels', async (req, res) => {
  try {
    const id = positiveId(req.params.id);
    if (!id) return res.status(404).json({ error: 'Message not found' });
    const channel = req.body?.channel;
    if (!MANUAL_CHANNELS.includes(channel)) return res.status(400).json({ error: 'channel must be whatsapp or sms' });
    const row = await db('tenant_messages').where({ id, landlord_id: req.user.id }).first();
    if (!row) return res.status(404).json({ error: 'Message not found' });
    const channels = { ...(row.channels || {}), [channel]: 'opened' };
    const [updated] = await db('tenant_messages').where({ id: row.id })
      .update({ channels: JSON.stringify(channels) }).returning('*');
    res.json({ message: presentTenantMessage(updated) });
  } catch (err) { reportError(err, { route: 'POST /api/landlord/tenant-messages/:id/channels', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

async function reminderPlanFor(req, res, rawTenantId) {
  const tenant = await ownedTenant(req, res, rawTenantId);
  if (!tenant) return null;
  const [plan] = await planRentReminders(req.user.id, { tenantIds: [tenant.id], dueOnly: false });
  if (!plan) { res.status(409).json({ error: 'This tenant has no unpaid rent right now', code: 'nothing_due' }); return null; }
  return plan;
}

// GET /api/landlord/tenant-messages/reminders/preview?tenant_id= -- the
// reminder text OMARI would send this tenant now, for the composer to show
// and the landlord to edit, plus whether a send would be refused for the
// cooldown.
router.get('/reminders/preview', async (req, res) => {
  try {
    const plan = await reminderPlanFor(req, res, req.query.tenant_id);
    if (!plan) return;
    const [landlord, paybillShortcode] = await Promise.all([landlordContact(req.user.id), registeredPaybill(req.user.id)]);
    const { text, amountDue } = reminderForPlan(plan, { landlordName: landlord?.name, paybillShortcode });
    res.json({
      text,
      amount_due: amountDue,
      paybill: paybillShortcode,
      charges: plan.charges.map(charge => ({ ...charge, state: chargeState(charge.due_date, plan.today) })),
      cooldown_until: manualCooldownUntil(plan.history),
      channels: { email: !!normalizeEmail(plan.tenant.email), app: !!plan.linkedUser },
    });
  } catch (err) { reportError(err, { route: 'GET /api/landlord/tenant-messages/reminders/preview', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// POST /api/landlord/tenant-messages/reminders { tenant_id, body?, channel }
// -- remind one tenant of everything they owe. body is the landlord's edited
// text; without it OMARI's own reminder text goes out. Email/OMARI inbox
// reminders are limited to one per tenant per REMINDER_COOLDOWN_HOURS.
router.post('/reminders', sendLimit, async (req, res) => {
  try {
    const channel = parseChannel(req.body?.channel);
    if (!channel) return res.status(400).json({ error: 'channel must be auto, whatsapp or sms' });
    let custom = null;
    if (req.body?.body !== undefined && req.body?.body !== null && req.body?.body !== '') {
      const cleaned = cleanMessageBody(req.body.body);
      if (cleaned.error) return res.status(400).json({ error: cleaned.error });
      custom = cleaned.body;
    }
    const plan = await reminderPlanFor(req, res, req.body?.tenant_id);
    if (!plan) return;
    const landlordId = req.user.id;
    const [landlord, paybillShortcode] = await Promise.all([landlordContact(landlordId), registeredPaybill(landlordId)]);
    const { text, amountDue, rentPaymentIds } = reminderForPlan(plan, { landlordName: landlord?.name, paybillShortcode });
    const body = custom || text;

    let row;
    if (channel === 'auto') {
      if (!hasAutomaticChannel(plan)) return res.status(422).json({ error: NO_CHANNEL_ERROR, code: 'no_channel' });
      const cooldownUntil = manualCooldownUntil(plan.history);
      if (cooldownUntil) {
        return res.status(429).json({
          error: 'This tenant already got a rent reminder in the last 24 hours. You can still send one by WhatsApp or SMS.',
          code: 'cooldown',
          cooldown_until: cooldownUntil,
        });
      }
      row = await deliverToTenant({
        landlord, tenant: plan.tenant, listingTitle: plan.listingTitle, linkedUser: plan.linkedUser,
        body, kind: 'rent_reminder', rentPaymentIds, amountDue,
      });
    } else {
      row = await recordManualSend({
        landlordId, tenant: plan.tenant, channel, body, kind: 'rent_reminder', rentPaymentIds, amountDue,
      });
    }
    await logLandlordActivity(db, landlordId, 'rent_reminder_sent', {
      tenant_id: plan.tenant.id, name: plan.tenant.name, listing_id: plan.tenant.listing_id,
      amount_due: amountDue, channels: row.channels, trigger: 'manual',
    });
    res.status(201).json({ message: presentTenantMessage(row) });
  } catch (err) { reportError(err, { route: 'POST /api/landlord/tenant-messages/reminders', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// POST /api/landlord/tenant-messages/reminders/bulk -- remind every current
// tenant with rent due today or earlier, by email/OMARI inbox. Tenants
// reminded in the last 24 hours are skipped; tenants OMARI can't reach come
// back in `unreachable` so the portal can offer WhatsApp for each.
router.post('/reminders/bulk', sendLimit, async (req, res) => {
  try {
    const landlordId = req.user.id;
    const now = new Date();
    const result = await remindOwingTenants(landlordId, {
      now,
      trigger: 'manual',
      eligible: plan => !manualCooldownUntil(plan.history, now),
    });
    const counts = countChannels(result.rows);
    if (result.rows.length) {
      await logLandlordActivity(db, landlordId, 'rent_reminders_bulk', {
        reminded: result.rows.length, ...counts,
        skipped_recent: result.skipped_recent, unreachable: result.unreachable.length,
      });
    }
    res.status(201).json({
      reminded: result.rows.length,
      ...counts,
      skipped_recent: result.skipped_recent,
      remaining: result.remaining,
      unreachable: result.unreachable,
      messages: result.rows.map(presentTenantMessage),
    });
  } catch (err) { reportError(err, { route: 'POST /api/landlord/tenant-messages/reminders/bulk', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

router.get('/settings', async (req, res) => {
  try {
    res.json(await getReminderSettings(req.user.id));
  } catch (err) { reportError(err, { route: 'GET /api/landlord/tenant-messages/settings', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

router.put('/settings', async (req, res) => {
  try {
    if (typeof req.body?.auto_remind !== 'boolean') return res.status(400).json({ error: 'auto_remind must be true or false' });
    const settings = await setReminderSettings(req.user.id, { auto_remind: req.body.auto_remind });
    await logLandlordActivity(db, req.user.id, 'reminder_settings_changed', { auto_remind: settings.auto_remind });
    res.json(settings);
  } catch (err) { reportError(err, { route: 'PUT /api/landlord/tenant-messages/settings', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

export default router;
