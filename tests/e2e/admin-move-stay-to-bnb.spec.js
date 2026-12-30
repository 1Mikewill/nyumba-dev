import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';
import { ALL_ADMIN_PERMISSIONS } from '../../shared/permissions.js';

// An admin moves a live stay (filed under Lakeside by its Nakuru county) into
// the BnBs category from the Listings table, and the Stays page's BnBs pill
// then shows it.

test('an admin moves a Nakuru town stay into BnBs and it shows under the BnBs pill', async ({ page, request }) => {
  test.setTimeout(60000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const stamp = `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
  const phone = n => `07${String(Date.now() + n).slice(-8)}`;
  const host = await request.post('/api/auth/register', {
    data: { name: 'BnB Move Host', email: `bnb_host_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: phone(1), role: 'host' },
  }).then(r => r.json());
  const adminEmail = `bnb_admin_${stamp}@example.com`;
  const adminReg = await request.post('/api/auth/register', {
    data: { name: 'BnB Move Admin', email: adminEmail, password: 'Omari9!Falcon2', terms_accepted: true, phone: phone(2) },
  }).then(r => r.json());
  await db('users').where({ id: adminReg.user.id }).update({ role: 'admin', admin_permissions: JSON.stringify(ALL_ADMIN_PERMISSIONS) });
  const adminLogin = await request.post('/api/auth/login', { data: { email: adminEmail, password: 'Omari9!Falcon2' } }).then(r => r.json());
  const title = `Nakuru Town BnB ${stamp}`;
  const [{ id }] = await db('listings').insert({
    slug: `nakuru-town-bnb-${stamp}`, title, type: 'stay', county: 'Nakuru', town: 'Nakuru', price: 3500,
    agent_id: host.user.id, status: 'live', stay_vibe: 'lake',
    // The admin table lists oldest first, 50 a page; an old date keeps this
    // row on the first page whatever else the shared test database holds.
    created_at: new Date('2001-01-01'),
  }).returning('id');
  try {
    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), adminLogin.token);
    await page.goto('/admin-dashboard');
    await expect(page.locator('#admin-dashboard')).toHaveClass(/act/, { timeout: 10000 });
    await page.evaluate(() => { window.adminSetSection('listings', null); window.adminSetTab('live', null); });
    const picker = page.locator(`select.ad-stay-category[data-listing-id="${id}"]`);
    await expect(picker).toHaveValue('lake', { timeout: 10000 });
    page.once('dialog', d => d.accept());
    await picker.selectOption('bnb');
    await expect(page.locator('#toast')).toContainText('Moved to BnBs', { timeout: 10000 });
    expect((await db('listings').where({ id }).first()).stay_vibe).toBe('bnb');
    expect(await db('admin_audit_log').where({ action: 'listing.stay_category', target_id: id }).first()).toBeTruthy();

    await page.goto('/stays');
    await page.locator('#stays-panel-browse .fc', { hasText: 'BnBs' }).click();
    await expect(page.locator('#g-stays')).toContainText(title, { timeout: 10000 });
    await page.locator('#stays-panel-browse .fc', { hasText: 'Lakeside' }).click();
    await expect(page.locator('#g-stays')).not.toContainText(title, { timeout: 10000 });
  } finally {
    await db('admin_audit_log').where({ target_id: id, action: 'listing.stay_category' }).delete();
    await db('notifications').whereIn('user_id', [host.user.id, adminReg.user.id]).delete();
    await db('listings').where({ id }).delete();
    await db('users').whereIn('id', [host.user.id, adminReg.user.id]).delete();
    await db.destroy();
  }
});
