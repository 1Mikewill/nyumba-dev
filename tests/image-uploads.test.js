import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

vi.mock('cloudinary', () => {
  let sequence = 0;
  let buffers = [];
  const uploadStream = vi.fn((options, callback) => ({
    end: buffer => {
      sequence += 1;
      buffers.push(Buffer.from(buffer));
      callback(null, {
        secure_url: `https://res.cloudinary.com/test/image/upload/photo-${sequence}.jpg`,
        public_id: `omari/test/photo-${sequence}`,
      });
    },
  }));
  return {
    v2: {
      config: vi.fn(),
      uploader: { upload_stream: uploadStream, destroy: vi.fn() },
    },
    __uploadStream: uploadStream,
    __buffers: () => buffers,
    __reset: () => {
      sequence = 0;
      buffers = [];
      uploadStream.mockClear();
    },
  };
});

import * as cloud from 'cloudinary';

const { app } = await import('./helpers/app.js');
const { db, ensureTestSchema, truncateAll } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x01]);
const auth = token => ({ Authorization: `Bearer ${token}` });
const photos = ['https://res.cloudinary.com/test/image/upload/photo-1.jpg', 'https://res.cloudinary.com/test/image/upload/photo-2.jpg'];

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => {
  await truncateAll();
  cloud.__reset();
});

async function makeListing(ownerId, overrides = {}) {
  const [{ id }] = await db('listings').insert({
    slug: `image-upload-${Date.now()}-${Math.random()}`,
    title: 'Image Upload Listing',
    type: 'stay',
    county: 'Nairobi',
    town: 'Westlands',
    price: 25000,
    agent_id: ownerId,
    status: 'live',
    ...overrides,
  }).returning('id');
  return id;
}

async function makeProperty(ownerId) {
  const [{ id }] = await db('properties').insert({
    title: 'Image Upload Property',
    county: 'Nairobi',
    town: 'Westlands',
    agent_id: ownerId,
    status: 'draft',
  }).returning('id');
  return id;
}

function attachTwoPhotos(req) {
  return req
    .attach('photos', JPEG, { filename: 'front.jpg', contentType: 'image/jpeg' })
    .attach('photos', JPEG, { filename: 'inside.jpg', contentType: 'image/jpeg' });
}

async function expectUploadFolder(folder) {
  expect(cloud.__uploadStream).toHaveBeenCalledTimes(2);
  expect(cloud.__uploadStream.mock.calls.map(([options]) => options.folder)).toEqual([folder, folder]);
  expect(cloud.__buffers()).toEqual([JPEG, JPEG]);
}

function parsePhotos(value) {
  return typeof value === 'string' ? JSON.parse(value) : value;
}

describe('marketplace image upload endpoints', () => {
  it('uploads listing photos and saves their URLs without replacing an existing cover', async () => {
    const { user, token } = await makeAuthedUser({ role: 'agent' });
    const listingId = await makeListing(user.id, { photos: JSON.stringify(['/existing.jpg']), cover_photo: '/cover.jpg' });

    const res = await attachTwoPhotos(
      request(app).post(`/api/listings/${listingId}/photos`).set(auth(token)),
    );

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      message: 'Photos uploaded',
      photos: ['/existing.jpg', ...photos],
      cover_photo: '/cover.jpg',
    });
    const listing = await db('listings').where({ id: listingId }).first();
    expect(parsePhotos(listing.photos)).toEqual(['/existing.jpg', ...photos]);
    await expectUploadFolder(`omari/listings/${listingId}`);
  });

  it('uploads shared property photos and sets the first upload as the cover', async () => {
    const { user, token } = await makeAuthedUser({ role: 'landlord' });
    const propertyId = await makeProperty(user.id);

    const res = await attachTwoPhotos(
      request(app).post(`/api/properties/${propertyId}/photos`).set(auth(token)),
    );

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ message: 'Photos uploaded', photos, cover_photo: photos[0] });
    const property = await db('properties').where({ id: propertyId }).first();
    expect(parsePhotos(property.photos)).toEqual(photos);
    expect(property.cover_photo).toBe(photos[0]);
    await expectUploadFolder(`omari/properties/${propertyId}`);
  });

  it('uploads provider catalog-item photos and saves their URLs', async () => {
    const { user, token } = await makeAuthedUser({ role: 'provider' });
    const [{ id: providerId }] = await db('service_providers').insert({
      user_id: user.id,
      name: user.name,
      phone: user.phone,
      skills: JSON.stringify(['cleaning']),
    }).returning('id');
    const [{ id: itemId }] = await db('provider_services').insert({
      provider_id: providerId,
      name: 'Deep cleaning',
      price: 2500,
    }).returning('id');

    const res = await attachTwoPhotos(
      request(app).post(`/api/services/market/providers/${providerId}/items/${itemId}/photos`).set(auth(token)),
    );

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ message: 'Photos uploaded', photos, cover_photo: photos[0] });
    const item = await db('provider_services').where({ id: itemId }).first();
    expect(parsePhotos(item.photos)).toEqual(photos);
    expect(item.cover_photo).toBe(photos[0]);
    await expectUploadFolder(`omari/provider-services/${itemId}`);
  });

  it('uploads photos for a host facility and saves their URLs', async () => {
    const { user, token } = await makeAuthedUser({ role: 'host' });
    const listingId = await makeListing(user.id);
    const [{ id: facilityId }] = await db('listing_facilities').insert({
      listing_id: listingId,
      name: 'Swimming pool',
      price: 500,
    }).returning('id');

    const res = await attachTwoPhotos(
      request(app).post(`/api/facilities/${facilityId}/photos`).set(auth(token)),
    );

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ message: 'Photos uploaded', photos, cover_photo: photos[0] });
    const facility = await db('listing_facilities').where({ id: facilityId }).first();
    expect(parsePhotos(facility.photos)).toEqual(photos);
    expect(facility.cover_photo).toBe(photos[0]);
    await expectUploadFolder(`omari/facilities/${facilityId}`);
  });
});
