import fs from 'fs';
import path from 'path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { IDENTITY_UPLOAD_DIR } from '../server/identityDocs.js';

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });
afterAll(() => { fs.rmSync(path.join(IDENTITY_UPLOAD_DIR, 'agents'), { recursive: true, force: true }); });

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const PDF = Buffer.from('%PDF-1.4\n% test passport scan\n');
const listingBody = { title: 'Kilimani 2BR', type: 'rent', county: 'Nairobi', town: 'Kilimani', price: 75000 };

const as = token => ({ Authorization: `Bearer ${token}` });
const uploadId = (token, files = [['front.png', PNG], ['back.png', PNG]], type = 'national_id') => {
  let r = request(app).post('/api/agent-id').set(as(token)).field('document_type', type);
  for (const [name, buf] of files) r = r.attach('files', buf, name);
  return r;
};

describe('agents upload an ID before they can list', () => {
  it('an agent with no ID can\'t list or add a building, and is told why', async () => {
    const agent = await makeAuthedUser({ role: 'agent', agentId: false });
    const listing = await request(app).post('/api/listings').set(as(agent.token)).send(listingBody);
    expect(listing.status).toBe(403);
    expect(listing.body.code).toBe('agent_id_required');
    expect(listing.body.error).toMatch(/national ID or passport/);
    const building = await request(app).post('/api/properties').set(as(agent.token)).send({ title: 'Block A', county: 'Nairobi', town: 'Kilimani' });
    expect(building.status).toBe(403);
    expect(await db('listings').count('* as n').first()).toEqual({ n: '0' });
  });

  it('after uploading, the agent can list while the ID waits for review', async () => {
    const agent = await makeAuthedUser({ role: 'agent', agentId: false });
    const up = await uploadId(agent.token);
    expect(up.status).toBe(201);
    expect(up.body.message).toBe('ID uploaded. You can list now while OMARI reviews it.');
    expect(up.body.earb_status).toBeNull();

    const status = await request(app).get('/api/agent-id').set(as(agent.token));
    expect(status.body.document).toMatchObject({ document_type: 'national_id', status: 'pending' });
    expect(status.body.document.files.map(f => f.filename)).toEqual(['front.png', 'back.png']);
    expect(JSON.stringify(status.body)).not.toContain('data/uploads');

    expect((await request(app).post('/api/listings').set(as(agent.token)).send(listingBody)).status).toBe(201);
  });

  it('stores files privately and lets only the owner open their own', async () => {
    const agent = await makeAuthedUser({ role: 'agent', agentId: false });
    await uploadId(agent.token, [['passport.pdf', PDF]], 'passport').expect(201);
    const row = await db('agent_id_documents').where({ user_id: agent.user.id }).first();
    const [file] = JSON.parse(row.files);
    expect(path.join(process.cwd(), file.file_path).startsWith(IDENTITY_UPLOAD_DIR)).toBe(true);
    expect(file.file_path).not.toContain('dist');

    const own = await request(app).get('/api/agent-id/files/0').set(as(agent.token));
    expect(own.status).toBe(200);
    expect(own.headers['content-type']).toMatch(/application\/pdf/);
    expect(own.headers['cache-control']).toBe('private, no-store');

    const other = await makeAuthedUser({ role: 'agent' });
    expect((await request(app).get('/api/agent-id/files/0').set(as(other.token))).status).toBe(404);
    expect((await request(app).get(`/api/admin/agent-id-documents/${row.id}/files/0`).set(as(other.token))).status).toBe(403);
    const buyer = await makeAuthedUser({ role: 'buyer' });
    expect((await request(app).get('/api/agent-id').set(as(buyer.token))).status).toBe(403);
  });

  it('refuses files that aren\'t real images or PDFs, too many files, and a missing document type', async () => {
    const agent = await makeAuthedUser({ role: 'agent', agentId: false });
    const fake = await uploadId(agent.token, [['id.jpg', Buffer.from('not really a jpeg')]]);
    expect(fake.status).toBe(400);
    expect(fake.body.error).toBe('Every file must be a JPG, PNG or WebP photo, or a PDF.');
    const many = await uploadId(agent.token, [['1.png', PNG], ['2.png', PNG], ['3.png', PNG], ['4.png', PNG]]);
    expect(many.status).toBe(400);
    const badType = await uploadId(agent.token, [['1.png', PNG]], 'driving_licence');
    expect(badType.status).toBe(400);
    const none = await request(app).post('/api/agent-id').set(as(agent.token)).field('document_type', 'passport');
    expect(none.status).toBe(400);
    expect(await db('agent_id_documents').count('* as n').first()).toEqual({ n: '0' });
  });

  it('admins review IDs: a rejection blocks listing with the reason, a new upload unblocks it', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const agent = await makeAuthedUser({ role: 'agent', agentId: false });
    await uploadId(agent.token).expect(201);

    const queue = await request(app).get('/api/admin/agent-id-documents?status=pending').set(as(admin.token));
    expect(queue.status).toBe(200);
    expect(queue.body.total).toBe(1);
    const doc = queue.body.data[0];
    expect(doc.files).toHaveLength(2);
    expect(JSON.stringify(doc)).not.toContain('file_path');
    const file = await request(app).get(`/api/admin/agent-id-documents/${doc.id}/files/1`).set(as(admin.token));
    expect(file.status).toBe(200);
    expect((await request(app).get('/api/admin/pending-counts').set(as(admin.token))).body.agent_ids).toBe(1);

    expect((await request(app).patch(`/api/admin/agent-id-documents/${doc.id}`).set(as(admin.token)).send({ status: 'rejected' })).status).toBe(400);
    await request(app).patch(`/api/admin/agent-id-documents/${doc.id}`).set(as(admin.token))
      .send({ status: 'rejected', rejection_reason: 'The photo is blurred' }).expect(200);
    const blocked = await request(app).post('/api/listings').set(as(agent.token)).send(listingBody);
    expect(blocked.status).toBe(403);
    expect(blocked.body.error).toContain('The photo is blurred');
    const audit = await db('admin_audit_log').where({ action: 'agent_id.status' }).first();
    expect(audit).toBeTruthy();
    expect(await db('notifications').where({ user_id: agent.user.id, type: 'agent_id_status' }).first()).toBeTruthy();

    await uploadId(agent.token).expect(201);
    expect((await request(app).post('/api/listings').set(as(agent.token)).send(listingBody)).status).toBe(201);

    await request(app).patch(`/api/admin/agent-id-documents/${doc.id}`).set(as(admin.token)).send({ status: 'verified' }).expect(200);
    const replace = await uploadId(agent.token);
    expect(replace.status).toBe(409);
  });

  it('landlords and hosts list without an agent ID', async () => {
    const landlord = await makeAuthedUser({ role: 'landlord' });
    const host = await makeAuthedUser({ role: 'host' });
    expect((await request(app).post('/api/listings').set(as(landlord.token)).send(listingBody)).status).toBe(201);
    expect((await request(app).post('/api/listings').set(as(host.token))
      .send({ ...listingBody, type: 'stay', nightly_rate: 5000, price: 5000 })).status).toBe(201);
  });
});
