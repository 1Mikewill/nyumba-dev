import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

describe('GET /api/admin/users', () => {
  it('rejects a non-admin', async () => {
    const { token } = await makeAuthedUser({ role: 'buyer' });
    const res = await request(app).get('/api/admin/users').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
  });

  it('lists, searches by name/email, and filters by role', async () => {
    const { token } = await makeAuthedUser({ role: 'admin' });
    await makeAuthedUser({ name: 'Amina Wanjiru', email: 'amina@example.com', role: 'agent' });
    await makeAuthedUser({ name: 'Brian Otieno', email: 'brian@example.com', role: 'buyer' });

    const all = await request(app).get('/api/admin/users').set('Authorization', `Bearer ${token}`);
    expect(all.status).toBe(200);
    expect(all.body.total).toBeGreaterThanOrEqual(3); // includes the admin itself

    const searched = await request(app).get('/api/admin/users?search=amina').set('Authorization', `Bearer ${token}`);
    expect(searched.body.data.map(u => u.email)).toEqual(['amina@example.com']);

    const filtered = await request(app).get('/api/admin/users?role=agent').set('Authorization', `Bearer ${token}`);
    expect(filtered.body.data.every(u => u.role === 'agent')).toBe(true);
    expect(filtered.body.data.some(u => u.email === 'amina@example.com')).toBe(true);
  });

  it('never includes password_hash in the response', async () => {
    const { token } = await makeAuthedUser({ role: 'admin' });
    await makeAuthedUser({ role: 'buyer' });
    const res = await request(app).get('/api/admin/users').set('Authorization', `Bearer ${token}`);
    expect(res.body.data.every(u => !('password_hash' in u))).toBe(true);
  });

  it('reports subscription_status for a landlord with an active subscription, and null for everyone else', async () => {
    const { token } = await makeAuthedUser({ role: 'admin' });
    const { user: landlord } = await makeAuthedUser({ role: 'landlord' });
    await db('landlord_subscriptions').insert({ landlord_id: landlord.id, amount: 500, status: 'active' });
    await makeAuthedUser({ role: 'buyer' });

    const res = await request(app).get('/api/admin/users').set('Authorization', `Bearer ${token}`);
    const row = res.body.data.find(u => u.id === landlord.id);
    expect(row.subscription_status).toBe('active');
    expect(res.body.data.filter(u => u.role !== 'landlord').every(u => u.subscription_status === null)).toBe(true);
  });
});

describe('PATCH /api/admin/users/:id/suspend', () => {
  it('rejects a non-admin', async () => {
    const { token } = await makeAuthedUser({ role: 'buyer' });
    const target = await makeAuthedUser({ role: 'buyer' });
    const res = await request(app).patch(`/api/admin/users/${target.user.id}/suspend`)
      .set('Authorization', `Bearer ${token}`).send({ suspended: true });
    expect(res.status).toBe(403);
  });

  it('blocks an admin from suspending themselves', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const res = await request(app).patch(`/api/admin/users/${admin.user.id}/suspend`)
      .set('Authorization', `Bearer ${admin.token}`).send({ suspended: true });
    expect(res.status).toBe(400);
  });

  it('suspending a user blocks future login and immediately kills their current session', async () => {
    const { token: adminToken } = await makeAuthedUser({ role: 'admin' });
    const target = await makeAuthedUser({ role: 'buyer' });

    // The target's existing token works before suspension.
    const before = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${target.token}`);
    expect(before.status).toBe(200);

    const suspend = await request(app).patch(`/api/admin/users/${target.user.id}/suspend`)
      .set('Authorization', `Bearer ${adminToken}`).send({ suspended: true });
    expect(suspend.status).toBe(200);

    // Same token, now rejected everywhere -- not just on a fresh login.
    const after = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${target.token}`);
    expect(after.status).toBe(403);

    const login = await request(app).post('/api/auth/login').send({ email: target.user.email, password: 'Omari9!Falcon2' });
    expect(login.status).toBe(403);
  });

  it('reactivating clears the suspension and allows login again', async () => {
    const { token: adminToken } = await makeAuthedUser({ role: 'admin' });
    const target = await makeAuthedUser({ role: 'buyer' });
    await request(app).patch(`/api/admin/users/${target.user.id}/suspend`)
      .set('Authorization', `Bearer ${adminToken}`).send({ suspended: true });

    const reactivate = await request(app).patch(`/api/admin/users/${target.user.id}/suspend`)
      .set('Authorization', `Bearer ${adminToken}`).send({ suspended: false });
    expect(reactivate.status).toBe(200);

    const login = await request(app).post('/api/auth/login').send({ email: target.user.email, password: 'Omari9!Falcon2' });
    expect(login.status).toBe(200);
  });
});

describe('PATCH /api/admin/users/:id/role', () => {
  it('rejects an invalid role', async () => {
    const { token } = await makeAuthedUser({ role: 'admin' });
    const target = await makeAuthedUser({ role: 'buyer' });
    const res = await request(app).patch(`/api/admin/users/${target.user.id}/role`)
      .set('Authorization', `Bearer ${token}`).send({ role: 'superuser' });
    expect(res.status).toBe(400);
  });

  it('blocks an admin from changing their own role', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const res = await request(app).patch(`/api/admin/users/${admin.user.id}/role`)
      .set('Authorization', `Bearer ${admin.token}`).send({ role: 'buyer' });
    expect(res.status).toBe(400);
  });

  it('changes the role and revokes the old token so the stale role cannot be used', async () => {
    const { token: adminToken } = await makeAuthedUser({ role: 'admin' });
    const target = await makeAuthedUser({ role: 'buyer' });
    const staleToken = target.token;

    const res = await request(app).patch(`/api/admin/users/${target.user.id}/role`)
      .set('Authorization', `Bearer ${adminToken}`).send({ role: 'agent' });
    expect(res.status).toBe(200);

    const row = await db('users').where({ id: target.user.id }).first();
    expect(row.role).toBe('agent');

    // The old token embeds role:'buyer' and a stale token_version -- both
    // must be rejected, not silently treated as still-valid-but-wrong-role.
    const staleUse = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${staleToken}`);
    expect(staleUse.status).toBe(401);

    const freshLogin = await request(app).post('/api/auth/login').send({ email: target.user.email, password: 'Omari9!Falcon2' });
    expect(freshLogin.body.user.role).toBe('agent');
  });
});
