import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

// Landlord repair bookings (2026-12-21): "Find & book a provider" on a
// maintenance request books the provider through the normal request flow,
// prefilled from the repair, and the repair card follows the job's steps.

test('a landlord books a provider for a repair and the repair shows the job step', async ({ page, request }) => {
  test.setTimeout(90000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const stamp = Date.now();
  const users = [];
  try {
    const reg = async (role, n, extra = {}) => {
      const r = await request.post('/api/auth/register', {
        data: { name: `Repair ${role} ${stamp}`, email: `repair_${role}_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '07' + String(stamp + n).slice(-8), role, ...extra },
      }).then(x => x.json());
      if (!r.user) throw new Error(`register ${role} failed: ${JSON.stringify(r)}`);
      users.push(r.user.id);
      return r;
    };
    const landlord = await reg('landlord', 1);
    const provider = await reg('provider', 2, { skills: ['plumbing'], location: 'Kilimani' });
    await db('service_providers').where({ user_id: provider.user.id }).update({ verified: true, available: true });
    const [{ id: listingId }] = await db('listings').insert({
      slug: `repair-flats-${stamp}`, title: `Repair Flats ${stamp}`, type: 'rent', county: 'Nairobi', town: 'Kilimani',
      price: 20000, agent_id: landlord.user.id, status: 'live',
    }).returning('id');
    const [{ id: maintenanceId }] = await db('maintenance').insert({
      listing_id: listingId, landlord_id: landlord.user.id, title: 'Leaking pipe under the sink', status: 'new', priority: 'high',
    }).returning('id');

    await page.goto('/');
    await page.evaluate(t => localStorage.setItem('omari_token', t), landlord.token);
    await page.goto('/landlord-dashboard');
    await page.evaluate(() => window.ldpNav(null, 'ldp-maintenance'));
    const maint = page.locator('#ldp-maint-full');
    await expect(maint).toContainText('Leaking pipe under the sink', { timeout: 10000 });
    await maint.locator('button:has-text("Find & book a provider")').click();

    const card = page.locator(`#g-provs .pro-card:has-text("Repair provider ${stamp}")`);
    await expect(card).toBeVisible({ timeout: 10000 });
    await card.locator('.pro-repair-btn').click();
    await expect(page.locator('#m-request-service')).toBeVisible();
    await expect(page.locator('#svcrq-description')).toHaveValue(/Leaking pipe under the sink/);
    await expect(page.locator('#svcrq-location')).toHaveValue(/Repair Flats/);
    await page.fill('#svcrq-datetime', new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 16));
    await page.locator('#svcrq-submit-btn').click();
    await expect(page.locator('#svcrq-result-msg')).toContainText('recorded as a maintenance expense');

    const booking = await db('service_bookings').where({ maintenance_id: maintenanceId }).first();
    expect(booking.customer_id).toBe(landlord.user.id);
    expect((await db('maintenance').where({ id: maintenanceId }).first()).status).toBe('in_progress');

    // Back on the dashboard, the repair shows the job's step, with no Mark Done.
    await page.goto('/landlord-dashboard');
    await page.evaluate(() => window.ldpNav(null, 'ldp-maintenance'));
    await expect(maint).toContainText('Waiting on', { timeout: 10000 });
    await expect(maint.locator('button:has-text("Mark Done")')).toHaveCount(0);
    await expect(maint.locator('button:has-text("View booking")')).toBeVisible();

    await db('service_bookings').where({ maintenance_id: maintenanceId }).delete();
    await db('maintenance').where({ id: maintenanceId }).delete();
    await db('listings').where({ id: listingId }).delete();
  } finally {
    await db('notifications').whereIn('user_id', users).delete().catch(() => {});
    await db('landlord_activity').whereIn('landlord_id', users).delete().catch(() => {});
    await db('service_providers').whereIn('user_id', users).delete().catch(() => {});
    await db('users').whereIn('id', users).delete().catch(() => {});
    await db.destroy();
  }
});
