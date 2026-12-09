import 'dotenv/config';
import { test, expect } from '@playwright/test';

// On a phone the homepage used to spend several screens on two things: four
// diaspora feature tiles under "Investing from the diaspora?", and the
// "Who OMARI is for" role cards. The tiles are gone everywhere; the role
// cards show only to signed-out visitors, and follow sign-in and sign-out
// without a reload.

test.use({ viewport: { width: 390, height: 844 } });

async function registerBuyer(request) {
  const email = `home_trim_${Date.now()}_${Math.floor(Math.random() * 1e6)}@example.com`;
  const res = await request.post('/api/auth/register', {
    data: { name: 'Home Trim Buyer', email, password: 'Omari9!Falcon2', phone: '0700555666', role: 'buyer', terms_accepted: true },
  });
  expect(res.ok()).toBeTruthy();
  return res.json();
}

test('the diaspora card keeps its text and button but has no feature tiles', async ({ page }) => {
  await page.goto('/');
  const card = page.locator('#home .diaspora-banner');
  await expect(card).toContainText('Investing from the diaspora?');
  await expect(card.getByRole('button', { name: 'Learn More →' })).toBeVisible();
  for (const title of ['Virtual Viewings', 'USD/GBP Pricing', 'Title Deed Checks', 'Legal Escrow']) {
    await expect(page.locator('#home').getByText(title, { exact: true })).toHaveCount(0);
  }
});

test('"Who OMARI is for" shows signed out, hides once signed in, and returns after signing out', async ({ page, request }) => {
  await page.goto('/');
  const roles = page.locator('#home-roles');
  await expect(roles).toBeVisible();
  await expect(roles).toContainText('Who OMARI is for');

  const reg = await registerBuyer(request);
  await page.evaluate(t => localStorage.setItem('omari_token', t), reg.token);
  await page.goto('/');
  await page.waitForFunction(() => !!window.currentUser, null, { timeout: 10000 });
  await page.evaluate(() => window.SP('home'));
  await expect(page.locator('#home')).toHaveClass(/act/);
  await expect(roles).toBeHidden();

  // Sign out in place, no reload: the cards come back.
  await page.evaluate(() => window.handleSignOut());
  await page.waitForFunction(() => !window.currentUser);
  await page.evaluate(() => window.SP('home'));
  await expect(roles).toBeVisible();
});
