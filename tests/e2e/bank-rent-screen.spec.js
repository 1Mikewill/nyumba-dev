import { test, expect } from '@playwright/test';

// The "Your Equity account" / "Your KCB account" cards on a landlord's Rent
// Collection screen. The server's answers are stubbed: the switches that turn
// each bank on are off in the test server.

const EQUITY_ACCOUNT = { id: 1, provider: 'equity', url: 'https://omariplatform.co.ke/api/jenga/ipn/abc123', username: 'omari-abc123', verification_state: 'unverified', auto_allocate_enabled: false, last_notice_at: null };
const KCB_ACCOUNT = { id: 2, provider: 'kcb', url: 'https://omariplatform.co.ke/api/kcb/ipn/def456', username: null, verification_state: 'verified', auto_allocate_enabled: false, last_notice_at: '2026-12-15T08:00:00Z' };

async function openRent(page, request, banks) {
  const reg = await request.post('/api/auth/register', {
    data: { name: 'Bank Screen Landlord', email: `bank_screen_${Date.now()}_${Math.floor(Math.random() * 1000)}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700555333', role: 'landlord' },
  }).then(r => r.json());
  if (banks) await page.route('**/api/landlord/bank/**', banks);
  await page.goto('/');
  await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
  await page.goto('/landlord-dashboard');
  await page.evaluate(() => window.openLandlordPortal(true));
  await page.evaluate(() => window.ldpNav(null, 'ldp-rent'));
  await expect(page.locator('#ldp-paybill-state')).toContainText('Not connected');
}

test('a landlord sees nothing about banks while they are switched off', async ({ page, request }) => {
  await openRent(page, request);
  await expect(page.locator('#ldp-bank-cards .ldp-card')).toHaveCount(0);
});

test('a landlord sets up Equity notices and sees the password once', async ({ page, request }) => {
  let created = false;
  await openRent(page, request, route => {
    const url = route.request().url();
    if (url.endsWith('/equity/account') && route.request().method() === 'POST') {
      created = true;
      return route.fulfill({ status: 201, json: { account: EQUITY_ACCOUNT, password: 'shown-only-once-123456' } });
    }
    return route.fulfill({ json: { banks: [{ provider: 'equity', label: 'Equity', uses_login: true, account: created ? EQUITY_ACCOUNT : null }] } });
  });

  const card = page.locator('#ldp-bank-card-equity');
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

test('KCB shows an address only, and no username or password', async ({ page, request }) => {
  await openRent(page, request, route => route.fulfill({
    json: { banks: [{ provider: 'kcb', label: 'KCB', uses_login: false, account: KCB_ACCOUNT }] },
  }));

  const card = page.locator('#ldp-bank-card-kcb');
  await expect(card).toContainText('Your KCB account');
  await expect(card).toContainText('https://omariplatform.co.ke/api/kcb/ipn/def456');
  await expect(card).toContainText('buni@kcbgroup.com');
  await expect(card).toContainText('Last notice');
  await expect(card.getByText('Username')).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'New password' })).toHaveCount(0);
  await expect(card.getByRole('checkbox')).toBeVisible(); // verified, so automatic matching can be chosen
});

test('both banks show side by side', async ({ page, request }) => {
  await openRent(page, request, route => route.fulfill({
    json: { banks: [
      { provider: 'equity', label: 'Equity', uses_login: true, account: null },
      { provider: 'kcb', label: 'KCB', uses_login: false, account: null },
    ] },
  }));
  await expect(page.getByRole('button', { name: 'Set up Equity notices' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Set up KCB notices' })).toBeVisible();
});
