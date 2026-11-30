import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

// The Find a Pro directory had no location filter in the UI at all -- the
// backend (GET /api/services/market/providers?location=) already supported
// it, nothing on the page ever called it. Now there's a real dropdown.
test.describe('Find a Pro — location filter actually filters', () => {
  test('selecting a county shows only providers in that county', async ({ page, request }) => {
    test.setTimeout(60000);
    const marker = `Zprov${Date.now()}`;
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });

    const nairobiReg = await request.post('/api/auth/register', {
      data: {
        name: `${marker} Nairobi Plumber`, email: `prov_nrb_${Date.now()}@example.com`, password: 'Omari9!Falcon2',
        phone: '0700999111', role: 'provider', skills: ['plumbing'], location: 'Nairobi', terms_accepted: true,
      },
    }).then(r => r.json());
    const mombasaReg = await request.post('/api/auth/register', {
      data: {
        name: `${marker} Mombasa Plumber`, email: `prov_msa_${Date.now()}@example.com`, password: 'Omari9!Falcon2',
        phone: '0700999222', role: 'provider', skills: ['plumbing'], location: 'Mombasa', terms_accepted: true,
      },
    }).then(r => r.json());
    await db('service_providers').whereIn('user_id', [nairobiReg.user.id, mombasaReg.user.id])
      .update({ verified: true, available: true });

    try {
      await page.goto('/');
      await page.evaluate(() => window.SP('services'));
      await page.locator('#svtab-providers').click();
      // #g-svc (the Book tab's own boot-populated grid) renders through the
      // same renderProviders() and can show the same provider -- scope to
      // #g-provs, the real Providers tab grid this test is actually about.
      const grid = page.locator('#g-provs');
      await expect(grid.getByText(`${marker} Nairobi Plumber`)).toBeVisible({ timeout: 10000 });
      await expect(grid.getByText(`${marker} Mombasa Plumber`)).toBeVisible();

      await page.selectOption('#prov-location-filter', 'Nairobi');
      await expect(grid.getByText(`${marker} Nairobi Plumber`)).toBeVisible();
      await expect(grid.getByText(`${marker} Mombasa Plumber`)).not.toBeVisible();
    } finally {
      await db.destroy();
    }
  });
});
