import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

async function listingFor(user, status = 'live', extra = {}) {
  const [{ id }] = await db('listings').insert({
    title: 'Kilimani 2BR', type: 'rent', county: 'Nairobi', town: 'Kilimani', price: 75000,
    agent_id: user.id, status, ...extra,
  }).returning('id');
  return id;
}

const post = (path, token) => request(app).post(path).set('Authorization', `Bearer ${token}`);

describe('agents unlist and relist their own listings', () => {
  it('unlisting a live listing hides it from the public, and relisting puts it straight back live', async () => {
    const agent = await makeAuthedUser({ role: 'agent' });
    const id = await listingFor(agent.user);

    const off = await post(`/api/listings/${id}/unlist`, agent.token);
    expect(off.status).toBe(200);
    expect(off.body.status).toBe('unlisted');
    expect((await request(app).get(`/api/listings/${id}`)).status).toBe(404);
    expect((await request(app).get('/api/listings?type=rent')).body.data.map(l => l.id)).not.toContain(id);
    // Still the agent's own, with nothing deleted.
    const mine = await request(app).get('/api/listings/mine').set('Authorization', `Bearer ${agent.token}`);
    expect(mine.body.find(l => l.id === id).status).toBe('unlisted');

    const on = await post(`/api/listings/${id}/relist`, agent.token);
    expect(on.status).toBe(200);
    expect(on.body).toMatchObject({ status: 'live', message: 'Listing relisted. It is live on OMARI again.' });
    expect((await request(app).get(`/api/listings/${id}`)).status).toBe(200);
    expect((await db('listings').where({ id }).first()).unlisted_from).toBeNull();
  });

  it('a listing unlisted while waiting for review goes back to review, not live', async () => {
    const agent = await makeAuthedUser({ role: 'agent' });
    const id = await listingFor(agent.user, 'pending');
    await post(`/api/listings/${id}/unlist`, agent.token).expect(200);
    const on = await post(`/api/listings/${id}/relist`, agent.token);
    expect(on.body.status).toBe('pending');
  });

  it('hosts can unlist their stays too', async () => {
    const host = await makeAuthedUser({ role: 'host' });
    const id = await listingFor(host.user, 'live', { type: 'stay', nightly_rate: 5000 });
    expect((await post(`/api/listings/${id}/unlist`, host.token)).status).toBe(200);
  });

  it('nobody can unlist or relist someone else\'s listing', async () => {
    const owner = await makeAuthedUser({ role: 'agent' });
    const other = await makeAuthedUser({ role: 'agent' });
    const id = await listingFor(owner.user);
    expect((await post(`/api/listings/${id}/unlist`, other.token)).status).toBe(403);
    expect((await db('listings').where({ id }).first()).status).toBe('live');
    expect((await request(app).post(`/api/listings/${id}/unlist`)).status).toBe(401);
  });

  it('refuses the wrong starting status and a missing listing', async () => {
    const agent = await makeAuthedUser({ role: 'agent' });
    const rejected = await listingFor(agent.user, 'rejected');
    expect((await post(`/api/listings/${rejected}/unlist`, agent.token)).status).toBe(409);
    const live = await listingFor(agent.user, 'live');
    expect((await post(`/api/listings/${live}/relist`, agent.token)).status).toBe(409);
    expect((await post('/api/listings/999999/unlist', agent.token)).status).toBe(404);
  });

  it('landlords keep their own unit-type unlist flow', async () => {
    const landlord = await makeAuthedUser({ role: 'landlord' });
    const id = await listingFor(landlord.user);
    const res = await post(`/api/listings/${id}/unlist`, landlord.token);
    expect(res.status).toBe(200);
    expect(res.body.message).toBe('Unit type unlisted');
    expect((await post(`/api/listings/${id}/relist`, landlord.token)).status).toBe(404);
  });
});
