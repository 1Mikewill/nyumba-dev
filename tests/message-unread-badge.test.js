import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

// In-app messages no longer go to the notifications bell. The Messages button
// shows a red unread count instead (GET /api/messages/unread-count), and a
// phone push still goes out, under the user's existing message alert setting,
// so a message isn't missed while the app is closed.
vi.mock('../server/webPush.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, sendPushToUser: vi.fn(async () => {}) };
});

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');
const { sendPushToUser } = await import('../server/webPush.js');

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); sendPushToUser.mockClear(); });

async function listingConversation() {
  const buyer = await makeAuthedUser({ name: 'Buyer B' });
  const agent = await makeAuthedUser({ name: 'Agent A', role: 'agent' });
  const [{ id: listingId }] = await db('listings').insert({
    slug: `badge-${Date.now()}-${Math.random().toString(36).slice(2)}`, title: 'Garden Flat',
    type: 'rent', county: 'Nairobi', town: 'Kilimani', price: 65000, agent_id: agent.user.id, status: 'live',
  }).returning('id');
  const send = (from, to, body) => request(app).post('/api/messages')
    .set('Authorization', `Bearer ${from.token}`)
    .send({ recipient_id: to.user.id, listing_id: listingId, body });
  return { buyer, agent, send };
}

const unreadCount = (who) => request(app).get('/api/messages/unread-count').set('Authorization', `Bearer ${who.token}`);

describe('new messages and the notifications bell', () => {
  it('a new message creates no bell notification, but still sends the recipient a phone push', async () => {
    const { buyer, agent, send } = await listingConversation();
    const res = await send(buyer, agent, 'Is the flat still available?');
    expect(res.status).toBe(201);

    expect(await db('notifications').where({ user_id: agent.user.id })).toHaveLength(0);
    await vi.waitFor(() => expect(sendPushToUser).toHaveBeenCalledTimes(1));
    const [userId, payload] = sendPushToUser.mock.calls[0];
    expect(userId).toBe(agent.user.id);
    expect(payload.body).toBe('Buyer B sent you a message');
    expect(payload.url).toMatch(/\/\?notif=messages$/);
  });

  it('sends no push to someone who turned message alerts off', async () => {
    const { buyer, agent, send } = await listingConversation();
    await db('notification_preferences').insert({ user_id: agent.user.id, new_tenant_message: false });
    await send(buyer, agent, 'Hello?');
    await new Promise(r => setTimeout(r, 50));
    expect(sendPushToUser).not.toHaveBeenCalled();
    expect(await db('notifications').where({ user_id: agent.user.id })).toHaveLength(0);
  });

  it('keeps old message notifications out of the bell, and every other kind in it', async () => {
    const { user, token } = await makeAuthedUser({ name: 'Bell User' });
    await db('notifications').insert([
      { user_id: user.id, type: 'message', text: 'Old: someone sent you a message', link: 'messages' },
      { user_id: user.id, type: 'booking_confirmed', text: 'Your booking is confirmed', link: 'bookings' },
    ]);
    const res = await request(app).get('/api/notifications').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.map(n => n.type)).toEqual(['booking_confirmed']);
  });
});

describe('GET /api/messages/unread-count', () => {
  it('counts only messages waiting for the signed-in user, and drops as they are read', async () => {
    const { buyer, agent, send } = await listingConversation();
    await send(buyer, agent, 'First question');
    await send(buyer, agent, 'Second question');

    expect((await unreadCount(agent)).body).toEqual({ count: 2 });
    expect((await unreadCount(buyer)).body).toEqual({ count: 0 });

    const first = await db('messages').where({ recipient_id: agent.user.id }).orderBy('id').first();
    await request(app).patch(`/api/messages/${first.id}/read`).set('Authorization', `Bearer ${agent.token}`);
    expect((await unreadCount(agent)).body).toEqual({ count: 1 });

    await send(agent, buyer, 'Here is the answer');
    expect((await unreadCount(buyer)).body).toEqual({ count: 1 });
  });

  it('needs a signed-in user', async () => {
    const res = await request(app).get('/api/messages/unread-count');
    expect(res.status).toBe(401);
  });
});
