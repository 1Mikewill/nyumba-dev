import 'dotenv/config';
import { test, expect } from '@playwright/test';

// The homepage's "Who OMARI is for" cards each have a "Get Started as <role>"
// button. The cards now show only to signed-out visitors (see
// tests/e2e/home-page-trim.spec.js), so a guest is the only one who can click
// them here. What a signed-in user would get from personaEntryAction() (their
// own dashboard, or a "no access" message for another role) stays covered by
// its unit tests in tests/routing.test.js.
test.describe('"Get Started as <role>" cards', () => {
  test('a guest clicking "Get Started as a Host" still lands on signup with Host preselected', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Get Started as a Host →' }).click();

    await expect(page.locator('#signup')).toHaveClass(/act/, { timeout: 10000 });
    await expect(page.locator('#su-role')).toHaveValue('host');
  });
});
