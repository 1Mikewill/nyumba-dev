import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

async function makeServiceItem(overrides = {}) {
  const owner = await makeAuthedUser({ role: 'host' });
  const [{ id: providerId }] = await db('service_providers').insert({
    user_id: owner.user.id, name: 'Admin Test Facilities', phone: '0700111222',
    skills: JSON.stringify(['facilities']), hourly_rate: 1500,
  }).returning('id');
  const [{ id }] = await db('provider_services').insert({
    provider_id: providerId, name: 'Admin Test Boardroom', price: 2000, status: 'pending', ...overrides,
  }).returning('id');
  return { id, owner, providerId };
}

// A provider's services only go live once both documents are verified.
async function giveVerifiedDocs(providerId, userId) {
  await db('provider_verifications').insert([
    { provider_id: providerId, submitted_by: userId, document_type: 'id_document', slot: 'identity', filename: 'id.pdf', file_path: 'data/uploads/identity/providers/x/id.pdf', status: 'verified' },
    { provider_id: providerId, submitted_by: userId, document_type: 'business_permit', slot: 'trade', filename: 'permit.pdf', file_path: 'data/uploads/identity/providers/x/permit.pdf', status: 'verified' },
  ]);
}

describe('GET /api/admin/service-items', () => {
  it('rejects a non-admin', async () => {
    const { token } = await makeAuthedUser({ role: 'host' });
    const res = await request(app).get('/api/admin/service-items').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
  });

  it('defaults to the pending queue', async () => {
    const admin = await makeAuthedUser({ role: 'admin', owner: true });
    await makeServiceItem({ status: 'pending', name: 'Pending Boardroom' });
    await makeServiceItem({ status: 'live', name: 'Already Live Room' });

    const res = await request(app).get('/api/admin/service-items').set('Authorization', `Bearer ${admin.token}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].name).toBe('Pending Boardroom');
    expect(res.body.data[0].provider_name).toBeTruthy(); // joined from service_providers
  });

  it('filters by an explicit status', async () => {
    const admin = await makeAuthedUser({ role: 'admin', owner: true });
    await makeServiceItem({ status: 'rejected', name: 'Rejected Room' });
    await makeServiceItem({ status: 'live', name: 'Live Room' });

    const res = await request(app).get('/api/admin/service-items?status=rejected').set('Authorization', `Bearer ${admin.token}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].name).toBe('Rejected Room');
  });

  it('includes a status breakdown summary scoped to the whole table', async () => {
    const admin = await makeAuthedUser({ role: 'admin', owner: true });
    await makeServiceItem({ status: 'pending' });
    await makeServiceItem({ status: 'live' });
    await makeServiceItem({ status: 'live' });

    const res = await request(app).get('/api/admin/service-items').set('Authorization', `Bearer ${admin.token}`);
    expect(res.status).toBe(200);
    expect(res.body.summary.status).toEqual({ pending: 1, live: 2 });
  });
});

describe('PATCH /api/admin/service-items/:id/status', () => {
  it('rejects a non-admin', async () => {
    const { token } = await makeAuthedUser({ role: 'host' });
    const { id } = await makeServiceItem();
    const res = await request(app).patch(`/api/admin/service-items/${id}/status`)
      .set('Authorization', `Bearer ${token}`).send({ status: 'live' });
    expect(res.status).toBe(403);
  });

  it('approves a pending item to live', async () => {
    const admin = await makeAuthedUser({ role: 'admin', owner: true });
    const { id, owner, providerId } = await makeServiceItem({ status: 'pending' });
    await giveVerifiedDocs(providerId, owner.user.id);

    const res = await request(app).patch(`/api/admin/service-items/${id}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'live' });
    expect(res.status).toBe(200);
    expect(res.body.message).toMatch(/live/i);

    const row = await db('provider_services').where({ id }).first();
    expect(row.status).toBe('live');
  });

  it('keeps an item off live while its provider lacks a verified ID and trade document', async () => {
    const admin = await makeAuthedUser({ role: 'admin', owner: true });
    const { id, owner, providerId } = await makeServiceItem({ status: 'pending' });
    await db('provider_verifications').insert({ provider_id: providerId, submitted_by: owner.user.id, document_type: 'id_document', slot: 'identity', filename: 'id.pdf', file_path: 'data/uploads/identity/providers/x/id.pdf', status: 'verified' });

    const res = await request(app).patch(`/api/admin/service-items/${id}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'live' });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/trade permit or accredited certificate/);
    expect((await db('provider_services').where({ id }).first()).status).toBe('pending');
  });

  it('rejects an invalid status value', async () => {
    const admin = await makeAuthedUser({ role: 'admin', owner: true });
    const { id } = await makeServiceItem();
    const res = await request(app).patch(`/api/admin/service-items/${id}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'approved' });
    expect(res.status).toBe(400);
  });

  it('404s for a non-existent item', async () => {
    const admin = await makeAuthedUser({ role: 'admin', owner: true });
    const res = await request(app).patch('/api/admin/service-items/999999/status')
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'live' });
    expect(res.status).toBe(404);
  });

  it('records the change in the audit log', async () => {
    const admin = await makeAuthedUser({ role: 'admin', owner: true });
    const { id } = await makeServiceItem({ status: 'pending' });
    await request(app).patch(`/api/admin/service-items/${id}/status`)
      .set('Authorization', `Bearer ${admin.token}`).send({ status: 'rejected', note: 'Price is per day, not per hour.' });

    const log = await request(app).get('/api/admin/audit-log').set('Authorization', `Bearer ${admin.token}`);
    const entry = log.body.data.find(e => e.action === 'service_item.status');
    expect(entry).toBeTruthy();
    expect(entry.target_id).toBe(id);
    expect(entry.details).toEqual({ from: 'pending', to: 'rejected', note: 'Price is per day, not per hour.' });
  });
});

// 2026-12-17: providers' services sat in Pending Review because no admin
// screen used this queue. The queue now shows whether each provider's
// documents allow going live, a rejection needs a reason the provider sees,
// and the provider is notified either way.
describe('the Service Listings admin screen', () => {
  const patch = (admin, id, body) => request(app).patch(`/api/admin/service-items/${id}/status`).set('Authorization', `Bearer ${admin.token}`).send(body);

  it('says whether each provider’s documents let the service go live', async () => {
    const admin = await makeAuthedUser({ role: 'admin', owner: true });
    const ready = await makeServiceItem({ name: 'Ready Room' });
    await giveVerifiedDocs(ready.providerId, ready.owner.user.id);
    await makeServiceItem({ name: 'Waiting Room' });
    const res = await request(app).get('/api/admin/service-items').set('Authorization', `Bearer ${admin.token}`);
    const byName = Object.fromEntries(res.body.data.map(r => [r.name, r]));
    expect(byName['Ready Room']).toMatchObject({ docs_complete: true, docs_missing: [] });
    expect(byName['Waiting Room'].docs_complete).toBe(false);
    expect(byName['Waiting Room'].docs_missing).toEqual(['a verified ID', 'a verified trade permit or accredited certificate']);
  });

  it('needs a reason to reject, saves it, and tells the provider', async () => {
    const admin = await makeAuthedUser({ role: 'admin', owner: true });
    const { id, owner } = await makeServiceItem();
    expect((await patch(admin, id, { status: 'rejected' })).status).toBe(400);
    const res = await patch(admin, id, { status: 'rejected', note: 'Add a clear photo of the room.' });
    expect(res.status).toBe(200);
    expect(res.body.message).toBe('Service rejected');
    expect((await db('provider_services').where({ id }).first()).review_note).toBe('Add a clear photo of the room.');
    const notes = await db('notifications').where({ user_id: owner.user.id, type: 'service_item_status' });
    expect(notes).toHaveLength(1);
    expect(notes[0].text).toBe('Your service "Admin Test Boardroom" was not approved. Add a clear photo of the room.');
  });

  it('tells the provider when a service goes live, and clears an old reason', async () => {
    const admin = await makeAuthedUser({ role: 'admin', owner: true });
    const { id, owner, providerId } = await makeServiceItem({ status: 'rejected', review_note: 'Blurry photo' });
    await giveVerifiedDocs(providerId, owner.user.id);
    const res = await patch(admin, id, { status: 'live' });
    expect(res.status).toBe(200);
    expect(res.body.message).toBe('Service approved and live');
    expect(await db('provider_services').where({ id }).first()).toMatchObject({ status: 'live', review_note: null });
    const notes = await db('notifications').where({ user_id: owner.user.id, type: 'service_item_status' });
    expect(notes[0].text).toBe('Your service "Admin Test Boardroom" is live. Customers can now book it.');
  });

  it('counts waiting services for the sidebar badge', async () => {
    const admin = await makeAuthedUser({ role: 'admin', owner: true });
    await makeServiceItem();
    await makeServiceItem({ status: 'live' });
    const res = await request(app).get('/api/admin/pending-counts').set('Authorization', `Bearer ${admin.token}`);
    expect(Number(res.body.service_items)).toBe(1);
  });

  it('a provider’s edit to a rejected service sends it back with the old reason cleared', async () => {
    const { id, owner, providerId } = await makeServiceItem({ status: 'rejected', review_note: 'Blurry photo' });
    const res = await request(app).put(`/api/services/market/providers/${providerId}/items/${id}`)
      .set('Authorization', `Bearer ${owner.token}`).send({ description: 'Seats 12, projector included' });
    expect(res.status).toBe(200);
    expect(await db('provider_services').where({ id }).first()).toMatchObject({ status: 'pending', review_note: null });
  });
});
