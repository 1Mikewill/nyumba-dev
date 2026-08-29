import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';

// PAYOUTS_ENABLED and the approval threshold are read once at module load
// time (server/routes/payouts.js), so must be set before it -- and app.js,
// which mounts it -- are ever imported. Default-off behavior (no env var
// set) is covered separately in tests/payouts-disabled.test.js, since that
// has to be a genuinely separate module graph.
process.env.PAYOUTS_ENABLED = 'true';
process.env.LEDGER_PAYOUT_APPROVAL_THRESHOLD_KES = '10000';

vi.mock('../server/mpesaB2C.js', () => ({
  initiateB2C: vi.fn(async () => ({
    ConversationID: 'AG_conv_default', OriginatorConversationID: 'orig_conv_default',
    ResponseCode: '0', ResponseDescription: 'Accept the service request successfully.',
  })),
}));

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');
const { postLedgerTransaction } = await import('../server/ledger.js');
const mpesaB2C = await import('../server/mpesaB2C.js');

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); mpesaB2C.initiateB2C.mockClear(); });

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

async function balance(userId) {
  const row = await db('ledger_accounts').where({ owner_type: 'user', owner_id: userId }).first();
  return { available: Number(row.available_balance), pending: Number(row.pending_balance) };
}

describe('GET /api/payouts/balance', () => {
  it('returns zero balances for a user with no ledger activity', async () => {
    const { token } = await makeAuthedUser();
    const res = await request(app).get('/api/payouts/balance').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ available: 0, pending: 0 });
  });

  it('reports a real available balance', async () => {
    const { user, token } = await makeAuthedUser();
    await fundUser(user.id, 5000);
    const res = await request(app).get('/api/payouts/balance').set('Authorization', `Bearer ${token}`);
    expect(res.body).toEqual({ available: 5000, pending: 0 });
  });
});

describe('POST /api/payouts -- below the approval threshold', () => {
  it('debits the balance, fires B2C immediately, and always uses the caller\'s own phone on file', async () => {
    const { user, token } = await makeAuthedUser({ phone: '0722333444' });
    await fundUser(user.id, 5000);

    const res = await request(app).post('/api/payouts')
      .set('Authorization', `Bearer ${token}`)
      .send({ amount: 3000, destination_phone: '254799999999' }); // attacker-style: try to redirect the payout

    expect(res.status).toBe(201);
    expect(res.body.status).toBe('processing');
    expect(await balance(user.id)).toEqual({ available: 2000, pending: 0 });

    const b2cCall = mpesaB2C.initiateB2C.mock.calls[0][0];
    expect(b2cCall.phone).toBe('254722333444'); // the caller's own phone, never the attempted override

    const payout = await db('payout_requests').where({ requested_by: user.id }).first();
    expect(payout.destination_phone).toBe('254722333444');
    expect(payout.status).toBe('processing');
    expect(payout.mpesa_conversation_id).toBe('AG_conv_default');

    const ledgerTxn = await db('ledger_transactions').where({ source_table: 'payout_requests', source_id: payout.id, type: 'payout' }).first();
    expect(ledgerTxn).toBeTruthy();
    expect(payout.ledger_transaction_id).toBe(ledgerTxn.id);
  });

  it('rejects a payout larger than the available balance, touching nothing', async () => {
    const { user, token } = await makeAuthedUser();
    await fundUser(user.id, 1000);
    const res = await request(app).post('/api/payouts').set('Authorization', `Bearer ${token}`).send({ amount: 5000 });
    expect(res.status).toBe(400);
    expect(await balance(user.id)).toEqual({ available: 1000, pending: 0 });
    expect(await db('payout_requests').where({ requested_by: user.id })).toHaveLength(0);
    expect(mpesaB2C.initiateB2C).not.toHaveBeenCalled();
  });

  it('rejects a zero or negative amount', async () => {
    const { user, token } = await makeAuthedUser();
    await fundUser(user.id, 5000);
    expect((await request(app).post('/api/payouts').set('Authorization', `Bearer ${token}`).send({ amount: 0 })).status).toBe(400);
    expect((await request(app).post('/api/payouts').set('Authorization', `Bearer ${token}`).send({ amount: -500 })).status).toBe(400);
  });

  it('reverses the ledger debit if B2C initiation fails synchronously, leaving the balance untouched', async () => {
    const { user, token } = await makeAuthedUser();
    await fundUser(user.id, 5000);
    mpesaB2C.initiateB2C.mockRejectedValueOnce(new Error('Sandbox unreachable'));

    const res = await request(app).post('/api/payouts').set('Authorization', `Bearer ${token}`).send({ amount: 2000 });
    expect(res.status).toBe(502);

    expect(await balance(user.id)).toEqual({ available: 5000, pending: 0 }); // fully restored
    const payout = await db('payout_requests').where({ requested_by: user.id }).first();
    expect(payout.status).toBe('failed');
    const ledgerTxn = await db('ledger_transactions').where({ source_table: 'payout_requests', source_id: payout.id, type: 'payout' }).first();
    expect(ledgerTxn.status).toBe('reversed');
  });

  it('rejects a request from a user with no phone on file', async () => {
    const user = await (await import('./helpers/auth.js')).makeUser({ phone: null });
    await db('users').where({ id: user.id }).update({ phone: null });
    await fundUser(user.id, 5000);
    const token = (await import('./helpers/auth.js')).tokenFor(user);
    const res = await request(app).post('/api/payouts').set('Authorization', `Bearer ${token}`).send({ amount: 1000 });
    expect(res.status).toBe(400);
  });
});

describe('POST /api/payouts -- at/above the approval threshold', () => {
  it('debits the balance immediately but does not call B2C until an admin approves', async () => {
    const { user, token } = await makeAuthedUser();
    await fundUser(user.id, 20000);

    const res = await request(app).post('/api/payouts').set('Authorization', `Bearer ${token}`).send({ amount: 10000 });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('pending_approval');
    expect(await balance(user.id)).toEqual({ available: 10000, pending: 0 }); // already reserved

    expect(mpesaB2C.initiateB2C).not.toHaveBeenCalled();
    const payout = await db('payout_requests').where({ requested_by: user.id }).first();
    expect(payout.status).toBe('pending_approval');
    expect(payout.requires_approval).toBe(true);
    expect(payout.mpesa_conversation_id).toBeNull();
  });
});

describe('POST /api/payouts/b2c/result -- forgery resistance and outcomes', () => {
  it('is a silent no-op for an unknown OriginatorConversationID', async () => {
    const res = await request(app).post('/api/payouts/b2c/result').send({
      Result: { OriginatorConversationID: 'NEVER_ISSUED', ResultCode: 0 },
    });
    expect(res.status).toBe(200);
  });

  it('ignores a replayed result against an already-completed payout', async () => {
    const { user, token } = await makeAuthedUser();
    await fundUser(user.id, 5000);
    await request(app).post('/api/payouts').set('Authorization', `Bearer ${token}`).send({ amount: 2000 });
    const payout = await db('payout_requests').where({ requested_by: user.id }).first();
    await db('payout_requests').where({ id: payout.id }).update({ status: 'completed', mpesa_transaction_id: 'REAL_RECEIPT' });

    await request(app).post('/api/payouts/b2c/result').send({
      Result: { OriginatorConversationID: payout.mpesa_originator_conversation_id, ResultCode: 0,
        ResultParameters: { ResultParameter: [{ Key: 'TransactionReceipt', Value: 'FORGED_REPLAY' }] } },
    });
    const unchanged = await db('payout_requests').where({ id: payout.id }).first();
    expect(unchanged.mpesa_transaction_id).toBe('REAL_RECEIPT'); // not overwritten
  });

  it('marks a successful result completed and leaves the debited balance as-is (money genuinely left the platform)', async () => {
    const { user, token } = await makeAuthedUser();
    await fundUser(user.id, 5000);
    await request(app).post('/api/payouts').set('Authorization', `Bearer ${token}`).send({ amount: 2000 });
    const payout = await db('payout_requests').where({ requested_by: user.id }).first();

    const res = await request(app).post('/api/payouts/b2c/result').send({
      Result: { OriginatorConversationID: payout.mpesa_originator_conversation_id, ResultCode: 0,
        ResultParameters: { ResultParameter: [{ Key: 'TransactionReceipt', Value: 'B2CRECEIPT1' }] } },
    });
    expect(res.status).toBe(200);

    const updated = await db('payout_requests').where({ id: payout.id }).first();
    expect(updated.status).toBe('completed');
    expect(updated.mpesa_transaction_id).toBe('B2CRECEIPT1');
    expect(await balance(user.id)).toEqual({ available: 3000, pending: 0 }); // still debited -- money is gone for real
  });

  it('marks a failed result failed and reverses the ledger debit back to the requester', async () => {
    const { user, token } = await makeAuthedUser();
    await fundUser(user.id, 5000);
    await request(app).post('/api/payouts').set('Authorization', `Bearer ${token}`).send({ amount: 2000 });
    const payout = await db('payout_requests').where({ requested_by: user.id }).first();
    expect(await balance(user.id)).toEqual({ available: 3000, pending: 0 });

    await request(app).post('/api/payouts/b2c/result').send({
      Result: { OriginatorConversationID: payout.mpesa_originator_conversation_id, ResultCode: 1, ResultDesc: 'Insufficient funds in the B2C shortcode' },
    });

    const updated = await db('payout_requests').where({ id: payout.id }).first();
    expect(updated.status).toBe('failed');
    expect(await balance(user.id)).toEqual({ available: 5000, pending: 0 }); // fully restored
  });
});

describe('POST /api/payouts/b2c/timeout', () => {
  it('marks a still-processing payout failed and reverses its ledger debit', async () => {
    const { user, token } = await makeAuthedUser();
    await fundUser(user.id, 4000);
    await request(app).post('/api/payouts').set('Authorization', `Bearer ${token}`).send({ amount: 1500 });
    const payout = await db('payout_requests').where({ requested_by: user.id }).first();

    const res = await request(app).post('/api/payouts/b2c/timeout').send({
      Result: { OriginatorConversationID: payout.mpesa_originator_conversation_id },
    });
    expect(res.status).toBe(200);
    expect((await db('payout_requests').where({ id: payout.id }).first()).status).toBe('failed');
    expect(await balance(user.id)).toEqual({ available: 4000, pending: 0 });
  });

  it('is a no-op for an already-resolved payout', async () => {
    const { user, token } = await makeAuthedUser();
    await fundUser(user.id, 4000);
    await request(app).post('/api/payouts').set('Authorization', `Bearer ${token}`).send({ amount: 1500 });
    const payout = await db('payout_requests').where({ requested_by: user.id }).first();
    await db('payout_requests').where({ id: payout.id }).update({ status: 'completed' });

    await request(app).post('/api/payouts/b2c/timeout').send({ Result: { OriginatorConversationID: payout.mpesa_originator_conversation_id } });
    expect((await db('payout_requests').where({ id: payout.id }).first()).status).toBe('completed');
    expect(await balance(user.id)).toEqual({ available: 2500, pending: 0 }); // unchanged, not double-reversed
  });
});

describe('admin payout approval queue', () => {
  it('rejects a non-admin', async () => {
    const { token } = await makeAuthedUser();
    const res = await request(app).get('/api/admin/payouts').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
  });

  it('lists pending_approval payouts and approve fires B2C, writing an audit log entry', async () => {
    const { user, token } = await makeAuthedUser();
    const admin = await makeAuthedUser({ role: 'admin' });
    await fundUser(user.id, 20000);
    await request(app).post('/api/payouts').set('Authorization', `Bearer ${token}`).send({ amount: 15000 });
    const payout = await db('payout_requests').where({ requested_by: user.id }).first();

    const list = await request(app).get('/api/admin/payouts?status=pending_approval').set('Authorization', `Bearer ${admin.token}`);
    expect(list.status).toBe(200);
    expect(list.body.data.map(p => p.id)).toContain(payout.id);

    const approve = await request(app).patch(`/api/admin/payouts/${payout.id}/approve`).set('Authorization', `Bearer ${admin.token}`);
    expect(approve.status).toBe(200);
    expect(mpesaB2C.initiateB2C).toHaveBeenCalled();

    const updated = await db('payout_requests').where({ id: payout.id }).first();
    expect(updated.status).toBe('processing');
    expect(updated.approved_by).toBe(admin.user.id);

    const log = await db('admin_audit_log').where({ action: 'payout.approve', target_id: payout.id }).first();
    expect(log).toBeTruthy();
  });

  it('cannot approve a payout twice', async () => {
    const { user, token } = await makeAuthedUser();
    const admin = await makeAuthedUser({ role: 'admin' });
    await fundUser(user.id, 20000);
    await request(app).post('/api/payouts').set('Authorization', `Bearer ${token}`).send({ amount: 15000 });
    const payout = await db('payout_requests').where({ requested_by: user.id }).first();

    await request(app).patch(`/api/admin/payouts/${payout.id}/approve`).set('Authorization', `Bearer ${admin.token}`);
    const second = await request(app).patch(`/api/admin/payouts/${payout.id}/approve`).set('Authorization', `Bearer ${admin.token}`);
    expect(second.status).toBe(409);
    expect(mpesaB2C.initiateB2C).toHaveBeenCalledTimes(1);
  });

  it('reverses funds and marks failed if B2C initiation fails on approval', async () => {
    const { user, token } = await makeAuthedUser();
    const admin = await makeAuthedUser({ role: 'admin' });
    await fundUser(user.id, 20000);
    await request(app).post('/api/payouts').set('Authorization', `Bearer ${token}`).send({ amount: 15000 });
    const payout = await db('payout_requests').where({ requested_by: user.id }).first();
    mpesaB2C.initiateB2C.mockRejectedValueOnce(new Error('Sandbox unreachable'));

    const res = await request(app).patch(`/api/admin/payouts/${payout.id}/approve`).set('Authorization', `Bearer ${admin.token}`);
    expect(res.status).toBe(502);
    expect((await db('payout_requests').where({ id: payout.id }).first()).status).toBe('failed');
    expect(await balance(user.id)).toEqual({ available: 20000, pending: 0 });
    expect(await db('admin_audit_log').where({ action: 'payout.approve_failed', target_id: payout.id })).toHaveLength(1);
  });

  it('reject releases the reserved funds and writes an audit log entry', async () => {
    const { user, token } = await makeAuthedUser();
    const admin = await makeAuthedUser({ role: 'admin' });
    await fundUser(user.id, 20000);
    await request(app).post('/api/payouts').set('Authorization', `Bearer ${token}`).send({ amount: 15000 });
    const payout = await db('payout_requests').where({ requested_by: user.id }).first();

    const res = await request(app).patch(`/api/admin/payouts/${payout.id}/reject`)
      .set('Authorization', `Bearer ${admin.token}`).send({ reason: 'Suspicious velocity' });
    expect(res.status).toBe(200);
    expect(await balance(user.id)).toEqual({ available: 20000, pending: 0 });
    expect((await db('payout_requests').where({ id: payout.id }).first()).status).toBe('rejected');
    const log = await db('admin_audit_log').where({ action: 'payout.reject', target_id: payout.id }).first();
    expect(log.details.reason).toBe('Suspicious velocity');
  });
});

describe('admin ledger reconciliation views', () => {
  it('lists ledger accounts with the owning user\'s name attached', async () => {
    const { user } = await makeAuthedUser({ name: 'Reconcile Test User' });
    const admin = await makeAuthedUser({ role: 'admin' });
    await fundUser(user.id, 1234);

    const res = await request(app).get('/api/admin/ledger/accounts?owner_type=user').set('Authorization', `Bearer ${admin.token}`);
    expect(res.status).toBe(200);
    const row = res.body.data.find(a => a.owner_id === user.id);
    expect(row.owner_name).toBe('Reconcile Test User');
    expect(Number(row.available_balance)).toBe(1234);
  });

  it('filters ledger transactions by type', async () => {
    const { user } = await makeAuthedUser();
    const admin = await makeAuthedUser({ role: 'admin' });
    await fundUser(user.id, 1000);

    const res = await request(app).get('/api/admin/ledger/transactions?type=commission').set('Authorization', `Bearer ${admin.token}`);
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeGreaterThan(0);
    expect(res.body.data.every(t => t.type === 'commission')).toBe(true);
  });

  it('reports zero drift after a normal payout lifecycle', async () => {
    const { user, token } = await makeAuthedUser();
    const admin = await makeAuthedUser({ role: 'admin' });
    await fundUser(user.id, 5000);
    await request(app).post('/api/payouts').set('Authorization', `Bearer ${token}`).send({ amount: 2000 });
    const payout = await db('payout_requests').where({ requested_by: user.id }).first();
    await request(app).post('/api/payouts/b2c/result').send({
      Result: { OriginatorConversationID: payout.mpesa_originator_conversation_id, ResultCode: 0,
        ResultParameters: { ResultParameter: [{ Key: 'TransactionReceipt', Value: 'RECONRCPT' }] } },
    });

    const res = await request(app).get('/api/admin/ledger/reconcile').set('Authorization', `Bearer ${admin.token}`);
    expect(res.status).toBe(200);
    expect(res.body.drifted_count).toBe(0);
  });
});
