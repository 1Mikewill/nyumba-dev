import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';
import { ALL_ADMIN_PERMISSIONS } from '../../shared/permissions.js';

// When something fails, the person is told. These used to fail quietly:
// an empty list that read as "nothing here", a balance stuck on "—", a
// setting that looked saved, photos that never arrived. Each request is
// made to fail with page.route, then the visible message is checked.
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82]);
const SERVER_ERROR = { status: 500, contentType: 'application/json', body: '{"error":"boom"}' };

async function register(request, role, label) {
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const data = { name: `${label} User`, email: `vis_fail_${label}_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700123456' };
  if (role) data.role = role;
  return request.post('/api/auth/register', { data }).then(r => r.json());
}

async function signIn(page, token, path = '/') {
  await page.goto('/');
  await page.evaluate(t => localStorage.setItem('omari_token', t), token);
  await page.goto(path);
  await page.waitForFunction(() => !!window.currentUser);
}

test('bookings, saved properties and requests say they could not load, and Try again works', async ({ page, request }) => {
  test.setTimeout(60000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const buyer = await register(request, null, 'lists');
  try {
    await signIn(page, buyer.token);

    await page.route('**/api/bookings', route => route.fulfill(SERVER_ERROR));
    await page.evaluate(() => window.SP('bookings'));
    await expect(page.locator('#bk-list')).toContainText(/couldn.t load your bookings/, { timeout: 10000 });
    await expect(page.locator('#bk-emp')).toBeHidden();
    await page.unroute('**/api/bookings');
    await page.locator('#bk-list .load-error-retry').click();
    await expect(page.locator('#bk-emp')).toBeVisible({ timeout: 10000 });

    await page.route('**/api/saved-properties', route => route.abort());
    await page.evaluate(() => window.SP('wishlist'));
    await expect(page.locator('#g-wish')).toContainText(/couldn.t load your saved properties/, { timeout: 10000 });
    await expect(page.locator('#wl-emp')).toBeHidden();
    await page.unroute('**/api/saved-properties');

    await page.route('**/api/requests', route => route.fulfill(SERVER_ERROR));
    await page.evaluate(() => window.SP('requests'));
    await expect(page.locator('#g-requests')).toContainText(/couldn.t load your requests/, { timeout: 10000 });
    await page.unroute('**/api/requests');
  } finally {
    await db('users').where({ id: buyer.user.id }).delete();
    await db.destroy();
  }
});

test('a search that fails says so instead of "no matches"', async ({ page }) => {
  await page.goto('/');
  await page.route('**/api/listings?**', route => route.fulfill(SERVER_ERROR));
  await page.evaluate(() => window.runGlobalSearch('Westlands'));
  await expect(page.locator('#search-properties')).toContainText('We couldn\'t search properties just now', { timeout: 10000 });
  await expect(page.locator('#search-properties')).not.toContainText('No properties match');
});

test('a balance that fails to load says so, not "—"', async ({ page, request }) => {
  test.setTimeout(60000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const landlord = await register(request, 'landlord', 'balance');
  try {
    await page.route('**/api/payouts/balance', route => route.fulfill(SERVER_ERROR));
    await signIn(page, landlord.token, '/landlord-dashboard');
    await page.evaluate(() => window.openLandlordPortal(true));
    await expect(page.locator('#ldp-balance-available')).toHaveText(/Couldn.t load/, { timeout: 10000 });
  } finally {
    await db('users').where({ id: landlord.user.id }).delete();
    await db.destroy();
  }
});

test('a host\'s booking alert setting that fails to save springs back and says so', async ({ page, request }) => {
  test.setTimeout(60000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const host = await register(request, 'host', 'alert');
  try {
    await signIn(page, host.token, '/host-dashboard');
    await expect(page.locator('#host-dashboard')).toHaveClass(/act/, { timeout: 10000 });
    await page.evaluate(() => window.hdNav(null, 'hd-bookings'));
    const box = page.locator('#hd-pref-new_booking_received');
    await expect(box).toBeVisible();
    const before = await box.isChecked();
    await page.route('**/api/stays/ext/host-dashboard/notification-preferences', route => (
      route.request().method() === 'PUT' ? route.fulfill(SERVER_ERROR) : route.continue()
    ));
    await box.click();
    await expect(page.locator('#toast')).toHaveText(/couldn.t save that setting/, { timeout: 10000 });
    expect(await box.isChecked()).toBe(before);
  } finally {
    await db('users').where({ id: host.user.id }).delete();
    await db.destroy();
  }
});

test('a rejected or failed reset request is explained, and the form stays', async ({ page }) => {
  await page.goto('/forgot-password');
  await page.route('**/api/auth/forgot-password', route => route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'Disposable or temporary email addresses are not allowed. Please use a real email address.' }) }));
  await page.fill('#fp-email', 'someone@mailinator.com');
  await page.locator('#fp-submit-btn').click();
  await expect(page.locator('#toast')).toHaveText('Disposable or temporary email addresses are not allowed. Please use a real email address.', { timeout: 10000 });
  await expect(page.locator('#fp-form')).toBeVisible();
  await page.unroute('**/api/auth/forgot-password');

  await page.route('**/api/auth/forgot-password', route => route.abort());
  await page.locator('#fp-submit-btn').click();
  await expect(page.locator('#toast')).toHaveText(/couldn.t send the reset link\. Check your connection/, { timeout: 10000 });
  await expect(page.locator('#fp-form')).toBeVisible();
});

test('signing back in tells the person when OMARI can\'t be reached', async ({ page, request }) => {
  test.setTimeout(60000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const buyer = await register(request, null, 'restore');
  try {
    await page.goto('/');
    await page.evaluate(t => localStorage.setItem('omari_token', t), buyer.token);
    await page.route('**/api/auth/me', route => route.fulfill(SERVER_ERROR));
    await page.goto('/');
    await expect(page.locator('#toast')).toHaveText(/couldn.t reach OMARI to sign you back in/, { timeout: 15000 });
    // A server error isn't "you're signed out": the token stays for a refresh.
    expect(await page.evaluate(() => localStorage.getItem('omari_token'))).toBe(buyer.token);
  } finally {
    await db('users').where({ id: buyer.user.id }).delete();
    await db.destroy();
  }
});

test('clearing history that fails to clear says so and keeps it', async ({ page, request }) => {
  test.setTimeout(60000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const buyer = await register(request, null, 'history');
  try {
    await signIn(page, buyer.token);
    await page.route('**/api/recently-viewed', route => (
      route.request().method() === 'DELETE' ? route.fulfill(SERVER_ERROR) : route.continue()
    ));
    await page.evaluate(() => window.clearRecentlyViewed());
    await expect(page.locator('#toast')).toHaveText(/couldn.t clear your history/, { timeout: 10000 });
  } finally {
    await db('users').where({ id: buyer.user.id }).delete();
    await db.destroy();
  }
});

test('listing photos that fail to upload are named in the confirmation', async ({ page, request }) => {
  test.setTimeout(90000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const landlord = await register(request, 'landlord', 'photos');
  try {
    await signIn(page, landlord.token, '/landlord-dashboard');
    await page.evaluate(() => window.openLandlordPortal(true));
    await page.waitForTimeout(800);
    await page.evaluate(() => window.ldpNav(null, 'ldp-properties'));

    await page.locator('#landlord-portal .ldp-topbar').getByRole('button', { name: /Add Property/ }).click();
    await expect(page.locator('#m-add-building')).toHaveClass(/op/);
    await page.fill('#ab-title', `Photo Fail Court ${Date.now()}`);
    await page.locator('[data-ta-input="ab-county"]').click();
    await page.locator('[data-ta-input="ab-county"]').fill('Nairobi');
    await page.locator('[data-ta-list="ab-county"]').getByText('Nairobi', { exact: true }).click();
    await page.fill('#ab-town', 'Westlands');
    await page.locator('#ab-submit-btn').click();
    await expect(page.locator('#m-add-building')).not.toHaveClass(/op/, { timeout: 10000 });
    await page.locator('#ldp-props-full button:has-text("List on Platform")').click();
    await expect(page.locator('#ab-modal-title')).toHaveText('List on Platform');

    await page.locator('#m-add-building button:has-text("+ Add Unit Type")').click();
    const card = page.locator('#ab-unit-types > div').first();
    await card.locator('input[placeholder="e.g. Bedsitter"]').fill('Bedsitter');
    await card.locator('input[placeholder="e.g. 8000"]').fill('8000');
    await card.locator('input[type="file"]').setInputFiles({ name: 'room.png', mimeType: 'image/png', buffer: PNG });

    await page.route('**/api/listings/*/photos', route => route.fulfill(SERVER_ERROR));
    await page.locator('#ab-submit-btn').click();
    await expect(page.locator('#m-add-building')).not.toHaveClass(/op/, { timeout: 15000 });
    await expect(page.locator('#toast')).toContainText('Photos did not upload for: Bedsitter (the photo service did not respond). Those were saved without photos.');
  } finally {
    const props = await db('properties').where({ agent_id: landlord.user.id }).select('id');
    await db('listings').where({ agent_id: landlord.user.id }).delete();
    await db('properties').whereIn('id', props.map(p => p.id)).delete();
    await db('users').where({ id: landlord.user.id }).delete();
    await db.destroy();
  }
});

test('an admin list that fails to load says so, with Try again', async ({ page, request }) => {
  test.setTimeout(60000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const stamp = `${Date.now()}`;
  const reg = await request.post('/api/auth/register', {
    data: { name: 'Fail Admin', email: `vis_fail_admin_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700123457' },
  }).then(r => r.json());
  await db('users').where({ id: reg.user.id }).update({ role: 'admin', admin_permissions: JSON.stringify(ALL_ADMIN_PERMISSIONS) });
  const admin = await request.post('/api/auth/login', { data: { email: `vis_fail_admin_${stamp}@example.com`, password: 'Omari9!Falcon2' } }).then(r => r.json());
  try {
    await signIn(page, admin.token, '/admin-dashboard');
    await page.route('**/api/admin/users?**', route => route.fulfill(SERVER_ERROR));
    await page.locator('#admin-portal .ldp-nav-label:has-text("Users")').click();
    await page.locator('#admin-portal .ldp-nav-item:has-text("Users")').first().click();
    await expect(page.locator('#ad-users')).toContainText(/couldn.t load users/, { timeout: 10000 });
    await page.unroute('**/api/admin/users?**');
    await page.locator('#ad-users .load-error-retry').click();
    await expect(page.locator('#ad-users')).toContainText('Fail Admin', { timeout: 10000 });
  } finally {
    await db('users').where({ id: reg.user.id }).delete();
    await db.destroy();
  }
});

// Messages used to render behind every dashboard (toast z-index 999, portal
// 9000), so nothing a dashboard said was ever seen. Checks the toast is the
// top element where it sits, over each portal and over an open modal.
test('messages show on top of every dashboard and modal', async ({ page, request }) => {
  test.setTimeout(60000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const host = await register(request, 'host', 'toast');
  try {
    await signIn(page, host.token, '/host-dashboard');
    await expect(page.locator('#host-portal')).toHaveClass(/open/, { timeout: 10000 });
    const toastOnTop = () => page.evaluate(() => {
      const t = document.getElementById('toast');
      const r = t.getBoundingClientRect();
      // The toast ignores clicks (pointer-events:none), which also hides it
      // from elementFromPoint; switch that off just for the check.
      t.style.pointerEvents = 'auto';
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      t.style.pointerEvents = '';
      return !!top && (top === t || t.contains(top));
    });
    await page.evaluate(() => window.T('Over the dashboard'));
    await expect.poll(toastOnTop).toBe(true);
    await page.evaluate(() => { window.OM2('m-add-facility'); window.T('Over a modal'); });
    await expect.poll(toastOnTop).toBe(true);
  } finally {
    await db('users').where({ id: host.user.id }).delete();
    await db.destroy();
  }
});
