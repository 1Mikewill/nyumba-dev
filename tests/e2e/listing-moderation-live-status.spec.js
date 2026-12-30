import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';
import { ALL_ADMIN_PERMISSIONS } from '../../shared/permissions.js';

test.describe('Listing moderation live status', () => {
  test('updates only the listing owner dashboard after approval and rejection', async ({ page, browser, request }) => {
    test.setTimeout(90000);
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const stamp = Date.now();
    const listingTitle = `E2E Moderation Live Check ${stamp}`;
    let ownerId;
    let adminId;
    let outsiderId;
    let listingId;
    let ownerContext;
    let outsiderContext;

    try {
      const ownerReg = await request.post('/api/auth/register', {
        data: {
          name: 'E2E Moderation Listing Host',
          email: `moderation_owner_${stamp}@example.com`,
          password: 'Omari9!Falcon2', terms_accepted: true,
          phone: '0700666015',
          role: 'host',
        },
      }).then(response => response.json());
      ownerId = ownerReg.user.id;

      const [{ id }] = await db('listings').insert({
        slug: `moderation-live-check-${stamp}`,
        title: listingTitle,
        type: 'stay',
        county: 'Nairobi',
        town: 'Westlands',
        price: 6000,
        nightly_rate: 6000,
        agent_id: ownerId,
        status: 'pending',
        created_at: new Date('1970-01-01T00:00:00.000Z'),
      }).returning('id');
      listingId = id;

      const adminEmail = `moderation_admin_${stamp}@example.com`;
      const adminPassword = 'Omari9!Falcon2';
      const adminReg = await request.post('/api/auth/register', {
        data: {
          name: 'E2E Moderation Admin',
          email: adminEmail,
          password: adminPassword,
          terms_accepted: true,
          phone: '0700666016',
        },
      }).then(response => response.json());
      adminId = adminReg.user.id;
      await db('users').where({ id: adminId }).update({ role: 'admin', admin_permissions: JSON.stringify(ALL_ADMIN_PERMISSIONS) });
      const adminLogin = await request.post('/api/auth/login', {
        data: { email: adminEmail, password: adminPassword },
      }).then(response => response.json());

      ownerContext = await browser.newContext();
      const ownerPage = await ownerContext.newPage();
      await ownerPage.addInitScript(token => localStorage.setItem('omari_token', token), ownerReg.token);
      await ownerPage.goto('/host-dashboard');
      await expect(ownerPage.locator('#host-dashboard')).toHaveClass(/act/, { timeout: 10000 });
      await expect(ownerPage.locator('#host-props-full')).toContainText(listingTitle);
      await expect(ownerPage.locator('#host-props-full')).toContainText('Pending Review');
      await ownerPage.waitForFunction(() => window.getLiveSocket()?.connected);
      await ownerPage.evaluate(() => {
        window.moderationEvents = [];
        window.getLiveSocket().on('owner:decision', event => window.moderationEvents.push(event));
      });

      const outsiderReg = await request.post('/api/auth/register', {
        data: {
          name: 'E2E Moderation Outsider',
          email: `moderation_outsider_${stamp}@example.com`,
          password: 'Omari9!Falcon2', terms_accepted: true,
          phone: '0700666017',
          role: 'host',
        },
      }).then(response => response.json());
      outsiderId = outsiderReg.user.id;
      outsiderContext = await browser.newContext();
      const outsiderPage = await outsiderContext.newPage();
      await outsiderPage.addInitScript(token => localStorage.setItem('omari_token', token), outsiderReg.token);
      await outsiderPage.goto('/');
      await outsiderPage.waitForFunction(() => window.getLiveSocket()?.connected);
      await outsiderPage.evaluate(() => {
        window.moderationEvents = [];
        window.getLiveSocket().on('owner:decision', event => window.moderationEvents.push(event));
      });

      await page.goto('/');
      await page.evaluate(token => localStorage.setItem('omari_token', token), adminLogin.token);
      await page.goto('/admin-dashboard');
      await expect(page.locator('#admin-dashboard')).toHaveClass(/act/, { timeout: 10000 });
      await page.evaluate(() => window.adminSetSection('listings', null));
      const listingRow = page.locator('#ad-listings tr').filter({ hasText: listingTitle });
      await expect(listingRow).toContainText(listingTitle);
      await listingRow.getByRole('button', { name: 'Approve' }).click();

      await expect.poll(async () => (
        await db('listings').where({ id: listingId }).first()
      )?.status).toBe('live');

      await expect(ownerPage.locator('#host-props-full')).toContainText('Active');
      await expect.poll(() => ownerPage.evaluate(() => window.moderationEvents.length)).toBe(1);
      await expect.poll(() => ownerPage.evaluate(() => window.moderationEvents[0]?.kind)).toBe('listing');
      await expect.poll(() => ownerPage.evaluate(() => window.moderationEvents[0]?.status)).toBe('live');
      await expect.poll(() => outsiderPage.evaluate(() => window.moderationEvents.length)).toBe(0);

      await page.evaluate(() => window.adminSetTab('live', null));
      const liveRow = page.locator('#ad-listings tr').filter({ hasText: listingTitle });
      await expect(liveRow).toContainText(listingTitle);
      await liveRow.getByRole('button', { name: 'Reject' }).click();

      await expect.poll(async () => (
        await db('listings').where({ id: listingId }).first()
      )?.status).toBe('rejected');
      await expect(ownerPage.locator('#host-props-full')).toContainText('rejected');
      await expect.poll(() => ownerPage.evaluate(() => window.moderationEvents.length)).toBe(2);
      await expect.poll(() => ownerPage.evaluate(() => window.moderationEvents[1]?.status)).toBe('rejected');
      await expect.poll(() => outsiderPage.evaluate(() => window.moderationEvents.length)).toBe(0);

      await ownerPage.reload();
      await expect(ownerPage.locator('#host-dashboard')).toHaveClass(/act/, { timeout: 10000 });
      await expect(ownerPage.locator('#host-props-full')).toContainText('rejected');
    } finally {
      if (ownerContext) await ownerContext.close();
      if (outsiderContext) await outsiderContext.close();
      if (listingId) {
        await db('messages').where({ listing_id: listingId }).delete();
        await db('listings').where({ id: listingId }).delete();
      }
      const userIds = [ownerId, adminId, outsiderId].filter(Boolean);
      if (userIds.length) {
        await db('notification_preferences').whereIn('user_id', userIds).delete();
        await db('notifications').whereIn('user_id', userIds).delete();
        await db('users').whereIn('id', userIds).delete();
      }
      await db.destroy();
    }
  });
});
