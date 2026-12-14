import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

// An agent whose EARB licence is verified, so their listings can be
// featured. `earb: false` gives an agent with no licence.
async function makeAgent({ earb = 'verified', expiry = null } = {}) {
  const agent = await makeAuthedUser({ role: 'agent' });
  if (earb) {
    const [{ id: agentRowId }] = await db('agents').insert({ user_id: agent.user.id, verified: earb === 'verified' }).returning('id');
    await db('agent_licences').insert({ agent_id: agentRowId, earb_number: 'EARB/' + agent.user.id, status: earb, expiry_date: expiry });
  }
  return agent;
}

async function makeListing(overrides = {}) {
  const agent = await makeAgent();
  const [{ id }] = await db('listings').insert({
    slug: 'featured-test-' + Date.now() + Math.random(), title: 'Featured Test Listing',
    type: 'buy', county: 'Nairobi', town: 'Kilimani', price: 8000000,
    agent_id: agent.user.id, status: 'live', ...overrides,
  }).returning('id');
  return id;
}

describe('PATCH /api/admin/listings/:id/featured', () => {
  it('rejects a non-admin', async () => {
    const { token } = await makeAuthedUser({ role: 'agent' });
    const listingId = await makeListing();
    const res = await request(app).patch(`/api/admin/listings/${listingId}/featured`)
      .set('Authorization', `Bearer ${token}`).send({ featured: true });
    expect(res.status).toBe(403);
  });

  it('marks a listing featured and it now appears in ?featured=true', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const listingId = await makeListing();

    const patch = await request(app).patch(`/api/admin/listings/${listingId}/featured`)
      .set('Authorization', `Bearer ${admin.token}`).send({ featured: true });
    expect(patch.status).toBe(200);
    expect(patch.body.message).toMatch(/featured/i);

    const listing = await db('listings').where({ id: listingId }).first();
    expect(listing.featured).toBe(true);

    const publicRes = await request(app).get('/api/listings?featured=true');
    expect(publicRes.status).toBe(200);
    expect(publicRes.body.data.some(l => l.id === listingId)).toBe(true);
  });

  it('unmarks a featured listing', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const listingId = await makeListing({ featured: true });

    const res = await request(app).patch(`/api/admin/listings/${listingId}/featured`)
      .set('Authorization', `Bearer ${admin.token}`).send({ featured: false });
    expect(res.status).toBe(200);

    const listing = await db('listings').where({ id: listingId }).first();
    expect(listing.featured).toBe(false);
  });

  it('rejects a non-boolean featured value', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const listingId = await makeListing();
    const res = await request(app).patch(`/api/admin/listings/${listingId}/featured`)
      .set('Authorization', `Bearer ${admin.token}`).send({ featured: 'yes' });
    expect(res.status).toBe(400);
  });

  it('404s for a non-existent listing', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const res = await request(app).patch('/api/admin/listings/999999/featured')
      .set('Authorization', `Bearer ${admin.token}`).send({ featured: true });
    expect(res.status).toBe(404);
  });

  it('records the change in the audit log', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const listingId = await makeListing();
    await request(app).patch(`/api/admin/listings/${listingId}/featured`)
      .set('Authorization', `Bearer ${admin.token}`).send({ featured: true });

    const log = await request(app).get('/api/admin/audit-log').set('Authorization', `Bearer ${admin.token}`);
    const entry = log.body.data.find(e => e.action === 'listing.featured');
    expect(entry).toBeTruthy();
    expect(entry.target_id).toBe(listingId);
    expect(entry.details).toEqual({ from: false, to: true });
  });
});

describe('any property can be featured', () => {
  it('features a rental, a stay, land and a landlord-owned listing, and the featured list returns them all', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const landlord = await makeAuthedUser({ role: 'landlord' });
    const ids = [
      await makeListing({ type: 'rent', title: 'Featured rental' }),
      await makeListing({ type: 'stay', title: 'Featured stay' }),
      await makeListing({ type: 'land', title: 'Featured land' }),
      await makeListing({ type: 'buy', title: 'Landlord house', agent_id: landlord.user.id }),
    ];
    for (const id of ids) {
      const res = await request(app).patch(`/api/admin/listings/${id}/featured`)
        .set('Authorization', `Bearer ${admin.token}`).send({ featured: true });
      expect(res.status).toBe(200);
    }
    await makeListing({ type: 'buy', title: 'Not featured' });

    const list = await request(app).get('/api/listings?featured=true&limit=6');
    expect(list.status).toBe(200);
    expect(list.body.data.map(l => l.title).sort()).toEqual(['Featured land', 'Featured rental', 'Featured stay', 'Landlord house']);
  });

  it('shows the admin whether an agent owner has a verified EARB licence, and nothing for a landlord', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const verifiedAgent = await makeAuthedUser({ role: 'agent' });
    const landlord = await makeAuthedUser({ role: 'landlord' });
    const [{ id: agentRowId }] = await db('agents').insert({ user_id: verifiedAgent.user.id, verified: true }).returning('id');
    await db('agent_licences').insert({ agent_id: agentRowId, earb_number: 'EARB/1234', status: 'verified' });
    await makeListing({ title: 'Verified agent listing', agent_id: verifiedAgent.user.id });
    const unlicensed = await makeAuthedUser({ role: 'agent' });
    await makeListing({ title: 'Unlicensed agent listing', agent_id: unlicensed.user.id });
    await makeListing({ title: 'Landlord listing', agent_id: landlord.user.id });

    const res = await request(app).get('/api/admin/listings?status=live').set('Authorization', `Bearer ${admin.token}`);
    expect(res.status).toBe(200);
    const byTitle = Object.fromEntries(res.body.data.map(l => [l.title, l]));
    expect(byTitle['Verified agent listing'].agent_earb_status).toBe('verified');
    expect(byTitle['Unlicensed agent listing'].agent_earb_status).toBe('none');
    expect(byTitle['Landlord listing'].agent_earb_status).toBeUndefined();
  });
});

describe('featuring an agent’s listing needs a verified EARB licence, unless an admin approves it', () => {
  const feature = (token, id, body) => request(app).patch(`/api/admin/listings/${id}/featured`)
    .set('Authorization', `Bearer ${token}`).send(body);
  const featuredIds = async () => (await request(app).get('/api/listings?featured=true')).body.data.map(l => l.id);

  it('a verified-EARB agent’s listing is featured straight away', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const agent = await makeAgent();
    const id = await makeListing({ agent_id: agent.user.id });
    const res = await feature(admin.token, id, { featured: true });
    expect(res.status).toBe(200);
    expect((await db('listings').where({ id }).first()).featured_override).toBe(false);
    expect(await featuredIds()).toContain(id);
  });

  it('an unverified agent’s listing is held back until the admin confirms, and the approval is recorded', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const agent = await makeAgent({ earb: 'pending' });
    const id = await makeListing({ agent_id: agent.user.id });

    const blocked = await feature(admin.token, id, { featured: true });
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe('earb_required');
    expect(blocked.body.error).toMatch(/EARB licence isn’t verified/);
    expect((await db('listings').where({ id }).first()).featured).toBe(false);

    const approved = await feature(admin.token, id, { featured: true, approve_without_earb: true });
    expect(approved.status).toBe(200);
    const row = await db('listings').where({ id }).first();
    expect(row).toMatchObject({ featured: true, featured_override: true });
    expect(await featuredIds()).toContain(id);
    const log = await db('admin_audit_log').where({ action: 'listing.featured', target_id: id }).first();
    expect(log.details).toEqual({ from: false, to: true, approved_without_earb: true });
  });

  it('an admin’s featuring approval for an agent lets all their listings be featured, and withdrawing it takes them back off', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const agent = await makeAgent({ earb: false });
    const id = await makeListing({ agent_id: agent.user.id });

    const grant = await request(app).put(`/api/admin/agents/${agent.user.id}/featuring-approval`)
      .set('Authorization', `Bearer ${admin.token}`).send({ approved: true });
    expect(grant.status).toBe(200);
    expect((await feature(admin.token, id, { featured: true })).status).toBe(200);
    expect(await featuredIds()).toContain(id);

    const revoke = await request(app).put(`/api/admin/agents/${agent.user.id}/featuring-approval`)
      .set('Authorization', `Bearer ${admin.token}`).send({ approved: false });
    expect(revoke.status).toBe(200);
    expect(await featuredIds()).not.toContain(id);

    const actions = (await db('admin_audit_log').where({ action: 'agent.featuring_approval' }).orderBy('id')).map(r => r.details);
    expect(actions).toEqual([{ from: false, to: true }, { from: true, to: false }]);
    const notes = await db('notifications').where({ user_id: agent.user.id, type: 'featuring_approval' });
    expect(notes).toHaveLength(2);
  });

  it('a featured listing drops out of featured placement when the agent’s licence expires', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const agent = await makeAgent({ earb: 'verified', expiry: '2099-01-01' });
    const id = await makeListing({ agent_id: agent.user.id });
    expect((await feature(admin.token, id, { featured: true })).status).toBe(200);
    expect(await featuredIds()).toContain(id);
    await db('agent_licences').update({ expiry_date: '2020-01-01' });
    expect(await featuredIds()).not.toContain(id);
  });

  it('landlords and hosts are unaffected: their listings are featured without any licence', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const landlord = await makeAuthedUser({ role: 'landlord' });
    const host = await makeAuthedUser({ role: 'host' });
    const a = await makeListing({ agent_id: landlord.user.id, type: 'rent' });
    const b = await makeListing({ agent_id: host.user.id, type: 'stay' });
    expect((await feature(admin.token, a, { featured: true })).status).toBe(200);
    expect((await feature(admin.token, b, { featured: true })).status).toBe(200);
    expect(await featuredIds()).toEqual(expect.arrayContaining([a, b]));
    const noApproval = await request(app).put(`/api/admin/agents/${landlord.user.id}/featuring-approval`)
      .set('Authorization', `Bearer ${admin.token}`).send({ approved: true });
    expect(noApproval.status).toBe(400);
  });

  it('only an admin can grant featuring approval', async () => {
    const agent = await makeAgent({ earb: false });
    const res = await request(app).put(`/api/admin/agents/${agent.user.id}/featuring-approval`)
      .set('Authorization', `Bearer ${agent.token}`).send({ approved: true });
    expect(res.status).toBe(403);
  });

  it('tells the agent whether their listings can be featured', async () => {
    const agent = await makeAgent({ earb: 'pending' });
    const res = await request(app).get('/api/crm/licence').set('Authorization', `Bearer ${agent.token}`);
    expect(res.status).toBe(200);
    expect(res.body.featuring).toEqual({ allowed: false, approved_by_admin: false, earb_verified: false });
  });
});
