import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll } from './helpers/db.js';
import { makeUser, tokenFor } from './helpers/auth.js';

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

describe('requireAuth', () => {
  it('rejects a request with no Authorization header', async () => {
    const res = await request(app).get('/api/bookings');
    expect(res.status).toBe(401);
  });

  it('rejects a malformed Authorization header (no Bearer prefix)', async () => {
    const res = await request(app).get('/api/bookings').set('Authorization', 'sometoken');
    expect(res.status).toBe(401);
  });

  it('rejects a token signed with the wrong secret', async () => {
    const user = await makeUser();
    const badToken = jwt.sign({ id: user.id, email: user.email, role: user.role, token_version: 0 }, 'wrong-secret');
    const res = await request(app).get('/api/bookings').set('Authorization', `Bearer ${badToken}`);
    expect(res.status).toBe(401);
  });

  it('rejects a token whose algorithm the server does not accept', async () => {
    // none-algorithm / alg-confusion style token -- must be rejected even if
    // it "verifies" against an attacker-chosen algorithm.
    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const user = await makeUser();
    const payload = Buffer.from(JSON.stringify({ id: user.id, role: user.role, token_version: 0 })).toString('base64url');
    const forged = `${header}.${payload}.`;
    const res = await request(app).get('/api/bookings').set('Authorization', `Bearer ${forged}`);
    expect(res.status).toBe(401);
  });

  it('accepts a valid, current token', async () => {
    const user = await makeUser();
    const res = await request(app).get('/api/bookings').set('Authorization', `Bearer ${tokenFor(user)}`);
    expect(res.status).toBe(200);
  });

  it('rejects a token whose token_version no longer matches the user (revoked)', async () => {
    const user = await makeUser();
    const staleToken = tokenFor(user); // signed with token_version: 0
    // Simulate a password reset bumping the version, exactly like reset-password does.
    const { db } = await import('./helpers/db.js');
    await db('users').where({ id: user.id }).update({ token_version: 1 });
    const res = await request(app).get('/api/bookings').set('Authorization', `Bearer ${staleToken}`);
    expect(res.status).toBe(401);
  });

  it('rejects a token for a user that no longer exists', async () => {
    const user = await makeUser();
    const token = tokenFor(user);
    const { db } = await import('./helpers/db.js');
    await db('users').where({ id: user.id }).del();
    const res = await request(app).get('/api/bookings').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(401);
  });
});

describe('requireRole', () => {
  it('rejects a buyer hitting an admin-only route', async () => {
    const buyer = await makeUser({ role: 'buyer' });
    const res = await request(app).get('/api/admin/agent-licences').set('Authorization', `Bearer ${tokenFor(buyer)}`);
    expect(res.status).toBe(403);
  });

  it('allows an admin to hit an admin-only route', async () => {
    const admin = await makeUser({ role: 'admin' });
    const res = await request(app).get('/api/admin/agent-licences').set('Authorization', `Bearer ${tokenFor(admin)}`);
    expect(res.status).toBe(200);
  });
});
