import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';
import { ALL_ADMIN_PERMISSIONS } from '../../shared/permissions.js';

// A provider's new service waits in Pending Review. It used to have no admin
// screen at all; now an admin finds it under Service Listings and rejects it
// with a reason, which the provider sees on their dashboard.

test('an admin rejects a provider’s service from Service Listings and the provider sees why', async ({ page, request }) => {
  test.setTimeout(60000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const stamp = `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
  const phone = n => `07${String(Date.now() + n).slice(-8)}`;
  const providerReg = await request.post('/api/auth/register', {
    data: { name: 'Svc Queue Provider', email: `svc_prov_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: phone(1), role: 'provider' },
  }).then(r => r.json());
  const adminEmail = `svc_admin_${stamp}@example.com`;
  const adminReg = await request.post('/api/auth/register', {
    data: { name: 'Svc Queue Admin', email: adminEmail, password: 'Omari9!Falcon2', terms_accepted: true, phone: phone(2) },
  }).then(r => r.json());
  await db('users').where({ id: adminReg.user.id }).update({ role: 'admin', admin_permissions: JSON.stringify(ALL_ADMIN_PERMISSIONS) });
  const adminLogin = await request.post('/api/auth/login', { data: { email: adminEmail, password: 'Omari9!Falcon2' } }).then(r => r.json());
  let provider = await db('service_providers').where({ user_id: providerReg.user.id }).first();
  if (!provider) {
    [provider] = await db('service_providers').insert({ user_id: providerReg.user.id, name: 'Svc Queue Provider', phone: phone(1), skills: JSON.stringify(['plumbing']), hourly_rate: 1000 }).returning('*');
  }
  const name = `Fix a leaking tap ${stamp}`;
  // Oldest first, 100 a page: an old date keeps it on the first page.
  const [{ id }] = await db('provider_services').insert({ provider_id: provider.id, name, price: 1500, rate_unit: 'job', status: 'pending', created_at: new Date('2001-01-01') }).returning('id');
  try {
    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), adminLogin.token);
    await page.goto('/admin-dashboard');
    await expect(page.locator('#admin-dashboard')).toHaveClass(/act/, { timeout: 10000 });
    await expect(page.locator('#admin-portal .ldp-nav-item:has-text("Service Listings")')).toHaveCount(1);
    await page.evaluate(() => window.adminSetSection('service-items', null));
    const row = page.locator(`.ad-svc-item[data-service-item-id="${id}"]`);
    await expect(row).toContainText(name, { timeout: 10000 });
    await expect(row).toContainText('Can’t go live yet');
    await expect(row.locator('button:has-text("Approve")')).toBeDisabled();
    page.once('dialog', d => d.accept('Say what the price covers.'));
    await row.locator('button:has-text("Reject")').click();
    await expect(page.locator('#toast')).toContainText('Service rejected', { timeout: 10000 });
    expect(await db('provider_services').where({ id }).first()).toMatchObject({ status: 'rejected', review_note: 'Say what the price covers.' });

    await page.evaluate(token => localStorage.setItem('omari_token', token), providerReg.token);
    await page.goto('/provider-dashboard');
    await expect(page.locator('#pd-service-items')).toContainText('Not approved: Say what the price covers.', { timeout: 15000 });
  } finally {
    await db('provider_services').where({ id }).delete();
    await db('users').whereIn('id', [providerReg.user.id, adminReg.user.id]).delete();
    await db.destroy();
  }
});
