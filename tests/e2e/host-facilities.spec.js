import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

// Facilities now belong to a property or standalone stay listing, never to
// a provider profile -- this replaces the old provider-registration-based
// flow entirely (see server/db.js's listing_facilities comment for why).
// Covers the host-side add/manage flow and the customer-side booking flow
// together, since the whole point of this rework is that a facility added
// here is what a guest sees and pays for when booking that exact stay.
test.describe('Host Dashboard — Facilities', () => {
  test('a host adds a facility to their property, it shows in the dashboard, and a guest sees and pays for it when booking', async ({ page, request }) => {
    test.setTimeout(60000);
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const email = `host_fac_test_${Date.now()}@example.com`;
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Facilities Host', email, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700555666', role: 'host' },
    }).then(r => r.json());

    const [{ id: propertyId }] = await db('properties').insert({
      title: `Sawela Resort ${Date.now()}`, county: 'Nakuru', town: 'Naivasha',
      agent_id: reg.user.id, status: 'live',
    }).returning('id');
    const [{ id: listingId }] = await db('listings').insert({
      slug: `sawela-room-${Date.now()}`, title: 'Garden Room', type: 'stay',
      county: 'Nakuru', town: 'Naivasha', price: 10000, nightly_rate: 10000, cleaning_fee: 0,
      property_id: propertyId, agent_id: reg.user.id, status: 'live',
    }).returning('id');

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/host-dashboard');
    await expect(page.locator('#host-dashboard')).toHaveClass(/act/, { timeout: 10000 });

    await page.locator('#host-portal .ldp-nav-label:has-text("Business")').click();
    await page.locator('#host-portal .ldp-nav-item:has-text("Facilities")').click();
    await expect(page.locator('#hd-facilities')).toHaveClass(/active/);

    // No facilities yet -- confirm the honest empty state.
    await expect(page.locator('#host-facilities-full')).toContainText('No facilities added yet', { timeout: 10000 });

    await page.locator('button:has-text("Add a Facility")').click();
    await expect(page.locator('#m-add-facility')).toHaveClass(/op/);
    // Exactly one eligible target (the property), so the dropdown is pre-filled.
    await expect(page.locator('#fac-target')).toHaveValue(`property:${propertyId}`);

    await page.locator('#m-add-facility button:has-text("+ Add Facility")').click();
    const card = page.locator('#fac-items > div').first();
    await card.locator('input[placeholder="e.g. Spa"]').fill('Spa');
    await card.locator('input[placeholder="e.g. 3500"]').fill('3500');
    await card.locator('select').selectOption('per_guest');
    await page.locator('#fac-submit-btn').click();

    await expect(page.locator('#m-add-facility')).not.toHaveClass(/op/, { timeout: 10000 });
    await expect(page.locator('#host-facilities-full')).toContainText('Spa', { timeout: 10000 });
    await expect(page.locator('#host-facilities-full')).toContainText('3,500');
    await expect(page.locator('#host-facilities-full')).toContainText('Visible');

    // ── Customer side: book the room, see the Spa as an add-on, select it ──
    const guestEmail = `fac_guest_${Date.now()}@example.com`;
    const guestReg = await request.post('/api/auth/register', {
      data: { name: 'Facilities Guest', email: guestEmail, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700777888' },
    }).then(r => r.json());
    await page.evaluate(token => localStorage.setItem('omari_token', token), guestReg.token);
    await page.goto('/');
    // OS_stay() reads the listing straight out of REAL_PROPERTIES_CACHE --
    // in normal page flow that's filled by whatever grid/search rendered the
    // listing's card, which this test never does. Seeding it directly is the
    // same pattern three-qa-fixes.spec.js already uses for the same reason.
    await page.evaluate(({ id, title, town, county, nightly_rate }) => {
      window.REAL_PROPERTIES_CACHE[id] = { id, type: 'stay', title, town, county, price: nightly_rate, nightly_rate, cleaning_fee: 0 };
      window.OS_stay(id);
    }, { id: listingId, title: 'Garden Room', town: 'Naivasha', county: 'Nakuru', nightly_rate: 10000 });
    await expect(page.locator('#m-book-stay')).toHaveClass(/op/);

    await expect(page.locator('#bks-facilities-wrap')).toBeVisible({ timeout: 10000 });
    await expect(page.locator('#bks-facilities-list')).toContainText('Spa');
    await page.fill('#bks-in', '2026-11-01');
    await page.fill('#bks-out', '2026-11-02');
    await page.fill('#bks-guests', '2');
    await page.locator('#bks-facilities-list input[type=checkbox]').check();

    // 10000 (1 night) + 7000 (Spa, 2 guests × 3500) = 17000, + the 4% guest
    // service fee (680) = 17680.
    await expect(page.locator('#bks-fac-row')).toBeVisible();
    await expect(page.locator('#bks-fac')).toContainText('7,000');
    await expect(page.locator('#bks-sf-label')).toHaveText('Service fee (4%)');
    await expect(page.locator('#bks-tot')).toContainText('17,680');

    const booking = await db('bookings').where({ listing_id: listingId }).first();
    expect(booking).toBeFalsy(); // not yet submitted -- confirms this was all live client-side math

    await db('listing_facilities').where({ property_id: propertyId }).delete();
    await db('listings').where({ id: listingId }).delete();
    await db('properties').where({ id: propertyId }).delete();
    await db('users').where({ id: reg.user.id }).delete();
    await db('users').where({ id: guestReg.user.id }).delete();
    await db.destroy();
  });

  // OMARI REVIEWER finding (Low, confirmed): nothing stopped a slower,
  // earlier fetch from overwriting a faster, later one -- open the booking
  // modal for stay A, switch to stay B before A's request resolves, and A's
  // facilities would render under B, showing the guest an add-on the server
  // would silently drop at submit time. Mirrors the same proven pattern
  // tests/e2e/service-tracking-bugs.spec.js already uses for an equivalent
  // race in live tracking.
  test('switching to a different stay before a slow facilities fetch resolves never shows the wrong stay\'s facilities', async ({ page, request }) => {
    test.setTimeout(30000);
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const stamp = Date.now();
    const email = `host_race_test_${stamp}@example.com`;
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Race Host', email, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700999222', role: 'host' },
    }).then(r => r.json());

    const [{ id: listingAId }] = await db('listings').insert({
      slug: `race-stay-a-${stamp}`, title: `Race Stay A ${stamp}`, type: 'stay', county: 'Nakuru', town: 'Naivasha',
      price: 9000, nightly_rate: 9000, cleaning_fee: 0, agent_id: reg.user.id, status: 'live',
    }).returning('id');
    const [{ id: listingBId }] = await db('listings').insert({
      slug: `race-stay-b-${stamp}`, title: `Race Stay B ${stamp}`, type: 'stay', county: 'Nakuru', town: 'Naivasha',
      price: 7000, nightly_rate: 7000, cleaning_fee: 0, agent_id: reg.user.id, status: 'live',
    }).returning('id');
    await db('listing_facilities').insert([
      { listing_id: listingAId, name: `Facility A ${stamp}`, price: 1000, rate_unit: 'per_booking', status: 'live' },
      { listing_id: listingBId, name: `Facility B ${stamp}`, price: 2000, rate_unit: 'per_booking', status: 'live' },
    ]);

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    // A second navigation so the app boots with the token already in
    // localStorage and window.currentUser actually gets populated --
    // OS_stay() silently no-ops without it (same pattern the earlier guest
    // flow in this file, and three-qa-fixes.spec.js, already use).
    await page.goto('/');

    // Stay A's own facilities fetch is artificially slow -- long enough to
    // still be in flight once Stay B's (fast, unintercepted) has already
    // rendered.
    await page.route(`**/api/facilities/for-listing/${listingAId}`, async route => {
      await new Promise(r => setTimeout(r, 2000));
      await route.continue();
    });

    await page.evaluate(({ aId, aTitle, bId, bTitle }) => {
      window.REAL_PROPERTIES_CACHE[aId] = { id: aId, type: 'stay', title: aTitle, town: 'Naivasha', county: 'Nakuru', price: 9000, nightly_rate: 9000, cleaning_fee: 0 };
      window.REAL_PROPERTIES_CACHE[bId] = { id: bId, type: 'stay', title: bTitle, town: 'Naivasha', county: 'Nakuru', price: 7000, nightly_rate: 7000, cleaning_fee: 0 };
      window.OS_stay(aId);
    }, { aId: listingAId, aTitle: `Race Stay A ${stamp}`, bId: listingBId, bTitle: `Race Stay B ${stamp}` });
    await page.waitForTimeout(200); // let A's (slow) request actually start before switching
    await page.evaluate(id => { window.OS_stay(id); }, listingBId);

    await expect(page.locator('#bks-facilities-list')).toContainText(`Facility B ${stamp}`, { timeout: 5000 });
    await expect(page.locator('#bks-facilities-list')).not.toContainText(`Facility A ${stamp}`);

    // Wait past A's artificial delay -- its stale response has landed by now.
    await page.waitForTimeout(2500);
    await expect(page.locator('#bks-facilities-list')).not.toContainText(`Facility A ${stamp}`);
    await expect(page.locator('#bks-facilities-list')).toContainText(`Facility B ${stamp}`);

    await db('listing_facilities').whereIn('listing_id', [listingAId, listingBId]).delete();
    await db('listings').whereIn('id', [listingAId, listingBId]).delete();
    await db('users').where({ id: reg.user.id }).delete();
    await db.destroy();
  });
});
