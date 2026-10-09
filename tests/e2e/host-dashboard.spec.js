import 'dotenv/config';
import { test, expect } from '@playwright/test';

// First real e2e coverage for the host role (brainstormed, then planned,
// then built in this session): a host is a hotel/corporate-stays operator,
// formalizing what the app already informally called "a host" (any agent/
// landlord with a stay-type listing). This pass is deliberately scoped to
// the rooms side only -- reuses the multi-unit-type buildings feature
// unchanged (a hotel IS a building, a room type IS a unit type) rather than
// building new backend. Corporate facilities/bookable services are a
// separate, later slice.
test.describe('Host role and Host Dashboard', () => {
  test('a host signs up, reaches their own dashboard, and adding a property shows up there', async ({ page, request }) => {
    test.setTimeout(60000);
    const email = `host_test_${Date.now()}@example.com`;
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Host Test User', email, password: 'Omari9!Falcon2', phone: '0700444333', role: 'host' },
    }).then(r => r.json());
    expect(reg.user.role).toBe('host');

    // Same proven pattern as the existing admin dashboard-gating test: a
    // token in localStorage, then a direct navigation -- exercises the real
    // restoreSession() -> /api/auth/me round trip, not a stand-in.
    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/host-dashboard');
    await expect(page.locator('#host-dashboard')).toHaveClass(/act/, { timeout: 10000 });
    await expect(page.locator('#host-dashboard')).toContainText('Host');
    await expect(page.locator('#host-stats-row')).toBeVisible();

    // Add a property with one room type, the exact same modal/flow a
    // landlord uses for a multi-unit-type building -- unchanged code path.
    await page.locator('button:has-text("Add a Property")').click();
    await expect(page.locator('#m-add-building')).toHaveClass(/op/);
    await page.fill('#ab-title', 'E2E Test Hotel');
    await page.selectOption('#ab-county', 'Nairobi');
    await page.fill('#ab-town', 'Westlands');
    await page.locator('#m-add-building button:has-text("+ Add Unit Type")').click();
    const card = page.locator('#ab-unit-types > div').first();
    await card.locator('input[placeholder="e.g. Bedsitter"]').fill('Standard Room');
    await card.locator('input[placeholder="e.g. 8000"]').fill('6500');
    await page.locator('#ab-submit-btn').click();

    await expect(page.locator('#m-add-building')).not.toHaveClass(/op/, { timeout: 10000 });
    await expect(page.locator('#host-props-full')).toContainText('E2E Test Hotel', { timeout: 10000 });
    await expect(page.locator('#host-props-full')).toContainText('Standard Room');
    await expect(page.locator('#host-props-full')).toContainText('6,500');
  });

  test('a buyer hitting /host-dashboard directly is redirected home, not shown the shell', async ({ page, request }) => {
    const email = `buyer_hostcheck_${Date.now()}@example.com`;
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Buyer Test', email, password: 'Omari9!Falcon2' },
    }).then(r => r.json());

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/host-dashboard');
    await page.waitForTimeout(800);
    await expect(page.locator('#host-dashboard')).not.toHaveClass(/act/);
    await expect(page.locator('#home')).toHaveClass(/act/);
  });
});
