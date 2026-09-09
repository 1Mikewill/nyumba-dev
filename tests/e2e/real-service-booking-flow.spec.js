import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

// Regression coverage for the real service-booking flow: until now,
// "Book Now" on a provider card and the Services "My Bookings" tab were both
// pure client-side mocks with no backend behind them at all (no call to
// POST /api/services/market/bookings ever happened). This proves the real
// request -> provider confirm -> start -> complete lifecycle, plus a real
// STK push reaching Safaricom's sandbox for payment, all work end to end.

test.describe('real service booking lifecycle', () => {
  test('customer requests a service from a real provider, pays via a real STK push, and the provider can progress the job through completion', async ({ page, request }) => {
    test.setTimeout(90000);
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const stamp = Date.now();

    // Registering with role: 'provider' already auto-creates a service_providers
    // row (server/routes/auth.js) -- inserting a second one here would leave
    // this user owning two rows, and every "find my provider profile" lookup
    // (.first(), no orderBy) would then non-deterministically pick either one,
    // silently detaching a real booking from the provider dashboard that's
    // supposed to show it. Verification/availability aren't settable at
    // registration, so those still need a direct update on that same row.
    const providerName = `Real Flow Provider ${stamp}`;
    const providerReg = await request.post('/api/auth/register', {
      data: {
        name: providerName, email: `real_flow_provider_${stamp}@example.com`, password: 'Omari9!Falcon2', phone: '0700222333', role: 'provider',
        skills: ['plumbing'], hourly_rate: 1000, location: 'Nairobi',
      },
    }).then(r => r.json());
    await db('service_providers').where({ user_id: providerReg.user.id }).update({ verified: true, available: true });
    const { id: providerId } = await db('service_providers').where({ user_id: providerReg.user.id }).first();

    const customerReg = await request.post('/api/auth/register', {
      data: { name: 'Real Flow Customer', email: `real_flow_customer_${stamp}@example.com`, password: 'Omari9!Falcon2', phone: '0700222444', role: 'buyer' },
    }).then(r => r.json());

    // ── Customer: request the service via the real UI, not a direct API call ──
    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), customerReg.token);
    await page.goto('/services');
    await page.evaluate(() => window.setSvcTab('providers'));
    await page.waitForTimeout(600);
    await page.evaluate(name => window.filterProviders(name), providerName);
    await page.waitForTimeout(600);

    await expect(page.locator('#g-provs')).toContainText(providerName);
    await page.locator('#g-provs button:has-text("Book Now")').first().click();
    await expect(page.locator('#m-request-service')).toBeVisible();

    await page.fill('#svcrq-location', '123 Test Street, Nairobi');
    const scheduled = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 16);
    await page.fill('#svcrq-datetime', scheduled);
    await page.fill('#svcrq-description', 'Fix a leaking kitchen pipe');
    await page.locator('#svcrq-submit-btn').click();

    await expect(page.locator('#svcrq-result')).toBeVisible({ timeout: 10000 });
    await expect(page.locator('#svcrq-result-msg')).toContainText('Quoted: KES 2,000'); // 1000/hr * 2hrs default

    const booking = await db('service_bookings').where({ customer_id: customerReg.user.id, provider_id: providerId }).first();
    expect(booking).toBeTruthy();
    expect(Number(booking.quoted_amount)).toBe(2000);
    expect(booking.status).toBe('pending');

    // ── Pay via a real STK push against Safaricom's sandbox (test MSISDN --
    // never actually approved on a real phone, so this proves the request
    // round-trip works, not a completed payment). ──
    await page.fill('#svcrq-pay-phone', '254708374149');
    await page.locator('#svcrq-pay-block button:has-text("Pay")').click();
    await expect(page.locator('#m-stk')).toBeVisible();
    await expect(page.locator('#stk-waiting')).toBeVisible({ timeout: 20000 });

    const txn = await db('mpesa_transactions').where({ source_table: 'service_bookings', source_id: booking.id }).first();
    expect(txn).toBeTruthy();
    expect(txn.checkout_request_id).toBeTruthy();
    await page.locator('#stk-waiting button:has-text("Close")').click();

    // ── Provider: confirm, start, and complete the job via the real dashboard ──
    await page.evaluate(token => localStorage.setItem('omari_token', token), providerReg.token);
    await page.goto('/provider-dashboard');
    await page.waitForTimeout(1000);
    await expect(page.locator('#pd-jobs-list')).toContainText('Plumbing');

    page.once('dialog', d => d.accept('')); // pdConfirmBooking's quote prompt -- keep the existing quote
    await page.locator('#pd-jobs-list button:has-text("Confirm")').click();
    await page.waitForTimeout(800);
    await expect(page.locator('#pd-jobs-list')).toContainText('Confirmed');

    await page.locator('#pd-jobs-list button:has-text("Start Job")').click();
    await page.waitForTimeout(800);
    await expect(page.locator('#pd-jobs-list')).toContainText('In Progress');

    page.once('dialog', d => d.accept('')); // pdCompleteBooking's final-amount prompt -- keep the quote
    await page.locator('#pd-jobs-list button:has-text("Mark Complete")').click();
    await page.waitForTimeout(800);

    const finalBooking = await db('service_bookings').where({ id: booking.id }).first();
    expect(finalBooking.status).toBe('completed');
    const provider = await db('service_providers').where({ id: providerId }).first();
    expect(provider.jobs_completed).toBe(1);

    await db('service_bookings').where({ id: booking.id }).delete();
    await db('mpesa_transactions').where({ source_table: 'service_bookings', source_id: booking.id }).delete();
    await db('service_providers').where({ id: providerId }).delete();
    await db('users').whereIn('id', [providerReg.user.id, customerReg.user.id]).delete();
    await db.destroy();
  });
});
