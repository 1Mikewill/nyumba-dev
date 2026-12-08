// Turns Meta lead-ad webhooks into CRM leads.
//
// Meta's webhook only says "lead X was submitted on Page Y"; the person's
// answers have to be fetched from the Graph API with that Page's token.
// Every notification is recorded in meta_webhook_events first, keyed by the
// lead's id, so a webhook Meta retries (it does, on any slow or failed
// response) never files the same lead twice, and one that fails part-way
// (Graph down, token expired) is retried later by retryFailedMetaEvents().

import { reportError } from './errors.js';
import { fetchLead } from './metaGraph.js';
import { decryptToken } from './metaTokens.js';
import { createExternalLead } from './externalLeads.js';

export const MAX_EVENT_ATTEMPTS = 5;

// Lead-form questions use Meta's standard keys for name, phone and email;
// anything else the agent asked goes into the lead's notes, word for word.
const NAME_KEYS = ['full_name', 'name'];
const PHONE_KEYS = ['phone_number', 'phone', 'mobile_number', 'whatsapp_number'];
const EMAIL_KEYS = ['email', 'email_address'];

function firstValue(fieldData, keys) {
  for (const key of keys) {
    const f = fieldData.find(x => String(x.name || '').toLowerCase() === key);
    const v = f && Array.isArray(f.values) ? f.values.find(Boolean) : null;
    if (v) return String(v).trim();
  }
  return null;
}

function prettyKey(key) {
  const s = String(key).replace(/_/g, ' ').trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function parseLeadFields(fieldData = []) {
  const data = Array.isArray(fieldData) ? fieldData : [];
  let name = firstValue(data, NAME_KEYS);
  if (!name) {
    const first = firstValue(data, ['first_name']);
    const last = firstValue(data, ['last_name']);
    name = [first, last].filter(Boolean).join(' ') || null;
  }
  const used = new Set([...NAME_KEYS, ...PHONE_KEYS, ...EMAIL_KEYS, 'first_name', 'last_name']);
  const answers = data
    .filter(f => !used.has(String(f.name || '').toLowerCase()))
    .map(f => `${prettyKey(f.name)}: ${(f.values || []).join(', ')}`)
    .filter(line => !/:\s*$/.test(line));
  return {
    name,
    phone: firstValue(data, PHONE_KEYS),
    email: firstValue(data, EMAIL_KEYS),
    answers,
  };
}

// Pulls each leadgen change out of a Page webhook body:
// { object: 'page', entry: [{ id, changes: [{ field: 'leadgen', value: {...} }] }] }
export function leadgenChanges(body) {
  if (!body || body.object !== 'page' || !Array.isArray(body.entry)) return [];
  const out = [];
  for (const entry of body.entry) {
    for (const change of entry.changes || []) {
      if (change.field !== 'leadgen' || !change.value?.leadgen_id) continue;
      out.push({
        leadgenId: String(change.value.leadgen_id),
        pageId: String(change.value.page_id || entry.id || ''),
        formId: change.value.form_id ? String(change.value.form_id) : null,
        adId: change.value.ad_id ? String(change.value.ad_id) : null,
      });
    }
  }
  return out;
}

// Records each change once. Returns the ids of events that are new.
export async function recordLeadgenEvents(conn, changes) {
  const ids = [];
  for (const c of changes) {
    const rows = await conn('meta_webhook_events')
      .insert({
        kind: 'leadgen', external_id: c.leadgenId, page_id: c.pageId,
        payload: JSON.stringify(c), status: 'pending',
      })
      .onConflict(['kind', 'external_id']).ignore()
      .returning('id');
    if (rows.length) ids.push(rows[0].id ?? rows[0]);
  }
  return ids;
}

async function markEvent(conn, id, fields) {
  await conn('meta_webhook_events').where({ id }).update({ ...fields, updated_at: conn.fn.now() });
}

// Files the lead for one recorded event. Never throws: the outcome is
// written to the event row, so the webhook still answers Meta with 200.
export async function processLeadgenEvent(conn, eventId) {
  const event = await conn('meta_webhook_events').where({ id: eventId }).first();
  if (!event || event.status === 'done' || event.status === 'ignored') return event;
  const change = typeof event.payload === 'string' ? JSON.parse(event.payload) : event.payload;

  const connection = await conn('agent_meta_connections')
    .where({ page_id: change.pageId, status: 'active' })
    .orderBy('id', 'desc')
    .first();
  if (!connection) {
    await markEvent(conn, eventId, { status: 'ignored', error: 'No connected agent for this Page' });
    return conn('meta_webhook_events').where({ id: eventId }).first();
  }

  try {
    const lead = await fetchLead(change.leadgenId, decryptToken(connection.encrypted_token));
    const fields = parseLeadFields(lead.field_data);
    if (!fields.phone) {
      await markEvent(conn, eventId, {
        status: 'ignored', agent_id: connection.agent_id,
        error: 'The form had no phone number, so no lead could be filed',
        attempts: (event.attempts || 0) + 1,
      });
      return conn('meta_webhook_events').where({ id: eventId }).first();
    }
    const formId = lead.form_id ? String(lead.form_id) : change.formId;
    const mapping = formId
      ? await conn('meta_form_listings').where({ agent_id: connection.agent_id, form_id: formId }).first()
      : null;
    const notes = fields.answers.length ? `Form answers:\n${fields.answers.join('\n')}` : null;
    const result = await createExternalLead(conn, {
      agentId: connection.agent_id,
      name: fields.name,
      phone: fields.phone,
      email: fields.email,
      source: lead.platform === 'ig' ? 'instagram_form' : 'facebook_form',
      sourceDetail: mapping?.form_name || lead.ad_name || null,
      metaLeadId: lead.id || change.leadgenId,
      adId: lead.ad_id || change.adId,
      formId,
      campaign: lead.campaign_name || null,
      matchedListingId: mapping?.listing_id || null,
      notes,
    });
    await markEvent(conn, eventId, {
      status: 'done', agent_id: connection.agent_id, lead_id: result?.id || null,
      error: null, attempts: (event.attempts || 0) + 1,
    });
    await conn('agent_meta_connections').where({ id: connection.id }).update({ last_lead_at: conn.fn.now() });
  } catch (err) {
    const attempts = (event.attempts || 0) + 1;
    await markEvent(conn, eventId, {
      status: attempts >= MAX_EVENT_ATTEMPTS ? 'failed' : 'retry',
      agent_id: connection.agent_id, attempts,
      error: String(err.message || err).slice(0, 500),
    });
    if (attempts >= MAX_EVENT_ATTEMPTS) {
      reportError(err, { route: 'metaLeads.processLeadgenEvent', eventId });
    }
  }
  return conn('meta_webhook_events').where({ id: eventId }).first();
}

// Background sweep for events a Graph or token problem left unfiled.
export async function retryFailedMetaEvents(conn, { limit = 50 } = {}) {
  const rows = await conn('meta_webhook_events')
    .where({ kind: 'leadgen' })
    .where(q => q.where({ status: 'retry' })
      // A server restart between recording an event and filing it leaves it
      // 'pending'; pick those up too once they're clearly not in flight.
      .orWhere(p => p.where({ status: 'pending' }).where('created_at', '<', conn.raw("now() - interval '2 minutes'"))))
    .where('attempts', '<', MAX_EVENT_ATTEMPTS)
    .orderBy('id', 'asc')
    .limit(limit)
    .select('id');
  for (const r of rows) await processLeadgenEvent(conn, r.id);
  return rows.length;
}
