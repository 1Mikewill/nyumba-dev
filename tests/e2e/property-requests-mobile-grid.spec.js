import { test, expect } from '@playwright/test';

// index.html's Property Requests page used to wrap its form + results in a
// fixed display:grid;grid-template-columns:1fr 1fr with no mobile breakpoint
// -- unlike every other multi-column section in this codebase, which all
// collapse to one column under 900px (.pg, .sg, .fr, etc. in main.css).
// On a real phone width this squeezed the whole form into half the screen.

function columnCount(page) {
  return page.locator('#requests .req-grid').evaluate(
    el => getComputedStyle(el).gridTemplateColumns.split(' ').length
  );
}

test('Property Requests form+results grid collapses to one column on phone width', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => window.SP('requests'));
  await page.setViewportSize({ width: 390, height: 900 });

  // Polls instead of a fixed wait -- the viewport resize's reflow isn't on
  // a fixed clock, so a flat waitForTimeout can flake under load instead
  // of just waiting exactly as long as needed.
  await expect.poll(() => columnCount(page)).toBe(1);
  const hasHorizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  expect(hasHorizontalOverflow).toBe(false);
});

test('the same grid stays two columns on a wider, tablet-and-up viewport', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => window.SP('requests'));
  await page.setViewportSize({ width: 1024, height: 900 });

  await expect.poll(() => columnCount(page)).toBe(2);
});
