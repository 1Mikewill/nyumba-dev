import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

async function makeProperty(overrides = {}) {
  const owner = await makeAuthedUser({ role: 'landlord' });
  const [{ id }] = await db('properties').insert({
    title: 'Admin Test Building', county: 'Nairobi', town: 'Westlands',
    agent_id: owner.user.id, status: 'pending', ...overrides,
  }).returning('id');
  return { id, owner };
}

describe('GET /api/admin/properties', () => {
  it('rejects a non-admin', async () => {
    const { token } = await makeAuthedUser({ role: 'landlord' });
    const res = await request(app).get('/api/admin/properties').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
  });

  it('defaults to the pending queue', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    await makeProperty({ status: 'pending', title: 'Pending One' });
    await makeProperty({ status: 'live', title: 'Already Live' });

    const res = await request(app).get('/api/admin/properties').set('Authorization', `Bearer ${admin.token}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].title).toBe('Pending One');
    expect(res.body.data[0].agent_name).toBeTruthy(); // joined from users
  });

  it('filters by an explicit status', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    await makeProperty({ status: 'rejected', title: 'Rejected One' });
    await makeProperty({ status: 'live', title: 'Live One' });

    const res = await request(app).get('/api/admin/properties?status=rejected').set('Authorization', `Bearer ${admin.token}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].title).toBe('Rejected One');
  });

  it('includes a status breakdown summary scoped to the whole table', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    await makeProperty({ status: 'pending' });
    await makeProperty({ status: 'live' });
    await makeProperty({ status: 'live' });

    const res = await request(app).get('/api/admin/properties').set('Authorization', `Bearer ${admin.token}`);
    expect(res.status).toBe(200);
    expect(res.body.summary.status).toEqual({ pending: 1, live: 2 });
  });
});

describe('PATCH /api/admin/properties/:id/status', () => {
  it('rejects a non-admin', async () => {
    const { token } = await makeAuthedUser({ role: 'landlord' });
    const { id } = await makeProperty();
    const res = await request(app).patch(`/api/admin/properties/${id}/status`)
      .set('Authorization', `Bearer ${token}`).send({ status: 'live' });
    expect(res.status).toBe(403);
  });

  it('approves a pending property to live', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const { id } = await makeProperty({ status: 'pending' });

    const res = await request(app).patch(`/api/admin/properties/${id}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'live' });
    expect(res.status).toBe(200);
    expect(res.body.message).toMatch(/live/i);

    const row = await db('properties').where({ id }).first();
    expect(row.status).toBe('live');
  });

  it('rejects an invalid status value', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const { id } = await makeProperty();
    const res = await request(app).patch(`/api/admin/properties/${id}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'approved' });
    expect(res.status).toBe(400);
  });

  it('404s for a non-existent property', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const res = await request(app).patch('/api/admin/properties/999999/status')
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'live' });
    expect(res.status).toBe(404);
  });

  it('records the change in the audit log', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const { id } = await makeProperty({ status: 'pending' });
    await request(app).patch(`/api/admin/properties/${id}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'rejected' });

    const log = await request(app).get('/api/admin/audit-log').set('Authorization', `Bearer ${admin.token}`);
    const entry = log.body.data.find(e => e.action === 'property.status');
    expect(entry).toBeTruthy();
    expect(entry.target_id).toBe(id);
    expect(entry.details).toEqual({ from: 'pending', to: 'rejected' });
  });
});
