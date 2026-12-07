import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const stylesheet = fileURLToPath(new URL('../../src/css/main.css', import.meta.url));

for (const overlay of ['account modal', 'provider dashboard', 'account modal in provider dashboard']) {
  test(`notifications appear above the ${overlay}`, async ({ page }) => {
    await page.setContent(`
      <div id="provider-portal" class="${overlay.includes('provider dashboard') ? 'open' : ''}"></div>
      <div id="m-account" class="mo ${overlay.includes('account modal') ? 'op' : ''}"></div>
      <div id="toast" class="toast show">Upload failed</div>
    `);
    await page.addStyleTag({ path: stylesheet });
    await page.addStyleTag({ content: '.toast { transition: none; }' });

    const toast = page.locator('#toast');
    await expect(toast).toBeVisible();
    expect(await toast.evaluate(el => getComputedStyle(el).pointerEvents)).toBe('none');
    const topElement = await toast.evaluate(el => {
      el.style.pointerEvents = 'auto';
      const rect = el.getBoundingClientRect();
      const top = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      el.style.removeProperty('pointer-events');
      return top?.id;
    });
    expect(topElement).toBe('toast');
  });
}
