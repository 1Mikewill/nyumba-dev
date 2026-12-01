import 'dotenv/config';
import { test, expect } from '@playwright/test';

// The nav "Account" button used to navigate straight to the signed-in
// user's dashboard -- the real profile panel (name/phone/photo, push
// notifications, sign out) was only reachable one click deeper, from inside
// a dashboard's own avatar. Raised directly by the user: "Account" should
// mean profile, not dashboard. A guest has nothing to show, so that path is
// unchanged. Mobile's own "Dashboard" entry (renamed from "My Account" in an
// earlier pass, also raised directly by the user) is left as-is -- it
// already correctly says what it does -- and gets a separate, new "Profile"
// entry instead of reusing it, so neither fix undoes the other.
test.describe('Nav Account button opens the real profile panel', () => {
  test('a guest clicking Account still goes to sign-in, not a broken panel', async ({ page }) => {
    await page.goto('/');
    await page.locator('#nav-account-btn').click();
    await expect(page.locator('#signin')).toHaveClass(/act/, { timeout: 10000 });
    await expect(page.locator('#m-account')).toHaveCount(0);
  });

  test('a signed-in buyer clicking Account opens the profile panel, not the dashboard', async ({ page, request }) => {
    test.setTimeout(60000);
    const email = `acct_panel_${Date.now()}@example.com`;
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Account Panel Test', email, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700555888', role: 'buyer' },
    }).then(r => r.json());

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/');
    await expect(page.locator('#nav-account-btn')).toContainText('Account', { timeout: 10000 });

    await page.locator('#nav-account-btn').click();
    await expect(page.locator('#m-account')).toHaveClass(/op/, { timeout: 5000 });
    await expect(page.locator('#m-account')).toContainText('Account Panel Test');
    // Did NOT navigate away to the dashboard page underneath.
    await expect(page.locator('#user-dashboard')).not.toHaveClass(/act/);

    // The panel's own "Go to Dashboard" still reaches it from here.
    await page.locator('#m-account button:has-text("Go to Dashboard")').click();
    await expect(page.locator('#user-dashboard')).toHaveClass(/act/, { timeout: 10000 });
    await expect(page.locator('#m-account')).not.toHaveClass(/op/);
  });

  test('mobile menu has Dashboard and Profile as two separate real entries', async ({ page, request }) => {
    test.setTimeout(60000);
    const email = `acct_panel_mobile_${Date.now()}@example.com`;
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Account Panel Mobile', email, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700555999', role: 'buyer' },
    }).then(r => r.json());

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/');
    await page.locator('.hbg2').click();
    await expect(page.locator('#nav-account-btn-mobile')).toContainText('Dashboard', { timeout: 10000 });
    await expect(page.locator('#nav-profile-btn-mobile')).toBeVisible();

    await page.locator('#nav-profile-btn-mobile').click();
    await expect(page.locator('#m-account')).toHaveClass(/op/, { timeout: 5000 });
    await expect(page.locator('#m-account')).toContainText('Account Panel Mobile');
  });
});
