import 'dotenv/config';
import { test, expect } from '@playwright/test';
import { createServer } from 'http';
import { createHmac } from 'crypto';
import knex from 'knex';

// One file, one fake Graph server on one port: the WhatsApp test lives here
// too so two spec files never race for the same port.
//
// A Facebook lead-form submission arriving through Meta's webhook shows up in
// the agent's CRM with its source and origin, and the Lead Sources panel shows
// the connected Page and its forms. Meta itself is never contacted: the
// backend's Graph calls go to a fake Graph server started here (see the
// META_* values in playwright.config.js).

process.env.META_TOKEN_KEY = 'b'.repeat(64);
const { encryptToken } = await import('../../server/metaTokens.js');
const APP_SECRET = 'playwright-meta-app-secret';
const PAGE_ID = '880000001';
const FORM_ID = '770000001';

test.describe('Meta lead ads in the Agent CRM', () => {
  test.describe.configure({ mode: 'serial' });
  let db;
  let graph;
  const cleanup = [];
  const leads = new Map();
  const sentMessages = [];

  test.beforeAll(async () => {
    db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    graph = createServer((req, res) => {
      const path = new URL(req.url, 'http://x').pathname.replace(/^\/v\d+\.\d+\//, '');
      res.setHeader('Content-Type', 'application/json');
      if (path === `${PAGE_ID}/leadgen_forms`) {
        return res.end(JSON.stringify({ data: [{ id: FORM_ID, name: 'Kilimani 2BR form', status: 'ACTIVE' }] }));
      }
      if (leads.has(path)) return res.end(JSON.stringify(leads.get(path)));
      if (req.method === 'POST' && path.endsWith('/messages')) {
        let raw = '';
        req.on('data', c => { raw += c; });
        req.on('end', () => {
          sentMessages.push(JSON.parse(raw || '{}'));
          res.end(JSON.stringify({ messages: [{ id: `wamid.fake.${sentMessages.length}` }] }));
        });
        return;
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ error: { message: 'not found' } }));
    });
    await new Promise(r => graph.listen(5198, '127.0.0.1', r));
  });

  test.afterAll(async () => {
    for (const userId of cleanup) {
      await db('meta_webhook_events').where({ agent_id: userId }).delete();
      await db('whatsapp_messages').where({ agent_id: userId }).delete();
      await db('whatsapp_threads').where({ agent_id: userId }).delete();
      await db('agent_whatsapp_connections').where({ agent_id: userId }).delete();
      await db('meta_form_listings').where({ agent_id: userId }).delete();
      await db('agent_meta_connections').where({ agent_id: userId }).delete();
      await db('notifications').where({ user_id: userId }).delete();
      await db('leads').where({ agent_id: userId }).delete();
      await db('listings').where({ agent_id: userId }).delete();
      await db('users').where({ id: userId }).delete();
    }
    await db.destroy();
    await new Promise(r => graph.close(r));
  });

  test('a lead-form submission lands in the pipeline with where it came from', async ({ page, request }) => {
    test.setTimeout(60000);
    const stamp = Date.now();
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Meta Agent', email: `meta_agent_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700444555', role: 'agent' },
    }).then(r => r.json());
    cleanup.push(reg.user.id);
    await db('agent_meta_connections').insert({
      agent_id: reg.user.id, page_id: PAGE_ID, page_name: 'Jane Muthoni Realty',
      encrypted_token: encryptToken('FAKE-PAGE-TOKEN'), status: 'active',
    });
    const [{ id: listingId }] = await db('listings').insert({
      title: `Kilimani 2BR ${stamp}`, type: 'rent', county: 'Nairobi', town: 'Kilimani', price: 75000, status: 'live', agent_id: reg.user.id,
    }).returning('id');

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/agent-dashboard');
    await page.waitForFunction(() => typeof window.setCRMTab === 'function' && !!window.currentUser);

    // Lead Sources: the connected Page, and the form matched to a listing.
    await page.locator('#agp-nav-sources').click();
    await expect(page.locator('#lead-sources-body')).toContainText('Jane Muthoni Realty');
    await expect(page.locator('#lead-sources-body')).toContainText('Connected');
    await expect(page.locator('#meta-connect-btn')).toHaveText('Connect another Page');
    const formSelect = page.locator(`#form-listing-${FORM_ID}`);
    await expect(formSelect).toBeVisible();
    await formSelect.selectOption(String(listingId));
    await expect.poll(async () => (await db('meta_form_listings').where({ agent_id: reg.user.id }).first())?.listing_id).toBe(listingId);

    // Meta's webhook, signed the way Meta signs it.
    const leadgenId = String(990000000 + (stamp % 1000000));
    leads.set(leadgenId, {
      id: leadgenId, ad_id: '660001', ad_name: 'Kilimani ad', campaign_name: 'December rentals',
      form_id: FORM_ID, platform: 'fb',
      field_data: [
        { name: 'full_name', values: [`Wanjiru ${stamp}`] },
        { name: 'phone_number', values: ['+254712000304'] },
        { name: 'monthly_budget', values: ['KES 60k-80k'] },
      ],
    });
    const body = JSON.stringify({ object: 'page', entry: [{ id: PAGE_ID, time: 1, changes: [{ field: 'leadgen', value: { leadgen_id: leadgenId, page_id: PAGE_ID, form_id: FORM_ID, ad_id: '660001' } }] }] });
    const sig = 'sha256=' + createHmac('sha256', APP_SECRET).update(body).digest('hex');
    const hook = await request.post('/api/meta/webhook', { data: body, headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sig } });
    expect(hook.status()).toBe(200);

    // The pipeline shows it, badged, and its detail says where it came from.
    await page.locator('#agent-portal .ldp-nav-item', { hasText: 'Pipeline' }).first().click();
    const card = page.locator('#kanban-board div[onclick^="openLeadDetail"]', { hasText: `Wanjiru ${stamp}` });
    await expect(card).toBeVisible({ timeout: 10000 });
    await expect(card.locator('.lead-src-badge')).toHaveText('Facebook form');
    await card.click();
    await expect(page.locator('#m-lead-detail')).toBeVisible();
    await expect(page.locator('#lead-detail-origin')).toHaveText('Facebook form: "Kilimani 2BR form", campaign "December rentals"');
    await expect(page.locator('#m-lead-detail')).toContainText(`Kilimani 2BR ${stamp}`);
    await expect(page.locator('#m-lead-detail')).toContainText('Monthly budget: KES 60k-80k');
  });

  test('a WhatsApp ad chat becomes a lead, gets the auto-reply, and shows its conversation', async ({ page, request }) => {
    test.setTimeout(60000);
    const stamp = Date.now();
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Jane Muthoni', email: `wa_agent_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700444666', role: 'agent' },
    }).then(r => r.json());
    cleanup.push(reg.user.id);
    const phoneNumberId = String(1065400000 + (stamp % 100000));
    await db('agent_whatsapp_connections').insert({
      agent_id: reg.user.id, waba_id: '200300400', phone_number_id: phoneNumberId, display_phone: '+254 722 000418',
      encrypted_token: encryptToken('FAKE-WA-TOKEN'), status: 'active', auto_reply: true,
    });

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/agent-dashboard');
    await page.waitForFunction(() => typeof window.setCRMTab === 'function' && !!window.currentUser);
    await page.locator('#agp-nav-sources').click();
    await expect(page.locator('#lead-sources-body')).toContainText('+254 722 000418');
    await expect(page.locator('#wa-auto-reply')).toBeChecked();

    const buyer = `25471${String(stamp).slice(-7)}`;
    const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: '200300400', changes: [{ field: 'messages', value: {
      messaging_product: 'whatsapp', metadata: { display_phone_number: '254722000418', phone_number_id: phoneNumberId },
      contacts: [{ profile: { name: `Fatuma ${stamp}` }, wa_id: buyer }],
      messages: [{ from: buyer, id: `wamid.e2e.${stamp}`, timestamp: String(Math.floor(stamp / 1000)), type: 'text', text: { body: 'Is the Nyali 3BR still available?' },
        referral: { source_url: 'https://fb.me/x', source_id: '120200000009', source_type: 'ad', headline: 'Sea-view 3BR in Nyali', ctwa_clid: 'CLICK123' } }],
    } }] }] });
    const sig = 'sha256=' + createHmac('sha256', APP_SECRET).update(body).digest('hex');
    const hook = await request.post('/api/meta/webhook', { data: body, headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sig } });
    expect(hook.status()).toBe(200);

    // The auto-reply went out through (fake) WhatsApp with budget buttons.
    await expect.poll(() => sentMessages.filter(m => m.to === buyer).length).toBe(1);
    const reply = sentMessages.find(m => m.to === buyer);
    expect(reply.interactive.action.buttons).toHaveLength(3);

    await page.locator('#agent-portal .ldp-nav-item', { hasText: 'Pipeline' }).first().click();
    const card = page.locator('#kanban-board div[onclick^="openLeadDetail"]', { hasText: `Fatuma ${stamp}` });
    await expect(card).toBeVisible({ timeout: 10000 });
    await expect(card.locator('.lead-src-badge')).toHaveText('WhatsApp ad');
    await card.click();
    await expect(page.locator('#lead-detail-origin')).toHaveText('WhatsApp ad: "Sea-view 3BR in Nyali"');
    const thread = page.locator('#lead-wa-thread');
    await expect(thread).toContainText('Is the Nyali 3BR still available?');
    await expect(thread.locator('.wa-msg.out')).toContainText('Auto-reply');
  });
});
