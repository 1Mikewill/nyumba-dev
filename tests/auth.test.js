import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

describe('POST /api/auth/register -- email format validation', () => {
  it.each([
    'not-an-email',
    'missing-domain@',
    '@missing-local.com',
    'no-at-sign.com',
    'spaces in@email.com',
    'no-dot@domain',
  ])('rejects %s with 400 and creates no user', async (email) => {
    const res = await request(app).post('/api/auth/register')
      .send({ name: 'Test User', email, password: 'Passw0rd123!' });
    expect(res.status).toBe(400);
    const row = await db('users').where({ email }).first();
    expect(row).toBeUndefined();
  });

  it.each([
    'user@example.com',
    'first.last@sub.example.co.ke',
    'user+tag@example.com',
  ])('accepts a well-formed email like %s', async (email) => {
    const res = await request(app).post('/api/auth/register')
      .send({ name: 'Test User', email, password: 'Passw0rd123!' });
    expect(res.status).toBe(201);
    expect(res.body.user.email).toBe(email);
  });
});

describe('POST /api/auth/forgot-password -- email format validation', () => {
  it('rejects a malformed email with 400 before doing a lookup', async () => {
    const res = await request(app).post('/api/auth/forgot-password').send({ email: 'not-an-email' });
    expect(res.status).toBe(400);
  });

  it('still returns the generic response for a well-formed but unregistered email (no enumeration leak)', async () => {
    const res = await request(app).post('/api/auth/forgot-password').send({ email: 'nobody@example.com' });
    expect(res.status).toBe(200);
    expect(res.body.message).toMatch(/If an account exists/);
  });
});
