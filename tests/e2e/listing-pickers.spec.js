import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

// Forms that need one of the user's own listings pick it from a list instead
// of asking for a typed listing id, and a stay's direct booking link is on
// omariplatform.co.ke and opens that stay when visited.

const PHOTOS = ['/persona-buyer.jpg', '/persona-host.jpg'];

test.describe('listing pickers and direct booking links', () => {
  let db;
  const cleanup = [];
  test.beforeAll(() => { db = knex({ client: 'pg', connection: process.env.DATABASE_URL }); });
  test.afterAll(async () => {
    for (const userId of cleanup) {
      await db('viewings').where({ agent_id: userId }).delete();
      await db('leads').where({ agent_id: userId }).delete();
      const ids = (await db('listings').where({ agent_id: userId }).select('id')).map(r => r.id);
      if (ids.length) await db('stays_listings').whereIn('listing_id', ids).delete();
      await db('listings').where({ agent_id: userId }).delete();
      await db('users').where({ id: userId }).delete();
    }
    await db.destroy();
  });

  async function signUp(request, page, role, phone) {
    const stamp = Date.now();
    const reg = await request.post('/api/auth/register', {
      data: { name: `Picker ${role}`, email: `picker_${role}_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone, role },
    }).then(r => r.json());
    cleanup.push(reg.user.id);
    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    return reg;
  }

  test('scheduling a viewing fills in the listing the lead enquired about', async ({ page, request }) => {
    test.setTimeout(60000);
    const reg = await signUp(request, page, 'agent', '0700333777');
    const stamp = Date.now();
    const [{ id: firstId }] = await db('listings').insert({
      title: `Kilimani Flat ${stamp}`, type: 'rent', county: 'Nairobi', town: 'Kilimani', price: 60000, status: 'live', agent_id: reg.user.id,
    }).returning('id');
    const [{ id: wantedId }] = await db('listings').insert({
      title: `Runda Villa ${stamp}`, type: 'buy', county: 'Nairobi', town: 'Runda', price: 90000000, status: 'live', agent_id: reg.user.id,
    }).returning('id');
    expect(firstId).not.toBe(wantedId);
    const [{ id: leadId }] = await db('leads').insert({
      agent_id: reg.user.id, name: 'Achieng Buyer', phone: '0711222333', source: 'enquiry',
      stage: 'new_inquiry', archived: false, matched_listing_id: wantedId,
    }).returning('id');

    await page.goto('/agent-dashboard');
    await page.waitForFunction(() => typeof window.setCRMTab === 'function');
    await page.evaluate(() => window.setCRMTab('viewings'));
    await expect(page.locator('#crm-panel-viewings')).toBeVisible();

    // A picker, not a box for a typed id.
    await expect(page.locator('select#view-listing-id')).toBeVisible();
    await expect(page.locator('#view-listing-id option')).toHaveCount(3);
    await expect(page.locator('#view-listing-id')).toHaveValue('');

    await page.locator('#view-lead-id').selectOption(String(leadId));
    await expect(page.locator('#view-listing-id')).toHaveValue(String(wantedId));

    await page.locator('#view-datetime').fill('2027-02-10T10:30');
    await page.locator('button[onclick="scheduleViewing()"]').click();
    await expect(page.locator('#viewings-list')).toContainText(`Runda Villa ${stamp} · Runda`);
    await expect.poll(async () => (await db('viewings').where({ lead_id: leadId }).orderBy('id', 'desc').first())?.listing_id).toBe(wantedId);
  });

  test('a host\'s pricing check picks their stay, and its booking link opens the stay', async ({ page, request }) => {
    test.setTimeout(60000);
    const reg = await signUp(request, page, 'host', '0700333888');
    const title = `Diani Cottage ${Date.now()}`;
    const [{ id }] = await db('listings').insert({
      title, type: 'stay', county: 'Kwale', town: 'Diani', price: 8000, nightly_rate: 8000, status: 'live',
      agent_id: reg.user.id, cover_photo: PHOTOS[0], photos: JSON.stringify(PHOTOS),
    }).returning('id');

    await page.goto('/host-dashboard');
    await expect(page.locator('#host-dashboard')).toHaveClass(/act/, { timeout: 10000 });

    await page.locator('#host-portal .ldp-nav-label:has-text("Finance")').click();
    await page.locator('#host-portal .ldp-nav-item:has-text("Pricing & Reports")').click();
    await expect(page.locator('select#dp-listing-id')).toHaveValue(String(id), { timeout: 10000 });
    await page.locator('button[onclick="fetchPricingSuggestion()"]').click();
    await expect(page.locator('#dp-result')).toBeVisible();
    await expect(page.locator('#dp-your-rate')).toHaveText('KES 8,000');

    await page.locator('#host-portal .ldp-nav-label:has-text("Business")').click();
    await page.locator('#host-portal .ldp-nav-item:has-text("Listings & Sharing")').click();
    await page.locator('#host-link-listing').selectOption(String(id));
    await page.locator('#host-configure-btn').click();
    const link = page.locator('#direct-link-display');
    await expect(link).toContainText(`-${id}`, { timeout: 10000 });
    const url = (await link.textContent()).trim();
    expect(url).toMatch(new RegExp(`^https://omariplatform\\.co\\.ke/stay/diani-cottage-\\d+-${id}$`));
    expect(url).not.toContain('omari.co.ke/');

    // Someone who taps the link lands on that stay, not the home page.
    await page.goto(new URL(url).pathname);
    await expect(page.locator('#m-real-view')).toHaveClass(/op/, { timeout: 10000 });
    await expect(page.locator('#rv-title')).toContainText(title);
  });
});
