import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';
import { giveAgentId } from './helpers/agent-id.js';

// The Find Agents page's filter pills (Nairobi/Mombasa/Kisumu/Nakuru/Top
// Rated/Luxury) used to be entirely decorative -- setF() only ever wired
// real filtering for the Properties page's own bar. Location now comes from
// an agent's own real live listings, and Luxury from real listing prices.
test.describe('Find Agents — quick bar actually filters', () => {
  test('a location pill shows only agents with a live listing in that county', async ({ page, request }) => {
    test.setTimeout(60000);
    const marker = `Zagent${Date.now()}`;
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });

    const nairobiAgent = await request.post('/api/auth/register', {
      data: { name: `${marker} Nairobi Agent`, email: `agent_nrb_${Date.now()}@example.com`, password: 'Omari9!Falcon2', phone: '0700888111', role: 'agent', terms_accepted: true },
    }).then(r => r.json());

    await giveAgentId(nairobiAgent.user.id);
    const mombasaAgent = await request.post('/api/auth/register', {
      data: { name: `${marker} Mombasa Agent`, email: `agent_msa_${Date.now()}@example.com`, password: 'Omari9!Falcon2', phone: '0700888222', role: 'agent', terms_accepted: true },
    }).then(r => r.json());
    await giveAgentId(mombasaAgent.user.id);
    await db('agents').whereIn('user_id', [nairobiAgent.user.id, mombasaAgent.user.id]).update({ verified: true });

    const nairobiListing = await request.post('/api/listings', {
      headers: { Authorization: `Bearer ${nairobiAgent.token}` },
      data: { title: `${marker} Westlands Flat`, type: 'buy', county: 'Nairobi', town: 'Westlands', price: 8000000 },
    }).then(r => r.json());
    const mombasaListing = await request.post('/api/listings', {
      headers: { Authorization: `Bearer ${mombasaAgent.token}` },
      data: { title: `${marker} Nyali Villa`, type: 'buy', county: 'Mombasa', town: 'Nyali', price: 9000000 },
    }).then(r => r.json());
    await db('listings').whereIn('id', [nairobiListing.id, mombasaListing.id]).update({ status: 'live' });

    try {
      await page.goto('/');
      await page.evaluate(() => window.SP('agents'));
      // #g-home and #g-home-agents (homepage previews) stay in the DOM
      // regardless of active page -- scope to #g-agents, the real grid.
      const grid = page.locator('#g-agents');
      await expect(grid.getByText(`${marker} Nairobi Agent`)).toBeVisible();
      await expect(grid.getByText(`${marker} Mombasa Agent`)).toBeVisible();

      await page.locator('#agents-filters .fc', { hasText: 'Nairobi' }).click();
      await expect(grid.getByText(`${marker} Nairobi Agent`)).toBeVisible();
      await expect(grid.getByText(`${marker} Mombasa Agent`)).not.toBeVisible();
    } finally {
      await db.destroy();
    }
  });

  test('the Luxury pill shows only agents with a real high-value listing', async ({ page, request }) => {
    test.setTimeout(60000);
    const marker = `Zluxury${Date.now()}`;
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });

    const luxuryAgent = await request.post('/api/auth/register', {
      data: { name: `${marker} Luxury Agent`, email: `agent_lux_${Date.now()}@example.com`, password: 'Omari9!Falcon2', phone: '0700888333', role: 'agent', terms_accepted: true },
    }).then(r => r.json());

    await giveAgentId(luxuryAgent.user.id);
    const budgetAgent = await request.post('/api/auth/register', {
      data: { name: `${marker} Budget Agent`, email: `agent_bud_${Date.now()}@example.com`, password: 'Omari9!Falcon2', phone: '0700888444', role: 'agent', terms_accepted: true },
    }).then(r => r.json());
    await giveAgentId(budgetAgent.user.id);
    await db('agents').whereIn('user_id', [luxuryAgent.user.id, budgetAgent.user.id]).update({ verified: true });

    const luxuryListing = await request.post('/api/listings', {
      headers: { Authorization: `Bearer ${luxuryAgent.token}` },
      data: { title: `${marker} Runda Mansion`, type: 'buy', county: 'Nairobi', town: 'Runda', price: 60000000 },
    }).then(r => r.json());
    const budgetListing = await request.post('/api/listings', {
      headers: { Authorization: `Bearer ${budgetAgent.token}` },
      data: { title: `${marker} Starter Home`, type: 'buy', county: 'Nairobi', town: 'Kasarani', price: 4000000 },
    }).then(r => r.json());
    await db('listings').whereIn('id', [luxuryListing.id, budgetListing.id]).update({ status: 'live' });

    try {
      await page.goto('/');
      await page.evaluate(() => window.SP('agents'));
      const grid = page.locator('#g-agents');
      await page.locator('#agents-filters .fc', { hasText: 'Luxury' }).click();
      await expect(grid.getByText(`${marker} Luxury Agent`)).toBeVisible();
      await expect(grid.getByText(`${marker} Budget Agent`)).not.toBeVisible();
    } finally {
      await db.destroy();
    }
  });
});
