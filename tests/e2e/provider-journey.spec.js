import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

// A new provider signs up with real skills, sees what's left to do on the
// dashboard, adds a fixed-price service, and shows up under the right
// category on the Services page.
test.describe('provider journey', () => {
  test('sign-up with skill pickers, next steps, and adding a service', async ({ page }) => {
    test.setTimeout(90000);
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const email = `journey_pro_${Date.now()}@example.com`;
    try {
      await page.goto('/signup');
      await page.selectOption('#su-role', 'provider');
      await expect(page.locator('#su-skill-1 optgroup')).toHaveCount(6);
      await page.fill('#su-name', 'Journey Plumber');
      await page.fill('#su-email', email);
      await page.fill('#su-phone', '0712000222');
      await page.selectOption('#su-skill-1', 'plumbing');
      await page.selectOption('#su-skill-2', 'other');
      await page.fill('#su-skill-2-other', 'Borehole drilling');
      await page.selectOption('#su-location', 'Nairobi');
      await page.fill('#su-password', 'Omari9!Falcon2');
      await page.check('#su-terms-accept');
      await page.locator('button[onclick="handleSignUp()"]').click();
      await expect(page).toHaveURL(/provider-dashboard/, { timeout: 15000 });

      const user = await db('users').where({ email }).first();
      const sp = await db('service_providers').where({ user_id: user.id }).first();
      expect(sp.skills).toEqual(['plumbing', 'Borehole drilling']);

      // What's left to do, with the buttons that do it.
      const steps = page.locator('#pd-steps-card');
      await expect(steps).toBeVisible({ timeout: 10000 });
      await expect(steps).toContainText('Upload your national ID or passport');
      await expect(steps).toContainText('Upload a trade permit, or a certificate from an accredited institution');
      await expect(steps).toContainText('Add a fixed-price service');
      await expect(page.locator('#pd-rating')).toHaveText('5.0 · New');

      // Add a fixed-price service.
      await page.locator('button[onclick="pdOpenServiceForm()"]').first().click();
      await expect(page.locator('#m-provider-service')).toHaveClass(/op/);
      await page.fill('#pds-name', 'Fix a leaking tap');
      await page.fill('#pds-desc', 'Washers and seals replaced.');
      await page.fill('#pds-price', '1500');
      await page.selectOption('#pds-unit', 'job');
      await page.locator('#pds-save').click();
      await expect(page.locator('#m-provider-service')).not.toHaveClass(/op/, { timeout: 10000 });
      await expect(page.locator('#pd-service-items')).toContainText('Fix a leaking tap');
      await expect(page.locator('#pd-service-items')).toContainText('Pending Review');
      const item = await db('provider_services').where({ provider_id: sp.id }).first();
      expect(item).toMatchObject({ name: 'Fix a leaking tap', status: 'pending', rate_unit: 'job' });

      // Once verified and the service is approved, customers find them by
      // category and see the service on the card.
      await db('service_providers').where({ id: sp.id }).update({ verified: true });
      await db('provider_services').where({ id: item.id }).update({ status: 'live' });
      await page.goto('/services');
      await page.locator('#svc-cat-chips .fc', { hasText: 'Repairs & Installations' }).click();
      const card = page.locator(`#g-svc .pro-card[data-provider-id="${sp.id}"]`);
      await expect(card).toBeVisible({ timeout: 10000 });
      await expect(card).toContainText('Plumbing');
      await expect(card).toContainText('1 fixed-price service from KES 1,500');
      await page.locator('#svc-cat-chips .fc', { hasText: 'Events & Home Life' }).click();
      await expect(page.locator(`#g-svc .pro-card[data-provider-id="${sp.id}"]`)).toHaveCount(0);
    } finally {
      const user = await db('users').where({ email }).first();
      if (user) {
        const sp = await db('service_providers').where({ user_id: user.id }).first();
        if (sp) {
          await db('provider_services').where({ provider_id: sp.id }).delete();
          await db('service_providers').where({ id: sp.id }).delete();
        }
        await db('users').where({ id: user.id }).delete();
      }
      await db.destroy();
    }
  });

  test('a provider list that fails to load says so, not "no providers"', async ({ page }) => {
    await page.route('**/api/services/market/providers?**', route => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"boom"}' }));
    await page.goto('/services');
    await page.locator('#svc-cat-chips .fc', { hasText: 'Repairs & Installations' }).click();
    await expect(page.locator('#g-svc')).toContainText('Unable to load providers', { timeout: 10000 });
    await expect(page.locator('#g-svc')).not.toContainText('No providers match');
  });
});
