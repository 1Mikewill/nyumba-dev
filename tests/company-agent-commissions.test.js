import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import request from 'supertest';

// Owner request 2026-12-15: Agora Prasis Group's own agents (company email)
// see the commission they record as expected income until an admin approves
// it, then withdraw it. Independent agents' deals are their own records:
// never in the admin queue, never credited.

process.env.PAYOUTS_ENABLED = 'true';
process.env.LEDGER_PAYOUT_APPROVAL_THRESHOLD_KES = '1000000';

vi.mock('../server/mpesaB2C.js', () => ({
  initiateB2C: vi.fn(async () => ({ ConversationID: 'AG_comm', OriginatorConversationID: 'orig_comm', ResponseCode: '0' })),
}));

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');
const mpesaB2C = await import('../server/mpesaB2C.js');
const { isCompanyEmail, isCompanyAgent, companyAgentEmailEntries } = await import('../server/companyAgents.js');
const { commissionStatusLabel, commissionModeNote } = await import('../src/js/commission-wording.js');

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); mpesaB2C.initiateB2C.mockClear(); });
afterEach(() => { delete process.env.COMPANY_AGENT_EMAIL_DOMAINS; });

let seq = 0;
function companyAgent() {
  seq += 1;
  return makeAuthedUser({ role: 'agent', email: `staff${seq}_${Date.now()}@AgoraPrasisGroup.com`, phone: '0722333444' });
}
function independentAgent() {
  seq += 1;
  return makeAuthedUser({ role: 'agent', email: `indie${seq}_${Date.now()}@gmail.com` });
}
const auth = token => ({ Authorization: `Bearer ${token}` });
const record = token => request(app).post('/api/crm/commissions').set(auth(token))
  .send({ property_price: 4000000, commission_rate: 0.03, deal_type: 'sale' });

describe('who is a company agent', () => {
  it('matches the company domain, case-insensitively, and nothing that merely contains it', () => {
    expect(isCompanyEmail('Jane@agoraprasisgroup.com')).toBe(true);
    expect(isCompanyEmail('jane@agoraprasisgroup.com.evil.io')).toBe(false);
    expect(isCompanyEmail('jane@mail.agoraprasisgroup.com')).toBe(false);
    expect(isCompanyEmail('agoraprasisgroup.com@gmail.com')).toBe(false);
    expect(isCompanyEmail('')).toBe(false);
    expect(isCompanyAgent({ role: 'buyer', email: 'jane@agoraprasisgroup.com' })).toBe(false);
  });

  it('takes domains and exact addresses from COMPANY_AGENT_EMAIL_DOMAINS', () => {
    const entries = companyAgentEmailEntries(' @agoraprasis.co.ke, agoraprasisgroup@gmail.com ');
    expect(isCompanyEmail('a@agoraprasis.co.ke', entries)).toBe(true);
    expect(isCompanyEmail('agoraprasisgroup@gmail.com', entries)).toBe(true);
    expect(isCompanyEmail('someone@gmail.com', entries)).toBe(false);
    expect(isCompanyEmail('a@agoraprasisgroup.com', entries)).toBe(false);
    expect(companyAgentEmailEntries('')).toEqual([]);
  });
});

describe('a company agent', () => {
  it('records expected income, OMARI approves it, and they withdraw it', async () => {
    const { user, token } = await companyAgent();
    const admin = await makeAuthedUser({ role: 'admin', owner: true });

    const res = await record(token);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ status: 'pending', company_agent: true, commission_amount: 120000 });

    const mine = await request(app).get('/api/crm/commissions').set(auth(token));
    expect(mine.body.company_agent).toBe(true);
    expect(mine.body.stats.pending_total).toBe(120000);

    const queue = await request(app).get('/api/admin/commissions?status=pending').set(auth(admin.token));
    expect(queue.body.data).toHaveLength(1);
    expect(queue.body.data[0].company_agent).toBe(true);

    const verify = await request(app).patch(`/api/admin/commissions/${res.body.id}/status`).set(auth(admin.token)).send({ status: 'verified' });
    expect(verify.status).toBe(200);
    const bal = await request(app).get('/api/payouts/balance').set(auth(token));
    expect(bal.body).toEqual({ available: 120000, pending: 0 });

    const out = await request(app).post('/api/payouts').set(auth(token)).send({ amount: 50000 });
    expect(out.status).toBe(201);
    expect(mpesaB2C.initiateB2C.mock.calls[0][0]).toMatchObject({ phone: '254722333444' });
    expect(user.role).toBe('agent');
  });
});

describe('an independent agent', () => {
  it('records a deal for their own tracking that never reaches the admin queue', async () => {
    const { user, token } = await independentAgent();
    const admin = await makeAuthedUser({ role: 'admin', owner: true });
    const res = await record(token);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ status: 'tracked', company_agent: false });

    const mine = await request(app).get('/api/crm/commissions').set(auth(token));
    expect(mine.body).toMatchObject({ company_agent: false, stats: { pending_total: 0, tracked_total: 120000 } });

    const queue = await request(app).get('/api/admin/commissions?status=pending').set(auth(admin.token));
    expect(queue.body.data).toHaveLength(0);

    const verify = await request(app).patch(`/api/admin/commissions/${res.body.id}/status`).set(auth(admin.token)).send({ status: 'verified' });
    expect(verify.status).toBe(409);
    expect(await db('ledger_accounts').where({ owner_type: 'user', owner_id: user.id }).first()).toBeUndefined();
  });

  it('a pending deal from before this rule can be rejected but never credited', async () => {
    const { user } = await independentAgent();
    const admin = await makeAuthedUser({ role: 'admin', owner: true });
    const [{ id }] = await db('commissions').insert({
      agent_id: user.id, deal_type: 'sale', property_price: 1000000, commission_rate: 0.03, commission_amount: 30000, status: 'pending',
    }).returning('id');

    const queue = await request(app).get('/api/admin/commissions?status=pending').set(auth(admin.token));
    expect(queue.body.data[0]).toMatchObject({ id, company_agent: false });

    const verify = await request(app).patch(`/api/admin/commissions/${id}/status`).set(auth(admin.token)).send({ status: 'verified' });
    expect(verify.status).toBe(409);
    expect((await db('commissions').where({ id }).first()).status).toBe('pending');
    expect(await db('ledger_transactions').where({ source_table: 'commissions', source_id: id }).first()).toBeUndefined();

    const reject = await request(app).patch(`/api/admin/commissions/${id}/status`).set(auth(admin.token)).send({ status: 'rejected', rejection_reason: 'Collect from your client' });
    expect(reject.status).toBe(200);
  });

  it('becomes a company agent when the setting lists their address', async () => {
    const { token, user } = await independentAgent();
    process.env.COMPANY_AGENT_EMAIL_DOMAINS = `agoraprasisgroup.com, ${user.email}`;
    const res = await record(token);
    expect(res.body.status).toBe('pending');
  });
});

describe('what the agent reads', () => {
  it('words each status for the kind of agent', () => {
    expect(commissionStatusLabel('pending', true)).toBe('Expected · awaiting OMARI approval');
    expect(commissionStatusLabel('verified', true)).toBe('Approved · added to your balance');
    expect(commissionStatusLabel('tracked', false)).toBe('Your record · collect from your client');
    expect(commissionModeNote(true)).toMatch(/OMARI pays your commission/);
    expect(commissionModeNote(false)).toMatch(/only to Agora Prasis Group agents/);
  });
});
