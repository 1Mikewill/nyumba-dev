import { test, expect } from '@playwright/test';

// The homepage "Latest Insights" strip used to show three hard-coded cards;
// it now shows exactly one (blog.js FEATURED_ARTICLE_ID), and the rest of the
// guides live on the "All articles" page. The articles themselves were
// rewritten as detailed, sourced guides with a real reader (headings, lists,
// sources that open in a new tab), a working category filter, shareable
// /?article=<id> links, and a button into the real mortgage calculator.

test.describe('Latest Insights and the All articles page', () => {
  test('the homepage shows exactly one insight, and it opens the full article', async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => window.SP('home'));
    const cards = page.locator('#home-latest-insight .blog-card');
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toContainText('KMRC home loans');

    await cards.first().click();
    const modal = page.locator('#m-blog');
    await expect(modal).toBeVisible();
    await expect(modal.locator('.ba-title')).toHaveText(/KMRC home loans/);
    await expect(modal.locator('.ba-checked')).toContainText('Facts checked');
    expect(await modal.locator('h3.ba-h').count()).toBeGreaterThan(3);
    await expect(modal.locator('.blog-article a[href^="https://"]').first()).toHaveAttribute('target', '_blank');
  });

  test('All articles lists every guide, and the category chips filter it', async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => window.SP('home'));
    await page.getByRole('button', { name: 'All articles →', exact: true }).click();
    await expect(page.locator('#blog')).toBeVisible();
    const grid = page.locator('#blog-grid .blog-card');
    await expect(grid).toHaveCount(4);

    const chips = page.locator('#blog-filters');
    await chips.getByRole('button', { name: 'Financing', exact: true }).click();
    await expect(grid).toHaveCount(1);
    await expect(page.locator('#blog-filters .fc.on')).toHaveText('Financing');
    await chips.getByRole('button', { name: 'All', exact: true }).click();
    await expect(grid).toHaveCount(4);
  });

  test('a shared article link opens that article over the blog page', async ({ page }) => {
    await page.goto('/?article=b2');
    const modal = page.locator('#m-blog');
    await expect(modal).toBeVisible();
    await expect(modal.locator('.ba-title')).toHaveText(/Ardhi Sasa/);
    // The param is consumed, so closing the article and sharing the page URL
    // doesn't keep reopening it.
    await expect(page).toHaveURL(url => !url.search.includes('article='));
    await modal.getByRole('button', { name: '← All articles', exact: true }).click();
    await expect(modal).toBeHidden();
    await expect(page.locator('#blog')).toBeVisible();
  });

  test('the rent-vs-buy guide opens the real mortgage calculator', async ({ page }) => {
    await page.goto('/?article=b5');
    const modal = page.locator('#m-blog');
    await expect(modal).toBeVisible();
    await modal.getByRole('button', { name: /Mortgage calculator/ }).click();
    await expect(page.locator('#m-mortg')).toBeVisible();
    await expect(modal).toBeHidden();
  });
});
