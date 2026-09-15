import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

// WI-22. The About page and homepage displayed invented figures -- "3,200+
// Properties listed", "820+ Verified agents", per-category counts of
// 1,240/980/340/640 -- under headings presenting them as measured ("By the
// numbers", "The data speaks for itself"). Nothing produced those numbers.
// They now come from this endpoint, which can only return what the database
// actually holds.

describe('GET /api/platform/stats', () => {
  it('is public — the About page and homepage are visible to signed-out visitors', async () => {
    const res = await request(app).get('/api/platform/stats');
    expect(res.status).toBe(200);
  });

  it('returns zeroes on an empty platform rather than inventing a floor', async () => {
    const res = await request(app).get('/api/platform/stats');
    expect(res.status).toBe(200);
    expect(res.body.listings_total).toBe(0);
    expect(res.body.verified_agents).toBe(0);
    expect(res.body.counties_covered).toBe(0);
    expect(res.body.listings_by_type).toEqual({ buy: 0, rent: 0, stay: 0, land: 0 });
  });

  it('counts real live listings by type, and the real distinct county spread', async () => {
    const agent = await makeAuthedUser({ role: 'agent' });
    const stamp = Date.now();
    await db('listings').insert([
      { slug: `p1-${stamp}`, title: 'Buy A',  type: 'buy',  county: 'Nairobi', town: 'CBD',       price: 1000000, agent_id: agent.user.id, status: 'live' },
      { slug: `p2-${stamp}`, title: 'Buy B',  type: 'buy',  county: 'Kiambu',  town: 'Ruiru',     price: 2000000, agent_id: agent.user.id, status: 'live' },
      { slug: `p3-${stamp}`, title: 'Rent A', type: 'rent', county: 'Nairobi', town: 'Kilimani',  price: 45000,   agent_id: agent.user.id, status: 'live' },
      { slug: `p4-${stamp}`, title: 'Stay A', type: 'stay', county: 'Kwale',   town: 'Diani',     price: 9000,    agent_id: agent.user.id, status: 'live' },
      { slug: `p5-${stamp}`, title: 'Land A', type: 'land', county: 'Kiambu',  town: 'Juja',      price: 2500000, agent_id: agent.user.id, status: 'live' },
    ]);

    const res = await request(app).get('/api/platform/stats');
    expect(res.status).toBe(200);
    expect(res.body.listings_by_type).toEqual({ buy: 2, rent: 1, stay: 1, land: 1 });
    expect(res.body.listings_total).toBe(5);
    // Nairobi, Kiambu, Kwale -- distinct, not a row count, and not the 47
    // counties Kenya has (the old hardcoded "47 Counties covered" implied
    // coverage everywhere regardless of whether anything was listed).
    expect(res.body.counties_covered).toBe(3);
  });

  it('excludes pending listings — a visitor cannot browse them, so counting them overstates inventory', async () => {
    const agent = await makeAuthedUser({ role: 'agent' });
    const stamp = Date.now();
    await db('listings').insert([
      { slug: `l1-${stamp}`, title: 'Live',    type: 'buy', county: 'Nairobi', town: 'CBD',   price: 1000000, agent_id: agent.user.id, status: 'live' },
      { slug: `l2-${stamp}`, title: 'Pending', type: 'buy', county: 'Mombasa', town: 'Nyali', price: 2000000, agent_id: agent.user.id, status: 'pending' },
    ]);

    const res = await request(app).get('/api/platform/stats');
    expect(res.body.listings_total).toBe(1);
    expect(res.body.listings_by_type.buy).toBe(1);
    // The pending listing's county must not inflate the spread either.
    expect(res.body.counties_covered).toBe(1);
  });

  it('counts only verified agents, matching what GET /api/agents actually serves', async () => {
    const a = await makeAuthedUser({ role: 'agent' });
    const b = await makeAuthedUser({ role: 'agent' });
    await db('agents').insert([
      { user_id: a.user.id, location: 'Nairobi', verified: true },
      { user_id: b.user.id, location: 'Mombasa', verified: false },
    ]);

    const res = await request(app).get('/api/platform/stats');
    expect(res.body.verified_agents).toBe(1);
  });

  it('never reports a traffic or market figure — neither has a data source', async () => {
    const res = await request(app).get('/api/platform/stats');
    const keys = Object.keys(res.body);
    // "50K+ monthly visitors" was removed rather than replaced: there is no
    // analytics or pageview table. Likewise no market index / YoY movement.
    // If someone adds one of these back, it has to come with a real source.
    for (const banned of ['monthly_visitors', 'visitors', 'traffic', 'pageviews', 'market_index', 'yoy', 'avg_price']) {
      expect(keys).not.toContain(banned);
    }
  });
});
