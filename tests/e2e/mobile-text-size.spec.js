import { test, expect } from '@playwright/test';

// On a phone no text on the homepage is under 12px and the page does not scroll
// sideways. Wider screens keep their own sizes.

const tooSmall = () => [...document.querySelectorAll('body *')]
  .filter(e => e.offsetParent && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())
    && parseFloat(getComputedStyle(e).fontSize) < 12)
  .map(e => `${e.className || e.tagName}: ${e.textContent.trim().slice(0, 30)}`);

test('homepage text is readable on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.locator('#g-home .pc').first()).toBeVisible({ timeout: 15000 });
  expect(await page.evaluate(tooSmall)).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test('wider screens keep their sizes', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await expect(page.locator('#ft .fct').first()).toBeVisible();
  expect(await page.locator('#ft .fct').first().evaluate(e => parseFloat(getComputedStyle(e).fontSize))).toBeLessThan(12);
});
