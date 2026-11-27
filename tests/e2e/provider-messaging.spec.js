import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

test.describe('Service provider in-app messaging', () => {
  test('customer and provider exchange real-time messages with provider context', async ({ page, browser, request }) => {
    test.setTimeout(90000);
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const stamp = Date.now();
    const providerName = `E2E Messaging Provider ${stamp}`;
    let providerId;
    let providerUserId;
    let customerId;
    let providerContext;

    try {
      const customerReg = await request.post('/api/auth/register', {
        data: {
          name: 'E2E Service Customer',
          email: `service_message_customer_${stamp}@example.com`,
          password: 'Omari9!Falcon2', terms_accepted: true,
          phone: '0700666013',
        },
      }).then(response => response.json());
      customerId = customerReg.user.id;

      const providerReg = await request.post('/api/auth/register', {
        data: {
          name: providerName,
          email: `service_message_provider_${stamp}@example.com`,
          password: 'Omari9!Falcon2', terms_accepted: true,
          phone: '0700666014',
          role: 'provider',
          skills: ['plumbing'],
          hourly_rate: 1500,
          location: 'Nairobi',
        },
      }).then(response => response.json());
      providerUserId = providerReg.user.id;
      await db('service_providers').where({ user_id: providerUserId }).update({ verified: true, available: true });
      const provider = await db('service_providers').where({ user_id: providerUserId }).first();
      providerId = provider.id;

      providerContext = await browser.newContext();
      const providerPage = await providerContext.newPage();
      await providerPage.addInitScript(token => localStorage.setItem('omari_token', token), providerReg.token);
      await providerPage.goto('/');
      await expect.poll(() => providerPage.evaluate(() => window.currentUser?.id)).toBe(providerUserId);
      await providerPage.evaluate(() => window.SP('messages'));
      await expect(providerPage.locator('#messages')).toHaveClass(/act/);
      await expect.poll(() => providerPage.evaluate(() => window.getLiveSocket()?.connected)).toBe(true);

      await page.addInitScript(token => localStorage.setItem('omari_token', token), customerReg.token);
      await page.goto('/services');
      await expect.poll(() => page.evaluate(() => window.currentUser?.id)).toBe(customerId);
      await page.evaluate(() => window.setSvcTab('providers'));
      await page.evaluate(name => window.filterProviders(name), providerName);
      const card = page.locator('#g-provs > div').filter({ hasText: providerName });
      await expect(card).toContainText(providerName, { timeout: 15000 });
      await card.getByRole('button', { name: 'Message', exact: true }).click();

      await expect(page.locator('#messages')).toHaveClass(/act/);
      await expect(page.locator('#msg-header')).toContainText(providerName);
      await expect(page.locator('#msg-header')).toContainText(`Service provider: ${providerName}`);

      await page.locator('#msg-input').fill('Can you come this afternoon?');
      await page.locator('#msg-send-btn').click();
      await expect(page.locator('#msg-chat')).toContainText('Can you come this afternoon?');
      await expect(providerPage.locator('#msg-threads')).toContainText('Can you come this afternoon?', { timeout: 10000 });

      await providerPage.locator('#msg-input').fill('Yes, I am available at 3 pm.');
      await providerPage.locator('#msg-send-btn').click();
      await expect(providerPage.locator('#msg-chat')).toContainText('Yes, I am available at 3 pm.');
      await expect(page.locator('#msg-chat')).toContainText('Yes, I am available at 3 pm.', { timeout: 10000 });
    } finally {
      if (providerContext) await providerContext.close();
      if (providerId) await db('messages').where({ provider_id: providerId }).delete();
      if (providerId) await db('service_providers').where({ id: providerId }).delete();
      const userIds = [customerId, providerUserId].filter(Boolean);
      if (userIds.length) {
        await db('notification_preferences').whereIn('user_id', userIds).delete();
        await db('notifications').whereIn('user_id', userIds).delete();
        await db('users').whereIn('id', userIds).delete();
      }
      await db.destroy();
    }
  });
});
