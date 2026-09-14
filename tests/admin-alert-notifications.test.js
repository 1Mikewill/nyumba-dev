import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';

// Mock the mailer so no real SMTP call ever fires -- these tests are about
// the app's own alert-matching logic, not a real mail provider.
vi.mock('../server/mailer.js', () => ({
  sendMail: vi.fn(async () => ({ sent: true })),
}));

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');
const { sendMail } = await import('../server/mailer.js');

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); sendMail.mockClear(); });

// The route fires alert-matching without awaiting it (deliberately -- see
// server/routes/admin/listings.js: an admin's approve-click must not block on
// N SMTP round trips), so these tests have to wait for background work.
//
// waitFor polls for the thing to actually happen instead of guessing how long
// it takes. The previous fixed 150ms sleep was load-sensitive and produced
// real intermittent failures in full-suite runs while passing in isolation --
// it assumed the work finishes in 150ms, which stops being true under load.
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

// Only for asserting something did NOT happen where no matching alert exists,
// so there is no event to wait on at all. Worth being precise about what this
// can and cannot do: asserting too early yields a false PASS, never a false
// failure -- so unlike the positive assertions, these can't flake the suite.
// Every negative assertion that CAN be anchored to a real signal uses waitFor
// on that signal instead (see the opted-out-of-email case below, which waits
// for the in-app notification the same run always writes).
async function settleFireAndForget() {
  await new Promise(resolve => setTimeout(resolve, 300));
}

async function makeAgentAndPendingListing(overrides = {}) {
  const agent = await makeAuthedUser({ role: 'agent' });
  const [{ id }] = await db('listings').insert({
    slug: 'alert-test-' + Date.now() + Math.random(), title: 'Alert Test Listing',
    type: 'buy', county: 'Nairobi', town: 'Kilimani', price: 10000000, bedrooms: 3,
    agent_id: agent.user.id, status: 'pending', ...overrides,
  }).returning('id');
  return id;
}

async function makeAlert(userId, overrides = {}) {
  await db('alerts').insert({
    user_id: userId, name: 'Test Alert', transaction_type: 'buy',
    active: true, paused: false, notify_via: JSON.stringify(['email']), ...overrides,
  });
}

describe('alert-match email notifications', () => {
  it('emails the user when an approved listing matches their active alert', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const buyer = await makeAuthedUser({ role: 'buyer' });
    await makeAlert(buyer.user.id, { location: 'Nairobi', min_price: 5000000, max_price: 15000000, min_bedrooms: 2 });
    const listingId = await makeAgentAndPendingListing();

    const res = await request(app).patch(`/api/admin/listings/${listingId}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'live' });
    expect(res.status).toBe(200);

    await waitFor(emailWasSent);
    expect(sendMail).toHaveBeenCalledTimes(1);
    const call = sendMail.mock.calls[0][0];
    expect(call.to).toBe(buyer.user.email);
    expect(call.subject).toContain('Test Alert');
    expect(call.text).toContain('Alert Test Listing');
  });

  it('does not notify a paused alert', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const buyer = await makeAuthedUser({ role: 'buyer' });
    await makeAlert(buyer.user.id, { paused: true });
    const listingId = await makeAgentAndPendingListing();

    await request(app).patch(`/api/admin/listings/${listingId}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'live' });
    await settleFireAndForget();
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('does not notify when the listing price is outside the alert range', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const buyer = await makeAuthedUser({ role: 'buyer' });
    await makeAlert(buyer.user.id, { max_price: 1000000 }); // listing is 10,000,000
    const listingId = await makeAgentAndPendingListing();

    await request(app).patch(`/api/admin/listings/${listingId}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'live' });
    await settleFireAndForget();
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('does not notify when the transaction type differs', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const buyer = await makeAuthedUser({ role: 'buyer' });
    await makeAlert(buyer.user.id, { transaction_type: 'rent' });
    const listingId = await makeAgentAndPendingListing({ type: 'buy' });

    await request(app).patch(`/api/admin/listings/${listingId}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'live' });
    await settleFireAndForget();
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('does not notify when the alert is scoped to a different county, but does for an all-Kenya alert', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const wrongCounty = await makeAuthedUser({ role: 'buyer' });
    const anyCounty = await makeAuthedUser({ role: 'buyer' });
    await makeAlert(wrongCounty.user.id, { location: 'Mombasa' });
    await makeAlert(anyCounty.user.id, { location: null }); // "All Kenya"
    const listingId = await makeAgentAndPendingListing({ county: 'Nairobi' });

    await request(app).patch(`/api/admin/listings/${listingId}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'live' });
    // The wrong-county alert is excluded by the SQL query itself, so it is
    // never processed -- waiting for the one legitimate email is sufficient
    // and cannot race against a second, later send.
    await waitFor(emailWasSent);
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(sendMail.mock.calls[0][0].to).toBe(anyCounty.user.email);
  });

  it('does not re-notify when an already-live listing is re-saved as live', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const buyer = await makeAuthedUser({ role: 'buyer' });
    await makeAlert(buyer.user.id);
    const listingId = await makeAgentAndPendingListing({ status: 'live' }); // already live

    await request(app).patch(`/api/admin/listings/${listingId}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'live' });
    await settleFireAndForget();
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('does not email when the alert opted out of the email channel', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const buyer = await makeAuthedUser({ role: 'buyer' });
    await makeAlert(buyer.user.id, { notify_via: JSON.stringify(['sms']) });
    const listingId = await makeAgentAndPendingListing();

    await request(app).patch(`/api/admin/listings/${listingId}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'live' });
    // This alert DOES match -- the in-app notification is still written, only
    // the email is skipped. Waiting for that notification anchors the negative
    // assertion to a real signal, so it proves the email was skipped rather
    // than merely that we looked before the work had run.
    await waitFor(() => db('notifications').where({ user_id: buyer.user.id, type: 'alert_match' }).first());
    expect(sendMail).not.toHaveBeenCalled();
  });
});

describe('alert-match lead generation', () => {
  it('creates a real Pipeline lead for the agent when an approved listing matches an active alert', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const agent = await makeAuthedUser({ role: 'agent' });
    const buyer = await makeAuthedUser({ role: 'buyer', phone: '0722000111' });
    await makeAlert(buyer.user.id, { name: 'Lead Test Alert', location: 'Nairobi', min_price: 5000000, max_price: 15000000, min_bedrooms: 2 });
    const [{ id: listingId }] = await db('listings').insert({
      slug: 'lead-alert-test-' + Date.now(), title: 'Lead Alert Listing',
      type: 'buy', property_type: 'Apartment', county: 'Nairobi', town: 'Kilimani',
      price: 10000000, bedrooms: 3, agent_id: agent.user.id, status: 'pending',
    }).returning('id');

    const res = await request(app).patch(`/api/admin/listings/${listingId}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'live' });
    expect(res.status).toBe(200);

    const lead = await waitFor(() => db('leads').where({ agent_id: agent.user.id, phone: '0722000111' }).first());
    expect(lead).toBeTruthy();
    expect(lead.source).toBe('alert');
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
    // makeAuthedUser's own `phone: overrides.phone || '0700000000'` default
    // means there's no way to ask it for a phone-less user directly -- force
    // it null afterward instead.
    await db('users').where({ id: buyer.user.id }).update({ phone: null });
    await makeAlert(buyer.user.id);
    const listingId = await makeAgentAndPendingListing({ agent_id: agent.user.id });

    await request(app).patch(`/api/admin/listings/${listingId}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'live' });
    // The alert still matches, so the email fires -- use it as the signal that
    // the background run finished, then assert no lead came out of it.
    await waitFor(emailWasSent);

    const lead = await db('leads').where({ agent_id: agent.user.id }).first();
    expect(lead).toBeFalsy();
  });

  it('does not create a self-lead when an agent has an alert matching their own listing', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const agent = await makeAuthedUser({ role: 'agent', phone: '0733000222' });
    await makeAlert(agent.user.id);
    const listingId = await makeAgentAndPendingListing({ agent_id: agent.user.id });

    await request(app).patch(`/api/admin/listings/${listingId}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'live' });
    await waitFor(emailWasSent);

    const lead = await db('leads').where({ agent_id: agent.user.id }).first();
    expect(lead).toBeFalsy();
    // The buyer-side notification still fires even for a self-match --
    // only lead creation has the self-lead guard.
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
    await makeAlert(buyer.user.id);
    const listingId = await makeAgentAndPendingListing({ agent_id: agent.user.id });

    await request(app).patch(`/api/admin/listings/${listingId}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'live' });
    // A lead already exists here, so "a lead exists" proves nothing -- wait on
    // the email instead as the signal that the matching run has finished.
    await waitFor(emailWasSent);

    const leads = await db('leads').where({ agent_id: agent.user.id, phone: '0744000333' });
    expect(leads.length).toBe(1);
    expect(leads[0].stage).toBe('qualified'); // untouched, not reset back to new_inquiry
  });
});
