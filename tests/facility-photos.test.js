import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

// The photo store: hands back a new URL per upload, or fails when told to.
const store = vi.hoisted(() => ({ seq: 0, fail: false }));
vi.mock('cloudinary', () => ({
  v2: {
    config: () => {},
    uploader: {
      upload_stream: (_opts, cb) => ({
        end: () => {
          if (store.fail) { cb(new Error('Must supply api_key')); return; }
          store.seq += 1;
          cb(null, { secure_url: `https://res.cloudinary.com/demo/image/upload/omari/facilities/f-${store.seq}.jpg` });
        },
      }),
      destroy: async () => ({ result: 'ok' }),
    },
  },
}));

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');
const { publicFacility } = await import('../server/stayExtras.js');
const { facilityPhotoUrls, facilityThumbHtml, facilityListHtml } = await import('../src/js/facility-photos.js');

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82]);
const PDF = Buffer.from('%PDF-1.4 not an image');

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); store.seq = 0; store.fail = false; });

async function setup() {
  const host = await makeAuthedUser({ role: 'host' });
  const [{ id: propertyId }] = await db('properties').insert({ title: 'Lodge', county: 'Nakuru', town: 'Naivasha', agent_id: host.user.id, status: 'live' }).returning('id');
  const [{ id: roomId }] = await db('listings').insert({ title: 'Room', type: 'stay', county: 'Nakuru', town: 'Naivasha', price: 8000, nightly_rate: 8000, property_id: propertyId, agent_id: host.user.id, status: 'live' }).returning('id');
  const [{ id: spaId }] = await db('listing_facilities').insert({ property_id: propertyId, name: 'Spa', price: 3500, rate_unit: 'per_guest', status: 'live' }).returning('id');
  return { host, propertyId, roomId, spaId };
}

describe('facility photos reach guests', () => {
  it('puts the cover first and drops empty entries', () => {
    expect(publicFacility({ id: 1, name: 'Spa', price: '3500.00', rate_unit: 'per_guest', photos: ['a.jpg', 'b.jpg', ''], cover_photo: 'b.jpg' }))
      .toMatchObject({ price: 3500, cover_photo: 'b.jpg', photos: ['b.jpg', 'a.jpg'] });
    expect(publicFacility({ id: 2, name: 'Pool', price: 0, photos: '["x.jpg"]', cover_photo: null }))
      .toMatchObject({ cover_photo: 'x.jpg', photos: ['x.jpg'] });
    expect(publicFacility({ id: 3, name: 'Gym', price: 0, photos: null, cover_photo: null }))
      .toMatchObject({ cover_photo: null, photos: [] });
  });

  it('sends the photos with the stay listing, its quick view and the building view', async () => {
    const { propertyId, roomId, spaId } = await setup();
    await db('listing_facilities').where({ id: spaId }).update({
      photos: JSON.stringify(['https://res.cloudinary.com/demo/a.jpg', 'https://res.cloudinary.com/demo/b.jpg']),
      cover_photo: 'https://res.cloudinary.com/demo/b.jpg',
    });
    const feed = (await request(app).get('/api/listings?type=stay')).body.data.find(r => r.id === roomId);
    expect(feed.facilities[0].photos).toEqual(['https://res.cloudinary.com/demo/b.jpg', 'https://res.cloudinary.com/demo/a.jpg']);
    expect((await request(app).get(`/api/listings/${roomId}`)).body.facilities[0].cover_photo).toBe('https://res.cloudinary.com/demo/b.jpg');
    expect((await request(app).get(`/api/properties/${propertyId}`)).body.facilities[0].photos).toHaveLength(2);
  });
});

describe('facility photo uploads', () => {
  it('saves real images and sets the first as the cover', async () => {
    const { host, roomId, spaId } = await setup();
    const res = await request(app).post(`/api/facilities/${spaId}/photos`).set('Authorization', `Bearer ${host.token}`)
      .attach('photos', PNG, { filename: 'spa.png', contentType: 'image/png' })
      .attach('photos', PNG, { filename: 'spa2.png', contentType: 'image/png' });
    expect(res.status).toBe(200);
    expect(res.body.photos).toHaveLength(2);
    expect(res.body.cover_photo).toBe(res.body.photos[0]);
    const feed = (await request(app).get('/api/listings?type=stay')).body.data.find(r => r.id === roomId);
    expect(feed.facilities[0].photos).toEqual(res.body.photos);
  });

  it('refuses a file that is not really an image, whatever its label says', async () => {
    const { host, spaId } = await setup();
    const res = await request(app).post(`/api/facilities/${spaId}/photos`).set('Authorization', `Bearer ${host.token}`)
      .attach('photos', PDF, { filename: 'menu.jpg', contentType: 'image/jpeg' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Every file must be a JPG, PNG or WebP image.');
    expect((await db('listing_facilities').where({ id: spaId }).first()).cover_photo).toBeNull();
  });

  it('stops at 10 photos and says how many more fit', async () => {
    const { host, spaId } = await setup();
    await db('listing_facilities').where({ id: spaId }).update({ photos: JSON.stringify(Array.from({ length: 9 }, (_, i) => `https://res.cloudinary.com/demo/${i}.jpg`)) });
    const res = await request(app).post(`/api/facilities/${spaId}/photos`).set('Authorization', `Bearer ${host.token}`)
      .attach('photos', PNG, { filename: 'a.png', contentType: 'image/png' })
      .attach('photos', PNG, { filename: 'b.png', contentType: 'image/png' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('A facility can have up to 10 photos. You can add 1 more.');
  });

  it('gives the host a plain message when the photo store fails', async () => {
    const { host, spaId } = await setup();
    store.fail = true;
    const res = await request(app).post(`/api/facilities/${spaId}/photos`).set('Authorization', `Bearer ${host.token}`)
      .attach('photos', PNG, { filename: 'a.png', contentType: 'image/png' });
    expect(res.status).toBe(500);
    expect(res.body.error).toBe('The photos could not be saved right now. Please try again in a moment.');
  });
});

describe('facility photo markup', () => {
  const spa = { id: 7, name: 'Spa', price: 3500, rate_unit: 'per_guest', cover_photo: 'https://res.cloudinary.com/demo/b.jpg', photos: ['https://res.cloudinary.com/demo/a.jpg', 'javascript:alert(1)'] };

  it('keeps only safe URLs, cover first', () => {
    expect(facilityPhotoUrls(spa)).toEqual(['https://res.cloudinary.com/demo/b.jpg', 'https://res.cloudinary.com/demo/a.jpg']);
  });

  it('renders a thumbnail that opens the photos, with the photo count', () => {
    const html = facilityThumbHtml(spa, 48);
    expect(html).toContain('openFacilityPhotos(7)');
    expect(html).toContain('src="https://res.cloudinary.com/demo/b.jpg"');
    expect(html).toContain('<span class="fac-thumb-n">2</span>');
    expect(html).not.toContain('javascript:');
    expect(facilityThumbHtml({ id: 8, name: 'Gym', photos: [] })).toBe('');
  });

  it('lists each facility with its thumbnail and price', () => {
    const html = facilityListHtml([spa, { id: 8, name: 'Gym', price: 500, rate_unit: 'per_booking', photos: [] }]);
    expect(html).toContain('Facilities you can add');
    expect(html.match(/class="fac-thumb"/g)).toHaveLength(1);
    expect(html).toContain('KES 3,500 per guest');
    expect(html).toContain('KES 500 per booking');
  });
});
