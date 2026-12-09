// Files a CRM lead for someone who isn't (or isn't known to be) an OMARI
// account holder: a person who filled in an agent's Facebook or Instagram
// lead form, or messaged the agent's WhatsApp Business number.
//
// server/leads.js's createLeadForAgent() needs a buyer account, so it can't
// serve these. This follows the same open-lead rule, though: one person with
// an open (not archived, closed or lost) lead with an agent keeps that one
// lead, however many forms they fill in or chats they start. Matching is on
// the normalised phone number, so "0712 345 678" and "+254712345678" are the
// same person.

import { normalizeKenyanPhone } from './phone.js';
import { notifyUser } from './notify.js';
import { leadSourceLabel } from '../shared/lead-sources.js';
import { queueLeadStageEvent } from './capi.js';

function phoneVariants(raw) {
  const out = new Set();
  if (raw) out.add(String(raw).trim());
  const norm = normalizeKenyanPhone(raw);
  if (norm) {
    out.add(norm);
    out.add('+' + norm);
    if (norm.startsWith('254')) out.add('0' + norm.slice(3));
  }
  return [...out].filter(Boolean);
}

// Attribution columns a later contact fills in only if the lead doesn't
// already have them: the first ad or form that brought someone in stays the
// lead's origin.
const ATTRIBUTION = ['email', 'meta_lead_id', 'ad_id', 'form_id', 'campaign', 'ctwa_clid', 'source_detail', 'matched_listing_id'];

/**
 * @returns {Promise<{ id: number, created: boolean } | null>} null when there
 *   is no usable phone number (leads.phone is required).
 */
export async function createExternalLead(conn, {
  agentId, name, phone, email = null, source, sourceDetail = null,
  metaLeadId = null, adId = null, formId = null, campaign = null, ctwaClid = null,
  matchedListingId = null, notes = null, notify = true,
}) {
  if (!agentId || !phone) return null;
  const normalized = normalizeKenyanPhone(phone) || String(phone).trim();
  if (!normalized) return null;
  const values = {
    email: email || null, meta_lead_id: metaLeadId ? String(metaLeadId) : null,
    ad_id: adId ? String(adId) : null, form_id: formId ? String(formId) : null,
    campaign: campaign || null, ctwa_clid: ctwaClid || null,
    source_detail: sourceDetail || null, matched_listing_id: matchedListingId || null,
  };

  const existing = await conn('leads')
    .where({ agent_id: agentId, archived: false })
    .whereNotIn('stage', ['closed', 'lost'])
    .whereIn('phone', phoneVariants(phone))
    .orderBy('id', 'asc')
    .first();

  if (existing) {
    const fill = {};
    for (const col of ATTRIBUTION) {
      if (existing[col] == null && values[col] != null) fill[col] = values[col];
    }
    if (notes) fill.notes = existing.notes ? `${existing.notes}\n\n${notes}` : notes;
    fill.updated_at = conn.fn.now();
    await conn('leads').where({ id: existing.id }).update(fill);
    return { id: existing.id, created: false };
  }

  const [{ id }] = await conn('leads').insert({
    agent_id: agentId,
    name: (name && String(name).trim()) || 'New contact',
    phone: normalized,
    source,
    stage: 'new_inquiry',
    notes,
    ...values,
  }).returning('id');

  // The first stage Meta's lead optimisation wants reported (server/capi.js).
  await queueLeadStageEvent(conn, id, 'new_inquiry');

  if (notify) {
    const sendPush = await notifyUser(conn, {
      userId: agentId,
      type: 'lead',
      text: `New lead from ${leadSourceLabel(source)}: ${(name && String(name).trim()) || normalized}`,
      link: 'agent-dashboard',
    });
    // Inside a caller's transaction notifyUser hands the push back to send
    // after commit (see server/notify.js); pass it on rather than sending it
    // here while the transaction is still open.
    if (typeof sendPush === 'function') return { id, created: true, sendPush };
  }
  return { id, created: true };
}
