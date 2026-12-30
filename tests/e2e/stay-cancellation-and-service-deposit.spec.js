import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';
import { ALL_ADMIN_PERMISSIONS } from '../../shared/permissions.js';

// What each side sees when a stay is cancelled, and a service request that
// carries a commitment deposit (shared/stay-cancellation.js,
// shared/service-deposit.js).

test('stay cancellation and the commitment deposit read correctly to everyone involved', async ({ page, request }) => {
  test.setTimeout(120000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const stamp = Date.now();
  const cleanup = [];
  const shot = name => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : null);
  try {
    const reg = async (role, n) => {
      const r = await request.post('/api/auth/register', {
        data: { name: `Cancel ${role} ${stamp}`, email: `cancel_${role}_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '07' + String(stamp + n).slice(-8), role },
      }).then(x => x.json());
      if (!r.user) throw new Error(`register ${role} failed: ${JSON.stringify(r)}`);
      cleanup.push(r.user.id);
      return r;
    };
    const [guest, host, providerUser] = [await reg('buyer', 1), await reg('host', 2), await reg('provider', 3)];
    const [{ id: listingId }] = await db('listings').insert({
      title: `Cancel Lakeview ${stamp}`, type: 'stay', county: 'Nakuru', town: 'Nakuru', price: 5000, nightly_rate: 5000, status: 'live', agent_id: host.user.id,
    }).returning('id');
    const day = n => new Date(Date.now() + n * 86400000);
    const money = { total_amount: 10400, subtotal_amount: 10000, service_fee_amount: 400, commission_amount: 400, commission_rate: 0.04, upfront_amount: 10400, balance_amount: 0, balance_status: 'none' };
    const stay = (tag, a, extra = {}) => ({ reference: `${tag}-${stamp}`, user_id: guest.user.id, listing_id: listingId, type: 'stay', status: 'confirmed', payment_status: 'paid', check_in: day(a), check_out: day(a + 2), ...money, ...extra });
    await db('bookings').insert([
      stay('HALF', 5), stay('HOST', 40),
      stay('GONE', 80, { status: 'cancelled', payment_status: 'unpaid', cancelled_by: 'expired' }),
    ]);
    let provider = await db('service_providers').where({ user_id: providerUser.user.id }).first();
    if (!provider) [provider] = await db('service_providers').insert({ user_id: providerUser.user.id, name: 'Deposit Plumber', phone: '0712345678', skills: JSON.stringify(['plumbing']) }).returning('*');
    const svc = (tag, extra) => ({ reference: `${tag}-${stamp}`, customer_id: guest.user.id, provider_id: provider.id, service_category: 'plumbing', location: 'Kilimani', range_min: 1500, range_max: 3000, deposit_amount: 200, deposit_terms: 'commitment', ...extra });
    await db('service_bookings').insert([
      svc('DUE', { description: 'Tap one', status: 'deposit_due', scheduled_at: day(3) }),
      svc('PAID', { description: 'Tap two', status: 'accepted', payment_status: 'paid', scheduled_at: day(-1) }),
    ]);

    const signIn = async who => {
      await page.goto('/');
      await page.evaluate(token => localStorage.setItem('omari_token', token), who.token);
      await page.goto('/');
      await page.waitForFunction(() => !!window.currentUser);
    };

    await signIn(guest);
    await page.evaluate(() => window.SP('bookings'));
    const list = page.locator('#bk-list');
    await expect(list).toContainText(`GONE-${stamp}`, { timeout: 15000 });
    await expect(list.locator('.bkc', { hasText: `GONE-${stamp}` })).toContainText('Expired');
    const due = list.locator('.svc-booking-card', { hasText: 'Tap one' });
    await expect(due).toContainText('It comes off the price');
    await expect(due.getByRole('button', { name: 'Pay KES 200 deposit' })).toBeVisible();
    await expect(list.locator('.svc-booking-card', { hasText: 'Tap two' }).getByRole('button', { name: /didn.t come/ })).toBeVisible();
    await due.scrollIntoViewIfNeeded(); await shot('guest-service');

    await list.locator('.bkc', { hasText: `HALF-${stamp}` }).getByRole('button', { name: 'Cancel' }).click();
    await expect(page.locator('#cx-refund')).toContainText('You paid KES 10,400 and will get KES 5,000 back');
    await shot('guest-cancel');
    await page.getByRole('button', { name: 'Keep Booking' }).click();

    await page.evaluate(id => {
      window.REAL_PROPERTIES_CACHE = window.REAL_PROPERTIES_CACHE || {};
      window.REAL_PROPERTIES_CACHE[id] = { id, title: 'Lakeview', type: 'stay', town: 'Nakuru', county: 'Nakuru', price: 5000, nightly_rate: 5000 };
      window.OS_stay(id);
    }, listingId);
    await expect(page.locator('#bks-cancel-policy')).toContainText('Pay within 30 minutes');
    await page.locator('#bks-submit-btn').scrollIntoViewIfNeeded(); await shot('guest-book');

    await signIn(host);
    await page.goto('/host-dashboard');
    await expect(page.locator('#host-dashboard')).toHaveClass(/act/, { timeout: 10000 });
    await page.locator('#host-portal .ldp-nav-label:has-text("Business")').click();
    await page.locator('#host-portal .ldp-nav-item:has-text("Bookings")').click();
    const hostRow = page.locator('#host-bookings-full tr').filter({ has: page.locator('.hd-cancel-booking') }).first();
    await expect(hostRow).toBeVisible({ timeout: 15000 });
    await shot('host-bookings');
    const hostBooking = await db('bookings').where({ reference: `HOST-${stamp}` }).first();
    page.once('dialog', d => d.accept('Burst pipe in the house'));
    await page.locator(`#host-bookings-full tr[data-booking-id="${hostBooking.id}"] .hd-cancel-booking`).click();
    await expect(page.locator(`#host-bookings-full tr[data-booking-id="${hostBooking.id}"]`)).toContainText('Cancelled', { timeout: 10000 });
    expect((await db('bookings').where({ id: hostBooking.id }).first()).cancelled_by).toBe('host');

    await db('users').where({ id: host.user.id }).update({ role: 'admin', admin_permissions: JSON.stringify(ALL_ADMIN_PERMISSIONS) });
    await db('bookings').where({ id: hostBooking.id }).update({ refund_amount: 10400 });
    const login = await request.post('/api/auth/login', { data: { email: `cancel_host_${stamp}@example.com`, password: 'Omari9!Falcon2' } }).then(r => r.json());
    await signIn(login);
    await page.goto('/admin-dashboard');
    await page.waitForFunction(() => typeof window.adminSetSection === 'function' && document.querySelector('#ad-section-bookings'));
    await page.evaluate(() => window.adminSetSection('bookings', document.querySelector('[onclick*="adminSetSection(\'bookings\'"]')));
    await page.evaluate(s => window.adminBookingsSearch(s), String(stamp));
    const admin = page.locator('#ad-bookings');
    await expect(admin).toContainText('Refund due: KES 10,400', { timeout: 15000 });
    await expect(admin.getByRole('button', { name: 'Record refund sent' })).toHaveCount(1);
    await shot('admin-bookings');

    await signIn(providerUser);
    await page.goto('/provider-dashboard');
    await expect(page.locator('body')).toContainText("Waiting on the client's deposit", { timeout: 15000 });
    await expect(page.locator('body')).toContainText('collect that much less from them');
    await shot('provider');
  } finally {
    await db('service_bookings').whereIn('customer_id', cleanup).delete();
    await db('bookings').whereIn('user_id', cleanup).delete();
    await db('listings').whereIn('agent_id', cleanup).delete();
    await db.destroy();
  }
});
