import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

async function makeListing(agentId, overrides = {}) {
  const [{ id }] = await db('listings').insert({
    slug: `message-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    title: 'Riverside Apartment',
    type: 'buy',
    county: 'Nairobi',
    town: 'Westlands',
    price: 12000000,
    agent_id: agentId,
    status: 'live',
    ...overrides,
  }).returning('id');
  return id;
}

describe('in-app messages', () => {
  it('starts a listing conversation with its contact, returns it to both participants, and permits replies', async () => {
    const { user: buyer, token: buyerToken } = await makeAuthedUser({ name: 'Buyer A' });
    const { user: agent, token: agentToken } = await makeAuthedUser({ name: 'Agent A', role: 'agent' });
    const listingId = await makeListing(agent.id);

    const first = await request(app).post('/api/messages')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ recipient_id: agent.id, listing_id: listingId, body: 'Is parking included?' });
    expect(first.status).toBe(201);

    const agentInbox = await request(app).get('/api/messages').set('Authorization', `Bearer ${agentToken}`);
    expect(agentInbox.status).toBe(200);
    expect(agentInbox.body).toHaveLength(1);
    expect(agentInbox.body[0]).toMatchObject({
      body: 'Is parking included?',
      sender_name: 'Buyer A',
      recipient_name: 'Agent A',
      listing_title: 'Riverside Apartment',
      listing_id: listingId,
    });

    const reply = await request(app).post('/api/messages')
      .set('Authorization', `Bearer ${agentToken}`)
      .send({ recipient_id: buyer.id, listing_id: listingId, body: 'Yes, one parking space is included.' });
    expect(reply.status).toBe(201);

    const buyerInbox = await request(app).get('/api/messages').set('Authorization', `Bearer ${buyerToken}`);
    expect(buyerInbox.body.map(message => message.body)).toEqual([
      'Is parking included?',
      'Yes, one parking space is included.',
    ]);
  });

  it('does not let a sender choose an unrelated recipient or start a context-free conversation', async () => {
    const { token: buyerToken } = await makeAuthedUser();
    const { user: agent } = await makeAuthedUser({ role: 'agent' });
    const { user: unrelated } = await makeAuthedUser();
    const listingId = await makeListing(agent.id);

    const wrongContact = await request(app).post('/api/messages')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ recipient_id: unrelated.id, listing_id: listingId, body: 'Hello' });
    expect(wrongContact.status).toBe(403);

    const noListing = await request(app).post('/api/messages')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ recipient_id: agent.id, body: 'Hello' });
    expect(noListing.status).toBe(403);
  });

  it('allows messaging a live stay listing host with stay context and a reply', async () => {
    const { user: guest, token: guestToken } = await makeAuthedUser({ name: 'Stay Guest' });
    const { user: host, token: hostToken } = await makeAuthedUser({ name: 'Stay Host', role: 'host' });
    const stayListingId = await makeListing(host.id, {
      slug: `message-stay-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      title: 'Coastal Guest House',
      type: 'stay',
    });

    const first = await request(app).post('/api/messages')
      .set('Authorization', `Bearer ${guestToken}`)
      .send({ recipient_id: host.id, listing_id: stayListingId, body: 'Is breakfast included?' });
    expect(first.status).toBe(201);

    const hostInbox = await request(app).get('/api/messages').set('Authorization', `Bearer ${hostToken}`);
    expect(hostInbox.body[0]).toMatchObject({
      body: 'Is breakfast included?',
      sender_name: 'Stay Guest',
      recipient_name: 'Stay Host',
      listing_title: 'Coastal Guest House',
      listing_type: 'stay',
      listing_id: stayListingId,
    });

    const reply = await request(app).post('/api/messages')
      .set('Authorization', `Bearer ${hostToken}`)
      .send({ recipient_id: guest.id, listing_id: stayListingId, body: 'Yes, breakfast is included.' });
    expect(reply.status).toBe(201);
  });

  it('allows messaging a verified, available service provider with provider context and a reply', async () => {
    const { user: customer, token: customerToken } = await makeAuthedUser({ name: 'Service Customer' });
    const { user: providerUser, token: providerToken } = await makeAuthedUser({
      name: 'Service Provider User',
      role: 'provider',
    });
    const [{ id: providerId }] = await db('service_providers').insert({
      user_id: providerUser.id,
      name: 'Reliable Plumbing Co',
      phone: '0712345678',
      skills: JSON.stringify(['plumbing']),
      verified: true,
      available: true,
    }).returning('id');

    const first = await request(app).post('/api/messages')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ recipient_id: providerUser.id, provider_id: providerId, body: 'Can you fix a leaking tap?' });
    expect(first.status).toBe(201);

    const providerInbox = await request(app).get('/api/messages').set('Authorization', `Bearer ${providerToken}`);
    expect(providerInbox.body[0]).toMatchObject({
      body: 'Can you fix a leaking tap?',
      sender_name: 'Service Customer',
      recipient_name: 'Service Provider User',
      provider_id: providerId,
      provider_name: 'Reliable Plumbing Co',
      listing_id: null,
    });

    const reply = await request(app).post('/api/messages')
      .set('Authorization', `Bearer ${providerToken}`)
      .send({ recipient_id: customer.id, provider_id: providerId, body: 'Yes, I can help.' });
    expect(reply.status).toBe(201);
  });

  it('does not allow starting provider conversations with another user or an unverified provider', async () => {
    const { token: customerToken } = await makeAuthedUser();
    const { user: providerUser } = await makeAuthedUser({ role: 'provider' });
    const { user: unrelatedUser } = await makeAuthedUser();
    const [{ id: providerId }] = await db('service_providers').insert({
      user_id: providerUser.id,
      name: 'Unverified Provider',
      phone: '0712345678',
      verified: false,
      available: true,
    }).returning('id');

    const wrongRecipient = await request(app).post('/api/messages')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ recipient_id: unrelatedUser.id, provider_id: providerId, body: 'Hello' });
    expect(wrongRecipient.status).toBe(403);

    const unverified = await request(app).post('/api/messages')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ recipient_id: providerUser.id, provider_id: providerId, body: 'Hello' });
    expect(unverified.status).toBe(403);
  });

  // A provider who switched their availability off is still listed publicly
  // (marked "Not available") and can still be messaged -- only booking stops.
  it('allows starting a conversation with a verified provider who is not available', async () => {
    const { token: customerToken } = await makeAuthedUser();
    const { user: providerUser } = await makeAuthedUser({ role: 'provider' });
    const [{ id: providerId }] = await db('service_providers').insert({
      user_id: providerUser.id,
      name: 'Unavailable Provider',
      phone: '0712345678',
      verified: true,
      available: false,
    }).returning('id');

    const res = await request(app).post('/api/messages')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ recipient_id: providerUser.id, provider_id: providerId, body: 'Hello, when are you free?' });
    expect(res.status).toBe(201);
  });

  it('requires a live listing to start a new conversation and validates message content', async () => {
    const { token: buyerToken } = await makeAuthedUser();
    const { user: agent } = await makeAuthedUser({ role: 'agent' });
    const listingId = await makeListing(agent.id, { status: 'pending' });

    const inactiveListing = await request(app).post('/api/messages')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ recipient_id: agent.id, listing_id: listingId, body: 'Hello' });
    expect(inactiveListing.status).toBe(403);

    const emptyBody = await request(app).post('/api/messages')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ recipient_id: agent.id, listing_id: listingId, body: '   ' });
    expect(emptyBody.status).toBe(400);

    const longBody = await request(app).post('/api/messages')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ recipient_id: agent.id, listing_id: listingId, body: 'x'.repeat(4001) });
    expect(longBody.status).toBe(400);
  });

  it('only returns a participant’s own messages', async () => {
    const { user: buyer, token: buyerToken } = await makeAuthedUser();
    const { user: agent, token: agentToken } = await makeAuthedUser({ role: 'agent' });
    const { token: otherToken } = await makeAuthedUser();
    const listingId = await makeListing(agent.id);
    await db('messages').insert({
      sender_id: buyer.id, recipient_id: agent.id, listing_id: listingId, body: 'Private question',
    });

    const otherInbox = await request(app).get('/api/messages').set('Authorization', `Bearer ${otherToken}`);
    expect(otherInbox.status).toBe(200);
    expect(otherInbox.body).toEqual([]);

    const buyerInbox = await request(app).get('/api/messages').set('Authorization', `Bearer ${buyerToken}`);
    expect(buyerInbox.body).toHaveLength(1);
  });
});
