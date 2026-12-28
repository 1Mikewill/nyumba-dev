import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

// "Find a service provider near me", on a phone: from the home page with a
// shared location, with a typed estate when location is refused, when nobody
// is close, and a provider setting where they work from. The place lookup is
// mocked; everything else is the real server and database.
test.use({ viewport: { width: 390, height: 844 } });

let db;
test.beforeAll(() => { db = knex({ client: 'pg', connection: process.env.DATABASE_URL }); });
test.afterAll(() => db.destroy());

// A spot in the far north, away from every other spec's providers.
const HERE = { latitude: 3.12, longitude: 35.6 };
const stamp = Date.now();

async function signUp(request, name, email) {
  const res = await request.post('/api/auth/register', {
    data: { name, email, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0712345678', role: 'provider', skills: ['plumbing'], location: 'Turkana' },
  });
  expect(res.status(), await res.text()).toBe(201);
  return res.json();
}

test('a customer finds the closest fundis from the home page', async ({ page, request, context }) => {
  const users = [];
  for (const [name, lat] of [['Far', 3.17], ['Close', 3.13]]) {
    const { user } = await signUp(request, `${name} Fundi ${stamp}`, `near_${name}_${stamp}@example.com`);
    users.push(user.id);
    await db('service_providers').where({ user_id: user.id }).update({ verified: true, base_lat: lat, base_lng: 35.6 });
  }
  try {
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation(HERE);
    await page.goto('/');
    await page.locator('#home .near-open').click();
    await page.locator('#near-gps').click();
    await expect(page.locator('#near-note')).toContainText('Choose the service you need first');
    await page.selectOption('#near-skill', 'plumbing');
    await page.locator('#near-gps').click();

    const cards = page.locator('#g-provs .pro-card');
    await expect(cards).toHaveCount(2, { timeout: 10000 });
    await expect(page.locator('#m-near-me')).not.toHaveClass(/op/);
    await expect(cards.nth(0)).toContainText(`Close Fundi ${stamp}`);
    await expect(cards.nth(0)).toContainText('Less than 2 km away');
    await expect(cards.nth(1)).toContainText('About 6 km away');
    await expect(page.locator('#prov-near-bar')).toContainText('Plumbing providers near you');

    // Another service nobody offers here: said plainly, with a way out.
    await page.selectOption('#prov-skill-filter', 'painting');
    await expect(page.locator('#prov-near-bar')).toContainText('none within 50 km');
    await page.locator('#prov-near-bar button', { hasText: 'See everyone' }).click();
    await expect(page.locator('#prov-near-bar')).toBeHidden();
  } finally {
    await db('service_providers').whereIn('user_id', users).delete();
    await db('users').whereIn('id', users).delete();
  }
});

test('a refused location falls back to typing an estate, never a guess', async ({ page, request }) => {
  const { user } = await signUp(request, `Typed Fundi ${stamp}`, `near_typed_${stamp}@example.com`);
  await db('service_providers').where({ user_id: user.id }).update({ verified: true, base_lat: 3.12, base_lng: 35.9 });
  const outside = [];
  page.on('request', r => { if (/ipapi/.test(r.url())) outside.push(r.url()); });
  await page.route('**/api/geocode?**', route => (route.request().url().includes('Lodwar')
    ? route.fulfill({ json: { lat: 3.1191, lng: 35.5973 } })
    : route.fulfill({ status: 404, json: { error: 'Location not found' } })));
  try {
    await page.goto('/services');
    await page.locator('#services .near-open').click();
    await page.selectOption('#near-skill', 'plumbing');
    await page.locator('#near-gps').click();
    await expect(page.locator('#near-note')).toContainText('Type your estate or town instead');
    await page.fill('#near-place', 'Zzz');
    await page.locator('#near-go').click();
    await expect(page.locator('#near-note')).toContainText('couldn’t find “Zzz”');
    await page.fill('#near-place', 'Lodwar');
    await page.press('#near-place', 'Enter');
    await expect(page.locator('#prov-near-bar')).toContainText('near Lodwar');
    await expect(page.locator('#prov-near-bar')).toContainText('Nobody covers this spot yet');
    await expect(page.locator('#g-provs .pro-card').first()).toContainText('About 33 km away');
    expect(outside).toEqual([]);
  } finally {
    await db('service_providers').where({ user_id: user.id }).delete();
    await db('users').where({ id: user.id }).delete();
  }
});

test('a provider sets where they work from', async ({ page, request, context }) => {
  const { user, token } = await signUp(request, `Setup Fundi ${stamp}`, `near_setup_${stamp}@example.com`);
  try {
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ latitude: -1.292066, longitude: 36.821945 });
    await page.addInitScript(t => { localStorage.setItem('omari_token', t); localStorage.setItem('omari_guide_seen_provider', '1'); }, token);
    await page.goto('/provider-dashboard');
    const step = page.locator('.pd-step', { hasText: 'Set where you work from' });
    await expect(step).toBeVisible({ timeout: 15000 });
    await page.evaluate(() => document.querySelector('.help-guide-skip')?.click());
    await step.locator('button').click();
    await page.locator('#pp-area-gps').click();
    await expect(page.locator('#pp-area-status')).toContainText('Using your current location');
    await page.selectOption('#pp-radius', '20');
    await page.locator('#pp-submit-btn').click();
    await expect(page.locator('#m-provider-profile')).not.toHaveClass(/op/, { timeout: 10000 });
    await expect(page.locator('.pd-step.done', { hasText: 'Set where you work from' })).toHaveCount(1, { timeout: 10000 });
    const saved = await db('service_providers').where({ user_id: user.id }).first();
    expect([Number(saved.base_lat), Number(saved.base_lng), saved.service_radius_km]).toEqual([-1.29, 36.82, 20]);
  } finally {
    await db('service_providers').where({ user_id: user.id }).delete();
    await db('users').where({ id: user.id }).delete();
  }
});
