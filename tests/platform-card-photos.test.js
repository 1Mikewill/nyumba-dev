import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

// GET /api/platform/card-photos feeds the homepage's "Browse by category"
// cards (real photos of live listings of each type) and "Our Home Services"
// cards (real photos of verified providers), replacing one stock photo per
// listing type and an emoji per service category. It must only ever return
// photos a visitor could already see on a public page.

let seq = 0;
async function addListing(agentId, overrides = {}) {
  seq += 1;
  const [{ id }] = await db('listings').insert({
    slug: `card-photo-${seq}-${Date.now()}`, title: `Listing ${seq}`, type: 'buy',
    county: 'Nairobi', town: 'Kilimani', price: 1000000, agent_id: agentId, status: 'live',
    ...overrides,
    photos: JSON.stringify(overrides.photos || []),
  }).returning('id');
  return id;
}

async function addProvider(overrides = {}, { avatar_url = null, avatar_blocked = false, suspended = false } = {}) {
  const { user } = await makeAuthedUser({ role: 'provider' });
  await db('users').where({ id: user.id }).update({ avatar_url, avatar_blocked, suspended });
  const [{ id }] = await db('service_providers').insert({
    user_id: user.id, name: 'Card Photo Provider', phone: '0700111222', verified: true, available: true,
    ...overrides,
    skills: JSON.stringify(overrides.skills || ['plumbing']),
  }).returning('id');
  return id;
}

async function addItem(providerId, overrides = {}) {
  await db('provider_services').insert({
    provider_id: providerId, name: 'Item', price: 1000, status: 'live',
    ...overrides,
    photos: JSON.stringify(overrides.photos || []),
  });
}

describe('GET /api/platform/card-photos', () => {
  it('is public and returns empty pools on an empty platform', async () => {
    const res = await request(app).get('/api/platform/card-photos');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ listings: { buy: [], rent: [], stay: [], land: [] }, providers: [] });
    expect(res.headers['cache-control']).toBe('public, max-age=60');
  });

  it('returns live listing photos under their own type, cover first', async () => {
    const { user } = await makeAuthedUser({ role: 'agent' });
    await addListing(user.id, { type: 'land', cover_photo: 'https://img.example/land-cover.jpg', photos: ['https://img.example/land-cover.jpg', 'https://img.example/land-2.jpg'] });
    await addListing(user.id, { type: 'stay', photos: ['https://img.example/stay-1.jpg'] });

    const res = await request(app).get('/api/platform/card-photos');
    expect(res.status).toBe(200);
    expect(res.body.listings.land).toEqual(['https://img.example/land-cover.jpg', 'https://img.example/land-2.jpg']);
    expect(res.body.listings.stay).toEqual(['https://img.example/stay-1.jpg']);
    expect(res.body.listings.buy).toEqual([]);
    expect(res.body.listings.rent).toEqual([]);
  });

  it('leaves out pending and rejected listings, and live listings with no photos', async () => {
    const { user } = await makeAuthedUser({ role: 'agent' });
    await addListing(user.id, { type: 'rent', status: 'pending', cover_photo: 'https://img.example/pending.jpg' });
    await addListing(user.id, { type: 'rent', status: 'rejected', photos: ['https://img.example/rejected.jpg'] });
    await addListing(user.id, { type: 'rent' }); // live, no photos
    await addListing(user.id, { type: 'rent', cover_photo: 'https://img.example/live.jpg' });

    const res = await request(app).get('/api/platform/card-photos');
    expect(res.body.listings.rent).toEqual(['https://img.example/live.jpg']);
  });

  it('caps each type at 8 photos, taking every listing\'s cover before anyone\'s second photo', async () => {
    const { user } = await makeAuthedUser({ role: 'agent' });
    for (let i = 0; i < 10; i++) {
      await addListing(user.id, { type: 'buy', cover_photo: `https://img.example/buy-${i}-cover.jpg`, photos: [`https://img.example/buy-${i}-extra.jpg`] });
    }

    const res = await request(app).get('/api/platform/card-photos');
    expect(res.body.listings.buy).toHaveLength(8);
    expect(res.body.listings.buy.every(url => url.endsWith('-cover.jpg'))).toBe(true);
    expect(new Set(res.body.listings.buy).size).toBe(8);
  });

  it('fills the pool from a single listing\'s own photos when that is all there is', async () => {
    const { user } = await makeAuthedUser({ role: 'agent' });
    await addListing(user.id, { type: 'land', photos: ['https://img.example/a.jpg', 'https://img.example/b.jpg', 'https://img.example/c.jpg'] });

    const res = await request(app).get('/api/platform/card-photos');
    expect(res.body.listings.land).toEqual(['https://img.example/a.jpg', 'https://img.example/b.jpg', 'https://img.example/c.jpg']);
  });

  it('drops photo URLs that are not http(s) or same-origin', async () => {
    const { user } = await makeAuthedUser({ role: 'agent' });
    await addListing(user.id, { type: 'buy', photos: ['javascript:alert(1)', '//evil.example/x.jpg', 'data:image/png;base64,AAAA', '/uploads/ok.jpg'] });

    const res = await request(app).get('/api/platform/card-photos');
    expect(res.body.listings.buy).toEqual(['/uploads/ok.jpg']);
  });

  it('returns a verified, available provider\'s profile photo and live item photos with their skills', async () => {
    const providerId = await addProvider({ skills: ['plumbing', 'electrical'] }, { avatar_url: 'https://img.example/pro-face.jpg' });
    await addItem(providerId, { cover_photo: 'https://img.example/pro-work.jpg', photos: ['https://img.example/pro-work.jpg'] });
    await addItem(providerId, { status: 'pending', cover_photo: 'https://img.example/pro-pending.jpg' });

    const res = await request(app).get('/api/platform/card-photos');
    expect(res.body.providers).toEqual([
      { skills: ['plumbing', 'electrical'], photos: ['https://img.example/pro-face.jpg', 'https://img.example/pro-work.jpg'] },
    ]);
  });

  it('leaves out unverified, unavailable and suspended providers, and providers with no photos', async () => {
    await addProvider({ verified: false }, { avatar_url: 'https://img.example/unverified.jpg' });
    await addProvider({ available: false }, { avatar_url: 'https://img.example/unavailable.jpg' });
    await addProvider({}, { avatar_url: 'https://img.example/suspended.jpg', suspended: true });
    await addProvider({}, {}); // verified and available, but no photo of any kind

    const res = await request(app).get('/api/platform/card-photos');
    expect(res.body.providers).toEqual([]);
  });

  it('never returns a profile photo blocked by an admin, but still returns that provider\'s live work photos', async () => {
    const providerId = await addProvider({ skills: ['cleaning'] }, { avatar_url: 'https://img.example/blocked-face.jpg', avatar_blocked: true });
    await addItem(providerId, { cover_photo: 'https://img.example/clean-room.jpg' });

    const res = await request(app).get('/api/platform/card-photos');
    expect(res.body.providers).toEqual([{ skills: ['cleaning'], photos: ['https://img.example/clean-room.jpg'] }]);
  });
});
