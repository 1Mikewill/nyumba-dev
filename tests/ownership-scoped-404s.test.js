import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';

// WI-16. Five ownership-scoped delete/mark-read endpoints used to query-then-
// unconditionally-return-200, regardless of whether anything actually
// matched -- a bad id, someone else's row, or an already-deleted one all
// silently reported success. Each now fetches first and returns a real 404
// on a genuine no-op, while still succeeding on a harmless repeat (e.g.
// re-marking an already-read notification).

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

describe('PATCH /api/notifications/:id/read', () => {
  it('marks a real, owned notification read', async () => {
    const { user, token } = await makeAuthedUser();
    const [{ id }] = await db('notifications').insert({ user_id: user.id, type: 'alert_match', text: 'Test' }).returning('id');
    const res = await request(app).patch(`/api/notifications/${id}/read`).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect((await db('notifications').where({ id }).first()).read).toBe(true);
  });

  it('404s on a nonexistent id instead of a false 200', async () => {
    const { token } = await makeAuthedUser();
    const res = await request(app).patch('/api/notifications/999999/read').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(404);
  });

  it("404s on someone else's notification, never marks it", async () => {
    const { user: owner } = await makeAuthedUser();
    const { token: otherToken } = await makeAuthedUser();
    const [{ id }] = await db('notifications').insert({ user_id: owner.id, type: 'alert_match', text: 'Test' }).returning('id');
    const res = await request(app).patch(`/api/notifications/${id}/read`).set('Authorization', `Bearer ${otherToken}`);
    expect(res.status).toBe(404);
    expect((await db('notifications').where({ id }).first()).read).toBe(false);
  });

  it('re-marking an already-read notification still succeeds (harmless repeat, not a foreign/missing row)', async () => {
    const { user, token } = await makeAuthedUser();
    const [{ id }] = await db('notifications').insert({ user_id: user.id, type: 'alert_match', text: 'Test', read: true }).returning('id');
    const res = await request(app).patch(`/api/notifications/${id}/read`).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
  });
});

describe('PATCH /api/messages/:id/read', () => {
  it('marks a real, owned message read', async () => {
    const { user: recipient, token } = await makeAuthedUser();
    const { user: sender } = await makeAuthedUser();
    const [{ id }] = await db('messages').insert({ sender_id: sender.id, recipient_id: recipient.id, body: 'Hi' }).returning('id');
    const res = await request(app).patch(`/api/messages/${id}/read`).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect((await db('messages').where({ id }).first()).read).toBe(true);
  });

  it("404s on someone else's message", async () => {
    const { user: recipient } = await makeAuthedUser();
    const { user: sender } = await makeAuthedUser();
    const { token: otherToken } = await makeAuthedUser();
    const [{ id }] = await db('messages').insert({ sender_id: sender.id, recipient_id: recipient.id, body: 'Hi' }).returning('id');
    const res = await request(app).patch(`/api/messages/${id}/read`).set('Authorization', `Bearer ${otherToken}`);
    expect(res.status).toBe(404);
    expect((await db('messages').where({ id }).first()).read).toBe(false);
  });
});

describe('DELETE /api/saved-properties/:listingId', () => {
  it('un-saves a real, owned saved listing', async () => {
    const { user, token } = await makeAuthedUser();
    await db('saved_properties').insert({ user_id: user.id, listing_id: 501 });
    const res = await request(app).delete('/api/saved-properties/501').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(await db('saved_properties').where({ user_id: user.id, listing_id: 501 }).first()).toBeFalsy();
  });

  it('404s un-saving a listing that was never saved', async () => {
    const { token } = await makeAuthedUser();
    const res = await request(app).delete('/api/saved-properties/999999').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(404);
  });

  it("never removes another user's saved listing, and 404s instead of a false 200", async () => {
    const { user: owner } = await makeAuthedUser();
    const { token: otherToken } = await makeAuthedUser();
    await db('saved_properties').insert({ user_id: owner.id, listing_id: 502 });
    const res = await request(app).delete('/api/saved-properties/502').set('Authorization', `Bearer ${otherToken}`);
    expect(res.status).toBe(404);
    expect(await db('saved_properties').where({ user_id: owner.id, listing_id: 502 }).first()).toBeTruthy();
  });
});

describe('DELETE /api/alerts/:id', () => {
  it('deletes a real, owned, active alert', async () => {
    const { user, token } = await makeAuthedUser();
    const [{ id }] = await db('alerts').insert({ user_id: user.id, name: 'Test Alert' }).returning('id');
    const res = await request(app).delete(`/api/alerts/${id}`).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect((await db('alerts').where({ id }).first()).active).toBe(false);
  });

  it('404s deleting an already-deleted (inactive) alert, same as the existing /pause route already does', async () => {
    const { user, token } = await makeAuthedUser();
    const [{ id }] = await db('alerts').insert({ user_id: user.id, name: 'Test Alert', active: false }).returning('id');
    const res = await request(app).delete(`/api/alerts/${id}`).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(404);
  });

  it("404s on someone else's alert", async () => {
    const { user: owner } = await makeAuthedUser();
    const { token: otherToken } = await makeAuthedUser();
    const [{ id }] = await db('alerts').insert({ user_id: owner.id, name: 'Test Alert' }).returning('id');
    const res = await request(app).delete(`/api/alerts/${id}`).set('Authorization', `Bearer ${otherToken}`);
    expect(res.status).toBe(404);
    expect((await db('alerts').where({ id }).first()).active).toBe(true);
  });
});

describe('POST /api/push/unsubscribe', () => {
  it('removes a real, owned subscription', async () => {
    const { user, token } = await makeAuthedUser();
    await db('push_subscriptions').insert({ user_id: user.id, endpoint: 'https://fcm.example/real', p256dh: 'k1', auth: 'a1' });
    const res = await request(app).post('/api/push/unsubscribe').set('Authorization', `Bearer ${token}`).send({ endpoint: 'https://fcm.example/real' });
    expect(res.status).toBe(200);
    expect(await db('push_subscriptions').where({ endpoint: 'https://fcm.example/real' }).first()).toBeFalsy();
  });

  it('404s unsubscribing an endpoint that was never subscribed', async () => {
    const { token } = await makeAuthedUser();
    const res = await request(app).post('/api/push/unsubscribe').set('Authorization', `Bearer ${token}`).send({ endpoint: 'https://fcm.example/never' });
    expect(res.status).toBe(404);
  });

  it("404s unsubscribing someone else's endpoint, never removes it", async () => {
    const { user: owner } = await makeAuthedUser();
    const { token: otherToken } = await makeAuthedUser();
    await db('push_subscriptions').insert({ user_id: owner.id, endpoint: 'https://fcm.example/theirs', p256dh: 'k2', auth: 'a2' });
    const res = await request(app).post('/api/push/unsubscribe').set('Authorization', `Bearer ${otherToken}`).send({ endpoint: 'https://fcm.example/theirs' });
    expect(res.status).toBe(404);
    expect(await db('push_subscriptions').where({ endpoint: 'https://fcm.example/theirs' }).first()).toBeTruthy();
  });
});
