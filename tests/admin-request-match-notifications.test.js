import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';

// WI-13 -- notifyMatchingRequests (server/routes/admin/listings.js) has run
// in production this whole time with zero test coverage: the only test file
// touching this code area (tests/admin-alert-notifications.test.js) tested
// its retired sibling, notifyMatchingAlerts, never this one. That file is
// now deleted (its subject no longer exists) and replaced by this one,
// mirroring its thoroughness against `requests` instead of `alerts`.
vi.mock('../server/mailer.js', () => ({
  sendMail: vi.fn(async () => ({ sent: true })),
}));

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');
const { sendMail } = await import('../server/mailer.js');

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); sendMail.mockClear(); });

// Same reasoning as the deleted alerts test file: the route fires matching
// without awaiting it, so these poll for the real effect instead of a fixed
// sleep, which was the original file's own documented fix for a real
// intermittent failure under load.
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
    slug: 'request-match-test-' + Date.now() + Math.random(), title: 'Request Match Test Listing',
    type: 'buy', county: 'Nairobi', town: 'Kilimani', price: 10000000, bedrooms: 3,
    agent_id: agent.user.id, status: 'pending', ...overrides,
  }).returning('id');
  return id;
}

async function makeRequest(userId, overrides = {}) {
  await db('requests').insert({
    user_id: userId, req_type: 'buy', contact_name: 'Test Requester', contact_phone: '0700555000',
    status: 'open', ...overrides,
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
    expect(call.text).toContain('Request Match Test Listing');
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

  it('does not notify a request scoped to a different county, but does for an all-Kenya request', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const wrongCounty = await makeAuthedUser({ role: 'buyer' });
    const anyCounty = await makeAuthedUser({ role: 'buyer' });
    await makeRequest(wrongCounty.user.id, { location: 'Mombasa' });
    await makeRequest(anyCounty.user.id, { location: null }); // "All Kenya"
    const listingId = await makeAgentAndPendingListing({ county: 'Nairobi' });

    await request(app).patch(`/api/admin/listings/${listingId}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'live' });
    await waitFor(emailWasSent);
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(sendMail.mock.calls[0][0].to).toBe(anyCounty.user.email);
  });

  it('does not re-notify when an already-live listing is re-saved as live', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const buyer = await makeAuthedUser({ role: 'buyer' });
    await makeRequest(buyer.user.id);
    const listingId = await makeAgentAndPendingListing({ status: 'live' }); // already live

    await request(app).patch(`/api/admin/listings/${listingId}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'live' });
    await settleFireAndForget();
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('never fires the old alerts-matching path, even with a matching alert row still on file', async () => {
    // Confirms the actual fix: an old alert row left in the (now-unused)
    // alerts table must never generate a notification, lead, or email again.
    const admin = await makeAuthedUser({ role: 'admin' });
    const buyer = await makeAuthedUser({ role: 'buyer' });
    await db('alerts').insert({
      user_id: buyer.user.id, name: 'Old Alert', transaction_type: 'buy',
      active: true, paused: false, notify_via: JSON.stringify(['email']),
    });
    const listingId = await makeAgentAndPendingListing();

    await request(app).patch(`/api/admin/listings/${listingId}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'live' });
    await settleFireAndForget();
    expect(sendMail).not.toHaveBeenCalled();
    expect(await db('notifications').where({ user_id: buyer.user.id, type: 'alert_match' }).first()).toBeFalsy();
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
    expect(Number(lead.budget_min)).toBe(5000000);
    expect(Number(lead.budget_max)).toBe(15000000);
  });

  it('does not create a lead when the buyer has no phone on file', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const agent = await makeAuthedUser({ role: 'agent' });
    const buyer = await makeAuthedUser({ role: 'buyer' });
    await db('users').where({ id: buyer.user.id }).update({ phone: null });
    await makeRequest(buyer.user.id);
    const listingId = await makeAgentAndPendingListing({ agent_id: agent.user.id });

    await request(app).patch(`/api/admin/listings/${listingId}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'live' });
    await waitFor(emailWasSent);

    const lead = await db('leads').where({ agent_id: agent.user.id }).first();
    expect(lead).toBeFalsy();
  });

  it('does not create a self-lead when an agent has a request matching their own listing', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const agent = await makeAuthedUser({ role: 'agent', phone: '0733000222' });
    await makeRequest(agent.user.id);
    const listingId = await makeAgentAndPendingListing({ agent_id: agent.user.id });

    await request(app).patch(`/api/admin/listings/${listingId}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'live' });
    await waitFor(emailWasSent);

    const lead = await db('leads').where({ agent_id: agent.user.id }).first();
    expect(lead).toBeFalsy();
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it('reuses an existing open lead instead of creating a duplicate', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const agent = await makeAuthedUser({ role: 'agent' });
    const buyer = await makeAuthedUser({ role: 'buyer', phone: '0744000333' });
    await db('leads').insert({
      agent_id: agent.user.id, name: buyer.user.name, phone: '0744000333', email: buyer.user.email,
      source: 'enquiry', stage: 'qualified', archived: false,
    });
    await makeRequest(buyer.user.id);
    const listingId = await makeAgentAndPendingListing({ agent_id: agent.user.id });

    await request(app).patch(`/api/admin/listings/${listingId}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'live' });
    await waitFor(emailWasSent);

    const leads = await db('leads').where({ agent_id: agent.user.id, phone: '0744000333' });
    expect(leads.length).toBe(1);
    expect(leads[0].stage).toBe('qualified');
  });
});
