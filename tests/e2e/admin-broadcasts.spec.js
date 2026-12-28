import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

// An admin writes to users, reviews who gets it, and sends; the person sees it
// under their bell and can choose news in their account. On a phone, against
// the real server.
test.use({ viewport: { width: 390, height: 844 } });

test('an admin messages hosts, and a host reads it', async ({ page, browser, request }) => {
  test.setTimeout(90000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const stamp = Date.now(), title = `Sunday maintenance ${stamp}`;
  const join = async (name, role) => (await request.post('/api/auth/register', { data: { name, email: `bc_${role}_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700555111', role } })).json();
  const host = await join('Hosted Person', 'host');
  const boss = await join('Boss Person', 'buyer');
  await db('users').where({ id: boss.user.id }).update({ role: 'admin' });
  const login = await (await request.post('/api/auth/login', { data: { email: boss.user.email, password: 'Omari9!Falcon2' } })).json();
  try {
    await page.addInitScript(t => localStorage.setItem('omari_token', t), login.token);
    await page.goto('/admin-dashboard');
    await expect(page.locator('#admin-portal')).toHaveClass(/open/, { timeout: 15000 });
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
  } finally {
    await db('admin_broadcasts').where({ title }).delete();
    await db('notifications').where({ user_id: host.user.id }).delete();
    await db('users').whereIn('id', [host.user.id, boss.user.id]).delete();
    await db.destroy();
  }
});
