import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

async function makeProviderWithVerification(userId, overrides = {}) {
  const [{ id: providerId }] = await db('service_providers').insert({
    user_id: userId, name: 'Verify Test Provider', phone: '0712345678',
    skills: JSON.stringify(['plumbing']), location: 'Nairobi', verified: false,
  }).returning('id');
  const [{ id: verificationId }] = await db('provider_verifications').insert({
    provider_id: providerId, submitted_by: userId, document_type: 'id_document',
    filename: 'id.pdf', file_path: 'data/uploads/provider-verifications/x/id.pdf', status: 'pending',
    ...overrides,
  }).returning('id');
  return { providerId, verificationId };
}

describe('provider verification approval -- transactional consistency', () => {
  it('approving the second of the two documents flips service_providers.verified in the same step', async () => {
    const provider = await makeAuthedUser({ role: 'provider' });
    const { providerId, verificationId } = await makeProviderWithVerification(provider.user.id);
    await db('provider_verifications').insert({
      provider_id: providerId, submitted_by: provider.user.id, document_type: 'business_permit', slot: 'trade',
      filename: 'permit.pdf', file_path: 'data/uploads/identity/providers/x/permit.pdf', status: 'verified',
    });
    const admin = await makeAuthedUser({ role: 'admin' });

    const res = await request(app).patch(`/api/admin/provider-verifications/${verificationId}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'verified' });
    expect(res.status).toBe(200);

    const verification = await db('provider_verifications').where({ id: verificationId }).first();
    const sp = await db('service_providers').where({ id: providerId }).first();
    expect(verification.status).toBe('verified');
    expect(verification.reviewed_by).toBe(admin.user.id);
    expect(verification.reviewed_at).not.toBeNull();
    expect(sp.verified).toBe(true);
  });

  it('approving only the ID leaves the provider unverified until the trade document is verified too', async () => {
    const provider = await makeAuthedUser({ role: 'provider' });
    const { providerId, verificationId } = await makeProviderWithVerification(provider.user.id);
    const admin = await makeAuthedUser({ role: 'admin' });
    const res = await request(app).patch(`/api/admin/provider-verifications/${verificationId}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'verified' });
    expect(res.status).toBe(200);
    expect((await db('service_providers').where({ id: providerId }).first()).verified).toBe(false);
  });

  it('rejecting records the reason and flips service_providers.verified back to false', async () => {
    const provider = await makeAuthedUser({ role: 'provider' });
    const { providerId, verificationId } = await makeProviderWithVerification(provider.user.id);
    await db('service_providers').where({ id: providerId }).update({ verified: true }); // simulate a previously-verified provider

    const admin = await makeAuthedUser({ role: 'admin' });
    const res = await request(app).patch(`/api/admin/provider-verifications/${verificationId}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'rejected', rejection_reason: 'Document illegible' });
    expect(res.status).toBe(200);

    const verification = await db('provider_verifications').where({ id: verificationId }).first();
    const sp = await db('service_providers').where({ id: providerId }).first();
    expect(verification.status).toBe('rejected');
    expect(verification.rejection_reason).toBe('Document illegible');
    expect(sp.verified).toBe(false);
  });

  it('rejects an invalid status value without changing either table', async () => {
    const provider = await makeAuthedUser({ role: 'provider' });
    const { providerId, verificationId } = await makeProviderWithVerification(provider.user.id);
    const admin = await makeAuthedUser({ role: 'admin' });

    const res = await request(app).patch(`/api/admin/provider-verifications/${verificationId}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'not-a-real-status' });
    expect(res.status).toBe(400);

    const verification = await db('provider_verifications').where({ id: verificationId }).first();
    const sp = await db('service_providers').where({ id: providerId }).first();
    expect(verification.status).toBe('pending');
    expect(sp.verified).toBe(false);
  });

  it('a non-admin cannot approve a provider verification', async () => {
    const provider = await makeAuthedUser({ role: 'provider' });
    const { verificationId } = await makeProviderWithVerification(provider.user.id);
    const res = await request(app).patch(`/api/admin/provider-verifications/${verificationId}/status`)
      .set('Authorization', `Bearer ${provider.token}`).send({ status: 'verified' });
    expect(res.status).toBe(403);
  });
});
