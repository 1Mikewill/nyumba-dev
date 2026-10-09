import { test, expect } from '@playwright/test';

// Regression test for a real bug found in this session: the "browse by
// county" directory (src/js/app.js's COUNTY_DIRECTORY panel) listed all 47
// counties and their towns as clickable, but browseLocation() was a stub
// that only showed a toast -- it never actually filtered anything. The
// advanced-filter Location dropdown had the same shape of gap: only 6
// hardcoded options instead of all 47 real counties.
test.describe('county filtering', () => {
  test('clicking a county in the directory actually filters the listings grid', async ({ page }) => {
    await page.goto('/');
    await page.locator('[onclick*="toggleCountyDirectory"]').first().click();
    await page.locator('#county-panel .cpcounty', { hasText: 'Kiambu' }).click();
    await expect(page.locator('#properties')).toHaveClass(/act/, { timeout: 10000 });
    await expect(page).toHaveURL(/\/for-sale\/kiambu/);
  });

  test('clicking a town resolves to its parent county, not a dead filter', async ({ page }) => {
    await page.goto('/');
    await page.locator('[onclick*="toggleCountyDirectory"]').first().click();
    // Thika is a town within Kiambu county in COUNTY_DIRECTORY -- the backend
    // only filters by county, so a town click should browse the parent county.
    await page.locator('#county-panel .cptown', { hasText: 'Thika' }).click();
    await expect(page.locator('#properties')).toHaveClass(/act/, { timeout: 10000 });
    await expect(page).toHaveURL(/\/for-sale\/kiambu/);
  });

  test('the advanced-filter Location dropdown lists all 47 counties, not a hardcoded handful', async ({ page }) => {
    await page.goto('/for-sale');
    const options = await page.locator('#adv-loc option').allTextContents();
    expect(options.length).toBeGreaterThanOrEqual(48); // "Any Location" + 47 counties
    expect(options).toContain('Turkana'); // spot-check a county far outside the old hardcoded 6
  });

  // county-typeahead.js: progressively enhances #adv-loc (and #lp-county,
  // #ab-county) into a type-to-filter combo. The real <select> stays in the
  // DOM underneath, hidden, as the actual source of truth -- this confirms
  // both that typing filters the visible list AND that picking a result
  // really sets the underlying select's value, not just the display text.
  test('typing into the Location filter narrows the list and selecting a match sets the real value', async ({ page }) => {
    await page.goto('/for-sale');
    await page.locator('button:has-text("Advanced Filters")').click();
    const input = page.locator('[data-ta-input="adv-loc"]');
    await input.click();
    await input.fill('tur');
    const list = page.locator('[data-ta-list="adv-loc"]');
    await expect(list).toContainText('Turkana');
    await expect(list).not.toContainText('Nairobi');
    await list.getByText('Turkana', { exact: true }).click();
    await expect(input).toHaveValue('Turkana');
    await expect(page.locator('#adv-loc')).toHaveValue('Turkana');
  });
});
