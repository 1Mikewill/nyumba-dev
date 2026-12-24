import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

// The Monthly Stays tab used to render a hardcoded MEDIUM_STAYS mock array,
// found while fixing its action buttons to match Browse Stays' real ones --
// investigating why they differed led straight to this being fake data, not
// a button gap. Now hits the real, already-tested GET /api/stays/ext/listings
// (category='medium') and renders through the same real card every other
// grid uses, so View/Book/WhatsApp/Tour/Share are the real ones.
test.describe('Monthly Stays tab — real data, not a mock array', () => {
  test('a real medium-term stay listing shows real action buttons and its weekly/monthly rates', async ({ page, request }) => {
    test.setTimeout(60000);
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const email = `medium_stay_host_${Date.now()}@example.com`;
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Medium Stay Host', email, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700666222', role: 'host' },
    }).then(r => r.json());

    const [{ id: listingId }] = await db('listings').insert({
      slug: `medium-stay-e2e-${Date.now()}`, title: 'Medium Stay E2E Listing',
      type: 'stay', county: 'Nairobi', town: 'Kilimani', price: 4500,
      agent_id: reg.user.id, status: 'live',
    }).returning('id');

    // Real configuration, same route the Host Dashboard's "Configure Stay
    // Listing" button already calls -- this is what makes it a genuine
    // medium-term stay, not just a type='stay' listing.
    const configRes = await request.post(`/api/stays/ext/listings/${listingId}`, {
      headers: { Authorization: `Bearer ${reg.token}` },
      // stay_category is derived from max_nights, not accepted directly --
      // 20 nights falls in the "medium" (7-30) bucket.
      data: { max_nights: 20, weekly_rate: 28000, monthly_rate: 95000 },
    });
    expect(configRes.ok()).toBe(true);

    await page.goto('/stays');
    await page.locator('#stab-medium').click();
    await expect(page.locator('#g-medium-stays')).toContainText('Medium Stay E2E Listing', { timeout: 10000 });

    const card = page.locator('#g-medium-stays .pc', { hasText: 'Medium Stay E2E Listing' });
    // Real weekly/monthly tiers, pulled from the real row -- not the old
    // mock card's hardcoded figures.
    await expect(card).toContainText('28,000');
    await expect(card).toContainText('95,000');

    // Real WhatsApp link, not the old fake toast -- a real href, not an
    // onclick="T(...)" stub.
    await card.getByRole('button', { name: 'Contact' }).click();
    const waLink = page.locator('.pcontact-menu .wa-btn');
    await expect(waLink).toHaveAttribute('href', /^https:\/\/wa\.me\//);
    await page.keyboard.press('Escape');

    // Tapping the card opens the real quick-view modal for this exact listing.
    await card.locator('.pn').click();
    await expect(page.locator('#m-real-view')).toHaveClass(/op/, { timeout: 5000 });
    await expect(page.locator('#m-real-view')).toContainText('Medium Stay E2E Listing');

    await db('users').where({ id: reg.user.id }).delete();
    await db.destroy();
  });

  test('a guest-type chip with no matching listings shows an honest empty state, not fake results', async ({ page }) => {
    await page.goto('/stays');
    await page.locator('#stab-medium').click();
    await expect(page.locator('#g-medium-stays')).toBeVisible({ timeout: 10000 });
    // The Add a Stay form's "Best Suited For" can now set target_guest
    // (WI-37), but no spec in this suite tags a listing 'corporate' (the
    // form spec uses 'digital_nomad') -- so this chip must honestly come
    // back empty, not silently show unrelated results or invent something.
    await page.locator('#stays-panel-medium .fc:has-text("Corporate")').click();
    await expect(page.locator('#g-medium-stays')).toContainText('No medium-term stays found', { timeout: 10000 });
  });
});
