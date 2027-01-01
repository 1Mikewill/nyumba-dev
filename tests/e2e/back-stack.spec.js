import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

// Back always returns to the screen shown immediately before: pages, dashboard
// sections, tabs, pop-ups, menus (src/js/back-stack.js). Every step here is a
// real click, and every return is the browser's own Back.

const stamp = Date.now();
let db, host, listingIds;
const shown = page => page.evaluate(() => document.querySelector('.page.act')?.id || 'home');
const at = async (page, id) => expect.poll(() => shown(page)).toBe(id);
const settle = page => page.waitForTimeout(400);
const scrollLocked = page => page.evaluate(() => document.body.style.position === 'fixed' || document.body.style.overflow === 'hidden');

test.beforeAll(async ({ request }) => {
  db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  host = await request.post('/api/auth/register', {
    data: { name: `Back Host ${stamp}`, email: `back_host_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '07' + String(stamp).slice(-8), role: 'host' },
  }).then(r => r.json());
  listingIds = (await db('listings').insert(Array.from({ length: 14 }, (_, n) => ({
    title: `Back Stay ${n} ${stamp}`, type: 'stay', county: 'Nakuru', town: 'Naivasha', price: 5000, nightly_rate: 5000, status: 'live', agent_id: host.user.id, slug: `back-${n}-${stamp}`,
  }))).returning('id')).map(r => r.id);
});
test.afterAll(async () => { await db('listings').whereIn('id', listingIds).delete(); await db.destroy(); });

async function signIn(page) {
  await page.goto('/');
  await page.evaluate(token => { localStorage.setItem('omari_token', token); localStorage.setItem('omari_help_guide_host', '1'); }, host.token);
}

test('pages: one step at a time, in order, and forward again', async ({ page }) => {
  await page.goto('/');
  await page.locator('#nl-services').click(); await at(page, 'services');
  await page.locator('#nl-agents').click(); await at(page, 'agents');
  await page.locator('#nl-services').click(); await at(page, 'services');
  await page.goBack(); await at(page, 'agents');
  await page.goBack(); await at(page, 'services');
  await page.goBack(); await at(page, 'home');
  await page.goForward(); await at(page, 'services');
  await expect(page).toHaveURL(/\/services$/);
});

test('tabs on a page', async ({ page }) => {
  await page.goto('/services');
  await at(page, 'services'); await settle(page);
  await page.locator('#svtab-providers').click();
  await page.locator('#svtab-emergency').click();
  await expect(page.locator('#svc-panel-emergency')).toBeVisible();
  await page.goBack(); await expect(page.locator('#svc-panel-providers')).toBeVisible();
  await page.goBack(); await expect(page.locator('#svc-panel-book')).toBeVisible();
  await at(page, 'services');
});

test('a pop-up closes on Back and the page behind it stays put', async ({ page }) => {
  await page.goto('/');
  await page.locator('#nl-properties').click();
  await page.locator('#nav-properties-menu').getByText(/stays/i).first().click();
  await at(page, 'stays');
  const card = page.locator('#g-stays').getByText(`Back Stay 3 ${stamp}`).first();
  await card.scrollIntoViewIfNeeded(); await settle(page);
  const y = await page.evaluate(() => window.scrollY);
  await card.click();
  const view = page.locator('#m-real-view');
  await expect(view).toHaveClass(/op/);
  await page.goBack();
  await expect(view).not.toHaveClass(/op/);
  await at(page, 'stays');
  expect(await page.evaluate(() => window.scrollY)).toBe(y);
  expect(await scrollLocked(page)).toBe(false);

  // Closed with its own ✕, it leaves nothing behind to press Back through.
  await card.click(); await expect(view).toHaveClass(/op/);
  await view.locator('.mx').first().click(); await settle(page);
  await page.goBack(); await at(page, 'home');
});

test('leaving from a listing comes back to that listing, then to where the list was', async ({ page }) => {
  await page.goto('/stays'); await at(page, 'stays'); await settle(page);
  const card = page.locator('#g-stays').getByText(`Back Stay 5 ${stamp}`).first();
  await card.scrollIntoViewIfNeeded(); await settle(page);
  const y = await page.evaluate(() => window.scrollY);
  expect(y).toBeGreaterThan(100);
  await card.click(); await expect(page.locator('#m-real-view')).toHaveClass(/op/);
  await settle(page);
  await page.evaluate(() => { window.CM('m-real-view'); window.SP('agents'); });
  await at(page, 'agents'); await settle(page);
  await page.goBack(); await at(page, 'stays');
  await expect(page.locator('#m-real-view')).toHaveClass(/op/);
  await expect(page.locator('#m-real-view')).toContainText(`Back Stay 5 ${stamp}`);
  await page.goBack();
  await expect(page.locator('#m-real-view')).not.toHaveClass(/op/);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(y - 60);
  await at(page, 'stays');
});

test('a shared listing link: Back closes it and never traps the visitor', async ({ page }) => {
  await page.goto('/'); await page.goto(`/listing/${listingIds[0]}`);
  await expect(page.locator('#m-real-view')).toHaveClass(/op/, { timeout: 15000 });
  await settle(page);
  await expect(page).toHaveURL(new RegExp(`/listing/${listingIds[0]}$`));
  await page.goBack();
  await expect(page.locator('#m-real-view')).not.toHaveClass(/op/);
  await expect(page).toHaveURL(/\/stays$/);
  await page.goForward();
  await expect(page.locator('#m-real-view')).toHaveClass(/op/);
  await page.goBack(); await settle(page);
  await page.goBack(); await expect(page).toHaveURL(/5173\/$/);
});

test('dashboard sections, the pages around them, and a refresh in the middle', async ({ page }) => {
  await signIn(page);
  await page.goto('/services'); await at(page, 'services');
  await page.waitForFunction(() => !!window.currentUser);
  await page.evaluate(() => window.SP('account')); await at(page, 'host-dashboard'); await settle(page);
  if (await page.locator('.help-guide-back:not([hidden])').count()) { await page.locator('.help-guide-skip').click(); await settle(page); }
  const item = name => page.locator(`#host-portal .ldp-nav-item:has-text("${name}")`);
  const active = id => expect(page.locator(`#${id}`)).toHaveClass(/active/);
  const business = page.locator('#host-portal .ldp-nav-label:has-text("Business")');
  if (!await item('Bookings').isVisible()) await business.click();
  await item('Bookings').click(); await active('hd-bookings');
  await item('Facilities').click(); await active('hd-facilities');
  await settle(page);
  await page.reload(); await at(page, 'host-dashboard'); await active('hd-dashboard'); await settle(page);
  await page.goBack(); await active('hd-bookings');
  await expect(page.locator('#host-portal .ldp-nav-item.ldp-active')).toContainText('Bookings');
  await page.goBack(); await active('hd-dashboard'); await settle(page);
  await page.goBack(); await at(page, 'services');
  await expect(page.locator('#host-portal')).not.toBeVisible();
  expect(await scrollLocked(page)).toBe(false);
  await page.goForward(); await at(page, 'host-dashboard');
  await expect(page.locator('#host-portal')).toBeVisible();
});

test('signing in is stepped over; the back link in the form goes back', async ({ page }) => {
  await page.goto('/'); await page.locator('#nl-agents').click(); await at(page, 'agents');
  await page.evaluate(() => window.SP('signin')); await at(page, 'signin'); await settle(page);
  await page.locator('#signin').getByText(/forgot/i).first().click(); await at(page, 'forgot-password');
  await page.locator('#forgot-password').getByText('← Back to sign in').click(); await at(page, 'signin'); await settle(page);
  await page.locator('#signin input[type=email]').first().fill(`back_host_${stamp}@example.com`);
  await page.locator('#signin input[type=password]').first().fill('Omari9!Falcon2');
  await page.locator('#signin').getByRole('button', { name: /^sign in/i }).first().click();
  await at(page, 'host-dashboard'); await settle(page);
  if (await page.locator('.help-guide-back:not([hidden])').count()) { await page.goBack(); await expect(page.locator('.help-guide-back')).toBeHidden(); }
  await page.goBack(); await at(page, 'agents');
});

test('on a phone, Back closes the menu and the dashboard drawer first', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await signIn(page); await page.goto('/services'); await at(page, 'services'); await settle(page);
  await page.locator('#hamburger, .hamburger, [aria-controls="mm"]').first().click();
  await expect(page.locator('#mm')).toHaveClass(/op/); await settle(page);
  await page.goBack(); await expect(page.locator('#mm')).not.toHaveClass(/op/); await at(page, 'services');

  await page.locator('#hamburger, .hamburger, [aria-controls="mm"]').first().click();
  await page.locator('#mm').getByText('Agents', { exact: false }).first().click(); await at(page, 'agents'); await settle(page);
  await expect(page.locator('#mm')).not.toHaveClass(/op/);
  await page.goBack(); await at(page, 'services');
  await expect(page.locator('#mm')).not.toHaveClass(/op/);
  expect(await scrollLocked(page)).toBe(false);
});

for (const [role, portal] of [['agent', 'agent-portal'], ['provider', 'provider-portal'], ['landlord', 'landlord-portal'], ['admin', 'admin-portal']]) {
  test(`every section of the ${role} dashboard steps back in order`, async ({ page, request }) => {
    test.setTimeout(90000);
    const email = `back_${role}_${stamp}@example.com`;
    const reg = await request.post('/api/auth/register', { data: { name: `Back ${role}`, email, password: 'Omari9!Falcon2', terms_accepted: true, phone: '07' + String(stamp + role.length * 7).slice(-8), role: role === 'admin' ? 'buyer' : role } }).then(r => r.json());
    let token = reg.token;
    if (role === 'admin') {
      await db('users').where({ id: reg.user.id }).update({ role: 'admin' });
      token = (await request.post('/api/auth/login', { data: { email, password: 'Omari9!Falcon2' } }).then(r => r.json())).token;
    }
    await page.goto('/');
    await page.evaluate(t => localStorage.setItem('omari_token', t), token);
    await page.goto('/agents'); await at(page, 'agents');
    await page.waitForFunction(() => !!window.currentUser);
    await page.evaluate(() => window.SP('account')); await at(page, `${role}-dashboard`);
    await page.waitForTimeout(1200);
    if (await page.locator('.help-guide-back:not([hidden])').count()) { await page.locator('.help-guide-skip').click(); await settle(page); }
    const active = page.locator(`#${portal} .ldp-nav-item.ldp-active`);
    const label = async () => (await active.first().textContent()).replace(/\s+/g, ' ').replace(/[\d+]+/g, '').trim();
    // Every menu entry that switches section rather than leaving the dashboard.
    await page.evaluate(p => document.querySelectorAll(`#${p} .ldp-nav-group.collapsed`).forEach(g => g.classList.remove('collapsed')), portal);
    const items = page.locator(`#${portal} .ldp-nav-item[onclick*="this"]`);
    const visited = [await label()];
    for (let n = 0; n < await items.count() && visited.length < 9; n += 1) {
      const item = items.nth(n);
      if (!await item.isVisible() || await item.evaluate(el => el.classList.contains('ldp-active'))) continue;
      await item.click(); await settle(page);
      if (await page.locator('.mo.op').count()) { await page.goBack(); await settle(page); continue; }
      visited.push(await label());
    }
    expect(visited.length).toBeGreaterThan(3);
    for (const expected of visited.slice(0, -1).reverse()) { await page.goBack(); await expect.poll(label).toBe(expected); }
    await page.goBack(); await at(page, 'agents');
    await expect(page.locator(`#${portal}`)).not.toBeVisible();
    expect(await scrollLocked(page)).toBe(false);
  });
}

test('on a phone, Back leaves an open conversation for the list', async ({ page, request }) => {
  const guest = await request.post('/api/auth/register', { data: { name: `Back Guest ${stamp}`, email: `back_guest_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '07' + String(stamp + 99).slice(-8) } }).then(r => r.json());
  await request.post('/api/messages', { headers: { Authorization: `Bearer ${guest.token}` }, data: { recipient_id: host.user.id, listing_id: listingIds[0], body: 'Is it free next week?' } });
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/'); await page.evaluate(t => localStorage.setItem('omari_token', t), guest.token);
  await page.goto('/messages'); await at(page, 'messages');
  await expect(page.locator('.msg-thread-list')).toBeVisible(); await settle(page);
  await page.locator('.msg-thread-list').getByText(/Back Host/).first().click();
  await expect(page.locator('.msg-conversation')).toBeVisible(); await settle(page);
  await page.goBack();
  await expect(page.locator('.msg-thread-list')).toBeVisible();
  await expect(page.locator('.msg-conversation')).not.toBeVisible();
  await at(page, 'messages');
});

// A tab with no history of its own, like the app opened from its icon.
async function launch(page, path) {
  const [opened] = await Promise.all([page.waitForEvent('popup'), page.evaluate(p => { window.open(p); }, path)]);
  await opened.waitForFunction(() => window.history.state?.omari);
  return opened;
}
const entries = page => page.evaluate(() => window.history.length);

test('opened straight on a dashboard, Back shows the home page and then leaves', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await signIn(page);
  const app = await launch(page, '/host-dashboard');
  await at(app, 'host-dashboard');
  await expect.poll(() => entries(app)).toBe(2);
  // Refreshing doesn't put a second one there.
  await app.reload(); await at(app, 'host-dashboard'); await settle(app);
  expect(await entries(app)).toBe(2);
  await app.goBack(); await at(app, 'home');
  await expect(app).toHaveURL(/5173\/$/);
  await expect(app.locator('#host-portal')).not.toBeVisible();
  await expect(app.locator('.hero h1')).toBeVisible();
  expect(await scrollLocked(app)).toBe(false);
  // Nothing is left behind the home page, so the next Back leaves the app.
  expect(await app.evaluate(() => window.navigation.canGoBack)).toBe(false);
  await app.goForward(); await at(app, 'host-dashboard');
  await expect(app.locator('#host-portal')).toBeVisible();
});

test('opened on a dashboard over another site or a new-tab page, Back shows the home page first', async ({ page, context }) => {
  await signIn(page);
  const app = await context.newPage();
  await app.goto('data:text/html,<title>Elsewhere</title>');
  await app.goto('/host-dashboard'); await at(app, 'host-dashboard'); await settle(app);
  await app.goBack(); await at(app, 'home');
  await expect(app).toHaveURL(/5173\/$/);
  await app.goBack(); await expect(app).toHaveTitle('Elsewhere');
});

test('opened on the home page or a public page, nothing is added behind it', async ({ page }) => {
  await signIn(page);
  for (const [path, id] of [['/', 'home'], ['/services', 'services']]) {
    const app = await launch(page, path);
    await at(app, id); await app.waitForFunction(() => !!window.currentUser); await settle(app);
    expect(await entries(app)).toBe(1);
    await app.close();
  }
});

test('opened on the sign-in page, Back from the dashboard shows the home page', async ({ page }) => {
  await page.goto('/');
  const app = await launch(page, '/signin');
  await at(app, 'signin');
  await app.evaluate(() => localStorage.setItem('omari_help_guide_host', '1'));
  await app.locator('#signin input[type=email]').first().fill(`back_host_${stamp}@example.com`);
  await app.locator('#signin input[type=password]').first().fill('Omari9!Falcon2');
  await app.locator('#signin').getByRole('button', { name: /^sign in/i }).first().click();
  await at(app, 'host-dashboard'); await settle(app);
  await app.goBack(); await at(app, 'home');
  await expect(app).toHaveURL(/5173\/$/);
  expect(await app.evaluate(() => window.navigation.canGoBack)).toBe(false);
});
