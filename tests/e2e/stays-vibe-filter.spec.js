import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

// Browse Stays' mood pills (Beachfront/Safari/Mountain/City/Lakeside) used to
// be visual-only -- no column backed them, and an existing code comment
// admitted as much rather than pretend to filter. stay_vibe is now derived
// automatically from county at creation time (never host-picked -- see
// server/stayVibe.js), and the pills actually filter #g-stays by it.
test.describe('Browse Stays — mood pills actually filter', () => {
  test('clicking a vibe pill shows only stays with that derived vibe', async ({ page, request }) => {
    test.setTimeout(60000);
    const marker = `Zstay${Date.now()}`;
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });

    const hostEmail = `stay_vibe_host_${Date.now()}@example.com`;
    const hostReg = await request.post('/api/auth/register', {
      data: { name: `${marker} Host`, email: hostEmail, password: 'Omari9!Falcon2', phone: '0700777666', role: 'host', terms_accepted: true },
    }).then(r => r.json());

    const beach = await request.post('/api/listings', {
      headers: { Authorization: `Bearer ${hostReg.token}` },
      data: { title: `${marker} Diani Beach Cottage`, type: 'stay', county: 'Kwale', town: 'Diani', price: 9000, nightly_rate: 9000 },
    }).then(r => r.json());
    const safari = await request.post('/api/listings', {
      headers: { Authorization: `Bearer ${hostReg.token}` },
      data: { title: `${marker} Mara Safari Camp`, type: 'stay', county: 'Narok', town: 'Talek', price: 25000, nightly_rate: 25000 },
    }).then(r => r.json());
    await db('listings').whereIn('id', [beach.id, safari.id]).update({ status: 'live' });

    try {
      await page.goto('/');
      await page.evaluate(() => window.SP('stays'));
      // #g-home-stays' own boot-populated preview grid stays in the DOM
      // regardless of which page is active, and can match the same listing --
      // scope every assertion to #g-stays (the real Browse Stays grid).
      const grid = page.locator('#g-stays');
      await expect(grid.getByText(`${marker} Diani Beach Cottage`)).toBeVisible();
      await expect(grid.getByText(`${marker} Mara Safari Camp`)).toBeVisible();

      await page.locator('#stays-panel-browse .fb .fc', { hasText: 'Beachfront' }).click();
      await expect(grid.getByText(`${marker} Diani Beach Cottage`)).toBeVisible();
      await expect(grid.getByText(`${marker} Mara Safari Camp`)).not.toBeVisible();

      await page.locator('#stays-panel-browse .fb .fc', { hasText: 'All Stays' }).click();
      await expect(grid.getByText(`${marker} Mara Safari Camp`)).toBeVisible();
    } finally {
      await db.destroy();
    }
  });

  test('"Under 10K/night" filters by real nightly rate, not a fake vibe', async ({ page, request }) => {
    test.setTimeout(60000);
    const marker = `Zbudget${Date.now()}`;
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });

    const hostEmail = `stay_budget_host_${Date.now()}@example.com`;
    const hostReg = await request.post('/api/auth/register', {
      data: { name: `${marker} Host`, email: hostEmail, password: 'Omari9!Falcon2', phone: '0700777777', role: 'host', terms_accepted: true },
    }).then(r => r.json());

    const cheap = await request.post('/api/listings', {
      headers: { Authorization: `Bearer ${hostReg.token}` },
      data: { title: `${marker} Budget Room`, type: 'stay', county: 'Nairobi', town: 'Westlands', price: 6000, nightly_rate: 6000 },
    }).then(r => r.json());
    const pricey = await request.post('/api/listings', {
      headers: { Authorization: `Bearer ${hostReg.token}` },
      data: { title: `${marker} Luxury Suite`, type: 'stay', county: 'Nairobi', town: 'Westlands', price: 35000, nightly_rate: 35000 },
    }).then(r => r.json());
    await db('listings').whereIn('id', [cheap.id, pricey.id]).update({ status: 'live' });

    try {
      await page.goto('/');
      await page.evaluate(() => window.SP('stays'));
      const grid = page.locator('#g-stays');
      await page.locator('#stays-panel-browse .fb .fc', { hasText: 'Under 10K/night' }).click();
      await expect(grid.getByText(`${marker} Budget Room`)).toBeVisible();
      await expect(grid.getByText(`${marker} Luxury Suite`)).not.toBeVisible();
    } finally {
      await db.destroy();
    }
  });
});
