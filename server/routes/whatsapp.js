// WhatsApp Business numbers for the Agent CRM (see server/whatsappLeads.js).
//
//   GET    /api/whatsapp/status               what this agent has connected
//   POST   /api/whatsapp/connect              finish Embedded Signup (code + ids)
//   PATCH  /api/whatsapp/settings             auto-reply on or off
//   DELETE /api/whatsapp/connection           disconnect the number
//   GET    /api/whatsapp/leads/:id/messages   a lead's WhatsApp conversation
//
// Incoming messages arrive on Meta's shared, signature-checked webhook
// (server/routes/meta.js), which hands WhatsApp bodies to this module.
//
// Needs META_APP_SECRET, META_TOKEN_KEY and WHATSAPP_ES_CONFIG_ID (the
// Embedded Signup configuration id from the Meta app dashboard); without them
// the status says so and connecting is refused.

import { Router } from 'express';
import { db } from '../db.js';
import { requireAgentPro } from '../billing.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { reportError } from '../errors.js';
import { META_APP_ID, META_GRAPH_VERSION, graphGet, graphPost, graphDelete } from '../metaGraph.js';
import { encryptToken, decryptToken, metaTokensConfigured } from '../metaTokens.js';
import { handleWhatsAppWebhook } from '../whatsappLeads.js';
import { addMetaWebhookHandler } from './meta.js';

const router = Router();
const agentPro = requireAgentPro(db);

export function whatsappConnectConfigured() {
  return !!(process.env.META_APP_SECRET && process.env.WHATSAPP_ES_CONFIG_ID && metaTokensConfigured());
}

addMetaWebhookHandler(body => handleWhatsAppWebhook(db, body));

router.get('/status', requireAuth, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const connection = await db('agent_whatsapp_connections')
      .where({ agent_id: req.user.id })
      .whereNot({ status: 'disconnected' })
      .orderBy('id', 'desc')
      .first('id', 'display_phone', 'verified_name', 'status', 'last_error', 'auto_reply', 'connected_at');
    const [{ n }] = await db('leads').where({ agent_id: req.user.id })
      .whereIn('source', ['whatsapp', 'whatsapp_ad', 'omari_share']).count('* as n');
    res.json({
      configured: whatsappConnectConfigured(),
      app_id: META_APP_ID,
      graph_version: META_GRAPH_VERSION,
      // Not secret: Embedded Signup's configuration id is passed to Facebook's own login dialog.
      config_id: process.env.WHATSAPP_ES_CONFIG_ID || null,
      connection: connection || null,
      whatsapp_leads: Number(n) || 0,
    });
  } catch (err) { reportError(err, { route: 'GET /api/whatsapp/status', userId: req.user.id }); res.status(500).json({ error: 'Could not load your WhatsApp connection' }); }
});

const ID_RE = /^\d{5,30}$/;

router.post('/connect', requireAuth, requireRole('agent'), agentPro, async (req, res) => {
  if (!whatsappConnectConfigured()) {
    return res.status(503).json({ error: 'Connecting WhatsApp isn’t set up on OMARI yet. Please try again later.' });
  }
  const { code } = req.body || {};
  const wabaId = String(req.body?.waba_id || '');
  let phoneNumberId = req.body?.phone_number_id ? String(req.body.phone_number_id) : '';
  if (!code || !ID_RE.test(wabaId) || (phoneNumberId && !ID_RE.test(phoneNumberId))) {
    return res.status(400).json({ error: 'WhatsApp didn’t finish connecting. Please try again.' });
  }
  try {
    // The code from Embedded Signup becomes a business token for this
    // customer's WhatsApp account. (No redirect_uri: the JS SDK flow has none.)
    const exchanged = await graphGet('oauth/access_token', {
      query: { client_id: META_APP_ID, client_secret: process.env.META_APP_SECRET, code: String(code) },
    });
    const token = exchanged?.access_token;
    if (!token) throw new Error('No access token returned');

    // Coexistence's finish event can carry only the account id; look the number up.
    if (!phoneNumberId) {
      const nums = await graphGet(`${wabaId}/phone_numbers`, { token, query: { fields: 'id,display_phone_number,verified_name' } });
      phoneNumberId = nums?.data?.[0]?.id ? String(nums.data[0].id) : '';
      if (!phoneNumberId) return res.status(400).json({ error: 'No phone number was found on that WhatsApp account.' });
    }
    const number = await graphGet(phoneNumberId, { token, query: { fields: 'display_phone_number,verified_name' } }).catch(() => ({}));
    // Messages for this account now come to OMARI's webhook.
    await graphPost(`${wabaId}/subscribed_apps`, { token });

    await db('agent_whatsapp_connections').where({ agent_id: req.user.id }).whereNot({ status: 'disconnected' })
      .update({ status: 'disconnected', encrypted_token: null, updated_at: db.fn.now() });
    await db('agent_whatsapp_connections').insert({
      agent_id: req.user.id, waba_id: wabaId, phone_number_id: phoneNumberId,
      display_phone: number?.display_phone_number || null, verified_name: number?.verified_name || null,
      encrypted_token: encryptToken(token), status: 'active',
      // Off until the agent opts in: Meta charges per reply outside the free window.
      auto_reply: false,
    });
    res.status(201).json({ message: `WhatsApp ${number?.display_phone_number || ''} connected. New chats will appear in your CRM.`.replace('  ', ' ') });
  } catch (err) {
    reportError(err, { route: 'POST /api/whatsapp/connect', userId: req.user.id });
    res.status(502).json({ error: 'WhatsApp couldn’t be connected. Please try again.' });
  }
});

router.patch('/settings', requireAuth, requireRole('agent'), agentPro, async (req, res) => {
  try {
    if (typeof req.body?.auto_reply !== 'boolean') return res.status(400).json({ error: 'auto_reply must be true or false' });
    const n = await db('agent_whatsapp_connections').where({ agent_id: req.user.id, status: 'active' })
      .update({ auto_reply: req.body.auto_reply, updated_at: db.fn.now() });
    if (!n) return res.status(404).json({ error: 'No WhatsApp number is connected' });
    res.json({ message: req.body.auto_reply ? 'Auto-reply is on' : 'Auto-reply is off. You’ll answer new chats yourself.' });
  } catch (err) { reportError(err, { route: 'PATCH /api/whatsapp/settings', userId: req.user.id }); res.status(500).json({ error: 'Could not save that setting' }); }
});

router.delete('/connection', requireAuth, requireRole('agent'), async (req, res) => {
  try {
    const row = await db('agent_whatsapp_connections').where({ agent_id: req.user.id }).whereNot({ status: 'disconnected' }).first();
    if (!row) return res.status(404).json({ error: 'No WhatsApp number is connected' });
    if (row.encrypted_token && metaTokensConfigured()) {
      try { await graphDelete(`${row.waba_id}/subscribed_apps`, { token: decryptToken(row.encrypted_token) }); } catch { /* disconnect anyway */ }
    }
    await db('agent_whatsapp_connections').where({ id: row.id })
      .update({ status: 'disconnected', encrypted_token: null, updated_at: db.fn.now() });
    res.json({ message: 'WhatsApp disconnected. Your number keeps working in the WhatsApp Business app.' });
  } catch (err) { reportError(err, { route: 'DELETE /api/whatsapp/connection', userId: req.user.id }); res.status(500).json({ error: 'Could not disconnect WhatsApp' }); }
});

router.get('/leads/:id/messages', requireAuth, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const lead = await db('leads').where({ id: req.params.id, agent_id: req.user.id }).first('id');
    if (!lead) return res.status(404).json({ error: 'Lead not found' });
    const messages = await db('whatsapp_messages').where({ lead_id: lead.id })
      .orderBy('sent_at', 'asc').orderBy('id', 'asc').limit(200)
      .select('id', 'direction', 'msg_type', 'body', 'auto', 'error', 'sent_at');
    res.json({ messages });
  } catch (err) { reportError(err, { route: 'GET /api/whatsapp/leads/:id/messages', userId: req.user.id }); res.status(500).json({ error: 'Could not load this conversation' }); }
});

export default router;
