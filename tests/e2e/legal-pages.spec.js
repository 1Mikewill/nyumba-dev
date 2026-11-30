import { test, expect } from '@playwright/test';

// The footer's Privacy Policy / Terms of Service links used to be placeholder
// toasts ("Privacy policy opening…") with no real document behind them at
// all. Both now open a real modal with the real, counsel-reviewed text --
// no internal draft/open-items banner shown to users; that status is
// tracked on the ops board instead, not surfaced on a public legal page.

test('Privacy Policy opens a real modal with real content, not a toast', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => window.SP('home'));
  await expect(page.locator('#ft')).toBeVisible();
  // The signup/sign-in pages' own inline consent disclosure text also links
  // to "Privacy Policy" now (several times over), so a page-wide getByText()
  // is no longer unique -- scope to the footer link this test is about.
  await page.locator('#ft').getByText('Privacy Policy', { exact: true }).click();
  await expect(page.locator('#m-privacy')).toBeVisible();
  await expect(page.locator('#m-privacy')).toContainText('Data Protection Act');
  await expect(page.locator('#m-privacy')).not.toContainText('Reviewed by counsel');
});

test('Terms of Service opens a real modal with real content, not a toast', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => window.SP('home'));
  await expect(page.locator('#ft')).toBeVisible();
  await page.locator('#ft').getByText('Terms of Service', { exact: true }).click();
  await expect(page.locator('#m-terms')).toBeVisible();
  await expect(page.locator('#m-terms')).toContainText('Governing Law');
  await expect(page.locator('#m-terms')).not.toContainText('Reviewed by counsel');
});
