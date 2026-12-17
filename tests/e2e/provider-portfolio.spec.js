import 'dotenv/config';
import { test, expect } from '@playwright/test';

// A provider's work portfolio: they add links to videos of their work from
// the dashboard's Portfolio view, and customers open their photos and videos
// from the "See my work" button on the provider card. Photo uploads go
// through Cloudinary moderation, which isn't reachable from a test run, so
// the photo here is seeded directly (a file that already ships in public/);
// upload handling itself is covered by tests/provider-portfolio.test.js.

async function withDb(fn) {
  const knexModule = await import('knex');
  const db = knexModule.default({ client: 'pg', connection: process.env.DATABASE_URL });
  try { return await fn(db); } finally { await db.destroy(); }
}

function stamp() { return `${Date.now()}_${Math.floor(Math.random() * 1e6)}`; }

async function verifiedProvider(request, name) {
  const s = stamp();
  const reg = await request.post('/api/auth/register', {
    data: { name, email: `pf_pro_${s}@example.com`, password: 'Omari9!Falcon2', phone: '0700123987', role: 'provider', terms_accepted: true, skills: ['plumbing'], hourly_rate: 1500, location: 'Nairobi' },
  }).then(r => r.json());
  const providerId = await withDb(async db => {
    const row = await db('service_providers').where({ user_id: reg.user.id }).first();
    await db('service_providers').where({ id: row.id }).update({ verified: true, available: true });
    return row.id;
  });
  return { ...reg, providerId };
}

test.describe('provider work portfolio', () => {
  test('a provider adds a video link in the dashboard, and customers open their work from the card', async ({ page, browser, request }) => {
    const name = `Portfolio Pro ${stamp()}`;
    const pro = await verifiedProvider(request, name);
    await withDb(db => db('provider_portfolio').insert({
      provider_id: pro.providerId, kind: 'photo', url: '/persona-provider.jpg', caption: 'Kitchen sink replacement',
    }));

    // The provider adds a TikTok link from their dashboard.
    await page.goto('/');
    await page.evaluate(t => localStorage.setItem('omari_token', t), pro.token);
    await page.goto('/provider-dashboard');
    await expect(page.locator('#provider-dashboard')).toHaveClass(/act/, { timeout: 10000 });
    await page.evaluate(() => window.pdNav(null, 'pd-portfolio'));
    await expect(page.locator('#pd-pf-photo-count')).toHaveText('1 of 12', { timeout: 10000 });
    await page.locator('#pd-pf-video-url').fill('https://www.tiktok.com/@portfoliopro/video/7300000000000000001');
    await page.locator('#pd-pf-video-caption').fill('Bathroom retiling, start to finish');
    await page.locator('#pd-pf-video-consent').check();
    await page.locator('#pd-pf-video-add').click();
    await expect(page.locator('#pd-pf-videos .pd-pf-video')).toHaveCount(1);
    await expect(page.locator('#pd-pf-video-count')).toHaveText('1 of 6');

    // A link to anywhere else is refused.
    await page.locator('#pd-pf-video-url').fill('https://example.com/my-video');
    await page.locator('#pd-pf-video-consent').check();
    await page.locator('#pd-pf-video-add').click();
    await expect(page.locator('#toast')).toContainText('TikTok, YouTube or Instagram');
    await expect(page.locator('#pd-pf-videos .pd-pf-video')).toHaveCount(1);

    // A customer, in a separate session, opens the work from the card.
    const customer = await browser.newPage();
    await customer.goto('/services');
    await customer.evaluate(() => window.setSvcTab('providers'));
    await customer.locator('#prov-search').fill(name);
    const card = customer.locator('#g-provs > div').filter({ hasText: name });
    await expect(card).toBeVisible({ timeout: 10000 });
    const workButton = card.getByRole('button', { name: /See my work/ });
    await expect(workButton).toContainText('1 photo · 1 video');
    await workButton.click();

    const gallery = customer.locator('#m-portfolio');
    await expect(gallery).toHaveClass(/op/);
    await expect(gallery.locator('.mt')).toHaveText(`${name}'s work`);
    await expect(gallery.locator('.pf-main')).toHaveAttribute('src', '/persona-provider.jpg');
    await expect(gallery.locator('.pf-caption')).toHaveText('Kitchen sink replacement');
    const video = gallery.locator('a.pf-video');
    await expect(video).toHaveAttribute('href', 'https://www.tiktok.com/@portfoliopro/video/7300000000000000001');
    await expect(video).toHaveAttribute('target', '_blank');
    await expect(video).toContainText('Watch on TikTok');
    await expect(video).toContainText('Bathroom retiling, start to finish');

    await customer.close();
    await withDb(db => db('provider_portfolio').where({ provider_id: pro.providerId }).del());
  });

  test('a provider with nothing in their portfolio shows no See my work button', async ({ page, request }) => {
    const name = `Empty Portfolio ${stamp()}`;
    await verifiedProvider(request, name);
    await page.goto('/services');
    await page.evaluate(() => window.setSvcTab('providers'));
    await page.locator('#prov-search').fill(name);
    const card = page.locator('#g-provs > div').filter({ hasText: name });
    await expect(card).toBeVisible({ timeout: 10000 });
    await expect(card.getByRole('button', { name: /See my work/ })).toHaveCount(0);
  });
});
