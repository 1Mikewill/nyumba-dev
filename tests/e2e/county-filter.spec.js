import { test, expect } from '@playwright/test';

// Regression test for a real bug found in this session: the "browse by
// county" directory (src/js/app.js's COUNTY_DIRECTORY panel) listed all 47
// counties and their towns as clickable, but browseLocation() was a stub
// that only showed a toast -- it never actually filtered anything. The
// advanced-filter Location dropdown had the same shape of gap: only 6
// hardcoded options instead of all 47 real counties.
//
// The directory itself later moved from a footer toggle/panel to the home
// hero's popular-county chip row + "+ More" search (still browseLocation()
// underneath) -- these first two cases moved with it rather than staying
// pinned to the removed footer markup.
test.describe('county filtering', () => {
  test('a guest landing on the homepage stays on the homepage', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#home')).toHaveClass(/act/);
    await expect(page.locator('#signin')).not.toHaveClass(/act/);
  });

  test('clicking a popular-county chip actually filters the listings grid', async ({ page }) => {
    await page.goto('/');
    await page.locator('.hcounty-chip', { hasText: 'Kiambu' }).click();
    await expect(page.locator('#properties')).toHaveClass(/act/, { timeout: 10000 });
    await expect(page).toHaveURL(/\/for-sale\/kiambu/);
  });

  test('the "+ More" chip reveals a real searchable county combo, and picking a result browses there', async ({ page }) => {
    await page.goto('/');
    await page.locator('#hcounty-more-chip').click();
    const input = page.locator('[data-ta-input="hcounty-select"]');
    await expect(input).toBeVisible();
    await input.fill('tur');
    const list = page.locator('[data-ta-list="hcounty-select"]');
    await expect(list).toContainText('Turkana');
    await list.getByText('Turkana', { exact: true }).click();
    await expect(page.locator('#properties')).toHaveClass(/act/, { timeout: 10000 });
    await expect(page).toHaveURL(/\/for-sale\/turkana/);
  });

  // Direct town-level browsing (the old footer directory's other half)
  // moved here too: COUNTY_DIRECTORY's towns are appended as extra options
  // on the same select, and browseLocation() already resolves a town name
  // to its parent county, so picking "Thika" should land on Kiambu.
  test('the "+ More" search also finds towns, resolving to their parent county', async ({ page }) => {
    await page.goto('/');
    await page.locator('#hcounty-more-chip').click();
    const input = page.locator('[data-ta-input="hcounty-select"]');
    await input.fill('thika');
    const list = page.locator('[data-ta-list="hcounty-select"]');
    await expect(list).toContainText('Thika');
    await list.getByText('Thika', { exact: true }).click();
    await expect(page.locator('#properties')).toHaveClass(/act/, { timeout: 10000 });
    await expect(page).toHaveURL(/\/for-sale\/kiambu/);
  });

  // After a pick, the hero should reset to its default state rather than
  // keep showing the stale search text with "+ More" hidden.
  test('picking a result resets the hero search back to its default chip-row state', async ({ page }) => {
    await page.goto('/');
    await page.locator('#hcounty-more-chip').click();
    const input = page.locator('[data-ta-input="hcounty-select"]');
    await input.fill('tur');
    await page.locator('[data-ta-list="hcounty-select"]').getByText('Turkana', { exact: true }).click();
    await expect(page.locator('#properties')).toHaveClass(/act/, { timeout: 10000 });
    await page.goBack();
    await expect(page.locator('#hcounty-more-chip')).toBeVisible();
    await expect(page.locator('#hcounty-search-wrap')).not.toHaveClass(/show/);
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
