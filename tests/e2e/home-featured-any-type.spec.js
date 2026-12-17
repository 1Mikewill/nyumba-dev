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
          // The agent has no EARB licence: an admin featuring a listing is enough.
          price: 5000, agent_id: agent.user.id, status: 'live', featured,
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

  test('Featured Agents shows only agents with a verified EARB licence or an admin’s approval', async ({ page, request }) => {
    const stamp = `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
    const reg = async (label) => request.post('/api/auth/register', {
      data: { name: `${label} ${stamp}`, email: `feat_agent_${label}_${stamp}@example.com`.toLowerCase(), password: 'Omari9!Falcon2', phone: `07${String(Date.now() + label.length).slice(-8)}`, role: 'agent', terms_accepted: true },
    }).then(r => r.json());
    const licensed = await reg('Licensed');
    const approved = await reg('Approved');
    const plain = await reg('Plain');
    const knexModule = await import('knex');
    const db = knexModule.default({ client: 'pg', connection: process.env.DATABASE_URL });
    const users = [licensed, approved, plain].map(r => r.user.id);
    try {
      await db('agents').whereIn('user_id', users).update({ verified: true });
      const lic = await db('agents').where({ user_id: licensed.user.id }).first('id');
      await db('agent_licences').insert({ agent_id: lic.id, earb_number: `EARB/${stamp}`, status: 'verified', expiry_date: '2099-12-31' });
      await db('featuring_overrides').insert({ user_id: approved.user.id });
      // Push them to the top of the list so the three-card home section shows them.
      await db('agents').whereIn('user_id', users).update({ rating: 5 });

      await page.goto('/');
      const section = page.locator('#g-home-agents');
      await expect(section).toContainText(`Licensed ${stamp}`, { timeout: 15000 });
      await expect(section).toContainText(`Approved ${stamp}`);
      await expect(section).not.toContainText(`Plain ${stamp}`);
      await expect(section.locator('.agent-featured-badge').first()).toHaveText('Featured agent');
    } finally {
      await db('featuring_overrides').whereIn('user_id', users).delete();
      const agentRows = await db('agents').whereIn('user_id', users).select('id');
      await db('agent_licences').whereIn('agent_id', agentRows.map(r => r.id)).delete();
      await db('agents').whereIn('user_id', users).delete();
      await db('users').whereIn('id', users).delete().catch(() => {});
      await db.destroy();
    }
  });
});
