import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

// Claiming now requires a real agent_licences row with status 'verified'
// (an admin-checked EARB record, not just the self-selectable 'agent'
// role) -- see server/routes/requests.js's requireVerifiedAgent.
// agent_licences.agent_id is a foreign key to agents.id, NOT users.id --
// a real, separate table/sequence (registering as an 'agent' auto-creates
// one, server/routes/auth.js). An earlier version of this helper inserted
// agent_licences directly against the user's own id, which happened to
// make the tests pass without ever exercising the real agents->
// agent_licences join the production code actually uses -- caught in
// /security-review, since the real route had the identical bug. Tests
// below that exercise a successful claim need the full real chain; the
// ones proving an unverified agent is blocked deliberately don't call it.
async function makeAgentProfile(userId) {
  const [{ id }] = await db('agents').insert({ user_id: userId }).returning('id');
  return id;
}

async function makeVerifiedAgent(overrides = {}) {
  const agent = await makeAuthedUser({ role: 'agent', ...overrides });
  const agentProfileId = await makeAgentProfile(agent.user.id);
  await db('agent_licences').insert({ agent_id: agentProfileId, status: 'verified' });
  return agent;
}

async function createRequest(token) {
  const response = await request(app).post('/api/requests')
    .set('Authorization', `Bearer ${token}`)
    .send({
      req_type: 'rent',
      property_type: 'Apartment',
      location: 'Westlands',
      contact_name: 'Request Owner',
      contact_phone: '0712345678',
    });
  expect(response.status).toBe(201);
  return response.body.id;
}

describe('agent property requests', () => {
  it('only shows the requester phone to the agent who claims the request', async () => {
    const { token: ownerToken } = await makeAuthedUser();
    const { user: firstAgent, token: firstToken } = await makeVerifiedAgent();
    const { token: secondToken } = await makeAuthedUser({ role: 'agent' });
    const requestId = await createRequest(ownerToken);

    const unclaimedPool = await request(app).get('/api/requests').set('Authorization', `Bearer ${secondToken}`);
    expect(unclaimedPool.status).toBe(200);
    expect(unclaimedPool.body[0].contact_phone).toBeNull();

    const claim = await request(app).post(`/api/requests/${requestId}/claim`)
      .set('Authorization', `Bearer ${firstToken}`);
    expect(claim.status).toBe(200);

    const ownPool = await request(app).get('/api/requests').set('Authorization', `Bearer ${firstToken}`);
    expect(ownPool.body[0].contact_phone).toBe('0712345678');
    const otherPool = await request(app).get('/api/requests').set('Authorization', `Bearer ${secondToken}`);
    expect(otherPool.body[0].contact_phone).toBeNull();

    const stored = await db('requests').where({ id: requestId }).first();
    expect(Number(stored.claimed_by_agent_id)).toBe(firstAgent.id);
    expect(stored.claimed_at).toBeTruthy();
  });

  it('allows only one agent to claim an open request, and only the claimant to release it', async () => {
    const { token: ownerToken } = await makeAuthedUser();
    const { token: firstToken } = await makeVerifiedAgent();
    const { token: secondToken } = await makeVerifiedAgent();
    const requestId = await createRequest(ownerToken);

    const firstClaim = await request(app).post(`/api/requests/${requestId}/claim`)
      .set('Authorization', `Bearer ${firstToken}`);
    expect(firstClaim.status).toBe(200);
    const repeatedClaim = await request(app).post(`/api/requests/${requestId}/claim`)
      .set('Authorization', `Bearer ${firstToken}`);
    expect(repeatedClaim.status).toBe(200);
    const competingClaim = await request(app).post(`/api/requests/${requestId}/claim`)
      .set('Authorization', `Bearer ${secondToken}`);
    expect(competingClaim.status).toBe(409);

    const forbiddenRelease = await request(app).delete(`/api/requests/${requestId}/claim`)
      .set('Authorization', `Bearer ${secondToken}`);
    expect(forbiddenRelease.status).toBe(403);
    const release = await request(app).delete(`/api/requests/${requestId}/claim`)
      .set('Authorization', `Bearer ${firstToken}`);
    expect(release.status).toBe(200);

    const stored = await db('requests').where({ id: requestId }).first();
    expect(stored.claimed_by_agent_id).toBeNull();
    expect(stored.claimed_at).toBeNull();
  });

  it('notifies agents with a link to the Agent CRM Requests tab', async () => {
    const { token: ownerToken } = await makeAuthedUser();
    const { user: agent } = await makeAuthedUser({ role: 'agent' });

    await createRequest(ownerToken);

    let notification;
    for (let attempt = 0; attempt < 20 && !notification; attempt += 1) {
      notification = await db('notifications')
        .where({ user_id: agent.id, type: 'property_request' })
        .first();
      if (!notification) await new Promise(resolve => setTimeout(resolve, 10));
    }
    expect(notification).toBeTruthy();
    expect(notification.link).toBe('agent-requests');
  });
});

describe('request claim security', () => {
  it('refuses to let an unverified agent claim a request', async () => {
    const { token: ownerToken } = await makeAuthedUser();
    const { token: agentToken } = await makeAuthedUser({ role: 'agent' }); // no agent_licences row at all
    const requestId = await createRequest(ownerToken);

    const claim = await request(app).post(`/api/requests/${requestId}/claim`)
      .set('Authorization', `Bearer ${agentToken}`);
    expect(claim.status).toBe(403);
    const stored = await db('requests').where({ id: requestId }).first();
    expect(stored.claimed_by_agent_id).toBeNull();
  });

  it('refuses a pending or rejected agent licence the same as having none', async () => {
    const { token: ownerToken } = await makeAuthedUser();
    const { user: agent, token: agentToken } = await makeAuthedUser({ role: 'agent' });
    const agentProfileId = await makeAgentProfile(agent.id);
    await db('agent_licences').insert({ agent_id: agentProfileId, status: 'pending' });
    const requestId = await createRequest(ownerToken);

    const claim = await request(app).post(`/api/requests/${requestId}/claim`)
      .set('Authorization', `Bearer ${agentToken}`);
    expect(claim.status).toBe(403);
  });

  it('rate-limits repeated claims from the same agent', async () => {
    const { token: ownerToken } = await makeAuthedUser();
    const { user: agent, token: agentToken } = await makeVerifiedAgent();
    // 20 prior claim events inside the rolling window -- the 21st must be refused.
    const events = Array.from({ length: 20 }, () => ({ request_id: 0, agent_id: agent.id, action: 'claim' }));
    await db('request_claim_events').insert(events);
    const requestId = await createRequest(ownerToken);

    const claim = await request(app).post(`/api/requests/${requestId}/claim`)
      .set('Authorization', `Bearer ${agentToken}`);
    expect(claim.status).toBe(429);
    const stored = await db('requests').where({ id: requestId }).first();
    expect(stored.claimed_by_agent_id).toBeNull();
  });

  it('logs a claim event and a release event for the audit trail', async () => {
    const { token: ownerToken } = await makeAuthedUser();
    const { user: agent, token: agentToken } = await makeVerifiedAgent();
    const requestId = await createRequest(ownerToken);

    await request(app).post(`/api/requests/${requestId}/claim`).set('Authorization', `Bearer ${agentToken}`);
    await request(app).delete(`/api/requests/${requestId}/claim`).set('Authorization', `Bearer ${agentToken}`);

    const events = await db('request_claim_events').where({ request_id: requestId, agent_id: agent.id }).orderBy('id', 'asc');
    expect(events.map(e => e.action)).toEqual(['claim', 'release']);
  });

  it('lets a different agent reclaim a request abandoned for more than 7 days', async () => {
    const { token: ownerToken } = await makeAuthedUser();
    const { token: firstToken } = await makeVerifiedAgent();
    const { user: secondAgent, token: secondToken } = await makeVerifiedAgent();
    const requestId = await createRequest(ownerToken);

    await request(app).post(`/api/requests/${requestId}/claim`).set('Authorization', `Bearer ${firstToken}`);
    const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
    await db('requests').where({ id: requestId }).update({ claimed_at: eightDaysAgo });

    const reclaim = await request(app).post(`/api/requests/${requestId}/claim`)
      .set('Authorization', `Bearer ${secondToken}`);
    expect(reclaim.status).toBe(200);
    const stored = await db('requests').where({ id: requestId }).first();
    expect(Number(stored.claimed_by_agent_id)).toBe(secondAgent.id);
  });

  it('does not let a different agent claim one that was only claimed 1 day ago', async () => {
    const { token: ownerToken } = await makeAuthedUser();
    const { token: firstToken } = await makeVerifiedAgent();
    const { token: secondToken } = await makeVerifiedAgent();
    const requestId = await createRequest(ownerToken);

    await request(app).post(`/api/requests/${requestId}/claim`).set('Authorization', `Bearer ${firstToken}`);
    const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    await db('requests').where({ id: requestId }).update({ claimed_at: oneDayAgo });

    const reclaim = await request(app).post(`/api/requests/${requestId}/claim`)
      .set('Authorization', `Bearer ${secondToken}`);
    expect(reclaim.status).toBe(409);
  });
});

describe('property request in-app messages', () => {
  it('allows the requester and current claimant to exchange messages in their request thread', async () => {
    const { user: owner, token: ownerToken } = await makeAuthedUser({ name: 'Request Owner' });
    const { user: agent, token: agentToken } = await makeVerifiedAgent({ name: 'Assigned Agent' });
    const requestId = await createRequest(ownerToken);
    await request(app).post(`/api/requests/${requestId}/claim`).set('Authorization', `Bearer ${agentToken}`);

    const first = await request(app).post('/api/messages')
      .set('Authorization', `Bearer ${agentToken}`)
      .send({ recipient_id: owner.id, request_id: requestId, body: 'I can help with your Westlands search.' });
    expect(first.status).toBe(201);

    const reply = await request(app).post('/api/messages')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ recipient_id: agent.id, request_id: requestId, body: 'Thank you, please call me.' });
    expect(reply.status).toBe(201);

    const agentInbox = await request(app).get('/api/messages').set('Authorization', `Bearer ${agentToken}`);
    expect(agentInbox.status).toBe(200);
    expect(agentInbox.body.map(message => message.body)).toEqual([
      'I can help with your Westlands search.',
      'Thank you, please call me.',
    ]);
    expect(agentInbox.body.every(message => Number(message.request_id) === requestId)).toBe(true);

    const ownerInbox = await request(app).get('/api/messages').set('Authorization', `Bearer ${ownerToken}`);
    expect(ownerInbox.body).toHaveLength(2);
  });

  it('denies unclaimed or unrelated agents and hides a request thread from an agent after reassignment', async () => {
    const { user: owner, token: ownerToken } = await makeAuthedUser();
    const { user: firstAgent, token: firstToken } = await makeVerifiedAgent();
    const { token: secondToken } = await makeAuthedUser({ role: 'agent' });
    const { token: thirdToken } = await makeVerifiedAgent();
    const requestId = await createRequest(ownerToken);

    const unclaimedMessage = await request(app).post('/api/messages')
      .set('Authorization', `Bearer ${secondToken}`)
      .send({ recipient_id: owner.id, request_id: requestId, body: 'Hello' });
    expect(unclaimedMessage.status).toBe(403);

    await request(app).post(`/api/requests/${requestId}/claim`).set('Authorization', `Bearer ${firstToken}`);
    const validMessage = await request(app).post('/api/messages')
      .set('Authorization', `Bearer ${firstToken}`)
      .send({ recipient_id: owner.id, request_id: requestId, body: 'I can help.' });
    expect(validMessage.status).toBe(201);

    const unrelatedMessage = await request(app).post('/api/messages')
      .set('Authorization', `Bearer ${secondToken}`)
      .send({ recipient_id: owner.id, request_id: requestId, body: 'I can help too.' });
    expect(unrelatedMessage.status).toBe(403);

    await request(app).delete(`/api/requests/${requestId}/claim`).set('Authorization', `Bearer ${firstToken}`);
    await request(app).post(`/api/requests/${requestId}/claim`).set('Authorization', `Bearer ${thirdToken}`);

    const formerAgentReply = await request(app).post('/api/messages')
      .set('Authorization', `Bearer ${firstToken}`)
      .send({ recipient_id: owner.id, request_id: requestId, body: 'Following up.' });
    expect(formerAgentReply.status).toBe(403);

    const formerAgentInbox = await request(app).get('/api/messages').set('Authorization', `Bearer ${firstToken}`);
    expect(formerAgentInbox.body).toHaveLength(0);
    const ownerInbox = await request(app).get('/api/messages').set('Authorization', `Bearer ${ownerToken}`);
    expect(ownerInbox.body).toHaveLength(1);
  });
});
