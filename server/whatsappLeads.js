// WhatsApp chats into the Agent CRM (phase 2 of the Meta lead automation).
//
// An agent connects their WhatsApp Business number through Embedded Signup
// with Coexistence, so they keep chatting from the WhatsApp Business app on
// their phone while Meta also sends OMARI each incoming message. Here:
//
//  - each person who messages the number becomes (or adds to) a CRM lead,
//    matched to the listing from the ad they tapped (referral) or the
//    "OMARI listing #123" reference OMARI's own WhatsApp links pre-fill;
//  - every message is kept in whatsapp_messages and shown in the lead detail;
//  - an optional auto-reply asks three quick questions (budget, area, when
//    they want to move) with tap buttons and saves the answers to the lead.
//
// The auto-reply only ever answers a message the person has just sent, so it
// always falls inside WhatsApp's 24-hour customer service window; it never
// starts a conversation. All sending goes through one swappable sender so
// tests never reach Meta.

import { reportError } from './errors.js';
import { graphPost } from './metaGraph.js';
import { decryptToken } from './metaTokens.js';
import { createExternalLead } from './externalLeads.js';
import { normalizeKenyanPhone } from './phone.js';
import { listingIdFromWhatsAppText } from '../shared/lead-sources.js';

const SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000;

let sender = async ({ phoneNumberId, token, payload }) =>
  graphPost(`${phoneNumberId}/messages`, { token, body: payload });

// Tests: setWhatsAppSender(fake) returns a function that restores the real one.
export function setWhatsAppSender(fn) {
  const previous = sender;
  sender = fn;
  return () => { sender = previous; };
}

// ── The qualifier: three questions, answers saved to the lead ──────────────
// Button ids carry the answer so a tap needs no free-text parsing. Button
// titles stay within WhatsApp's 20-character limit.
const BUDGETS = {
  rent: [
    { id: 'q_budget_r1', title: 'Under KES 50k', min: null, max: 50000 },
    { id: 'q_budget_r2', title: 'KES 50k-100k', min: 50000, max: 100000 },
    { id: 'q_budget_r3', title: 'Over KES 100k', min: 100000, max: null },
  ],
  buy: [
    { id: 'q_budget_b1', title: 'Under KES 10M', min: null, max: 10000000 },
    { id: 'q_budget_b2', title: 'KES 10M-30M', min: 10000000, max: 30000000 },
    { id: 'q_budget_b3', title: 'Over KES 30M', min: 30000000, max: null },
  ],
};
const MOVE_IN = [
  { id: 'q_move_1', title: 'This month' },
  { id: 'q_move_2', title: 'In 1-3 months' },
  { id: 'q_move_3', title: 'Just looking' },
];

function buttons(text, list) {
  return {
    type: 'interactive',
    interactive: {
      type: 'button',
      body: { text },
      action: { buttons: list.map(b => ({ type: 'reply', reply: { id: b.id, title: b.title } })) },
    },
  };
}
const textMsg = body => ({ type: 'text', text: { body, preview_url: false } });

function firstName(name) {
  const n = String(name || '').trim().split(/\s+/)[0];
  return n && n.toLowerCase() !== 'new' ? n : '';
}

// What the qualifier says next, given the step it's on and what came in.
// Returns { update, reply, step } — pure, so it can be tested on its own.
export function qualifierStep({ step, inbound, lead, agentName, listingType }) {
  const kind = listingType === 'buy' || listingType === 'land' ? 'buy' : 'rent';
  const who = firstName(lead?.name);
  const agentFirst = firstName(agentName) || 'Your agent';
  if (!step) {
    return {
      step: 'budget',
      update: {},
      reply: buttons(
        `Hi${who ? ' ' + who : ''}, thanks for your message. ${agentFirst} will reply soon. Three quick questions so they can help you faster. What's your ${kind === 'rent' ? 'monthly ' : ''}budget?`,
        BUDGETS[kind]),
    };
  }
  if (step === 'budget') {
    const pick = [...BUDGETS.rent, ...BUDGETS.buy].find(b => b.id === inbound.buttonId);
    if (!pick) return { step, update: {}, reply: null }; // free text mid-question: let the agent handle it
    return {
      step: 'area',
      update: { budget_min: pick.min, budget_max: pick.max },
      reply: textMsg('Which areas work for you? Type one or two, for example Kilimani or Westlands.'),
    };
  }
  if (step === 'area') {
    const area = String(inbound.text || '').trim();
    if (!area) return { step, update: {}, reply: null };
    return {
      step: 'move_in',
      update: { preferred_location: area.slice(0, 200) },
      reply: buttons('When do you want to move or buy?', MOVE_IN),
    };
  }
  if (step === 'move_in') {
    const pick = MOVE_IN.find(b => b.id === inbound.buttonId);
    if (!pick) return { step, update: {}, reply: null };
    return {
      step: 'done',
      update: { move_in: pick.title, auto_qualified_at: new Date() },
      reply: textMsg(`Thanks${who ? ' ' + who : ''}! ${agentFirst} has your answers and will reply shortly.`),
    };
  }
  return { step, update: {}, reply: null };
}

// ── Webhook ────────────────────────────────────────────────────────────────
// { object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages',
//   value: { metadata: { phone_number_id }, contacts: [...], messages: [...] } }] }] }
export function whatsappMessages(body) {
  if (!body || body.object !== 'whatsapp_business_account' || !Array.isArray(body.entry)) return [];
  const out = [];
  for (const entry of body.entry) {
    for (const change of entry.changes || []) {
      if (change.field !== 'messages') continue;
      const v = change.value || {};
      const phoneNumberId = String(v.metadata?.phone_number_id || '');
      const names = new Map((v.contacts || []).map(c => [String(c.wa_id), c.profile?.name || null]));
      for (const m of v.messages || []) {
        if (!m.id || !m.from) continue;
        const reply = m.interactive?.button_reply || m.button || null;
        out.push({
          id: String(m.id),
          phoneNumberId,
          from: String(m.from),
          name: names.get(String(m.from)) || null,
          timestamp: m.timestamp ? new Date(Number(m.timestamp) * 1000) : new Date(),
          type: m.type || 'unknown',
          text: m.text?.body || reply?.title || reply?.text || m.button?.text || null,
          buttonId: m.interactive?.button_reply?.id || m.button?.payload || null,
          referral: m.referral || null,
          raw: m,
        });
      }
    }
  }
  return out;
}

async function logMessage(conn, row) {
  const inserted = await conn('whatsapp_messages')
    .insert(row)
    .onConflict('wa_message_id').ignore()
    .returning('id');
  return inserted.length > 0;
}

export async function handleWhatsAppMessage(conn, msg) {
  // Once per message id, however often Meta retries the webhook.
  const recorded = await conn('meta_webhook_events')
    .insert({ kind: 'whatsapp_message', external_id: msg.id, page_id: msg.phoneNumberId, payload: JSON.stringify(msg.raw), status: 'pending' })
    .onConflict(['kind', 'external_id']).ignore()
    .returning('id');
  if (!recorded.length) return { duplicate: true };
  const eventId = recorded[0].id ?? recorded[0];

  const connection = await conn('agent_whatsapp_connections')
    .where({ phone_number_id: msg.phoneNumberId, status: 'active' })
    .orderBy('id', 'desc')
    .first();
  if (!connection) {
    await conn('meta_webhook_events').where({ id: eventId }).update({ status: 'ignored', error: 'No connected agent for this number', updated_at: conn.fn.now() });
    return { ignored: true };
  }
  const agentId = connection.agent_id;

  try {
    // Where the chat came from: an ad's referral, an OMARI listing link, or neither.
    const ref = msg.referral;
    let source = 'whatsapp';
    let matchedListingId = null;
    const refText = [ref?.headline, ref?.body, msg.text].filter(Boolean).join(' ');
    const listingRef = listingIdFromWhatsAppText(refText);
    if (listingRef) {
      const own = await conn('listings').where({ id: listingRef, agent_id: agentId }).first('id');
      if (own) matchedListingId = own.id;
    }
    if (ref && (ref.source_type === 'ad' || ref.ctwa_clid)) source = 'whatsapp_ad';
    else if (listingRef) source = 'omari_share';

    const lead = await createExternalLead(conn, {
      agentId,
      name: msg.name,
      phone: msg.from,
      source,
      sourceDetail: ref?.headline || null,
      adId: ref?.source_type === 'ad' ? ref.source_id : null,
      ctwaClid: ref?.ctwa_clid || null,
      matchedListingId,
    });
    if (!lead) throw new Error('No usable phone number on the message');

    await logMessage(conn, {
      agent_id: agentId, lead_id: lead.id, connection_id: connection.id, direction: 'in',
      wa_message_id: msg.id, msg_type: msg.type, body: msg.text ? String(msg.text).slice(0, 4000) : null,
      sent_at: msg.timestamp,
    });

    const thread = await conn('whatsapp_threads')
      .insert({ agent_id: agentId, lead_id: lead.id, customer_wa_id: msg.from, last_inbound_at: msg.timestamp })
      .onConflict(['agent_id', 'customer_wa_id'])
      .merge({ lead_id: lead.id, last_inbound_at: msg.timestamp, updated_at: conn.fn.now() })
      .returning('*');
    const threadRow = thread[0];

    await conn('meta_webhook_events').where({ id: eventId }).update({
      status: 'done', agent_id: agentId, lead_id: lead.id, attempts: 1, updated_at: conn.fn.now(),
    });

    if (connection.auto_reply) {
      await runQualifier(conn, { connection, threadRow, leadId: lead.id, msg, created: lead.created });
    }
    return { leadId: lead.id, created: lead.created };
  } catch (err) {
    await conn('meta_webhook_events').where({ id: eventId }).update({
      status: 'failed', agent_id: agentId, attempts: 1, error: String(err.message || err).slice(0, 500), updated_at: conn.fn.now(),
    });
    reportError(err, { route: 'whatsappLeads.handleWhatsAppMessage' });
    return { error: true };
  }
}

async function runQualifier(conn, { connection, threadRow, leadId, msg, created }) {
  // Only a brand-new conversation starts the questions; an existing lead
  // writing again mid-question continues them; a finished one is left to the agent.
  if (!threadRow.qualifier_step && !created) return;
  if (Date.now() - new Date(threadRow.last_inbound_at).getTime() > SERVICE_WINDOW_MS) return;

  const lead = await conn('leads').where({ id: leadId }).first();
  const agent = await conn('users').where({ id: connection.agent_id }).first('name');
  const listing = lead.matched_listing_id ? await conn('listings').where({ id: lead.matched_listing_id }).first('type') : null;
  const next = qualifierStep({
    step: threadRow.qualifier_step, inbound: msg, lead, agentName: agent?.name, listingType: listing?.type,
  });
  if (Object.keys(next.update).length) {
    await conn('leads').where({ id: leadId }).update({ ...next.update, updated_at: conn.fn.now() });
  }
  if (next.step !== threadRow.qualifier_step) {
    await conn('whatsapp_threads').where({ id: threadRow.id }).update({ qualifier_step: next.step, updated_at: conn.fn.now() });
  }
  if (next.reply) await sendToCustomer(conn, { connection, leadId, to: msg.from, payload: next.reply });
}

export async function sendToCustomer(conn, { connection, leadId, to, payload }) {
  const full = { messaging_product: 'whatsapp', recipient_type: 'individual', to: normalizeKenyanPhone(to) || String(to), ...payload };
  const bodyText = payload.type === 'text' ? payload.text.body : payload.interactive?.body?.text || null;
  try {
    const res = await sender({ phoneNumberId: connection.phone_number_id, token: decryptToken(connection.encrypted_token), payload: full });
    const waId = res?.messages?.[0]?.id || `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    await logMessage(conn, {
      agent_id: connection.agent_id, lead_id: leadId, connection_id: connection.id, direction: 'out',
      wa_message_id: waId, msg_type: payload.type, body: bodyText, sent_at: new Date(), auto: true,
    });
    return true;
  } catch (err) {
    await logMessage(conn, {
      agent_id: connection.agent_id, lead_id: leadId, connection_id: connection.id, direction: 'out',
      wa_message_id: `failed-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, msg_type: payload.type,
      body: bodyText, sent_at: new Date(), auto: true, error: String(err.message || err).slice(0, 300),
    });
    reportError(err, { route: 'whatsappLeads.sendToCustomer' });
    return false;
  }
}

export async function handleWhatsAppWebhook(conn, body) {
  const results = [];
  for (const msg of whatsappMessages(body)) results.push(await handleWhatsAppMessage(conn, msg));
  return results;
}
