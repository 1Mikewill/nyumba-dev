import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';

// Mock the mailer so no real SMTP call ever fires -- these tests are about
// the app's own request-matching logic, not a real mail provider. Same
// pattern as admin-alert-notifications.test.js, which this file mirrors.
vi.mock('../server/mailer.js', () => ({
  sendMail: vi.fn(async () => ({ sent: true })),
}));

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');
const { sendMail } = await import('../server/mailer.js');

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); sendMail.mockClear(); });

async function waitFor(check, { timeoutMs = 5000, intervalMs = 25 } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const result = await check();
    if (result) return result;
    if (Date.now() > deadline) throw new Error(`waitFor: condition not met within ${timeoutMs}ms`);
    await new Promise(resolve => setTimeout(resolve, intervalMs));
  }
}

const emailWasSent = () => sendMail.mock.calls.length >= 1;

async function settleFireAndForget() {
  await new Promise(resolve => setTimeout(resolve, 300));
}

async function makeAgentAndPendingListing(overrides = {}) {
  const agent = await makeAuthedUser({ role: 'agent' });
  const [{ id }] = await db('listings').insert({
    slug: 'request-test-' + Date.now() + Math.random(), title: 'Request Test Listing',
    type: 'buy', county: 'Nairobi', town: 'Kilimani', price: 10000000, bedrooms: 3,
    agent_id: agent.user.id, status: 'pending', ...overrides,
  }).returning('id');
  return id;
}

async function makeRequest(userId, overrides = {}) {
  await db('requests').insert({
    user_id: userId, req_type: 'buy', status: 'open',
    contact_name: 'Test Requester', contact_phone: '0711222333', ...overrides,
  });
}

describe('request-match email notifications', () => {
  it('emails the user when an approved listing matches their open request', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const buyer = await makeAuthedUser({ role: 'buyer' });
    await makeRequest(buyer.user.id, { location: 'Nairobi', budget_min: 5000000, budget_max: 15000000, min_bedrooms: 2 });
    const listingId = await makeAgentAndPendingListing();

    const res = await request(app).patch(`/api/admin/listings/${listingId}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'live' });
    expect(res.status).toBe(200);

    await waitFor(emailWasSent);
    expect(sendMail).toHaveBeenCalledTimes(1);
    const call = sendMail.mock.calls[0][0];
    expect(call.to).toBe(buyer.user.email);
    expect(call.text).toContain('Request Test Listing');
  });

  it('does not notify when the listing price is outside the request budget', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const buyer = await makeAuthedUser({ role: 'buyer' });
    await makeRequest(buyer.user.id, { budget_max: 1000000 }); // listing is 10,000,000
    const listingId = await makeAgentAndPendingListing();

    await request(app).patch(`/api/admin/listings/${listingId}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'live' });
    await settleFireAndForget();
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('does not notify when the transaction type differs', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const buyer = await makeAuthedUser({ role: 'buyer' });
    await makeRequest(buyer.user.id, { req_type: 'rent' });
    const listingId = await makeAgentAndPendingListing({ type: 'buy' });

    await request(app).patch(`/api/admin/listings/${listingId}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'live' });
    await settleFireAndForget();
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('does not notify when the request is scoped to a different county, but does for a countywide-open request', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const wrongCounty = await makeAuthedUser({ role: 'buyer' });
    const anyCounty = await makeAuthedUser({ role: 'buyer' });
    await makeRequest(wrongCounty.user.id, { location: 'Mombasa' });
    await makeRequest(anyCounty.user.id, { location: null });
    const listingId = await makeAgentAndPendingListing({ county: 'Nairobi' });

    await request(app).patch(`/api/admin/listings/${listingId}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'live' });
    await waitFor(emailWasSent);
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(sendMail.mock.calls[0][0].to).toBe(anyCounty.user.email);
  });

  it('does not notify a closed request', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const buyer = await makeAuthedUser({ role: 'buyer' });
    await makeRequest(buyer.user.id, { status: 'closed' });
    const listingId = await makeAgentAndPendingListing();

    await request(app).patch(`/api/admin/listings/${listingId}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'live' });
    await settleFireAndForget();
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('does not re-notify when an already-live listing is re-saved as live', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const buyer = await makeAuthedUser({ role: 'buyer' });
    await makeRequest(buyer.user.id);
    const listingId = await makeAgentAndPendingListing({ status: 'live' });

    await request(app).patch(`/api/admin/listings/${listingId}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'live' });
    await settleFireAndForget();
    expect(sendMail).not.toHaveBeenCalled();
  });
});

describe('request-match lead generation', () => {
  it('creates a real Pipeline lead for the agent when an approved listing matches an open request', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const agent = await makeAuthedUser({ role: 'agent' });
    const buyer = await makeAuthedUser({ role: 'buyer', phone: '0722000111' });
    await makeRequest(buyer.user.id, { location: 'Nairobi', budget_min: 5000000, budget_max: 15000000, min_bedrooms: 2 });
    const [{ id: listingId }] = await db('listings').insert({
      slug: 'lead-request-test-' + Date.now(), title: 'Lead Request Listing',
      type: 'buy', property_type: 'Apartment', county: 'Nairobi', town: 'Kilimani',
      price: 10000000, bedrooms: 3, agent_id: agent.user.id, status: 'pending',
    }).returning('id');

    const res = await request(app).patch(`/api/admin/listings/${listingId}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'live' });
    expect(res.status).toBe(200);

    const lead = await waitFor(() => db('leads').where({ agent_id: agent.user.id, phone: '0722000111' }).first());
    expect(lead).toBeTruthy();
    expect(lead.source).toBe('request');
    expect(lead.stage).toBe('new_inquiry');
    expect(lead.matched_listing_id).toBe(listingId);
    expect(lead.preferred_location).toBe('Nairobi');
  });

  it('does not create a self-lead when an agent has an open request matching their own listing', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const agent = await makeAuthedUser({ role: 'agent', phone: '0733000222' });
    await makeRequest(agent.user.id);
    const listingId = await makeAgentAndPendingListing({ agent_id: agent.user.id });

    await request(app).patch(`/api/admin/listings/${listingId}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'live' });
    await waitFor(emailWasSent);

    const lead = await db('leads').where({ agent_id: agent.user.id }).first();
    expect(lead).toBeFalsy();
  });
});
