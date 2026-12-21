import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

vi.mock('../server/mailer.js', () => ({
  sendMail: vi.fn(async () => ({ messageId: 'test' })),
}));

const { app } = await import('./helpers/app.js');
const { db, ensureTestSchema, truncateAll } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');
const { sendMail } = await import('../server/mailer.js');
const auth = token => ({ Authorization: `Bearer ${token}` });

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => {
  await truncateAll();
  sendMail.mockReset();
  sendMail.mockResolvedValue({ messageId: 'test' });
});

async function setup() {
  const landlord = await makeAuthedUser({ role: 'landlord' });
  const tenant = await makeAuthedUser({ email: 'tenant@example.com' });
  const other = await makeAuthedUser({ email: 'other@example.com' });
  const [{ id: listingId }] = await db('listings').insert({
    slug: 'invite-home', title: 'Invite Home', type: 'rent',
    county: 'Nairobi', town: 'Nairobi', price: 25000,
    agent_id: landlord.user.id, status: 'live',
  }).returning('id');
  const [{ id: tenantId }] = await db('tenants').insert({
    landlord_id: landlord.user.id, listing_id: listingId, name: 'Jane',
    phone: '0712345678', email: tenant.user.email, monthly_rent: 25000, status: 'active',
  }).returning('id');
  return { landlord, tenant, other, listingId, tenantId };
}

async function invite(data) {
  const res = await request(app).post(`/api/landlord/tenants/${data.tenantId}/invite`).set(auth(data.landlord.token));
  expect(res.status).toBe(201);
  const text = sendMail.mock.calls.at(-1)[0].text;
  return new URL(text.match(/https?:\/\/\S+/)[0]).searchParams.get('claim_invite');
}

describe('tenant invitation and shared documents', () => {
  it('requires consent from the invited account and consumes the link once', async () => {
    const data = await setup();
    const token = await invite(data);
    expect((await request(app).get(`/api/tenant-invites/${token}`)).status).toBe(200);
    expect((await request(app).post(`/api/tenant-invites/${token}/claim`)).status).toBe(401);
    expect((await request(app).post(`/api/tenant-invites/${token}/claim`).set(auth(data.other.token))).status).toBe(403);
    expect((await db('tenants').where({ id: data.tenantId }).first()).linked_user_id).toBeNull();
    const claims = await Promise.all([
      request(app).post(`/api/tenant-invites/${token}/claim`).set(auth(data.tenant.token)),
      request(app).post(`/api/tenant-invites/${token}/claim`).set(auth(data.tenant.token)),
    ]);
    expect(claims.filter(res => res.status === 200)).toHaveLength(1);
    expect(claims.filter(res => [403, 404].includes(res.status))).toHaveLength(1);
    expect((await db('tenants').where({ id: data.tenantId }).first()).linked_user_id).toBe(data.tenant.user.id);
    expect((await request(app).get(`/api/tenant-invites/${token}`)).status).toBe(404);
  });

  it('invalidates an earlier invitation on resend and does not claim an unsent email succeeded', async () => {
    const data = await setup();
    const first = await invite(data);
    const second = await invite(data);
    expect((await request(app).get(`/api/tenant-invites/${first}`)).status).toBe(404);
    expect((await request(app).get(`/api/tenant-invites/${second}`)).status).toBe(200);
    sendMail.mockResolvedValue({ devMode: true });
    const failed = await request(app).post(`/api/landlord/tenants/${data.tenantId}/invite`).set(auth(data.landlord.token));
    expect(failed.status).toBe(503);
  });

  it('shows a plain message, not the raw mail server reply, when the mail provider blocks sending', async () => {
    const data = await setup();
    const { EmailSendError } = await vi.importActual('../server/mailer.js');
    sendMail.mockRejectedValueOnce(new EmailSendError(Object.assign(new Error('Message failed: 550 5.4.6 Unusual sending activity detected. <a href=x>'), {
      responseCode: 550, response: '550 5.4.6 Unusual sending activity detected. <a href=x>',
    })));
    const res = await request(app).post(`/api/landlord/tenants/${data.tenantId}/invite`).set(auth(data.landlord.token));
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('email_sending_blocked');
    expect(res.body.error).not.toMatch(/<a|550/);
  });

  it('limits document access to a linked tenant and removes access after unlinking', async () => {
    const data = await setup();
    const [{ id: docId }] = await db('documents').insert({
      landlord_id: data.landlord.user.id, listing_id: data.listingId, category: 'other',
      filename: 'example.json', file_path: 'package.json',
    }).returning('id');
    const [{ id: privateId }] = await db('documents').insert({
      landlord_id: data.landlord.user.id, listing_id: data.listingId, tenant_id: data.tenantId,
      filename: 'private.json', file_path: 'package.json',
    }).returning('id');
    const token = await invite(data);
    expect((await request(app).get('/api/my-tenancy/documents').set(auth(data.tenant.token))).body).toEqual([]);
    expect((await request(app).post(`/api/tenant-invites/${token}/claim`).set(auth(data.tenant.token))).status).toBe(200);
    expect((await request(app).get('/api/my-tenancy/documents').set(auth(data.tenant.token))).body).toEqual([]);
    expect((await request(app).get(`/api/my-tenancy/documents/${privateId}/file`).set(auth(data.tenant.token))).status).toBe(404);
    const share = await request(app).post(`/api/landlord/documents/${docId}/send`).set(auth(data.landlord.token))
      .send({ scope: 'listing', listing_id: data.listingId });
    expect(share.status).toBe(200);
    expect(share.body.shared).toBe(1);
    expect((await request(app).get('/api/my-tenancy/documents').set(auth(data.tenant.token))).body.map(d => d.id)).toEqual([docId]);
    expect((await request(app).get(`/api/my-tenancy/documents/${docId}/file`).set(auth(data.tenant.token))).status).toBe(200);
    expect((await request(app).get(`/api/my-tenancy/documents/${docId}/file`).set(auth(data.other.token))).status).toBe(404);
    expect((await request(app).post(`/api/landlord/tenants/${data.tenantId}/unlink`).set(auth(data.landlord.token))).status).toBe(200);
    expect((await request(app).get(`/api/my-tenancy/documents/${docId}/file`).set(auth(data.tenant.token))).status).toBe(404);
    expect(await db('tenant_document_shares').where({ tenant_id: data.tenantId })).toHaveLength(0);
  });

  it('only delivers in-app messages after the tenant accepts', async () => {
    const data = await setup();
    const token = await invite(data);
    const send = () => request(app).post('/api/landlord/tenant-messages').set(auth(data.landlord.token))
      .send({ tenant_id: data.tenantId, body: 'Your keys are ready.' });
    expect((await send()).body.message.channels).toEqual({ email: 'sent' });
    expect((await request(app).get('/api/messages').set(auth(data.tenant.token))).body).toHaveLength(0);
    expect((await request(app).post(`/api/tenant-invites/${token}/claim`).set(auth(data.tenant.token))).status).toBe(200);
    expect((await send()).body.message.channels).toEqual({ email: 'sent', app: 'delivered' });
    expect((await request(app).get('/api/messages').set(auth(data.tenant.token))).body).toHaveLength(1);
  });

  it('notifies a newly linked tenant about documents shared before the claim', async () => {
    const data = await setup();
    const [{ id: docId }] = await db('documents').insert({
      landlord_id: data.landlord.user.id, filename: 'notice.json', file_path: 'package.json',
    }).returning('id');
    const share = await request(app).post(`/api/landlord/documents/${docId}/send`).set(auth(data.landlord.token))
      .send({ scope: 'all' });
    expect(share.status).toBe(200);
    const token = await invite(data);
    expect((await request(app).post(`/api/tenant-invites/${token}/claim`).set(auth(data.tenant.token))).status).toBe(200);
    const notifications = await db('notifications').where({ user_id: data.tenant.user.id, type: 'tenant_documents_available' });
    expect(notifications).toHaveLength(1);
    expect(notifications[0].link).toBe('my-tenancy');
    expect((await request(app).get('/api/my-tenancy/documents').set(auth(data.tenant.token))).body.map(d => d.id)).toEqual([docId]);
  });
});
