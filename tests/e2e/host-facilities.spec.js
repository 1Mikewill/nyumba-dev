import 'dotenv/config';
import { test, expect } from '@playwright/test';

// Step 5 of the real multi-item facilities catalog: the Host Dashboard's
// Facilities section. Covers the full real flow -- a host with no provider
// profile yet registers one and adds a facility in the same submit (the
// "skip the shell fields if it already exists" modal mirrors the Add-a-
// Building modal, but here it's the FIRST-time case that matters most,
// since registering a facilities profile is optional and separate from
// having a host account at all).
test.describe('Host Dashboard — Facilities', () => {
  test('a host with no facilities profile registers one and adds a facility, and it shows up', async ({ page, request }) => {
    test.setTimeout(60000);
    const email = `host_fac_test_${Date.now()}@example.com`;
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Host Facilities Test', email, password: 'Omari9!Falcon2', phone: '0700555666', role: 'host' },
    }).then(r => r.json());

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/host-dashboard');
    await expect(page.locator('#host-dashboard')).toHaveClass(/act/, { timeout: 10000 });

    // Facilities now lives in its own sidebar section (the Host Dashboard
    // moved onto the same real portal shell the other four roles use) --
    // its nav group starts collapsed, same as every other portal's
    // non-default groups, so expand it before reaching the content.
    await page.locator('#host-portal .ldp-nav-label:has-text("Business")').click();
    await page.locator('#host-portal .ldp-nav-item:has-text("Facilities")').click();
    await expect(page.locator('#hd-facilities')).toHaveClass(/active/);

    // No profile yet -- confirm the honest empty state, not a false "0 items".
    await expect(page.locator('#host-facilities-full')).toContainText('No facilities registered yet', { timeout: 10000 });

    await page.locator('button:has-text("Add a Facility")').click();
    await expect(page.locator('#m-add-facility')).toHaveClass(/op/);
    await expect(page.locator('#fac-modal-title')).toHaveText('Register Facilities');
    await expect(page.locator('#fac-profile-fields')).toBeVisible();

    await page.fill('#fac-name', 'E2E Test Conferencing');
    await page.fill('#fac-phone', '0700555666');
    await page.fill('#fac-location', 'Westlands, Nairobi');
    await page.locator('#m-add-facility button:has-text("+ Add Facility")').click();
    const card = page.locator('#fac-items > div').first();
    await card.locator('input[placeholder="e.g. Boardroom"]').fill('Boardroom');
    await card.locator('input[placeholder="e.g. 2000"]').fill('2000');
    await page.locator('#fac-submit-btn').click();

    await expect(page.locator('#m-add-facility')).not.toHaveClass(/op/, { timeout: 10000 });
    await expect(page.locator('#host-facilities-full')).toContainText('E2E Test Conferencing', { timeout: 10000 });
    await expect(page.locator('#host-facilities-full')).toContainText('Boardroom');
    await expect(page.locator('#host-facilities-full')).toContainText('2,000');

    // Reopen the modal: now the profile exists, so it should skip straight
    // to adding another item instead of re-asking for the business details.
    await page.locator('button:has-text("Add a Facility")').click();
    await expect(page.locator('#fac-modal-title')).toHaveText('Add Facility', { timeout: 10000 });
    await expect(page.locator('#fac-profile-fields')).toBeHidden();
    await expect(page.locator('#fac-adding-to-label')).toContainText('E2E Test Conferencing');
  });
});
