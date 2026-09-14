import 'dotenv/config';
import { test, expect } from '@playwright/test';
import path from 'path';
import { fileURLToPath } from 'url';
import knex from 'knex';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TEST_PHOTO = path.join(__dirname, 'fixtures', 'test-photo.png');

// Three previously-open QA findings, each fixed and verified here against the
// real running app: a role-gate race on a hard refresh of List a Property, a
// duplicate photo-upload listener bug, and Map Search's dead action button.

test('an agent hard-navigating directly to List a Property sees the real form, not the permission gate', async ({ page, request }) => {
  test.setTimeout(60000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const email = `qa_fix_agent_${Date.now()}@example.com`;
  const reg = await request.post('/api/auth/register', {
    data: { name: 'QA Fix Agent', email, password: 'Omari9!Falcon2', phone: '0700333222', role: 'agent' },
  }).then(r => r.json());

  await page.goto('/');
  await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
  // A direct navigation, not an in-app link click -- this is exactly the hard
  // refresh / deep-link scenario the original bug only affected.
  await page.goto('/list-property');

  await expect(page.locator('#lp-form-wrap')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('#lp-role-gate')).toBeHidden();

  await db('users').where({ id: reg.user.id }).delete();
  await db.destroy();
});

test('selecting one photo after multiple visits to List a Property queues exactly one, not a stacked duplicate per visit', async ({ page, request }) => {
  test.setTimeout(60000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const email = `qa_fix_photo_${Date.now()}@example.com`;
  const reg = await request.post('/api/auth/register', {
    data: { name: 'QA Fix Photo Agent', email, password: 'Omari9!Falcon2', phone: '0700333444', role: 'agent' },
  }).then(r => r.json());

  await page.goto('/');
  await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
  await page.goto('/list-property');
  await expect(page.locator('#lp-form-wrap')).toBeVisible({ timeout: 15000 });

  // Three ordinary in-app round trips away and back, no reloads -- the exact
  // repro shape from the original finding.
  for (let i = 0; i < 3; i++) {
    await page.evaluate(() => window.SP('home'));
    await page.waitForTimeout(150);
    await page.evaluate(() => window.SP('list-property'));
    await page.waitForTimeout(150);
  }

  await page.locator('#photo-input').setInputFiles(TEST_PHOTO);
  await expect(page.locator('#photo-count')).toHaveText('1/20 photos');
  await expect(page.locator('#photo-preview > div')).toHaveCount(1);

  await db('users').where({ id: reg.user.id }).delete();
  await db.destroy();
});

test('Map Search\'s primary action button on a sample card gives clear feedback instead of doing nothing', async ({ page }) => {
  test.setTimeout(60000);
  await page.goto('/map-search');
  // The panel list is pure client-side demo data (renderMapPanel() over the
  // hardcoded PROPS/PROP_COORDS objects, no API call at all) but it's only
  // populated from inside initOmariMap()'s callback, which only fires once
  // Google's real Maps JS API script has finished loading over the network --
  // a fixed sleep here previously guessed at that timing, which is exactly
  // the kind of assumption a slower, cold CI browser can blow past. Poll for
  // the actual DOM state instead so this passes as soon as it's really ready,
  // however long that takes, rather than an arbitrary guessed window.
  await page.waitForFunction(
    () => document.querySelectorAll('#map-list .map-panel-card').length > 0,
    { timeout: 20000 }
  );

  const card = page.locator('#map-list .map-panel-card').first();
  await expect(card).toBeVisible({ timeout: 10000 });
  const primaryBtn = card.locator('button').first();
  await primaryBtn.click();

  // T() renders its toast into #toast-container (or similar) -- assert on the
  // actual message text rather than a specific container selector, since the
  // fix's whole point is that this text now appears where nothing did before.
  await expect(page.getByText('sample listing for map demonstration', { exact: false })).toBeVisible({ timeout: 5000 });
});
