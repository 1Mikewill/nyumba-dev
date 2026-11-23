import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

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
    const { user: firstAgent, token: firstToken } = await makeAuthedUser({ role: 'agent' });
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
    const { token: firstToken } = await makeAuthedUser({ role: 'agent' });
    const { token: secondToken } = await makeAuthedUser({ role: 'agent' });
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

describe('property request in-app messages', () => {
  it('allows the requester and current claimant to exchange messages in their request thread', async () => {
    const { user: owner, token: ownerToken } = await makeAuthedUser({ name: 'Request Owner' });
    const { user: agent, token: agentToken } = await makeAuthedUser({ name: 'Assigned Agent', role: 'agent' });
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
    const { user: firstAgent, token: firstToken } = await makeAuthedUser({ role: 'agent' });
    const { token: secondToken } = await makeAuthedUser({ role: 'agent' });
    const { token: thirdToken } = await makeAuthedUser({ role: 'agent' });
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
