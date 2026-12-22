import { test, expect } from '@playwright/test';

// Smoke test / template for future e2e coverage: sign up, save a real
// property, reload, and confirm the save survived -- exercises the full
// stack (real Express API + real Postgres) through the actual DOM/onclick
// wiring, which is the realistic testing path for this architecture (see
// docs/ROADMAP.md / Phase 4 notes).
test('sign up, save a real property, and confirm it persists after reload', async ({ page }) => {
  const email = `e2e_${Date.now()}@example.com`;

  await page.goto('/signup');
  await page.locator('#su-name').fill('E2E Test User');
  await page.locator('#su-email').fill(email);
  await page.locator('#su-phone').fill('0700000000');
  await page.locator('#su-password').fill('Omari9!Falcon2');
  // The role list has no default since 2026-12-16: everyone picks one.
  await page.locator('#su-role').selectOption('buyer');
  await page.locator('#su-terms-accept').check();
  await page.getByRole('button', { name: 'Create Account' }).click();

  // Successful sign-up redirects to the buyer dashboard.
  await expect(page.locator('#user-dashboard')).toHaveClass(/act/, { timeout: 10000 });

  await page.goto('/for-sale');
  // Scoped to the properties-page grid specifically -- the home page also
  // renders a "featured listings" strip using the same card markup, and it
  // stays present (just hidden) in the DOM after a direct /for-sale load.
  const firstCard = page.locator('#g-props .pc[data-pid]').first();
  await expect(firstCard).toBeVisible({ timeout: 10000 });
  const listingId = await firstCard.getAttribute('data-pid');
  // The same listing can also appear in the home page's "featured" strip
  // (kept in the DOM, just hidden), which reuses the same element id --
  // scope to the properties-page grid to target the one visible instance.
  const heart = page.locator(`#g-props #rfv-${listingId}`);

  await expect(heart).toHaveText('♡'); // not saved yet
  await heart.click();
  await expect(heart).toHaveText('♥'); // optimistic UI update
  await expect(heart).toHaveCSS('color', 'rgb(230, 57, 70)'); // red

  await page.reload();
  const heartAfterReload = page.locator(`#g-props #rfv-${listingId}`);
  await expect(heartAfterReload).toBeVisible({ timeout: 10000 });
  await expect(heartAfterReload).toHaveText('♥'); // still saved server-side, not just in local state
  // Still red after the cards are drawn again (it used to turn black).
  await expect(heartAfterReload).toHaveCSS('color', 'rgb(230, 57, 70)');
  await heartAfterReload.hover();
  await expect(heartAfterReload).toHaveCSS('color', 'rgb(230, 57, 70)');
  // Leaving and coming back draws the cards again; still red.
  await page.goto('/');
  await page.goto('/for-sale');
  await expect(page.locator(`#g-props #rfv-${listingId}`)).toHaveCSS('color', 'rgb(230, 57, 70)', { timeout: 10000 });
});
