import 'dotenv/config';
import { test, expect } from '@playwright/test';

// The hero's Buy/Rent/Stays/Land tabs only ever scoped the search box, but
// they looked like a second row of hero buttons and clicking one seemed to do
// nothing. They're now one "All | Buy | Rent | Stays | Land" switch: it always
// shows the scope in effect, the search hint follows it, and switching scope
// with something already typed re-runs the search straight away.

test.describe('hero search switch', () => {
  test('starts on All, and each scope changes the search hint', async ({ page }) => {
    await page.goto('/');
    const all = page.locator('.hstabs .hstab', { hasText: 'All' });
    const land = page.locator('.hstabs .hstab', { hasText: 'Land' });
    await expect(all).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#hs')).toHaveAttribute('placeholder', 'Search by location, property type…');

    await land.click();
    await expect(land).toHaveAttribute('aria-pressed', 'true');
    await expect(all).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('.hstabs .hstab.on')).toHaveCount(1);
    await expect(page.locator('#hs')).toHaveAttribute('placeholder', 'Search land and plots by county or town…');

    await all.click();
    await expect(page.locator('#hs')).toHaveAttribute('placeholder', 'Search by location, property type…');
    expect(await page.evaluate(() => window.getHeroMode())).toBeNull();
  });

  test('switching scope with a search typed shows results for the new scope straight away', async ({ page }) => {
    const marker = `SwitchScope${Date.now()}`;
    await page.goto('/');
    await page.fill('#hs', marker);

    await page.locator('.hstabs .hstab', { hasText: 'Stays' }).click();

    await expect(page.locator('#search-results')).toHaveClass(/act/, { timeout: 10000 });
    await expect(page.locator('#search-query-label')).toContainText(marker);
    // Stays scope: only the Stays section is shown.
    await expect(page.locator('#search-stays-section')).toBeVisible();
    await expect(page.locator('#search-properties-section')).toBeHidden();
  });

  test('the My Dashboard / Sign In button has its own look, not the gold of the other hero buttons', async ({ page }) => {
    await page.goto('/');
    const dash = page.locator('#hero-dashboard-btn');
    const browse = page.locator('.hbtns .bgo').first();
    const dashBg = await dash.evaluate(el => getComputedStyle(el).backgroundColor);
    const browseBg = await browse.evaluate(el => getComputedStyle(el).backgroundColor);
    expect(dashBg).not.toBe(browseBg);
    expect(dashBg).toBe('rgb(245, 240, 232)'); // --cream
  });
});
