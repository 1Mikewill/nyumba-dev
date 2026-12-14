import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

// An agent takes a listing off the public site from My Listings, then puts it back.
test('an agent unlists and relists a listing from My Listings', async ({ page, request }) => {
  test.setTimeout(60000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const stamp = Date.now();
  let userId;
  try {
    const reg = await request.post('/api/auth/register', {
      data: { name: `Unlist Agent ${stamp}`, email: `unlist_agent_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '07' + String(stamp).slice(-8), role: 'agent' },
    }).then(r => r.json());
    userId = reg.user.id;
    const title = `Westlands Studio ${stamp}`;
    const [{ id }] = await db('listings').insert({
      title, type: 'rent', county: 'Nairobi', town: 'Westlands', price: 40000, status: 'live', agent_id: userId,
    }).returning('id');

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/agent-dashboard');
    await page.waitForFunction(() => typeof window.setCRMTab === 'function' && !!window.currentUser);
    await page.evaluate(() => window.setCRMTab('listings'));
    const row = page.locator('#agp-listings-list > div', { hasText: title });
    await expect(row).toContainText('Live', { timeout: 10000 });

    page.once('dialog', d => d.accept());
    await row.locator('button', { hasText: 'Unlist' }).click();
    await expect(row).toContainText('Unlisted');
    await expect(row.locator('button', { hasText: 'Share' })).toHaveCount(0);
    expect((await request.get(`/api/listings/${id}`)).status()).toBe(404);

    await row.locator('button', { hasText: 'Relist' }).click();
    await expect(row).toContainText('Live');
    expect((await request.get(`/api/listings/${id}`)).status()).toBe(200);
  } finally {
    if (userId) {
      await db('listings').where({ agent_id: userId }).delete();
      await db('users').where({ id: userId }).delete();
    }
    await db.destroy();
  }
});
