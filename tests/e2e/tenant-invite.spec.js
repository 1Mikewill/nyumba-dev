import { expect, test } from '@playwright/test';

const user = { id: 3, name: 'Jane Tenant', email: 'tenant@example.com', role: 'buyer' };

async function mockApi(page, currentUser = null) {
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/tenant-invites/invite-token/claim') {
      return route.fulfill({ json: { message: 'Linked' } });
    }
    if (url.pathname === '/api/tenant-invites/invite-token') {
      return route.fulfill({ json: { tenant_name: 'Jane', landlord_name: 'Grace', email: user.email } });
    }
    if (url.pathname === '/api/auth/login') {
      return route.fulfill({ json: { token: 'test-auth-token', user } });
    }
    if (url.pathname === '/api/auth/me') {
      await new Promise(resolve => setTimeout(resolve, 300));
      return currentUser ? route.fulfill({ json: currentUser }) : route.fulfill({ status: 401, json: {} });
    }
    return route.fulfill({ json: [] });
  });
}

test('an invited guest signs in and accepts the invitation', async ({ page }) => {
  await mockApi(page);
  await page.goto('/?claim_invite=invite-token');
  await expect(page.locator('#claim-invite.act')).toBeVisible();
  await expect(page.locator('#claim-invite-body')).toContainText('Sign in');
  expect(new URL(page.url()).searchParams.has('claim_invite')).toBe(false);
  await page.locator('#claim-invite-body button', { hasText: 'Sign in' }).click();
  await page.locator('#si-email').fill(user.email);
  await page.locator('#si-password').fill('password');
  await page.locator('#signin button', { hasText: 'Sign In' }).click();
  await expect(page.locator('#claim-invite.act #ci-accept-btn')).toBeVisible();
  await page.locator('#ci-accept-btn').click();
  await expect(page.locator('#my-tenancy.act')).toBeVisible();
  await expect(page.locator('#my-tenancy-documents')).toContainText('No documents');
});

test('restores a signed-in account before displaying the invite', async ({ page }) => {
  await mockApi(page, user);
  await page.addInitScript(() => localStorage.setItem('omari_token', 'test-auth-token'));
  await page.goto('/?claim_invite=invite-token');
  await expect(page.locator('#claim-invite.act #ci-accept-btn')).toBeVisible();
});
