import 'dotenv/config';
import { test, expect } from '@playwright/test';

// Provider cards used to say "From KES X/hr" for everyone, even though almost
// every job is quoted after the provider sees it. Now a provider sets an
// optional starting price with its unit; without one the card says the job is
// quoted after viewing and gives the category's usual range.

async function withDb(fn) {
  const knexModule = await import('knex');
  const db = knexModule.default({ client: 'pg', connection: process.env.DATABASE_URL });
  try { return await fn(db); } finally { await db.destroy(); }
}

function stamp() { return `${Date.now()}_${Math.floor(Math.random() * 1e6)}`; }

async function verifiedProvider(request, name, extra = {}) {
  const reg = await request.post('/api/auth/register', {
    data: {
      name, email: `start_price_${stamp()}@example.com`, password: 'Omari9!Falcon2', phone: '0700123456',
      role: 'provider', terms_accepted: true, skills: ['plumbing'], location: 'Nairobi', ...extra,
    },
  }).then(r => r.json());
  await withDb(db => db('service_providers').where({ user_id: reg.user.id }).update({ verified: true, available: true }));
  return reg;
}

async function providerCardRate(page, name) {
  await page.goto('/services');
  await page.evaluate(() => window.setSvcTab('providers'));
  await page.locator('#prov-search').fill(name);
  const card = page.locator('#g-provs > div').filter({ hasText: name });
  await expect(card).toBeVisible({ timeout: 10000 });
  return card.locator('.pro-rate');
}

test.describe('provider starting price', () => {
  test('sign-up offers an optional starting price instead of an hourly rate', async ({ page }) => {
    await page.goto('/signup');
    await page.locator('#su-role').selectOption('provider');
    await expect(page.locator('#su-start-price')).toBeVisible();
    await expect(page.locator('#su-price-unit')).toHaveValue('job');
    await expect(page.locator('#su-hourly-rate')).toHaveCount(0);
    await expect(page.getByText('Leave blank if you quote after seeing the job.')).toBeVisible();
  });

  test('cards show the starting price, or the quote wording when there is none, and the dashboard can change it', async ({ page, browser, request }) => {
    const priced = `Priced Plumber ${stamp()}`;
    const quoted = `Quote Plumber ${stamp()}`;
    const pricedPro = await verifiedProvider(request, priced, { starting_price: 2000, price_unit: 'visit' });
    await verifiedProvider(request, quoted);

    const customer = await browser.newPage();
    await expect(await providerCardRate(customer, priced)).toHaveText('From KES 2,000 / visit');
    await expect(await providerCardRate(customer, quoted)).toHaveText('Quote after viewing · usually KES 1,500–4,000');

    // The priced provider clears the price from their dashboard profile.
    await page.goto('/');
    await page.evaluate(t => localStorage.setItem('omari_token', t), pricedPro.token);
    await page.goto('/provider-dashboard');
    await expect(page.locator('#provider-dashboard')).toHaveClass(/act/, { timeout: 10000 });
    await page.evaluate(() => window.openProviderProfileModal());
    await expect(page.locator('#pp-start-price')).toHaveValue('2000', { timeout: 10000 });
    await expect(page.locator('#pp-price-unit')).toHaveValue('visit');
    await page.locator('#pp-start-price').fill('');
    await page.locator('#pp-submit-btn').click();
    await expect(page.locator('#m-provider-profile')).not.toHaveClass(/\bop\b/, { timeout: 10000 });

    await expect(await providerCardRate(customer, priced)).toHaveText('Quote after viewing · usually KES 1,500–4,000');

    // And sets a per-hour price back.
    await page.evaluate(() => window.openProviderProfileModal());
    await expect(page.locator('#pp-start-price')).toHaveValue('', { timeout: 10000 });
    await page.locator('#pp-start-price').fill('1200');
    await page.locator('#pp-price-unit').selectOption('hour');
    await page.locator('#pp-submit-btn').click();
    await expect(page.locator('#m-provider-profile')).not.toHaveClass(/\bop\b/, { timeout: 10000 });

    await expect(await providerCardRate(customer, priced)).toHaveText('From KES 1,200 / hour');
    await customer.close();
  });
});
