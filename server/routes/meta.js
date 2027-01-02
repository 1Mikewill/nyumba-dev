// Meta (Facebook/Instagram) lead ads for the Agent CRM.
//
//   GET  /api/meta/webhook                 Meta's subscription check (hub.challenge)
//   POST /api/meta/webhook                 lead notifications, signature-checked
//   GET  /api/meta/status                  what this agent has connected
//   GET  /api/meta/connect/start           the Facebook Login for Business link
//   GET  /api/meta/connect/callback        where Facebook sends the agent back
//   DELETE /api/meta/connections/:id       disconnect a Page
//   GET  /api/meta/forms                   the agent's lead forms + chosen listings
//   PUT  /api/meta/forms/:formId           choose the listing a form advertises
//
// Everything secret comes from the environment (META_APP_SECRET,
// META_WEBHOOK_VERIFY_TOKEN, META_TOKEN_KEY, META_LOGIN_CONFIG_ID). With any
// of them missing the routes answer with a plain "not set up" state instead
// of half-working.

import { Router } from 'express';
import jwt from 'jsonwebtoken';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto';
import { db } from '../db.js';
import { suggestListingForForm } from '../formListingMatch.js';
import { requireAgentPro } from '../billing.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { reportError } from '../errors.js';
import { META_APP_ID, META_GRAPH_VERSION, graphGet, graphPost, graphDelete } from '../metaGraph.js';
import { encryptToken, decryptToken, metaTokensConfigured } from '../metaTokens.js';
import { leadgenChanges, recordLeadgenEvents, processLeadgenEvent } from '../metaLeads.js';

const router = Router();
const agentPro = requireAgentPro(db);

export function metaWebhookConfigured() {
  return !!(process.env.META_APP_SECRET && process.env.META_WEBHOOK_VERIFY_TOKEN);
}
export function metaConnectConfigured() {
  return !!(process.env.META_APP_SECRET && process.env.META_LOGIN_CONFIG_ID && metaTokensConfigured());
}

// X-Hub-Signature-256: "sha256=" + HMAC-SHA256 of the exact bytes Meta sent,
// keyed with the app secret. Compared in constant time.
export function verifyMetaSignature(rawBody, header, secret) {
  if (!secret || !header || !Buffer.isBuffer(rawBody)) return false;
  const [algo, sig] = String(header).split('=');
  if (algo !== 'sha256' || !sig || !/^[\da-f]{64}$/i.test(sig)) return false;
  const expected = createHmac('sha256', secret).update(rawBody).digest();
  const given = Buffer.from(sig, 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

// Additional webhook handlers (phase 2: WhatsApp messages) register here so
// one signature-checked endpoint serves every Meta product.
const webhookHandlers = [];
export function addMetaWebhookHandler(fn) { webhookHandlers.push(fn); }

// ── Webhook ────────────────────────────────────────────────────────────────
router.get('/webhook', (req, res) => {
  const token = process.env.META_WEBHOOK_VERIFY_TOKEN;
  if (!token) return res.status(503).send('Meta webhook is not set up on this server');
  if (req.query['hub.mode'] === 'subscribe' && req.query['hub.verify_token'] === token) {
    return res.status(200).type('text/plain').send(String(req.query['hub.challenge'] ?? ''));
  }
  res.status(403).send('Verification failed');
});

router.post('/webhook', async (req, res) => {
  if (!metaWebhookConfigured()) return res.status(503).json({ error: 'Meta webhook is not set up on this server' });
  const raw = Buffer.isBuffer(req.body) ? req.body : null;
  if (!verifyMetaSignature(raw, req.get('X-Hub-Signature-256'), process.env.META_APP_SECRET)) {
    return res.status(401).json({ error: 'Invalid signature' });
  }
  let body;
  try { body = JSON.parse(raw.toString('utf8')); } catch { return res.status(400).json({ error: 'Invalid JSON' }); }

  try {
    const ids = await recordLeadgenEvents(db, leadgenChanges(body));
    // Filed before answering, so a lead that arrives is visible the moment
    // Meta's request returns. Each event records its own failure and is
    // retried by the background sweep, so Meta still gets its 200.
    for (const id of ids) await processLeadgenEvent(db, id);
    for (const handler of webhookHandlers) await handler(body);
    res.status(200).json({ received: true });
  } catch (err) {
    reportError(err, { route: 'POST /api/meta/webhook' });
    // A 500 makes Meta retry later, which is right when OMARI couldn't even
    // record the notification.
    res.status(500).json({ error: 'Could not record the notification' });
  }
});

// ── Status ─────────────────────────────────────────────────────────────────
router.get('/status', requireAuth, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const connections = await db('agent_meta_connections')
      .where({ agent_id: req.user.id })
      .whereNot({ status: 'disconnected' })
      .orderBy('connected_at', 'desc')
      .select('id', 'page_id', 'page_name', 'status', 'last_error', 'connected_at', 'last_lead_at');
    const [{ n }] = await db('leads')
      .where({ agent_id: req.user.id })
      .whereIn('source', ['facebook_form', 'instagram_form'])
      .count('* as n');
    res.json({
      configured: metaConnectConfigured(),
      app_id: META_APP_ID,
      connections,
      form_leads: Number(n) || 0,
    });
  } catch (err) { reportError(err, { route: 'GET /api/meta/status', userId: req.user.id }); res.status(500).json({ error: 'Could not load your connected accounts' }); }
});

// ── Connect (Facebook Login for Business) ──────────────────────────────────
function siteBase() {
  return (process.env.META_REDIRECT_BASE || process.env.ALLOWED_ORIGIN || 'http://localhost:5173').replace(/\/+$/, '');
}
function redirectUri() {
  return `${siteBase()}/api/meta/connect/callback`;
}
function backToCrm(res, params) {
  const q = new URLSearchParams(params).toString();
  res.redirect(302, `${siteBase()}/agent-dashboard?${q}`);
}

// Ties a connection to the browser that started it. The state in the link says
// which agent the Pages go to, so without this an agent could send their own
// link to someone else and receive that person's leads. The browser keeps a
// random key in a cookie nothing else can read; the state holds only its hash.
// The callback must be on the same host as the app for the cookie to come back.
const CONNECT_COOKIE = 'omari_meta_connect';
const connectCookieOptions = () => ({
  httpOnly: true, sameSite: 'lax', secure: siteBase().startsWith('https:'), path: '/api/meta/connect',
});
const hashKey = key => createHash('sha256').update(key).digest('hex');
function startedInThisBrowser(req, expected) {
  const entry = String(req.headers.cookie || '').split(';').map(c => c.trim()).find(c => c.startsWith(CONNECT_COOKIE + '='));
  if (!entry || typeof expected !== 'string') return false;
  const a = Buffer.from(hashKey(entry.slice(CONNECT_COOKIE.length + 1))), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

router.get('/connect/start', requireAuth, requireRole('agent'), agentPro, (req, res) => {
  if (!metaConnectConfigured()) {
    return res.status(503).json({ error: 'Connecting Facebook isn’t set up on OMARI yet. Please try again later.' });
  }
  const key = randomBytes(32).toString('base64url');
  res.cookie(CONNECT_COOKIE, key, { ...connectCookieOptions(), maxAge: 15 * 60 * 1000 });
  res.set('Cache-Control', 'no-store');
  const state = jwt.sign({ id: req.user.id, purpose: 'meta_connect', browser: hashKey(key) }, process.env.JWT_SECRET, { expiresIn: '15m' });
  const url = new URL(`https://www.facebook.com/${META_GRAPH_VERSION}/dialog/oauth`);
  url.searchParams.set('client_id', META_APP_ID);
  url.searchParams.set('redirect_uri', redirectUri());
  url.searchParams.set('config_id', process.env.META_LOGIN_CONFIG_ID);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('override_default_response_type', 'true');
  url.searchParams.set('state', state);
  res.json({ url: url.toString() });
});

// The Pages a Facebook login gave OMARI, each with its own Page token.
// me/accounts lists only Pages the person manages directly on Facebook. A
// Page they reach through a business portfolio (the usual case once a Page
// belongs to a business) is missing from it, even when they ticked that Page
// on Facebook's screen. Those Pages are in the token's granular scopes, and
// the person's token can still read each one's Page token directly.
const PAGE_SCOPES = ['pages_show_list', 'leads_retrieval', 'pages_manage_metadata', 'pages_read_engagement', 'pages_manage_ads'];

export async function pagesForUserToken(userToken) {
  const accounts = await graphGet('me/accounts', { token: userToken, query: { fields: 'id,name,access_token', limit: 100 } });
  const pages = (accounts?.data || []).filter(p => p.id && p.access_token);
  const have = new Set(pages.map(p => String(p.id)));

  let granted = [];
  try {
    const debug = await graphGet('debug_token', {
      query: { input_token: userToken, access_token: `${META_APP_ID}|${process.env.META_APP_SECRET}` },
    });
    const scopes = debug?.data?.granular_scopes || [];
    granted = [...new Set(scopes
      .filter(s => PAGE_SCOPES.includes(s.scope))
      .flatMap(s => s.target_ids || [])
      .map(String)
      .filter(id => /^\d{1,30}$/.test(id)))];
  } catch { /* no granular scopes to read: keep what me/accounts gave */ }

  for (const id of granted) {
    if (have.has(id)) continue;
    try {
      const page = await graphGet(id, { token: userToken, query: { fields: 'id,name,access_token' } });
      if (page?.id && page.access_token) { pages.push(page); have.add(String(page.id)); }
    } catch { /* a Page this person can't actually read: skip it */ }
  }
  return pages;
}

router.get('/connect/callback', async (req, res) => {
  let agentId;
  res.clearCookie(CONNECT_COOKIE, connectCookieOptions()); // one use
  try {
    const payload = jwt.verify(String(req.query.state || ''), process.env.JWT_SECRET, { algorithms: ['HS256'] });
    if (payload.purpose !== 'meta_connect') throw new Error('wrong purpose');
    if (!startedInThisBrowser(req, payload.browser)) throw new Error('started in another browser');
    agentId = payload.id;
  } catch {
    return backToCrm(res, { meta: 'error', reason: 'expired' });
  }
  if (req.query.error || !req.query.code) return backToCrm(res, { meta: 'cancelled' });
  if (!metaConnectConfigured()) return backToCrm(res, { meta: 'error', reason: 'not_configured' });

  try {
    const exchanged = await graphGet('oauth/access_token', {
      query: {
        client_id: META_APP_ID, client_secret: process.env.META_APP_SECRET,
        redirect_uri: redirectUri(), code: String(req.query.code),
      },
    });
    let userToken = exchanged.access_token;
    // A user token lasts about an hour; a long-lived one about 60 days, and
    // Page tokens fetched with it don't expire. A system-user token from a
    // Login for Business configuration is already long-lived, and this
    // exchange simply fails for it, which is fine.
    try {
      const longLived = await graphGet('oauth/access_token', {
        query: {
          grant_type: 'fb_exchange_token', client_id: META_APP_ID,
          client_secret: process.env.META_APP_SECRET, fb_exchange_token: userToken,
        },
      });
      if (longLived?.access_token) userToken = longLived.access_token;
    } catch { /* keep the token we have */ }

    const list = await pagesForUserToken(userToken);
    if (!list.length) return backToCrm(res, { meta: 'error', reason: 'no_pages' });

    let connected = 0;
    for (const page of list) {
      let status = 'active';
      let lastError = null;
      try {
        await graphPost(`${page.id}/subscribed_apps`, { token: page.access_token, query: { subscribed_fields: 'leadgen' } });
      } catch (err) {
        status = 'error';
        lastError = `Couldn’t subscribe this Page to lead notifications: ${String(err.message).slice(0, 200)}`;
      }
      await db('agent_meta_connections')
        .insert({
          agent_id: agentId, page_id: String(page.id), page_name: page.name || null,
          encrypted_token: encryptToken(page.access_token), status, last_error: lastError,
          connected_at: db.fn.now(),
        })
        .onConflict(['agent_id', 'page_id'])
        .merge(['page_name', 'encrypted_token', 'status', 'last_error', 'connected_at']);
      if (status === 'active') connected += 1;
    }
    backToCrm(res, connected ? { meta: 'connected', pages: String(connected) } : { meta: 'error', reason: 'subscribe_failed' });
  } catch (err) {
    reportError(err, { route: 'GET /api/meta/connect/callback', userId: agentId });
    backToCrm(res, { meta: 'error', reason: 'exchange_failed' });
  }
});

router.delete('/connections/:id', requireAuth, requireRole('agent'), async (req, res) => {
  try {
    const row = await db('agent_meta_connections').where({ id: req.params.id, agent_id: req.user.id }).first();
    if (!row) return res.status(404).json({ error: 'Connection not found' });
    if (row.encrypted_token && metaTokensConfigured()) {
      try {
        await graphDelete(`${row.page_id}/subscribed_apps`, { token: decryptToken(row.encrypted_token) });
      } catch { /* the Page may already have removed OMARI; disconnect anyway */ }
    }
    await db('agent_meta_connections').where({ id: row.id })
      .update({ status: 'disconnected', encrypted_token: null, updated_at: db.fn.now() });
    res.json({ message: `${row.page_name || 'Page'} disconnected. New leads from it will stop arriving.` });
  } catch (err) { reportError(err, { route: 'DELETE /api/meta/connections/:id', userId: req.user.id }); res.status(500).json({ error: 'Could not disconnect this Page' }); }
});

// ── Lead forms → listings ──────────────────────────────────────────────────
router.get('/forms', requireAuth, requireRole('agent'), async (req, res) => {
  try {
    const connections = await db('agent_meta_connections').where({ agent_id: req.user.id, status: 'active' });
    const mappings = await db('meta_form_listings').where({ agent_id: req.user.id });
    const byForm = new Map(mappings.map(m => [m.form_id, m]));
    const forms = [];
    const errors = [];
    for (const c of connections) {
      try {
        const data = await graphGet(`${c.page_id}/leadgen_forms`, {
          token: decryptToken(c.encrypted_token), query: { fields: 'id,name,status', limit: 100 },
        });
        for (const f of data?.data || []) {
          const m = byForm.get(String(f.id));
          forms.push({
            form_id: String(f.id), form_name: f.name || null, status: f.status || null,
            page_id: c.page_id, page_name: c.page_name, listing_id: m?.listing_id || null,
          });
          byForm.delete(String(f.id));
        }
      } catch (err) {
        errors.push({ page_id: c.page_id, page_name: c.page_name, error: 'Couldn’t load this Page’s forms from Facebook' });
      }
    }
    // Forms the agent mapped that Facebook no longer lists (archived, say)
    // still show, so a mapping never silently disappears.
    for (const m of byForm.values()) {
      forms.push({ form_id: m.form_id, form_name: m.form_name, status: 'unknown', page_id: m.page_id, page_name: null, listing_id: m.listing_id });
    }
    // A form with no listing yet gets a suggestion from its name, which the
    // agent confirms in Lead Sources. Nothing is saved until they do.
    if (forms.some(f => !f.listing_id)) {
      const listings = await db('listings').where({ agent_id: req.user.id }).select('id', 'title', 'town', 'area', 'county');
      for (const f of forms) {
        if (!f.listing_id) f.suggested_listing_id = suggestListingForForm(f.form_name, listings);
      }
    }
    res.json({ forms, errors });
  } catch (err) { reportError(err, { route: 'GET /api/meta/forms', userId: req.user.id }); res.status(500).json({ error: 'Could not load your lead forms' }); }
});

router.put('/forms/:formId', requireAuth, requireRole('agent'), agentPro, async (req, res) => {
  try {
    const formId = String(req.params.formId);
    if (!/^\d{1,30}$/.test(formId)) return res.status(400).json({ error: 'Invalid form' });
    const { page_id, form_name } = req.body || {};
    const listingId = req.body?.listing_id == null || req.body.listing_id === '' ? null : Number(req.body.listing_id);
    const connection = await db('agent_meta_connections')
      .where({ agent_id: req.user.id, page_id: String(page_id || ''), status: 'active' }).first();
    if (!connection) return res.status(404).json({ error: 'That Page isn’t connected' });
    if (listingId !== null) {
      if (!Number.isSafeInteger(listingId) || listingId <= 0) return res.status(400).json({ error: 'Choose one of your listings' });
      const listing = await db('listings').where({ id: listingId, agent_id: req.user.id }).first('id');
      if (!listing) return res.status(404).json({ error: 'Choose one of your listings' });
    }
    await db('meta_form_listings')
      .insert({
        agent_id: req.user.id, page_id: connection.page_id, form_id: formId,
        form_name: form_name ? String(form_name).slice(0, 250) : null, listing_id: listingId,
      })
      .onConflict(['agent_id', 'form_id'])
      .merge(['listing_id', 'form_name', 'page_id', 'updated_at']);
    res.json({ message: listingId ? 'Leads from this form will be matched to that listing' : 'Form unlinked from its listing' });
  } catch (err) { reportError(err, { route: 'PUT /api/meta/forms/:formId', userId: req.user.id }); res.status(500).json({ error: 'Could not save that choice' }); }
});

export default router;
