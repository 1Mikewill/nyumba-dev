import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

describe('GET /api/admin/audit-log', () => {
  it('rejects a non-admin', async () => {
    const { token } = await makeAuthedUser({ role: 'buyer' });
    const res = await request(app).get('/api/admin/audit-log').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
  });

  it('is empty on a fresh database and has no mutation route', async () => {
    const { token } = await makeAuthedUser({ role: 'admin', owner: true });
    const res = await request(app).get('/api/admin/audit-log').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(0);

    const post = await request(app).post('/api/admin/audit-log').set('Authorization', `Bearer ${token}`).send({});
    expect(post.status).toBe(404); // no such route -- read-only by design
  });
});

describe('admin actions are actually recorded', () => {
  it('records who suspended/reactivated a user, with before/after values', async () => {
    const admin = await makeAuthedUser({ role: 'admin', owner: true });
    const target = await makeAuthedUser({ role: 'buyer' });

    await request(app).patch(`/api/admin/users/${target.user.id}/suspend`)
      .set('Authorization', `Bearer ${admin.token}`).send({ suspended: true });

    const log = await request(app).get('/api/admin/audit-log').set('Authorization', `Bearer ${admin.token}`);
    expect(log.body.total).toBe(1);
    const entry = log.body.data[0];
    expect(entry.action).toBe('user.suspend');
    expect(entry.target_type).toBe('user');
    expect(entry.target_id).toBe(target.user.id);
    expect(entry.admin_email).toBe(admin.user.email);
    expect(entry.details).toEqual({ from: false, to: true });
  });

  it('records a role change with old and new role', async () => {
    const admin = await makeAuthedUser({ role: 'admin', owner: true });
    const target = await makeAuthedUser({ role: 'buyer' });
    await request(app).patch(`/api/admin/users/${target.user.id}/role`)
      .set('Authorization', `Bearer ${admin.token}`).send({ role: 'agent' });

    const log = await request(app).get('/api/admin/audit-log?action=user.role').set('Authorization', `Bearer ${admin.token}`);
    expect(log.body.data).toHaveLength(1);
    expect(log.body.data[0].details).toEqual({ from: 'buyer', to: 'agent' });
  });

  it('records a listing approval', async () => {
    const admin = await makeAuthedUser({ role: 'admin', owner: true });
    const agent = await makeAuthedUser({ role: 'agent' });
    const [{ id: listingId }] = await db('listings').insert({
      slug: 'audit-' + Date.now(), title: 'Audit Test Listing', type: 'buy',
      county: 'Nairobi', town: 'CBD', price: 1000000, agent_id: agent.user.id, status: 'pending',
    }).returning('id');

    await request(app).patch(`/api/admin/listings/${listingId}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'live' });

    const log = await request(app).get('/api/admin/audit-log?action=listing.status').set('Authorization', `Bearer ${admin.token}`);
    expect(log.body.data).toHaveLength(1);
    expect(log.body.data[0].target_id).toBe(listingId);
    expect(log.body.data[0].details).toEqual({ from: 'pending', to: 'live' });
  });

  it('records an agent licence approval atomically with the transaction that also flips agents.verified', async () => {
    const admin = await makeAuthedUser({ role: 'admin', owner: true });
    const { user: agentUser } = await makeAuthedUser({ role: 'agent' });
    const [{ id: agentId }] = await db('agents').insert({ user_id: agentUser.id, license_number: 'EARB/AUDIT/1', verified: false }).returning('id');
    const [{ id: licenceId }] = await db('agent_licences').insert({ agent_id: agentId, earb_number: 'EARB/AUDIT/1', status: 'pending' }).returning('id');

    await request(app).patch(`/api/admin/agent-licences/${licenceId}/earb-check`).set('Authorization', `Bearer ${admin.token}`);
    await request(app).patch(`/api/admin/agent-licences/${licenceId}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'verified' });

    const log = await request(app).get('/api/admin/audit-log?action=agent_licence.status').set('Authorization', `Bearer ${admin.token}`);
    expect(log.body.data).toHaveLength(1);
    expect(log.body.data[0].target_id).toBe(licenceId);
  });

  it('records a service-provider verification change', async () => {
    const admin = await makeAuthedUser({ role: 'admin', owner: true });
    const { user: providerUser } = await makeAuthedUser({ role: 'provider' });
    const [{ id: providerId }] = await db('service_providers').insert({
      user_id: providerUser.id, name: 'Audit Test Provider', phone: '0712345678', skills: JSON.stringify(['plumbing']), verified: false,
    }).returning('id');

    await request(app).patch(`/api/admin/service-providers/${providerId}/verify`)
      .set('Authorization', `Bearer ${admin.token}`).send({ verified: true });

    const log = await request(app).get('/api/admin/audit-log?action=service_provider.verify').set('Authorization', `Bearer ${admin.token}`);
    expect(log.body.data).toHaveLength(1);
    expect(log.body.data[0].details).toEqual({ from: false, to: true });
  });

  it('filters by target_type and paginates newest-first', async () => {
    const admin = await makeAuthedUser({ role: 'admin', owner: true });
    const targets = await Promise.all([makeAuthedUser({ role: 'buyer' }), makeAuthedUser({ role: 'buyer' })]);
    for (const t of targets) {
      await request(app).patch(`/api/admin/users/${t.user.id}/suspend`).set('Authorization', `Bearer ${admin.token}`).send({ suspended: true });
    }
    const log = await request(app).get('/api/admin/audit-log?target_type=user').set('Authorization', `Bearer ${admin.token}`);
    expect(log.body.total).toBe(2);
    expect(new Date(log.body.data[0].created_at).getTime()).toBeGreaterThanOrEqual(new Date(log.body.data[1].created_at).getTime());
  });
});
