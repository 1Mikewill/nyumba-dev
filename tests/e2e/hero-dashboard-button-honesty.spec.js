import 'dotenv/config';
import { test, expect } from '@playwright/test';

// The homepage hero's 4th button always said "My Dashboard" and called
// openDashboardForUser(), even for a guest who had never signed up -- for
// them it silently just opened the sign-in page, under a label implying
// they already had a dashboard. Now shows "Sign In" for a guest and "My
// Dashboard" once actually signed in, kept in sync via updateNavAuthButton()
// (auth.js) -- the same mechanism nav-account-btn already uses -- rather
// than a one-time check baked into the page's own render, which would go
// stale the moment someone signs in/out without a full page reload.
test.describe('Homepage hero dashboard button is honest about auth state', () => {
  test('a guest sees "Sign In" and it actually goes to sign-in', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#hero-dashboard-btn')).toHaveText('Sign In', { timeout: 10000 });
    await page.locator('#hero-dashboard-btn').click();
    await expect(page.locator('#signin')).toHaveClass(/act/, { timeout: 10000 });
  });

  test('a signed-in buyer sees "My Dashboard" and it opens their real dashboard', async ({ page, request }) => {
    test.setTimeout(60000);
    const email = `hero_dash_${Date.now()}@example.com`;
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Hero Dashboard Test', email, password: 'Omari9!Falcon2', phone: '0700444777', role: 'buyer', terms_accepted: true },
    }).then(r => r.json());

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/');
    await expect(page.locator('#hero-dashboard-btn')).toHaveText('My Dashboard', { timeout: 10000 });

    await page.locator('#hero-dashboard-btn').click();
    await expect(page.locator('#user-dashboard')).toHaveClass(/act/, { timeout: 10000 });
  });
});
