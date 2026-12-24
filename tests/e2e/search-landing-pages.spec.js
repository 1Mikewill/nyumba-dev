import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

// The pages people land on from a search engine: each public page and place
// opens at its own address, says what it is, and links on with real links.

const TOWN = 'Zuritown';
let ids = [];
test.beforeAll(async () => {
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const [{ id: agent_id }] = await db('users').insert({ name: 'Landing Agent', email: `landing_${Date.now()}@example.com`, password_hash: 'x', role: 'agent', phone: '0700123123' }).returning('id');
  const base = { county: 'Kajiado', town: TOWN, agent_id, status: 'live' };
  ids = (await db('listings').insert([
    { ...base, slug: `lp1-${Date.now()}`, title: 'Zuri Cottage', type: 'stay', price: 4000 },
    { ...base, slug: `lp2-${Date.now()}`, title: 'Zuri Flat', type: 'rent', price: 20000 },
    { ...base, slug: `lp3-${Date.now()}`, title: 'Zuri Plot', type: 'land', price: 900000 },
  ]).returning('id')).map(r => r.id);
  await db.destroy();
});
test.afterAll(async () => {
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  await db('listings').whereIn('id', ids).del();
  await db.destroy();
});

test('a town address opens that service for that town', async ({ page }) => {
  for (const [path, grid, title, has, heading] of [
    ['/stays/zuritown', '#g-stays', '#stays-title', 'Zuri Cottage', 'BnBs & short stays in Zuritown'],
    ['/for-rent/zuritown', '#g-props', '#prop-title', 'Zuri Flat', 'Houses & apartments for rent in Zuritown'],
    ['/land/zuritown', '#g-land', '#land-title', 'Zuri Plot', 'Land & plots for sale in Zuritown'],
  ]) {
    await page.goto(path);
    await expect(page.locator(title)).toHaveText(heading);
    await expect(page.locator(`${grid} .pc`)).toHaveCount(1);
    await expect(page.locator(grid)).toContainText(has);
    await expect(page).toHaveURL(new RegExp(path + '$'));
    await expect(page).toHaveTitle(/Zuritown, Kenya \| OMARI Platform$/);
    await expect(page.locator('#prerender')).toHaveCount(0);
    await expect(page.locator('h1:visible')).toHaveCount(1);
  }
});

test('the guide under a page links on without reloading, and Back returns', async ({ page }) => {
  await page.goto('/stays');
  const guide = page.locator('#page-guide');
  await expect(guide).toContainText('How do I book a BnB on OMARI?');
  await page.evaluate(() => { window.stillHere = true; });
  await guide.getByRole('link', { name: 'BnBs in Zuritown' }).click();
  await expect(page.locator('#stays-title')).toHaveText('BnBs & short stays in Zuritown');
  await guide.getByRole('link', { name: 'Houses & apartments for rent' }).click();
  await expect(page.locator('#properties')).toHaveClass(/act/);
  await expect(page.locator('#tg-rent')).toHaveClass(/on/);
  await page.goBack();
  await expect(page).toHaveURL(/\/stays\/zuritown$/);
  await expect(page.locator('#stays-title')).toHaveText('BnBs & short stays in Zuritown');
  expect(await page.evaluate(() => window.stillHere)).toBe(true);
  await page.goto('/signin');
  await expect(guide).toBeHidden();
});

test('the rental management page is public, shows the price and starts a landlord sign-up', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/rental-management');
  const box = page.locator('#rental-management');
  await expect(box.getByRole('heading', { level: 1 })).toHaveText('Rental management system for Kenyan landlords');
  await expect(box.getByRole('row', { name: /^20 units/ })).toContainText('KES 2,850');
  await expect(page.locator('#page-guide')).toContainText('Do my tenants need an account?');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await box.getByRole('button', { name: 'Start free' }).click();
  await expect(page.locator('#signup')).toHaveClass(/act/);
  await expect(page.locator('#su-role')).toHaveValue('landlord');
});

test('a trade address opens the providers for that trade', async ({ page }) => {
  await page.goto('/services/plumbing');
  await expect(page.locator('#svc-panel-providers')).toBeVisible();
  await expect(page.locator('#prov-skill-filter')).toHaveValue('plumbing');
  await expect(page.locator('#services-title')).toHaveText('Plumbing services in Kenya');
  await expect(page).toHaveTitle(/^Plumbing Services in Kenya/);
});

test('a guide opens at its own address', async ({ page }) => {
  await page.goto('/blog/kmrc-home-loans');
  await expect(page.locator('#m-blog h1')).toContainText('KMRC home loans');
  await expect(page).toHaveURL(/\/blog\/kmrc-home-loans$/);
  await page.locator('#m-blog .mx').click();
  await expect(page.locator('#blog')).toHaveClass(/act/);
});

test('a listing title is a real link, and a plain click still opens the quick view', async ({ page }) => {
  await page.goto('/stays/zuritown');
  const link = page.locator('#g-stays .pn a');
  await expect(link).toHaveAttribute('href', `/listing/${ids[0]}`);
  await link.click();
  await expect(page.locator('#m-real-view')).toBeVisible();
  await expect(page).toHaveURL(/\/stays\/zuritown$/);
});
