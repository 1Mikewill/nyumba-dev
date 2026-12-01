import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

// WI-34. Three dead/fake pieces of Landlord Portal UI made real:
//   - the bell (was a hardcoded "3 notifications - all read" toast wired to
//     nothing) now opens a real dropdown backed by GET /api/notifications;
//   - Settings > Notifications (was five checkboxes with fixed `checked`
//     state and a Save button that persisted nothing) now round-trips
//     through GET/PUT /api/landlord/notification-preferences;
//   - the Recent Activity card (was a static "coming soon" string) now shows
//     real rows from GET /api/landlord/activity, written by the rent/
//     maintenance/tenant routes that already mutate a landlord's data.

test.describe('Landlord Portal: real notification bell, preferences, and activity feed', () => {
  test('bell shows a real unread notification, opens a real dropdown, and marking it read clears the dot', async ({ page, request }) => {
    test.setTimeout(60000);
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const email = `ldp_notif_${Date.now()}@example.com`;
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Notif Test Landlord', email, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700222111', role: 'landlord' },
    }).then(r => r.json());

    await db('notifications').insert({
      user_id: reg.user.id, type: 'maintenance_request', text: 'New maintenance request: "Leaking tap"', link: 'my-dashboard', read: false,
    });

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/landlord-dashboard');
    await page.waitForTimeout(800);
    await page.evaluate(() => window.openLandlordPortal(true));
    await page.waitForTimeout(800);

    // The dot and count reflect a real fetch, not a hardcoded "3".
    await expect(page.locator('#ldp-notif-dot')).toBeVisible();

    await page.locator('#ldp-notif-btn').click();
    await expect(page.locator('#ldp-notif-panel')).toHaveClass(/open/);
    await expect(page.locator('#ldp-notif-list')).toContainText('Leaking tap');
    await expect(page.locator('#ldp-notif-count')).toHaveText('1');

    await page.locator('#ldp-notif-list .notif-item').first().click();
    await page.waitForTimeout(400);
    const notif = await db('notifications').where({ user_id: reg.user.id }).first();
    expect(notif.read).toBe(true);
    await expect(page.locator('#ldp-notif-dot')).toBeHidden();

    await db('notifications').where({ user_id: reg.user.id }).delete();
    await db('users').where({ id: reg.user.id }).delete();
    await db.destroy();
  });

  test('notification preferences round-trip through the real API, not a fake toast', async ({ page, request }) => {
    test.setTimeout(60000);
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const email = `ldp_prefs_${Date.now()}@example.com`;
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Prefs Test Landlord', email, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700222222', role: 'landlord' },
    }).then(r => r.json());

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/landlord-dashboard');
    await page.waitForTimeout(800);
    await page.evaluate(() => window.openLandlordPortal(true));
    await page.waitForTimeout(800);
    await page.evaluate(() => window.ldpNav(null, 'ldp-settings'));
    await page.waitForTimeout(300);

    // Real defaults from the API, not a hardcoded `checked` in markup.
    await expect(page.locator('#ldp-pref-rent_payment_received')).toBeChecked();
    await expect(page.locator('#ldp-pref-lease_expiry')).not.toBeChecked();

    await page.locator('#ldp-pref-maintenance_request').uncheck();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.waitForTimeout(500);

    const saved = await db('notification_preferences').where({ user_id: reg.user.id }).first();
    expect(saved.maintenance_request).toBe(false);

    // Reload the whole portal fresh -- the unchecked state must come back
    // from the server, not just survive because the DOM was never rebuilt.
    await page.reload();
    await page.waitForTimeout(800);
    await page.evaluate(() => window.openLandlordPortal(true));
    await page.waitForTimeout(800);
    await page.evaluate(() => window.ldpNav(null, 'ldp-settings'));
    await page.waitForTimeout(300);
    await expect(page.locator('#ldp-pref-maintenance_request')).not.toBeChecked();
    await expect(page.locator('#ldp-pref-rent_payment_received')).toBeChecked();

    await db('notification_preferences').where({ user_id: reg.user.id }).delete();
    await db('users').where({ id: reg.user.id }).delete();
    await db.destroy();
  });

  test('Recent Activity shows a real entry for a tenant just added, not the old "coming soon" placeholder', async ({ page, request }) => {
    test.setTimeout(60000);
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const email = `ldp_activity_${Date.now()}@example.com`;
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Activity Test Landlord', email, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700222333', role: 'landlord' },
    }).then(r => r.json());
    const [{ id: listingId }] = await db('listings').insert({
      title: 'Activity E2E Listing', type: 'rent', county: 'Nairobi', town: 'Kilimani',
      price: 25000, status: 'live', agent_id: reg.user.id,
    }).returning('id');

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/landlord-dashboard');
    await page.waitForTimeout(800);
    await page.evaluate(() => window.openLandlordPortal(true));
    await page.waitForTimeout(800);

    await expect(page.locator('#ldp-activity-feed')).not.toContainText('coming soon');
    await expect(page.locator('#ldp-activity-feed')).toContainText('No activity yet');

    const tenantRes = await request.post('/api/landlord/tenants', {
      headers: { Authorization: `Bearer ${reg.token}` },
      data: { listing_id: listingId, name: 'Activity Feed Tenant', phone: '0722777888', monthly_rent: 25000 },
    }).then(r => r.json());

    await page.evaluate(() => window.ldpRefreshActivity());
    await page.waitForTimeout(500);
    await expect(page.locator('#ldp-activity-feed')).toContainText('Activity Feed Tenant');

    await db('tenants').where({ id: tenantRes.id }).delete();
    await db('landlord_activity').where({ landlord_id: reg.user.id }).delete();
    await db('listings').where({ id: listingId }).delete();
    await db('users').where({ id: reg.user.id }).delete();
    await db.destroy();
  });
});
