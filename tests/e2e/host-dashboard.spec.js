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

    // Add a property with TWO room types -- a real hotel building, which is
    // what exercises the grouped-under-one-building render path
    // (submitBuilding() in app.js only skips the building wrapper when
    // there's exactly one unit type; see the single-listing test below for
    // that other path). Scoped to #host-dashboard: the list-property page's
    // own CTA uses the same "Add a Property" text and is still in the DOM
    // (just inactive), so an unscoped locator matches both.
    await page.locator('#host-dashboard button:has-text("Add a Property")').click();
    await expect(page.locator('#m-add-building')).toHaveClass(/op/);
    // A host's type choice is pre-set to Stay and hidden, not asked for.
    await expect(page.locator('#ab-type-wrap')).toBeHidden();
    await page.fill('#ab-title', 'E2E Test Hotel');
    // #ab-county is progressively enhanced by county-typeahead.js -- the
    // real <select> is hidden, so drive it through its visible input/list.
    await page.locator('[data-ta-input="ab-county"]').click();
    await page.locator('[data-ta-input="ab-county"]').fill('Nairobi');
    await page.locator('[data-ta-list="ab-county"]').getByText('Nairobi', { exact: true }).click();
    await page.fill('#ab-town', 'Westlands');
    await page.locator('#m-add-building button:has-text("+ Add Unit Type")').click();
    await page.locator('#m-add-building button:has-text("+ Add Unit Type")').click();
    const cards = page.locator('#ab-unit-types > div');
    await cards.nth(0).locator('input[placeholder="e.g. Bedsitter"]').fill('Standard Room');
    await cards.nth(0).locator('input[placeholder="e.g. 8000"]').fill('6500');
    await cards.nth(1).locator('input[placeholder="e.g. Bedsitter"]').fill('Executive Suite');
    await cards.nth(1).locator('input[placeholder="e.g. 8000"]').fill('12000');
    await page.locator('#ab-submit-btn').click();

    await expect(page.locator('#m-add-building')).not.toHaveClass(/op/, { timeout: 10000 });
    await expect(page.locator('#host-props-full')).toContainText('E2E Test Hotel', { timeout: 10000 });
    await expect(page.locator('#host-props-full')).toContainText('Standard Room');
    await expect(page.locator('#host-props-full')).toContainText('6,500');
    await expect(page.locator('#host-props-full')).toContainText('Executive Suite');
    await expect(page.locator('#host-props-full')).toContainText('12,000');
  });

  // The other half of the same change: one unit type is a real standalone
  // listing now, with no building wrapper at all -- not a one-room
  // "building", which is what every single-unit submission used to create
  // before "Add a Property" absorbed "+ Add to OMARI"'s job.
  test('a host adding just one unit type gets a plain standalone listing, not a one-room building', async ({ page, request }) => {
    test.setTimeout(60000);
    const email = `host_standalone_${Date.now()}@example.com`;
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Host Standalone Test', email, password: 'Omari9!Falcon2', phone: '0700111222', role: 'host' },
    }).then(r => r.json());

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/host-dashboard');
    await expect(page.locator('#host-dashboard')).toHaveClass(/act/, { timeout: 10000 });

    await page.locator('#host-dashboard button:has-text("Add a Property")').click();
    await page.fill('#ab-title', 'Solo Studio Stay');
    await page.locator('[data-ta-input="ab-county"]').click();
    await page.locator('[data-ta-input="ab-county"]').fill('Nairobi');
    await page.locator('[data-ta-list="ab-county"]').getByText('Nairobi', { exact: true }).click();
    await page.fill('#ab-town', 'Kilimani');
    await page.locator('#m-add-building button:has-text("+ Add Unit Type")').click();
    const card = page.locator('#ab-unit-types > div').first();
    await card.locator('input[placeholder="e.g. 8000"]').fill('4000');
    await page.locator('#ab-submit-btn').click();

    await expect(page.locator('#m-add-building')).not.toHaveClass(/op/, { timeout: 10000 });
    // Titled by the top-level field, not a unit label that was never filled in.
    await expect(page.locator('#host-props-full')).toContainText('Solo Studio Stay', { timeout: 10000 });
    await expect(page.locator('#host-props-full')).toContainText('4,000');

    const after = await request.get('/api/listings/mine', { headers: { Authorization: `Bearer ${reg.token}` } }).then(r => r.json());
    const created = after.find(l => l.title === 'Solo Studio Stay');
    expect(created.property_id).toBeFalsy();
    expect(created.type).toBe('stay');
  });

  // Pricing & Reports -- Dynamic Pricing, Verification Tiers, and the KRA
  // Tax Report used to live on the public Stays page's Host tab, duplicated
  // alongside a stats row that was itself already duplicated here. Moved
  // wholesale into the real Host Dashboard; the Stays page's Host tab is now
  // just an honest entry point (get started, or jump to your dashboard).
  test('Pricing & Reports tools live on the Host Dashboard, and the Stays page Host tab is a real entry point, not a duplicate', async ({ page, request }) => {
    test.setTimeout(60000);
    const email = `host_pricing_${Date.now()}@example.com`;
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Host Pricing Test', email, password: 'Omari9!Falcon2', phone: '0700999111', role: 'host' },
    }).then(r => r.json());

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/host-dashboard');
    await expect(page.locator('#host-dashboard')).toHaveClass(/act/, { timeout: 10000 });

    await expect(page.locator('#host-dashboard')).toContainText('Dynamic Pricing Suggestions');
    await expect(page.locator('#host-dashboard')).toContainText('Property Verification Tiers');
    await expect(page.locator('#host-dashboard')).toContainText('KRA Tax Report');
    await expect(page.locator('#kra-year option')).not.toHaveCount(0);

    // The Stays page's Host tab no longer duplicates any of this -- just a
    // CTA that routes a signed-in host straight to the real dashboard.
    await page.goto('/stays');
    await page.locator('#stab-host').click();
    await expect(page.locator('#stays-panel-host')).toBeVisible();
    await expect(page.locator('#stays-panel-host')).not.toContainText('Dynamic Pricing');
    await expect(page.locator('#stays-panel-host')).not.toContainText('KRA Tax Report');
    await page.locator('#stays-panel-host button:has-text("Go to Host Dashboard")').click();
    await expect(page.locator('#host-dashboard')).toHaveClass(/act/, { timeout: 10000 });
  });

  // "Share & Activate a Listing" -- replaces two cards that used to live on
  // the public Stays page's Host tab and were pure fakes (a hardcoded
  // 'omari.co.ke/stay/my-property-12' string, and a "Configure Stay Listing"
  // button that was just a toast). The real backend
  // (POST /api/stays/ext/listings/:id) already existed and was already
  // tested server-side; this proves it's actually wired to a button now,
  // scoped to the right listing, not just that a string renders somewhere.
  test('configuring a listing for stays generates a real, listing-specific direct booking link', async ({ page, request }) => {
    test.setTimeout(60000);
    const email = `host_link_test_${Date.now()}@example.com`;
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Host Link Test', email, password: 'Omari9!Falcon2', phone: '0700222111', role: 'host' },
    }).then(r => r.json());

    const building = await request.post('/api/properties', {
      headers: { Authorization: `Bearer ${reg.token}` },
      data: { title: 'E2E Link Hotel', county: 'Nairobi', town: 'Westlands' },
    }).then(r => r.json());
    const listing = await request.post('/api/listings', {
      headers: { Authorization: `Bearer ${reg.token}` },
      data: {
        title: 'Standard Room', type: 'rent', county: 'Nairobi', town: 'Westlands', price: 6500,
        property_id: building.id, unit_type: 'Standard Room',
      },
    }).then(r => r.json());

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/host-dashboard');
    await expect(page.locator('#host-dashboard')).toHaveClass(/act/, { timeout: 10000 });

    await expect(page.locator('#host-link-listing')).toContainText('Standard Room', { timeout: 10000 });
    await expect(page.locator('#direct-link-display')).toHaveText('Not configured yet — click "Configure Stay Listing"');

    await page.locator('#host-configure-btn').click();
    await expect(page.locator('#direct-link-display')).toContainText(String(listing.id), { timeout: 10000 });
    // The old fake card always showed this exact placeholder regardless of
    // which listing was "selected" -- confirm we're nowhere near it.
    await expect(page.locator('#direct-link-display')).not.toContainText('my-property-12');

    // Configuring for real retypes the listing to 'stay' server-side, which
    // is what makes it a bookable stay instead of a rental -- not just a
    // cosmetic string change in the dashboard.
    const after = await request.get(`/api/listings/${listing.id}`).then(r => r.json());
    expect(after.type).toBe('stay');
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
