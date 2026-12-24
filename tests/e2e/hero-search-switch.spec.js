import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

// The homepage search panel (src/js/home-search.js): Buy, Rent, Stays and Land
// each ask only what fits them, the button counts real matches, and all 47
// counties sit inside the location box.

const TOWN = `Zz${Date.now()}`;
let ids = [];

test.beforeAll(async () => {
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const [{ id: agent_id }] = await db('users').insert({ name: 'Panel Agent', email: `panel_${Date.now()}@example.com`, password_hash: 'x', role: 'agent', phone: '0700123123' }).returning('id');
  const base = { county: 'Kajiado', town: TOWN, agent_id, status: 'live' };
  const rows = await db('listings').insert([
    { ...base, slug: `p1-${TOWN}`, title: 'Small Plot', type: 'land', price: 900000, size: '50x100', acres: 0.1148, zoning: 'Residential' },
    { ...base, slug: `p2-${TOWN}`, title: 'Farm', type: 'land', price: 6000000, size: '5 acres', acres: 5, zoning: 'Agricultural' },
    { ...base, slug: `p3-${TOWN}`, title: 'Bedsit', type: 'rent', price: 9000, bedrooms: 0 },
    { ...base, slug: `p4-${TOWN}`, title: 'Cottage', type: 'stay', price: 4000, max_guests: 2 },
    { ...base, slug: `p5-${TOWN}`, title: 'Villa Stay', type: 'stay', price: 9000, max_guests: 8 },
  ]).returning('id');
  ids = rows.map(r => r.id);
  await db.destroy();
});
test.afterAll(async () => {
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  await db('listings').whereIn('id', ids).del();
  await db.destroy();
});

const tab = (page, name) => page.locator('#hs-tabs').getByRole('button', { name, exact: true });
const field = (page, name) => page.locator('#hs-fields').getByRole('button', { name, exact: true });
const pick = async (page, name, option) => {
  await field(page, name).click();
  await page.locator('#hs-options').getByRole('button', { name: option, exact: true }).click();
};

test('each tab asks only for what fits it, and land never asks for bedrooms', async ({ page }) => {
  await page.goto('/');
  const names = async () => (await page.locator('#hs-fields .hsf').allInnerTexts()).map(t => t.trim());
  expect(await names()).toEqual(['Property type', 'Bedrooms', 'Price']);
  await tab(page, 'Rent').click();
  expect(await names()).toEqual(['Property type', 'Bedrooms', 'Monthly rent']);
  await tab(page, 'Stays').click();
  expect(await names()).toEqual(['Check in', 'Check out', 'Guests', 'Price a night']);
  await tab(page, 'Land').click();
  expect(await names()).toEqual(['Plot size', 'Land use', 'Price']);
  await expect(tab(page, 'Land')).toHaveAttribute('aria-pressed', 'true');
  await expect(tab(page, 'Buy')).toHaveAttribute('aria-pressed', 'false');
});

test('filters narrow the listings and the button counts them', async ({ page }) => {
  await page.goto('/');
  await tab(page, 'Land').click();
  await page.fill('#hs', TOWN.toLowerCase());
  await expect(page.locator('#hs-go')).toHaveText('Show 2 plots');
  await expect(page.locator('#g-home .pc')).toHaveCount(2);
  await page.locator('#hs-places-close').click();

  await pick(page, 'Plot size', '50 x 100 ft or less');
  await expect(page.locator('#hs-go')).toHaveText('Show 1 plot');
  await expect(page.locator('#g-home')).toContainText('Small Plot');
  await expect(page.locator('#g-home')).not.toContainText('Farm');

  await pick(page, 'Land use', 'Industrial');
  await expect(page.locator('#hs-go')).toHaveText('No matches, clear filters');
  await expect(page.locator('#g-home')).toContainText('Nothing matches these filters yet');
  await page.locator('#hs-go').click();
  await expect(page.locator('#hs')).toHaveValue('');
  await expect(page.locator('#hs-go')).toHaveText(/^Show [\d,]+ plots?$/);

  await page.locator('#g-home-link').click();
  await expect(page.locator('#g-home-title')).toHaveText('Featured listings');
  await expect(page.locator('#g-home')).not.toHaveAttribute('data-mode', 'results');
});

test('stays filter by guests, and a check out before check in is explained', async ({ page }) => {
  await page.goto('/');
  await tab(page, 'Stays').click();
  await page.fill('#hs', TOWN);
  await page.locator('#hs-places-close').click();
  await expect(page.locator('#hs-go')).toHaveText('Show 2 stays');
  await expect(page.locator('#home-stays')).toBeHidden(); // the results already list the stays
  await pick(page, 'Guests', '4 guests');
  await expect(page.locator('#hs-go')).toHaveText('Show 1 stay');
  await expect(page.locator('#g-home')).toContainText('Villa Stay');
  await page.locator('[data-date="check_in"]').fill('2030-05-10');
  await page.locator('[data-date="check_out"]').fill('2030-05-09');
  await expect(page.locator('#hs-note')).toHaveText('Check out must be after check in.');
  await page.locator('[data-date="check_out"]').fill('2030-05-12');
  await expect(page.locator('#hs-go')).toHaveText('Show 1 stay');
});

test('the location box holds all 47 counties, narrows as you type, and clears', async ({ page }) => {
  await page.goto('/');
  await page.locator('#hs').click();
  const counties = page.locator('#hs-counties button');
  await expect(counties).toHaveCount(47);
  await expect(counties.first()).toHaveText('Nairobi');
  await page.fill('#hs', 'tur');
  await expect(counties).toHaveText(['Turkana']);
  await counties.first().click();
  await expect(page.locator('#hs')).toHaveValue('Turkana');
  await expect(page.locator('#hs-places')).toBeHidden();
  await page.locator('#hs-clear').click();
  await expect(page.locator('#hs')).toHaveValue('');
});

test('My dashboard and BnB & Stays sit between the tagline and the search, and stays opens the stays page', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.locator('.hsub')).toHaveText('OMARI is one marketplace and agency to buy, rent, stay and invest in Kenyan property.');
  const y = async sel => (await page.locator(sel).boundingBox());
  const [line, dash, stays, panel] = [await y('.hsub'), await y('#hero-dashboard-btn'), await y('#hero-stays-btn'), await y('#hs-panel')];
  expect(dash.y).toBeGreaterThanOrEqual(line.y + line.height);
  expect(dash.y).toBe(stays.y);
  expect(panel.y).toBeGreaterThanOrEqual(dash.y + dash.height);
  await page.locator('#hero-stays-btn').click();
  await expect(page.locator('#stays')).toHaveClass(/act/);
  await expect(page).toHaveURL(/\/stays$/);
});

test('the whole box folds away, says what is being searched, and stays folded next time', async ({ page }) => {
  await page.goto('/');
  const fold = page.locator('#hs-fold');
  await expect(fold).toHaveAttribute('aria-expanded', 'true');
  await tab(page, 'Rent').click();
  await pick(page, 'Bedrooms', '2 or more');
  await page.fill('#hs', TOWN);
  await fold.click();
  await expect(page.locator('#hs-body')).toBeHidden();
  await expect(page.locator('#hs-panel')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(page.locator('#hs-summary')).toHaveText(`Rent, ${TOWN}, 2 or more`);

  await page.reload();
  await expect(fold).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#hs-body')).toBeHidden();
  await fold.click();
  await expect(page.locator('#hs-go')).toBeVisible();
});

test('on a computer the location, fields and button share one line', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const y = async sel => (await page.locator(sel).first().boundingBox()).y;
  for (const name of ['Buy', 'Rent', 'Stays', 'Land']) {
    await tab(page, name).click();
    const line = await y('.hsp-place');
    expect(await y('.hsf')).toBe(line);
    expect(await y('#hs-go')).toBe(line);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
