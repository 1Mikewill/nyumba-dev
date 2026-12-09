// Reports CRM progress back to Meta (phase 3 of the Meta lead automation), so
// lead ads learn which people actually turn into viewings and deals rather
// than optimising for anyone who fills in a form.
//
// Two kinds of lead have something Meta can match on:
//  - Facebook/Instagram form leads carry Meta's lead id. Each stage goes to
//    the Conversions API as a CRM event (action_source system_generated,
//    custom_data.event_source 'crm', lead_event_source 'OMARI'), named after
//    the stage, including the first "New Inquiry" stage Meta asks for.
//  - Click-to-WhatsApp leads carry a ctwa_clid. Those go as business
//    messaging events (action_source business_messaging, channel whatsapp),
//    which only accept Meta's own event names: LeadSubmitted when the chat
//    starts, QualifiedLead once the agent moves it past New Inquiry.
// Any other lead (typed in by the agent, an OMARI enquiry) has nothing to
// report and is skipped.
//
// Off unless META_CAPI_DATASET_ID and META_CAPI_TOKEN are set. Events are
// queued in capi_events, one per lead and event name, and sent by
// processCapiQueue() (a background sweep), retried with backoff, so a slow
// or failing Meta never slows the CRM. Sending goes through a swappable
// sender so tests never reach Meta.

import { reportError } from './errors.js';
import { graphPost } from './metaGraph.js';

export const CAPI_MAX_ATTEMPTS = 5;

export const CRM_STAGE_EVENT_NAMES = {
  new_inquiry: 'New Inquiry',
  qualified: 'Qualified',
  viewing_booked: 'Viewing Booked',
  viewed: 'Viewed',
  offer_made: 'Offer Made',
  closed: 'Closed',
  lost: 'Lost',
};

export function capiConfigured() {
  return !!(process.env.META_CAPI_DATASET_ID && process.env.META_CAPI_TOKEN);
}

let sender = ({ datasetId, token, payload }) => graphPost(`${datasetId}/events`, { token, body: payload });

export function setCapiSender(fn) {
  const previous = sender;
  sender = fn;
  return () => { sender = previous; };
}

const FORM_SOURCES = ['facebook_form', 'instagram_form'];

// Pure: the event (if any) a lead at a given stage reports to Meta.
export function capiEventFor(lead, stage, { now = new Date(), wabaId = null } = {}) {
  const eventTime = Math.floor(now.getTime() / 1000);
  if (FORM_SOURCES.includes(lead.source) && lead.meta_lead_id && /^\d+$/.test(String(lead.meta_lead_id))) {
    const name = CRM_STAGE_EVENT_NAMES[stage];
    if (!name) return null;
    return {
      kind: 'crm',
      event_name: name,
      payload: {
        event_name: name,
        event_time: eventTime,
        action_source: 'system_generated',
        user_data: { lead_id: Number(lead.meta_lead_id) },
        custom_data: { event_source: 'crm', lead_event_source: 'OMARI' },
      },
    };
  }
  if (lead.ctwa_clid) {
    let name = null;
    if (stage === 'new_inquiry') name = 'LeadSubmitted';
    else if (['qualified', 'viewing_booked', 'viewed', 'offer_made', 'closed'].includes(stage)) name = 'QualifiedLead';
    if (!name) return null;
    const userData = { ctwa_clid: String(lead.ctwa_clid) };
    if (wabaId) userData.whatsapp_business_account_id = String(wabaId);
    return {
      kind: 'messaging',
      event_name: name,
      payload: {
        event_name: name,
        event_time: eventTime,
        action_source: 'business_messaging',
        messaging_channel: 'whatsapp',
        user_data: userData,
      },
    };
  }
  return null;
}

// Queues the event for a lead reaching a stage. Safe to call on every stage
// change: one event per lead per event name, so moving a lead back and forth
// never reports the same step twice. Never throws into the CRM request.
export async function queueLeadStageEvent(conn, leadOrId, stage) {
  if (!capiConfigured()) return null;
  try {
    const lead = typeof leadOrId === 'object' ? leadOrId : await conn('leads').where({ id: leadOrId }).first();
    if (!lead) return null;
    let wabaId = null;
    if (lead.ctwa_clid) {
      const wa = await conn('agent_whatsapp_connections').where({ agent_id: lead.agent_id }).orderBy('id', 'desc').first('waba_id');
      wabaId = wa?.waba_id || null;
    }
    const ev = capiEventFor(lead, stage, { wabaId });
    if (!ev) return null;
    const rows = await conn('capi_events')
      .insert({ lead_id: lead.id, agent_id: lead.agent_id, kind: ev.kind, event_name: ev.event_name, payload: JSON.stringify(ev.payload), status: 'pending' })
      .onConflict(['lead_id', 'event_name']).ignore()
      .returning('id');
    return rows.length ? (rows[0].id ?? rows[0]) : null;
  } catch (err) {
    reportError(err, { route: 'capi.queueLeadStageEvent' });
    return null;
  }
}

function backoffMinutes(attempts) {
  return Math.min(60, 2 ** attempts); // 2, 4, 8, 16, 32 minutes
}

export async function processCapiQueue(conn, { limit = 50 } = {}) {
  if (!capiConfigured()) return { sent: 0, failed: 0 };
  const datasetId = process.env.META_CAPI_DATASET_ID;
  const waDatasetId = process.env.META_CAPI_WHATSAPP_DATASET_ID || datasetId;
  const token = process.env.META_CAPI_TOKEN;
  const rows = await conn('capi_events')
    .whereIn('status', ['pending', 'retry'])
    .where(q => q.whereNull('next_attempt_at').orWhere('next_attempt_at', '<=', conn.fn.now()))
    .orderBy('id', 'asc')
    .limit(limit);
  let sent = 0;
  let failed = 0;
  for (const row of rows) {
    const event = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
    const attempts = (row.attempts || 0) + 1;
    try {
      const res = await sender({
        datasetId: row.kind === 'messaging' ? waDatasetId : datasetId,
        token,
        payload: { data: [event] },
      });
      await conn('capi_events').where({ id: row.id }).update({
        status: 'sent', attempts, sent_at: conn.fn.now(), last_error: null,
        fbtrace_id: res?.fbtrace_id || null, updated_at: conn.fn.now(),
      });
      sent += 1;
    } catch (err) {
      const final = attempts >= CAPI_MAX_ATTEMPTS;
      await conn('capi_events').where({ id: row.id }).update({
        status: final ? 'failed' : 'retry', attempts,
        last_error: String(err.message || err).slice(0, 500),
        next_attempt_at: final ? null : conn.raw(`now() + interval '${backoffMinutes(attempts)} minutes'`),
        updated_at: conn.fn.now(),
      });
      failed += 1;
      if (final) reportError(err, { route: 'capi.processCapiQueue', capiEventId: row.id });
    }
  }
  return { sent, failed };
}
