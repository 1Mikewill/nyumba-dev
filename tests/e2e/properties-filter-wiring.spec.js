import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';
import { giveAgentId } from './helpers/agent-id.js';

// The Properties page's quick filter bar used to only really filter by
// county -- Apartment/Villa/Townhouse/Verified pills existed, matched real
// data shapes, but setF() never did anything with them (clicking one behaved
// exactly like "All"). The Advanced Filters panel was worse: Property Type
// was read from the dropdown and then silently dropped before reaching the
// server. Both are now wired to real, backend-filterable columns.
test.describe('Properties — quick bar and advanced filters actually filter', () => {
  test('the quick bar filters by property type and verified status', async ({ page, request }) => {
    test.setTimeout(60000);
    const marker = `Zprop${Date.now()}`;
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });

    const agentEmail = `prop_filter_agent_${Date.now()}@example.com`;
    const agentReg = await request.post('/api/auth/register', {
      data: { name: `${marker} Agent`, email: agentEmail, password: 'Omari9!Falcon2', phone: '0700777444', role: 'agent', terms_accepted: true },
    }).then(r => r.json());
    await giveAgentId(agentReg.user.id);

    const apartment = await request.post('/api/listings', {
      headers: { Authorization: `Bearer ${agentReg.token}` },
      data: { title: `${marker} City Apartment`, type: 'buy', county: 'Nairobi', town: 'Kilimani', price: 12000000, property_type: 'Apartment' },
    }).then(r => r.json());
    const villa = await request.post('/api/listings', {
      headers: { Authorization: `Bearer ${agentReg.token}` },
      data: { title: `${marker} Garden Villa`, type: 'buy', county: 'Nairobi', town: 'Karen', price: 45000000, property_type: 'Villa' },
    }).then(r => r.json());
    await db('listings').whereIn('id', [apartment.id, villa.id]).update({ status: 'live' });
    await db('listings').where({ id: apartment.id }).update({ verified: true });

    try {
      await page.goto('/for-sale');
      // #g-home's own boot-populated recent-listings grid stays in the DOM
      // regardless of which page is active, and can show the same listing --
      // scope every assertion to #g-props (the real Properties grid) so a
      // strict-mode "resolved to 2 elements" doesn't come from that, not a
      // real filter bug.
      const grid = page.locator('#g-props');
      await expect(grid.getByText(`${marker} City Apartment`)).toBeVisible();
      await expect(grid.getByText(`${marker} Garden Villa`)).toBeVisible();

      await page.locator('#prop-filters .fc', { hasText: 'Apartment' }).click();
      await expect(grid.getByText(`${marker} City Apartment`)).toBeVisible();
      await expect(grid.getByText(`${marker} Garden Villa`)).not.toBeVisible();

      await page.locator('#prop-filters .fc', { hasText: 'All' }).click();
      await page.locator('#prop-filters .fc', { hasText: 'Verified ✓' }).click();
      await expect(grid.getByText(`${marker} City Apartment`)).toBeVisible();
      await expect(grid.getByText(`${marker} Garden Villa`)).not.toBeVisible();
    } finally {
      await db.destroy();
    }
  });

  test('the advanced panel filters by property type and off-plan together', async ({ page, request }) => {
    test.setTimeout(60000);
    const marker = `Zadv${Date.now()}`;
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });

    const agentEmail = `adv_filter_agent_${Date.now()}@example.com`;
    const agentReg = await request.post('/api/auth/register', {
      data: { name: `${marker} Agent`, email: agentEmail, password: 'Omari9!Falcon2', phone: '0700777555', role: 'agent', terms_accepted: true },
    }).then(r => r.json());
    await giveAgentId(agentReg.user.id);

    const offPlanVilla = await request.post('/api/listings', {
      headers: { Authorization: `Bearer ${agentReg.token}` },
      data: { title: `${marker} Off-Plan Villa`, type: 'buy', county: 'Nairobi', town: 'Runda', price: 30000000, property_type: 'Villa', off_plan: true },
    }).then(r => r.json());
    const readyVilla = await request.post('/api/listings', {
      headers: { Authorization: `Bearer ${agentReg.token}` },
      data: { title: `${marker} Ready Villa`, type: 'buy', county: 'Nairobi', town: 'Runda', price: 30000000, property_type: 'Villa' },
    }).then(r => r.json());
    await db('listings').whereIn('id', [offPlanVilla.id, readyVilla.id]).update({ status: 'live' });

    try {
      await page.goto('/for-sale');
      const grid = page.locator('#g-props');
      await page.getByRole('button', { name: /Advanced Filters/i }).click();
      await page.selectOption('#adv-type', 'Villa');
      await page.locator('#adv-offplan').check();
      await page.getByRole('button', { name: 'Apply Filters' }).click();

      await expect(grid.getByText(`${marker} Off-Plan Villa`)).toBeVisible();
      await expect(grid.getByText(`${marker} Ready Villa`)).not.toBeVisible();
    } finally {
      await db.destroy();
    }
  });
});
