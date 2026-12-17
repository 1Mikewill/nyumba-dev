import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const PDF = Buffer.from('%PDF-1.4 test');

async function makeProvider(userId) {
  const [{ id }] = await db('service_providers').insert({
    user_id: userId, name: 'Doc Test Provider', phone: '0712345678',
    skills: JSON.stringify(['plumbing']), location: 'Nakuru', verified: false,
  }).returning('id');
  return id;
}

function upload(providerId, token, fields, files = [['files', PDF, 'doc.pdf']]) {
  let req = request(app).post(`/api/services/market/providers/${providerId}/verification`).set('Authorization', `Bearer ${token}`);
  for (const [k, v] of Object.entries(fields)) req = req.field(k, v);
  for (const [field, buf, name] of files) req = req.attach(field, buf, name);
  return req;
}

describe('service provider ID plus trade permit or accredited certificate', () => {
  it('keeps the ID and the trade document as two separate submissions', async () => {
    const { user, token } = await makeAuthedUser({ role: 'provider' });
    const providerId = await makeProvider(user.id);
    expect((await upload(providerId, token, { document_type: 'id_document' }, [['files', PNG, 'front.png'], ['files', PNG, 'back.png']])).status).toBe(201);
    expect((await upload(providerId, token, { document_type: 'business_permit' })).status).toBe(201);

    const res = await request(app).get(`/api/services/market/providers/${providerId}/verification`).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.identity.files).toHaveLength(2);
    expect(res.body.identity.files[0]).not.toHaveProperty('file_path');
    expect(res.body.trade.document_type).toBe('business_permit');
    expect(res.body.complete).toBe(false);
  });

  it('accepts a certificate in place of the permit, but only with the issuing institution', async () => {
    const { user, token } = await makeAuthedUser({ role: 'provider' });
    const providerId = await makeProvider(user.id);
    const noIssuer = await upload(providerId, token, { document_type: 'certification' });
    expect(noIssuer.status).toBe(400);
    expect(noIssuer.body.error).toMatch(/institution/);

    await upload(providerId, token, { document_type: 'business_permit' });
    const cert = await upload(providerId, token, { document_type: 'certification', issuer: 'Kenya Power Training School' });
    expect(cert.status).toBe(201);
    const rows = await db('provider_verifications').where({ provider_id: providerId });
    expect(rows).toHaveLength(1); // the certificate replaced the permit in the trade slot
    expect(rows[0].slot).toBe('trade');
    expect(rows[0].issuer).toBe('Kenya Power Training School');
  });

  it('refuses files that are not images or PDFs, and a missing document type', async () => {
    const { user, token } = await makeAuthedUser({ role: 'provider' });
    const providerId = await makeProvider(user.id);
    const bad = await upload(providerId, token, { document_type: 'id_document' }, [['files', Buffer.from('MZ not a document'), 'id.pdf']]);
    expect(bad.status).toBe(400);
    const noType = await upload(providerId, token, {});
    expect(noType.status).toBe(400);
    expect(await db('provider_verifications').where({ provider_id: providerId })).toHaveLength(0);
  });

  it('verifies the provider only once both documents are verified, and a rejection undoes it', async () => {
    const { user, token } = await makeAuthedUser({ role: 'provider' });
    const admin = await makeAuthedUser({ role: 'admin' });
    const providerId = await makeProvider(user.id);
    await upload(providerId, token, { document_type: 'id_document' });
    await upload(providerId, token, { document_type: 'certification', issuer: 'NITA' });
    const rows = await db('provider_verifications').where({ provider_id: providerId });
    const id = rows.find(r => r.slot === 'identity').id;
    const trade = rows.find(r => r.slot === 'trade').id;
    const setStatus = (rowId, status, rejection_reason) => request(app).patch(`/api/admin/provider-verifications/${rowId}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status, rejection_reason });

    expect((await setStatus(id, 'verified')).status).toBe(200);
    expect((await db('service_providers').where({ id: providerId }).first()).verified).toBe(false);
    expect((await setStatus(trade, 'verified')).status).toBe(200);
    expect((await db('service_providers').where({ id: providerId }).first()).verified).toBe(true);
    expect((await setStatus(trade, 'rejected', 'Certificate is for a different trade')).status).toBe(200);
    expect((await db('service_providers').where({ id: providerId }).first()).verified).toBe(false);

    const log = await db('admin_audit_log').where({ admin_id: admin.user.id });
    expect(log.length).toBeGreaterThanOrEqual(3);
  });

  it('keeps a provider\'s services off live until both documents are verified', async () => {
    const { user, token } = await makeAuthedUser({ role: 'provider' });
    const admin = await makeAuthedUser({ role: 'admin' });
    const providerId = await makeProvider(user.id);
    const [{ id: itemId }] = await db('provider_services').insert({ provider_id: providerId, name: 'Pipe repair', price: 1500, status: 'pending' }).returning('id');
    const approve = () => request(app).patch(`/api/admin/service-items/${itemId}/status`).set('Authorization', `Bearer ${admin.token}`).send({ status: 'live' });
    const viaEdit = () => request(app).put(`/api/services/market/providers/${providerId}/items/${itemId}`).set('Authorization', `Bearer ${admin.token}`).send({ status: 'live' });

    expect((await approve()).status).toBe(409);
    expect((await viaEdit()).status).toBe(409);

    await upload(providerId, token, { document_type: 'id_document' });
    await upload(providerId, token, { document_type: 'business_permit' });
    await db('provider_verifications').where({ provider_id: providerId }).update({ status: 'verified' });
    expect((await approve()).status).toBe(200);
    expect((await db('provider_services').where({ id: itemId }).first()).status).toBe('live');
  });

  it('stores files privately: only the owner and admins can open them', async () => {
    const { user, token } = await makeAuthedUser({ role: 'provider' });
    const other = await makeAuthedUser({ role: 'provider' });
    const admin = await makeAuthedUser({ role: 'admin' });
    const providerId = await makeProvider(user.id);
    await upload(providerId, token, { document_type: 'id_document' }, [['files', PNG, 'front.png']]);
    const row = await db('provider_verifications').where({ provider_id: providerId }).first();
    const stored = JSON.parse(row.files)[0];
    expect(stored.file_path.startsWith('data/uploads/identity/providers/')).toBe(true);
    expect(fs.existsSync(path.resolve(stored.file_path))).toBe(true);

    const own = await request(app).get(`/api/services/market/providers/${providerId}/verification/${row.id}/files/0`).set('Authorization', `Bearer ${token}`);
    expect(own.status).toBe(200);
    expect(own.headers['cache-control']).toMatch(/private/);
    const stranger = await request(app).get(`/api/services/market/providers/${providerId}/verification/${row.id}/files/0`).set('Authorization', `Bearer ${other.token}`);
    expect(stranger.status).toBe(404);
    const byAdmin = await request(app).get(`/api/admin/provider-verifications/${row.id}/files/0`).set('Authorization', `Bearer ${admin.token}`);
    expect(byAdmin.status).toBe(200);
    const byProviderOnAdminRoute = await request(app).get(`/api/admin/provider-verifications/${row.id}/files/0`).set('Authorization', `Bearer ${token}`);
    expect(byProviderOnAdminRoute.status).toBe(403);
  });

  it('still opens a document uploaded before the two-document change', async () => {
    const { user } = await makeAuthedUser({ role: 'provider' });
    const admin = await makeAuthedUser({ role: 'admin' });
    const providerId = await makeProvider(user.id);
    const dir = path.resolve('data/uploads/provider-verifications', String(providerId));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'legacy.pdf'), PDF);
    const [{ id }] = await db('provider_verifications').insert({
      provider_id: providerId, submitted_by: user.id, document_type: 'id_document',
      filename: 'legacy.pdf', file_path: `data/uploads/provider-verifications/${providerId}/legacy.pdf`, status: 'pending',
    }).returning('id');

    const list = await request(app).get('/api/admin/provider-verifications?status=pending').set('Authorization', `Bearer ${admin.token}`);
    const row = list.body.data.find(r => r.id === id);
    expect(row.slot).toBe('identity');
    expect(row.files).toHaveLength(1);
    const file = await request(app).get(`/api/admin/provider-verifications/${id}/files/0`).set('Authorization', `Bearer ${admin.token}`);
    expect(file.status).toBe(200);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
