import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

// Regression coverage for WI-25: four real, pre-existing bugs found during a
// code review of src/js/services-marketplace.js, none of which had any
// automated coverage before this file. Each test below targets exactly one
// bug's observable failure mode, verified against the actual fix rather than
// just re-describing it.

test.describe('Emergency booking surge pricing', () => {
  test('the emergency surcharge flag actually survives to the real booking, not just the toast', async ({ page, request }) => {
    test.setTimeout(60000);
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const stamp = Date.now();

    // openEmergencyBooking() used to set the pending-emergency flag, then its
    // very next line (setSvcTab('providers')) unconditionally cleared that
    // same flag as part of its own unrelated "leaving this tab resets it"
    // logic -- so the emergency checkbox was never actually pre-checked, and
    // submitServiceRequest() read `emergency: false` regardless of how the
    // booking was started.
    const providerName = `Emergency Flow Provider ${stamp}`;
    const providerReg = await request.post('/api/auth/register', {
      data: {
        name: providerName, email: `emergency_flow_provider_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700222555', role: 'provider',
        skills: ['plumbing'], hourly_rate: 1000, location: 'Nairobi',
      },
    }).then(r => r.json());
    await db('service_providers').where({ user_id: providerReg.user.id }).update({ verified: true, available: true });

    const customerReg = await request.post('/api/auth/register', {
      data: { name: 'Emergency Flow Customer', email: `emergency_flow_customer_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700222666', role: 'buyer' },
    }).then(r => r.json());

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), customerReg.token);
    await page.goto('/services');
    await page.waitForFunction(() => !!window.currentUser);

    // The real entry point (the four Emergency-tab category buttons) -- not
    // a shortcut around it.
    await page.evaluate(() => window.openEmergencyBooking('plumbing'));
    // openEmergencyBooking() filters by skill only -- the dev/CI database can
    // genuinely have other real, verified plumbing providers in it, and
    // .first() below needs to mean this test's own provider specifically,
    // not whichever one happens to sort first (same lesson as the earlier
    // Map Search test fix this session).
    await page.evaluate(name => window.filterProviders(name), providerName);

    await expect(page.locator('#g-provs')).toContainText(providerName, { timeout: 10000 });
    await page.locator('#g-provs button:has-text("Book Now")').first().click();
    await expect(page.locator('#m-request-service')).toBeVisible();

    // The actual regression: this checkbox must already be checked, not
    // something the customer has to notice and tick themselves.
    await expect(page.locator('#svcrq-emergency')).toBeChecked();

    await page.fill('#svcrq-location', '123 Test Street, Nairobi');
    const scheduled = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 16);
    await page.fill('#svcrq-datetime', scheduled);
    await page.fill('#svcrq-description', 'Burst pipe, water everywhere');
    await page.locator('#svcrq-submit-btn').click();

    await expect(page.locator('#svcrq-result')).toBeVisible({ timeout: 10000 });
    // WI-46 removed the auto-computed quoted_amount (and its 1.5x emergency
    // surge) for an open booking like this one -- the real cost is only ever
    // set later, by the provider's own quote. The emergency flag's survival
    // to the server is still the real thing worth proving here, just checked
    // directly against the booking row instead of through a computed price.
    // Since 2026-12-19 there's no deposit either: the provider sends a range
    // and the 30% is added to the price both sides agree.
    await expect(page.locator('#svcrq-result-msg')).toContainText('cost range');

    const booking = await db('service_bookings').where({ customer_id: customerReg.user.id }).orderBy('id', 'desc').first();
    expect(booking.emergency).toBe(true);

    await db('service_bookings').where({ id: booking.id }).delete();
    await db('service_providers').where({ user_id: providerReg.user.id }).delete();
    await db('users').whereIn('id', [providerReg.user.id, customerReg.user.id]).delete();
    await db.destroy();
  });
});

test.describe('Live tracking map state across sessions', () => {
  test('a second tracking session gets its own provider marker, and an equator (latitude 0) job site still renders', async ({ page, request }) => {
    // This test verifies real google.maps.Marker/Map object identity (the
    // actual bug was stale Marker objects outliving their map instance) --
    // unlike Map Search's own tests, that can't be faked by seeding data,
    // it needs the real Maps JS script loaded. CI's ci.yml deliberately
    // never sets VITE_GOOGLE_MAPS_KEY, so window.google.maps never becomes
    // available there; skip rather than fail on an environment gap that
    // isn't a real regression. Runs for real wherever a key is configured
    // (local dev, and if CI ever gets one).
    test.skip(!process.env.VITE_GOOGLE_MAPS_KEY, 'No VITE_GOOGLE_MAPS_KEY configured in this environment -- real Maps JS objects are required for this check, not fakeable.');
    test.setTimeout(30000);
    const email = `track_state_${Date.now()}@example.com`;
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Track State Test', email, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700222777' },
    }).then(r => r.json());

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/services');
    // Maps now loads lazily (maps-loader.js), on demand -- visiting /services
    // alone no longer pulls it in. This test calls window.initTrackMap()
    // directly below, bypassing openTracking() (which would otherwise trigger
    // the load itself), so it has to ask for the load explicitly here instead.
    // The base Maps JavaScript API (Map/Marker) -- unlike Geocoding/Places --
    // doesn't need billing enabled, so this is safe to wait on for real here
    // (see this repo's own notes on the Map Search billing split).
    await page.evaluate(() => window.ensureGoogleMapsLoaded());
    await page.waitForFunction(() => typeof window.google !== 'undefined' && !!window.google.maps, { timeout: 15000 });

    // Session 1: a job site sitting exactly on the equator (a real coordinate
    // in Kenya). The old `booking.pickup_lat && booking.pickup_lng` check
    // treated 0 as falsy and silently skipped creating a pickup marker at all.
    await page.evaluate(() => window.initTrackMap({
      id: 9001, status: 'confirmed', pickup_lat: 0, pickup_lng: 36.82, location: null,
      provider: { current_lat: -1.29, current_lng: 36.80 },
    }));
    const state1 = await page.evaluate(() => window.getTrackMapState());
    expect(state1.hasMap).toBe(true);
    expect(state1.pickupMarkerPos).toBeTruthy();
    expect(state1.pickupMarkerPos.lat).toBeCloseTo(0, 5);
    expect(state1.pickupMarkerPos.lng).toBeCloseTo(36.82, 2);
    expect(state1.providerMarkerPos.lat).toBeCloseTo(-1.29, 2);
    expect(state1.providerMarkerOnCurrentMap).toBe(true);

    // Session 2: tracking a completely different booking, far away (Mombasa).
    // closeTracking() never resets the map/marker state, so the old bug left
    // _trackProviderMarker pointing at session 1's marker -- attached to the
    // map instance just replaced below, so it never visibly moved here.
    await page.evaluate(() => window.initTrackMap({
      id: 9002, status: 'confirmed', pickup_lat: -4.05, pickup_lng: 39.66, location: null,
      provider: { current_lat: -4.04, current_lng: 39.67 },
    }));
    const state2 = await page.evaluate(() => window.getTrackMapState());
    expect(state2.providerMarkerPos.lat).toBeCloseTo(-4.04, 2);
    expect(state2.providerMarkerPos.lng).toBeCloseTo(39.67, 2);
    // The actual regression: a stale marker object would still report a
    // position (setPosition() still "works" on it), but would be attached to
    // the destroyed first map, not this one.
    expect(state2.providerMarkerOnCurrentMap).toBe(true);
  });
});

test.describe('Switching tracked bookings mid-request', () => {
  test('a slow response for a booking you stopped tracking cannot overwrite the one you switched to', async ({ page, request }) => {
    test.setTimeout(30000);
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const stamp = Date.now();

    const providerAReg = await request.post('/api/auth/register', {
      data: { name: `Race Provider Alpha ${stamp}`, email: `race_provider_a_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700222888', role: 'provider', skills: ['plumbing'], hourly_rate: 1000, location: 'Nairobi' },
    }).then(r => r.json());
    const providerBReg = await request.post('/api/auth/register', {
      data: { name: `Race Provider Beta ${stamp}`, email: `race_provider_b_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700222999', role: 'provider', skills: ['plumbing'], hourly_rate: 1000, location: 'Nairobi' },
    }).then(r => r.json());
    await db('service_providers').whereIn('user_id', [providerAReg.user.id, providerBReg.user.id]).update({ verified: true, available: true });
    const providerA = await db('service_providers').where({ user_id: providerAReg.user.id }).first();
    const providerB = await db('service_providers').where({ user_id: providerBReg.user.id }).first();

    const customerReg = await request.post('/api/auth/register', {
      data: { name: 'Race Customer', email: `race_customer_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700223000', role: 'buyer' },
    }).then(r => r.json());

    const [bookingA] = await db('service_bookings').insert({
      reference: 'RACE-A-' + stamp, customer_id: customerReg.user.id, provider_id: providerA.id, service_category: 'plumbing',
      description: 'Booking A', location: 'Nairobi', scheduled_at: new Date(), estimated_hours: 2,
      quoted_amount: 2000, status: 'confirmed',
    }).returning('id');
    const [bookingB] = await db('service_bookings').insert({
      reference: 'RACE-B-' + stamp, customer_id: customerReg.user.id, provider_id: providerB.id, service_category: 'plumbing',
      description: 'Booking B', location: 'Nairobi', scheduled_at: new Date(), estimated_hours: 2,
      quoted_amount: 2000, status: 'confirmed',
    }).returning('id');
    const bookingAId = bookingA.id, bookingBId = bookingB.id;

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), customerReg.token);
    await page.goto('/services');
    await page.waitForFunction(() => !!window.currentUser);

    // Booking A's response is held open by a gate the test controls directly,
    // not a guessed wall-clock delay -- the old `setTimeout(2500)` version
    // was flaky under system load (this machine's test suite has repeatedly
    // run slow enough to throw off fixed-duration assumptions), since it was
    // really a race between real elapsed time and whatever the test guessed.
    // Holding A open until B has *provably* rendered, then releasing it,
    // makes the ordering a fact instead of a bet: B is guaranteed to have
    // rendered before A's stale response is even allowed to land.
    let releaseA;
    const gateA = new Promise(resolve => { releaseA = resolve; });
    await page.route('**/api/services/market/bookings/' + bookingAId, async route => {
      await gateA;
      await route.continue();
    });

    await page.evaluate(id => { window.openTracking(id); }, bookingAId);
    await page.evaluate(id => { window.openTracking(id); }, bookingBId);

    await expect(page.locator('#track-provider-card')).toContainText(`Race Provider Beta ${stamp}`, { timeout: 5000 });

    // B is confirmed rendered -- only now let A's held-open response through.
    // Before the fix, openTracking() applied whichever response arrived
    // last, regardless of which booking the customer had actually switched
    // to -- silently showing them the wrong provider. expect()'s own polling
    // absorbs however long A's now-released response actually takes to
    // land, so there's no second guessed duration here either.
    releaseA();
    await expect(page.locator('#track-provider-card')).toContainText(`Race Provider Beta ${stamp}`);
    await expect(page.locator('#track-provider-card')).not.toContainText(`Race Provider Alpha ${stamp}`);
    const state = await page.evaluate(() => window.getTrackMapState());
    expect(state.trackingBookingId).toBe(bookingBId);

    await db('service_bookings').whereIn('id', [bookingAId, bookingBId]).delete();
    await db('service_providers').whereIn('user_id', [providerAReg.user.id, providerBReg.user.id]).delete();
    await db('users').whereIn('id', [providerAReg.user.id, providerBReg.user.id, customerReg.user.id]).delete();
    await db.destroy();
  });
});
