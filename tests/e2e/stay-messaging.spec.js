import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

test.describe('Stay listing in-app messaging', () => {
  test('guest and stay host exchange real-time messages with stay context', async ({ page, browser, request }) => {
    test.setTimeout(90000);
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const stamp = Date.now();
    let listingId;
    let guestId;
    let hostId;
    let hostContext;

    try {
      const guestReg = await request.post('/api/auth/register', {
        data: {
          name: 'E2E Stay Guest',
          email: `stay_guest_${stamp}@example.com`,
          password: 'Omari9!Falcon2', terms_accepted: true,
          phone: '0700666011',
        },
      }).then(response => response.json());
      guestId = guestReg.user.id;

      const hostReg = await request.post('/api/auth/register', {
        data: {
          name: 'E2E Stay Host',
          email: `stay_host_${stamp}@example.com`,
          password: 'Omari9!Falcon2', terms_accepted: true,
          phone: '0700666012',
          role: 'host',
        },
      }).then(response => response.json());
      hostId = hostReg.user.id;

      const [{ id }] = await db('listings').insert({
        slug: `stay-message-e2e-${stamp}`,
        title: 'E2E Coastal Guest House',
        type: 'stay',
        county: 'Mombasa',
        town: 'Nyali',
        price: 8500,
        nightly_rate: 8500,
        agent_id: hostId,
        status: 'live',
      }).returning('id');
      listingId = id;

      hostContext = await browser.newContext();
      const hostPage = await hostContext.newPage();
      await hostPage.addInitScript(token => localStorage.setItem('omari_token', token), hostReg.token);
      await hostPage.goto('/');
      await expect.poll(() => hostPage.evaluate(() => window.currentUser?.id)).toBe(hostId);
      await hostPage.evaluate(() => window.SP('messages'));
      await expect(hostPage.locator('#messages')).toHaveClass(/act/);
      await expect.poll(() => hostPage.evaluate(() => window.getLiveSocket()?.connected)).toBe(true);

      await page.addInitScript(token => localStorage.setItem('omari_token', token), guestReg.token);
      await page.goto('/stays');
      const card = page.locator(`#g-stays .pc[data-pid="${listingId}"]`);
      await expect(card).toContainText('E2E Coastal Guest House', { timeout: 15000 });
      await card.getByRole('button', { name: 'Contact' }).click();
      await page.locator('.pcontact-menu').getByRole('button', { name: 'Message Host' }).click();
      await expect(page.locator('#messages')).toHaveClass(/act/);
      await expect(page.locator('#msg-header')).toContainText('E2E Stay Host');
      await expect(page.locator('#msg-header')).toContainText('Stay: E2E Coastal Guest House');

      await page.locator('#msg-input').fill('Do you have parking?');
      await page.locator('#msg-send-btn').click();
      await expect(page.locator('#msg-chat')).toContainText('Do you have parking?');
      await expect(hostPage.locator('#msg-threads')).toContainText('Do you have parking?', { timeout: 10000 });

      await hostPage.locator('#msg-input').fill('Yes, guest parking is available.');
      await hostPage.locator('#msg-send-btn').click();
      await expect(hostPage.locator('#msg-chat')).toContainText('Yes, guest parking is available.');
      await expect(page.locator('#msg-chat')).toContainText('Yes, guest parking is available.', { timeout: 10000 });
    } finally {
      if (hostContext) await hostContext.close();
      if (listingId) {
        await db('messages').where({ listing_id: listingId }).delete();
        await db('listings').where({ id: listingId }).delete();
      }
      if (guestId || hostId) {
        const userIds = [guestId, hostId].filter(Boolean);
        await db('notification_preferences').whereIn('user_id', userIds).delete();
        await db('notifications').whereIn('user_id', userIds).delete();
        await db('users').whereIn('id', userIds).delete();
      }
      await db.destroy();
    }
  });
});
