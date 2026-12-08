import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

// A facility a host adds (Spa, Pool...) used to show only inside the booking
// modal's add-on list. It now shows on the stay's card on the Stays page and
// in its quick view, with its price.
test('a host\'s facilities show on the stay card and in the quick view', async ({ page, request }) => {
  test.setTimeout(60000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const stamp = Date.now();
  const reg = await request.post('/api/auth/register', {
    data: { name: 'Facility Card Host', email: `fac_card_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700555444', role: 'host' },
  }).then(r => r.json());
  const [{ id: propertyId }] = await db('properties').insert({
    title: `Lake Lodge ${stamp}`, county: 'Nakuru', town: 'Naivasha', agent_id: reg.user.id, status: 'live',
  }).returning('id');
  const [{ id: listingId }] = await db('listings').insert({
    slug: `lake-room-${stamp}`, title: `Lake Room ${stamp}`, type: 'stay', county: 'Nakuru', town: 'Naivasha',
    price: 8000, nightly_rate: 8000, cleaning_fee: 0, property_id: propertyId, agent_id: reg.user.id, status: 'live',
  }).returning('id');
  const [{ id: cabinId }] = await db('listings').insert({
    slug: `cabin-${stamp}`, title: `Lone Cabin ${stamp}`, type: 'stay', county: 'Nakuru', town: 'Naivasha',
    price: 6000, nightly_rate: 6000, cleaning_fee: 0, agent_id: reg.user.id, status: 'live',
  }).returning('id');
  await db('listing_facilities').insert([
    { property_id: propertyId, name: 'Spa', price: 3500, rate_unit: 'per_guest', status: 'live' },
    { property_id: propertyId, name: 'Boat Ride', price: 2000, rate_unit: 'per_session', status: 'live' },
    { property_id: propertyId, name: 'Hidden Sauna', price: 1000, rate_unit: 'per_booking', status: 'hidden' },
    { listing_id: cabinId, name: 'Bonfire', price: 500, rate_unit: 'per_booking', status: 'live' },
  ]);

  try {
    // A stay under a property shows as the building's card on the Stays
    // page; a standalone stay as its own card. Both carry the line.
    await page.goto('/stays');
    const card = page.locator(`#stays .pc[data-pid="building-${propertyId}"]`).first();
    await expect(card).toBeVisible({ timeout: 15000 });
    await expect(card.locator('.pfac')).toHaveText('✨ Spa · Boat Ride');

    await card.click();
    await expect(page.locator('#m-building-view')).toHaveClass(/op/);
    await expect(page.locator('#bv-unit-types')).toContainText('KES 3,500 per guest');
    await page.locator('#m-building-view .mx').first().click();

    await page.evaluate(id => window.showRealListingQuickView(id), listingId);
    await expect(page.locator('#m-real-view')).toHaveClass(/op/);
    const facs = page.locator('#rv-facilities');
    await expect(facs).toBeVisible();
    await expect(facs).toContainText('Spa');
    await expect(facs).toContainText('KES 3,500 per guest');
    await expect(facs).toContainText('KES 2,000 per session');
    await expect(facs).not.toContainText('Hidden Sauna');

    await page.locator('#m-real-view .mx').first().click();
    await expect(page.locator(`#stays .pc[data-pid="${cabinId}"] .pfac`).first()).toHaveText('✨ Bonfire');
  } finally {
    await db('listing_facilities').where({ property_id: propertyId }).orWhere({ listing_id: cabinId }).delete();
    await db('listings').whereIn('id', [listingId, cabinId]).delete();
    await db('properties').where({ id: propertyId }).delete();
    await db('users').where({ id: reg.user.id }).delete();
    await db.destroy();
  }
});
