import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';
import { giveAgentId } from './helpers/agent-id.js';

// The hero search bar's Search button used to be entirely fake: doSearch()
// routed to a page based on the Buy/Rent/Stays/Land tab and showed a toast
// claiming to show results for whatever was typed -- the query itself was
// never sent anywhere. Raised directly by the user, who wanted one search
// covering properties, stays, agents and service providers at once. All
// three backend searches were already real (GET /api/listings?q=,
// GET /api/agents?q=, GET /api/services/market/providers?q=); this is the
// first UI that actually calls them with a real typed query.
test.describe('Global search — real results across all four categories', () => {
  test('a real query returns real, matching results per category', async ({ page, request }) => {
    test.setTimeout(60000);
    const marker = `Zzyx${Date.now()}`;

    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });

    const agentEmail = `search_agent_${Date.now()}@example.com`;
    const agentReg = await request.post('/api/auth/register', {
      data: { name: `${marker} Realty Agent`, email: agentEmail, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700777111', role: 'agent' },
    }).then(r => r.json());
    await giveAgentId(agentReg.user.id);
    // GET /api/agents, GET /api/listings and GET /api/services/market/providers
    // all gate on a real moderation column (verified / status='live' /
    // verified+available) -- a fresh registration or listing starts
    // unreviewed, same real-DB update every other e2e test in this suite
    // that needs a publicly-visible row already uses.
    await db('agents').where({ user_id: agentReg.user.id }).update({ verified: true });

    const providerEmail = `search_provider_${Date.now()}@example.com`;
    const providerReg = await request.post('/api/auth/register', {
      data: {
        name: `${marker} Plumbing Co`, email: providerEmail, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700777222',
        role: 'provider', skills: ['plumbing'], hourly_rate: 1500,
      },
    }).then(r => r.json());
    await db('service_providers').where({ user_id: providerReg.user.id }).update({ verified: true, available: true });

    const villa = await request.post('/api/listings', {
      headers: { Authorization: `Bearer ${agentReg.token}` },
      data: { title: `${marker} Garden Villa`, type: 'buy', county: 'Nairobi', town: 'Karen', price: 45000000 },
    }).then(r => r.json());
    const stay = await request.post('/api/listings', {
      headers: { Authorization: `Bearer ${agentReg.token}` },
      data: { title: `${marker} Beach Stay`, type: 'stay', county: 'Mombasa', town: 'Nyali', price: 7500 },
    }).then(r => r.json());
    await db('listings').whereIn('id', [villa.id, stay.id]).update({ status: 'live' });
    await db.destroy();

    await page.goto('/');
    await page.fill('#hs', marker);
    await page.locator('.sbar button:has-text("Search")').click();

    await expect(page.locator('#search-results')).toHaveClass(/act/, { timeout: 10000 });
    await expect(page.locator('#search-query-label')).toContainText(marker);

    await expect(page.locator('#search-properties')).toContainText(`${marker} Garden Villa`, { timeout: 10000 });
    await expect(page.locator('#search-properties')).not.toContainText('Beach Stay');
    await expect(page.locator('#search-stays')).toContainText(`${marker} Beach Stay`, { timeout: 10000 });
    await expect(page.locator('#search-stays')).not.toContainText('Garden Villa');
    await expect(page.locator('#search-agents')).toContainText(`${marker} Realty Agent`, { timeout: 10000 });
    await expect(page.locator('#search-providers')).toContainText(`${marker} Plumbing Co`, { timeout: 10000 });

    // Real counts, not decorative.
    await expect(page.locator('#search-count-properties')).toContainText('1');
    await expect(page.locator('#search-count-stays')).toContainText('1');
  });

  test('a price filter actually narrows the properties section', async ({ page, request }) => {
    test.setTimeout(60000);
    const marker = `Pricefx${Date.now()}`;
    const agentEmail = `search_price_${Date.now()}@example.com`;
    const agentReg = await request.post('/api/auth/register', {
      data: { name: 'Price Filter Agent', email: agentEmail, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700777333', role: 'agent' },
    }).then(r => r.json());
    await giveAgentId(agentReg.user.id);

    const cheap = await request.post('/api/listings', {
      headers: { Authorization: `Bearer ${agentReg.token}` },
      data: { title: `${marker} Cheap Plot`, type: 'buy', county: 'Nairobi', town: 'Ruiru', price: 2000000 },
    }).then(r => r.json());
    const expensive = await request.post('/api/listings', {
      headers: { Authorization: `Bearer ${agentReg.token}` },
      data: { title: `${marker} Expensive Mansion`, type: 'buy', county: 'Nairobi', town: 'Karen', price: 90000000 },
    }).then(r => r.json());
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    await db('listings').whereIn('id', [cheap.id, expensive.id]).update({ status: 'live' });
    await db.destroy();

    await page.goto('/');
    await page.fill('#hs', marker);
    await page.selectOption('#hs-price', 'Under 5M');
    await page.locator('.sbar button:has-text("Search")').click();

    await expect(page.locator('#search-properties')).toContainText(`${marker} Cheap Plot`, { timeout: 10000 });
    await expect(page.locator('#search-properties')).not.toContainText('Expensive Mansion');
  });

  test('an empty query shows an honest prompt, not fake or stale results', async ({ page }) => {
    await page.goto('/');
    await page.fill('#hs', '');
    await page.locator('.sbar button:has-text("Search")').click();
    await expect(page.locator('#search-results')).toHaveClass(/act/, { timeout: 10000 });
    await expect(page.locator('#search-properties')).toContainText('Type something to search for');
  });

  test('a query matching nothing shows honest empty states, not invented results', async ({ page }) => {
    await page.goto('/');
    await page.fill('#hs', `NoSuchThingAnywhere${Date.now()}`);
    await page.locator('.sbar button:has-text("Search")').click();
    await expect(page.locator('#search-results')).toHaveClass(/act/, { timeout: 10000 });
    await expect(page.locator('#search-properties')).toContainText('No properties match', { timeout: 10000 });
    await expect(page.locator('#search-agents')).toContainText('No agents match');
  });
});
