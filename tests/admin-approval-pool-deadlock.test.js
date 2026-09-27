import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import request from 'supertest';

// H2 (backend architecture audit): the admin approval routes each ran their
// state change inside a db.transaction() and then, still inside it, awaited
// notifyUser() -> sendPushToUser(), which reads push_subscriptions off the
// shared `db`. That asks the pool for a SECOND connection while the
// transaction is still holding its first. With pool.max = 10 (server/db.js),
// ten concurrent approvals each hold one and each block forever on a second
// that can never be freed -- a self-deadlock that starves the entire API
// (one shared pool) until knex's 60s acquire timeout fires.
//
// This stand-in for server/webPush.js drops ONLY the outbound HTTPS call to
// FCM. It deliberately KEEPS the shared-pool read of push_subscriptions
// exactly as the real implementation does it, because that read is the bug --
// a mock that skipped it would quietly stop reproducing the deadlock this
// file exists to prevent.
const pushCalls = vi.hoisted(() => []);
vi.mock('../server/webPush.js', () => ({
  PUSH_ENABLED: true,
  sendPushToUser: async userId => {
    const { db } = await import('../server/db.js');
    await db('push_subscriptions').where({ user_id: userId });
    // Read over a connection that is NOT the approval's transaction: the
    // notification row this push accompanies is only visible from here once
    // that transaction has actually committed.
    const notif = await db('notifications').where({ user_id: userId }).first();
    pushCalls.push({ userId, sawCommittedNotification: !!notif });
  },
}));

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); pushCalls.length = 0; });

async function makeAgentWithLicence(n) {
  const { user } = await makeAuthedUser({ role: 'agent' });
  const [{ id: agentId }] = await db('agents')
    .insert({ user_id: user.id, license_number: `EARB/POOL/${n}`, verified: false }).returning('id');
  const [{ id: licenceId }] = await db('agent_licences')
    .insert({ agent_id: agentId, earb_number: `EARB/POOL/${n}`, status: 'pending' }).returning('id');
  return { userId: user.id, agentId, licenceId };
}

describe('admin approvals do not hold a pool connection while pushing', () => {
  it('sends the push only AFTER the approval transaction has committed', async () => {
    const { userId, licenceId } = await makeAgentWithLicence(1);
    const { token } = await makeAuthedUser({ role: 'admin' });

    await request(app).patch(`/api/admin/agent-licences/${licenceId}/earb-check`).set('Authorization', `Bearer ${token}`);
    const res = await request(app).patch(`/api/admin/agent-licences/${licenceId}/status`)
      .set('Authorization', `Bearer ${token}`).send({ status: 'verified' });
    expect(res.status).toBe(200);

    // The push fired for the right user...
    expect(pushCalls).toHaveLength(1);
    expect(pushCalls[0].userId).toBe(userId);
    // ...and when it fired, the notification written inside the transaction
    // was already committed and visible from an independent connection. If the
    // push were still being awaited from inside the transaction (the old
    // behaviour) this would be false: the row would not yet be visible, and
    // that same inline call is what took the second pool connection.
    expect(pushCalls[0].sawCommittedNotification).toBe(true);
  });

  it('still writes the notification inside the transaction, so a rollback takes it with it', async () => {
    const { userId, licenceId } = await makeAgentWithLicence(2);
    const { token } = await makeAuthedUser({ role: 'admin' });

    await request(app).patch(`/api/admin/agent-licences/${licenceId}/earb-check`).set('Authorization', `Bearer ${token}`);
    await request(app).patch(`/api/admin/agent-licences/${licenceId}/status`)
      .set('Authorization', `Bearer ${token}`).send({ status: 'verified' });

    // Deferring the push must not have turned the notification itself into a
    // separate, non-atomic write -- it still belongs to the approval's own
    // transaction, which is why it is visible to the deferred push above.
    const notif = await db('notifications').where({ user_id: userId }).first();
    expect(notif).toBeTruthy();
    expect(notif.type).toBe('agent_licence_status');
    const licence = await db('agent_licences').where({ id: licenceId }).first();
    expect(licence.status).toBe('verified');
  });

  it('survives more concurrent approvals than the pool has connections', async () => {
    // pool.max is 10 (server/db.js). 14 simultaneous approvals is the exact
    // shape that deadlocked: every connection held by an open transaction that
    // is itself waiting for another connection. Before the fix this never
    // resolves -- it hangs until knex's 60s acquire timeout, blowing this
    // test's own 30s budget and, in production, every other API request too.
    const CONCURRENCY = 14;
    const licences = [];
    for (let i = 0; i < CONCURRENCY; i++) licences.push(await makeAgentWithLicence(100 + i));
    const { token } = await makeAuthedUser({ role: 'admin' });
    // Setup, not part of what this test is stressing -- sequential is fine.
    for (const { licenceId } of licences) {
      await request(app).patch(`/api/admin/agent-licences/${licenceId}/earb-check`).set('Authorization', `Bearer ${token}`);
    }

    const results = await Promise.all(licences.map(({ licenceId }) =>
      request(app).patch(`/api/admin/agent-licences/${licenceId}/status`)
        .set('Authorization', `Bearer ${token}`).send({ status: 'verified' })));

    expect(results.map(r => r.status)).toEqual(Array(CONCURRENCY).fill(200));
    // And every one of them really did its work -- not just "returned 200".
    const verified = await db('agent_licences').where({ status: 'verified' });
    expect(verified).toHaveLength(CONCURRENCY);
    const agents = await db('agents').where({ verified: true });
    expect(agents).toHaveLength(CONCURRENCY);
    expect(pushCalls).toHaveLength(CONCURRENCY);
  }, 30000);
});
