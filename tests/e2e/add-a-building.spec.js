import 'dotenv/config';
import { test, expect } from '@playwright/test';

// Covers both halves of the multi-unit-type buildings feature's creation
// flow: building a new building from scratch, and -- the piece built as a
// follow-up once a real landlord asked "I already have a building, can I
// add a new unit type to it?" -- adding a further unit type to a building
// that already exists, via the same #m-add-building modal in its other
// mode (openAddUnitTypeModal()). Neither had e2e coverage before this.
test.describe('Add a Building, then add a unit type to an existing building', () => {
  test('creates a building with two unit types, then adds a further unit type to the same existing building', async ({ page, request }) => {
    test.setTimeout(60000);
    const email = `building_test_${Date.now()}@example.com`;
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Building Test Landlord', email, password: 'Omari9!Falcon2', phone: '0700333222', role: 'landlord' },
    }).then(r => r.json());

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/landlord-dashboard');
    await page.waitForTimeout(800);
    await page.evaluate(() => window.openLandlordPortal(true));
    await page.waitForTimeout(800);
    await page.evaluate(() => window.ldpNav(null, 'ldp-properties'));

    // ── Create a new building with two unit types (a single unit type
    //    would submit as a standalone listing instead -- see
    //    unified-add-property.spec.js for that path) ────────────────────
    // Scoped to #ldp-properties: the list-property page's own CTA uses the
    // same "Add a Property" text and is still in the DOM (just inactive),
    // so an unscoped locator matches both.
    await page.locator('#ldp-properties button:has-text("Add a Property")').click();
    await expect(page.locator('#m-add-building')).toHaveClass(/op/);
    await expect(page.locator('#ab-modal-title')).toHaveText('Add a Property');
    await expect(page.locator('#ab-building-fields')).toBeVisible();

    await page.fill('#ab-title', 'E2E Test Towers');
    // #ab-county is progressively enhanced by county-typeahead.js into a
    // type-to-filter combo -- the real <select> is hidden, so it has to be
    // driven through its visible input/list, not selectOption().
    await page.locator('[data-ta-input="ab-county"]').click();
    await page.locator('[data-ta-input="ab-county"]').fill('Nairobi');
    await page.locator('[data-ta-list="ab-county"]').getByText('Nairobi', { exact: true }).click();
    await page.fill('#ab-town', 'Westlands');
    await page.locator('#m-add-building button:has-text("+ Add Unit Type")').click();
    await page.locator('#m-add-building button:has-text("+ Add Unit Type")').click();
    const cards = page.locator('#ab-unit-types > div');
    await cards.nth(0).locator('input[placeholder="e.g. Bedsitter"]').fill('Bedsitter');
    await cards.nth(0).locator('input[placeholder="e.g. 8000"]').fill('8000');
    await cards.nth(1).locator('input[placeholder="e.g. Bedsitter"]').fill('Studio');
    await cards.nth(1).locator('input[placeholder="e.g. 8000"]').fill('6000');
    await page.locator('#ab-submit-btn').click();

    await expect(page.locator('#m-add-building')).not.toHaveClass(/op/, { timeout: 10000 });
    await expect(page.locator('#ldp-props-full')).toContainText('E2E Test Towers', { timeout: 10000 });
    await expect(page.locator('#ldp-props-full')).toContainText('Bedsitter');

    // ── Add a second unit type to that SAME already-existing building ──
    await page.locator('#ldp-props-full .ldp-card-act:has-text("+ Add Unit Type")').click();
    await expect(page.locator('#m-add-building')).toHaveClass(/op/);
    await expect(page.locator('#ab-modal-title')).toHaveText('Add Unit Type');
    await expect(page.locator('#ab-building-fields')).toBeHidden(); // building already exists -- no need to re-enter its details
    await expect(page.locator('#ab-adding-to-label')).toContainText('E2E Test Towers');

    await page.locator('#m-add-building button:has-text("+ Add Unit Type")').click();
    const secondCard = page.locator('#ab-unit-types > div').first();
    await secondCard.locator('input[placeholder="e.g. Bedsitter"]').fill('Single Room');
    await secondCard.locator('input[placeholder="e.g. 8000"]').fill('5000');
    await page.locator('#ab-submit-btn').click();

    await expect(page.locator('#m-add-building')).not.toHaveClass(/op/, { timeout: 10000 });
    await expect(page.locator('#ldp-props-full')).toContainText('Single Room', { timeout: 10000 });

    // Still exactly one building heading -- the new unit type joined the
    // existing building rather than creating a duplicate one.
    await expect(page.locator('#ldp-props-full')).toContainText('Bedsitter');
    const headingCount = await page.locator('#ldp-props-full').getByText('E2E Test Towers').count();
    expect(headingCount).toBe(1);
  });
});
