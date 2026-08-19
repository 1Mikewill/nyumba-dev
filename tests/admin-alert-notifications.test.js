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

// The route fires the notification without awaiting it (deliberately, so an
// admin's approve-click doesn't wait on N SMTP round trips) -- give the
// fire-and-forget chain a moment to actually run before asserting on it.
async function settleFireAndForget() {
  await new Promise(resolve => setTimeout(resolve, 150));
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

    await settleFireAndForget();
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
    await settleFireAndForget();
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
    await settleFireAndForget();
    expect(sendMail).not.toHaveBeenCalled();
  });
});
