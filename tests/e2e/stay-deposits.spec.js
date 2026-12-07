import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

// A host can let guests book a stay with a deposit and pay the rest at
// check-in. Covers the host's setting, what the guest sees while booking,
// the balance on the guest's Bookings page and dashboard, and the host
// marking a balance paid in person. The M-Pesa prompt itself can't run here
// (no Safaricom in tests), so the deposit is marked paid directly; the
// payment and ledger side is covered by tests/stay-deposits-and-fees.test.js.

function ymdPlus(days) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const [y, m, d] = today.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

async function setup(request, db, stamp) {
  const host = await request.post('/api/auth/register', {
    data: { name: 'Deposit Host', email: `dep_host_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700666777', role: 'host' },
  }).then(r => r.json());
  const guest = await request.post('/api/auth/register', {
    data: { name: 'Deposit Guest', email: `dep_guest_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700666778' },
  }).then(r => r.json());
  // 3 nights at 5,000 + 1,000 cleaning = 16,000; + 4% guest fee = 16,640.
  const [{ id: listingId }] = await db('listings').insert({
    slug: `dep-e2e-${stamp}`, title: `Deposit Cottage ${stamp}`, type: 'stay', county: 'Nakuru', town: 'Naivasha',
    price: 5000, nightly_rate: 5000, cleaning_fee: 1000, agent_id: host.user.id, status: 'live',
  }).returning('id');
  return { host, guest, listingId };
}

async function cleanup(db, { host, guest, listingId }) {
  await db('bookings').where({ listing_id: listingId }).delete();
  await db('listings').where({ id: listingId }).delete();
  await db('notifications').whereIn('user_id', [host.user.id, guest.user.id]).delete();
  await db('host_booking_settings').where({ host_id: host.user.id }).delete();
  await db('users').whereIn('id', [host.user.id, guest.user.id]).delete();
}

async function openHostView(page, group, item) {
  await page.locator(`#host-portal .ldp-nav-label:has-text("${group}")`).click();
  await page.locator(`#host-portal .ldp-nav-item:has-text("${item}")`).click();
}

test.describe('stay deposits', () => {
  test('a host chooses a 30% deposit and the guest sees the split while booking', async ({ page, browser, request }) => {
    test.setTimeout(60000);
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const ctx = await setup(request, db, Date.now());
    try {
      await page.goto('/');
      await page.evaluate(t => localStorage.setItem('omari_token', t), ctx.host.token);
      await page.goto('/host-dashboard');
      await expect(page.locator('#host-dashboard')).toHaveClass(/act/, { timeout: 10000 });
      await openHostView(page, 'Finance', 'Payments & Deposits');
      await expect(page.locator('#hd-payments')).toHaveClass(/active/);
      await expect(page.locator('.hd-dep-opt[data-pct="100"]')).toHaveAttribute('aria-checked', 'true', { timeout: 10000 });
      await expect(page.locator('#hd-payments')).toContainText('Our advice');
      await expect(page.locator('#hd-payments')).toContainText('guests pay just those fees to book');
      await expect(page.locator('#hd-bal-available')).toHaveText('KES 0');

      await page.locator('.hd-dep-opt[data-pct="30"]').click();
      await expect(page.locator('#hd-dep-msg')).toHaveText('Guests pay 30% when they book and the rest by check-in.');
      await expect(page.locator('.hd-dep-opt[data-pct="30"]')).toHaveAttribute('aria-checked', 'true');
      await expect.poll(async () => (await db('host_booking_settings').where({ host_id: ctx.host.user.id }).first())?.deposit_percent).toBe(30);

      // It sticks across a reload.
      await page.reload();
      await expect(page.locator('#host-dashboard')).toHaveClass(/act/, { timeout: 10000 });
      await openHostView(page, 'Finance', 'Payments & Deposits');
      await expect(page.locator('.hd-dep-opt[data-pct="30"]')).toHaveAttribute('aria-checked', 'true', { timeout: 10000 });

      // The guest's booking modal.
      const guestPage = await browser.newPage();
      await guestPage.goto('/');
      await guestPage.evaluate(t => localStorage.setItem('omari_token', t), ctx.guest.token);
      await guestPage.goto('/');
      await guestPage.waitForFunction(() => !!window.currentUser, null, { timeout: 10000 });
      await guestPage.evaluate(({ id, title }) => {
        window.REAL_PROPERTIES_CACHE[id] = { id, type: 'stay', title, town: 'Naivasha', county: 'Nakuru', price: 5000, nightly_rate: 5000, cleaning_fee: 1000 };
        window.OS_stay(id);
      }, { id: ctx.listingId, title: 'Deposit Cottage' });
      await expect(guestPage.locator('#m-book-stay')).toHaveClass(/\bop\b/);
      await guestPage.fill('#bks-in', ymdPlus(30));
      await guestPage.fill('#bks-out', ymdPlus(33));
      await expect(guestPage.locator('#bks-sf-label')).toHaveText('Service fee (4%)');
      await expect(guestPage.locator('#bks-sf')).toHaveText('KES 640');
      await expect(guestPage.locator('#bks-tot')).toHaveText('KES 16,640');
      await expect(guestPage.locator('#bks-dep-box')).toBeVisible({ timeout: 10000 });
      await expect(guestPage.locator('#bks-dep-label')).toHaveText('Pay now (30% deposit)');
      await expect(guestPage.locator('#bks-dep')).toHaveText('KES 4,992');
      await expect(guestPage.locator('#bks-bal')).toHaveText('KES 11,648');
      await expect(guestPage.locator('#bks-tot-label')).toHaveText('Total');
      await expect(guestPage.locator('#bks-submit-btn')).toHaveText('Pay KES 4,992 Deposit with M-Pesa');

      // A stay starting today still takes the host's deposit (the old rule
      // forcing full payment within 7 days of check-in is gone).
      await guestPage.fill('#bks-in', ymdPlus(0));
      await guestPage.fill('#bks-out', ymdPlus(3));
      await expect(guestPage.locator('#bks-dep-box')).toBeVisible();
      await expect(guestPage.locator('#bks-dep-label')).toHaveText('Pay now (30% deposit)');
      await expect(guestPage.locator('#bks-submit-btn')).toHaveText('Pay KES 4,992 Deposit with M-Pesa');

      // The host goes to 0%: the guest pays just OMARI's booking fee now.
      await page.locator('.hd-dep-opt[data-pct="0"]').click();
      await expect(page.locator('#hd-dep-msg')).toHaveText('Guests pay only OMARI\'s booking fee (about 8% of the total) when they book. Everything you earn is due at check-in.');
      await expect.poll(async () => (await db('host_booking_settings').where({ host_id: ctx.host.user.id }).first())?.deposit_percent).toBe(0);
      await guestPage.locator('#m-book-stay .mx').first().click();
      await guestPage.evaluate(id => window.OS_stay(id), ctx.listingId);
      await guestPage.fill('#bks-in', ymdPlus(30));
      await guestPage.fill('#bks-out', ymdPlus(33));
      await expect(guestPage.locator('#bks-dep-label')).toHaveText('Pay now (booking fee)', { timeout: 10000 });
      await expect(guestPage.locator('#bks-dep')).toHaveText('KES 1,280');
      await expect(guestPage.locator('#bks-bal')).toHaveText('KES 15,360');
      await expect(guestPage.locator('#bks-submit-btn')).toHaveText('Pay KES 1,280 Booking Fee with M-Pesa');
      await guestPage.close();

      // Any other whole percentage, typed in.
      await page.fill('#hd-dep-custom-input', '40');
      await page.locator('#hd-payments .hd-dep-custom button:has-text("Save")').click();
      await expect(page.locator('#hd-dep-msg')).toHaveText('Guests pay 40% when they book and the rest by check-in.');
      await expect.poll(async () => (await db('host_booking_settings').where({ host_id: ctx.host.user.id }).first())?.deposit_percent).toBe(40);
      await expect(page.locator('#hd-dep-options .hd-dep-opt.on')).toHaveCount(0);
      await page.fill('#hd-dep-custom-input', '120');
      await page.locator('#hd-payments .hd-dep-custom button:has-text("Save")').click();
      await expect(page.locator('#toast')).toHaveText('Enter a whole number from 0 to 100');
      // It sticks across a reload, shown in the box.
      await page.reload();
      await expect(page.locator('#host-dashboard')).toHaveClass(/act/, { timeout: 10000 });
      await openHostView(page, 'Finance', 'Payments & Deposits');
      await expect(page.locator('#hd-dep-custom-input')).toHaveValue('40', { timeout: 10000 });
    } finally {
      await cleanup(db, ctx);
      await db.destroy();
    }
  });

  test('the guest sees the balance due, and the host marks it received in person', async ({ page, browser, request }) => {
    test.setTimeout(60000);
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const ctx = await setup(request, db, Date.now());
    try {
      const put = await request.put('/api/stays/ext/host-dashboard/booking-settings', {
        headers: { Authorization: `Bearer ${ctx.host.token}` }, data: { deposit_percent: 30 },
      });
      expect(put.ok()).toBe(true);
      const book = await request.post('/api/bookings', {
        headers: { Authorization: `Bearer ${ctx.guest.token}` },
        data: { listing_id: ctx.listingId, type: 'stay', check_in: ymdPlus(30), check_out: ymdPlus(33), guests: 2 },
      });
      expect(book.ok()).toBe(true);
      const created = await book.json();
      expect(created).toMatchObject({ upfront_amount: 4992, balance_amount: 11648, deposit_percent: 30 });
      // Stands in for the deposit's M-Pesa payment.
      await db('bookings').where({ id: created.id }).update({ payment_status: 'paid', status: 'confirmed' });

      // The guest's Bookings page.
      const guestPage = await browser.newPage();
      await guestPage.goto('/');
      await guestPage.evaluate(t => localStorage.setItem('omari_token', t), ctx.guest.token);
      await guestPage.goto('/bookings');
      const card = guestPage.locator('#bk-list .bkc').filter({ hasText: created.reference });
      await expect(card).toBeVisible({ timeout: 10000 });
      await expect(card).toContainText('Deposit Paid');
      await expect(card).toContainText('KES 4,992');
      await expect(card).toContainText('Balance Due at Check-in');
      await expect(card).toContainText('KES 11,648');
      await expect(card.getByRole('button', { name: 'Pay Balance via M-Pesa' })).toBeVisible();

      // And their dashboard.
      await guestPage.goto('/user-dashboard');
      await expect(guestPage.locator(`[data-pay-balance="${created.id}"]`)).toBeVisible({ timeout: 10000 });
      await expect(guestPage.locator('#user-dashboard')).toContainText('Balance due');

      // The host's Bookings view.
      await page.goto('/');
      await page.evaluate(t => localStorage.setItem('omari_token', t), ctx.host.token);
      await page.goto('/host-dashboard');
      await expect(page.locator('#host-dashboard')).toHaveClass(/act/, { timeout: 10000 });
      await openHostView(page, 'Business', 'Bookings');
      const row = page.locator(`#host-bookings-full tr[data-booking-id="${created.id}"]`);
      await expect(row).toContainText('Deposit Paid', { timeout: 10000 });
      await expect(row).toContainText('Deposit paid KES 4,992');
      await expect(row).toContainText('KES 11,648 due at check-in');
      await expect(row).toContainText('You earn KES 15,360');

      page.once('dialog', dialog => dialog.accept());
      await row.getByRole('button', { name: 'Mark balance received' }).click();
      await expect(row).toContainText('Paid in Full', { timeout: 10000 });
      await expect(row).toContainText('Balance paid to you');
      await expect(row.getByRole('button', { name: 'Mark balance received' })).toHaveCount(0);
      expect((await db('bookings').where({ id: created.id }).first()).balance_status).toBe('paid_to_host');

      // The guest is no longer asked for it.
      await guestPage.goto('/bookings');
      const after = guestPage.locator('#bk-list .bkc').filter({ hasText: created.reference });
      await expect(after).toContainText('Paid to your host', { timeout: 10000 });
      await expect(after.getByRole('button', { name: 'Pay Balance via M-Pesa' })).toHaveCount(0);
      await guestPage.close();
    } finally {
      await cleanup(db, ctx);
      await db.destroy();
    }
  });
});
