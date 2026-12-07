import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

// The Property Request form takes the Add a Property form's shape for the
// kind of property asked for, and the details reach the request card.
test('the request form changes with the kind of request and keeps its details', async ({ page, request }) => {
  test.setTimeout(60000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const reg = await request.post('/api/auth/register', {
    data: { name: 'Request Buyer', email: `req_form_${Date.now()}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700123456', role: 'buyer' },
  }).then(r => r.json());

  try {
    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    // A saved request shows straight away when /requests is opened directly
    // (it used to say "Sign in to see your submitted requests").
    await request.post('/api/requests', {
      headers: { Authorization: `Bearer ${reg.token}` },
      data: { req_type: 'land', location: 'Kiambu', contact_name: 'Request Buyer', contact_phone: '0700123456' },
    });
    await page.goto('/requests');
    await expect(page.locator('#requests')).toHaveClass(/act/);
    await expect(page.locator('#g-requests')).toContainText('Land, Kiambu', { timeout: 10000 });

    // Buy: the listing form's eight property types, bedrooms, off-plan.
    await expect(page.locator('#rq-ptype option')).toHaveCount(9);
    await expect(page.locator('#rq-beds-wrap')).toBeVisible();
    await expect(page.locator('#rq-offplan')).toBeVisible();

    // Stay: stay types, per-night budget, stay search details.
    await page.locator('input[name="req-type"][value="stay"]').check();
    await expect(page.locator('#rq-ptype-label')).toHaveText('Stay Type');
    await expect(page.locator('#rq-ptype option', { hasText: 'Cottage' })).toHaveCount(1);
    await expect(page.locator('#rq-budget-max-label')).toHaveText('Budget Max (KES/night)');
    await expect(page.locator('#rq-vibe')).toBeVisible();

    // Land: no property type or bedrooms; land use and plot size instead.
    await page.locator('input[name="req-type"][value="land"]').check();
    await expect(page.locator('#rq-ptype-wrap')).toBeHidden();
    await expect(page.locator('#rq-beds-wrap')).toBeHidden();
    await page.selectOption('#rq-zoning', 'Agricultural');
    await page.fill('#rq-plot', '0.5');
    await page.selectOption('#rq-location', 'Kiambu');
    await page.fill('#rq-town', 'Juja');
    await page.fill('#rq-budget-max', '3000000');
    await page.fill('#rq-name', 'Request Buyer');
    await page.fill('#rq-phone', '0700123456');
    await page.locator('#rq-submit-btn').click();

    const card = page.locator('#g-requests > div', { hasText: 'Juja' }).first();
    await expect(card).toContainText('📍 Juja', { timeout: 10000 });
    await expect(card).toContainText('Agricultural land');
    await expect(card).toContainText('From 0.5 acres');

    const row = await db('requests').where({ user_id: reg.user.id }).orderBy('id', 'desc').first();
    expect(row.req_type).toBe('land');
    expect(row.details).toEqual({ town: 'Juja', zoning: 'Agricultural', plot_size: 0.5 });
  } finally {
    await db('requests').where({ user_id: reg.user.id }).delete();
    await db('users').where({ id: reg.user.id }).delete();
    await db.destroy();
  }
});
