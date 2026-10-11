import { test, expect } from '@playwright/test';

// Service skills (27 real values, e.g. plumbing/electrical/carpentry/...)
// used to be listed flat in three places: the Book tab's chip bar (only 8 of
// the 27), the Providers tab's <select> (all 27, but one long unbroken
// list), and the provider profile's own two skill pickers (same). Raised by
// the user, who wanted them grouped the way leading service marketplaces
// (Urban Company, Thumbtack) group by what the customer needs done, not by
// raw trade. All three now read from one shared list (service-skills.js),
// grouped into 6 categories: Repairs & Installations, Cleaning & Pest
// Control, Design & Outdoor, Security, Events & Home Life, Tech & Vehicles.
test.describe('Service categories — grouped, not one flat list', () => {
  test('Book tab: a category reveals its real skills, a skill filters for real', async ({ page }) => {
    await page.goto('/services');
    await expect(page.locator('#svc-cat-chips')).toBeVisible();
    // 6 real categories plus "All Services", not the old curated 8.
    await expect(page.locator('#svc-cat-chips .fc')).toHaveCount(7);
    await expect(page.locator('#svc-cat-chips')).toContainText('Repairs & Installations');
    await expect(page.locator('#svc-cat-chips')).toContainText('Cleaning & Pest Control');

    // Skill row starts hidden -- nothing to show until a category is picked.
    await expect(page.locator('#svc-skill-chips')).toBeHidden();

    await page.locator('#svc-cat-chips .fc', { hasText: 'Repairs & Installations' }).click();
    await expect(page.locator('#svc-skill-chips')).toBeVisible();
    await expect(page.locator('#svc-skill-chips')).toContainText('Plumbing');
    await expect(page.locator('#svc-skill-chips')).toContainText('HVAC & AC Repair');
    // A skill from a DIFFERENT category must not leak into this one.
    await expect(page.locator('#svc-skill-chips')).not.toContainText('Catering');

    // Picking a real skill still drives the real, already-tested filter path
    // (SVC_BOOK_FILTERS.skill -> GET /api/services/market/providers?skill=).
    const plumbingChip = page.locator('#svc-skill-chips .fc', { hasText: 'Plumbing' });
    await plumbingChip.click();
    await expect(plumbingChip).toHaveClass(/on/);
    // The category chip above stays highlighted too -- selecting a skill no
    // longer wipes the category row's own active state.
    await expect(page.locator('#svc-cat-chips .fc', { hasText: 'Repairs & Installations' })).toHaveClass(/on/);

    // "All Services" collapses the skill row and clears the filter.
    await page.locator('#svc-cat-chips .fc', { hasText: 'All Services' }).click();
    await expect(page.locator('#svc-skill-chips')).toBeHidden();
  });

  test('Providers tab: the skill dropdown is grouped into real optgroups', async ({ page }) => {
    await page.goto('/services');
    await page.locator('#svtab-providers').click();
    const select = page.locator('#prov-skill-filter');
    await expect(select).toBeVisible();
    await expect(select.locator('optgroup')).toHaveCount(6);
    await expect(select.locator('optgroup[label="Repairs & Installations"] option')).toHaveCount(12);
    // The real values/behavior are unchanged -- still a plain <select>, still
    // drives filterProvidersBySkill(this.value) with the same skill strings.
    await select.selectOption('plumbing');
    await expect(select).toHaveValue('plumbing');
  });
});
