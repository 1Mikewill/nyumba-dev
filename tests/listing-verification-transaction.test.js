import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

async function makeListingWithVerification(agentId, overrides = {}) {
  const [{ id: listingId }] = await db('listings').insert({
    slug: 'verify-test-' + Date.now() + Math.random(), title: 'Verify Test Listing',
    type: 'buy', county: 'Nairobi', town: 'Kilimani', price: 10000000,
    agent_id: agentId, status: 'live', verified: false, verification_tier: 'pending',
  }).returning('id');
  const [{ id: verificationId }] = await db('listing_verifications').insert({
    listing_id: listingId, submitted_by: agentId, document_type: 'title_deed',
    filename: 'deed.pdf', file_path: 'data/uploads/verifications/x/deed.pdf', status: 'pending',
    ...overrides,
  }).returning('id');
  return { listingId, verificationId };
}

describe('listing ownership-verification approval -- transactional consistency', () => {
  it('approving flips listing_verifications.status AND listings.verified/verification_tier together', async () => {
    const agent = await makeAuthedUser({ role: 'agent' });
    const { listingId, verificationId } = await makeListingWithVerification(agent.user.id);
    const admin = await makeAuthedUser({ role: 'admin' });

    const res = await request(app).patch(`/api/admin/listing-verifications/${verificationId}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'verified' });
    expect(res.status).toBe(200);

    const verification = await db('listing_verifications').where({ id: verificationId }).first();
    const listing = await db('listings').where({ id: listingId }).first();
    expect(verification.status).toBe('verified');
    expect(verification.reviewed_by).toBe(admin.user.id);
    expect(verification.reviewed_at).not.toBeNull();
    expect(listing.verified).toBe(true);
    expect(listing.verification_tier).toBe('verified');
  });

  it('rejecting records the reason and flips listing.verified back to false', async () => {
    const agent = await makeAuthedUser({ role: 'agent' });
    const { listingId, verificationId } = await makeListingWithVerification(agent.user.id);
    await db('listings').where({ id: listingId }).update({ verified: true, verification_tier: 'verified' }); // simulate a previously-verified listing

    const admin = await makeAuthedUser({ role: 'admin' });
    const res = await request(app).patch(`/api/admin/listing-verifications/${verificationId}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'rejected', rejection_reason: 'Document illegible' });
    expect(res.status).toBe(200);

    const verification = await db('listing_verifications').where({ id: verificationId }).first();
    const listing = await db('listings').where({ id: listingId }).first();
    expect(verification.status).toBe('rejected');
    expect(verification.rejection_reason).toBe('Document illegible');
    expect(listing.verified).toBe(false);
    expect(listing.verification_tier).toBe('rejected');
  });

  it('rejects an invalid status value without changing either table', async () => {
    const agent = await makeAuthedUser({ role: 'agent' });
    const { listingId, verificationId } = await makeListingWithVerification(agent.user.id);
    const admin = await makeAuthedUser({ role: 'admin' });

    const res = await request(app).patch(`/api/admin/listing-verifications/${verificationId}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'not-a-real-status' });
    expect(res.status).toBe(400);

    const verification = await db('listing_verifications').where({ id: verificationId }).first();
    const listing = await db('listings').where({ id: listingId }).first();
    expect(verification.status).toBe('pending');
    expect(listing.verification_tier).toBe('pending');
  });

  it('a non-admin cannot approve a verification', async () => {
    const agent = await makeAuthedUser({ role: 'agent' });
    const { verificationId } = await makeListingWithVerification(agent.user.id);
    const res = await request(app).patch(`/api/admin/listing-verifications/${verificationId}/status`)
      .set('Authorization', `Bearer ${agent.token}`).send({ status: 'verified' });
    expect(res.status).toBe(403);
  });
});
