import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import dns from 'dns';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';

// Stubs Google's identity verification so tests control exactly which
// email/name a "Google credential" resolves to, without a real network call
// or a real Google-issued token. GOOGLE_CLIENT_ID is genuinely configured in
// this project's .env (confirmed, not assumed), so server/routes/auth.js's
// googleClient is a real, non-null OAuth2Client at import time -- only the
// actual verification call needs stubbing.
let nextPayload = { email: 'googleuser@example.com', name: 'Google User' };
vi.mock('google-auth-library', () => ({
  OAuth2Client: class {
    async verifyIdToken() { return { getPayload: () => nextPayload }; }
  },
}));

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => {
  // A couple of tests below seed an "existing user" via the real
  // POST /api/auth/register, which hits the live email-domain-verification
  // check unless DNS is stubbed -- same reasoning and same stub as
  // tests/auth.test.js (found the hard way on a different branch: a real
  // lookup against @example.com can legitimately come back "unavailable"
  // rather than a clean pass/fail, a flaky 503 instead of the expected 201).
  vi.restoreAllMocks();
  vi.spyOn(dns.promises, 'resolveMx').mockResolvedValue([{ exchange: 'mail.example.test', priority: 10 }]);
  vi.spyOn(dns.promises, 'lookup').mockResolvedValue({ address: '192.0.2.1', family: 4 });
  await truncateAll();
  nextPayload = { email: 'googleuser@example.com', name: 'Google User' };
});

describe('POST /api/auth/google -- new vs. existing identity', () => {
  it('returns needs_setup with a pending token for a brand-new Google identity, and creates no user', async () => {
    const res = await request(app).post('/api/auth/google').send({ credential: 'fake-credential' });
    expect(res.status).toBe(200);
    expect(res.body.needs_setup).toBe(true);
    expect(res.body.pending_token).toBeTruthy();
    expect(res.body.email).toBe('googleuser@example.com');
    const row = await db('users').where({ email: 'googleuser@example.com' }).first();
    expect(row).toBeUndefined();
  });

  it('signs in directly, with no role question, for an existing account', async () => {
    const reg = await request(app).post('/api/auth/register')
      .send({ name: 'Existing User', email: 'googleuser@example.com', password: 'Omari9!Falcon2', terms_accepted: true });
    expect(reg.status).toBe(201);

    const res = await request(app).post('/api/auth/google').send({ credential: 'fake-credential' });
    expect(res.status).toBe(200);
    expect(res.body.needs_setup).toBeUndefined();
    expect(res.body.token).toBeTruthy();
    expect(res.body.user.role).toBe('buyer');
  });

  it('rejects a suspended existing account', async () => {
    const reg = await request(app).post('/api/auth/register')
      .send({ name: 'Suspended User', email: 'googleuser@example.com', password: 'Omari9!Falcon2', terms_accepted: true });
    await db('users').where({ id: reg.body.user.id }).update({ suspended: true });

    const res = await request(app).post('/api/auth/google').send({ credential: 'fake-credential' });
    expect(res.status).toBe(403);
  });
});

describe('POST /api/auth/google/complete -- role is chosen, never defaulted', () => {
  function pendingToken(overrides) {
    return jwt.sign(
      { email: 'newgoogleuser@example.com', name: 'New Google User', purpose: 'google_signup_pending', ...overrides },
      process.env.JWT_SECRET, { expiresIn: '15m' },
    );
  }

  it('creates the account with the role the user actually picked, not a default', async () => {
    const res = await request(app).post('/api/auth/google/complete').send({
      pending_token: pendingToken(), role: 'landlord', terms_accepted: true,
    });
    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe('landlord');
    const row = await db('users').where({ email: 'newgoogleuser@example.com' }).first();
    expect(row.terms_accepted_at).toBeTruthy();
    expect(row.provider).toBe('google');
  });

  it('rejects without terms_accepted and creates no user', async () => {
    const res = await request(app).post('/api/auth/google/complete').send({
      pending_token: pendingToken(), role: 'buyer',
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/accept the Terms/i);
    const row = await db('users').where({ email: 'newgoogleuser@example.com' }).first();
    expect(row).toBeUndefined();
  });

  it('rejects an invalid role', async () => {
    const res = await request(app).post('/api/auth/google/complete').send({
      pending_token: pendingToken(), role: 'superuser', terms_accepted: true,
    });
    expect(res.status).toBe(400);
  });

  it('requires a phone number for the provider role', async () => {
    const res = await request(app).post('/api/auth/google/complete').send({
      pending_token: pendingToken(), role: 'provider', terms_accepted: true, skills: ['plumbing'],
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/phone/i);
  });

  it('creates a provider record when role=provider with a valid phone', async () => {
    const res = await request(app).post('/api/auth/google/complete').send({
      pending_token: pendingToken(), role: 'provider', phone: '0712345678', terms_accepted: true, skills: ['plumbing', 'electrical'],
    });
    expect(res.status).toBe(201);
    const providerRow = await db('service_providers').where({ user_id: res.body.user.id }).first();
    expect(providerRow).toBeTruthy();
  });

  it('rejects an expired pending token', async () => {
    const expired = jwt.sign(
      { email: 'x@example.com', name: 'X', purpose: 'google_signup_pending' },
      process.env.JWT_SECRET, { expiresIn: '-1s' },
    );
    const res = await request(app).post('/api/auth/google/complete').send({
      pending_token: expired, role: 'buyer', terms_accepted: true,
    });
    expect(res.status).toBe(401);
  });

  it('rejects a token with the wrong purpose claim', async () => {
    const wrongPurpose = jwt.sign(
      { email: 'x@example.com', name: 'X', purpose: 'password_reset' },
      process.env.JWT_SECRET, { expiresIn: '15m' },
    );
    const res = await request(app).post('/api/auth/google/complete').send({
      pending_token: wrongPurpose, role: 'buyer', terms_accepted: true,
    });
    expect(res.status).toBe(401);
  });

  it('rejects completion if the email was registered in the meantime', async () => {
    const token = pendingToken({ email: 'raced@example.com' });
    await request(app).post('/api/auth/register')
      .send({ name: 'Raced User', email: 'raced@example.com', password: 'Omari9!Falcon2', terms_accepted: true });
    const res = await request(app).post('/api/auth/google/complete').send({
      pending_token: token, role: 'buyer', terms_accepted: true,
    });
    expect(res.status).toBe(409);
  });
});
