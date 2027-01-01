import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';

// PAYOUTS_ENABLED is read once at module load time (server/routes/payouts.js),
// so must be set before app.js -- which mounts it -- is ever imported. Same
// pattern as tests/payouts.test.js, needed here only for the one test that
// drives a real payout through to a notification.
process.env.PAYOUTS_ENABLED = 'true';
process.env.LEDGER_PAYOUT_APPROVAL_THRESHOLD_KES = '10000';

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');
const { notifyUser } = await import('../server/notify.js');
const { postLedgerTransaction } = await import('../server/ledger.js');

let seedCounter = 0;
async function fundUser(userId, amount) {
  seedCounter += 1;
  await postLedgerTransaction(db, {
    type: 'commission', sourceTable: 'test_seed', sourceId: seedCounter, amount,
    entries: [
      { ownerType: 'mpesa_suspense', ownerId: null, direction: 'debit', amount },
      { ownerType: 'user', ownerId: userId, direction: 'credit', amount },
    ],
  });
}

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

describe('notifyUser', () => {
  it('inserts a real row for a real recipient', async () => {
    const { user } = await makeAuthedUser();
    await notifyUser(db, { userId: user.id, type: 'message', text: 'Hello', link: 'messages' });
    const row = await db('notifications').where({ user_id: user.id }).first();
    expect(row).toBeTruthy();
    expect(row.text).toBe('Hello');
    expect(row.read).toBe(false);
  });

  it('is a silent no-op when there is no real recipient', async () => {
    await expect(notifyUser(db, { userId: null, type: 'message', text: 'Hello' })).resolves.toBeUndefined();
    const count = await db('notifications').count('id as n').first();
    expect(Number(count.n)).toBe(0);
  });
});

describe('GET /api/notifications', () => {
  it('counts every unread notification, even those older than the list goes back to', async () => {
    const { user, token } = await makeAuthedUser();
    await db('notifications').insert([
      ...Array.from({ length: 35 }, (_, n) => ({ user_id: user.id, type: 'booking_confirmed', text: `Unread ${n}`, read: false })),
      { user_id: user.id, type: 'booking_confirmed', text: 'Read already', read: true },
      { user_id: user.id, type: 'message', text: 'Counted on the Messages button', read: false },
    ]);
    const res = await request(app).get('/api/notifications').set('Authorization', `Bearer ${token}`);
    expect(res.body).toHaveLength(30);
    expect(res.headers['x-unread-count']).toBe('35');
  });

  it('returns only the caller\'s own notifications, most recent first', async () => {
    const { user: alice, token: aliceToken } = await makeAuthedUser();
    const { user: bob } = await makeAuthedUser();
    // Any bell type but 'message' -- messages have their own unread count on
    // the Messages button now and are kept out of this list.
    await notifyUser(db, { userId: alice.id, type: 'booking_confirmed', text: 'First' });
    await notifyUser(db, { userId: bob.id, type: 'booking_confirmed', text: 'Not for Alice' });
    await notifyUser(db, { userId: alice.id, type: 'booking_confirmed', text: 'Second' });

    const res = await request(app).get('/api/notifications').set('Authorization', `Bearer ${aliceToken}`);
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(2);
    expect(res.body.map(n => n.text)).toEqual(['Second', 'First']);
  });

  it('requires authentication', async () => {
    const res = await request(app).get('/api/notifications');
    expect(res.status).toBe(401);
  });
});

describe('PATCH /api/notifications/:id/read', () => {
  it('marks the caller\'s own notification read', async () => {
    const { user, token } = await makeAuthedUser();
    await notifyUser(db, { userId: user.id, type: 'message', text: 'Hi' });
    const notif = await db('notifications').where({ user_id: user.id }).first();

    const res = await request(app).patch(`/api/notifications/${notif.id}/read`).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    const row = await db('notifications').where({ id: notif.id }).first();
    expect(row.read).toBe(true);
  });

  it('cannot mark another user\'s notification read', async () => {
    const { user: alice } = await makeAuthedUser();
    const { token: bobToken } = await makeAuthedUser();
    await notifyUser(db, { userId: alice.id, type: 'message', text: 'Private to Alice' });
    const notif = await db('notifications').where({ user_id: alice.id }).first();

    await request(app).patch(`/api/notifications/${notif.id}/read`).set('Authorization', `Bearer ${bobToken}`);
    const row = await db('notifications').where({ id: notif.id }).first();
    expect(row.read).toBe(false); // unchanged -- the update matched zero rows
  });
});

describe('PATCH /api/notifications/read-all', () => {
  it('marks every one of the caller\'s unread notifications as read, without touching another user\'s', async () => {
    const { user: alice, token: aliceToken } = await makeAuthedUser();
    const { user: bob } = await makeAuthedUser();
    await notifyUser(db, { userId: alice.id, type: 'message', text: 'A1' });
    await notifyUser(db, { userId: alice.id, type: 'message', text: 'A2' });
    await notifyUser(db, { userId: bob.id, type: 'message', text: 'B1' });

    const res = await request(app).patch('/api/notifications/read-all').set('Authorization', `Bearer ${aliceToken}`);
    expect(res.status).toBe(200);
    const aliceRows = await db('notifications').where({ user_id: alice.id });
    expect(aliceRows.every(r => r.read)).toBe(true);
    const bobRow = await db('notifications').where({ user_id: bob.id }).first();
    expect(bobRow.read).toBe(false);
  });
});

describe('real trigger points create a real notification', () => {
  // Changed on purpose: messages moved off the bell to a red unread count on
  // the Messages button (GET /api/messages/unread-count), so a new message is
  // counted there instead -- tests/message-unread-badge.test.js covers the
  // count and the phone push that still goes out.
  it('a new message is counted on the Messages button, not added to the bell', async () => {
    const { user: sender, token: senderToken } = await makeAuthedUser({ name: 'Amina Kamau' });
    const { user: recipient, token: recipientToken } = await makeAuthedUser({ role: 'agent' });
    const [{ id: listingId }] = await db('listings').insert({
      slug: `message-notif-${Date.now()}`, title: 'Message Notification Listing',
      type: 'buy', county: 'Nairobi', town: 'CBD', price: 1000000,
      agent_id: recipient.id, status: 'live',
    }).returning('id');

    const res = await request(app).post('/api/messages')
      .set('Authorization', `Bearer ${senderToken}`)
      .send({ recipient_id: recipient.id, listing_id: listingId, body: 'Hello there' });
    expect(res.status).toBe(201);

    expect(await db('notifications').where({ user_id: recipient.id }).first()).toBeUndefined();
    const count = await request(app).get('/api/messages/unread-count').set('Authorization', `Bearer ${recipientToken}`);
    expect(count.body).toEqual({ count: 1 });
  });

  it('rejecting a payout notifies the requester', async () => {
    const { user: agent, token: agentToken } = await makeAuthedUser({ role: 'agent' });
    const { token: adminToken } = await makeAuthedUser({ role: 'admin' });
    await fundUser(agent.id, 20000);
    // Amount >= KES 10,000 queues for admin approval rather than firing immediately.
    await request(app).post('/api/payouts').set('Authorization', `Bearer ${agentToken}`).send({ amount: 15000 });
    const payout = await db('payout_requests').where({ requested_by: agent.id }).first();

    const res = await request(app).patch(`/api/admin/payouts/${payout.id}/reject`)
      .set('Authorization', `Bearer ${adminToken}`).send({ reason: 'Not enough info' });
    expect(res.status).toBe(200);

    const notif = await db('notifications').where({ user_id: agent.id, type: 'payout_status' }).first();
    expect(notif).toBeTruthy();
    expect(notif.text).toMatch(/rejected/);
  });
});
