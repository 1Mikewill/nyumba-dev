import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';
import { ALL_ADMIN_PERMISSIONS } from '../../shared/permissions.js';

// An admin writes to users, reviews who gets it, and sends; the person sees it
// under their bell and can choose news in their account. On a phone, against
// the real server.
test.use({ viewport: { width: 390, height: 844 } });

test('an admin messages hosts, and a host reads it', async ({ page, browser, request }) => {
  test.setTimeout(90000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const stamp = Date.now(), title = `Sunday maintenance ${stamp}`;
  // Only the owner (the account matching OWNER_EMAIL, which playwright.config.js
  // sets to this address) may send to many people.
  const ownerEmail = 'owner-playwright@example.com';
  await db('users').where({ email: ownerEmail }).delete();
  const join = async (name, role, email = `bc_${role}_${stamp}@example.com`) => (await request.post('/api/auth/register', { data: { name, email, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700555111', role } })).json();
  const host = await join('Hosted Person', 'host');
  const boss = await join('Boss Person', 'buyer', ownerEmail);
  const helper = await join('Helper Admin', 'buyer', `bc_helper_${stamp}@example.com`);
  await db('users').whereIn('id', [boss.user.id, helper.user.id]).update({ role: 'admin', admin_permissions: JSON.stringify(ALL_ADMIN_PERMISSIONS) });
  const login = await (await request.post('/api/auth/login', { data: { email: boss.user.email, password: 'Omari9!Falcon2' } })).json();
  const helperLogin = await (await request.post('/api/auth/login', { data: { email: helper.user.email, password: 'Omari9!Falcon2' } })).json();
  try {
    await page.addInitScript(t => localStorage.setItem('omari_token', t), login.token);
    await page.goto('/admin-dashboard');
    await expect(page.locator('#admin-portal')).toHaveClass(/open/, { timeout: 15000 });
    await expect(page.locator('#admin-dashboard')).toHaveClass(/act/, { timeout: 15000 });
    await page.evaluate(() => window.adminOpenSection('broadcasts'));
    await expect(page.locator('#bc-reach-app')).toContainText(/\d+ (person|people)/, { timeout: 10000 });
    await expect(page.locator('input[value="whatsapp"]')).toBeDisabled();
    for (const role of ['buyer', 'agent', 'landlord', 'provider']) await page.locator(`input[name="bc-role"][value="${role}"]`).uncheck();
    await page.locator('#bc-send').click();
    await expect(page.locator('#bc-review')).toBeHidden(); // nothing written yet
    await page.fill('#bc-title', title);
    await page.fill('#bc-body', 'OMARI will be down.\nSorry for the trouble.');
    await page.locator('#bc-send').click();
    await expect(page.locator('#bc-review')).toContainText('can’t be taken back');
    expect(await db('admin_broadcasts').where({ title })).toHaveLength(0); // reviewing sends nothing
    await page.locator('#bc-confirm').click();
    await expect(page.locator('#bc-history')).toContainText(title, { timeout: 10000 });
    await expect(page.locator('.bc-item', { hasText: title })).toContainText('Finished', { timeout: 45000 });

    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const theirs = await context.newPage();
    await theirs.addInitScript(t => localStorage.setItem('omari_token', t), host.token);
    await theirs.goto('/');
    await expect.poll(() => theirs.evaluate(() => window.currentUser?.role)).toBe('host');
    await theirs.evaluate(() => window.loadNotifications().then(window.renderNotifList));
    await expect(theirs.locator('#notif-list')).toContainText(title);
    await theirs.evaluate(() => window.openAccountPanel());
    await expect(theirs.locator('#acct-news_email')).not.toBeChecked();
    await theirs.locator('#acct-news_email').check();
    await expect.poll(async () => (await db('users').where({ id: host.user.id }).first()).news_email).toBe(true);
    await context.close();

    // Another admin sees the history but no form, and nothing says why.
    const other = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const helperPage = await other.newPage();
    await helperPage.addInitScript(t => localStorage.setItem('omari_token', t), helperLogin.token);
    await helperPage.goto('/admin-dashboard');
    await expect(helperPage.locator('#admin-portal')).toHaveClass(/open/, { timeout: 15000 });
    await expect(helperPage.locator('#admin-dashboard')).toHaveClass(/act/, { timeout: 15000 });
    await helperPage.evaluate(() => window.adminOpenSection('broadcasts'));
    await expect(helperPage.locator('#bc-history')).toContainText(title, { timeout: 10000 });
    await expect(helperPage.locator('#bc-send')).toHaveCount(0);
    await expect(helperPage.locator('#bc-title')).toHaveCount(0);
    await expect(helperPage.locator('#ad-broadcasts')).not.toContainText(/owner/i);

    // If the owner signs in on this same page without a reload, the form appears;
    // when the helper signs back in, it goes away again.
    await helperPage.evaluate(t => { localStorage.setItem('omari_token', t); return window.loadAdminBroadcasts(); }, login.token);
    await expect(helperPage.locator('#bc-title')).toHaveCount(1);
    await helperPage.evaluate(t => { localStorage.setItem('omari_token', t); return window.loadAdminBroadcasts(); }, helperLogin.token);
    await expect(helperPage.locator('#bc-title')).toHaveCount(0);
    await expect(helperPage.locator('#bc-send')).toHaveCount(0);
    await other.close();
  } finally {
    await db('admin_broadcasts').where({ title }).delete();
    await db('notifications').where({ user_id: host.user.id }).delete();
    await db('admin_audit_log').whereIn('admin_id', [boss.user.id, helper.user.id]).delete();
    await db('users').whereIn('id', [host.user.id, boss.user.id, helper.user.id]).delete();
    await db.destroy();
  }
});
