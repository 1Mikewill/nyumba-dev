import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');
const { notifyUser } = await import('../server/notify.js');
const { PUSH_ENABLED } = await import('../server/webPush.js');

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

describe('GET /api/push/vapid-public-key', () => {
  it('hands back the real configured public key, no auth required', async () => {
    const res = await request(app).get('/api/push/vapid-public-key');
    expect(res.status).toBe(200);
    expect(res.body.publicKey).toBe(process.env.VAPID_PUBLIC_KEY);
  });
});

describe('POST /api/push/subscribe', () => {
  it('requires authentication', async () => {
    const res = await request(app).post('/api/push/subscribe').send({ endpoint: 'https://fcm.example/x', keys: { p256dh: 'a', auth: 'b' } });
    expect(res.status).toBe(401);
  });

  it('rejects a malformed subscription', async () => {
    const { token } = await makeAuthedUser();
    const res = await request(app).post('/api/push/subscribe').set('Authorization', `Bearer ${token}`).send({ endpoint: 'https://fcm.example/x' });
    expect(res.status).toBe(400);
  });

  it('stores a real subscription for the caller', async () => {
    const { user, token } = await makeAuthedUser();
    const res = await request(app).post('/api/push/subscribe').set('Authorization', `Bearer ${token}`)
      .send({ endpoint: 'https://fcm.example/sub1', keys: { p256dh: 'key1', auth: 'auth1' } });
    expect(res.status).toBe(201);
    const row = await db('push_subscriptions').where({ user_id: user.id }).first();
    expect(row.endpoint).toBe('https://fcm.example/sub1');
  });

  it('upserts on endpoint rather than duplicating a re-subscribe', async () => {
    const { user, token } = await makeAuthedUser();
    const subscribe = keys => request(app).post('/api/push/subscribe').set('Authorization', `Bearer ${token}`)
      .send({ endpoint: 'https://fcm.example/sub1', keys });
    await subscribe({ p256dh: 'key1', auth: 'auth1' });
    await subscribe({ p256dh: 'key2', auth: 'auth2' });
    const rows = await db('push_subscriptions').where({ user_id: user.id });
    expect(rows).toHaveLength(1);
    expect(rows[0].p256dh).toBe('key2');
  });
});

describe('POST /api/push/unsubscribe', () => {
  it('only removes the caller\'s own subscription', async () => {
    const { user: alice, token: aliceToken } = await makeAuthedUser();
    const { token: bobToken } = await makeAuthedUser();
    await request(app).post('/api/push/subscribe').set('Authorization', `Bearer ${aliceToken}`)
      .send({ endpoint: 'https://fcm.example/alice', keys: { p256dh: 'k', auth: 'a' } });

    await request(app).post('/api/push/unsubscribe').set('Authorization', `Bearer ${bobToken}`).send({ endpoint: 'https://fcm.example/alice' });
    expect(await db('push_subscriptions').where({ user_id: alice.id }).first()).toBeTruthy();

    await request(app).post('/api/push/unsubscribe').set('Authorization', `Bearer ${aliceToken}`).send({ endpoint: 'https://fcm.example/alice' });
    expect(await db('push_subscriptions').where({ user_id: alice.id }).first()).toBeFalsy();
  });
});

describe('GET /api/push/status', () => {
  it('reflects whether the caller has a real subscription on file', async () => {
    const { token } = await makeAuthedUser();
    const before = await request(app).get('/api/push/status').set('Authorization', `Bearer ${token}`);
    expect(before.body).toEqual({ enabled: false, pushConfigured: PUSH_ENABLED });

    await request(app).post('/api/push/subscribe').set('Authorization', `Bearer ${token}`)
      .send({ endpoint: 'https://fcm.example/x', keys: { p256dh: 'k', auth: 'a' } });
    const after = await request(app).get('/api/push/status').set('Authorization', `Bearer ${token}`);
    expect(after.body).toEqual({ enabled: true, pushConfigured: PUSH_ENABLED });
  });
});

describe('notifyUser -- push is never fatal to the primary notification', () => {
  it('still creates the in-app notification when the subscription endpoint is fake and the real push send fails', async () => {
    const { user, token } = await makeAuthedUser();
    await request(app).post('/api/push/subscribe').set('Authorization', `Bearer ${token}`)
      .send({ endpoint: 'https://fcm.example/not-a-real-endpoint', keys: { p256dh: 'k', auth: 'a' } });

    await expect(notifyUser(db, { userId: user.id, type: 'message', text: 'Hi', link: 'messages' })).resolves.toBeUndefined();
    const notif = await db('notifications').where({ user_id: user.id }).first();
    expect(notif).toBeTruthy();
    expect(notif.text).toBe('Hi');
  });
});
