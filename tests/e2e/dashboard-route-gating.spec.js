import 'dotenv/config';
import { test, expect } from '@playwright/test';
import { ALL_ADMIN_PERMISSIONS } from '../../shared/permissions.js';

// Regression test for a real bug found in this session: role-dashboard pages
// (admin/agent/landlord/provider/user) previously rendered unconditionally
// regardless of who -- or whether anyone -- was signed in, reachable
// directly via URL. The underlying data was always safe (every API route
// enforces its own auth server-side), but the page shell itself rendered a
// confusing "unable to load" error instead of redirecting a visitor away.
test.describe('dashboard route gating', () => {
  test('an unauthenticated visitor hitting /admin-dashboard directly is redirected to sign-in, not shown the shell', async ({ page }) => {
    await page.goto('/admin-dashboard');
    await expect(page.locator('#signin')).toHaveClass(/act/, { timeout: 10000 });
    await expect(page.locator('#admin-dashboard')).not.toHaveClass(/act/);
  });

  test('a signed-in buyer hitting /admin-dashboard directly is redirected home, not shown the shell', async ({ page }) => {
    const email = `gating_${Date.now()}@example.com`;
    await page.goto('/signup');
    await page.locator('#su-name').fill('Gating Test User');
    await page.locator('#su-email').fill(email);
    await page.locator('#su-phone').fill('0700000000');
    await page.locator('#su-password').fill('Omari9!Falcon2');
    // The role list has no default since 2026-12-16: everyone picks one.
    await page.locator('#su-role').selectOption('buyer');
    await page.locator('#su-terms-accept').check();
    await page.getByRole('button', { name: 'Create Account' }).click();
    await expect(page.locator('#user-dashboard')).toHaveClass(/act/, { timeout: 10000 });

    await page.goto('/admin-dashboard');
    await expect(page.locator('#home')).toHaveClass(/act/, { timeout: 10000 });
    await expect(page.locator('#admin-dashboard')).not.toHaveClass(/act/);
  });

  test('a real admin hard-refreshing /admin-dashboard directly still reaches it -- the race-condition fix does not lock out legitimate access', async ({ page, request }) => {
    const email = `gating_admin_${Date.now()}@example.com`;
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Gating Admin', email, password: 'Omari9!Falcon2', terms_accepted: true },
    }).then(r => r.json());

    // Promote to admin the same way the manual verification scripts did this
    // session -- no self-serve path exists, by design.
    const knexModule = await import('knex');
    const db = knexModule.default({ client: 'pg', connection: process.env.DATABASE_URL });
    await db('users').where({ id: reg.user.id }).update({ role: 'admin', admin_permissions: JSON.stringify(ALL_ADMIN_PERMISSIONS) });
    await db.destroy();

    // Simulate a hard refresh landing directly on the URL with only a token
    // in localStorage (not signed in via the UI this session) -- the exact
    // scenario the race condition affected.
    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/admin-dashboard');

    await expect(page.locator('#admin-dashboard')).toHaveClass(/act/, { timeout: 10000 });
    // exact: true -- the About page's video caption ("OMARI Platform
    // Overview") also lives in the DOM regardless of which page is active
    // in this single-document SPA, and a substring match resolves to both.
    await expect(page.locator('#ad-section-overview .ado-header')).toBeVisible();
  });
});
