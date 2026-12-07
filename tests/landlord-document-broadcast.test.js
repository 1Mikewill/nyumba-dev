import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import request from 'supertest';

// Mock the mailer so no real SMTP call ever fires -- these tests are about
// the broadcast's own recipient-selection and counting logic, not a real
// mail provider. Same pattern as tests/admin-alert-notifications.test.js.
vi.mock('../server/mailer.js', () => ({
  sendMail: vi.fn(async () => ({ sent: true })),
}));

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');
const { sendMail } = await import('../server/mailer.js');

// WI-71 -- a landlord can email a document to their tenants in bulk, either
// across every property or scoped to one listing. Phase 1 is deliberately
// fire-and-forget (no per-tenant delivery tracking), so what's worth pinning
// here is: the right tenants get picked (active-only, correctly scoped,
// ownership-checked), tenants with no email are skipped and counted
// honestly rather than silently dropped, and one landlord can never
// broadcast against another's property or document.

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); sendMail.mockClear(); });

let seq = 0;
async function makeLandlord() {
  const { user, token } = await makeAuthedUser({ role: 'landlord' });
  return { landlord: user, token };
}

async function makeListing(ownerId, overrides = {}) {
  seq += 1;
  const [{ id }] = await db('listings').insert({
    slug: `doc-listing-${Date.now()}-${seq}`, title: `Rental ${seq}`, type: 'rent',
    county: 'Nairobi', town: 'Kilimani', price: 50000, agent_id: ownerId, status: 'live', ...overrides,
  }).returning('id');
  return id;
}

async function addTenant(token, listingId, overrides = {}) {
  seq += 1;
  const res = await request(app).post('/api/landlord/tenants').set('Authorization', `Bearer ${token}`)
    .send({
      listing_id: listingId, name: `Tenant ${seq}`, phone: `07110000${String(seq).padStart(2, '0')}`,
      monthly_rent: 50000, email: `tenant${seq}@example.com`, ...overrides,
    });
  return res.body.id;
}

async function uploadDoc(token) {
  const res = await request(app).post('/api/landlord/documents').set('Authorization', `Bearer ${token}`)
    .attach('file', Buffer.from('%PDF-fake-content'), 'memo.pdf');
  return res.body.id;
}

describe('POST /api/landlord/documents/:id/send', () => {
  it('emails every active tenant with an email on file, across all properties, and skips the rest honestly', async () => {
    const { landlord, token } = await makeLandlord();
    const listingA = await makeListing(landlord.id);
    const listingB = await makeListing(landlord.id);
    await addTenant(token, listingA); // has email
    await addTenant(token, listingB); // has email
    await addTenant(token, listingB, { email: null }); // no email -- must be skipped, not failed
    await addTenant(token, listingA, { email: 'left@example.com' });
    await db('tenants').where({ email: 'left@example.com' }).update({ status: 'ended' }); // must be excluded entirely

    const docId = await uploadDoc(token);
    const res = await request(app).post(`/api/landlord/documents/${docId}/send`)
      .set('Authorization', `Bearer ${token}`).send({ scope: 'all' });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ sent: 2, skipped: 1, failed: 0, devMode: 0, shared: 3 });
    expect(sendMail).toHaveBeenCalledTimes(2);
    const doc = await db('documents').where({ id: docId }).first();
    expect(doc.last_broadcast_at).toBeTruthy();
  });

  it('scoped to one listing only emails that listing\'s tenants, not the landlord\'s whole portfolio', async () => {
    const { landlord, token } = await makeLandlord();
    const listingA = await makeListing(landlord.id);
    const listingB = await makeListing(landlord.id);
    await addTenant(token, listingA);
    await addTenant(token, listingB);

    const docId = await uploadDoc(token);
    const res = await request(app).post(`/api/landlord/documents/${docId}/send`)
      .set('Authorization', `Bearer ${token}`).send({ scope: 'listing', listing_id: listingA });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ sent: 1, skipped: 0, failed: 0, devMode: 0, shared: 1 });
  });

  it('includes a tenant on notice, not just active, since they still live in the unit', async () => {
    const { landlord, token } = await makeLandlord();
    const listing = await makeListing(landlord.id);
    await addTenant(token, listing);
    const noticeId = await addTenant(token, listing, { email: 'onnotice@example.com' });
    await db('tenants').where({ id: noticeId }).update({ status: 'notice' });

    const docId = await uploadDoc(token);
    const res = await request(app).post(`/api/landlord/documents/${docId}/send`)
      .set('Authorization', `Bearer ${token}`).send({ scope: 'all' });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ sent: 2, skipped: 0, failed: 0, devMode: 0, shared: 2 });
  });

  it('dedupes two tenant rows that share the same email, counting the extra as skipped', async () => {
    const { landlord, token } = await makeLandlord();
    const listingA = await makeListing(landlord.id);
    const listingB = await makeListing(landlord.id);
    await addTenant(token, listingA, { email: 'SHARED@Example.com' });
    await addTenant(token, listingB, { email: 'shared@example.com' }); // same address, different case

    const docId = await uploadDoc(token);
    const res = await request(app).post(`/api/landlord/documents/${docId}/send`)
      .set('Authorization', `Bearer ${token}`).send({ scope: 'all' });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ sent: 1, skipped: 1, failed: 0, devMode: 0, shared: 2 });
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it('refuses to send once the deduped recipient count exceeds the 20-recipient cap', async () => {
    const { landlord, token } = await makeLandlord();
    const listing = await makeListing(landlord.id);
    for (let i = 0; i < 21; i++) await addTenant(token, listing);

    const docId = await uploadDoc(token);
    const res = await request(app).post(`/api/landlord/documents/${docId}/send`)
      .set('Authorization', `Bearer ${token}`).send({ scope: 'all' });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/21 tenants.*capped at 20/);
    expect(sendMail).not.toHaveBeenCalled();
    const doc = await db('documents').where({ id: docId }).first();
    expect(doc.last_broadcast_at).toBeNull();
  });

  it('never updates last_broadcast_at when every tenant was skipped and nothing was actually sent', async () => {
    const { landlord, token } = await makeLandlord();
    const listing = await makeListing(landlord.id);
    await addTenant(token, listing, { email: null });

    const docId = await uploadDoc(token);
    const res = await request(app).post(`/api/landlord/documents/${docId}/send`)
      .set('Authorization', `Bearer ${token}`).send({ scope: 'all' });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ sent: 0, skipped: 1, failed: 0, devMode: 0, shared: 1 });
    const doc = await db('documents').where({ id: docId }).first();
    expect(doc.last_broadcast_at).toBeNull();
  });

  it('refuses to broadcast a document tied to a single tenant', async () => {
    const { landlord, token } = await makeLandlord();
    const listing = await makeListing(landlord.id);
    const tenantId = await addTenant(token, listing);
    const docId = await uploadDoc(token);
    await db('documents').where({ id: docId }).update({ tenant_id: tenantId });

    const res = await request(app).post(`/api/landlord/documents/${docId}/send`)
      .set('Authorization', `Bearer ${token}`).send({ scope: 'all' });

    expect(res.status).toBe(400);
    expect(sendMail).not.toHaveBeenCalled();
  });

  it.each(['lease', 'id', 'receipt'])('refuses to broadcast a %s-category document even with no tenant_id set', async (category) => {
    const { token } = await makeLandlord();
    const docId = await uploadDoc(token);
    await db('documents').where({ id: docId }).update({ category });

    const res = await request(app).post(`/api/landlord/documents/${docId}/send`)
      .set('Authorization', `Bearer ${token}`).send({ scope: 'all' });

    expect(res.status).toBe(400);
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('rejects a listing_id that is not actually this landlord\'s', async () => {
    const { token } = await makeLandlord();
    const { landlord: other } = await makeLandlord();
    const foreignListing = await makeListing(other.id);
    const docId = await uploadDoc(token);

    const res = await request(app).post(`/api/landlord/documents/${docId}/send`)
      .set('Authorization', `Bearer ${token}`).send({ scope: 'listing', listing_id: foreignListing });

    expect(res.status).toBe(403);
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('404s on a document that belongs to a different landlord, without leaking whether it exists', async () => {
    const { token } = await makeLandlord();
    const { token: otherToken } = await makeLandlord();
    const docId = await uploadDoc(otherToken);

    const res = await request(app).post(`/api/landlord/documents/${docId}/send`)
      .set('Authorization', `Bearer ${token}`).send({ scope: 'all' });

    expect(res.status).toBe(404);
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('rejects an invalid scope', async () => {
    const { token } = await makeLandlord();
    const docId = await uploadDoc(token);
    const res = await request(app).post(`/api/landlord/documents/${docId}/send`)
      .set('Authorization', `Bearer ${token}`).send({ scope: 'everyone' });
    expect(res.status).toBe(400);
  });

  it('counts a real send failure separately from a skipped no-email tenant', async () => {
    sendMail.mockRejectedValueOnce(new Error('SMTP rejected recipient'));
    const { landlord, token } = await makeLandlord();
    const listing = await makeListing(landlord.id);
    await addTenant(token, listing);
    await addTenant(token, listing, { email: null });

    const docId = await uploadDoc(token);
    const res = await request(app).post(`/api/landlord/documents/${docId}/send`)
      .set('Authorization', `Bearer ${token}`).send({ scope: 'all' });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ sent: 0, skipped: 1, failed: 1, devMode: 0, shared: 2 });
  });

  it('counts a logged-only send (no SMTP configured) as devMode, never as sent, and leaves the Sent stamp off', async () => {
    // server/mailer.js returns { devMode: true } instead of sending when no
    // SMTP credentials are configured -- CI and most local runs. That run
    // reached nobody, so it must not be reported or stamped as a delivery.
    sendMail.mockResolvedValueOnce({ devMode: true });
    const { landlord, token } = await makeLandlord();
    const listing = await makeListing(landlord.id);
    await addTenant(token, listing);

    const docId = await uploadDoc(token);
    const res = await request(app).post(`/api/landlord/documents/${docId}/send`)
      .set('Authorization', `Bearer ${token}`).send({ scope: 'all' });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ sent: 0, skipped: 0, failed: 0, devMode: 1, shared: 1 });
    const doc = await db('documents').where({ id: docId }).first();
    expect(doc.last_broadcast_at).toBeNull();
  });
});
