import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

// The owner chooses what another admin may do. That admin sees only what they
// were given, and nothing on their screen says they were limited.
const PASSWORD = 'Omari9!Falcon2';
const OWNER_EMAIL = 'owner-playwright@example.com'; // OWNER_EMAIL in playwright.config.js

async function admin(request, db, email, permissions, name = 'Permission Admin') {
  await db('users').where({ email }).delete();
  const reg = await request.post('/api/auth/register', {
    data: { name, email, password: PASSWORD, terms_accepted: true, phone: '0700555777', role: 'buyer' },
  }).then(r => r.json());
  await db('users').where({ id: reg.user.id }).update({ role: 'admin', admin_permissions: JSON.stringify(permissions) });
  const login = await request.post('/api/auth/login', { data: { email, password: PASSWORD } }).then(r => r.json());
  return { id: reg.user.id, token: login.token };
}

async function openDashboard(page, token) {
  await page.goto('/');
  await page.evaluate(t => localStorage.setItem('omari_token', t), token);
  await page.goto('/admin-dashboard');
  await expect(page.locator('#admin-dashboard')).toHaveClass(/act/, { timeout: 15000 });
}
const nav = (page, section) => page.locator(`#admin-portal .ldp-nav-item[onclick*="'${section}'"]`);
// The menu groups start folded, so check the entry's own hidden state, not what is on screen.
const isHidden = (page, section) => nav(page, section).evaluate(el => el.hidden);
async function expectMenu(page, { shown, hidden }) {
  for (const section of hidden) await expect.poll(() => isHidden(page, section), { timeout: 15000, message: `${section} hidden` }).toBe(true);
  for (const section of shown) expect(await isHidden(page, section), `${section} shown`).toBe(false);
}

test('a limited admin sees only what they were given, and the owner can change it', async ({ browser, page, request }) => {
  test.setTimeout(120000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const stamp = Date.now();
  const helperEmail = `perm_helper_${stamp}@example.com`;
  try {
    const owner = await admin(request, db, OWNER_EMAIL, []);
    const helperName = `Perm Helper ${stamp}`;
    const helper = await admin(request, db, helperEmail, ['users.view', 'messages.use'], helperName);
    await db('users').insert({ name: `Seen Person ${stamp}`, email: `seen_${stamp}@example.com`, phone: '0712345678', password_hash: 'x', role: 'buyer' });

    // The limited admin: only Users and Message Users are in the menu.
    const theirs = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const hp = await theirs.newPage();
    await openDashboard(hp, helper.token);
    await expectMenu(hp, { shown: ['overview', 'users', 'broadcasts'], hidden: ['listings', 'mpesa', 'payouts', 'licences', 'ops', 'audit', 'billing'] });
    // Opening a hidden section by name quietly stays on the Overview.
    await hp.evaluate(() => window.adminOpenSection('mpesa'));
    await expect(hp.locator('#ad-section-overview')).toHaveClass(/active/);
    await expect(hp.locator('#ad-section-mpesa')).not.toHaveClass(/active/);
    // Users: phone and email hidden, and no Show, no Export, no Invite.
    await hp.evaluate(() => window.adminOpenSection('users'));
    await hp.locator('#adu-search').fill(`Seen Person ${stamp}`);
    const row = hp.locator('.adu-tr', { hasText: `Seen Person ${stamp}` });
    await expect(row).toHaveCount(1, { timeout: 15000 });
    await expect(row).toContainText('s•••••@example.com');
    await expect(row.getByRole('button', { name: 'Show' })).toHaveCount(0);
    await expect(hp.getByRole('button', { name: 'Export CSV' })).toBeHidden();
    await expect(hp.locator('#adu-invite-btn')).toBeHidden();
    await expect(hp.locator('#ad-section-users')).not.toContainText(/owner|limited|restricted|permission/i);

    // The owner opens that admin and gives them the Finance shortcut.
    await openDashboard(page, owner.token);
    await page.evaluate(() => window.adminOpenSection('users'));
    await page.locator('#adu-search').fill(helperName);
    await page.locator('.adu-tr', { hasText: helperName }).click();
    await expect(page.locator('#adu-panel .adu-perms')).toBeVisible({ timeout: 15000 });
    await expect(page.locator('#adu-panel input[value="users.view"]')).toBeChecked();
    await expect(page.locator('#adu-panel input[value="money.view"]')).not.toBeChecked();
    await page.locator('#adu-panel').getByRole('button', { name: 'Finance' }).click();
    await expect(page.locator('#adu-panel input[value="money.view"]')).toBeChecked();
    await page.locator('#adu-panel').getByRole('button', { name: 'Save' }).click();
    await expect.poll(async () => (await db('users').where({ email: helperEmail }).first()).admin_permissions, { timeout: 10000 })
      .toEqual(expect.arrayContaining(['money.view', 'money.receipts', 'money.refunds', 'bookings.view', 'users.view']));

    // Their next page load shows Payments, and still no Ops Board.
    await hp.reload();
    await expect(hp.locator('#admin-dashboard')).toHaveClass(/act/, { timeout: 15000 });
    await expectMenu(hp, { shown: ['users', 'mpesa', 'bookings', 'payouts'], hidden: ['ops', 'listings', 'audit', 'broadcasts'] });
    await theirs.close();
  } finally {
    await db('admin_audit_log').whereIn('admin_id', (await db('users').whereIn('email', [OWNER_EMAIL, helperEmail]).pluck('id'))).delete();
    await db('users').whereIn('email', [OWNER_EMAIL, helperEmail, `seen_${stamp}@example.com`]).delete();
    await db.destroy();
  }
});

test('an admin the owner invited can do nothing until the owner ticks something', async ({ page, request }) => {
  test.setTimeout(90000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const stamp = Date.now();
  const email = `perm_new_${stamp}@example.com`;
  try {
    const owner = await admin(request, db, OWNER_EMAIL, []);
    await request.post('/api/auth/register', { data: { name: 'New Hire', email, password: PASSWORD, terms_accepted: true, phone: '0700555666', role: 'buyer' } });
    const invited = await request.post('/api/admin/users/invite-admin', { headers: { Authorization: `Bearer ${owner.token}` }, data: { email } });
    expect(invited.status()).toBe(200);
    const login = await request.post('/api/auth/login', { data: { email, password: PASSWORD } }).then(r => r.json());
    const denied = await request.get('/api/admin/users', { headers: { Authorization: `Bearer ${login.token}` } });
    expect(denied.status()).toBe(403);
    await openDashboard(page, login.token);
    await expectMenu(page, { shown: ['overview'], hidden: ['users', 'listings', 'mpesa', 'broadcasts'] });
    await expect(page.locator('#ad-section-overview')).toHaveClass(/active/);
  } finally {
    await db('admin_audit_log').whereIn('admin_id', (await db('users').whereIn('email', [OWNER_EMAIL, email]).pluck('id'))).delete();
    await db('users').whereIn('email', [OWNER_EMAIL, email]).delete();
    await db.destroy();
  }
});
