import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';
import { ALL_ADMIN_PERMISSIONS } from '../../shared/permissions.js';

// The admin Users page (chosen design): contact details hidden until Show,
// role buttons, the details panel, export, invite, and the phone sheet.

async function adminSession(request, db, stamp, { owner = true } = {}) {
  // The owner is the account whose email the test server was started with
  // (OWNER_EMAIL in playwright.config.js); any other admin is a normal admin.
  const email = owner ? 'owner-playwright@example.com' : `users_admin_${stamp}@example.com`;
  await db('users').where({ email }).delete();
  const password = 'Omari9!Falcon2';
  const reg = await request.post('/api/auth/register', {
    data: { name: 'Users Admin', email, password, terms_accepted: true, phone: '0700555888', role: 'buyer' },
  }).then(r => r.json());
  await db('users').where({ id: reg.user.id }).update({ role: 'admin', admin_permissions: JSON.stringify(ALL_ADMIN_PERMISSIONS) });
  const login = await request.post('/api/auth/login', { data: { email, password } }).then(r => r.json());
  return { id: reg.user.id, token: login.token };
}

test('contact details stay hidden until Show, and looking is logged', async ({ page, request }) => {
  test.setTimeout(90000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const stamp = Date.now();
  try {
    const admin = await adminSession(request, db, stamp);
    const [{ id: seenId }] = await db('users').insert({
      name: `Faith Seen ${stamp}`, email: `faith_seen_${stamp}@example.com`, phone: '0712345678', password_hash: 'x', role: 'buyer',
    }).returning('id');

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), admin.token);
    await page.goto('/admin-dashboard');
    // Opening a section before the dashboard has started puts it back on Overview.
    await expect(page.locator('#admin-dashboard')).toHaveClass(/act/, { timeout: 15000 });
    await page.evaluate(() => window.adminOpenSection('users'));

    await page.locator('#adu-search').fill(`Faith Seen ${stamp}`);
    const row = page.locator('.adu-tr', { hasText: `Faith Seen ${stamp}` });
    await expect(row).toHaveCount(1, { timeout: 15000 });
    await expect(row).toContainText('f•••••@example.com');
    await expect(page.locator('#ad-users')).not.toContainText(`faith_seen_${stamp}@example.com`);

    await row.getByRole('button', { name: 'Show' }).click();
    await expect(row).toContainText(`faith_seen_${stamp}@example.com`);
    await expect(page.locator('#adu-panel')).toContainText('logged in the audit log');
    const logged = await db('admin_audit_log').where({ action: 'user.contact_view', target_id: seenId, admin_id: admin.id });
    expect(logged).toHaveLength(1);

    // The details panel, the role buttons and the summary tiles.
    await expect(page.locator('#adu-panel')).toContainText(`Faith Seen ${stamp}`);
    await expect(page.locator('#adu-panel .adu-stats')).toContainText('Listings');
    await expect(page.locator('#adu-summary .adu-tile')).toHaveCount(3);
    await page.getByRole('button', { name: /^Buyers/ }).click();
    await expect(page.locator('.adu-chip.is-on')).toContainText('Buyers');

    // Export downloads a CSV.
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export CSV' }).click()]);
    expect(download.suggestedFilename()).toBe('omari-users.csv');
    await expect.poll(() => db('admin_audit_log').where({ action: 'user.export', admin_id: admin.id }).count('* as c').first().then(r => Number(r.c))).toBe(1);

    // The ⋯ menu opens, and Invite admin shows its form.
    await page.locator('.adu-tr', { hasText: `Faith Seen ${stamp}` }).getByRole('button', { name: /Actions for/ }).click();
    await expect(page.getByRole('menuitem', { name: 'Suspend' })).toBeVisible();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Invite admin' }).click();
    await expect(page.locator('#adu-invite-email')).toBeVisible();
  } finally {
    await db('admin_audit_log').where({ admin_id: (await db('users').where({ email: 'owner-playwright@example.com' }).first('id'))?.id }).delete();
    await db('users').where({ email: `faith_seen_${stamp}@example.com` }).delete();
    await db('users').where({ email: 'owner-playwright@example.com' }).delete();
    await db.destroy();
  }
});

test('on a phone, a tap opens the details sheet from the bottom and it closes again', async ({ page, request }) => {
  test.setTimeout(90000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const stamp = Date.now();
  try {
    const admin = await adminSession(request, db, stamp);
    await db('users').insert({ name: `Phone Person ${stamp}`, email: `phone_person_${stamp}@example.com`, phone: '0722111333', password_hash: 'x', role: 'agent' });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), admin.token);
    await page.goto('/admin-dashboard');
    // Opening a section before the dashboard has started puts it back on Overview.
    await expect(page.locator('#admin-dashboard')).toHaveClass(/act/, { timeout: 15000 });
    await page.evaluate(() => window.adminOpenSection('users'));

    await page.locator('#adu-search').fill(`Phone Person ${stamp}`);
    const row = page.locator('.adu-row', { hasText: `Phone Person ${stamp}` });
    await expect(row).toBeVisible({ timeout: 15000 });
    await expect(page.locator('.adu-table')).toBeHidden();
    await expect(page.locator('.adu-mhead')).toBeVisible();
    await expect(page.locator('#adu-panel')).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true); // nothing sideways

    await row.click();
    await expect(page.locator('#adu-panel')).toBeVisible();
    await expect(page.locator('#adu-panel')).toContainText('Verify agent');
    const box = await page.locator('#adu-panel').boundingBox();
    expect(box.y + box.height).toBeGreaterThan(800); // anchored at the bottom
    await page.locator('#adu-panel .adu-close').click();
    await expect(page.locator('#adu-panel')).toBeHidden();
  } finally {
    await db('users').where({ email: `phone_person_${stamp}@example.com` }).delete();
    await db.destroy();
  }
});

test('an admin who is not the owner cannot see Invite admin or the admin role', async ({ page, request }) => {
  test.setTimeout(90000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const stamp = Date.now();
  try {
    const admin = await adminSession(request, db, stamp, { owner: false });
    await db('users').insert({ name: `Role Person ${stamp}`, email: `role_person_${stamp}@example.com`, phone: '0722111444', password_hash: 'x', role: 'buyer' });
    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), admin.token);
    await page.goto('/admin-dashboard');
    // Opening a section before the dashboard has started puts it back on Overview.
    await expect(page.locator('#admin-dashboard')).toHaveClass(/act/, { timeout: 15000 });
    await page.evaluate(() => window.adminOpenSection('users'));
    await page.locator('#adu-search').fill(`Role Person ${stamp}`);
    await page.locator('.adu-tr', { hasText: `Role Person ${stamp}` }).click();
    await expect(page.locator('#adu-role-select')).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('button', { name: 'Invite admin' })).toBeHidden();
    await expect(page.locator('#adu-role-select option[value="admin"]')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Export CSV' })).toBeVisible(); // everything else stays
  } finally {
    await db('admin_audit_log').where({ admin_id: (await db('users').where({ email: `users_admin_${stamp}@example.com` }).first('id'))?.id }).delete();
    await db('users').where({ email: `role_person_${stamp}@example.com` }).delete();
    await db('users').where({ email: `users_admin_${stamp}@example.com` }).delete();
    await db.destroy();
  }
});

test('profile photos show where there is one, and initials where there is not or it will not load', async ({ page, request }) => {
  test.setTimeout(90000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const stamp = Date.now();
  try {
    const admin = await adminSession(request, db, stamp);
    const base = { password_hash: 'x', role: 'agent' };
    await db('users').insert([
      { ...base, name: `Pic Yes ${stamp}`, email: `pic_yes_${stamp}@example.com`, avatar_url: '/zz-avatar-ok.png' },
      { ...base, name: `Pic Broken ${stamp}`, email: `pic_broken_${stamp}@example.com`, avatar_url: '/zz-avatar-missing.png' },
      { ...base, name: `Pic Zero ${stamp}`, email: `pic_zero_${stamp}@example.com` },
    ]);
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    await page.route('**/zz-avatar-ok.png', route => route.fulfill({ status: 200, contentType: 'image/png', body: png }));
    await page.route('**/zz-avatar-missing.png', route => route.fulfill({ status: 404, body: '' }));
    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), admin.token);
    await page.goto('/admin-dashboard');
    // Opening a section before the dashboard has started puts it back on Overview.
    await expect(page.locator('#admin-dashboard')).toHaveClass(/act/, { timeout: 15000 });
    await page.evaluate(() => window.adminOpenSection('users'));
    await page.locator('#adu-search').fill(`Pic `);
    const row = n => page.locator('.adu-tr', { hasText: `${n} ${stamp}` });
    await expect(row('Pic Yes').locator('.adu-avatar img')).toHaveCount(1, { timeout: 15000 });
    await expect(row('Pic Yes').locator('.adu-avatar img')).toHaveAttribute('alt', `Profile photo of Pic Yes ${stamp}`);
    await expect(row('Pic Broken').locator('.adu-avatar img')).toHaveCount(0);   // failed to load -> initials
    await expect(row('Pic Broken').locator('.adu-avatar')).toHaveText('PB');
    await expect(row('Pic Zero').locator('.adu-avatar')).toHaveText('PZ');
    await row('Pic Yes').click();
    await expect(page.locator('#adu-panel .adu-avatar--big img')).toHaveCount(1);
  } finally {
    await db('admin_audit_log').where({ admin_id: (await db('users').where({ email: 'owner-playwright@example.com' }).first('id'))?.id }).delete();
    await db('users').whereIn('email', [`pic_yes_${stamp}@example.com`, `pic_broken_${stamp}@example.com`, `pic_zero_${stamp}@example.com`, 'owner-playwright@example.com']).delete();
    await db.destroy();
  }
});
