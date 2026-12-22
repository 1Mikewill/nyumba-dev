import 'dotenv/config';
import { test, expect } from '@playwright/test';
import { giveAgentId } from './helpers/agent-id.js';

// Covers the landlord-specific private-save step followed by the separate
// listing submission. The agent's standalone listing flow remains covered
// below; the host-only single-unit / 'stay'-default path is covered in
// host-dashboard.spec.js.
test.describe('Landlord private save and platform listing flow', () => {
  test('a landlord saves unit types privately and submits only the selected unit', async ({ page, request }) => {
    const email = `ldp_private_units_${Date.now()}@example.com`;
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Private Units Landlord', email, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700666777', role: 'landlord' },
    }).then(r => r.json());
    const auth = { Authorization: `Bearer ${reg.token}` };
    const property = await request.post('/api/properties', {
      headers: auth,
      data: { title: 'Private Building', county: 'Nairobi', town: 'Kilimani', save_as_draft: true },
    }).then(r => r.json());

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/landlord-dashboard');
    await page.evaluate(() => window.openLandlordPortal(true));
    await page.evaluate(() => window.ldpNav(null, 'ldp-properties'));
    const building = page.locator('#ldp-props-full tr').filter({ hasText: 'Private Building' });
    await expect(building).toBeVisible();
    await building.getByText('+ Add Unit Type').click();
    await page.locator('#m-add-building button:has-text("+ Add Unit Type")').click();
    await page.locator('#m-add-building button:has-text("+ Add Unit Type")').click();
    const cards = page.locator('#ab-unit-types > div');
    await cards.nth(0).locator('input[placeholder="e.g. Bedsitter"]').fill('Private Bedsitter');
    await cards.nth(0).locator('input[placeholder="e.g. 8000"]').fill('8000');
    await cards.nth(1).locator('input[placeholder="e.g. Bedsitter"]').fill('Private One Bedroom');
    await cards.nth(1).locator('input[placeholder="e.g. 8000"]').fill('12000');
    await expect(cards.first().getByText('Choose Photos')).toBeVisible();
    await page.locator('#ab-submit-btn').click();
    await expect(page.locator('#m-add-building')).not.toHaveClass(/op/, { timeout: 10000 });
    const first = page.locator('#ldp-props-full tr').filter({ hasText: 'Private Bedsitter' });
    await expect(first).toContainText('Saved privately');
    await first.getByRole('button', { name: 'List on Platform' }).click();
    await expect(first).toContainText('Pending Review');

    const listings = await request.get('/api/listings/mine', { headers: auth }).then(r => r.json());
    expect(listings.find(l => l.title === 'Private Bedsitter' && l.property_id === property.id).status).toBe('pending');
    expect(listings.find(l => l.title === 'Private One Bedroom' && l.property_id === property.id).status).toBe('draft');

    page.on('dialog', dialog => dialog.accept());
    await first.getByRole('button', { name: 'Unlist' }).click();
    await expect(first).toContainText('unlisted');
    await first.getByRole('button', { name: 'Archive' }).click();
    await expect(first).toContainText('archived');
    await first.getByRole('button', { name: 'Restore' }).click();
    await expect(first).toContainText('Saved privately');
  });

  test('a landlord edits a unit type and a property, then archiving the property cascades to its unit', async ({ page, request }) => {
    const email = `ldp_edit_${Date.now()}@example.com`;
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Edit Flow Landlord', email, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700666778', role: 'landlord' },
    }).then(r => r.json());
    const auth = { Authorization: `Bearer ${reg.token}` };
    // Left at their default 'pending' status (no save_as_draft/admin
    // approval needed) -- editing only ever cares that the item isn't
    // archived, not that it's live yet.
    const property = await request.post('/api/properties', {
      headers: auth,
      data: { title: 'Edit Flow Building', county: 'Nairobi', town: 'Kilimani' },
    }).then(r => r.json());
    // No unit_type: the building-row renderer shows unit_type over title when
    // both are set (ldpRenderBuildingRows), so leaving it out keeps this
    // test's locator matching the same title used to create the listing.
    const unit = await request.post('/api/listings', {
      headers: auth,
      data: { title: 'Edit Flow Bedsitter', type: 'rent', county: 'Nairobi', town: 'Kilimani',
        price: 7000, property_id: property.id, unit_count: 1 },
    }).then(r => r.json());

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/landlord-dashboard');
    await page.evaluate(() => window.openLandlordPortal(true));
    await page.evaluate(() => window.ldpNav(null, 'ldp-properties'));

    const unitRow = page.locator('#ldp-props-full tr').filter({ hasText: 'Edit Flow Bedsitter' });
    await expect(unitRow).toBeVisible();
    await unitRow.getByText('✏️ Edit').click();
    await expect(page.locator('#ldp-edit-modal-title')).toHaveText('Edit Unit Type');
    await page.locator('#ldp-edit-price').fill('9500');
    await page.locator('#ldp-edit-unit-count').fill('3');
    await page.locator('#ldp-edit-submit-btn').click();
    await expect(page.locator('#m-ldp-edit')).not.toHaveClass(/op/, { timeout: 10000 });
    await expect(unitRow).toContainText('KES 9,500');

    const updatedUnit = await request.get(`/api/listings/mine`, { headers: auth }).then(r => r.json());
    const savedUnit = updatedUnit.find(l => l.id === unit.id);
    expect(Number(savedUnit.price)).toBe(9500);
    expect(savedUnit.unit_count).toBe(3);

    const buildingHeading = page.locator('#ldp-props-full tr').filter({ hasText: 'Edit Flow Building' }).first();
    await buildingHeading.getByText('✏️ Edit').click();
    await expect(page.locator('#ldp-edit-modal-title')).toHaveText('Edit Property');
    await page.locator('#ldp-edit-town').fill('Westlands');
    await page.locator('#ldp-edit-submit-btn').click();
    await expect(page.locator('#m-ldp-edit')).not.toHaveClass(/op/, { timeout: 10000 });

    const updatedProperty = await request.get('/api/properties/mine', { headers: auth }).then(r => r.json());
    expect(updatedProperty.find(p => p.id === property.id).town).toBe('Westlands');

    page.on('dialog', dialog => dialog.accept());
    await buildingHeading.getByRole('button', { name: 'Archive' }).click();
    await expect(buildingHeading).toContainText('Archived');
    await expect(unitRow).toContainText('archived');
    await expect(unitRow.getByText('✏️ Edit')).toHaveCount(0);
  });

  test('a landlord builds a real multi-unit building with a chosen type and full per-unit fields', async ({ page, request }) => {
    test.setTimeout(60000);
    const email = `ldp_build_${Date.now()}@example.com`;
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Building Test Landlord', email, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700666777', role: 'landlord' },
    }).then(r => r.json());

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/landlord-dashboard');
    await page.waitForTimeout(800);
    await page.evaluate(() => window.openLandlordPortal(true));
    await page.waitForTimeout(800);
    await page.evaluate(() => window.ldpNav(null, 'ldp-properties'));

    await page.locator('#landlord-portal .ldp-topbar').getByRole('button', { name: /Add Property/ }).click();
    await expect(page.locator('#m-add-building')).toHaveClass(/op/);
    await expect(page.locator('#ab-modal-title')).toHaveText('Save Property');
    await expect(page.locator('#ab-type-wrap')).toBeHidden();
    await expect(page.locator('#ab-unit-types-section')).toBeHidden();
    await page.fill('#ab-title', 'Greenview Apartments E2E');
    // #ab-county is progressively enhanced by county-typeahead.js -- the
    // real <select> is hidden, so drive it through its visible input/list.
    await page.locator('[data-ta-input="ab-county"]').click();
    await page.locator('[data-ta-input="ab-county"]').fill('Nairobi');
    await page.locator('[data-ta-list="ab-county"]').getByText('Nairobi', { exact: true }).click();
    await page.fill('#ab-town', 'Kilimani');

    await page.locator('#ab-submit-btn').click();
    await expect(page.locator('#m-add-building')).not.toHaveClass(/op/, { timeout: 10000 });
    await expect(page.locator('#ldp-props-full')).toContainText('Saved privately', { timeout: 10000 });
    await page.locator('#ldp-props-full button:has-text("List on Platform")').click();
    await expect(page.locator('#ab-modal-title')).toHaveText('List on Platform');
    await expect(page.locator('#ab-type-wrap')).toBeVisible();
    await expect(page.locator('#ab-building-fields')).toBeHidden();
    await page.selectOption('#ab-type', 'buy');

    await page.locator('#m-add-building button:has-text("+ Add Unit Type")').click();
    await page.locator('#m-add-building button:has-text("+ Add Unit Type")').click();
    const cards = page.locator('#ab-unit-types > div');
    await cards.nth(0).locator('input[placeholder="e.g. Bedsitter"]').fill('Bedsitter');
    await cards.nth(0).locator('input[placeholder="e.g. 8000"]').fill('3500000');
    // Two <select>s per card: Bedrooms first, Bathrooms second.
    await cards.nth(0).locator('select').nth(1).selectOption('1');
    await cards.nth(0).locator('input[placeholder="e.g. 120 m²"]').fill('35 m²');
    await cards.nth(0).locator('input[placeholder="e.g. Swimming Pool, Generator, DSQ"]').fill('Solar Panels, Gated Estate');

    await cards.nth(1).locator('input[placeholder="e.g. Bedsitter"]').fill('One Bedroom');
    await cards.nth(1).locator('input[placeholder="e.g. 8000"]').fill('5200000');

    await page.locator('#ab-submit-btn').click();
    await expect(page.locator('#m-add-building')).not.toHaveClass(/op/, { timeout: 10000 });

    const listings = await request.get('/api/listings/mine', { headers: { Authorization: `Bearer ${reg.token}` } }).then(r => r.json());
    const bedsitter = listings.find(l => l.title === 'Bedsitter');
    const oneBed = listings.find(l => l.title === 'One Bedroom');
    expect(bedsitter).toBeTruthy();
    expect(oneBed).toBeTruthy();
    // Both share one building, and both actually got the chosen type -- not
    // hardcoded 'rent' like before.
    expect(bedsitter.property_id).toBeTruthy();
    expect(bedsitter.property_id).toBe(oneBed.property_id);
    expect(bedsitter.type).toBe('buy');
    expect(oneBed.type).toBe('buy');
    expect(Number(bedsitter.bathrooms)).toBe(1);
    expect(bedsitter.size).toBe('35 m²');
    expect(bedsitter.features).toContain('Solar Panels');
    expect(bedsitter.features).toContain('Gated Estate');

    const buildings = await request.get('/api/properties/mine', { headers: { Authorization: `Bearer ${reg.token}` } }).then(r => r.json());
    expect(buildings.some(b => b.title === 'Greenview Apartments E2E' && b.status === 'pending')).toBe(true);
  });

  test('an agent lists a single standalone property through the list-property page, with full field parity to the old form', async ({ page, request }) => {
    test.setTimeout(60000);
    const email = `lp_solo_${Date.now()}@example.com`;
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Solo Listing Agent', email, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700888999', role: 'agent' },
    }).then(r => r.json());
    await giveAgentId(reg.user.id);

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/list-property');
    await expect(page.locator('#lp-form-wrap')).toBeVisible({ timeout: 15000 });
    await expect(page.locator('#lp-role-gate')).toBeHidden();

    await page.locator('#lp-form-wrap button:has-text("Add a Property")').click();
    await expect(page.locator('#m-add-building')).toHaveClass(/op/);
    await page.selectOption('#ab-type', 'rent');
    await page.fill('#ab-title', 'Solo Rental Unit E2E');
    await page.locator('[data-ta-input="ab-county"]').click();
    await page.locator('[data-ta-input="ab-county"]').fill('Mombasa');
    await page.locator('[data-ta-list="ab-county"]').getByText('Mombasa', { exact: true }).click();
    await page.fill('#ab-town', 'Nyali');

    await page.locator('#m-add-building button:has-text("+ Add Unit Type")').click();
    const card = page.locator('#ab-unit-types > div').first();
    await card.locator('input[placeholder="e.g. 8000"]').fill('45000');
    await card.locator('input[placeholder*="leave blank"]').fill('90000');

    await page.locator('#ab-submit-btn').click();
    await expect(page.locator('#m-add-building')).not.toHaveClass(/op/, { timeout: 10000 });

    const listings = await request.get('/api/listings/mine', { headers: { Authorization: `Bearer ${reg.token}` } }).then(r => r.json());
    const created = listings.find(l => l.title === 'Solo Rental Unit E2E');
    expect(created).toBeTruthy();
    // A true standalone listing -- no building wrapper, exactly what
    // "+ Add to OMARI" used to produce directly.
    expect(created.property_id).toBeFalsy();
    expect(created.type).toBe('rent');
    expect(Number(created.deposit_amount)).toBe(90000);
  });

  test('an agent lists land/plot through the land-specific fields, with the modal relabeled to match', async ({ page, request }) => {
    test.setTimeout(60000);
    const email = `lp_land_${Date.now()}@example.com`;
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Land Listing Agent', email, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700111222', role: 'agent' },
    }).then(r => r.json());
    await giveAgentId(reg.user.id);

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/list-property');
    await expect(page.locator('#lp-form-wrap')).toBeVisible({ timeout: 15000 });

    await page.locator('#lp-form-wrap button:has-text("Add a Property")').click();
    await expect(page.locator('#m-add-building')).toHaveClass(/op/);
    await page.selectOption('#ab-ptype', 'Apartment');
    await page.selectOption('#ab-type', 'land');
    // Land has no property type -- its Land Use / Zoning is the filter -- so
    // the picker hides and a type chosen for a building doesn't ride along.
    await expect(page.locator('#ab-ptype-wrap')).toBeHidden();

    // The modal relabels itself for land rather than staying generic.
    await expect(page.locator('#ab-modal-title')).toHaveText('Add Land Listing');
    await expect(page.locator('#ab-details-eyebrow')).toHaveText('Land Details');
    await expect(page.locator('#ab-title-label')).toHaveText('Listing Title');
    await expect(page.locator('#ab-unittypes-eyebrow')).toHaveText('Land Listing Details');
    await expect(page.locator('#ab-addunit-btn')).toBeHidden();
    await expect(page.locator('#ab-submit-btn')).toHaveText('Submit Land for Review');

    await page.fill('#ab-title', 'Galana Plot E2E');
    await page.locator('[data-ta-input="ab-county"]').click();
    await page.locator('[data-ta-input="ab-county"]').fill('Baringo');
    await page.locator('[data-ta-list="ab-county"]').getByText('Baringo', { exact: true }).click();
    await page.fill('#ab-town', 'Chimilil');

    const card = page.locator('#ab-unit-types > div').first();
    await card.locator('input[placeholder="e.g. 2500000"]').fill('2500000');
    await card.locator('input[placeholder^="e.g. 0.125"]').fill('0.125');
    await card.locator('select').selectOption('Agricultural');
    await card.locator('input[placeholder*="Ready Title Deed"]').fill('Ready Title Deed, Road Access');

    await page.locator('#ab-submit-btn').click();
    await expect(page.locator('#m-add-building')).not.toHaveClass(/op/, { timeout: 10000 });

    const listings = await request.get('/api/listings/mine', { headers: { Authorization: `Bearer ${reg.token}` } }).then(r => r.json());
    const plot = listings.find(l => l.title === 'Galana Plot E2E');
    expect(plot).toBeTruthy();
    expect(plot.property_id).toBeFalsy();
    expect(plot.type).toBe('land');
    // An "Apartment" plot used to be saved exactly like that; the land form
    // now drops a property type that only means something for buildings.
    expect(plot.property_type).toBeFalsy();
    expect(Number(plot.price)).toBe(2500000);
    expect(plot.size).toBe('0.125');
    expect(plot.zoning).toBe('Agricultural');
    expect(plot.features).toContain('Ready Title Deed');
    expect(plot.features).toContain('Road Access');
  });
});
