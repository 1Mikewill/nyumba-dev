import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

async function makeProvider(userId, overrides = {}) {
  const [{ id }] = await db('service_providers').insert({
    user_id: userId, name: 'Test Provider', phone: '0712345678',
    skills: JSON.stringify(['plumbing']), location: 'Nairobi', verified: false, ...overrides,
  }).returning('id');
  return id;
}

describe('provider verification -- submission and admin review access', () => {
  it('lets the owning provider submit a verification document', async () => {
    const { user, token } = await makeAuthedUser({ role: 'provider' });
    const providerId = await makeProvider(user.id);
    const res = await request(app).post(`/api/services/market/providers/${providerId}/verification`)
      .set('Authorization', `Bearer ${token}`)
      .field('document_type', 'id_document')
      .attach('files', Buffer.from('%PDF-fake-content'), 'id.pdf');
    expect(res.status).toBe(201);
    const row = await db('provider_verifications').where({ provider_id: providerId }).first();
    expect(row.status).toBe('pending');
    expect(row.submitted_by).toBe(user.id);
  });

  it('blocks a different user from submitting a verification document for someone else\'s provider profile', async () => {
    const owner = await makeAuthedUser({ role: 'provider' });
    const attacker = await makeAuthedUser({ role: 'provider' });
    const providerId = await makeProvider(owner.user.id);
    const res = await request(app).post(`/api/services/market/providers/${providerId}/verification`)
      .set('Authorization', `Bearer ${attacker.token}`)
      .field('document_type', 'id_document')
      .attach('files', Buffer.from('%PDF-fake-content'), 'id.pdf');
    expect(res.status).toBe(403);
  });

  it('blocks a different user from reading someone else\'s verification status', async () => {
    const owner = await makeAuthedUser({ role: 'provider' });
    const attacker = await makeAuthedUser({ role: 'provider' });
    const providerId = await makeProvider(owner.user.id);
    await request(app).post(`/api/services/market/providers/${providerId}/verification`)
      .set('Authorization', `Bearer ${owner.token}`)
      .field('document_type', 'id_document')
      .attach('files', Buffer.from('%PDF-fake-content'), 'id.pdf');
    const res = await request(app).get(`/api/services/market/providers/${providerId}/verification`)
      .set('Authorization', `Bearer ${attacker.token}`);
    expect(res.status).toBe(403);
  });

  it('resubmitting replaces the existing submission and resets it to pending', async () => {
    const { user, token } = await makeAuthedUser({ role: 'provider' });
    const providerId = await makeProvider(user.id);
    const first = await request(app).post(`/api/services/market/providers/${providerId}/verification`)
      .set('Authorization', `Bearer ${token}`)
      .field('document_type', 'id_document')
      .attach('files', Buffer.from('%PDF-fake-content-1'), 'first.pdf');
    expect(first.status).toBe(201);
    const firstRow = await db('provider_verifications').where({ provider_id: providerId }).first();
    await db('provider_verifications').where({ id: firstRow.id }).update({ status: 'rejected', rejection_reason: 'bad scan' });

    const second = await request(app).post(`/api/services/market/providers/${providerId}/verification`)
      .set('Authorization', `Bearer ${token}`)
      .field('document_type', 'id_document')
      .attach('files', Buffer.from('%PDF-fake-content-2'), 'second.pdf');
    expect(second.status).toBe(201);

    const rows = await db('provider_verifications').where({ provider_id: providerId });
    expect(rows.length).toBe(1); // replaced, not appended (same slot)
    expect(rows[0].filename).toBe('second.pdf');
    expect(rows[0].status).toBe('pending'); // reset
    expect(rows[0].rejection_reason).toBeNull();
  });

  // Regression check for a real bug found in server/routes/landlord.js's
  // equivalent document-download route: filtering the file query by the
  // caller's own id means an admin can never open a document submitted by
  // someone else. The admin route here deliberately has no such filter.
  it('lets an admin download a document submitted by a DIFFERENT user', async () => {
    const { user, token } = await makeAuthedUser({ role: 'provider' });
    const admin = await makeAuthedUser({ role: 'admin' });
    const providerId = await makeProvider(user.id);
    const upload = await request(app).post(`/api/services/market/providers/${providerId}/verification`)
      .set('Authorization', `Bearer ${token}`)
      .field('document_type', 'id_document')
      .attach('files', Buffer.from('%PDF-fake-content'), 'id.pdf');
    expect(upload.status).toBe(201);
    const row = await db('provider_verifications').where({ provider_id: providerId }).first();

    const res = await request(app).get(`/api/admin/provider-verifications/${row.id}/file`)
      .set('Authorization', `Bearer ${admin.token}`);
    expect(res.status).toBe(200);
  });

  it('an admin may also submit a verification document on a provider\'s behalf', async () => {
    const { user } = await makeAuthedUser({ role: 'provider' });
    const admin = await makeAuthedUser({ role: 'admin' });
    const providerId = await makeProvider(user.id);
    const res = await request(app).post(`/api/services/market/providers/${providerId}/verification`)
      .set('Authorization', `Bearer ${admin.token}`)
      .field('document_type', 'id_document')
      .attach('files', Buffer.from('%PDF-fake-content'), 'id.pdf');
    expect(res.status).toBe(201);
  });
});
