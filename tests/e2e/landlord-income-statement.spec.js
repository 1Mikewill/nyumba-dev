import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';
import fs from 'fs';

// WI-35: a landlord had no way to produce anything resembling a P&L from this
// platform. This exercises the real Income Statement view end to end -- real
// data seeded straight into the dev DB, rendered through the real
// GET /api/landlord/income-statement response (not a mock), plus a real
// "Export CSV" download of GET /api/landlord/income-statement.csv.

test.describe('Landlord Portal: Income Statement view', () => {
  test('renders real income/expense figures and exports a real CSV download', async ({ page, request }) => {
    test.setTimeout(60000);
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const year = new Date().getFullYear();
    const email = `ldp_income_stmt_${Date.now()}@example.com`;
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Income Statement Test Landlord', email, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700333444', role: 'landlord' },
    }).then(r => r.json());

    const [{ id: listingId }] = await db('listings').insert({
      slug: `is-e2e-listing-${Date.now()}`, title: 'Income Statement E2E Listing',
      type: 'rent', county: 'Nairobi', town: 'Kilimani', price: 45000,
      agent_id: reg.user.id, status: 'live',
    }).returning('id');
    const [{ id: tenantId }] = await db('tenants').insert({
      landlord_id: reg.user.id, listing_id: listingId, name: 'IS E2E Tenant',
      phone: '0700444555', monthly_rent: 45000, status: 'active',
    }).returning('id');
    const period = `${year}-01`;
    await db('rent_payments').insert({
      tenant_id: tenantId, landlord_id: reg.user.id, amount: 45000,
      due_date: `${period}-01`, period, status: 'paid',
    });
    await db('maintenance').insert({
      landlord_id: reg.user.id, listing_id: listingId, title: 'IS E2E Repair',
      status: 'completed', cost: 5000, created_at: `${period}-15 10:00:00`,
    });

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/landlord-dashboard');
    await page.waitForTimeout(800);
    await page.evaluate(() => window.openLandlordPortal(true));
    await page.waitForTimeout(800);
    await page.evaluate(() => { window.ldpNav(null, 'ldp-income-statement'); window.ldpLoadIncomeStatement(); });
    await page.waitForTimeout(600);

    // Real totals from the real API -- not placeholder text.
    await expect(page.locator('#ldp-is-income')).toHaveText('KES 45,000');
    await expect(page.locator('#ldp-is-expenses')).toHaveText('KES 5,000');
    await expect(page.locator('#ldp-is-net')).toHaveText('KES 40,000');

    // The month the data actually falls in shows the real per-month split.
    const monthRow = page.locator(`#ldp-is-monthly-body tr:has-text("${period}")`);
    await expect(monthRow).toContainText('KES 45,000');
    await expect(monthRow).toContainText('KES 5,000');

    // Per-property table attributes the same figures to the real listing.
    const propRow = page.locator('#ldp-is-property-body tr', { hasText: 'Income Statement E2E Listing' });
    await expect(propRow).toContainText('KES 45,000');
    await expect(propRow).toContainText('KES 40,000');

    // Real CSV download, not a fake "exported" toast with nothing behind it.
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('button:has-text("Export CSV")').click(),
    ]);
    const downloadPath = await download.path();
    expect(downloadPath).toBeTruthy();
    const csvContent = fs.readFileSync(downloadPath, 'utf8');
    expect(csvContent).toMatch(/Month,Income,Maintenance Expense,Subscription Expense,Total Expenses,Net/);
    expect(csvContent).toMatch(new RegExp(`${period},45000,5000,0,5000,40000`));
    expect(csvContent).toMatch(/TOTAL,45000,5000,0,5000,40000/);
    expect(download.suggestedFilename()).toMatch(/^omari-income-statement-\d{4}\.csv$/);

    await db('maintenance').where({ landlord_id: reg.user.id }).delete();
    await db('rent_payments').where({ landlord_id: reg.user.id }).delete();
    await db('tenants').where({ id: tenantId }).delete();
    await db('listings').where({ id: listingId }).delete();
    await db('users').where({ id: reg.user.id }).delete();
    await db.destroy();
  });
});
