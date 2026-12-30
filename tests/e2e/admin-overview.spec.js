import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';
import { ALL_ADMIN_PERMISSIONS } from '../../shared/permissions.js';

// The admin Overview: what's waiting comes first and opens the right screen,
// and the area cards add up.

test('the Overview shows what is waiting, and a queue opens its screen', async ({ page, request }) => {
  test.setTimeout(60000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const stamp = Date.now();
  const email = `overview_admin_${stamp}@example.com`;
  const password = 'Omari9!Falcon2';
  try {
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Overview Admin', email, password, terms_accepted: true, phone: '0700555777', role: 'buyer' },
    }).then(r => r.json());
    await db('users').where({ id: reg.user.id }).update({ role: 'admin', admin_permissions: JSON.stringify(ALL_ADMIN_PERMISSIONS) });
    await db('listings').insert({ slug: `ov-${stamp}`, title: `Waiting ${stamp}`, type: 'buy', county: 'Nairobi', town: 'Karen', price: 1000000, agent_id: reg.user.id, status: 'pending' });
    const login = await request.post('/api/auth/login', { data: { email, password } }).then(r => r.json());

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), login.token);
    await page.goto('/admin-dashboard');

    const overview = page.locator('#ad-overview');
    await expect(overview.locator('.ado-tile')).toHaveCount(3, { timeout: 15000 });
    await expect(overview.locator('.ado-area')).toHaveCount(4);
    await expect(overview.getByRole('heading', { name: 'Bookings, last 30 days' })).toBeVisible();
    await expect(overview.getByRole('heading', { name: 'Listings by county' })).toBeVisible();
    expect(Number(await overview.locator('[data-overview="waiting"]').textContent())).toBeGreaterThan(0);
    await expect(page.locator('#ado-updated')).toContainText('Updated');
    await page.getByRole('button', { name: 'Refresh' }).click();
    await expect(overview.locator('.ado-tile')).toHaveCount(3, { timeout: 15000 });

    await overview.locator('.ado-queue', { hasText: /listing(s)?$/ }).filter({ hasNotText: 'service' }).first().click();
    await expect(page.locator('#ad-section-listings')).toHaveClass(/active/);
    await expect(page.locator('#admin-portal .ldp-nav-item.ldp-active')).toContainText('Listings');
  } finally {
    await db('listings').where({ slug: `ov-${stamp}` }).delete();
    await db.destroy();
  }
});
