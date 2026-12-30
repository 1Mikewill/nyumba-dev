import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';
import { ALL_ADMIN_PERMISSIONS } from '../../shared/permissions.js';

// "Request Property Inspection" used to show "submitted, we'll call within
// 48 hours" and send nothing. Now the request reaches the admin dashboard's
// Inspection Requests queue, the admin books it, and the host sees it booked.
test('a host requests an inspection, an admin books it, and the host sees it booked', async ({ page, browser, request }) => {
  test.setTimeout(90000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const stamp = Date.now();
  const host = await request.post('/api/auth/register', {
    data: { name: 'Inspect Host', email: `insp_host_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700555444', role: 'host' },
  }).then(r => r.json());
  const adminReg = await request.post('/api/auth/register', {
    data: { name: 'Inspect Admin', email: `insp_admin_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700555443' },
  }).then(r => r.json());
  await db('users').where({ id: adminReg.user.id }).update({ role: 'admin', admin_permissions: JSON.stringify(ALL_ADMIN_PERMISSIONS) });
  const admin = await request.post('/api/auth/login', { data: { email: `insp_admin_${stamp}@example.com`, password: 'Omari9!Falcon2' } }).then(r => r.json());
  const [{ id: stayId }] = await db('listings').insert({
    slug: `insp-cabin-${stamp}`, title: `Inspect Cabin ${stamp}`, type: 'stay', county: 'Nakuru', town: 'Naivasha',
    price: 6000, nightly_rate: 6000, cleaning_fee: 0, agent_id: host.user.id, status: 'live',
  }).returning('id');

  try {
    await page.goto('/');
    await page.evaluate(t => localStorage.setItem('omari_token', t), host.token);
    await page.goto('/host-dashboard');
    await expect(page.locator('#host-portal')).toHaveClass(/open/, { timeout: 10000 });
    await page.evaluate(() => window.hdNav(null, 'hd-pricing'));
    await expect(page.locator('#hd-insp-listing')).toHaveValue(String(stayId), { timeout: 10000 });
    await page.fill('#hd-insp-note', 'Weekdays after 10am');
    await page.locator('#hd-insp-btn').click();
    await expect(page.locator('#toast')).toHaveText('Inspection requested. OMARI will contact you to arrange it.', { timeout: 10000 });
    const item = page.locator(`#hd-insp-list .hd-insp-item`).first();
    await expect(item).toContainText(`Inspect Cabin ${stamp}`);
    await expect(item).toContainText('Waiting for OMARI');

    // Asking again for the same stay is refused, with the reason.
    await page.locator('#hd-insp-btn').click();
    await expect(page.locator('#toast')).toHaveText('This stay already has an inspection request with OMARI.', { timeout: 10000 });

    // The admin's queue.
    const adminPage = await browser.newPage();
    await adminPage.goto('/');
    await adminPage.evaluate(t => localStorage.setItem('omari_token', t), admin.token);
    await adminPage.goto('/admin-dashboard');
    await expect(adminPage.locator('#admin-portal')).toHaveClass(/open/, { timeout: 10000 });
    await expect(adminPage.locator('#ad-inspection-pending-count')).not.toHaveText('0', { timeout: 10000 });
    await adminPage.locator('#admin-portal .ldp-nav-label:has-text("Moderation")').click();
    await adminPage.locator('#admin-portal .ldp-nav-item:has-text("Inspection Requests")').click();
    const row = adminPage.locator('#ad-inspections tr', { hasText: `Inspect Cabin ${stamp}` });
    await expect(row).toBeVisible({ timeout: 10000 });
    await expect(row).toContainText('Inspect Host');
    await expect(row).toContainText(`insp_host_${stamp}@example.com`);
    await expect(row).toContainText('Weekdays after 10am');
    adminPage.once('dialog', d => d.accept('Thursday 12 Dec, 10am'));
    await row.locator('button:has-text("Book inspection")').click();
    await expect(adminPage.locator('#toast')).toHaveText('Request marked scheduled', { timeout: 10000 });
    await expect(adminPage.locator('#ad-inspections tr', { hasText: `Inspect Cabin ${stamp}` })).toHaveCount(0);
    await adminPage.close();

    // Back on the host's page: booked, with when.
    await page.evaluate(() => window.loadAndRenderHostInspections());
    await expect(item).toContainText('Inspection booked');
    await expect(item).toContainText('Thursday 12 Dec, 10am');
  } finally {
    await db('stay_inspection_requests').where({ listing_id: stayId }).delete();
    await db('notifications').whereIn('user_id', [host.user.id, adminReg.user.id]).delete();
    await db('admin_audit_log').where({ admin_id: adminReg.user.id }).delete();
    await db('listings').where({ id: stayId }).delete();
    await db('users').whereIn('id', [host.user.id, adminReg.user.id]).delete();
    await db.destroy();
  }
});

test('the Diaspora portal button says Coming soon and does nothing', async ({ page, request }) => {
  test.setTimeout(60000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const agent = await request.post('/api/auth/register', {
    data: { name: 'Soon Agent', email: `soon_agent_${Date.now()}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700555442', role: 'agent' },
  }).then(r => r.json());
  try {
    await page.goto('/');
    await page.evaluate(t => localStorage.setItem('omari_token', t), agent.token);
    await page.goto('/agent-dashboard');
    await expect(page.locator('#agent-portal')).toHaveClass(/open/, { timeout: 10000 });
    await page.evaluate(() => window.setCRMTab('market'));
    const btn = page.locator('#crm-panel-market button:has-text("Coming soon")');
    await expect(btn).toBeVisible();
    await expect(btn).toBeDisabled();
    await expect(page.locator('#crm-panel-market')).not.toContainText('Upgrade to Activate');
  } finally {
    await db('users').where({ id: agent.user.id }).delete();
    await db.destroy();
  }
});
