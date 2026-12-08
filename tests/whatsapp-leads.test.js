import { createHmac } from 'crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';

process.env.META_APP_SECRET = 'vitest-meta-app-secret';
process.env.META_WEBHOOK_VERIFY_TOKEN = 'vitest-verify-token';
process.env.META_TOKEN_KEY = 'a'.repeat(64);
process.env.WHATSAPP_ES_CONFIG_ID = '333000222';

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');
const { setGraphFetch } = await import('../server/metaGraph.js');
const { encryptToken, decryptToken } = await import('../server/metaTokens.js');
const { setWhatsAppSender, qualifierStep } = await import('../server/whatsappLeads.js');
const { listingWhatsAppText, listingIdFromWhatsAppText } = await import('../shared/lead-sources.js');

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

let restores = [];
afterEach(() => { restores.forEach(r => r()); restores = []; });

const PHONE_NUMBER_ID = '106540352242922';
let sent;
function fakeSender({ fail = false } = {}) {
  sent = [];
  restores.push(setWhatsAppSender(async args => {
    sent.push(args);
    if (fail) throw new Error('Graph says no');
    return { messages: [{ id: `wamid.out.${sent.length}` }] };
  }));
}

function sign(body) {
  return 'sha256=' + createHmac('sha256', process.env.META_APP_SECRET).update(body).digest('hex');
}
function post(body) {
  return request(app).post('/api/meta/webhook').set('Content-Type', 'application/json').set('X-Hub-Signature-256', sign(body)).send(body);
}

let counter = 0;
function message({ from = '254712345304', name = 'Wanjiru Kamau', text, buttonId, buttonTitle, referral, id } = {}) {
  counter += 1;
  const m = { from, id: id || `wamid.in.${counter}`, timestamp: String(Math.floor(Date.now() / 1000)) };
  if (buttonId) Object.assign(m, { type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: buttonId, title: buttonTitle || buttonId } } });
  else Object.assign(m, { type: 'text', text: { body: text || 'Hi' } });
  if (referral) m.referral = referral;
  return JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ id: 'WABA1', changes: [{ field: 'messages', value: {
      messaging_product: 'whatsapp',
      metadata: { display_phone_number: '254722000418', phone_number_id: PHONE_NUMBER_ID },
      contacts: [{ profile: { name }, wa_id: from }],
      messages: [m],
    } }] }],
  });
}

async function connectedAgent({ autoReply = true } = {}) {
  const agent = await makeAuthedUser({ role: 'agent', name: 'Jane Muthoni' });
  await db('users').where({ id: agent.user.id }).update({ name: 'Jane Muthoni' });
  await db('agent_whatsapp_connections').insert({
    agent_id: agent.user.id, waba_id: '200300400', phone_number_id: PHONE_NUMBER_ID, display_phone: '+254 722 000418',
    encrypted_token: encryptToken('WA-BUSINESS-TOKEN'), status: 'active', auto_reply: autoReply,
  });
  return agent;
}

describe('WhatsApp chats become CRM leads', () => {
  it('a Click-to-WhatsApp ad chat files a WhatsApp ad lead with the ad and click id', async () => {
    const agent = await connectedAgent({ autoReply: false });
    const res = await post(message({ text: 'Is the Kilimani 2BR available?', referral: {
      source_url: 'https://fb.me/abc', source_id: '120200000001', source_type: 'ad', headline: 'Kilimani 2BR, from KES 75k', ctwa_clid: 'ARAkLkA8rmlFeiCktEJQ',
    } }));
    expect(res.status).toBe(200);
    const lead = await db('leads').where({ agent_id: agent.user.id }).first();
    expect(lead).toMatchObject({
      name: 'Wanjiru Kamau', phone: '254712345304', source: 'whatsapp_ad', ad_id: '120200000001',
      ctwa_clid: 'ARAkLkA8rmlFeiCktEJQ', source_detail: 'Kilimani 2BR, from KES 75k',
    });
    const msgs = await db('whatsapp_messages').where({ lead_id: lead.id });
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toMatchObject({ direction: 'in', body: 'Is the Kilimani 2BR available?' });
  });

  it('a chat from an OMARI listing link is matched to that listing', async () => {
    const agent = await connectedAgent({ autoReply: false });
    const [{ id: listingId }] = await db('listings').insert({
      title: 'Ruiru plot', type: 'buy', county: 'Kiambu', town: 'Ruiru', price: 1600000, status: 'live', agent_id: agent.user.id,
    }).returning('id');
    await post(message({ text: listingWhatsAppText({ id: listingId, title: 'Ruiru plot' }) }));
    const lead = await db('leads').where({ agent_id: agent.user.id }).first();
    expect(lead).toMatchObject({ source: 'omari_share', matched_listing_id: listingId });
  });

  it('a listing reference to someone else\'s listing is not matched', async () => {
    const agent = await connectedAgent({ autoReply: false });
    const other = await makeAuthedUser({ role: 'agent' });
    const [{ id: theirs }] = await db('listings').insert({
      title: 'Theirs', type: 'rent', county: 'Nairobi', town: 'Westlands', price: 1, status: 'live', agent_id: other.user.id,
    }).returning('id');
    await post(message({ text: `Hi (OMARI listing #${theirs})` }));
    expect((await db('leads').where({ agent_id: agent.user.id }).first()).matched_listing_id).toBeNull();
  });

  it('the same message delivered twice is filed once', async () => {
    const agent = await connectedAgent({ autoReply: false });
    const body = message({ id: 'wamid.same', text: 'Hello' });
    await post(body);
    await post(body);
    expect(await db('leads').where({ agent_id: agent.user.id }).count('* as n').first()).toEqual({ n: '1' });
    expect(await db('whatsapp_messages').count('* as n').first()).toEqual({ n: '1' });
  });

  it('messages for a number nobody connected are ignored', async () => {
    await post(message({ text: 'Hi' }));
    expect(await db('leads').count('* as n').first()).toEqual({ n: '0' });
    expect((await db('meta_webhook_events').first()).status).toBe('ignored');
  });

  it('adds to the existing open lead for the same person', async () => {
    const agent = await connectedAgent({ autoReply: false });
    await db('leads').insert({ agent_id: agent.user.id, name: 'Wanjiru', phone: '0712345304', source: 'facebook_form', stage: 'qualified', archived: false });
    await post(message({ text: 'Following up' }));
    const leads = await db('leads').where({ agent_id: agent.user.id });
    expect(leads).toHaveLength(1);
    expect(leads[0].source).toBe('facebook_form');
  });
});

describe('the auto-reply qualifier', () => {
  it('asks budget, area and move-in, and saves each answer to the lead', async () => {
    const agent = await connectedAgent();
    fakeSender();
    await post(message({ text: 'Hi, is it available?' }));
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ phoneNumberId: PHONE_NUMBER_ID, token: 'WA-BUSINESS-TOKEN' });
    expect(sent[0].payload).toMatchObject({ messaging_product: 'whatsapp', to: '254712345304', type: 'interactive' });
    expect(sent[0].payload.interactive.body.text).toMatch(/^Hi Wanjiru, thanks for your message\. Jane will reply soon\./);
    const budgetButtons = sent[0].payload.interactive.action.buttons;
    expect(budgetButtons.map(b => b.reply.id)).toEqual(['q_budget_r1', 'q_budget_r2', 'q_budget_r3']);
    budgetButtons.forEach(b => expect(b.reply.title.length).toBeLessThanOrEqual(20));

    await post(message({ buttonId: 'q_budget_r2', buttonTitle: 'KES 50k-100k' }));
    expect(sent[1].payload.type).toBe('text');
    await post(message({ text: 'Kilimani, Kileleshwa' }));
    expect(sent[2].payload.interactive.action.buttons.map(b => b.reply.id)).toEqual(['q_move_1', 'q_move_2', 'q_move_3']);
    await post(message({ buttonId: 'q_move_2', buttonTitle: 'In 1-3 months' }));
    expect(sent[3].payload.text.body).toBe('Thanks Wanjiru! Jane has your answers and will reply shortly.');

    const lead = await db('leads').where({ agent_id: agent.user.id }).first();
    expect(Number(lead.budget_min)).toBe(50000);
    expect(Number(lead.budget_max)).toBe(100000);
    expect(lead.preferred_location).toBe('Kilimani, Kileleshwa');
    expect(lead.move_in).toBe('In 1-3 months');
    expect(lead.auto_qualified_at).not.toBeNull();

    // A message after the questions are done gets no automatic reply.
    await post(message({ text: 'Thanks' }));
    expect(sent).toHaveLength(4);
    const log = await db('whatsapp_messages').where({ lead_id: lead.id }).orderBy('id');
    expect(log.filter(m => m.direction === 'out' && m.auto)).toHaveLength(4);
    expect(log.filter(m => m.direction === 'in')).toHaveLength(5);
  });

  it('asks a buying budget when the chat is about a listing for sale', async () => {
    const agent = await connectedAgent();
    const [{ id: listingId }] = await db('listings').insert({
      title: 'Karen land', type: 'buy', county: 'Nairobi', town: 'Karen', price: 38000000, status: 'live', agent_id: agent.user.id,
    }).returning('id');
    fakeSender();
    await post(message({ text: `Hi (OMARI listing #${listingId})` }));
    expect(sent[0].payload.interactive.action.buttons[0].reply.id).toBe('q_budget_b1');
    expect(sent[0].payload.interactive.body.text).toContain("What's your budget?");
  });

  it('stays quiet when the agent turned auto-reply off', async () => {
    await connectedAgent({ autoReply: false });
    fakeSender();
    await post(message({ text: 'Hi' }));
    expect(sent).toHaveLength(0);
  });

  it('never starts questions for someone already talking to the agent', async () => {
    const agent = await connectedAgent();
    await db('leads').insert({ agent_id: agent.user.id, name: 'Wanjiru', phone: '254712345304', source: 'direct', stage: 'viewing_booked', archived: false });
    fakeSender();
    await post(message({ text: 'See you Saturday' }));
    expect(sent).toHaveLength(0);
  });

  it('a failed send is logged on the conversation, not lost silently', async () => {
    const agent = await connectedAgent();
    fakeSender({ fail: true });
    const res = await post(message({ text: 'Hi' }));
    expect(res.status).toBe(200);
    const out = await db('whatsapp_messages').where({ agent_id: agent.user.id, direction: 'out' }).first();
    expect(out.error).toContain('Graph says no');
  });

  it('ignores a typed answer while it waits for a button tap', () => {
    const step = qualifierStep({ step: 'budget', inbound: { text: 'about 70k' }, lead: { name: 'A' }, agentName: 'Jane' });
    expect(step).toEqual({ step: 'budget', update: {}, reply: null });
  });
});

describe('connecting a WhatsApp number', () => {
  it('reports not connected, with what the signup popup needs', async () => {
    const agent = await makeAuthedUser({ role: 'agent' });
    const res = await request(app).get('/api/whatsapp/status').set('Authorization', `Bearer ${agent.token}`);
    expect(res.body).toMatchObject({ configured: true, app_id: '1887301369379714', config_id: '333000222', connection: null, whatsapp_leads: 0 });
  });

  it('exchanges the signup code, finds the number, subscribes and stores the token encrypted', async () => {
    const agent = await makeAuthedUser({ role: 'agent' });
    const calls = [];
    restores.push(setGraphFetch(async (url, init = {}) => {
      const u = new URL(url);
      const path = u.pathname.replace(/^\/v\d+\.\d+\//, '');
      calls.push({ method: init.method || 'GET', path, query: Object.fromEntries(u.searchParams) });
      const out = {
        'GET oauth/access_token': { access_token: 'BUSINESS-TOKEN-1' },
        'GET 200300400/phone_numbers': { data: [{ id: PHONE_NUMBER_ID, display_phone_number: '+254 722 000418', verified_name: 'Jane Muthoni Realty' }] },
        [`GET ${PHONE_NUMBER_ID}`]: { display_phone_number: '+254 722 000418', verified_name: 'Jane Muthoni Realty' },
        'POST 200300400/subscribed_apps': { success: true },
      }[`${init.method || 'GET'} ${path}`];
      return new Response(JSON.stringify(out || { error: { message: 'nope' } }), { status: out ? 200 : 400 });
    }));
    const res = await request(app).post('/api/whatsapp/connect').set('Authorization', `Bearer ${agent.token}`)
      .send({ code: 'signup-code', waba_id: '200300400' });
    expect(res.status).toBe(201);
    expect(res.body.message).toBe('WhatsApp +254 722 000418 connected. New chats will appear in your CRM.');
    const row = await db('agent_whatsapp_connections').where({ agent_id: agent.user.id }).first();
    // Auto-reply starts off: Meta charges the agent per reply outside the
    // free window, so the agent opts in.
    expect(row).toMatchObject({ phone_number_id: PHONE_NUMBER_ID, status: 'active', auto_reply: false });
    expect(decryptToken(row.encrypted_token)).toBe('BUSINESS-TOKEN-1');
    expect(calls.find(c => c.path === 'oauth/access_token').query.redirect_uri).toBeUndefined();
    expect(calls.some(c => c.method === 'POST' && c.path === '200300400/subscribed_apps')).toBe(true);
  });

  it('turns auto-reply off and disconnects', async () => {
    const agent = await connectedAgent();
    restores.push(setGraphFetch(async () => new Response(JSON.stringify({ success: true }), { status: 200 })));
    const off = await request(app).patch('/api/whatsapp/settings').set('Authorization', `Bearer ${agent.token}`).send({ auto_reply: false });
    expect(off.status).toBe(200);
    expect((await db('agent_whatsapp_connections').first()).auto_reply).toBe(false);
    const del = await request(app).delete('/api/whatsapp/connection').set('Authorization', `Bearer ${agent.token}`);
    expect(del.status).toBe(200);
    expect(await db('agent_whatsapp_connections').first()).toMatchObject({ status: 'disconnected', encrypted_token: null });
  });

  it('only the lead\'s own agent can read the conversation', async () => {
    const agent = await connectedAgent({ autoReply: false });
    await post(message({ text: 'Private question' }));
    const lead = await db('leads').where({ agent_id: agent.user.id }).first();
    const mine = await request(app).get(`/api/whatsapp/leads/${lead.id}/messages`).set('Authorization', `Bearer ${agent.token}`);
    expect(mine.body.messages.map(m => m.body)).toEqual(['Private question']);
    const other = await makeAuthedUser({ role: 'agent' });
    const theirs = await request(app).get(`/api/whatsapp/leads/${lead.id}/messages`).set('Authorization', `Bearer ${other.token}`);
    expect(theirs.status).toBe(404);
  });
});

describe('listing WhatsApp links', () => {
  it('pre-fill a listing reference that reads back as the listing id', () => {
    const text = listingWhatsAppText({ id: 214, title: 'Ruiru 1/8 acre plot' });
    expect(text).toBe('Hi, I\'m interested in "Ruiru 1/8 acre plot" on OMARI (OMARI listing #214). Is it still available?');
    expect(listingIdFromWhatsAppText(text)).toBe(214);
    expect(listingIdFromWhatsAppText('no reference')).toBeNull();
  });
});
