import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

// A shared /listing/<id> link opens that listing, and sharing it sends the
// listing's photos (at least two) along with the ad text. navigator.share is
// stubbed so the test can see exactly what the share sheet would get.

const PHOTOS = ['/persona-buyer.jpg', '/persona-host.jpg', '/category-stay.jpg'];

async function makeListing(db, agentId, fields) {
  const [{ id }] = await db('listings').insert({
    title: 'Share Test Flat', type: 'rent', county: 'Nairobi', town: 'Kilimani', price: 65000,
    status: 'live', agent_id: agentId, cover_photo: PHOTOS[0], photos: JSON.stringify(PHOTOS), ...fields,
  }).returning('id');
  return id;
}

test.describe('sharing a property sends its photos', () => {
  let db; let agent;
  test.beforeAll(async ({ request }) => {
    db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const stamp = Date.now();
    agent = await request.post('/api/auth/register', {
      data: { name: 'Share Agent', email: `share_agent_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700111555', role: 'agent' },
    }).then(r => r.json());
  });
  test.afterAll(async () => {
    await db('listings').where({ agent_id: agent.user.id }).delete();
    await db('users').where({ id: agent.user.id }).delete();
    await db.destroy();
  });

  test('a /listing/<id> link opens the listing, and WhatsApp gets 3 photos plus the listing link', async ({ page }) => {
    test.setTimeout(60000);
    const id = await makeListing(db, agent.user.id, { title: `Share Flat ${Date.now()}` });
    await page.addInitScript(() => {
      window.__shared = [];
      navigator.canShare = data => !!data && (!data.files || data.files.every(f => f instanceof File));
      navigator.share = async data => {
        window.__shared.push({ text: data.text, title: data.title, files: (data.files || []).map(f => ({ name: f.name, type: f.type, size: f.size })) });
      };
    });

    await page.goto(`/listing/${id}`);
    await expect(page.locator('#m-real-view')).toHaveClass(/op/);
    await expect(page.locator('#rv-title')).toContainText('Share Flat');

    await page.locator('#m-real-view button[onclick="rvOpenShare()"]').click();
    await expect(page.locator('#m-share')).toHaveClass(/op/);
    await expect(page.locator('#sh-photos .sh-photo')).toHaveCount(3);
    await expect(page.locator('#sh-photos')).toContainText('3 photos go with your share');
    await expect(page.locator('#sh-native-btn')).toBeVisible();
    await expect(page.locator('#sh-wa-sub')).toHaveText('Photos + details, via your share menu');
    await expect(page.locator('#sh-copy')).toHaveValue(new RegExp(`omariplatform\\.co\\.ke/listing/${id}`));

    await page.locator('button[onclick="shareToWhatsApp()"]').click();
    await expect.poll(() => page.evaluate(() => window.__shared.length)).toBe(1);
    const shared = await page.evaluate(() => window.__shared[0]);
    expect(shared.files.length).toBeGreaterThanOrEqual(2);
    expect(shared.files).toHaveLength(3);
    expect(shared.files.every(f => f.type.startsWith('image/') && f.size > 0)).toBe(true);
    expect(shared.text).toContain(`/listing/${id}`);
  });

  test('without file sharing, WhatsApp opens with the listing link and photos can be saved', async ({ page }) => {
    test.setTimeout(60000);
    const id = await makeListing(db, agent.user.id, { title: `Desktop Flat ${Date.now()}` });
    await page.addInitScript(() => {
      try { delete Navigator.prototype.share; delete Navigator.prototype.canShare; } catch (_) { /* not defined here */ }
      window.__opened = [];
      window.open = url => { window.__opened.push(String(url)); return null; };
    });
    await page.goto(`/listing/${id}`);
    await page.locator('#m-real-view button[onclick="rvOpenShare()"]').click();
    await expect(page.locator('#sh-native-btn')).toBeHidden();
    await expect(page.locator('#sh-save-photos')).toBeVisible();

    await page.locator('button[onclick="shareToWhatsApp()"]').click();
    const opened = await page.evaluate(() => window.__opened[0]);
    expect(decodeURIComponent(opened)).toContain(`omariplatform.co.ke/listing/${id}`);

    const downloads = [];
    page.on('download', d => downloads.push(d.suggestedFilename()));
    await page.locator('#sh-save-photos').click();
    await expect.poll(() => downloads.length, { timeout: 10000 }).toBe(3);
    expect(downloads[0]).toBe(`omari-listing-${id}-1.jpg`);
  });

  test('a stay\'s /stay/<slug>-<id> booking link opens the stay on the Stays page', async ({ page }) => {
    const id = await makeListing(db, agent.user.id, { title: 'Link Stay', type: 'stay', price: 5000, nightly_rate: 5000 });
    await page.goto(`/stay/link-stay-${id}`);
    await expect(page.locator('#m-real-view')).toHaveClass(/op/);
    await expect(page.locator('#rv-title')).toHaveText('Link Stay');
    await expect(page.locator('#stays')).toHaveClass(/\bact\b/);
  });

  test('a link to a listing that is gone lands on the home page', async ({ page }) => {
    await page.goto('/listing/987654321');
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator('#m-real-view')).not.toHaveClass(/op/);
  });
});
