import { test, expect } from '@playwright/test';

// A returning user whose saved session was still being checked used to be
// treated as a guest: the sign-in form opened, the check then succeeded, and
// nothing moved them off it. No database needed: /api/auth/me is mocked.
const USER = { id: 1, name: 'Returning User', email: 'returning@example.com', role: 'buyer' };

async function open(page, path, { status = 200, delay = 1500 } = {}) {
  await page.addInitScript(() => localStorage.setItem('omari_token', 'saved'));
  await page.route('**/api/auth/me', async route => {
    await new Promise(r => setTimeout(r, delay));
    await route.fulfill({ status, json: status === 200 ? USER : { error: 'Invalid or expired token' } });
  });
  await page.goto(path);
  await page.waitForFunction(() => window.SP);
}

for (const path of ['/signin', '/signup']) {
  test(`opening ${path} with a valid session goes to the dashboard`, async ({ page }) => {
    await open(page, path);
    await expect(page.locator('#user-dashboard')).toHaveClass(/\bact\b/, { timeout: 10000 });
  });
}

test('tapping Account before the session check finishes opens the account page', async ({ page }) => {
  await open(page, '/');
  await page.evaluate(() => window.SP('my-account'));
  await expect(page.locator('#my-account')).toHaveClass(/\bact\b/, { timeout: 10000 });
});

test('going elsewhere while waiting is respected', async ({ page }) => {
  await open(page, '/');
  await page.evaluate(() => { window.SP('my-account'); window.SP('about'); });
  await expect(page.locator('#nav-account-btn')).toHaveText(/Account/, { timeout: 10000 });
  await expect(page.locator('#about')).toHaveClass(/\bact\b/);
});

test('an expired session still gets the sign-in form', async ({ page }) => {
  await open(page, '/', { status: 401 });
  await page.evaluate(() => window.SP('my-account'));
  await expect(page.locator('#signin')).toHaveClass(/\bact\b/, { timeout: 10000 });
});
