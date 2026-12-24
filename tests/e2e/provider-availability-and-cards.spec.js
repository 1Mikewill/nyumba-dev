import 'dotenv/config';
import { test, expect } from '@playwright/test';

// The redesigned agent and provider cards, the provider's own availability
// switch (Availability & Skills → Availability), and the booking blocks that
// follow from it: a provider who switched off, or who is on a confirmed or
// in-progress job, shows as such on the public card and can't be booked.

async function withDb(fn) {
  const knexModule = await import('knex');
  const db = knexModule.default({ client: 'pg', connection: process.env.DATABASE_URL });
  try { return await fn(db); } finally { await db.destroy(); }
}

function stamp() { return `${Date.now()}_${Math.floor(Math.random() * 1e6)}`; }

async function verifiedProvider(request, name) {
  const s = stamp();
  const reg = await request.post('/api/auth/register', {
    data: { name, email: `avail_pro_${s}@example.com`, password: 'Omari9!Falcon2', phone: '0700123456', role: 'provider', terms_accepted: true, skills: ['plumbing'], hourly_rate: 1500, location: 'Nairobi' },
  }).then(r => r.json());
  const providerId = await withDb(async db => {
    const row = await db('service_providers').where({ user_id: reg.user.id }).first();
    await db('service_providers').where({ id: row.id }).update({ verified: true, available: true });
    return row.id;
  });
  return { ...reg, providerId };
}

// Narrowed to this test's own provider by name: other specs leave providers
// behind, and the list is capped, so an unfiltered grid might not include it.
async function openProvidersTab(page, name) {
  await page.goto('/services');
  await page.evaluate(() => window.setSvcTab('providers'));
  await page.locator('#prov-search').fill(name);
}

function providerCard(page, name) {
  return page.locator('#g-provs > div').filter({ hasText: name });
}

test.describe('provider availability', () => {
  test('switching availability off in the dashboard marks the public card Not available, and back on restores Book Now', async ({ page, browser, request }) => {
    const name = `Avail Toggle ${stamp()}`;
    const pro = await verifiedProvider(request, name);

    await page.goto('/');
    await page.evaluate(t => localStorage.setItem('omari_token', t), pro.token);
    await page.goto('/provider-dashboard');
    await expect(page.locator('#provider-dashboard')).toHaveClass(/act/, { timeout: 10000 });
    await expect(page.locator('#pd-avail-pill')).toHaveText('Available', { timeout: 10000 });
    await page.evaluate(() => window.pdNav(null, 'pd-availability'));
    await expect(page.locator('#pd-avail-text')).toHaveText('You are available for new service requests.');

    await page.locator('#pd-avail-toggle').click();
    await expect(page.locator('#pd-avail-pill')).toHaveText('Not available');
    await expect(page.locator('#pd-avail-toggle')).toHaveText('Turn on availability');
    await expect(page.locator('#pd-avail-msg')).toHaveText('You are now unavailable. New requests are paused until you turn this back on.');

    // A customer's view, in a separate session.
    const customer = await browser.newPage();
    await openProvidersTab(customer, name);
    const card = providerCard(customer, name);
    await expect(card).toBeVisible({ timeout: 10000 });
    await expect(card.locator('.pro-pill')).toHaveText('Not available');
    await expect(card.getByRole('button', { name: 'Not available' })).toBeDisabled();
    await expect(card.getByRole('button', { name: 'Book Now' })).toHaveCount(0);
    await expect(card.getByRole('button', { name: 'Message' })).toBeEnabled();

    await page.locator('#pd-avail-toggle').click();
    await expect(page.locator('#pd-avail-pill')).toHaveText('Available');
    await expect(page.locator('#pd-avail-msg')).toHaveText('You are now available for requests.');

    await openProvidersTab(customer, name);
    const cardAgain = providerCard(customer, name);
    await expect(cardAgain.locator('.pro-pill')).toHaveText('Available', { timeout: 10000 });
    await expect(cardAgain.getByRole('button', { name: 'Book Now' })).toBeEnabled();
    await customer.close();
  });

  test('a provider on a confirmed job shows as Booked, publicly and in their own dashboard, until it is complete', async ({ page, browser, request }) => {
    const name = `Avail Busy ${stamp()}`;
    const pro = await verifiedProvider(request, name);
    const customerReg = await request.post('/api/auth/register', {
      data: { name: 'Busy Customer', email: `avail_cust_${stamp()}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true },
    }).then(r => r.json());
    const bookingId = await withDb(async db => {
      const [{ id }] = await db('service_bookings').insert({
        reference: `SVC-E2E-${stamp()}`, customer_id: customerReg.user.id, provider_id: pro.providerId,
        service_category: 'plumbing', location: 'Nairobi', scheduled_at: new Date(Date.now() + 86400000),
        status: 'confirmed', confirmed_at: new Date(),
      }).returning('id');
      return id;
    });

    try {
      const customer = await browser.newPage();
      await openProvidersTab(customer, name);
      const card = providerCard(customer, name);
      await expect(card.locator('.pro-pill')).toHaveText('Booked', { timeout: 10000 });
      await expect(card.getByRole('button', { name: 'Booked' })).toBeDisabled();
      await customer.close();

      await page.goto('/');
      await page.evaluate(t => localStorage.setItem('omari_token', t), pro.token);
      await page.goto('/provider-dashboard');
      await expect(page.locator('#pd-avail-pill')).toHaveText('Booked', { timeout: 10000 });
      await expect(page.locator('#pd-avail-text')).toContainText("You're on a job");

      // The server refuses a new request too, not just the button.
      const res = await request.post('/api/services/market/bookings', {
        headers: { Authorization: `Bearer ${customerReg.token}` },
        data: { provider_id: pro.providerId, service_category: 'plumbing', location: 'Nairobi', scheduled_at: new Date(Date.now() + 2 * 86400000).toISOString() },
      });
      expect(res.status()).toBe(409);
      expect((await res.json()).code).toBe('provider_busy');
    } finally {
      await withDb(db => db('service_bookings').where({ id: bookingId }).update({ status: 'completed' }));
    }
  });
});

test.describe('profile photos', () => {
  test('an agent can add a profile photo while signing up, and it uploads right after the account is created', async ({ page }) => {
    // The upload itself goes to Cloudinary, which tests can't reach, so the
    // avatar endpoint is answered here; this checks the signup flow's own
    // wiring: the photo is sent, with the new account's token, before the
    // session starts, and the session starts with it.
    let uploadAuth = null;
    let uploadBody = '';
    await page.route('**/api/avatars', async route => {
      uploadAuth = route.request().headers()['authorization'] || null;
      uploadBody = route.request().postDataBuffer()?.toString('latin1') || '';
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ avatar_url: '/persona-agent.jpg' }) });
    });

    await page.goto('/signup');
    await expect(page.locator('.pro-only')).toBeHidden();
    await page.locator('#su-role').selectOption('agent');
    await expect(page.locator('.pro-only')).toBeVisible();
    await page.locator('#su-photo').setInputFiles('public/persona-agent.jpg');
    await expect(page.locator('#su-photo-preview img')).toBeVisible();

    await page.locator('#su-name').fill('Photo Signup Agent');
    await page.locator('#su-email').fill(`photo_signup_${stamp()}@example.com`);
    await page.locator('#su-phone').fill('0700000000');
    await page.locator('#su-password').fill('Omari9!Falcon2');
    await page.locator('#su-terms-accept').check();
    await page.getByRole('button', { name: 'Create Account' }).click();

    await expect(page.locator('#agent-dashboard')).toHaveClass(/act/, { timeout: 10000 });
    expect(uploadAuth).toMatch(/^Bearer .+/);
    expect(uploadBody).toContain('name="photo"');
    expect(await page.evaluate(() => window.currentUser && window.currentUser.avatar_url)).toBe('/persona-agent.jpg');
  });

  test('the photo field only shows for agents and service providers', async ({ page }) => {
    await page.goto('/signup');
    for (const [role, shown] of [['buyer', false], ['agent', true], ['landlord', false], ['provider', true], ['host', false]]) {
      await page.locator('#su-role').selectOption(role);
      if (shown) await expect(page.locator('.pro-only')).toBeVisible();
      else await expect(page.locator('.pro-only')).toBeHidden();
    }
  });
});

test.describe('agent cards', () => {
  test("an agent's card shows their photo, has no Tour button, and Contact opens a message to them", async ({ page, request }) => {
    const s = stamp();
    const agentName = `Tour Agent ${s}`;
    const agent = await request.post('/api/auth/register', {
      data: { name: agentName, email: `tour_agent_${s}@example.com`, password: 'Omari9!Falcon2', phone: '0700222333', role: 'agent', terms_accepted: true },
    }).then(r => r.json());
    await withDb(async db => {
      await db('agents').where({ user_id: agent.user.id }).update({ verified: true });
      await db('users').where({ id: agent.user.id }).update({ avatar_url: '/persona-agent.jpg' });
    });
    const buyer = await request.post('/api/auth/register', {
      data: { name: 'Tour Buyer', email: `tour_buyer_${s}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true },
    }).then(r => r.json());

    try {
      await page.goto('/');
      await page.evaluate(t => localStorage.setItem('omari_token', t), buyer.token);
      await page.goto('/agents');
      const card = page.locator('#g-agents .pro-card').filter({ hasText: agentName });
      await expect(card).toBeVisible({ timeout: 10000 });
      await expect(card.locator('.pro-tile img')).toHaveAttribute('src', '/persona-agent.jpg');
      await expect(card).not.toContainText('0700222333');

      await expect(card.getByRole('button')).toHaveText(['Report photo', 'Contact Agent', '📤 Share']);
      await card.getByRole('button', { name: 'Contact Agent' }).click();
      await page.locator('#ag-msg-btn').click();
      await expect(page.locator('#messages')).toHaveClass(/act/, { timeout: 10000 });
      await expect(page.locator('#msg-header')).toContainText(agentName);
    } finally {
      await withDb(db => db('users').where({ id: agent.user.id }).update({ avatar_url: null }));
    }
  });
});
