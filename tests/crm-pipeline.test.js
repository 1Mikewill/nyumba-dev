import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';

// server/routes/crm.js (the Agent CRM: leads, viewings, commissions,
// performance) had no integration coverage at all, despite being the surface
// an agent runs their actual book of business on -- and despite feeding the
// commission queue that an admin later turns into a real ledger credit.
//
// Note on identity: leads/viewings/commissions.agent_id here is a users.id,
// not an agents.id. That is the existing convention in this router.

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

let seq = 0;
async function makeAgent() {
  const { user, token } = await makeAuthedUser({ role: 'agent' });
  return { agent: user, token };
}

async function makeLead(agentId, overrides = {}) {
  seq += 1;
  const [{ id }] = await db('leads').insert({
    agent_id: agentId, name: `Lead ${seq}`, phone: `07000000${String(seq).padStart(2, '0')}`,
    source: 'direct', stage: 'new_inquiry', archived: false, ...overrides,
  }).returning('id');
  return id;
}

async function makeListing(agentId, overrides = {}) {
  seq += 1;
  const [{ id }] = await db('listings').insert({
    slug: `crm-listing-${Date.now()}-${seq}`, title: `CRM Listing ${seq}`, type: 'buy',
    county: 'Nairobi', town: 'Kilimani', price: 10000000, bedrooms: 3,
    agent_id: agentId, status: 'live', ...overrides,
  }).returning('id');
  return id;
}

describe('CRM leads -- ownership isolation', () => {
  it("never returns, updates, or archives another agent's lead", async () => {
    const { agent: alice, token: aliceToken } = await makeAgent();
    const { agent: bob } = await makeAgent();
    const bobLead = await makeLead(bob.id, { name: 'Bob Client' });
    await makeLead(alice.id, { name: 'Alice Client' });

    const list = await request(app).get('/api/crm/leads').set('Authorization', `Bearer ${aliceToken}`);
    expect(list.status).toBe(200);
    expect(list.body.map(l => l.name)).toEqual(['Alice Client']);

    // Every mutating route must scope by agent_id, not just the list route.
    const stage = await request(app).patch(`/api/crm/leads/${bobLead}/stage`)
      .set('Authorization', `Bearer ${aliceToken}`).send({ stage: 'closed' });
    expect(stage.status).toBe(404);

    const update = await request(app).put(`/api/crm/leads/${bobLead}`)
      .set('Authorization', `Bearer ${aliceToken}`).send({ name: 'Hijacked' });
    expect(update.status).toBe(404);

    await request(app).delete(`/api/crm/leads/${bobLead}`).set('Authorization', `Bearer ${aliceToken}`);

    const untouched = await db('leads').where({ id: bobLead }).first();
    expect(untouched.name).toBe('Bob Client');
    expect(untouched.stage).toBe('new_inquiry');
    expect(untouched.archived).toBe(false);
  });

  it('refuses a non-agent entirely', async () => {
    const { token } = await makeAuthedUser({ role: 'buyer' });
    expect((await request(app).get('/api/crm/leads').set('Authorization', `Bearer ${token}`)).status).toBe(403);
    expect((await request(app).get('/api/crm/leads')).status).toBe(401);
  });
});

describe('CRM leads -- lifecycle', () => {
  it('creates a lead, requiring a name and phone', async () => {
    const { agent, token } = await makeAgent();
    const bad = await request(app).post('/api/crm/leads').set('Authorization', `Bearer ${token}`)
      .send({ name: 'No Phone' });
    expect(bad.status).toBe(400);

    const res = await request(app).post('/api/crm/leads').set('Authorization', `Bearer ${token}`)
      .send({ name: 'Real Client', phone: '0722123456', budget_max: 8000000, preferred_location: 'Kilimani' });
    expect(res.status).toBe(201);

    const lead = await db('leads').where({ id: res.body.id }).first();
    expect(lead.agent_id).toBe(agent.id); // taken from the token, never the body
    expect(lead.stage).toBe('new_inquiry');
  });

  it('rejects an invalid pipeline stage without changing the lead', async () => {
    const { agent, token } = await makeAgent();
    const leadId = await makeLead(agent.id);
    const res = await request(app).patch(`/api/crm/leads/${leadId}/stage`)
      .set('Authorization', `Bearer ${token}`).send({ stage: 'nearly_sold' });
    expect(res.status).toBe(400);
    expect((await db('leads').where({ id: leadId }).first()).stage).toBe('new_inquiry');
  });

  it('archives rather than deletes, and archived leads drop out of the pipeline', async () => {
    const { agent, token } = await makeAgent();
    const leadId = await makeLead(agent.id, { name: 'Going Quiet' });

    await request(app).delete(`/api/crm/leads/${leadId}`).set('Authorization', `Bearer ${token}`);

    // The row survives -- archiving is a soft delete, so history is kept.
    const row = await db('leads').where({ id: leadId }).first();
    expect(row).toBeTruthy();
    expect(row.archived).toBe(true);

    const list = await request(app).get('/api/crm/leads').set('Authorization', `Bearer ${token}`);
    expect(list.body).toHaveLength(0);
    const pipeline = await request(app).get('/api/crm/leads/pipeline').set('Authorization', `Bearer ${token}`);
    expect(pipeline.body.total).toBe(0);
  });

  it('groups the pipeline by stage with every stage present, even when empty', async () => {
    const { agent, token } = await makeAgent();
    await makeLead(agent.id, { stage: 'qualified' });
    await makeLead(agent.id, { stage: 'qualified' });
    await makeLead(agent.id, { stage: 'offer_made' });

    const res = await request(app).get('/api/crm/leads/pipeline').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(3);
    expect(res.body.pipeline.qualified).toHaveLength(2);
    expect(res.body.pipeline.offer_made).toHaveLength(1);
    // An empty column must still exist, or the board renders a missing lane.
    expect(res.body.pipeline.lost).toEqual([]);
    expect(res.body.stages).toContain('viewing_booked');
  });

  it('searches by name, phone or email', async () => {
    const { agent, token } = await makeAgent();
    await makeLead(agent.id, { name: 'Wanjiru Mwangi', phone: '0712345678' });
    await makeLead(agent.id, { name: 'Otieno Odhiambo', phone: '0798765432' });

    const byName = await request(app).get('/api/crm/leads?q=Wanjiru').set('Authorization', `Bearer ${token}`);
    expect(byName.body.map(l => l.name)).toEqual(['Wanjiru Mwangi']);
    const byPhone = await request(app).get('/api/crm/leads?q=9876').set('Authorization', `Bearer ${token}`);
    expect(byPhone.body.map(l => l.name)).toEqual(['Otieno Odhiambo']);
  });
});

describe('CRM viewings drive the lead stage', () => {
  it('scheduling a viewing moves the lead to viewing_booked', async () => {
    const { agent, token } = await makeAgent();
    const leadId = await makeLead(agent.id);
    const listingId = await makeListing(agent.id);

    const res = await request(app).post('/api/crm/viewings').set('Authorization', `Bearer ${token}`)
      .send({ lead_id: leadId, listing_id: listingId, scheduled_at: '2026-11-01T10:00:00Z' });
    expect(res.status).toBe(201);

    expect((await db('leads').where({ id: leadId }).first()).stage).toBe('viewing_booked');
  });

  it('completing a viewing moves the lead on to viewed', async () => {
    const { agent, token } = await makeAgent();
    const leadId = await makeLead(agent.id);
    const listingId = await makeListing(agent.id);
    const { body } = await request(app).post('/api/crm/viewings').set('Authorization', `Bearer ${token}`)
      .send({ lead_id: leadId, listing_id: listingId, scheduled_at: '2026-11-01T10:00:00Z' });

    const res = await request(app).patch(`/api/crm/viewings/${body.id}`).set('Authorization', `Bearer ${token}`)
      .send({ status: 'completed', feedback: 'Liked the garden' });
    expect(res.status).toBe(200);

    expect((await db('leads').where({ id: leadId }).first()).stage).toBe('viewed');
    expect((await db('viewings').where({ id: body.id }).first()).feedback).toBe('Liked the garden');
  });

  it("refuses to schedule against another agent's lead", async () => {
    const { token: aliceToken } = await makeAgent();
    const { agent: bob } = await makeAgent();
    const bobLead = await makeLead(bob.id);
    const listingId = await makeListing(bob.id);

    const res = await request(app).post('/api/crm/viewings').set('Authorization', `Bearer ${aliceToken}`)
      .send({ lead_id: bobLead, listing_id: listingId, scheduled_at: '2026-11-01T10:00:00Z' });
    expect(res.status).toBe(404);
    expect(await db('viewings').count('id as n').first().then(r => Number(r.n))).toBe(0);
  });

  it("refuses to update another agent's viewing", async () => {
    const { token: aliceToken } = await makeAgent();
    const { agent: bob, token: bobToken } = await makeAgent();
    const bobLead = await makeLead(bob.id);
    const listingId = await makeListing(bob.id);
    const { body } = await request(app).post('/api/crm/viewings').set('Authorization', `Bearer ${bobToken}`)
      .send({ lead_id: bobLead, listing_id: listingId, scheduled_at: '2026-11-01T10:00:00Z' });

    const res = await request(app).patch(`/api/crm/viewings/${body.id}`)
      .set('Authorization', `Bearer ${aliceToken}`).send({ status: 'completed' });
    expect(res.status).toBe(404);
    expect((await db('leads').where({ id: bobLead }).first()).stage).toBe('viewing_booked'); // not advanced
  });
});

describe('CRM commissions', () => {
  it('derives commission_amount server-side from price x rate', async () => {
    const { agent, token } = await makeAgent();
    const res = await request(app).post('/api/crm/commissions').set('Authorization', `Bearer ${token}`)
      .send({ property_price: 10000000, commission_rate: 0.025, deal_type: 'sale' });
    expect(res.status).toBe(201);
    expect(res.body.commission_amount).toBe(250000);

    const row = await db('commissions').where({ agent_id: agent.id }).first();
    expect(Number(row.commission_amount)).toBe(250000);
    // An independent agent's deal is their own record ('tracked'): OMARI pays
    // commission only to Agora Prasis Group agents, whose deals start
    // 'pending' for an admin to verify (company-agent-commissions.test.js).
    expect(row.status).toBe('tracked');
  });

  it('requires both price and rate', async () => {
    const { token } = await makeAgent();
    expect((await request(app).post('/api/crm/commissions').set('Authorization', `Bearer ${token}`)
      .send({ property_price: 10000000 })).status).toBe(400);
    expect((await request(app).post('/api/crm/commissions').set('Authorization', `Bearer ${token}`)
      .send({ commission_rate: 0.025 })).status).toBe(400);
  });

  it('rejects a negative property_price rather than letting it become a real ledger credit', async () => {
    // A negative number is truthy, so a bare `!property_price` check (the
    // original code) let this straight through -- it needs a real sign/range
    // check, not just a presence check.
    const { token } = await makeAgent();
    const res = await request(app).post('/api/crm/commissions').set('Authorization', `Bearer ${token}`)
      .send({ property_price: -10000000, commission_rate: 0.025 });
    expect(res.status).toBe(400);
  });

  it('rejects a commission_rate outside the 0-1 fraction range', async () => {
    const { token } = await makeAgent();
    // Negative rate -- same truthiness gap as the negative price above.
    expect((await request(app).post('/api/crm/commissions').set('Authorization', `Bearer ${token}`)
      .send({ property_price: 10000000, commission_rate: -0.1 })).status).toBe(400);
    // A rate typed as a whole-number percentage (25) instead of a fraction
    // (0.25) would otherwise silently produce a commission larger than the
    // sale price itself.
    expect((await request(app).post('/api/crm/commissions').set('Authorization', `Bearer ${token}`)
      .send({ property_price: 10000000, commission_rate: 25 })).status).toBe(400);
  });

  it('counts only verified deals as earned, and pending separately', async () => {
    const { agent, token } = await makeAgent();
    const now = new Date();
    await db('commissions').insert([
      { agent_id: agent.id, deal_type: 'sale', property_price: 10000000, commission_rate: 0.025,
        commission_amount: 250000, status: 'verified', paid_date: now },
      { agent_id: agent.id, deal_type: 'sale', property_price: 4000000, commission_rate: 0.025,
        commission_amount: 100000, status: 'pending' },
      // A rejected deal is not money and must not appear in either total.
      { agent_id: agent.id, deal_type: 'sale', property_price: 9000000, commission_rate: 0.025,
        commission_amount: 225000, status: 'rejected' },
    ]);

    const res = await request(app).get('/api/crm/commissions').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.stats.paid_ytd).toBe(250000);
    expect(res.body.stats.earned_this_month).toBe(250000);
    expect(res.body.stats.pending_total).toBe(100000);
  });

  it("never shows another agent's commissions", async () => {
    const { token: aliceToken } = await makeAgent();
    const { agent: bob } = await makeAgent();
    await db('commissions').insert({
      agent_id: bob.id, deal_type: 'sale', property_price: 50000000, commission_rate: 0.025,
      commission_amount: 1250000, status: 'verified', paid_date: new Date(),
    });

    const res = await request(app).get('/api/crm/commissions').set('Authorization', `Bearer ${aliceToken}`);
    expect(res.body.commissions).toHaveLength(0);
    expect(res.body.stats.paid_ytd).toBe(0);
  });
});

describe('GET /api/crm/matches', () => {
  it('matches leads on budget and location, and only the requesting agent\'s leads', async () => {
    const { agent: alice, token: aliceToken } = await makeAgent();
    const { agent: bob } = await makeAgent();
    const listingId = await makeListing(alice.id, { price: 10000000, town: 'Kilimani' });

    const inBudget = await makeLead(alice.id, { name: 'In Budget', budget_min: 5000000, budget_max: 15000000, preferred_location: 'Kilimani' });
    await makeLead(alice.id, { name: 'Too Poor', budget_max: 2000000 });
    await makeLead(alice.id, { name: 'Wrong Place', preferred_location: 'Mombasa' });
    // Closed/lost leads are not live opportunities and must be excluded.
    await makeLead(alice.id, { name: 'Already Closed', stage: 'closed', budget_max: 15000000 });
    await makeLead(bob.id, { name: 'Bob Lead', budget_max: 15000000 });

    const res = await request(app).get(`/api/crm/matches?listing_id=${listingId}`)
      .set('Authorization', `Bearer ${aliceToken}`);
    expect(res.status).toBe(200);
    expect(res.body.matches.map(m => m.id)).toEqual([inBudget]);
    expect(res.body.count).toBe(1);
  });

  it('requires a listing_id and 404s on an unknown listing', async () => {
    const { token } = await makeAgent();
    expect((await request(app).get('/api/crm/matches').set('Authorization', `Bearer ${token}`)).status).toBe(400);
    expect((await request(app).get('/api/crm/matches?listing_id=999999').set('Authorization', `Bearer ${token}`)).status).toBe(404);
  });

  it('does NOT currently filter on property_type -- documenting real behaviour, see report', async () => {
    // server/routes/crm.js computes `typeMatch` and then does not include it in
    // the returned predicate (`return inBudget && locationMatch`). So a lead
    // looking for an Apartment is still matched against a Land listing.
    //
    // This is deliberately pinned as current behaviour rather than "fixed",
    // because it is genuinely ambiguous whether the omission is a slip or the
    // same conscious trade-off made in server/routes/admin/listings.js, whose
    // comment explains that listings.property_type is too inconsistently
    // populated to match on and that doing so "would mean anyone who picked a
    // specific type in their alert gets zero notifications, ever". If this
    // assertion ever fails, someone has resolved that question -- update it.
    const { agent, token } = await makeAgent();
    const listingId = await makeListing(agent.id, { property_type: 'Land', price: 10000000 });
    const leadId = await makeLead(agent.id, { name: 'Wants An Apartment', property_type: 'Apartment', budget_max: 15000000 });

    const res = await request(app).get(`/api/crm/matches?listing_id=${listingId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.body.matches.map(m => m.id)).toEqual([leadId]);
  });
});

describe('GET /api/crm/performance', () => {
  it('aggregates only this agent\'s own leads, viewings and verified commissions', async () => {
    const { agent: alice, token: aliceToken } = await makeAgent();
    const { agent: bob } = await makeAgent();

    await makeLead(alice.id, { source: 'whatsapp' });
    await makeLead(alice.id, { source: 'whatsapp' });
    await makeLead(alice.id, { source: 'referral', stage: 'closed' });
    await makeLead(bob.id, { source: 'referral' });

    const listingId = await makeListing(alice.id);
    await db('viewings').insert({ lead_id: null, listing_id: listingId, agent_id: alice.id, status: 'pending' });

    await db('commissions').insert([
      { agent_id: alice.id, deal_type: 'sale', property_price: 1, commission_rate: 0.025, commission_amount: 300000, status: 'verified', paid_date: new Date() },
      { agent_id: alice.id, deal_type: 'sale', property_price: 1, commission_rate: 0.025, commission_amount: 999999, status: 'pending' },
      { agent_id: bob.id, deal_type: 'sale', property_price: 1, commission_rate: 0.025, commission_amount: 500000, status: 'verified', paid_date: new Date() },
    ]);

    const res = await request(app).get('/api/crm/performance').set('Authorization', `Bearer ${aliceToken}`);
    expect(res.status).toBe(200);
    expect(res.body.total_leads).toBe(3);
    expect(res.body.closed_deals).toBe(1);
    expect(res.body.total_viewings).toBe(1);
    expect(res.body.conversion_rate).toBe('33.3');
    // Only verified money counts, and only this agent's.
    expect(res.body.commission_earned_kes).toBe(300000);
    const bySource = Object.fromEntries(res.body.leads_by_source.map(r => [r.source, Number(r.count)]));
    expect(bySource).toEqual({ whatsapp: 2, referral: 1 });
  });

  it('reports a zero conversion rate rather than dividing by zero for a new agent', async () => {
    const { token } = await makeAgent();
    const res = await request(app).get('/api/crm/performance').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.total_leads).toBe(0);
    expect(res.body.conversion_rate).toBe('0.0');
    expect(res.body.commission_earned_kes).toBe(0);
  });
});
