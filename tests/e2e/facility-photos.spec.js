import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

// Facility photos were saved but shown nowhere. A guest now sees them in the
// stay's quick view, the building view and the booking form's add-ons; the
// host sees them in their Facilities list, can add more, and is told plainly
// when an upload or a facility fails.
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82]);

async function makeHostStay(request, db, label) {
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const reg = await request.post('/api/auth/register', {
    data: { name: `${label} Host`, email: `fac_photo_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700555444', role: 'host' },
  }).then(r => r.json());
  const [{ id: propertyId }] = await db('properties').insert({
    title: `${label} Lodge ${stamp}`, county: 'Nakuru', town: 'Naivasha', agent_id: reg.user.id, status: 'live',
  }).returning('id');
  const [{ id: listingId }] = await db('listings').insert({
    slug: `fac-photo-room-${stamp}`, title: `${label} Room ${stamp}`, type: 'stay', county: 'Nakuru', town: 'Naivasha',
    price: 8000, nightly_rate: 8000, cleaning_fee: 0, property_id: propertyId, agent_id: reg.user.id, status: 'live',
  }).returning('id');
  const cleanup = async (extraUserIds = []) => {
    await db('listing_facilities').where({ property_id: propertyId }).delete();
    await db('listings').where({ id: listingId }).delete();
    await db('properties').where({ id: propertyId }).delete();
    await db('users').whereIn('id', [reg.user.id, ...extraUserIds]).delete();
  };
  return { reg, propertyId, listingId, cleanup };
}

async function signIn(page, token, path = '/') {
  await page.goto('/');
  await page.evaluate(t => localStorage.setItem('omari_token', t), token);
  await page.goto(path);
}

test('a guest sees facility photos and can open them full size', async ({ page, request }) => {
  test.setTimeout(60000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const { propertyId, listingId, cleanup } = await makeHostStay(request, db, 'Photo');
  await db('listing_facilities').insert([
    { property_id: propertyId, name: 'Spa', price: 3500, rate_unit: 'per_guest', status: 'live', photos: JSON.stringify(['/category-buy.jpg', '/category-land.jpg']), cover_photo: '/category-buy.jpg' },
    { property_id: propertyId, name: 'Boat Ride', price: 2000, rate_unit: 'per_session', status: 'live' },
  ]);
  let guestId = null;

  try {
    await page.goto('/stays');
    const card = page.locator(`#stays .pc[data-pid="building-${propertyId}"]`).first();
    await expect(card).toBeVisible({ timeout: 15000 });

    // Building view: the Spa's thumbnail sits beside it; Boat Ride has none.
    await card.click();
    await expect(page.locator('#m-building-view')).toHaveClass(/op/);
    await expect(page.locator('#bv-unit-types .fac-thumb')).toHaveCount(1);
    await page.locator('#m-building-view .mx').first().click();

    // Quick view: tapping the thumbnail opens both photos in the gallery.
    await page.evaluate(id => window.showRealListingQuickView(id), listingId);
    await expect(page.locator('#m-real-view')).toHaveClass(/op/);
    const thumb = page.locator('#rv-facilities .fac-thumb');
    await expect(thumb).toHaveCount(1);
    await expect(thumb.locator('.fac-thumb-n')).toHaveText('2');
    await thumb.click();
    await expect(page.locator('#m-real-gallery')).toHaveClass(/op/);
    await expect(page.locator('#rg-title')).toHaveText('Spa');
    await expect(page.locator('#rg-main-wrapper img')).toHaveCount(2);
    await page.locator('#m-real-gallery .mx').click();
    await page.locator('#m-real-view .mx').first().click();

    // Booking form: the thumbnail opens the photos without ticking the add-on.
    const guest = await request.post('/api/auth/register', {
      data: { name: 'Photo Guest', email: `fac_photo_guest_${Date.now()}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700777888' },
    }).then(r => r.json());
    guestId = guest.user.id;
    await signIn(page, guest.token);
    await page.waitForFunction(() => !!window.currentUser);
    await page.evaluate(id => {
      window.REAL_PROPERTIES_CACHE[id] = { id, type: 'stay', title: 'Photo Room', town: 'Naivasha', county: 'Nakuru', price: 8000, nightly_rate: 8000, cleaning_fee: 0 };
      window.OS_stay(id);
    }, listingId);
    await expect(page.locator('#bks-facilities-wrap')).toBeVisible({ timeout: 10000 });
    await page.locator('#bks-facilities-list .fac-thumb').click();
    await expect(page.locator('#m-real-gallery')).toHaveClass(/op/);
    await page.locator('#m-real-gallery .mx').click();
    await expect(page.locator('#bks-facilities-list input[type="checkbox"]').first()).not.toBeChecked();
  } finally {
    await cleanup(guestId ? [guestId] : []);
    await db.destroy();
  }
});

test('a guest is told when a stay\'s add-ons could not load', async ({ page, request }) => {
  test.setTimeout(60000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const { listingId, cleanup } = await makeHostStay(request, db, 'Offline');
  const guest = await request.post('/api/auth/register', {
    data: { name: 'Offline Guest', email: `fac_off_guest_${Date.now()}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700777889' },
  }).then(r => r.json());
  try {
    await page.route('**/api/facilities/for-listing/**', route => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"boom"}' }));
    await signIn(page, guest.token);
    await page.waitForFunction(() => !!window.currentUser);
    await page.evaluate(id => {
      window.REAL_PROPERTIES_CACHE[id] = { id, type: 'stay', title: 'Offline Room', town: 'Naivasha', county: 'Nakuru', price: 8000, nightly_rate: 8000, cleaning_fee: 0 };
      window.OS_stay(id);
    }, listingId);
    await expect(page.locator('#bks-facilities-list')).toContainText('We couldn\'t load this stay\'s extra facilities', { timeout: 10000 });
  } finally {
    await cleanup([guest.user.id]);
    await db.destroy();
  }
});

test('a host sees facility photos, adds more, and is told when anything fails', async ({ page, request }) => {
  test.setTimeout(90000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const { reg, propertyId, cleanup } = await makeHostStay(request, db, 'Manage');
  const [{ id: spaId }] = await db('listing_facilities').insert({ property_id: propertyId, name: 'Spa', price: 3500, rate_unit: 'per_guest', status: 'live' }).returning('id');
  await db('listing_facilities').insert({ property_id: propertyId, name: 'Pool', price: 1000, rate_unit: 'per_booking', status: 'live', photos: JSON.stringify(['/category-land.jpg']), cover_photo: '/category-land.jpg' });

  try {
    await signIn(page, reg.token, '/host-dashboard');
    await expect(page.locator('#host-dashboard')).toHaveClass(/act/, { timeout: 10000 });
    await page.locator('#host-portal .ldp-nav-label:has-text("Business")').click();
    await page.locator('#host-portal .ldp-nav-item:has-text("Facilities")').click();
    const list = page.locator('#host-facilities-full');
    const spaRow = list.locator('tr', { hasText: 'Spa' });
    const poolRow = list.locator('tr', { hasText: 'Pool' });
    await expect(poolRow.locator('.fac-thumb img')).toBeVisible({ timeout: 10000 });
    await expect(poolRow).toContainText('1 photo');
    await expect(spaRow).toContainText('No photos yet');
    await expect(spaRow.locator('.fac-thumb-empty')).toBeVisible();

    // A file that isn't an image: the server's reason shows, not silence.
    let chooser = page.waitForEvent('filechooser');
    await spaRow.locator('.ldp-card-act:has-text("Add photos")').click();
    await (await chooser).setFiles({ name: 'menu.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('%PDF-1.4 not an image') });
    await expect(page.locator('#toast')).toHaveText('Every file must be a JPG, PNG or WebP image.', { timeout: 10000 });

    // The photo store is down: the host is told to try again.
    await page.route(`**/api/facilities/${spaId}/photos`, route => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'The photos could not be saved right now. Please try again in a moment.' }) }));
    chooser = page.waitForEvent('filechooser');
    await spaRow.locator('.fac-thumb-empty').click();
    await (await chooser).setFiles({ name: 'spa.png', mimeType: 'image/png', buffer: PNG });
    await expect(page.locator('#toast')).toHaveText('The photos could not be saved right now. Please try again in a moment.', { timeout: 10000 });
    await page.unroute(`**/api/facilities/${spaId}/photos`);

    // No connection at all.
    await page.route(`**/api/facilities/${spaId}/photos`, route => route.abort());
    chooser = page.waitForEvent('filechooser');
    await spaRow.locator('.fac-thumb-empty').click();
    await (await chooser).setFiles({ name: 'spa.png', mimeType: 'image/png', buffer: PNG });
    await expect(page.locator('#toast')).toHaveText('The photos could not be uploaded. Check your connection and try again.', { timeout: 10000 });
    await page.unroute(`**/api/facilities/${spaId}/photos`);

    // Add a Facility with one bad price: the good one is added, the bad one
    // stays in the form with the reason, and the form stays open.
    await page.locator('button:has-text("Add a Facility")').click();
    await expect(page.locator('#m-add-facility')).toHaveClass(/op/);
    await page.locator('#m-add-facility button:has-text("+ Add Facility")').click();
    await page.locator('#m-add-facility button:has-text("+ Add Facility")').click();
    const cards = page.locator('#fac-items > div');
    await cards.nth(0).locator('input[placeholder="e.g. Spa"]').fill('Gym');
    await cards.nth(0).locator('input[placeholder="e.g. 3500"]').fill('1500');
    await cards.nth(1).locator('input[placeholder="e.g. Spa"]').fill('Jet Ski');
    await cards.nth(1).locator('input[placeholder="e.g. 3500"]').fill('20000000');
    await page.locator('#fac-submit-btn').click();
    await expect(page.locator('#fac-form-error')).toHaveText('Not added: Jet Ski (price must not exceed 10000000). The other facility was added.', { timeout: 10000 });
    await expect(page.locator('#m-add-facility')).toHaveClass(/op/);
    await expect(cards).toHaveCount(1);
    await expect(cards.nth(0).locator('input[placeholder="e.g. Spa"]')).toHaveValue('Jet Ski');
    await expect(list).toContainText('Gym');

    // Fixed and resent: the form closes. Its photo upload fails, and the
    // toast names the facility and says where to retry.
    await page.route('**/api/facilities/*/photos', route => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'The photos could not be saved right now. Please try again in a moment.' }) }));
    await cards.nth(0).locator('input[placeholder="e.g. 3500"]').fill('5000');
    await cards.nth(0).locator('input[type="file"]').setInputFiles({ name: 'jetski.png', mimeType: 'image/png', buffer: PNG });
    await page.locator('#fac-submit-btn').click();
    await expect(page.locator('#m-add-facility')).not.toHaveClass(/op/, { timeout: 10000 });
    await expect(page.locator('#toast')).toContainText('Photos for Jet Ski (The photos could not be saved right now. Please try again in a moment.) did not upload. Use "Add photos" on that facility to try again.');
    await expect(list).toContainText('Jet Ski');

    // Reopened: the earlier error is gone.
    await page.locator('button:has-text("Add a Facility")').click();
    await expect(page.locator('#fac-form-error')).toBeHidden();
  } finally {
    await cleanup();
    await db.destroy();
  }
});
