import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import dns from 'dns';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => {
  vi.restoreAllMocks();
  vi.spyOn(dns.promises, 'resolveMx').mockResolvedValue([{ exchange: 'mail.example.test', priority: 10 }]);
  vi.spyOn(dns.promises, 'lookup').mockResolvedValue({ address: '192.0.2.1', family: 4 });
  await truncateAll();
});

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
      .send({ name: 'Test User', email, password: 'Omari9!Falcon2' });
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
      .send({ name: 'Test User', email, password: 'Omari9!Falcon2', terms_accepted: true });
    expect(res.status).toBe(201);
    expect(res.body.user.email).toBe(email);
  });
});

// A role-adding audit of this codebase found no test anywhere asserting
// POST /api/auth/register's allowedRoles check -- not even the shape of it
// (rejects unknown, accepts each real role). The provider test elsewhere in
// this file exercises role='provider' only incidentally, while testing
// phone validation.
describe('POST /api/auth/register -- role validation', () => {
  it('rejects an unrecognized role and creates no user', async () => {
    const email = 'role_test_bad@example.com';
    const res = await request(app).post('/api/auth/register')
      .send({ name: 'Role Test', email, password: 'Omari9!Falcon2', role: 'superuser' });
    expect(res.status).toBe(400);
    const row = await db('users').where({ email }).first();
    expect(row).toBeUndefined();
  });

  it.each(['buyer', 'agent', 'landlord', 'provider', 'host'])(
    'accepts role=%s', async (role) => {
      const email = `role_test_${role}@example.com`;
      const res = await request(app).post('/api/auth/register')
        .send({ name: 'Role Test', email, password: 'Omari9!Falcon2', role, phone: '0700111222', terms_accepted: true });
      expect(res.status).toBe(201);
      expect(res.body.user.role).toBe(role);
    },
  );
});

describe('POST /api/auth/register -- credible-email checks', () => {
  it('rejects a disposable/temp-mail domain and creates no user', async () => {
    const res = await request(app).post('/api/auth/register')
      .send({ name: 'Test User', email: 'someone@mailinator.com', password: 'Omari9!Falcon2' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/disposable|temporary/i);
    const row = await db('users').where({ email: 'someone@mailinator.com' }).first();
    expect(row).toBeUndefined();
  });

  it('rejects a well-formed email whose domain does not exist at all', async () => {
    // Stand in a definite "no such domain" answer from DNS so the test checks
    // our logic, not the live internet.
    const nxdomain = () => Promise.reject(Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }));
    const mx = vi.spyOn(dns.promises, 'resolveMx').mockImplementation(nxdomain);
    const lookup = vi.spyOn(dns.promises, 'lookup').mockImplementation(nxdomain);
    try {
      const res = await request(app).post('/api/auth/register')
        .send({ name: 'Test User', email: 'someone@this-domain-does-not-exist-omari-test-9182.com', password: 'Omari9!Falcon2' });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/domain/i);
    } finally {
      mx.mockRestore();
      lookup.mockRestore();
    }
  }, 10000);

  it('accepts a well-formed email when DNS confirms its mail service', async () => {
    const res = await request(app).post('/api/auth/register')
      .send({ name: 'Test User', email: 'someone@gmail.com', password: 'Omari9!Falcon2', terms_accepted: true });
    expect(res.status).toBe(201);
  });

  it('returns a retryable error when DNS cannot verify a registration domain', async () => {
    vi.spyOn(dns.promises, 'resolveMx')
      .mockRejectedValue(Object.assign(new Error('resolver unavailable'), { code: 'ECONNREFUSED' }));
    const res = await request(app).post('/api/auth/register')
      .send({ name: 'Test User', email: 'someone@example.com', password: 'Omari9!Falcon2' });
    expect(res.status).toBe(503);
    expect(res.body.error).toMatch(/try again shortly/i);
    expect(await db('users').where({ email: 'someone@example.com' }).first()).toBeUndefined();
  });
});

describe('POST /api/auth/register -- password length', () => {
  it('rejects a password under 8 characters, matching the reset-password floor', async () => {
    const res = await request(app).post('/api/auth/register')
      .send({ name: 'Test User', email: 'shortpw@example.com', password: 'Sh0rt!' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/8 characters/);
    const row = await db('users').where({ email: 'shortpw@example.com' }).first();
    expect(row).toBeUndefined();
  });

  it('accepts an 8-character password', async () => {
    const res = await request(app).post('/api/auth/register')
      .send({ name: 'Test User', email: 'okpw@example.com', password: 'Nairobi1', terms_accepted: true });
    expect(res.status).toBe(201);
  });

  it('rejects a long password with only one character class', async () => {
    const res = await request(app).post('/api/auth/register')
      .send({ name: 'Test User', email: 'onelclass@example.com', password: 'aaaaaaaaaaaa' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/letters and numbers/);
    const row = await db('users').where({ email: 'onelclass@example.com' }).first();
    expect(row).toBeUndefined();
  });

  it('rejects a commonly used password even when it meets length and character-class rules', async () => {
    const res = await request(app).post('/api/auth/register')
      .send({ name: 'Test User', email: 'commonpw@example.com', password: 'P@ssw0rd' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/commonly used/);
  });
});

describe('POST /api/auth/register -- phone format validation', () => {
  it('registers fine with no phone at all (optional for non-provider roles)', async () => {
    const res = await request(app).post('/api/auth/register')
      .send({ name: 'Test User', email: 'nophone@example.com', password: 'Omari9!Falcon2', terms_accepted: true });
    expect(res.status).toBe(201);
  });

  it.each(['asdf', '123', '0812345678'])('rejects an invalid phone (%s) even for a buyer who could have skipped it', async (phone) => {
    const res = await request(app).post('/api/auth/register')
      .send({ name: 'Test User', email: 'badphone@example.com', phone, password: 'Omari9!Falcon2' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/valid Kenyan phone/);
    const row = await db('users').where({ email: 'badphone@example.com' }).first();
    expect(row).toBeUndefined();
  });

  it('accepts a well-formed local-format phone and stores it', async () => {
    const res = await request(app).post('/api/auth/register')
      .send({ name: 'Test User', email: 'goodphone@example.com', phone: '0712345678', password: 'Omari9!Falcon2', terms_accepted: true });
    expect(res.status).toBe(201);
    expect(res.body.user.phone).toBe('0712345678');
  });

  it('rejects a provider registration with an invalid phone, not just a missing one', async () => {
    const res = await request(app).post('/api/auth/register').send({
      name: 'Test Provider', email: 'badprovider@example.com', phone: 'not-a-phone',
      password: 'Omari9!Falcon2', role: 'provider', skills: ['plumbing'],
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/valid Kenyan phone/);
  });
});

describe('POST /api/auth/register -- terms acceptance', () => {
  it('rejects registration without terms_accepted and creates no user', async () => {
    const res = await request(app).post('/api/auth/register')
      .send({ name: 'Test User', email: 'noterms@example.com', password: 'Omari9!Falcon2' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/accept the Terms/i);
    const row = await db('users').where({ email: 'noterms@example.com' }).first();
    expect(row).toBeUndefined();
  });

  it('rejects registration when terms_accepted is explicitly false', async () => {
    const res = await request(app).post('/api/auth/register')
      .send({ name: 'Test User', email: 'falseterms@example.com', password: 'Omari9!Falcon2', terms_accepted: false });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/accept the Terms/i);
    const row = await db('users').where({ email: 'falseterms@example.com' }).first();
    expect(row).toBeUndefined();
  });

  it('accepts registration with terms_accepted: true and records a terms_accepted_at timestamp', async () => {
    const res = await request(app).post('/api/auth/register')
      .send({ name: 'Test User', email: 'yesterms@example.com', password: 'Omari9!Falcon2', terms_accepted: true });
    expect(res.status).toBe(201);
    const row = await db('users').where({ email: 'yesterms@example.com' }).first();
    expect(row.terms_accepted_at).toBeTruthy();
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

  it('returns a retryable error when DNS cannot verify the email domain', async () => {
    vi.spyOn(dns.promises, 'resolveMx')
      .mockRejectedValue(Object.assign(new Error('resolver unavailable'), { code: 'ECONNREFUSED' }));
    const res = await request(app).post('/api/auth/forgot-password').send({ email: 'nobody@example.com' });
    expect(res.status).toBe(503);
    expect(res.body.error).toMatch(/try again shortly/i);
  });
});
