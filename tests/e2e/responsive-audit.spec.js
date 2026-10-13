import 'dotenv/config';
import { test } from '@playwright/test';
import knex from 'knex';
import fs from 'fs';

// Phase 1 of the responsive-design audit (general hygiene pass, prioritized
// on the home page and all 6 dashboards -- "what users interact with most").
// Not a permanent regression test: this captures real, full-page screenshots
// at phone (390px) and tablet (768px) widths for visual review. Once real
// issues are found and fixed, the corrected screenshots become real
// toHaveScreenshot() baselines for ongoing CI protection -- that's a
// separate, later step, not this one.

// NOT under test-results/ -- Playwright clears that directory at the start
// of every run, which would silently wipe these between review passes.
// A plain relative path (not a machine-specific absolute one -- an earlier
// version of this hardcoded one local temp directory, which doesn't exist
// on CI's runner or anyone else's machine and broke the real CI run).
const OUT_DIR = '.audit-screenshots/responsive-audit';
fs.mkdirSync(OUT_DIR, { recursive: true });
const WIDTHS = { phone: 390, tablet: 768 };

async function shoot(page, name) {
  for (const [label, width] of Object.entries(WIDTHS)) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(300); // let any width-triggered reflow/JS settle
    await page.screenshot({ path: `${OUT_DIR}/${name}-${label}.png`, fullPage: true });
  }
}

test.describe('Responsive audit -- home page and all 6 dashboards', () => {
  test.setTimeout(120000);

  test('capture home page', async ({ page }) => {
    await page.goto('/');
    await page.waitForTimeout(1000);
    await shoot(page, '01-home');
  });

  test('capture buyer (user) dashboard', async ({ page, request }) => {
    const stamp = Date.now();
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Audit Buyer', email: `audit_buyer_${stamp}@example.com`, password: 'Omari9!Falcon2', phone: '0700300001', role: 'buyer' },
    }).then(r => r.json());
    // A little real content so the dashboard isn't an empty-state screenshot.
    const listing = await db('listings').where('status', 'live').first();
    if (listing) {
      await request.post('/api/saved-properties', {
        headers: { Authorization: `Bearer ${reg.token}`, 'Content-Type': 'application/json' },
        data: { listing_id: listing.id },
      });
    }
    await db.destroy();

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/user-dashboard');
    await page.waitForTimeout(1200);
    await shoot(page, '02-user-dashboard');
  });

  test('capture agent dashboard', async ({ page, request }) => {
    const stamp = Date.now();
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Audit Agent', email: `audit_agent_${stamp}@example.com`, password: 'Omari9!Falcon2', phone: '0700300002', role: 'agent' },
    }).then(r => r.json());
    await db('leads').insert({ agent_id: reg.user.id, name: 'Audit Lead', phone: '0700300003', stage: 'new_inquiry', property_type: 'apartment' });
    await db.destroy();

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/agent-dashboard');
    await page.waitForTimeout(1200);
    await shoot(page, '03-agent-dashboard');
  });

  test('capture landlord dashboard', async ({ page, request }) => {
    const stamp = Date.now();
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Audit Landlord', email: `audit_landlord_${stamp}@example.com`, password: 'Omari9!Falcon2', phone: '0700300004', role: 'landlord' },
    }).then(r => r.json());
    const [{ id: listingId }] = await db('listings').insert({
      slug: `audit-rental-${stamp}`, title: 'Audit Rental Unit', type: 'rent', county: 'Nairobi', town: 'Kilimani',
      price: 45000, agent_id: reg.user.id, status: 'live',
    }).returning('id');
    await db('tenants').insert({
      landlord_id: reg.user.id, listing_id: listingId, name: 'Audit Tenant', phone: '0700300005', monthly_rent: 45000, status: 'active',
    });
    await db.destroy();

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/landlord-dashboard');
    await page.waitForTimeout(1200);
    await shoot(page, '04-landlord-dashboard');
  });

  test('capture provider dashboard', async ({ page, request }) => {
    const stamp = Date.now();
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Audit Provider', email: `audit_provider_${stamp}@example.com`, password: 'Omari9!Falcon2', phone: '0700300006', role: 'provider', skills: ['plumbing'], hourly_rate: 1200, location: 'Nairobi' },
    }).then(r => r.json());
    await db('service_providers').where({ user_id: reg.user.id }).update({ verified: true, available: true });
    await db.destroy();

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/provider-dashboard');
    await page.waitForTimeout(1200);
    await shoot(page, '05-provider-dashboard');
  });

  test('capture host dashboard', async ({ page, request }) => {
    const stamp = Date.now();
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Audit Host', email: `audit_host_${stamp}@example.com`, password: 'Omari9!Falcon2', phone: '0700300007', role: 'host' },
    }).then(r => r.json());
    await db('listings').insert({
      slug: `audit-stay-${stamp}`, title: 'Audit Stay Unit', type: 'stay', county: 'Nairobi', town: 'Westlands',
      price: 6500, agent_id: reg.user.id, status: 'live',
    });
    await db.destroy();

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/host-dashboard');
    await page.waitForTimeout(1200);
    await shoot(page, '06-host-dashboard');
  });

  test('capture admin dashboard', async ({ page, request }) => {
    const stamp = Date.now();
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const email = `audit_admin_${stamp}@example.com`;
    const password = 'Omari9!Falcon2';
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Audit Admin', email, password, phone: '0700300008', role: 'buyer' },
    }).then(r => r.json());
    // 'admin' isn't in the public self-registration allowlist (server/routes/auth.js)
    // -- same reasoning/pattern as tests/e2e/dashboard-route-gating.spec.js's own
    // real-admin test: register normally, then promote directly in the DB.
    await db('users').where({ id: reg.user.id }).update({ role: 'admin' });
    await db.destroy();
    // reg.token was issued while this user was still 'buyer' -- its own JWT
    // payload carries that role, and admin API routes (unlike /api/auth/me,
    // which restoreSession() re-queries fresh) check the token's own role
    // claim. A fresh login after the promotion bakes the real, current role in.
    const login = await request.post('/api/auth/login', { data: { email, password } }).then(r => r.json());

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), login.token);
    await page.goto('/admin-dashboard');
    await page.waitForTimeout(1500);
    await shoot(page, '07-admin-dashboard');
  });
});
