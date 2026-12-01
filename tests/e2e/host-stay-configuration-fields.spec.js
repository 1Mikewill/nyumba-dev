import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

// "Configure Stay Listing" used to always POST an empty body -- the button,
// the endpoint and the schema (target_guest, wifi_speed_mbps, weekly/monthly
// rate) were all real, but nothing in between ever collected the values, so
// every real stay listing ended up with target_guest=null forever. This
// proves the new form fields actually flow through to a real, filterable row.
test.describe('Host Dashboard — stay configuration fields actually get saved', () => {
  test('setting Guest Type to Digital Nomad makes the listing show up under that filter', async ({ page, request }) => {
    test.setTimeout(60000);
    const marker = `Zhostcfg${Date.now()}`;
    const email = `host_cfg_test_${Date.now()}@example.com`;
    const reg = await request.post('/api/auth/register', {
      data: { name: `${marker} Host`, email, password: 'Omari9!Falcon2', phone: '0700222333', role: 'host', terms_accepted: true },
    }).then(r => r.json());

    const listing = await request.post('/api/listings', {
      headers: { Authorization: `Bearer ${reg.token}` },
      data: { title: `${marker} Nomad Studio`, type: 'rent', county: 'Nairobi', town: 'Kilimani', price: 7000 },
    }).then(r => r.json());
    // Freshly created listings start status='pending' -- GET
    // /api/stays/ext/listings only ever returns status='live' rows.
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    await db('listings').where({ id: listing.id }).update({ status: 'live' });
    await db.destroy();

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/host-dashboard');
    await expect(page.locator('#host-dashboard')).toHaveClass(/act/, { timeout: 10000 });
    await page.locator('#host-portal .ldp-nav-label:has-text("Business")').click();
    await page.locator('#host-portal .ldp-nav-item:has-text("Listings & Sharing")').click();
    await expect(page.locator('#hd-sharing')).toHaveClass(/active/);

    await expect(page.locator('#host-link-listing')).toContainText(`${marker} Nomad Studio`, { timeout: 10000 });
    await page.fill('#hcfg-weekly', '35000');
    await page.fill('#hcfg-monthly', '110000');
    await page.selectOption('#hcfg-guest', 'digital_nomad');
    await page.fill('#hcfg-minnights', '7');
    await page.fill('#hcfg-maxnights', '30');
    await page.fill('#hcfg-wifi', '50');
    await page.locator('#host-configure-btn').click();
    await expect(page.locator('#direct-link-display')).toContainText(String(listing.id), { timeout: 10000 });

    await page.goto('/stays');
    await page.locator('#stab-medium').click();
    await page.locator('#stays-panel-medium .fb .fc', { hasText: 'Digital Nomad' }).click();
    await expect(page.locator('#g-medium-stays')).toContainText(`${marker} Nomad Studio`, { timeout: 10000 });
    await expect(page.locator('#g-medium-stays')).toContainText('35,000');
  });
});
