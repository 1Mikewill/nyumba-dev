import { test, expect } from '@playwright/test';

// index.html's Property Requests page used to wrap its form + results in a
// fixed display:grid;grid-template-columns:1fr 1fr with no mobile breakpoint
// -- unlike every other multi-column section in this codebase, which all
// collapse to one column under 900px (.pg, .sg, .fr, etc. in main.css).
// On a real phone width this squeezed the whole form into half the screen.

test('Property Requests form+results grid collapses to one column on phone width', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => window.SP('requests'));
  await page.setViewportSize({ width: 390, height: 900 });
  await page.waitForTimeout(300);

  const columns = await page.locator('#requests .req-grid').evaluate(
    el => getComputedStyle(el).gridTemplateColumns.split(' ').length
  );
  expect(columns).toBe(1);
  const hasHorizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  expect(hasHorizontalOverflow).toBe(false);
});

test('the same grid stays two columns on a wider, tablet-and-up viewport', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => window.SP('requests'));
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.waitForTimeout(300);

  const columns = await page.locator('#requests .req-grid').evaluate(
    el => getComputedStyle(el).gridTemplateColumns.split(' ').length
  );
  expect(columns).toBe(2);
});
