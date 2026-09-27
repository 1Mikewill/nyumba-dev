import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

async function makeAgentWithLicence() {
  const { user } = await makeAuthedUser({ role: 'agent' });
  const [{ id: agentId }] = await db('agents').insert({ user_id: user.id, license_number: 'EARB/TEST/1', verified: false }).returning('id');
  const [{ id: licenceId }] = await db('agent_licences').insert({ agent_id: agentId, earb_number: 'EARB/TEST/1', status: 'pending' }).returning('id');
  return { agentId, licenceId };
}

describe('agent licence approval -- transactional consistency', () => {
  it('approving a licence flips both agent_licences.status AND agents.verified together, once EARB-checked', async () => {
    const { agentId, licenceId } = await makeAgentWithLicence();
    const { token } = await makeAuthedUser({ role: 'admin' });

    await request(app).patch(`/api/admin/agent-licences/${licenceId}/earb-check`).set('Authorization', `Bearer ${token}`);
    const res = await request(app).patch(`/api/admin/agent-licences/${licenceId}/status`)
      .set('Authorization', `Bearer ${token}`).send({ status: 'verified' });
    expect(res.status).toBe(200);

    const licence = await db('agent_licences').where({ id: licenceId }).first();
    const agent = await db('agents').where({ id: agentId }).first();
    expect(licence.status).toBe('verified');
    expect(agent.verified).toBe(true); // never diverges from the licence status
  });

  it('refuses to approve a licence nobody has checked against the real EARB directory yet', async () => {
    const { agentId, licenceId } = await makeAgentWithLicence();
    const { token } = await makeAuthedUser({ role: 'admin' });

    const res = await request(app).patch(`/api/admin/agent-licences/${licenceId}/status`)
      .set('Authorization', `Bearer ${token}`).send({ status: 'verified' });
    expect(res.status).toBe(409);

    const licence = await db('agent_licences').where({ id: licenceId }).first();
    const agent = await db('agents').where({ id: agentId }).first();
    expect(licence.status).toBe('pending'); // unchanged -- a typed-in number alone is not enough
    expect(agent.verified).toBe(false);
  });

  it('marking a licence checked records who/when but does not by itself verify the agent', async () => {
    const { agentId, licenceId } = await makeAgentWithLicence();
    const { token } = await makeAuthedUser({ role: 'admin' });

    const res = await request(app).patch(`/api/admin/agent-licences/${licenceId}/earb-check`).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.earb_checked_at).toBeTruthy();

    const licence = await db('agent_licences').where({ id: licenceId }).first();
    const agent = await db('agents').where({ id: agentId }).first();
    expect(licence.earb_checked_at).toBeTruthy();
    expect(licence.status).toBe('pending'); // checking is not the same as approving
    expect(agent.verified).toBe(false);
  });

  it('a non-admin cannot mark a licence as EARB-checked', async () => {
    const { licenceId } = await makeAgentWithLicence();
    const { token } = await makeAuthedUser({ role: 'agent' });
    const res = await request(app).patch(`/api/admin/agent-licences/${licenceId}/earb-check`).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
  });

  it('rejecting a licence flips agents.verified back to false and records the reason', async () => {
    const { agentId, licenceId } = await makeAgentWithLicence();
    await db('agents').where({ id: agentId }).update({ verified: true }); // simulate a previously-verified agent
    const { token } = await makeAuthedUser({ role: 'admin' });

    const res = await request(app).patch(`/api/admin/agent-licences/${licenceId}/status`)
      .set('Authorization', `Bearer ${token}`).send({ status: 'rejected', rejection_reason: 'Expired documentation' });
    expect(res.status).toBe(200);

    const licence = await db('agent_licences').where({ id: licenceId }).first();
    const agent = await db('agents').where({ id: agentId }).first();
    expect(licence.status).toBe('rejected');
    expect(licence.rejection_reason).toBe('Expired documentation');
    expect(agent.verified).toBe(false);
  });

  it('rejects an invalid status value without changing either table', async () => {
    const { agentId, licenceId } = await makeAgentWithLicence();
    const { token } = await makeAuthedUser({ role: 'admin' });

    const res = await request(app).patch(`/api/admin/agent-licences/${licenceId}/status`)
      .set('Authorization', `Bearer ${token}`).send({ status: 'not-a-real-status' });
    expect(res.status).toBe(400);

    const licence = await db('agent_licences').where({ id: licenceId }).first();
    const agent = await db('agents').where({ id: agentId }).first();
    expect(licence.status).toBe('pending'); // unchanged
    expect(agent.verified).toBe(false); // unchanged
  });

  it('a non-admin cannot approve a licence', async () => {
    const { licenceId } = await makeAgentWithLicence();
    const { token } = await makeAuthedUser({ role: 'agent' });
    const res = await request(app).patch(`/api/admin/agent-licences/${licenceId}/status`)
      .set('Authorization', `Bearer ${token}`).send({ status: 'verified' });
    expect(res.status).toBe(403);
  });
});
