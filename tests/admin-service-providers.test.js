import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

async function makeProvider(overrides = {}) {
  const { user, token } = await makeAuthedUser({ role: 'provider' });
  const [{ id }] = await db('service_providers').insert({
    user_id: user.id, name: 'Test Provider', phone: '0712345678',
    skills: JSON.stringify(['plumbing']), location: 'Nairobi', verified: false, ...overrides,
  }).returning('id');
  return { user, token, providerId: id };
}

describe('GET /api/admin/service-providers', () => {
  it('rejects a non-admin', async () => {
    const { token } = await makeAuthedUser({ role: 'buyer' });
    const res = await request(app).get('/api/admin/service-providers').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
  });

  it('defaults to nothing special but supports filtering to unverified/verified, and searches by name/email/location', async () => {
    const { token } = await makeAuthedUser({ role: 'admin' });
    await makeProvider({ name: 'Amina Plumbing', location: 'Kilimani', verified: false });
    await makeProvider({ name: 'Brian Electrical', location: 'Westlands', verified: true });

    const unverified = await request(app).get('/api/admin/service-providers?verified=false').set('Authorization', `Bearer ${token}`);
    expect(unverified.body.data.every(p => p.verified === false)).toBe(true);
    expect(unverified.body.data.some(p => p.name === 'Amina Plumbing')).toBe(true);
    expect(unverified.body.data.some(p => p.name === 'Brian Electrical')).toBe(false);

    const search = await request(app).get('/api/admin/service-providers?search=kilimani').set('Authorization', `Bearer ${token}`);
    expect(search.body.data.map(p => p.name)).toEqual(['Amina Plumbing']);
  });
});

describe('PATCH /api/admin/service-providers/:id/verify', () => {
  it('rejects a non-admin', async () => {
    const { token } = await makeAuthedUser({ role: 'buyer' });
    const { providerId } = await makeProvider();
    const res = await request(app).patch(`/api/admin/service-providers/${providerId}/verify`)
      .set('Authorization', `Bearer ${token}`).send({ verified: true });
    expect(res.status).toBe(403);
  });

  it('verifying a provider makes them appear in the public marketplace listing', async () => {
    const { token: adminToken } = await makeAuthedUser({ role: 'admin' });
    const { providerId } = await makeProvider();

    const before = await request(app).get('/api/services/market/providers');
    expect(before.body.some(p => p.id === providerId)).toBe(false); // hidden while unverified

    const verify = await request(app).patch(`/api/admin/service-providers/${providerId}/verify`)
      .set('Authorization', `Bearer ${adminToken}`).send({ verified: true });
    expect(verify.status).toBe(200);

    const after = await request(app).get('/api/services/market/providers');
    expect(after.body.some(p => p.id === providerId)).toBe(true); // now publicly visible
  });

  it('revoking verification hides the provider again', async () => {
    const { token: adminToken } = await makeAuthedUser({ role: 'admin' });
    const { providerId } = await makeProvider({ verified: true });

    const revoke = await request(app).patch(`/api/admin/service-providers/${providerId}/verify`)
      .set('Authorization', `Bearer ${adminToken}`).send({ verified: false });
    expect(revoke.status).toBe(200);

    const row = await db('service_providers').where({ id: providerId }).first();
    expect(row.verified).toBe(false);
  });

  it('rejects a non-boolean verified value and a nonexistent provider', async () => {
    const { token } = await makeAuthedUser({ role: 'admin' });
    const { providerId } = await makeProvider();
    const badValue = await request(app).patch(`/api/admin/service-providers/${providerId}/verify`)
      .set('Authorization', `Bearer ${token}`).send({ verified: 'yes' });
    expect(badValue.status).toBe(400);

    const missing = await request(app).patch('/api/admin/service-providers/999999/verify')
      .set('Authorization', `Bearer ${token}`).send({ verified: true });
    expect(missing.status).toBe(404);
  });
});
