import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

// A stay's facilities, videos and deal used to vanish from its quick view
// after a trip to the home page: Recently Viewed reloaded there and replaced
// the stay with a copy that didn't carry them. They now stay put.
test('a stay keeps its facilities, videos and deal after going home and back', async ({ page, request }) => {
  test.setTimeout(90000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const stamp = Date.now();
  const reg = (name, role) => request.post('/api/auth/register', {
    data: { name, email: `extras_${role}_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700555444', ...(role === 'host' ? { role } : {}) },
  }).then(r => r.json());
  const host = await reg('Extras Host', 'host');
  const guest = await reg('Extras Guest', 'guest');
  const [{ id: propertyId }] = await db('properties').insert({ title: `Havana ${stamp}`, county: 'Kilifi', town: 'Watamu', agent_id: host.user.id, status: 'live' }).returning('id');
  const [{ id: stayId }] = await db('listings').insert({
    slug: `havana-${stamp}`, title: `Havana Beach Front ${stamp}`, type: 'stay', county: 'Kilifi', town: 'Watamu',
    price: 4500, nightly_rate: 4500, cleaning_fee: 0, property_id: propertyId, agent_id: host.user.id, status: 'live', verified: true,
  }).returning('id');
  await db('listing_facilities').insert({ property_id: propertyId, name: 'Boat Ride', price: 2000, rate_unit: 'per_session', status: 'live' });
  await db('listing_videos').insert({ listing_id: stayId, url: 'https://www.youtube.com/watch?v=abc123', platform: 'youtube' });
  const today = new Date().toISOString().slice(0, 10);
  const later = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
  await db('stay_deals').insert({ host_id: host.user.id, listing_id: stayId, name: 'December offer', starts_on: today, ends_on: later, discount_type: 'percent', percent_off: 20 });

  const checkQuickView = async () => {
    await page.evaluate(id => window.showRealListingQuickView(id), stayId);
    await expect(page.locator('#m-real-view')).toHaveClass(/op/);
    await expect(page.locator('#rv-facilities')).toContainText('Boat Ride');
    await expect(page.locator('#rv-videos')).toBeVisible();
    await expect(page.locator('#rv-deal')).toContainText('December offer');
    await page.locator('#m-real-view .mx').first().click();
  };

  try {
    await page.goto('/');
    await page.evaluate(t => localStorage.setItem('omari_token', t), guest.token);
    await page.goto('/stays');
    await page.waitForFunction(() => !!window.currentUser);
    await expect(page.locator(`#stays .pc[data-pid="building-${propertyId}"]`).first()).toBeVisible({ timeout: 15000 });
    await checkQuickView();
    // Opening it recorded a view; the home page reloads Recently Viewed.
    await expect.poll(async () => (await db('recently_viewed').where({ user_id: guest.user.id, listing_id: stayId })).length).toBe(1);
    await page.evaluate(() => window.SP('home'));
    await expect.poll(() => page.evaluate(id => (window.REAL_RECENTLY_VIEWED_CACHE || []).length >= 0 && !!window.REAL_PROPERTIES_CACHE[id], stayId)).toBe(true);
    await page.waitForTimeout(1500);
    await checkQuickView();

    // Saved Properties, the other list that used to strip them.
    await page.evaluate(id => fetch('/api/saved-properties', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + localStorage.getItem('omari_token') }, body: JSON.stringify({ listing_id: id }) }), stayId);
    await page.evaluate(() => window.SP('wishlist'));
    await page.waitForTimeout(1500);
    await checkQuickView();
  } finally {
    await db('recently_viewed').where({ user_id: guest.user.id }).delete();
    await db('saved_properties').where({ user_id: guest.user.id }).delete();
    await db('stay_deals').where({ listing_id: stayId }).delete();
    await db('listing_videos').where({ listing_id: stayId }).delete();
    await db('listing_facilities').where({ property_id: propertyId }).delete();
    await db('listings').where({ id: stayId }).delete();
    await db('properties').where({ id: propertyId }).delete();
    await db('users').whereIn('id', [host.user.id, guest.user.id]).delete();
    await db.destroy();
  }
});
