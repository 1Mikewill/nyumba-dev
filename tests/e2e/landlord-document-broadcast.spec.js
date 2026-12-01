import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

// WI-71 -- a landlord can now email an uploaded document to their tenants in
// bulk, from the Documents tab, either across every property or scoped to
// one listing. The backend route has its own full unit coverage
// (tests/landlord-document-broadcast.test.js); this covers the actual UI
// path a landlord uses: upload, open the picker, pick a scope, confirm,
// and see an honest sent/skipped result -- not just that the API works.

test.describe('Landlord Documents -- send to tenants', () => {
  test('uploads a document and sends it to all tenants, reporting a real sent/skipped count', async ({ page, request }) => {
    test.setTimeout(60000);
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const stamp = Date.now();
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Broadcast Landlord', email: `broadcast_ll_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700400001', role: 'landlord' },
    }).then(r => r.json());

    const [{ id: listingA }] = await db('listings').insert({
      slug: `bcast-a-${stamp}`, title: 'Broadcast Towers A', type: 'rent', county: 'Nairobi', town: 'Kilimani',
      price: 40000, agent_id: reg.user.id, status: 'live',
    }).returning('id');
    const [{ id: listingB }] = await db('listings').insert({
      slug: `bcast-b-${stamp}`, title: 'Broadcast Towers B', type: 'rent', county: 'Nairobi', town: 'Kilimani',
      price: 40000, agent_id: reg.user.id, status: 'live',
    }).returning('id');
    await db('tenants').insert([
      { landlord_id: reg.user.id, listing_id: listingA, name: 'Has Email', phone: '0700400002', email: 'hasemail@example.com', monthly_rent: 40000, status: 'active' },
      { landlord_id: reg.user.id, listing_id: listingB, name: 'No Email', phone: '0700400003', email: null, monthly_rent: 40000, status: 'active' },
      { landlord_id: reg.user.id, listing_id: listingA, name: 'Moved Out', phone: '0700400004', email: 'movedout@example.com', monthly_rent: 40000, status: 'ended' },
    ]);

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/landlord-dashboard');
    await page.waitForTimeout(800);
    await page.evaluate(() => window.openLandlordPortal(true));
    await page.waitForTimeout(500);
    await page.evaluate(() => window.ldpNav(null, 'ldp-docs'));
    await page.waitForTimeout(500);

    await page.setInputFiles('#ldp-doc-file-input', {
      name: 'house-rules.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-fake-memo-content'),
    });
    await expect(page.locator('#ldp-docs-list')).toContainText('house-rules.pdf', { timeout: 10000 });

    await page.locator('#ldp-docs-list').getByText('✉ Send', { exact: true }).click();
    await expect(page.locator('#ldp-docs-list select')).toBeVisible();

    page.once('dialog', dialog => dialog.accept());
    await page.locator('#ldp-docs-list').getByRole('button', { name: 'Send', exact: true }).click();

    await expect(page.locator('#toast')).toContainText('Sent to 1 tenant', { timeout: 10000 });
    await expect(page.locator('#toast')).toContainText('1 skipped');
    await expect(page.locator('#ldp-docs-list')).toContainText('Sent ', { timeout: 10000 });

    await db.destroy();
  });

  test('scopes the send to one property when a specific listing is picked', async ({ page, request }) => {
    test.setTimeout(60000);
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const stamp = Date.now();
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Scoped Landlord', email: `broadcast_scoped_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700400005', role: 'landlord' },
    }).then(r => r.json());

    const [{ id: listingA }] = await db('listings').insert({
      slug: `scoped-a-${stamp}`, title: 'Scoped House A', type: 'rent', county: 'Nairobi', town: 'Kilimani',
      price: 40000, agent_id: reg.user.id, status: 'live',
    }).returning('id');
    const [{ id: listingB }] = await db('listings').insert({
      slug: `scoped-b-${stamp}`, title: 'Scoped House B', type: 'rent', county: 'Nairobi', town: 'Kilimani',
      price: 40000, agent_id: reg.user.id, status: 'live',
    }).returning('id');
    await db('tenants').insert([
      { landlord_id: reg.user.id, listing_id: listingA, name: 'Tenant A', phone: '0700400006', email: 'tenanta@example.com', monthly_rent: 40000, status: 'active' },
      { landlord_id: reg.user.id, listing_id: listingB, name: 'Tenant B', phone: '0700400007', email: 'tenantb@example.com', monthly_rent: 40000, status: 'active' },
    ]);

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/landlord-dashboard');
    await page.waitForTimeout(800);
    await page.evaluate(() => window.openLandlordPortal(true));
    await page.waitForTimeout(500);
    await page.evaluate(() => window.ldpNav(null, 'ldp-docs'));
    await page.waitForTimeout(500);

    await page.setInputFiles('#ldp-doc-file-input', {
      name: 'lease-notice.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-fake-notice-content'),
    });
    await expect(page.locator('#ldp-docs-list')).toContainText('lease-notice.pdf', { timeout: 10000 });

    await page.locator('#ldp-docs-list').getByText('✉ Send', { exact: true }).click();
    const scopeSelect = page.locator('#ldp-docs-list select');
    await expect(scopeSelect).toBeVisible();
    await scopeSelect.selectOption({ label: 'Scoped House A' });

    page.once('dialog', dialog => dialog.accept());
    await page.locator('#ldp-docs-list').getByRole('button', { name: 'Send', exact: true }).click();

    await expect(page.locator('#toast')).toContainText('Sent to 1 tenant', { timeout: 10000 });
    await expect(page.locator('#toast')).not.toContainText('skipped');

    await db.destroy();
  });
});
