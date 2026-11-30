import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

// WI-42: a host previously had no way to see who booked (only a monthly
// aggregate count) and no notification when a booking happened. Covers the
// real end-to-end flow: a guest books a host's stay listing through the real
// API, and the host sees it both in the new Bookings tab and via a real bell
// notification on the Host Dashboard's own topbar (mirroring the Landlord
// Portal's already-tested bell).
test.describe('Host Dashboard — Bookings and notifications', () => {
  test('a real stay booking shows up in the Bookings tab and rings the bell', async ({ page, request }) => {
    test.setTimeout(60000);
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const stamp = Date.now();

    const hostReg = await request.post('/api/auth/register', {
      data: { name: 'Booking Notify Host', email: `host_bk_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700666777', role: 'host' },
    }).then(r => r.json());

    const [{ id: listingId }] = await db('listings').insert({
      slug: `host-bk-e2e-${stamp}`, title: 'E2E Bookable Studio', type: 'stay',
      county: 'Nairobi', town: 'Kilimani', price: 6000, nightly_rate: 6000,
      agent_id: hostReg.user.id, status: 'live',
    }).returning('id');

    const guestReg = await request.post('/api/auth/register', {
      data: { name: 'Booking Notify Guest', email: `guest_bk_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700666778' },
    }).then(r => r.json());

    // The real booking flow, through the API the frontend itself calls --
    // not a direct DB insert, so this proves the real POST /api/bookings ->
    // notifyUser() path end to end, not just that a row can exist.
    const bookRes = await request.post('/api/bookings', {
      headers: { Authorization: `Bearer ${guestReg.token}` },
      data: { listing_id: listingId, type: 'stay', check_in: '2026-12-01', check_out: '2026-12-03', guests: 2 },
    });
    expect(bookRes.ok()).toBe(true);

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), hostReg.token);
    await page.goto('/host-dashboard');
    await expect(page.locator('#host-dashboard')).toHaveClass(/act/, { timeout: 10000 });

    // The bell: a real unread notification from the real booking above.
    await expect(page.locator('#hd-notif-dot')).toBeVisible({ timeout: 10000 });
    await page.locator('#hd-notif-btn').click();
    await expect(page.locator('#hd-notif-panel')).toHaveClass(/open/);
    await expect(page.locator('#hd-notif-list')).toContainText('E2E Bookable Studio', { timeout: 10000 });
    await expect(page.locator('#hd-notif-count')).toHaveText('1');

    // The Bookings tab itself.
    await page.locator('#host-portal .ldp-nav-label:has-text("Business")').click();
    await page.locator('#host-portal .ldp-nav-item:has-text("Bookings")').click();
    await expect(page.locator('#hd-bookings')).toHaveClass(/active/);
    await expect(page.locator('#host-bookings-full')).toContainText('Booking Notify Guest', { timeout: 10000 });
    await expect(page.locator('#host-bookings-full')).toContainText('E2E Bookable Studio');
    await expect(page.locator('#host-bookings-full')).toContainText('Pending Payment');

    // The preference checkbox: defaults on, and actually persists when toggled.
    const pref = page.locator('#hd-pref-new_booking_received');
    await expect(pref).toBeChecked({ timeout: 10000 });
    const preferenceSave = page.waitForResponse(response =>
      response.url().includes('/api/stays/ext/host-dashboard/notification-preferences')
      && response.request().method() === 'PUT',
    );
    await pref.uncheck();
    const saveResponse = await preferenceSave;
    expect(saveResponse.ok()).toBe(true);
    const prefRow = await db('notification_preferences').where({ user_id: hostReg.user.id }).first();
    expect(prefRow.new_booking_received).toBe(false);

    await db('bookings').where({ listing_id: listingId }).delete();
    await db('listings').where({ id: listingId }).delete();
    await db('notifications').where({ user_id: hostReg.user.id }).delete();
    await db('notification_preferences').where({ user_id: hostReg.user.id }).delete();
    await db('users').whereIn('id', [hostReg.user.id, guestReg.user.id]).delete();
    await db.destroy();
  });
});
