import { test, expect } from '@playwright/test';

// The Paybill screen's layout depends on the account's state. The three Paybill
// reads are stubbed so each state can be shown without calling Safaricom.
const RECEIPT = {
  id: 1, receipt_number: 'TLA1234567', amount: 8000, bill_ref_raw: 'B4', phone_masked: '2547••••12',
  created_at: '2026-12-01T08:00:00Z', status: 'review', verification_state: 'verified',
  review_reason: 'no_exact_invoice_reference', allocated_amount: 0, unallocated_amount: 8000,
};

async function openRent(page, request, { account, receipts = [] }) {
  const reg = await request.post('/api/auth/register', {
    data: { name: 'Rent Screen Landlord', email: `rent_screen_${Date.now()}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700555111', role: 'landlord' },
  }).then(r => r.json());
  await page.route('**/api/landlord/mpesa/account', route => route.fulfill({ json: { account } }));
  await page.route('**/api/landlord/mpesa/receipts', route => route.fulfill({ json: { receipts } }));
  await page.route('**/api/landlord/mpesa/review', route => route.fulfill({ json: { receipts } }));
  await page.goto('/');
  await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
  await page.goto('/landlord-dashboard');
  await page.evaluate(() => window.openLandlordPortal(true));
  await page.evaluate(() => window.ldpNav(null, 'ldp-rent'));
}

test('a landlord with no Paybill sees only the setup form', async ({ page, request }) => {
  await openRent(page, request, { account: null });
  await expect(page.locator('#ldp-paybill-state')).toContainText('Not connected');
  await expect(page.getByLabel('Paybill number')).toBeVisible();
  await expect(page.locator('#ldp-paybill-payments-card')).toBeHidden();
  await expect(page.locator('#ldp-paybill-review-card')).toBeHidden();
  await expect(page.getByText('Done For You')).toHaveCount(0);
});

test('a working Paybill hides setup and shows payments as cards on a phone', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openRent(page, request, {
    account: { id: 1, shortcode: '600123', registration_status: 'registered', verification_state: 'verified', auto_allocate_enabled: false },
    receipts: [RECEIPT],
  });
  await expect(page.locator('#ldp-paybill-state')).toContainText('Working');
  await expect(page.locator('#ldp-paybill-setup')).toBeHidden();
  await expect(page.locator('#ldp-paybill-review')).toContainText('does not match any rent');
  await expect(page.getByRole('button', { name: 'Match to rent' })).toBeVisible();
  await expect(page.locator('.ldp-pay-table thead')).toBeHidden();
  const overflow = await page.locator('#ldp-paybill-payments-card').evaluate(el => {
    const table = el.querySelector('table');
    return table.scrollWidth - table.parentElement.clientWidth;
  });
  expect(overflow).toBeLessThanOrEqual(1);
});

test('a landlord sees the house code, is stopped from reusing it, and gets payment instructions ready to send', async ({ page, request }) => {
  const reg = await request.post('/api/auth/register', {
    data: { name: 'Code Landlord', email: `rent_code_${Date.now()}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700555222', role: 'landlord' },
  }).then(r => r.json());
  const auth = { Authorization: `Bearer ${reg.token}` };
  const listing = await request.post('/api/listings', {
    headers: auth, data: { title: 'Code Block', type: 'rent', county: 'Nairobi', town: 'Kilimani', price: 8000 },
  }).then(r => r.json());
  for (const [name, unit_label] of [['John Otieno', 'B4'], ['Mary Wanjiru', 'C2']]) {
    const added = await request.post('/api/landlord/tenants', {
      headers: auth, data: { listing_id: listing.id, name, phone: '0700111222', monthly_rent: 8000, unit_label },
    });
    expect(added.ok()).toBeTruthy();
  }
  await page.route('**/api/landlord/mpesa/account', route => route.fulfill({
    json: { account: { id: 1, shortcode: '600123', registration_status: 'registered', verification_state: 'verified' } },
  }));
  await page.goto('/');
  await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
  await page.goto('/landlord-dashboard');
  await page.evaluate(() => window.openLandlordPortal(true));
  await page.evaluate(() => window.ldpNav(null, 'ldp-tenants'));

  const john = page.locator('.ldp-tenant-card').filter({ hasText: 'John Otieno' });
  const mary = page.locator('.ldp-tenant-card').filter({ hasText: 'Mary Wanjiru' });
  await expect(john).toContainText('Payment code: B4');

  page.once('dialog', dialog => dialog.accept('b-4'));
  await mary.getByRole('button', { name: 'Change' }).click();
  await expect(page.getByText('Another tenant already uses')).toBeVisible();
  await expect(mary).toContainText('Payment code: C2');

  page.once('dialog', dialog => dialog.accept('a-c2'));
  await mary.getByRole('button', { name: 'Change' }).click();
  await expect(mary).toContainText('Payment code: A-C2');

  await john.getByRole('button', { name: /Payment instructions/ }).click();
  await expect(page.locator('#ldp-msg-input')).toHaveValue(/Business number: 600123\. Account number: B4\./);
});
