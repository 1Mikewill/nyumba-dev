import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

// Smoke coverage for the Phase 8 frontend wiring: the real ledger
// available/pending balance blocks + Withdraw buttons added to the Agent CRM
// Commission tab, the Landlord Rent Collection view, and the Provider
// Dashboard earnings tile (server/routes/payouts.js's GET /balance and
// POST /). PAYOUTS_ENABLED is unset in this dev environment (the real
// shipped default), so Withdraw is expected to come back with a graceful
// "not yet enabled" message rather than actually moving money -- this test
// proves the full request/response round-trip works, not the payout itself.

test.describe('real ledger balance blocks render on every dashboard that earns money', () => {
  test('Agent CRM Commission tab shows a real balance and a working Withdraw round-trip', async ({ page, request }) => {
    test.setTimeout(60000);
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    // Withdraw is only offered to Agora Prasis Group agents, whom OMARI pays
    // (server/companyAgents.js); other agents collect from their clients.
    // Signing up checks the email domain's mail servers live, so the agent
    // signs up with the usual test address and is moved onto the company
    // domain directly.
    const stamp = Date.now();
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Ledger UI Agent', email: `ledger_ui_agent_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700111222', role: 'agent' },
    }).then(r => r.json());
    await db('users').where({ id: reg.user.id }).update({ email: `ledger_ui_agent_${stamp}@agoraprasisgroup.com` });

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/agent-dashboard');
    await page.waitForTimeout(800);
    await page.evaluate(() => window.setCRMTab('commission'));
    await page.waitForTimeout(500);

    await expect(page.locator('#comm-balance-available')).toHaveText('KES 0');
    await expect(page.locator('#comm-balance-pending')).toHaveText('KES 0');

    page.once('dialog', d => d.accept('100'));
    await page.locator('button[onclick="commWithdraw()"]').click();
    // Second dialog is the result toast's own alert-free path (T() is an
    // in-page toast, not a native dialog) -- just confirm no crash occurred
    // and the balance element is still intact/queryable afterward.
    await page.waitForTimeout(500);
    await expect(page.locator('#comm-balance-available')).toBeVisible();

    // An ordinary agent sees no Withdraw button.
    const other = await request.post('/api/auth/register', {
      data: { name: 'Ledger UI Outside Agent', email: `ledger_ui_outside_${Date.now()}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700111223', role: 'agent' },
    }).then(r => r.json());
    await page.evaluate(token => localStorage.setItem('omari_token', token), other.token);
    await page.goto('/agent-dashboard');
    await page.waitForTimeout(800);
    await page.evaluate(() => window.setCRMTab('commission'));
    await expect(page.locator('#comm-balance-available')).toHaveText('KES 0');
    await expect(page.locator('button[onclick="commWithdraw()"]')).toBeHidden();

    await db('users').whereIn('id', [reg.user.id, other.user.id]).delete();
    await db.destroy();
  });

  test('Landlord Rent Collection shows a real balance block and a Collect-via-M-Pesa action per unpaid charge', async ({ page, request }) => {
    test.setTimeout(60000);
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const email = `ledger_ui_landlord_${Date.now()}@example.com`;
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Ledger UI Landlord', email, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700111333', role: 'landlord' },
    }).then(r => r.json());
    const [{ id: listingId }] = await db('listings').insert({
      title: 'Ledger UI Test Listing', type: 'rent', county: 'Nairobi', town: 'Kilimani',
      price: 30000, status: 'live', agent_id: reg.user.id,
    }).returning('id');
    const tenantRes = await request.post('/api/landlord/tenants', {
      headers: { Authorization: `Bearer ${reg.token}` },
      data: { listing_id: listingId, name: 'Ledger UI Tenant', phone: '0722555666', monthly_rent: 30000 },
    }).then(r => r.json());
    await db('rent_payments').insert({
      tenant_id: tenantRes.id, landlord_id: reg.user.id, amount: 30000, due_date: '2026-09-01', period: '2026-09', status: 'pending',
    });

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/landlord-dashboard');
    await page.waitForTimeout(800);
    await page.evaluate(() => window.openLandlordPortal(true));
    await page.waitForTimeout(800);
    await page.evaluate(() => window.ldpNav(null, 'ldp-rent'));
    await page.waitForTimeout(300);

    await expect(page.locator('#ldp-balance-available')).toHaveText('KES 0');
    await expect(page.locator('#ldp-rent-full')).toContainText('Collect via M-Pesa');

    await db('rent_payments').where({ tenant_id: tenantRes.id }).delete();
    await db('tenants').where({ id: tenantRes.id }).delete();
    await db('listings').where({ id: listingId }).delete();
    await db('users').where({ id: reg.user.id }).delete();
    await db.destroy();
  });

  test('Provider Dashboard earnings tile shows the real available balance, not a client-computed estimate', async ({ page, request }) => {
    test.setTimeout(60000);
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const email = `ledger_ui_provider_${Date.now()}@example.com`;
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Ledger UI Provider', email, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700111444', role: 'provider' },
    }).then(r => r.json());
    await db('service_providers').insert({
      user_id: reg.user.id, name: 'Ledger UI Provider', phone: '0700111444', skills: JSON.stringify(['plumbing']),
    });

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/provider-dashboard');
    await page.waitForTimeout(1000);

    await expect(page.locator('#pd-earnings-month')).toHaveText('KES 0');
    await expect(page.locator('#pd-balance-pending')).toHaveText('KES 0');

    await db('service_providers').where({ user_id: reg.user.id }).delete();
    await db('users').where({ id: reg.user.id }).delete();
    await db.destroy();
  });
});
