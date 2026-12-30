import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';
import { ALL_ADMIN_PERMISSIONS } from '../../shared/permissions.js';

// Agent Pro, the per-unit landlord plan and the launch free period, as the
// people paying for them see them. The M-Pesa prompt can't run here (no
// Safaricom in tests); payments are covered by tests/launch-pricing.test.js.

function ymdPlus(days) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const [y, m, d] = today.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function shortDate(ymd) {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

async function register(request, role, stamp, extra = {}) {
  return request.post('/api/auth/register', {
    data: { name: `Plan ${role} ${stamp}`, email: `plan_${role}_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700123456', role, ...extra },
  }).then(r => r.json());
}

// Changing the free period is the owner's alone, so this admin is the owner:
// the account the test server was started with (OWNER_EMAIL in playwright.config.js).
const OWNER_EMAIL = 'owner-playwright@example.com';
async function makeAdmin(request, db, stamp) {
  const reg = await register(request, 'buyer', `admin_${stamp}`);
  await db('users').where({ email: OWNER_EMAIL }).delete();
  await db('users').where({ id: reg.user.id }).update({ role: 'admin', email: OWNER_EMAIL, admin_permissions: JSON.stringify(ALL_ADMIN_PERMISSIONS) });
  const login = await request.post('/api/auth/login', { data: { email: OWNER_EMAIL, password: 'Omari9!Falcon2' } }).then(r => r.json());
  return { ...reg, token: login.token };
}

async function setFreeUntil(request, admin, ymd) {
  const res = await request.put('/api/admin/billing/free-period', { headers: { Authorization: `Bearer ${admin.token}` }, data: { free_until: ymd } });
  expect(res.ok()).toBe(true);
}

test.describe('launch pricing', () => {
  test.afterEach(async () => {
    // The free period is platform-wide: leave none behind for other specs.
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    await db('platform_settings').where({ key: 'free_until' }).delete();
    await db('admin_audit_log').whereIn('admin_id', await db('users').where({ email: OWNER_EMAIL }).pluck('id')).delete();
    await db('users').where({ email: OWNER_EMAIL }).delete();
    await db.destroy();
  });

  test('an agent sees the free launch period and Agent Pro on their dashboard, and the admin can move it', async ({ page, browser, request }) => {
    test.setTimeout(60000);
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const stamp = Date.now();
    try {
      const admin = await makeAdmin(request, db, stamp);
      const freeUntil = ymdPlus(45);
      await setFreeUntil(request, admin, freeUntil);
      const agent = await register(request, 'agent', stamp);

      await page.goto('/');
      await page.evaluate(t => localStorage.setItem('omari_token', t), agent.token);
      await page.goto('/agent-dashboard');
      await expect(page.locator('#agp-plan-strip')).toContainText(`Agent Pro is free until ${shortDate(freeUntil)}`, { timeout: 10000 });
      await page.locator('#agp-plan-strip .plan-strip-link').click();
      await expect(page.locator('#crm-panel-plan')).toBeVisible();
      await expect(page.locator('#agp-plan-card')).toContainText('Free launch period');
      await expect(page.locator('#agp-plan-card')).toContainText('KES 2,500 a month or KES 25,000 a year');
      await expect(page.locator('#agp-plan-card .plan-pay-btn[data-interval="month"]')).toHaveText('Pay KES 2,500 for a month');
      await expect(page.locator('#agp-plan-card .plan-pay-btn[data-interval="year"]')).toHaveText('Pay KES 25,000 for a year');
      await expect(page.locator('#crm-panel-plan')).toContainText('3 Property Request replies a month');

      // The admin ends the free period early: a new agent is now on their
      // own 60-day trial instead.
      const adminPage = await browser.newPage();
      await adminPage.goto('/');
      await adminPage.evaluate(t => localStorage.setItem('omari_token', t), admin.token);
      await adminPage.goto('/admin-dashboard');
      await adminPage.locator('#admin-portal .ldp-nav-label:has-text("System")').click();
      await adminPage.locator('#admin-portal .ldp-nav-item:has-text("Pricing & Free Period")').click();
      await expect(adminPage.locator('#ad-billing-status')).toContainText(`free until ${shortDate(freeUntil)}`, { timeout: 10000 });
      await adminPage.locator('#ad-free-until').fill(ymdPlus(-1));
      await adminPage.getByRole('button', { name: 'Save' }).click();
      await expect(adminPage.locator('#ad-billing-status')).toContainText(`The free period ended on ${shortDate(ymdPlus(-1))}`, { timeout: 10000 });
      expect((await db('admin_audit_log').where({ admin_id: admin.user.id, action: 'free_period_updated' })).length).toBe(2);
      await adminPage.close();

      await page.reload();
      await expect(page.locator('#agp-plan-strip')).toContainText(`Agent Pro is free until ${shortDate(ymdPlus(59))}`, { timeout: 10000 });
      await expect(page.locator('#agp-plan-strip')).toContainText('Free trial');
    } finally {
      await db.destroy();
    }
  });

  test('a landlord past the free period and trial sees their per-unit plan as due', async ({ page, request }) => {
    test.setTimeout(60000);
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const stamp = Date.now();
    try {
      const admin = await makeAdmin(request, db, stamp);
      await setFreeUntil(request, admin, ymdPlus(-10));
      const landlord = await register(request, 'landlord', stamp);
      await db('users').where({ id: landlord.user.id }).update({ created_at: db.raw("now() - interval '60 days'") });
      await db('listings').insert({
        slug: `plan-units-${stamp}`, title: 'Plan Block', type: 'rent', county: 'Nairobi', town: 'Kasarani',
        price: 15000, agent_id: landlord.user.id, status: 'live', unit_count: 5,
      });

      await page.goto('/');
      await page.evaluate(t => localStorage.setItem('omari_token', t), landlord.token);
      await page.goto('/landlord-dashboard');
      await expect(page.locator('#ldp-sub-banner')).toContainText('Your landlord plan is due', { timeout: 10000 });
      await expect(page.locator('#ldp-sub-banner')).toContainText('You manage 5 units, so your plan is KES 600 a month.');
      await page.locator('#ldp-sub-banner button').click();
      // The button opens My Plan itself, not Settings (2026-12-21).
      await expect(page.locator('#ldp-plan')).toBeVisible();
      await expect(page.locator('#ldp-nav-plan')).toHaveClass(/ldp-active/);
      await expect(page.locator('#ldp-subscription-body')).toBeVisible();
      await expect(page.locator('#ldp-subscription-body')).toContainText('Payment due', { timeout: 10000 });
      await expect(page.locator('#ldp-subscription-body .plan-pay-btn')).toHaveText('Pay KES 600 for a month');
    } finally {
      await db.destroy();
    }
  });
});
