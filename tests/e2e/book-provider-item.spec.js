import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

// Step 6 of the real multi-item facilities catalog -- the public booking UI.
// Drives window.bookProvider() directly with a plausible provider object
// (the same shape a real grid card already passes it, per
// services-marketplace.js's renderProviders()) rather than navigating
// through the Providers tab, since reaching a real rendered card there
// requires a verified:true provider -- the thing actually under test here is
// the request-modal's item picker, not provider-directory visibility.
test.describe('Booking a specific catalog item from the public request modal', () => {
  test('picking an item instead of a skill prices the booking off that item, not the provider hourly_rate', async ({ page, request }) => {
    test.setTimeout(60000);
    const hostEmail = `fac_item_host_${Date.now()}@example.com`;
    const hostReg = await request.post('/api/auth/register', {
      data: { name: 'Facility Item Host', email: hostEmail, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700777888', role: 'host' },
    }).then(r => r.json());

    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const [{ id: providerId }] = await db('service_providers').insert({
      user_id: hostReg.user.id, name: 'E2E Conference Facilities', phone: '0700777888',
      skills: JSON.stringify(['facilities']), hourly_rate: 1500,
    }).returning('id');
    const [{ id: itemId }] = await db('provider_services').insert({
      provider_id: providerId, name: 'Executive Boardroom', price: 3000, rate_unit: 'hour', status: 'live',
    }).returning('id');
    await db.destroy();

    const buyerEmail = `fac_item_buyer_${Date.now()}@example.com`;
    const buyerReg = await request.post('/api/auth/register', {
      data: { name: 'Facility Item Buyer', email: buyerEmail, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700999000' },
    }).then(r => r.json());

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), buyerReg.token);
    await page.reload();
    // bookProvider()'s first line refuses silently (toast + redirect to
    // signin) if window.currentUser isn't populated yet -- wait for the
    // real condition restoreSession() sets, not a guessed fixed delay.
    await page.waitForFunction(() => window.currentUser && window.currentUser.id, { timeout: 10000 });

    await page.evaluate((id) => window.bookProvider({ id, name: 'E2E Conference Facilities', hourly_rate: 1500, skills: ['facilities'] }), providerId);
    await expect(page.locator('#m-request-service')).toHaveClass(/op/, { timeout: 10000 });

    // The item picker should be showing (this provider has a live item),
    // not the generic skill dropdown.
    await expect(page.locator('#svcrq-item-wrap')).toBeVisible();
    await expect(page.locator('#svcrq-category-wrap')).toBeHidden();
    await expect(page.locator('#svcrq-item')).toContainText('Executive Boardroom');
    await expect(page.locator('#svcrq-item')).toContainText('3,000');

    await page.selectOption('#svcrq-item', String(itemId));
    await page.fill('#svcrq-location', 'Westlands, Nairobi');
    const future = new Date(Date.now() + 86400000).toISOString().slice(0, 16);
    await page.fill('#svcrq-datetime', future);
    await page.fill('#svcrq-hours', '2');
    await page.locator('#svcrq-submit-btn').click();

    await expect(page.locator('#svcrq-result-title')).toHaveText('Request sent ✓', { timeout: 10000 });
    // 3000/hr * 2 hours = 6000, priced off the item -- the provider's own
    // hourly_rate (1500) would have given 3000, a clearly different number.
    // There is no payment box: the client pays the provider directly, and the
    // price is in the confirmation.
    await expect(page.locator('#svcrq-result-msg')).toContainText('6,000');
    await expect(page.locator('#svcrq-result-msg')).toContainText('directly');
  });
});
