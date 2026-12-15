import { test, expect } from '@playwright/test';

// The "Your Equity account" card on a landlord's Rent Collection screen. The
// server answers are stubbed: the switch that turns the feature on is off in
// the test server.

async function openRent(page, request, equity) {
  const reg = await request.post('/api/auth/register', {
    data: { name: 'Equity Screen Landlord', email: `equity_screen_${Date.now()}_${Math.floor(Math.random() * 1000)}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700555333', role: 'landlord' },
  }).then(r => r.json());
  if (equity) await page.route('**/api/landlord/equity/account', equity);
  await page.goto('/');
  await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
  await page.goto('/landlord-dashboard');
  await page.evaluate(() => window.openLandlordPortal(true));
  await page.evaluate(() => window.ldpNav(null, 'ldp-rent'));
  await expect(page.locator('#ldp-paybill-state')).toContainText('Not connected');
}

test('a landlord sees nothing about Equity while it is switched off', async ({ page, request }) => {
  await openRent(page, request);
  await expect(page.locator('#ldp-equity-card')).toBeHidden();
});

test('a landlord sets up Equity notices and sees the password once', async ({ page, request }) => {
  const account = { id: 1, url: 'https://omariplatform.co.ke/api/jenga/ipn/abc123', username: 'omari-abc123', verification_state: 'unverified', auto_allocate_enabled: false, last_notice_at: null };
  let created = false;
  await openRent(page, request, route => {
    if (route.request().method() === 'POST') {
      created = true;
      return route.fulfill({ status: 201, json: { account, password: 'shown-only-once-123456' } });
    }
    return route.fulfill({ json: { enabled: true, account: created ? account : null } });
  });

  const card = page.locator('#ldp-equity-card');
  await card.getByRole('button', { name: 'Set up Equity notices' }).click();

  await expect(card).toContainText('https://omariplatform.co.ke/api/jenga/ipn/abc123');
  await expect(card).toContainText('omari-abc123');
  await expect(card).toContainText('shown-only-once-123456');
  await expect(card).toContainText('No notice received yet');
  await expect(card).toContainText('OMARI will check this account');

  await page.reload();
  await page.evaluate(() => window.openLandlordPortal(true));
  await page.evaluate(() => window.ldpNav(null, 'ldp-rent'));
  await expect(card).toContainText('omari-abc123');
  await expect(card).not.toContainText('shown-only-once-123456');
});
