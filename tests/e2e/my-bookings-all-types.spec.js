import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

// My Bookings lists every kind of booking the signed-in user has made, in one
// place: BnB/stay bookings, rentals and property viewings, and service jobs.
// It never shows anyone else's.

test('My Bookings shows stays, property viewings and service jobs, and only the user\'s own', async ({ page, request }) => {
  test.setTimeout(60000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const stamp = Date.now();
  const cleanup = [];
  try {
    const reg = async (role, phone, tag) => {
      const r = await request.post('/api/auth/register', {
        data: { name: `Bookings ${role} ${stamp}`, email: `my_bookings_${tag}_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone, role },
      }).then(x => x.json());
      if (!r.user) throw new Error(`register ${role} failed: ${JSON.stringify(r)}`);
      cleanup.push(r.user.id);
      return r;
    };
    const phone = n => '07' + String(stamp + n).slice(-8);
    const customer = await reg('buyer', phone(1), 'customer');
    const other = await reg('buyer', phone(2), 'other');
    const host = await reg('agent', phone(3), 'host');

    const [{ id: stayId }] = await db('listings').insert({
      title: `Nakuru Lakeview BnB ${stamp}`, type: 'stay', county: 'Nakuru', town: 'Nakuru', price: 5000, nightly_rate: 5000,
      status: 'live', agent_id: host.user.id,
    }).returning('id');
    const [{ id: buyId }] = await db('listings').insert({
      title: `Karen Villa ${stamp}`, type: 'buy', county: 'Nairobi', town: 'Karen', price: 45000000, status: 'live', agent_id: host.user.id,
    }).returning('id');

    const day = n => new Date(Date.now() + n * 86400000);
    await db('bookings').insert([
      { reference: `STAY-${stamp}`, user_id: customer.user.id, listing_id: stayId, type: 'stay', status: 'confirmed', check_in: day(5), check_out: day(7), total_amount: 10800, payment_status: 'paid' },
      { reference: `VIEW-${stamp}`, user_id: customer.user.id, listing_id: buyId, type: 'buy', status: 'pending', check_in: day(3), notes: 'Saturday morning' },
      { reference: `OTHER-${stamp}`, user_id: other.user.id, listing_id: stayId, type: 'stay', status: 'confirmed', check_in: day(9), check_out: day(10), total_amount: 5400 },
    ]);
    await db('service_bookings').insert({
      reference: `SVC-${stamp}`, customer_id: customer.user.id, service_category: 'plumbing',
      description: 'Leaking kitchen tap', location: 'Kilimani, Nairobi', scheduled_at: day(2), status: 'range_sent',
      range_min: 1500, range_max: 3000,
    });

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), customer.token);
    await page.goto('/');
    await page.waitForFunction(() => !!window.currentUser);
    await page.evaluate(() => window.SP('bookings'));

    const list = page.locator('#bk-list');
    await expect(list).toContainText(`STAY-${stamp}`, { timeout: 10000 });
    await expect(list).toContainText('BnB / Stay');
    await expect(list).toContainText(`VIEW-${stamp}`);
    await expect(list).toContainText('Property Viewing');
    await expect(list).toContainText('Leaking kitchen tap');
    await expect(list).toContainText('Service');
    await expect(list).not.toContainText(`OTHER-${stamp}`);
    await expect(list.locator('button.fc', { hasText: 'All (3)' })).toBeVisible();

    // The filters narrow the list to one kind.
    await list.locator('button.fc', { hasText: 'Services' }).click();
    await expect(list).toContainText('Leaking kitchen tap');
    await expect(list).not.toContainText(`STAY-${stamp}`);
    await expect(list.locator('button:has-text("Accept range")')).toBeVisible();
    await expect(list.locator('button:has-text("Pay Deposit")')).toHaveCount(0);
    await list.locator('button.fc', { hasText: 'BnBs & Stays' }).click();
    await expect(list).toContainText(`STAY-${stamp}`);
    await expect(list).not.toContainText(`VIEW-${stamp}`);
    await list.locator('button.fc', { hasText: 'Properties' }).click();
    await expect(list).toContainText(`VIEW-${stamp}`);
    await expect(list).not.toContainText('Leaking kitchen tap');
  } finally {
    await db('service_bookings').whereIn('customer_id', cleanup).delete();
    await db('bookings').whereIn('user_id', cleanup).delete();
    await db('listings').whereIn('agent_id', cleanup).delete();
    await db('users').whereIn('id', cleanup).delete();
    await db.destroy();
  }
});
