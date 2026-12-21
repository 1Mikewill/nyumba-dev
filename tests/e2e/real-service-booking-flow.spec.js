import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

// Regression coverage for the real service-booking flow. Originally proved
// "Book Now" -> auto-quoted price -> pay -> provider confirms/starts/
// completes all worked end to end against the real backend. WI-46 replaced
// the auto-quoted-price step with a deposit/quote/dual-confirm flow for an
// open request (no fixed catalog item). On 2026-12-19 the deposit went too:
// request -> provider sends a cost range -> customer accepts -> provider
// gets directions, visits -> both enter the agreed price -> provider starts
// -> both sides mark done -> customer leaves a public review. The client
// pays the provider directly, so no M-Pesa step.

test.describe('real service booking lifecycle', () => {
  test('customer requests a service, accepts a cost range, both agree the price, and the job completes with a public review', async ({ page, request }) => {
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
        name: providerName, email: `real_flow_provider_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700222333', role: 'provider',
        skills: ['plumbing'], hourly_rate: 1000, location: 'Nairobi',
      },
    }).then(r => r.json());
    await db('service_providers').where({ user_id: providerReg.user.id }).update({ verified: true, available: true });
    const { id: providerId } = await db('service_providers').where({ user_id: providerReg.user.id }).first();

    const customerReg = await request.post('/api/auth/register', {
      data: { name: 'Real Flow Customer', email: `real_flow_customer_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700222444', role: 'buyer' },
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
    await expect(page.locator('#svcrq-result-msg')).toContainText('cost range');
    await expect(page.locator('#svcrq-result')).not.toContainText('M-Pesa');

    const booking = await db('service_bookings').where({ customer_id: customerReg.user.id, provider_id: providerId }).first();
    expect(booking).toBeTruthy();
    expect(booking.quoted_amount).toBeNull();
    expect(booking.deposit_amount).toBeNull();
    expect(booking.status).toBe('pending');

    // Answers prompts in order (the range takes three: min, max, note).
    const answers = [];
    page.on('dialog', d => d.type() === 'prompt' || d.type() === 'confirm' ? d.accept(answers.shift() ?? '') : d.dismiss());

    // ── Provider: send a cost range before seeing the job ──
    await page.evaluate(token => localStorage.setItem('omari_token', token), providerReg.token);
    await page.goto('/provider-dashboard');
    await page.waitForTimeout(1000);
    await expect(page.locator('#pd-jobs-list')).toContainText('Plumbing');
    answers.push('3000', '6000', 'Depends on the pipe');
    await page.locator('#pd-jobs-list button:has-text("Send cost range")').click();
    await expect(page.locator('#pd-jobs-list')).toContainText('Waiting on the client');
    let current = await db('service_bookings').where({ id: booking.id }).first();
    expect(current.status).toBe('range_sent');
    expect(Number(current.range_min)).toBe(3000);
    expect(Number(current.range_max)).toBe(6000);

    // ── Customer: accept the range from My Bookings ──
    await page.evaluate(token => localStorage.setItem('omari_token', token), customerReg.token);
    await page.goto('/services');
    await page.evaluate(() => window.setSvcTab('mybookings'));
    await expect(page.locator('#svc-panel-mybookings')).toContainText('KES 3,000 to KES 6,000');
    await expect(page.locator('#svc-panel-mybookings')).not.toContainText('Pay Deposit');
    await page.locator('#svc-panel-mybookings button:has-text("Accept range")').click();
    await expect(page.locator('#svc-panel-mybookings')).toContainText('Visit Agreed');

    // ── Provider: directions to the job, then the agreed price ──
    await page.evaluate(token => localStorage.setItem('omari_token', token), providerReg.token);
    await page.goto('/provider-dashboard');
    await page.waitForTimeout(1000);
    const directions = page.locator('#pd-jobs-list a:has-text("Directions")');
    await expect(directions).toHaveAttribute('href', /google\.com\/maps\/dir\/\?api=1&destination=123%20Test%20Street/);
    answers.push('4700');
    await page.locator('#pd-jobs-list button:has-text("Enter agreed price")').click();
    await expect(page.locator('#pd-jobs-list')).toContainText('Waiting on the client to enter theirs');

    // ── Customer: enters the same price, which confirms the job ──
    await page.evaluate(token => localStorage.setItem('omari_token', token), customerReg.token);
    await page.goto('/services');
    await page.evaluate(() => window.setSvcTab('mybookings'));
    answers.push('4700');
    await page.locator('#svc-panel-mybookings button:has-text("Enter agreed price")').click();
    await expect(page.locator('#svc-panel-mybookings')).toContainText('Pay the provider directly');
    current = await db('service_bookings').where({ id: booking.id }).first();
    expect(current.status).toBe('confirmed');
    expect(Number(current.final_amount)).toBe(4700);

    // ── Provider: start the job ──
    await page.evaluate(token => localStorage.setItem('omari_token', token), providerReg.token);
    await page.goto('/provider-dashboard');
    await page.waitForTimeout(1000);
    await page.locator('#pd-jobs-list button:has-text("Start Job")').click();
    await page.waitForTimeout(800);
    await expect(page.locator('#pd-jobs-list')).toContainText('In Progress');

    // ── Both sides independently mark the job done -- neither alone completes it ──
    await page.locator('#pd-jobs-list button:has-text("Mark Done")').click();
    await page.waitForTimeout(800);
    await expect(page.locator('#pd-jobs-list')).toContainText("waiting on the customer");

    current = await db('service_bookings').where({ id: booking.id }).first();
    expect(current.status).toBe('in_progress'); // not completed yet -- only one side has confirmed

    await page.evaluate(token => localStorage.setItem('omari_token', token), customerReg.token);
    await page.goto('/services');
    await page.evaluate(() => window.setSvcTab('mybookings'));
    await page.waitForTimeout(600);
    await page.locator('#svc-panel-mybookings button:has-text("Mark Done")').click();
    await page.waitForTimeout(800);

    const finalBooking = await db('service_bookings').where({ id: booking.id }).first();
    expect(finalBooking.status).toBe('completed');
    let provider = await db('service_providers').where({ id: providerId }).first();
    expect(provider.jobs_completed).toBe(1);

    // ── Customer: a public review, which replaces the provider's 5.0 New ──
    await page.evaluate(() => window.setSvcTab('mybookings'));
    answers.push('4', 'Fixed the pipe quickly');
    await page.locator('#svc-panel-mybookings button:has-text("Leave a Review")').click();
    await expect(page.locator('#svc-panel-mybookings')).toContainText('Fixed the pipe quickly');
    provider = await db('service_providers').where({ id: providerId }).first();
    expect(Number(provider.rating)).toBe(4);
    expect(provider.review_count).toBe(1);

    await page.evaluate(() => window.setSvcTab('providers'));
    await page.evaluate(name => window.filterProviders(name), providerName);
    await page.waitForTimeout(600);
    await page.locator('#g-provs .pro-reviews-link').first().click();
    await expect(page.locator('#m-provider-reviews')).toContainText('Fixed the pipe quickly');
    await expect(page.locator('#m-provider-reviews')).toContainText('Real');

    await db('service_booking_disputes').where({ booking_id: booking.id }).delete();
    await db('service_bookings').where({ id: booking.id }).delete();
    await db('mpesa_transactions').where({ source_table: 'service_bookings', source_id: booking.id }).delete();
    await db('service_providers').where({ id: providerId }).delete();
    await db('users').whereIn('id', [providerReg.user.id, customerReg.user.id]).delete();
    await db.destroy();
  });
});
