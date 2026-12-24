import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

test.describe('Property listing in-app messaging', () => {
  test('buyer and listing agent can exchange real-time messages from the listing inbox', async ({ page, browser, request }) => {
    test.setTimeout(90000);
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const stamp = Date.now();
    let listingId;
    let buyerId;
    let agentId;
    let agentContext;

    try {
      const buyerReg = await request.post('/api/auth/register', {
        data: {
          name: 'E2E Message Buyer',
          email: `message_buyer_${stamp}@example.com`,
          password: 'Omari9!Falcon2', terms_accepted: true,
          phone: '0700666001',
        },
      }).then(response => response.json());
      buyerId = buyerReg.user.id;

      const agentReg = await request.post('/api/auth/register', {
        data: {
          name: 'E2E Message Agent',
          email: `message_agent_${stamp}@example.com`,
          password: 'Omari9!Falcon2', terms_accepted: true,
          phone: '0700666002',
          role: 'agent',
        },
      }).then(response => response.json());
      agentId = agentReg.user.id;

      const [{ id }] = await db('listings').insert({
        slug: `property-message-e2e-${stamp}`,
        title: 'E2E Messaging Apartment',
        type: 'buy',
        county: 'Nairobi',
        town: 'Westlands',
        price: 12000000,
        agent_id: agentId,
        status: 'live',
      }).returning('id');
      listingId = id;

      agentContext = await browser.newContext();
      const agentPage = await agentContext.newPage();
      await agentPage.addInitScript(token => localStorage.setItem('omari_token', token), agentReg.token);
      await agentPage.goto('/');
      await expect.poll(() => agentPage.evaluate(() => window.currentUser?.id)).toBe(agentId);
      await agentPage.evaluate(() => window.SP('messages'));
      await expect(agentPage.locator('#messages')).toHaveClass(/act/);
      await expect.poll(() => agentPage.evaluate(() => window.getLiveSocket()?.connected)).toBe(true);

      await page.addInitScript(token => localStorage.setItem('omari_token', token), buyerReg.token);
      await page.goto('/for-sale');
      const card = page.locator(`#g-props .pc[data-pid="${listingId}"]`);
      await expect(card).toContainText('E2E Messaging Apartment');
      await card.locator('.pn').click();
      await page.locator('#m-real-view').getByRole('button', { name: 'Message', exact: true }).click();
      await expect(page.locator('#m-real-view')).toBeHidden();
      await expect(page.locator('#messages')).toHaveClass(/act/);
      await expect(page.locator('#msg-header')).toContainText('E2E Message Agent');
      await expect(page.locator('#msg-header')).toContainText('E2E Messaging Apartment');

      await page.locator('#msg-input').fill('Is parking included?');
      await page.locator('#msg-send-btn').click();
      await expect(page.locator('#msg-chat')).toContainText('Is parking included?');
      await expect(agentPage.locator('#msg-threads')).toContainText('Is parking included?', { timeout: 10000 });

      await agentPage.locator('#msg-input').fill('Yes, one parking space is included.');
      await agentPage.locator('#msg-send-btn').click();
      await expect(agentPage.locator('#msg-chat')).toContainText('Yes, one parking space is included.');
      await expect(page.locator('#msg-chat')).toContainText('Yes, one parking space is included.', { timeout: 10000 });
    } finally {
      if (agentContext) await agentContext.close();
      if (listingId) {
        await db('messages').where({ listing_id: listingId }).delete();
        await db('listings').where({ id: listingId }).delete();
      }
      if (buyerId || agentId) {
        const userIds = [buyerId, agentId].filter(Boolean);
        await db('notifications').whereIn('user_id', userIds).delete();
        await db('users').whereIn('id', userIds).delete();
      }
      await db.destroy();
    }
  });
});
