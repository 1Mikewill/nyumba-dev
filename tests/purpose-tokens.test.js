// A token made for one job (connecting Facebook, finishing a Google sign-up)
// carries a `purpose` and travels in links. It must never work as a sign-in.
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { createHash } from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { app } from './helpers/app.js';
import { db, ensureTestSchema, truncateAll } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';
import { optionalUserId } from '../server/middleware/auth.js';
import { authenticateSocket } from '../server/sockets/index.js';

beforeAll(ensureTestSchema);
beforeEach(truncateAll);
afterAll(() => db.destroy());

const purposeToken = (user, extra = {}) => jwt.sign({ id: user.id, purpose: 'meta_connect', ...extra }, process.env.JWT_SECRET, { expiresIn: '15m' });
const me = token => request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
const socket = token => new Promise(resolve => {
  const s = { handshake: { auth: { token } } };
  authenticateSocket(s, err => resolve({ err, user: s.user }));
});

describe('a purpose-limited token', () => {
  it('is refused by the API, even with a role and token version added', async () => {
    const { user } = await makeAuthedUser({ role: 'agent' });
    expect((await me(purposeToken(user))).status).toBe(401);
    expect((await me(purposeToken(user, { role: 'agent', token_version: 0 }))).status).toBe(401);
    const change = await request(app).put('/api/auth/me').set('Authorization', `Bearer ${purposeToken(user)}`).send({ name: 'Taken' });
    expect(change.status).toBe(401);
    expect((await db('users').where({ id: user.id }).first()).name).not.toBe('Taken');
  });

  it('is refused by the live connection', async () => {
    const { user } = await makeAuthedUser({ role: 'agent' });
    const out = await socket(purposeToken(user));
    expect(out.err).toBeInstanceOf(Error);
    expect(out.user).toBeUndefined();
  });

  it('does not identify anyone on a public route', async () => {
    const { user } = await makeAuthedUser();
    expect(optionalUserId({ headers: { authorization: `Bearer ${purposeToken(user)}` } })).toBeNull();
  });

  it('leaves real sign-ins working everywhere', async () => {
    const { user, token } = await makeAuthedUser({ role: 'agent' });
    expect((await me(token)).status).toBe(200);
    expect((await socket(token)).user.id).toBe(user.id);
    expect(optionalUserId({ headers: { authorization: `Bearer ${token}` } })).toBe(user.id);
  });

  it('still does its own job: Facebook returns are recognised, a sign-in token is not', async () => {
    const { user, token } = await makeAuthedUser({ role: 'agent' });
    const key = 'browser-key';
    const back = state => request(app).get('/api/meta/connect/callback').set('Cookie', `omari_meta_connect=${key}`).query({ state, error: 'access_denied' });
    const browser = createHash('sha256').update(key).digest('hex');
    expect((await back(purposeToken(user, { browser }))).headers.location).toContain('meta=cancelled');
    expect((await back(token)).headers.location).toContain('reason=expired');
  });
});
