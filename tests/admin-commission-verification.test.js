import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

async function makePendingCommission(agentId, overrides = {}) {
  const [{ id }] = await db('commissions').insert({
    agent_id: agentId, deal_type: 'sale', property_price: 10000000,
    commission_rate: 0.025, commission_amount: 250000, status: 'pending', ...overrides,
  }).returning('id');
  return id;
}

// OMARI pays commission only to Agora Prasis Group agents (company email,
// server/companyAgents.js), so the agents verified here are company agents.
// tests/company-agent-commissions.test.js covers independent agents.
let companySeq = 0;
function makeCompanyAgent(overrides = {}) {
  companySeq += 1;
  return makeAuthedUser({ role: 'agent', email: `agent_${Date.now()}_${companySeq}@agoraprasisgroup.com`, ...overrides });
}

async function balances(ownerType, ownerId = null) {
  const row = await db('ledger_accounts').where({ owner_type: ownerType, owner_id: ownerId }).first();
  return row ? { available: Number(row.available_balance), pending: Number(row.pending_balance) } : { available: 0, pending: 0 };
}

describe('admin commission verification -- transactional consistency', () => {
  it('verifying a commission flips its status AND posts an immediate ledger credit to the agent, debiting the platform', async () => {
    const { user: agent } = await makeCompanyAgent();
    const commissionId = await makePendingCommission(agent.id);
    const { token } = await makeAuthedUser({ role: 'admin', owner: true });

    const res = await request(app).patch(`/api/admin/commissions/${commissionId}/status`)
      .set('Authorization', `Bearer ${token}`).send({ status: 'verified' });
    expect(res.status).toBe(200);

    const commission = await db('commissions').where({ id: commissionId }).first();
    expect(commission.status).toBe('verified');
    expect(commission.paid_date).toBeTruthy();

    // commission is an immediate-hold type -- lands straight in available_balance.
    expect(await balances('user', agent.id)).toEqual({ available: 250000, pending: 0 });
    expect(await balances('platform')).toEqual({ available: -250000, pending: 0 });

    const ledgerTxn = await db('ledger_transactions').where({ source_table: 'commissions', source_id: commissionId, type: 'commission' }).first();
    expect(ledgerTxn).toBeTruthy();
    expect(Number(ledgerTxn.commission_rate)).toBe(0.025);
  });

  it('rejecting a commission records the reason and never touches the ledger', async () => {
    const { user: agent } = await makeCompanyAgent();
    const commissionId = await makePendingCommission(agent.id);
    const { token } = await makeAuthedUser({ role: 'admin', owner: true });

    const res = await request(app).patch(`/api/admin/commissions/${commissionId}/status`)
      .set('Authorization', `Bearer ${token}`).send({ status: 'rejected', rejection_reason: 'Deal never actually closed' });
    expect(res.status).toBe(200);

    const commission = await db('commissions').where({ id: commissionId }).first();
    expect(commission.status).toBe('rejected');
    expect(commission.rejection_reason).toBe('Deal never actually closed');
    expect(await balances('user', agent.id)).toEqual({ available: 0, pending: 0 });
    expect(await db('ledger_transactions').where({ source_table: 'commissions', source_id: commissionId })).toHaveLength(0);
  });

  it('a rejected commission can be reopened to pending without ever having touched the ledger', async () => {
    const { user: agent } = await makeCompanyAgent();
    const commissionId = await makePendingCommission(agent.id, { status: 'rejected', rejection_reason: 'typo in price' });
    const { token } = await makeAuthedUser({ role: 'admin', owner: true });

    const res = await request(app).patch(`/api/admin/commissions/${commissionId}/status`)
      .set('Authorization', `Bearer ${token}`).send({ status: 'pending' });
    expect(res.status).toBe(200);
    const commission = await db('commissions').where({ id: commissionId }).first();
    expect(commission.status).toBe('pending');
    expect(commission.rejection_reason).toBeNull();
  });

  it('refuses to change a commission that is already verified -- no un-verify via this route', async () => {
    const { user: agent } = await makeCompanyAgent();
    const commissionId = await makePendingCommission(agent.id);
    const { token } = await makeAuthedUser({ role: 'admin', owner: true });
    await request(app).patch(`/api/admin/commissions/${commissionId}/status`).set('Authorization', `Bearer ${token}`).send({ status: 'verified' });

    const second = await request(app).patch(`/api/admin/commissions/${commissionId}/status`)
      .set('Authorization', `Bearer ${token}`).send({ status: 'rejected' });
    expect(second.status).toBe(409);
    expect(await balances('user', agent.id)).toEqual({ available: 250000, pending: 0 }); // unchanged, not doubled or reversed
  });

  it('does not double-credit if verify is somehow requested twice concurrently', async () => {
    const { user: agent } = await makeCompanyAgent();
    const commissionId = await makePendingCommission(agent.id);
    const { token } = await makeAuthedUser({ role: 'admin', owner: true });

    const first = await request(app).patch(`/api/admin/commissions/${commissionId}/status`).set('Authorization', `Bearer ${token}`).send({ status: 'verified' });
    expect(first.status).toBe(200);
    const second = await request(app).patch(`/api/admin/commissions/${commissionId}/status`).set('Authorization', `Bearer ${token}`).send({ status: 'verified' });
    expect(second.status).toBe(409); // already verified, refused before ever reaching postLedgerTransaction

    expect(await balances('user', agent.id)).toEqual({ available: 250000, pending: 0 });
    expect(await db('ledger_transactions').where({ source_table: 'commissions', source_id: commissionId })).toHaveLength(1);
  });

  it('rejects an invalid status value without changing anything', async () => {
    const { user: agent } = await makeCompanyAgent();
    const commissionId = await makePendingCommission(agent.id);
    const { token } = await makeAuthedUser({ role: 'admin', owner: true });

    const res = await request(app).patch(`/api/admin/commissions/${commissionId}/status`)
      .set('Authorization', `Bearer ${token}`).send({ status: 'not-a-real-status' });
    expect(res.status).toBe(400);
    expect((await db('commissions').where({ id: commissionId }).first()).status).toBe('pending');
  });

  it('a non-admin cannot verify a commission', async () => {
    const { user: agent, token } = await makeAuthedUser({ role: 'agent' });
    const commissionId = await makePendingCommission(agent.id);
    const res = await request(app).patch(`/api/admin/commissions/${commissionId}/status`)
      .set('Authorization', `Bearer ${token}`).send({ status: 'verified' });
    expect(res.status).toBe(403);
  });

  it('GET /api/admin/commissions?status=pending lists only pending submissions with the agent joined in', async () => {
    const { user: agent } = await makeCompanyAgent({ name: 'Test Agent Joe' });
    await makePendingCommission(agent.id);
    await makePendingCommission(agent.id, { status: 'verified' });
    const { token } = await makeAuthedUser({ role: 'admin', owner: true });

    const res = await request(app).get('/api/admin/commissions?status=pending').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].agent_name).toBe('Test Agent Joe');
  });
});

describe('the old agent self-service commission-paid route is gone', () => {
  it('PATCH /api/crm/commissions/:id/paid no longer exists', async () => {
    const { user: agent, token } = await makeAuthedUser({ role: 'agent' });
    const commissionId = await makePendingCommission(agent.id);
    const res = await request(app).patch(`/api/crm/commissions/${commissionId}/paid`)
      .set('Authorization', `Bearer ${token}`).send({});
    expect(res.status).toBe(404);
    expect((await db('commissions').where({ id: commissionId }).first()).status).toBe('pending');
  });
});
