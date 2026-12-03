import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';
import request from 'supertest';

const { app } = await import('./helpers/app.js');
const { db, ensureTestSchema, truncateAll } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x01]);
const ROOT = process.cwd();
const auth = token => ({ Authorization: `Bearer ${token}` });
let uploadedFiles = [];

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });
afterEach(() => {
  for (const file of uploadedFiles) {
    if (fs.existsSync(file)) fs.unlinkSync(file);
  }
  uploadedFiles = [];
});

function trackUploadedFile(relativePath) {
  const absolutePath = path.resolve(ROOT, relativePath);
  uploadedFiles.push(absolutePath);
  return absolutePath;
}

async function makeListing(ownerId) {
  const [{ id }] = await db('listings').insert({
    slug: `image-document-${Date.now()}-${Math.random()}`,
    title: 'Image Document Listing',
    type: 'stay',
    county: 'Nairobi',
    town: 'Westlands',
    price: 25000,
    agent_id: ownerId,
    status: 'live',
  }).returning('id');
  return id;
}

describe('image files accepted as private documents or evidence', () => {
  it('stores a listing ownership image for review', async () => {
    const { user, token } = await makeAuthedUser({ role: 'agent' });
    const listingId = await makeListing(user.id);
    const res = await request(app).post(`/api/listings/${listingId}/verification`)
      .set(auth(token))
      .field('document_type', 'title_deed')
      .attach('document', JPEG, { filename: 'title-deed.jpg', contentType: 'image/jpeg' });

    expect(res.status).toBe(201);
    const row = await db('listing_verifications').where({ listing_id: listingId }).first();
    expect(row).toMatchObject({ filename: 'title-deed.jpg', status: 'pending', submitted_by: user.id });
    expect(fs.readFileSync(trackUploadedFile(row.file_path))).toEqual(JPEG);
  });

  it('stores a provider identity image for review', async () => {
    const { user, token } = await makeAuthedUser({ role: 'provider' });
    const [{ id: providerId }] = await db('service_providers').insert({
      user_id: user.id, name: user.name, phone: user.phone,
    }).returning('id');
    const res = await request(app).post(`/api/services/market/providers/${providerId}/verification`)
      .set(auth(token))
      .field('document_type', 'id_document')
      .attach('document', JPEG, { filename: 'provider-id.jpg', contentType: 'image/jpeg' });

    expect(res.status).toBe(201);
    const row = await db('provider_verifications').where({ provider_id: providerId }).first();
    expect(row).toMatchObject({ filename: 'provider-id.jpg', status: 'pending', submitted_by: user.id });
    expect(fs.readFileSync(trackUploadedFile(row.file_path))).toEqual(JPEG);
  });

  it('stores a landlord document image', async () => {
    const { user, token } = await makeAuthedUser({ role: 'landlord' });
    const res = await request(app).post('/api/landlord/documents')
      .set(auth(token))
      .field('category', 'other')
      .attach('file', JPEG, { filename: 'supporting-photo.jpg', contentType: 'image/jpeg' });

    expect(res.status).toBe(201);
    const row = await db('documents').where({ id: res.body.id }).first();
    expect(row).toMatchObject({ landlord_id: user.id, filename: 'supporting-photo.jpg' });
    expect(fs.readFileSync(trackUploadedFile(row.file_path))).toEqual(JPEG);
  });

  it('stores a customer image as private service-dispute evidence', async () => {
    const { user, token } = await makeAuthedUser({ role: 'buyer' });
    const [{ id: bookingId }] = await db('service_bookings').insert({
      reference: `image-dispute-${Date.now()}`,
      customer_id: user.id,
      service_category: 'cleaning',
      description: 'Test booking',
      location: 'Nairobi',
      status: 'pending',
    }).returning('id');
    const res = await request(app).post(`/api/services/market/bookings/${bookingId}/disputes`)
      .set(auth(token))
      .field('kind', 'deposit_refund')
      .field('reason', 'Supporting image')
      .attach('evidence', JPEG, { filename: 'evidence.jpg', contentType: 'image/jpeg' });

    expect(res.status).toBe(201);
    const row = await db('service_booking_disputes').where({ id: res.body.id }).first();
    expect(row).toMatchObject({ booking_id: bookingId, kind: 'deposit_refund', raised_by: user.id });
    const evidence = typeof row.evidence_urls === 'string' ? JSON.parse(row.evidence_urls) : row.evidence_urls;
    expect(evidence).toHaveLength(1);
    expect(fs.readFileSync(trackUploadedFile(evidence[0].replace(/^\//, '')))).toEqual(JPEG);
  });
});
