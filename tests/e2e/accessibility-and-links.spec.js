import { test, expect } from '@playwright/test';

// Homepage basics for screen readers, keyboards and search engines: named
// search boxes, real links, heading order, and a blog card that keeps its
// article structure.

test('search boxes are named, links are real and headings are in order', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('textbox', { name: 'Location' })).toBeVisible();
  await expect(page.locator('#hs-fields').getByRole('button', { name: 'Bedrooms' })).toBeVisible();
  await expect(page.locator('#hs-fields').getByRole('button', { name: 'Price' })).toBeVisible();
  await expect(page.locator('a.logo').first()).toHaveAttribute('href', '/');
  await expect(page.locator('a.abt-scroll-link')).toHaveAttribute('href', '#abt-numbers');
  await expect(page.locator('#home .diaspora-body h2')).toHaveText('Investing from the diaspora?');
  await expect(page.locator('#home .diaspora-body h3')).toHaveCount(0);
});

test('the blog card is an article with a button that opens it from the keyboard', async ({ page }) => {
  await page.goto('/');
  const card = page.locator('#home-latest-insight article.blog-card');
  await expect(card).not.toHaveAttribute('role', 'button');
  await card.locator('button.blog-title-btn').press('Enter');
  await expect(page.locator('#m-blog')).toBeVisible();
});
