import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';
import { giveAgentId } from './helpers/agent-id.js';

// The add-property form and the browse filters work as one system: what a
// host, agent or landlord fills in on Add a Stay / Add Land Listing / Add a
// Property is exactly what the Stays, Land and Properties filters read. Each
// test lists something through the real form, approves it, then finds it
// through the filters a guest or buyer would actually use.

async function pickCounty(page, county) {
  // #ab-county is progressively enhanced by county-typeahead.js -- the real
  // <select> is hidden, so drive it through its visible input/list.
  await page.locator('[data-ta-input="ab-county"]').click();
  await page.locator('[data-ta-input="ab-county"]').fill(county);
  await page.locator('[data-ta-list="ab-county"]').getByText(county, { exact: true }).click();
}

test.describe('Add-property form feeds the browse filters', () => {
  test('a host lists a stay with search details and guests find it by price, category, guest type and destination', async ({ page, request }) => {
    test.setTimeout(90000);
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const stamp = Date.now();
    const title = `Zdiani Palm Cottage ${stamp}`;
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Form Filter Host', email: `form_filter_host_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700515151', role: 'host' },
    }).then(r => r.json());

    try {
      await page.goto('/');
      await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
      await page.goto('/host-dashboard');
      await expect(page.locator('#host-dashboard')).toHaveClass(/act/, { timeout: 10000 });
      await page.locator('#host-dashboard button:has-text("Add BnBs/Stays")').click();
      await expect(page.locator('#m-add-building')).toHaveClass(/op/);

      // The stay form, not the generic property form.
      await expect(page.locator('#ab-modal-title')).toHaveText('Add a Stay');
      await expect(page.locator('#ab-stay-details')).toBeVisible();
      await expect(page.locator('#ab-ptype-label')).toHaveText('Stay Type');
      const stayTypes = await page.locator('#ab-ptype option').allTextContents();
      expect(stayTypes).toContain('Cottage');
      expect(stayTypes).not.toContain('Land');
      expect(stayTypes).not.toContain('Commercial');
      await expect(page.locator('#ab-submit-btn')).toHaveText('Submit Stay for Review');

      await page.fill('#ab-title', title);
      await pickCounty(page, 'Kwale');
      await page.fill('#ab-town', 'Diani');
      // Pre-picked from the county, the same rule the server applies.
      await expect(page.locator('#ab-stay-vibe')).toHaveValue('beachfront');
      await page.selectOption('#ab-stay-duration', 'monthly');
      await page.selectOption('#ab-stay-guest', 'digital_nomad');

      await page.locator('#m-add-building button:has-text("+ Add Room Type")').click();
      const card = page.locator('#ab-unit-types > div').first();
      await card.locator('input[placeholder="e.g. 12000"]').fill('8500');
      await card.locator('input[placeholder="e.g. 150000"]').fill('140000');
      await card.locator('input[placeholder="e.g. 1500"]').fill('1000');

      // The form says where the stay will show up before it's submitted.
      const preview = page.locator('#ab-stay-preview');
      await expect(preview).toContainText('Beachfront');
      await expect(preview).toContainText('Under 10K/night');
      await expect(preview).toContainText('Diani Beach');
      await expect(preview).toContainText('Monthly Stays');
      await expect(preview).toContainText('Digital Nomad');

      await page.locator('#ab-submit-btn').click();
      await expect(page.locator('#m-add-building')).not.toHaveClass(/op/, { timeout: 10000 });

      const mine = await request.get('/api/listings/mine', { headers: { Authorization: `Bearer ${reg.token}` } }).then(r => r.json());
      const created = mine.find(l => l.title === title);
      expect(created).toBeTruthy();
      expect(created.type).toBe('stay');
      expect(created.stay_vibe).toBe('beachfront');
      expect(Number(created.nightly_rate)).toBe(8500);
      expect(Number(created.cleaning_fee)).toBe(1000);
      const meta = await db('stays_listings').where({ listing_id: created.id }).first();
      expect(meta.target_guest).toBe('digital_nomad');
      expect(meta.stay_category).toBe('medium');
      expect(Number(meta.monthly_rate)).toBe(140000);
      await db('listings').where({ id: created.id }).update({ status: 'live' });

      await page.goto('/stays');
      const browse = page.locator('#g-stays');
      await page.locator('#stays-panel-browse .fc', { hasText: 'Under 10K/night' }).click();
      await expect(browse.getByText(title)).toBeVisible({ timeout: 10000 });
      await page.locator('#stays-panel-browse .fc', { hasText: 'Beachfront' }).click();
      await expect(browse.getByText(title)).toBeVisible({ timeout: 10000 });
      await page.locator('#stays-panel-browse .fc', { hasText: 'Safari' }).click();
      await expect(browse.getByText(title)).not.toBeVisible({ timeout: 10000 });

      await page.locator('#stab-medium').click();
      await page.locator('#stays-panel-medium .fc', { hasText: 'Digital Nomad' }).click();
      await expect(page.locator('#g-medium-stays').getByText(title)).toBeVisible({ timeout: 10000 });
      await page.locator('#stays-panel-medium .fc', { hasText: 'Corporate' }).click();
      await expect(page.locator('#g-medium-stays').getByText(title)).not.toBeVisible({ timeout: 10000 });

      // Destinations quote real prices and open the real stays.
      // This test DB is shared across Playwright runs, so the expected
      // "From" figure is the real cheapest live Diani stay, whatever that is.
      const { min } = await db('listings').where({ status: 'live', type: 'stay', county: 'Kwale' })
        .where(b => b.whereILike('town', '%Diani%').orWhereILike('town', '%Ukunda%').orWhereILike('town', '%Galu%').orWhereILike('town', '%Tiwi%')
          .orWhereILike('area', '%Diani%').orWhereILike('area', '%Ukunda%').orWhereILike('area', '%Galu%').orWhereILike('area', '%Tiwi%'))
        .min('price as min').first();
      await page.locator('#stab-destinations').click();
      const dianiCard = page.locator('#g-destinations > div', { hasText: 'Diani Beach' });
      await expect(dianiCard).toContainText(`KES ${Number(min).toLocaleString('en-US')}`, { timeout: 10000 });
      await dianiCard.getByRole('button', { name: /Browse/ }).click();
      await expect(page.locator('#stay-destination-chip')).toContainText('Diani Beach');
      await expect(browse.getByText(title)).toBeVisible({ timeout: 10000 });
      await page.locator('#stay-destination-chip button').click();
      await expect(page.locator('#stay-destination-chip')).toHaveCount(0);
    } finally {
      await db.destroy();
    }
  });

  test('an agent lists agricultural land and an off-plan villa, and each shows under its own filter', async ({ page, request }) => {
    test.setTimeout(90000);
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const stamp = Date.now();
    const plotTitle = `Zfarm Plot ${stamp}`;
    const villaTitle = `Zoffplan Villa ${stamp}`;
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Form Filter Agent', email: `form_filter_agent_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700525252', role: 'agent' },
    }).then(r => r.json());
    await giveAgentId(reg.user.id);

    try {
      await page.goto('/');
      await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
      await page.goto('/list-property');
      await expect(page.locator('#lp-form-wrap')).toBeVisible({ timeout: 15000 });

      // Land: no property type, one plot card, land-use options that match
      // the Land page's own pills.
      await page.locator('#lp-form-wrap button:has-text("Add a Property")').click();
      await page.selectOption('#ab-type', 'land');
      await expect(page.locator('#ab-ptype-wrap')).toBeHidden();
      await expect(page.locator('#ab-stay-details')).toBeHidden();
      await page.fill('#ab-title', plotTitle);
      await pickCounty(page, 'Nakuru');
      await page.fill('#ab-town', 'Njoro');
      const plot = page.locator('#ab-unit-types > div').first();
      await plot.locator('input[placeholder="e.g. 2500000"]').fill('3200000');
      await plot.locator('select').selectOption('Agricultural');
      await page.locator('#ab-submit-btn').click();
      await expect(page.locator('#m-add-building')).not.toHaveClass(/op/, { timeout: 10000 });

      // Sale: property type options are the Properties page's own type pills,
      // and the off-plan box only exists for a sale.
      await page.locator('#lp-form-wrap button:has-text("Add a Property")').click();
      await page.selectOption('#ab-type', 'rent');
      await page.locator('#m-add-building button:has-text("+ Add Unit Type")').click();
      await expect(page.locator('#ab-unit-types')).not.toContainText('off-plan');
      await page.selectOption('#ab-type', 'buy');
      await expect(page.locator('#ab-unit-types')).toContainText('off-plan');
      await expect(page.locator('#ab-unit-types')).not.toContainText('Deposit');
      await page.selectOption('#ab-ptype', 'Villa');
      await page.fill('#ab-title', villaTitle);
      await pickCounty(page, 'Nairobi');
      await page.fill('#ab-town', 'Runda');
      const unit = page.locator('#ab-unit-types > div').first();
      await unit.locator('input[placeholder="e.g. 8000"]').fill('42000000');
      await unit.locator('input[type="checkbox"]').check();
      await page.locator('#ab-submit-btn').click();
      await expect(page.locator('#m-add-building')).not.toHaveClass(/op/, { timeout: 10000 });

      const mine = await request.get('/api/listings/mine', { headers: { Authorization: `Bearer ${reg.token}` } }).then(r => r.json());
      const plotRow = mine.find(l => l.title === plotTitle);
      const villaRow = mine.find(l => l.title === villaTitle);
      expect(plotRow.zoning).toBe('Agricultural');
      expect(plotRow.property_type).toBeFalsy();
      expect(villaRow.property_type).toBe('Villa');
      expect(villaRow.off_plan).toBe(true);
      await db('listings').whereIn('id', [plotRow.id, villaRow.id]).update({ status: 'live' });

      await page.goto('/land');
      await page.locator('#land .fc', { hasText: 'Agricultural' }).click();
      await expect(page.locator('#g-land').getByText(plotTitle)).toBeVisible({ timeout: 10000 });
      await page.locator('#land .fc', { hasText: 'Residential' }).click();
      await expect(page.locator('#g-land').getByText(plotTitle)).not.toBeVisible({ timeout: 10000 });

      await page.goto('/for-sale');
      const grid = page.locator('#g-props');
      const offPlan = page.locator('#prop-filters .fc', { hasText: 'Off-plan' });
      await expect(offPlan).toBeVisible();
      await offPlan.click();
      await expect(grid.getByText(villaTitle)).toBeVisible({ timeout: 10000 });
      await page.locator('#prop-filters .fc', { hasText: 'Villa' }).click();
      await expect(grid.getByText(villaTitle)).toBeVisible({ timeout: 10000 });
      // Off-plan is sale-only: Rent hides the pill and resets the bar.
      await page.locator('#tg-rent').click();
      await expect(offPlan).toBeHidden();
      await expect(page.locator('#prop-filters .fc.on')).toHaveText('All');
    } finally {
      await db.destroy();
    }
  });
});
