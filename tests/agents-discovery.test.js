import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import dns from 'dns';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';

// GET /api/agents' location and tier filters used to not exist at all --
// the Agents page's quick-filter pills were entirely decorative (setF()
// only ever wired real filtering for the Properties page's own bar). Both
// are now real: location is derived from the agent's own live listings
// (agents.location is kept only as a day-one bootstrap before they have
// any), and tier=luxury is derived from real listing prices.

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => {
  // The one real POST /api/auth/register test below hits the real
  // email-domain-verification check (server/emailValidation.js), which
  // makes a real DNS call unless stubbed -- same reasoning and same stub
  // tests/auth.test.js already uses, needed here since @example.com has no
  // real MX records and a real lookup can legitimately come back
  // unavailable rather than just "doesn't exist", surfacing as a flaky 503.
  vi.restoreAllMocks();
  vi.spyOn(dns.promises, 'resolveMx').mockResolvedValue([{ exchange: 'mail.example.test', priority: 10 }]);
  vi.spyOn(dns.promises, 'lookup').mockResolvedValue({ address: '192.0.2.1', family: 4 });
  await truncateAll();
});

// makeAuthedUser({role:'agent'}) only creates the users row (role='agent')
// -- it never creates the matching agents row, same as a real signup before
// server/routes/auth.js's agent branch runs. GET /api/agents inner-joins
// agents to users, so a test needs a real agents row to be visible at all.
async function makeAgent(overrides = {}) {
  const { user } = await makeAuthedUser({ role: 'agent' });
  await db('agents').insert({ user_id: user.id, verified: true, location: null, ...overrides });
  return user;
}

let seq = 0;
async function makeListing(agentUserId, overrides = {}) {
  seq += 1;
  const [{ id }] = await db('listings').insert({
    slug: `agent-disc-${Date.now()}-${seq}`, title: `Listing ${seq}`, type: 'buy',
    county: 'Nairobi', town: 'Westlands', price: 5000000, agent_id: agentUserId, status: 'live', ...overrides,
  }).returning('id');
  return id;
}

describe('GET /api/agents -- location is derived from real live listings', () => {
  it('shows an agent under a county they have a live listing in, with no self-declared location at all', async () => {
    const user = await makeAgent({ location: null });
    await makeListing(user.id, { county: 'Mombasa' });

    const res = await request(app).get('/api/agents?location=Mombasa');
    expect(res.status).toBe(200);
    expect(res.body.map(a => a.user_id)).toContain(user.id);
  });

  it('a self-declared location stops counting the moment the agent has a real live listing elsewhere', async () => {
    // Self-declared Mombasa at signup, but every real listing is in Nairobi.
    const user = await makeAgent({ location: 'Mombasa' });
    await makeListing(user.id, { county: 'Nairobi' });

    const underNairobi = await request(app).get('/api/agents?location=Nairobi');
    expect(underNairobi.body.map(a => a.user_id)).toContain(user.id);

    const underMombasa = await request(app).get('/api/agents?location=Mombasa');
    expect(underMombasa.body.map(a => a.user_id)).not.toContain(user.id);
  });

  it('falls back to the self-declared location for a brand-new agent with no listings yet', async () => {
    const user = await makeAgent({ location: 'Kisumu' });

    const res = await request(app).get('/api/agents?location=Kisumu');
    expect(res.body.map(a => a.user_id)).toContain(user.id);
  });

  it('only counts live listings, not pending or rejected ones', async () => {
    const user = await makeAgent({ location: null });
    await makeListing(user.id, { county: 'Nakuru', status: 'pending' });

    const res = await request(app).get('/api/agents?location=Nakuru');
    expect(res.body.map(a => a.user_id)).not.toContain(user.id);
  });
});

describe('GET /api/agents -- tier=luxury is derived from real listing prices', () => {
  it('includes an agent with a live buy listing at or above the threshold', async () => {
    const user = await makeAgent();
    await makeListing(user.id, { type: 'buy', price: 25000000 });

    const res = await request(app).get('/api/agents?tier=luxury');
    expect(res.body.map(a => a.user_id)).toContain(user.id);
  });

  it('excludes an agent whose listings are all under the threshold', async () => {
    const user = await makeAgent();
    await makeListing(user.id, { type: 'buy', price: 3000000 });

    const res = await request(app).get('/api/agents?tier=luxury');
    expect(res.body.map(a => a.user_id)).not.toContain(user.id);
  });

  it('a high-priced rent listing does not count toward the luxury tier', async () => {
    const user = await makeAgent();
    await makeListing(user.id, { type: 'rent', price: 500000 });

    const res = await request(app).get('/api/agents?tier=luxury');
    expect(res.body.map(a => a.user_id)).not.toContain(user.id);
  });
});

describe('POST /api/auth/register -- agent county is stored as the day-one bootstrap location', () => {
  it('stores the submitted county on the new agent record', async () => {
    const res = await request(app).post('/api/auth/register').send({
      name: 'New Agent', email: `new_agent_${Date.now()}@example.com`, password: 'Omari9!Falcon2',
      role: 'agent', location: 'Kiambu', terms_accepted: true,
    });
    expect(res.status).toBe(201);
    const agentRow = await db('agents').where({ user_id: res.body.user.id }).first();
    expect(agentRow.location).toBe('Kiambu');
  });
});
