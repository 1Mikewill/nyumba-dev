import 'dotenv/config';
import { test, expect } from '@playwright/test';

// The "Our Home Services" cards show and rotate photos of real verified
// providers in their category (src/js/home-card-photos.js, fed by GET
// /api/platform/card-photos). Images used here are files that already ship in
// public/, so they load without any external service.

const PRO_B = '/persona-landlord.jpg';
const PRO = '/persona-provider.jpg';

async function scrollToServices(page) {
  await page.locator('[data-service-category="Repairs & Installations"]').scrollIntoViewIfNeeded();
}

test.describe('home service cards show real provider photos', () => {
  test('with real data: a verified provider\'s photo reaches their card', async ({ page, request }) => {
    const stamp = `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
    const pro = await request.post('/api/auth/register', {
      data: { name: 'Card Photo Provider', email: `card_photo_pro_${stamp}@example.com`, password: 'Omari9!Falcon2', phone: '0700555777', role: 'provider', terms_accepted: true, skills: ['plumbing'], hourly_rate: 1500, location: 'Kilimani' },
    }).then(r => r.json());

    const knexModule = await import('knex');
    const db = knexModule.default({ client: 'pg', connection: process.env.DATABASE_URL });
    let providerRowId;
    try {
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
      await scrollToServices(page);
      const data = await (await photosResponse).json();
      const servicesFrame = page.locator('[data-service-category="Repairs & Installations"] .cc-photo-frame');
      await servicesFrame.scrollIntoViewIfNeeded();
      await expect(servicesFrame).toHaveAttribute('data-photo', /.+/, { timeout: 10000 });
      const allProviderPhotos = data.providers.flatMap(p => p.photos);
      expect(allProviderPhotos).toContain(PRO);
      expect(allProviderPhotos).toContain(await servicesFrame.getAttribute('data-photo'));
    } finally {
      if (providerRowId) await db('service_providers').where({ id: providerRowId }).del();
      await db('users').where({ id: pro.user.id }).update({ avatar_url: null });
      await db.destroy();
    }
  });

  test('photos rotate, categories without one keep their stock photo, and a broken photo is skipped', async ({ page }) => {
    await page.route('**/api/platform/card-photos', route => route.fulfill({
      json: { listings: { buy: [], rent: [], stay: [], land: [] }, providers: [{ skills: ['plumbing'], photos: [PRO, '/does-not-exist.jpg', PRO_B] }] },
    }));
    await page.goto('/');
    await scrollToServices(page);
    const repairs = page.locator('[data-service-category="Repairs & Installations"] .cc-photo-frame');
    await expect(repairs).toHaveAttribute('data-photo', /persona-(provider|landlord)\.jpg$/, { timeout: 10000 });
    const first = await repairs.getAttribute('data-photo');
    await expect(repairs).toHaveAttribute('data-photo', first === PRO ? PRO_B : PRO, { timeout: 15000 });
    await expect(page.locator('[data-service-category="Repairs & Installations"] .cc-photo-img.on')).toHaveCount(1);
    await expect(page.locator('[data-service-category="Repairs & Installations"] img[src="/category-repairs.jpg"]')).toHaveCount(0);
    await expect(page.locator('[data-service-category] .cc-photo-frame')).toHaveCount(1);
    await expect(page.locator('[data-service-category="Security"] img.cc-photo-img')).toHaveAttribute('src', '/category-security.jpg');

    // Map Search and Property Requests keep their own pictures of those pages.
    await expect(page.locator('#home .cc', { hasText: 'Map Search' }).locator('img')).toHaveAttribute('src', '/map-search-card.jpg');
    await expect(page.locator('#home .cc', { hasText: 'Property Requests' }).locator('img')).toHaveAttribute('src', '/property-requests-card.jpg');
  });

  test('with no photos anywhere, the cards stay exactly as they were', async ({ page }) => {
    await page.route('**/api/platform/card-photos', route => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ listings: { buy: [], rent: [], stay: [], land: [] }, providers: [] }),
    }));
    const photosResponse = page.waitForResponse(r => r.url().includes('/api/platform/card-photos'));
    await page.goto('/');
    await scrollToServices(page);
    await photosResponse;

    await expect(page.locator('#home .cc-photo-frame')).toHaveCount(0);
    await expect(page.locator('[data-service-category="Security"] img.cc-photo-img')).toHaveAttribute('src', '/category-security.jpg');
  });
});
