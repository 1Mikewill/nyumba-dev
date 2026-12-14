import 'dotenv/config';
import { test, expect } from '@playwright/test';

// The home page's "Featured listings" strip shows whatever OMARI features,
// of any type, not just the newest homes for sale (src/js/listings.js
// loadHomeFeatured). With nothing featured it falls back to the newest live
// listings of any type instead of an empty box.

test.describe('home featured strip', () => {
  test('shows featured stays and rentals, and falls back to the newest listings when nothing is featured', async ({ page, request }) => {
    const stamp = `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
    const agent = await request.post('/api/auth/register', {
      data: { name: 'Featured Strip Agent', email: `feat_strip_${stamp}@example.com`, password: 'Omari9!Falcon2', phone: `07${String(Date.now()).slice(-8)}`, role: 'agent', terms_accepted: true },
    }).then(r => r.json());
    const knexModule = await import('knex');
    const db = knexModule.default({ client: 'pg', connection: process.env.DATABASE_URL });
    const ids = [];
    try {
      for (const [type, title, featured] of [['stay', `Featured Stay ${stamp}`, true], ['rent', `Featured Rental ${stamp}`, true], ['buy', `Plain House ${stamp}`, false]]) {
        const [{ id }] = await db('listings').insert({
          slug: `feat-strip-${type}-${stamp}`, title, type, county: 'Nakuru', town: 'Nakuru',
          price: 5000, agent_id: agent.user.id, status: 'live', featured,
          // The agent has no verified EARB licence, so featuring needs an admin's approval.
          featured_override: featured,
        }).returning('id');
        ids.push(id);
      }

      await page.goto('/');
      const strip = page.locator('#g-home');
      await expect(strip).toContainText(`Featured Stay ${stamp}`, { timeout: 15000 });
      await expect(strip).toContainText(`Featured Rental ${stamp}`);
      await expect(strip).not.toContainText(`Plain House ${stamp}`);
      await expect(page.locator('#g-home-sub')).toContainText('Handpicked by OMARI');

      // Nothing featured: the strip shows the newest live listings instead.
      await page.route(/\/api\/listings\?featured=true/, route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ total: 0, data: [] }) }));
      await page.reload();
      await expect(strip).toContainText(`Plain House ${stamp}`, { timeout: 15000 });
      await expect(page.locator('#g-home-sub')).toContainText('The newest homes');
    } finally {
      if (ids.length) await db('listings').whereIn('id', ids).delete();
      await db('agent_id_documents').where({ user_id: agent.user.id }).delete().catch(() => {});
      await db('users').where({ id: agent.user.id }).delete();
      await db.destroy();
    }
  });
});
