import { createHmac } from 'crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';

process.env.META_APP_SECRET = 'vitest-meta-app-secret';
process.env.META_WEBHOOK_VERIFY_TOKEN = 'vitest-verify-token';
process.env.META_LOGIN_CONFIG_ID = '555000111';
process.env.META_TOKEN_KEY = 'a'.repeat(64);

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');
const { setGraphFetch } = await import('../server/metaGraph.js');
const { encryptToken, decryptToken } = await import('../server/metaTokens.js');
const { verifyMetaSignature } = await import('../server/routes/meta.js');
const { parseLeadFields, retryFailedMetaEvents } = await import('../server/metaLeads.js');
const { leadOriginText, leadSourceLabel } = await import('../shared/lead-sources.js');

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

let restoreFetch = null;
afterEach(() => { if (restoreFetch) { restoreFetch(); restoreFetch = null; } });

// A fake Graph API: routes are matched on the path after the version.
function fakeGraph(routes) {
  const calls = [];
  restoreFetch = setGraphFetch(async (url, init = {}) => {
    const u = new URL(url);
    const path = u.pathname.replace(/^\/v\d+\.\d+\//, '');
    calls.push({ method: init.method || 'GET', path, query: Object.fromEntries(u.searchParams) });
    const handler = routes[`${init.method || 'GET'} ${path}`] || routes[path];
    if (!handler) return new Response(JSON.stringify({ error: { message: `no fake for ${path}` } }), { status: 404 });
    const out = typeof handler === 'function' ? handler(u, init) : handler;
    return new Response(JSON.stringify(out), { status: out?.error ? 400 : 200 });
  });
  return calls;
}

function sign(body, secret = process.env.META_APP_SECRET) {
  return 'sha256=' + createHmac('sha256', secret).update(body).digest('hex');
}

function leadgenBody(leadgenId, { pageId = '9001', formId = '7001', adId = '6001' } = {}) {
  return JSON.stringify({
    object: 'page',
    entry: [{ id: pageId, time: 1765190000, changes: [{ field: 'leadgen', value: { leadgen_id: leadgenId, page_id: pageId, form_id: formId, ad_id: adId, created_time: 1765190000 } }] }],
  });
}

function postWebhook(body, signature = sign(body)) {
  return request(app).post('/api/meta/webhook')
    .set('Content-Type', 'application/json')
    .set('X-Hub-Signature-256', signature)
    .send(body);
}

async function connectedAgent({ pageId = '9001' } = {}) {
  const agent = await makeAuthedUser({ role: 'agent' });
  await db('agent_meta_connections').insert({
    agent_id: agent.user.id, page_id: pageId, page_name: 'Jane Muthoni Realty',
    encrypted_token: encryptToken('PAGE-TOKEN-1'), status: 'active',
  });
  return agent;
}

const sampleLead = (id, overrides = {}) => ({
  id, created_time: '2026-12-08T10:00:00+0000', ad_id: '6001', ad_name: 'Kilimani 2BR ad',
  campaign_name: 'December rentals', form_id: '7001', platform: 'fb', is_organic: false,
  field_data: [
    { name: 'full_name', values: ['Wanjiru Kamau'] },
    { name: 'phone_number', values: ['+254712345304'] },
    { name: 'email', values: ['wanjiru@example.com'] },
    { name: 'monthly_budget', values: ['KES 60k-80k'] },
  ],
  ...overrides,
});

describe('webhook verification and signatures', () => {
  it('answers Meta\'s subscription check only with the right verify token', async () => {
    const ok = await request(app).get('/api/meta/webhook')
      .query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'vitest-verify-token', 'hub.challenge': '12345' });
    expect(ok.status).toBe(200);
    expect(ok.text).toBe('12345');
    const bad = await request(app).get('/api/meta/webhook')
      .query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'wrong', 'hub.challenge': '12345' });
    expect(bad.status).toBe(403);
  });

  it('checks the signature against the exact bytes', () => {
    const body = Buffer.from(leadgenBody('1'));
    expect(verifyMetaSignature(body, sign(body), 'vitest-meta-app-secret')).toBe(true);
    expect(verifyMetaSignature(body, sign(body, 'other-secret'), 'vitest-meta-app-secret')).toBe(false);
    expect(verifyMetaSignature(Buffer.from(body.toString() + ' '), sign(body), 'vitest-meta-app-secret')).toBe(false);
    expect(verifyMetaSignature(body, 'sha1=abc', 'vitest-meta-app-secret')).toBe(false);
    expect(verifyMetaSignature(body, undefined, 'vitest-meta-app-secret')).toBe(false);
  });

  it('refuses an unsigned or wrongly signed webhook and files nothing', async () => {
    await connectedAgent();
    const calls = fakeGraph({ '111': sampleLead('111') });
    const body = leadgenBody('111');
    expect((await postWebhook(body, 'sha256=' + '0'.repeat(64))).status).toBe(401);
    expect((await request(app).post('/api/meta/webhook').set('Content-Type', 'application/json').send(body)).status).toBe(401);
    expect(calls).toHaveLength(0);
    expect(await db('leads').count('* as n').first()).toEqual({ n: '0' });
    expect(await db('meta_webhook_events').count('* as n').first()).toEqual({ n: '0' });
  });

  it('says plainly when the server has no Meta secret set', async () => {
    const saved = process.env.META_APP_SECRET;
    delete process.env.META_APP_SECRET;
    try {
      const res = await request(app).post('/api/meta/webhook').set('Content-Type', 'application/json').send('{}');
      expect(res.status).toBe(503);
      expect(res.body.error).toMatch(/not set up/);
    } finally { process.env.META_APP_SECRET = saved; }
  });
});

describe('lead-form webhooks become CRM leads', () => {
  it('files a Facebook form lead for the agent who connected the Page, with its origin', async () => {
    const agent = await connectedAgent();
    const calls = fakeGraph({ '111': sampleLead('111') });
    const res = await postWebhook(leadgenBody('111'));
    expect(res.status).toBe(200);

    expect(calls[0].path).toBe('111');
    expect(calls[0].query.access_token).toBe('PAGE-TOKEN-1');
    expect(calls[0].query.appsecret_proof).toMatch(/^[\da-f]{64}$/);

    const lead = await db('leads').where({ agent_id: agent.user.id }).first();
    expect(lead).toMatchObject({
      name: 'Wanjiru Kamau', phone: '254712345304', email: 'wanjiru@example.com',
      source: 'facebook_form', stage: 'new_inquiry', meta_lead_id: '111', ad_id: '6001',
      form_id: '7001', campaign: 'December rentals', source_detail: 'Kilimani 2BR ad',
    });
    expect(lead.notes).toContain('Monthly budget: KES 60k-80k');
    const event = await db('meta_webhook_events').first();
    expect(event).toMatchObject({ status: 'done', lead_id: lead.id, agent_id: agent.user.id, attempts: 1 });

    const notif = await db('notifications').where({ user_id: agent.user.id }).first();
    expect(notif.text).toBe('New lead from Facebook form: Wanjiru Kamau');
  });

  it('labels Instagram form leads as Instagram', async () => {
    const agent = await connectedAgent();
    fakeGraph({ '222': sampleLead('222', { platform: 'ig' }) });
    await postWebhook(leadgenBody('222'));
    expect((await db('leads').where({ agent_id: agent.user.id }).first()).source).toBe('instagram_form');
  });

  it('files a retried webhook only once', async () => {
    const agent = await connectedAgent();
    const calls = fakeGraph({ '333': sampleLead('333') });
    await postWebhook(leadgenBody('333'));
    await postWebhook(leadgenBody('333'));
    expect(calls).toHaveLength(1);
    expect(await db('leads').where({ agent_id: agent.user.id }).count('* as n').first()).toEqual({ n: '1' });
    expect(await db('meta_webhook_events').count('* as n').first()).toEqual({ n: '1' });
  });

  it('keeps one open lead per person, matching phone numbers however they\'re written', async () => {
    const agent = await connectedAgent();
    await db('leads').insert({ agent_id: agent.user.id, name: 'Wanjiru K', phone: '0712345304', source: 'direct', stage: 'qualified', archived: false });
    fakeGraph({ '444': sampleLead('444') });
    await postWebhook(leadgenBody('444'));
    const leads = await db('leads').where({ agent_id: agent.user.id });
    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({ name: 'Wanjiru K', stage: 'qualified', meta_lead_id: '444', campaign: 'December rentals' });
    expect(await db('notifications').where({ user_id: agent.user.id }).count('* as n').first()).toEqual({ n: '0' });
  });

  it('starts a new lead once the old one is closed', async () => {
    const agent = await connectedAgent();
    await db('leads').insert({ agent_id: agent.user.id, name: 'Wanjiru', phone: '254712345304', source: 'direct', stage: 'closed', archived: false });
    fakeGraph({ '555': sampleLead('555') });
    await postWebhook(leadgenBody('555'));
    expect(await db('leads').where({ agent_id: agent.user.id }).count('* as n').first()).toEqual({ n: '2' });
  });

  it('matches the lead to the listing the agent linked to that form', async () => {
    const agent = await connectedAgent();
    const [{ id: listingId }] = await db('listings').insert({
      title: 'Kilimani 2BR', type: 'rent', county: 'Nairobi', town: 'Kilimani', price: 75000, status: 'live', agent_id: agent.user.id,
    }).returning('id');
    const mapRes = await request(app).put('/api/meta/forms/7001').set('Authorization', `Bearer ${agent.token}`)
      .send({ page_id: '9001', form_name: 'Kilimani 2BR form', listing_id: listingId });
    expect(mapRes.status).toBe(200);
    fakeGraph({ '666': sampleLead('666') });
    await postWebhook(leadgenBody('666'));
    const lead = await db('leads').where({ agent_id: agent.user.id }).first();
    expect(lead.matched_listing_id).toBe(listingId);
    expect(lead.source_detail).toBe('Kilimani 2BR form');
  });

  it('suggests a listing for an unlinked form from its name, and saves nothing until the agent confirms', async () => {
    const agent = await connectedAgent();
    const [{ id: kilimani }] = await db('listings').insert({
      title: 'Spacious 2BR in Kilimani', type: 'rent', county: 'Nairobi', town: 'Kilimani', price: 75000, status: 'live', agent_id: agent.user.id,
    }).returning('id');
    await db('listings').insert({
      title: 'Westlands studio', type: 'rent', county: 'Nairobi', town: 'Westlands', price: 40000, status: 'live', agent_id: agent.user.id,
    });
    fakeGraph({ '9001/leadgen_forms': { data: [
      { id: '7001', name: 'Kilimani 2 bedroom leads - December', status: 'ACTIVE' },
      { id: '7002', name: 'General enquiries', status: 'ACTIVE' },
    ] } });
    const res = await request(app).get('/api/meta/forms').set('Authorization', `Bearer ${agent.token}`);
    expect(res.status).toBe(200);
    const byId = Object.fromEntries(res.body.forms.map(f => [f.form_id, f]));
    expect(byId['7001'].suggested_listing_id).toBe(kilimani);
    expect(byId['7001'].listing_id).toBeNull();
    expect(byId['7002'].suggested_listing_id).toBeNull();
    expect(await db('meta_form_listings').count('* as n').first()).toEqual({ n: '0' });
  });

  it('won\'t link a form to someone else\'s listing', async () => {
    const agent = await connectedAgent();
    const other = await makeAuthedUser({ role: 'agent' });
    const [{ id: theirs }] = await db('listings').insert({
      title: 'Not yours', type: 'rent', county: 'Nairobi', town: 'Westlands', price: 1, status: 'live', agent_id: other.user.id,
    }).returning('id');
    const res = await request(app).put('/api/meta/forms/7001').set('Authorization', `Bearer ${agent.token}`)
      .send({ page_id: '9001', listing_id: theirs });
    expect(res.status).toBe(404);
  });

  it('ignores leads for a Page nobody connected, or one that was disconnected', async () => {
    const agent = await connectedAgent();
    const calls = fakeGraph({ '777': sampleLead('777') });
    await postWebhook(leadgenBody('777', { pageId: '12345' }));
    expect(calls).toHaveLength(0);
    expect((await db('meta_webhook_events').first()).status).toBe('ignored');

    await db('agent_meta_connections').update({ status: 'disconnected', encrypted_token: null });
    await postWebhook(leadgenBody('778'));
    expect(await db('leads').where({ agent_id: agent.user.id }).count('* as n').first()).toEqual({ n: '0' });
  });

  it('a Graph failure is recorded and retried later, not lost', async () => {
    const agent = await connectedAgent();
    fakeGraph({ '888': { error: { message: 'Temporarily unavailable', code: 2 } } });
    const res = await postWebhook(leadgenBody('888'));
    expect(res.status).toBe(200);
    expect((await db('meta_webhook_events').first())).toMatchObject({ status: 'retry', attempts: 1 });
    restoreFetch(); restoreFetch = null;
    fakeGraph({ '888': sampleLead('888') });
    expect(await retryFailedMetaEvents(db)).toBe(1);
    expect((await db('meta_webhook_events').first()).status).toBe('done');
    expect(await db('leads').where({ agent_id: agent.user.id }).count('* as n').first()).toEqual({ n: '1' });
  });

  it('a form with no phone number is recorded, not turned into a lead', async () => {
    await connectedAgent();
    fakeGraph({ '999': sampleLead('999', { field_data: [{ name: 'full_name', values: ['No Phone'] }] }) });
    await postWebhook(leadgenBody('999'));
    expect((await db('meta_webhook_events').first())).toMatchObject({ status: 'ignored' });
    expect(await db('leads').count('* as n').first()).toEqual({ n: '0' });
  });
});

describe('connecting a Facebook Page', () => {
  it('reports not-connected status and gives a login link', async () => {
    const agent = await makeAuthedUser({ role: 'agent' });
    const status = await request(app).get('/api/meta/status').set('Authorization', `Bearer ${agent.token}`);
    expect(status.body).toMatchObject({ configured: true, connections: [], form_leads: 0 });
    const start = await request(app).get('/api/meta/connect/start').set('Authorization', `Bearer ${agent.token}`);
    expect(start.status).toBe(200);
    const url = new URL(start.body.url);
    expect(url.hostname).toBe('www.facebook.com');
    expect(url.searchParams.get('client_id')).toBe('1887301369379714');
    expect(url.searchParams.get('config_id')).toBe('555000111');
    expect(url.searchParams.get('redirect_uri')).toMatch(/\/api\/meta\/connect\/callback$/);
    expect(url.searchParams.get('state')).toBeTruthy();
  });

  it('the callback stores each Page encrypted and subscribes it to leads', async () => {
    const agent = await makeAuthedUser({ role: 'agent' });
    const start = await request(app).get('/api/meta/connect/start').set('Authorization', `Bearer ${agent.token}`);
    const state = new URL(start.body.url).searchParams.get('state');
    const calls = fakeGraph({
      'oauth/access_token': u => (u.searchParams.get('grant_type') === 'fb_exchange_token'
        ? { access_token: 'LONG-USER-TOKEN' } : { access_token: 'SHORT-USER-TOKEN' }),
      'me/accounts': { data: [{ id: '9001', name: 'Jane Muthoni Realty', access_token: 'PAGE-TOKEN-XYZ' }] },
      'POST 9001/subscribed_apps': { success: true },
    });
    const res = await request(app).get('/api/meta/connect/callback').set('Cookie', start.headers['set-cookie'][0].split(';')[0]).query({ code: 'abc', state });
    expect(res.status).toBe(302);
    expect(res.headers.location).toMatch(/\/agent-dashboard\?meta=connected&pages=1$/);

    const row = await db('agent_meta_connections').where({ agent_id: agent.user.id }).first();
    expect(row).toMatchObject({ page_id: '9001', page_name: 'Jane Muthoni Realty', status: 'active' });
    expect(row.encrypted_token).not.toContain('PAGE-TOKEN-XYZ');
    expect(decryptToken(row.encrypted_token)).toBe('PAGE-TOKEN-XYZ');

    const sub = calls.find(c => c.method === 'POST' && c.path === '9001/subscribed_apps');
    expect(sub.query.subscribed_fields).toBe('leadgen');
    expect(calls.find(c => c.path === 'me/accounts').query.access_token).toBe('LONG-USER-TOKEN');
  });

  it('connects a Page the person reaches only through a business, which me/accounts leaves out', async () => {
    const agent = await makeAuthedUser({ role: 'agent' });
    const start = await request(app).get('/api/meta/connect/start').set('Authorization', `Bearer ${agent.token}`);
    const state = new URL(start.body.url).searchParams.get('state');
    const calls = fakeGraph({
      'oauth/access_token': u => (u.searchParams.get('grant_type') === 'fb_exchange_token'
        ? { access_token: 'LONG-USER-TOKEN' } : { access_token: 'SHORT-USER-TOKEN' }),
      'me/accounts': { data: [] },
      debug_token: { data: { granular_scopes: [
        { scope: 'business_management', target_ids: ['1622455039138993'] },
        { scope: 'pages_show_list', target_ids: ['1575680768956936'] },
        { scope: 'leads_retrieval', target_ids: ['1575680768956936'] },
        { scope: 'public_profile' },
      ] } },
      1575680768956936: { id: '1575680768956936', name: 'Omariplatform.co.ke', access_token: 'BIZ-PAGE-TOKEN' },
      'POST 1575680768956936/subscribed_apps': { success: true },
    });
    const res = await request(app).get('/api/meta/connect/callback').set('Cookie', start.headers['set-cookie'][0].split(';')[0]).query({ code: 'abc', state });
    expect(res.headers.location).toMatch(/\/agent-dashboard\?meta=connected&pages=1$/);

    const row = await db('agent_meta_connections').where({ agent_id: agent.user.id }).first();
    expect(row).toMatchObject({ page_id: '1575680768956936', page_name: 'Omariplatform.co.ke', status: 'active' });
    expect(decryptToken(row.encrypted_token)).toBe('BIZ-PAGE-TOKEN');
    // The business id from business_management is never treated as a Page.
    expect(calls.find(c => c.path === '1622455039138993')).toBeUndefined();
    expect(calls.find(c => c.path === 'debug_token').query.input_token).toBe('LONG-USER-TOKEN');
  });

  it('still reports no Pages when Facebook granted none', async () => {
    const agent = await makeAuthedUser({ role: 'agent' });
    const start = await request(app).get('/api/meta/connect/start').set('Authorization', `Bearer ${agent.token}`);
    const state = new URL(start.body.url).searchParams.get('state');
    fakeGraph({
      'oauth/access_token': { access_token: 'USER-TOKEN' },
      'me/accounts': { data: [] },
      debug_token: { data: { granular_scopes: [{ scope: 'public_profile' }] } },
    });
    const res = await request(app).get('/api/meta/connect/callback').set('Cookie', start.headers['set-cookie'][0].split(';')[0]).query({ code: 'abc', state });
    expect(res.headers.location).toMatch(/meta=error&reason=no_pages/);
    expect(await db('agent_meta_connections').count('* as n').first()).toEqual({ n: '0' });
  });

  it('a forged or expired state never connects anything', async () => {
    const res = await request(app).get('/api/meta/connect/callback').query({ code: 'abc', state: 'forged' });
    expect(res.headers.location).toMatch(/meta=error&reason=expired/);
    expect(await db('agent_meta_connections').count('* as n').first()).toEqual({ n: '0' });
  });

  it('refuses a link that was started in another browser, so nobody can collect someone else\'s leads', async () => {
    const begin = async () => {
      const agent = await makeAuthedUser({ role: 'agent' });
      const res = await request(app).get('/api/meta/connect/start').set('Authorization', `Bearer ${agent.token}`);
      return { cookie: res.headers['set-cookie'][0], state: new URL(res.body.url).searchParams.get('state') };
    };
    const attacker = await begin(), victim = await begin();
    expect(attacker.cookie).toMatch(/HttpOnly/i);
    expect(attacker.cookie).toMatch(/SameSite=Lax/i);
    // The link itself must not carry the key.
    expect(Buffer.from(attacker.state.split('.')[1], 'base64url').toString()).not.toContain(attacker.cookie.split(';')[0].split('=')[1]);
    const calls = fakeGraph({});
    for (const cookie of [null, victim.cookie.split(';')[0], 'omari_meta_connect=', 'omari_meta_connect=guess']) {
      const req = request(app).get('/api/meta/connect/callback').query({ code: 'abc', state: attacker.state });
      if (cookie) req.set('Cookie', cookie);
      expect((await req).headers.location).toMatch(/meta=error&reason=expired/);
    }
    expect(calls).toHaveLength(0);
    expect(await db('agent_meta_connections').count('* as n').first()).toEqual({ n: '0' });
  });

  it('disconnecting wipes the token', async () => {
    const agent = await connectedAgent();
    fakeGraph({ 'DELETE 9001/subscribed_apps': { success: true } });
    const row = await db('agent_meta_connections').first();
    const res = await request(app).delete(`/api/meta/connections/${row.id}`).set('Authorization', `Bearer ${agent.token}`);
    expect(res.status).toBe(200);
    expect(await db('agent_meta_connections').where({ id: row.id }).first()).toMatchObject({ status: 'disconnected', encrypted_token: null });
  });

  it('another agent can\'t disconnect your Page', async () => {
    await connectedAgent();
    const other = await makeAuthedUser({ role: 'agent' });
    const row = await db('agent_meta_connections').first();
    const res = await request(app).delete(`/api/meta/connections/${row.id}`).set('Authorization', `Bearer ${other.token}`);
    expect(res.status).toBe(404);
  });
});

describe('reading lead forms and labels', () => {
  it('pulls name, phone, email and the other answers out of a form', () => {
    expect(parseLeadFields([
      { name: 'first_name', values: ['Brian'] }, { name: 'last_name', values: ['Otieno'] },
      { name: 'phone_number', values: ['0723000118'] }, { name: 'preferred_area', values: ['Syokimau'] },
    ])).toEqual({ name: 'Brian Otieno', phone: '0723000118', email: null, answers: ['Preferred area: Syokimau'] });
  });

  it('describes where a lead came from', () => {
    expect(leadSourceLabel('instagram_form')).toBe('Instagram form');
    expect(leadSourceLabel('some_new_thing')).toBe('Some new thing');
    expect(leadOriginText({ source: 'facebook_form', source_detail: 'Kilimani 2BR form', campaign: 'December rentals' }))
      .toBe('Facebook form: "Kilimani 2BR form", campaign "December rentals"');
    expect(leadOriginText({ source: 'direct' })).toBe('Direct');
  });
});
