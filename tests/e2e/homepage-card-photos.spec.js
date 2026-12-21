import 'dotenv/config';
import { test, expect } from '@playwright/test';

// The homepage's "Browse by category" cards show and rotate photos of real
// live listings of their type, and the "Our Home Services" cards show real
// photos of verified providers in their category (src/js/home-card-photos.js,
// fed by GET /api/platform/card-photos). Images used here are files that
// already ship in public/, so they load without any external service.

const BUY_A = '/persona-buyer.jpg';
const BUY_B = '/persona-landlord.jpg';
const PRO = '/persona-provider.jpg';

async function scrollToCategories(page) {
  await page.locator('[data-card-photos="buy"]').scrollIntoViewIfNeeded();
}

test.describe('homepage cards show real listing and provider photos', () => {
  test('with real data: a live land listing\'s photo and a verified provider\'s photo reach their cards', async ({ page, request }) => {
    const stamp = `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
    const agent = await request.post('/api/auth/register', {
      data: { name: 'Card Photo Agent', email: `card_photo_agent_${stamp}@example.com`, password: 'Omari9!Falcon2', phone: '0700555666', role: 'agent', terms_accepted: true },
    }).then(r => r.json());
    const pro = await request.post('/api/auth/register', {
      data: { name: 'Card Photo Provider', email: `card_photo_pro_${stamp}@example.com`, password: 'Omari9!Falcon2', phone: '0700555777', role: 'provider', terms_accepted: true, skills: ['plumbing'], hourly_rate: 1500, location: 'Kilimani' },
    }).then(r => r.json());

    const knexModule = await import('knex');
    const db = knexModule.default({ client: 'pg', connection: process.env.DATABASE_URL });
    let listingId;
    let providerRowId;
    try {
      [{ id: listingId }] = await db('listings').insert({
        slug: `card-photo-land-${stamp}`, title: 'Card Photo Land', type: 'land', county: 'Kajiado', town: 'Kitengela',
        price: 1500000, agent_id: agent.user.id, status: 'live',
        cover_photo: '/persona-host.jpg', photos: JSON.stringify(['/persona-host.jpg']),
      }).returning('id');
      await db('users').where({ id: pro.user.id }).update({ avatar_url: PRO });
      const existing = await db('service_providers').where({ user_id: pro.user.id }).first();
      if (existing) {
        providerRowId = existing.id;
        await db('service_providers').where({ id: existing.id }).update({ verified: true, available: true, skills: JSON.stringify(['plumbing']) });
      } else {
        [{ id: providerRowId }] = await db('service_providers').insert({
          user_id: pro.user.id, name: 'Card Photo Provider', phone: '0700555777', skills: JSON.stringify(['plumbing']), verified: true, available: true,
        }).returning('id');
      }

      const photosResponse = page.waitForResponse(r => r.url().includes('/api/platform/card-photos'));
      await page.goto('/');
      await scrollToCategories(page);
      const data = await (await photosResponse).json();
      expect(data.listings.land.length).toBeGreaterThan(0);

      const landFrame = page.locator('[data-card-photos="land"] .cc-photo-frame');
      await expect(landFrame).toHaveAttribute('data-photo', /.+/, { timeout: 10000 });
      expect(data.listings.land).toContain(await landFrame.getAttribute('data-photo'));
      await expect(page.locator('[data-card-photos="land"] .cc-photo-img.on')).toBeVisible();

      const servicesFrame = page.locator('[data-service-category="Repairs & Installations"] .cc-photo-frame');
      await servicesFrame.scrollIntoViewIfNeeded();
      await expect(servicesFrame).toHaveAttribute('data-photo', /.+/, { timeout: 10000 });
      const allProviderPhotos = data.providers.flatMap(p => p.photos);
      expect(allProviderPhotos).toContain(PRO);
      expect(allProviderPhotos).toContain(await servicesFrame.getAttribute('data-photo'));
    } finally {
      if (listingId) await db('listings').where({ id: listingId }).del();
      if (providerRowId) await db('service_providers').where({ id: providerRowId }).del();
      await db('users').where({ id: pro.user.id }).update({ avatar_url: null });
      await db.destroy();
    }
  });

  test('photos rotate, empty categories keep their stock photo or icon, and a broken photo is skipped', async ({ page }) => {
    await page.route('**/api/platform/card-photos', route => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        listings: { buy: [BUY_A, '/does-not-exist.jpg', BUY_B], rent: [], stay: [], land: [] },
        providers: [{ skills: ['plumbing'], photos: [PRO] }],
      }),
    }));
    await page.goto('/');
    await scrollToCategories(page);

    // Buy rotates between its two loadable photos; the broken one never shows.
    const buyFrame = page.locator('[data-card-photos="buy"] .cc-photo-frame');
    await expect(buyFrame).toHaveAttribute('data-photo', /persona-(buyer|landlord)\.jpg$/, { timeout: 10000 });
    const first = await buyFrame.getAttribute('data-photo');
    const second = first === BUY_A ? BUY_B : BUY_A;
    await expect(buyFrame).toHaveAttribute('data-photo', second, { timeout: 15000 });
    await expect(page.locator('[data-card-photos="buy"] .cc-photo-img.on')).toHaveCount(1);

    // List a Property takes any listing's photos (2026-12-21), so with only
    // Buy photos it shows those too. Its stock photo never loaded.
    await expect(page.locator('[data-card-photos="any"] .cc-photo-frame')).toHaveCount(1, { timeout: 10000 });
    await expect(page.locator('[data-card-photos="any"] .cc-photo-frame')).toHaveAttribute('data-photo', /persona-(buyer|landlord)\.jpg$/);
    await expect(page.locator('[data-card-photos="buy"] img[src="/category-buy.jpg"]')).toHaveCount(0);
    // Map Search and Property Requests have their own pictures of those pages.
    await expect(page.locator('#home .cc', { hasText: 'Map Search' }).locator('img')).toHaveAttribute('src', '/map-search-card.jpg');
    await expect(page.locator('#home .cc', { hasText: 'Property Requests' }).locator('img')).toHaveAttribute('src', '/property-requests-card.jpg');
    // The AI Property Assistant card (a stock robot photo) is gone; the
    // assistant is the round icon in the corner.
    await expect(page.locator('#home .cc', { hasText: 'AI Property Assistant' })).toHaveCount(0);

    // Rent has no photos: its stock image stays, untouched.
    await expect(page.locator('[data-card-photos="rent"] .cc-photo-frame')).toHaveCount(0);
    await expect(page.locator('[data-card-photos="rent"] img.cc-photo-img')).toHaveAttribute('src', '/category-rent.jpg');

    // One category has a provider photo, so only that service card upgrades
    // to the live rotating photo; the rest keep their own stock photo.
    const repairs = page.locator('[data-service-category="Repairs & Installations"] .cc-photo-frame');
    await repairs.scrollIntoViewIfNeeded();
    await expect(repairs).toHaveAttribute('data-photo', PRO, { timeout: 10000 });
    await expect(page.locator('[data-service-category] .cc-photo-frame')).toHaveCount(1);
    await expect(page.locator('[data-service-category="Security"] .cc-photo-frame')).toHaveCount(0);
    await expect(page.locator('[data-service-category="Security"] img.cc-photo-img')).toHaveAttribute('src', '/category-security.jpg');
  });

  test('with no photos anywhere, the cards stay exactly as they were', async ({ page }) => {
    await page.route('**/api/platform/card-photos', route => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ listings: { buy: [], rent: [], stay: [], land: [] }, providers: [] }),
    }));
    const photosResponse = page.waitForResponse(r => r.url().includes('/api/platform/card-photos'));
    await page.goto('/');
    await scrollToCategories(page);
    await photosResponse;

    await expect(page.locator('#home .cc-photo-frame')).toHaveCount(0);
    await expect(page.locator('[data-card-photos="land"] img.cc-photo-img')).toHaveAttribute('src', '/category-land.jpg');
    await expect(page.locator('[data-service-category="Security"] img.cc-photo-img')).toHaveAttribute('src', '/category-security.jpg');
  });
});
