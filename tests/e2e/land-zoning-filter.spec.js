import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';
import { giveAgentId } from './helpers/agent-id.js';

// The Land & Plots page's filter pills used to be entirely cosmetic ("Ready
// Title", "Nairobi Area", "Coast" -- none of them real Land Use/Zoning values,
// and clicking any of them never re-filtered #g-land at all). Now the pills
// are the real zoning values (Residential/Commercial/Agricultural/Mixed-use/
// Industrial) and wired to a dedicated filterLand() that actually re-fetches.
test.describe('Land & Plots — zoning filter actually filters', () => {
  test('clicking a zoning pill shows only listings with that zoning', async ({ page, request }) => {
    test.setTimeout(60000);
    const marker = `Zland${Date.now()}`;
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });

    const agentEmail = `land_filter_agent_${Date.now()}@example.com`;
    const agentReg = await request.post('/api/auth/register', {
      data: { name: `${marker} Agent`, email: agentEmail, password: 'Omari9!Falcon2', phone: '0700777333', role: 'agent', terms_accepted: true },
    }).then(r => r.json());
    await giveAgentId(agentReg.user.id);

    const residential = await request.post('/api/listings', {
      headers: { Authorization: `Bearer ${agentReg.token}` },
      data: { title: `${marker} Residential Plot`, type: 'land', county: 'Nairobi', town: 'Ruaka', price: 8000000, zoning: 'Residential' },
    }).then(r => r.json());
    const agricultural = await request.post('/api/listings', {
      headers: { Authorization: `Bearer ${agentReg.token}` },
      data: { title: `${marker} Agricultural Land`, type: 'land', county: 'Nairobi', town: 'Juja', price: 4500000, zoning: 'Agricultural' },
    }).then(r => r.json());
    // Freshly created listings start status='pending' -- flip both live so
    // GET /api/listings' public query (status='live' only) actually returns them.
    await db('listings').whereIn('id', [residential.id, agricultural.id]).update({ status: 'live' });

    try {
      await page.goto('/land');
      // The home page's featured strip can show the same land listings (it
      // falls back to the newest listings of any type), so look only at the
      // Land & Plots grid.
      const land = page.locator('#g-land');
      await expect(land.getByText(`${marker} Residential Plot`)).toBeVisible();
      await expect(land.getByText(`${marker} Agricultural Land`)).toBeVisible();

      await page.locator('#land-filters .fc', { hasText: 'Residential' }).click();
      await expect(land.getByText(`${marker} Residential Plot`)).toBeVisible();
      await expect(land.getByText(`${marker} Agricultural Land`)).not.toBeVisible();

      await page.locator('#land-filters .fc', { hasText: 'All' }).click();
      await expect(land.getByText(`${marker} Residential Plot`)).toBeVisible();
      await expect(land.getByText(`${marker} Agricultural Land`)).toBeVisible();
    } finally {
      await db.destroy();
    }
  });
});
