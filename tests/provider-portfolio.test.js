import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import * as cloud from 'cloudinary';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';
import { parseVideoLink, PORTFOLIO_MAX_PHOTOS, PORTFOLIO_MAX_VIDEOS } from '../server/routes/provider-portfolio.js';

// Cloudinary is stubbed: no real uploads. Each upload gets a unique public_id
// and an approved moderation result unless a test changes it.
vi.mock('cloudinary', () => {
  let next = { moderation: [{ status: 'approved' }] };
  let seq = 0;
  const destroy = vi.fn(async () => ({ result: 'ok' }));
  return {
    v2: {
      config: () => {},
      uploader: {
        upload_stream: (_opts, cb) => ({
          end: () => {
            seq += 1;
            cb(null, { secure_url: `https://res.cloudinary.com/demo/image/upload/omari/portfolio/work-${seq}.jpg`, public_id: `omari/portfolio/work-${seq}`, ...next });
          },
        }),
        destroy,
      },
    },
    __setNextUpload: (value) => { next = value; },
    __destroy: destroy,
  };
});

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60)]);

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => {
  await truncateAll();
  cloud.__setNextUpload({ moderation: [{ status: 'approved' }] });
  cloud.__destroy.mockClear();
});

async function makeProvider(overrides = {}) {
  const owner = await makeAuthedUser({ role: 'provider' });
  const [{ id }] = await db('service_providers').insert({
    user_id: owner.user.id, name: 'Wekesa Pumuwani', phone: '0712345678',
    skills: JSON.stringify(['plumbing']), verified: true, available: true, ...overrides,
  }).returning('id');
  return { providerId: id, owner };
}

function addPhotos(token, providerId, count = 1, buffer = JPEG) {
  let req = request(app).post(`/api/services/market/providers/${providerId}/portfolio/photos`).set('Authorization', `Bearer ${token}`);
  for (let i = 0; i < count; i++) req = req.attach('photos', buffer, { filename: `work-${i}.jpg`, contentType: 'image/jpeg' });
  return req;
}

function addVideo(token, providerId, url, caption) {
  return request(app).post(`/api/services/market/providers/${providerId}/portfolio/videos`).set('Authorization', `Bearer ${token}`).send({ url, caption, consent: true });
}

describe('parseVideoLink', () => {
  it('accepts TikTok, YouTube and Instagram links and normalises them to https', () => {
    expect(parseVideoLink('https://www.tiktok.com/@wekesa/video/7301234567890')).toEqual({ url: 'https://www.tiktok.com/@wekesa/video/7301234567890', platform: 'tiktok' });
    expect(parseVideoLink('https://vm.tiktok.com/ZMabc123/')).toEqual({ url: 'https://vm.tiktok.com/ZMabc123/', platform: 'tiktok' });
    expect(parseVideoLink('http://youtube.com/watch?v=dQw4w9WgXcQ#t=10')).toEqual({ url: 'https://youtube.com/watch?v=dQw4w9WgXcQ', platform: 'youtube' });
    expect(parseVideoLink('https://m.youtube.com/shorts/abc123')).toEqual({ url: 'https://m.youtube.com/shorts/abc123', platform: 'youtube' });
    expect(parseVideoLink('youtu.be/dQw4w9WgXcQ')).toEqual({ url: 'https://youtu.be/dQw4w9WgXcQ', platform: 'youtube' });
    expect(parseVideoLink(' https://www.instagram.com/reel/Cx1abc/ ')).toEqual({ url: 'https://www.instagram.com/reel/Cx1abc/', platform: 'instagram' });
  });

  it('refuses everything else', () => {
    for (const bad of [
      '', null, 42, 'not a link', 'javascript:alert(1)', 'https://evil.example/video', 'https://tiktok.com.evil.example/x',
      'https://www.youtube.com/', 'https://www.youtube.com/watch', 'https://user:pass@www.tiktok.com/@x/video/1',
      'https://www.tiktok.com:8443/@x/video/1', 'ftp://www.youtube.com/watch?v=x', `https://youtu.be/${'a'.repeat(600)}`,
    ]) {
      expect(parseVideoLink(bad), String(bad)).toBeNull();
    }
  });
});

describe('managing a portfolio', () => {
  it('lets the provider add a video link, and lists it', async () => {
    const { providerId, owner } = await makeProvider();
    const res = await addVideo(owner.token, providerId, 'https://www.tiktok.com/@wekesa/video/7301234567890', 'Rewiring a kitchen in Kilimani');
    expect(res.status).toBe(201);
    // The provider's own view carries each video's status (server/videoTrust.js).
    expect(res.body.videos).toEqual([{ id: expect.any(Number), url: 'https://www.tiktok.com/@wekesa/video/7301234567890', platform: 'tiktok', caption: 'Rewiring a kitchen in Kilimani', status: 'live' }]);
  });

  it('refuses links that are not TikTok, YouTube or Instagram, duplicates, and more than the limit', async () => {
    const { providerId, owner } = await makeProvider();
    expect((await addVideo(owner.token, providerId, 'https://evil.example/video')).status).toBe(400);
    expect((await addVideo(owner.token, providerId, 'https://youtu.be/abc')).status).toBe(201);
    expect((await addVideo(owner.token, providerId, 'https://youtu.be/abc')).status).toBe(409);
    for (let i = 1; i < PORTFOLIO_MAX_VIDEOS; i++) expect((await addVideo(owner.token, providerId, `https://youtu.be/v${i}`)).status).toBe(201);
    const over = await addVideo(owner.token, providerId, 'https://youtu.be/one-too-many');
    expect(over.status).toBe(400);
    expect(over.body.error).toBe(`You already have ${PORTFOLIO_MAX_VIDEOS} video links. Remove one to add another.`);
  });

  it('keeps approved photos and refuses ones moderation does not approve', async () => {
    const { providerId, owner } = await makeProvider();
    const ok = await addPhotos(owner.token, providerId, 2);
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ added: 2, refused: 0 });
    expect(ok.body.photos).toHaveLength(2);

    cloud.__setNextUpload({ moderation: [{ status: 'rejected' }] });
    const refused = await addPhotos(owner.token, providerId, 1);
    expect(refused.status).toBe(422);
    expect(refused.body.error).toBe('These photos were not accepted. Use clear photos of your own work.');
    expect(cloud.__destroy).toHaveBeenCalledTimes(1);
    expect(await db('provider_portfolio').where({ provider_id: providerId }).count('* as n').first()).toEqual({ n: '2' });
  });

  it('refuses files that are not real images, and more photos than the limit', async () => {
    const { providerId, owner } = await makeProvider();
    const notImage = await addPhotos(owner.token, providerId, 1, Buffer.from('<script>alert(1)</script>'));
    expect(notImage.status).toBe(400);

    for (let i = 0; i < PORTFOLIO_MAX_PHOTOS; i += 6) expect((await addPhotos(owner.token, providerId, 6)).status).toBe(200);
    const over = await addPhotos(owner.token, providerId, 1);
    expect(over.status).toBe(400);
    expect(over.body.error).toBe(`You already have ${PORTFOLIO_MAX_PHOTOS} photos. Remove one to add another.`);
  });

  it('removes an item, deleting the stored copy of a photo', async () => {
    const { providerId, owner } = await makeProvider();
    const added = await addPhotos(owner.token, providerId, 1);
    const photoId = added.body.photos[0].id;
    const res = await request(app).delete(`/api/services/market/providers/${providerId}/portfolio/${photoId}`).set('Authorization', `Bearer ${owner.token}`);
    expect(res.status).toBe(200);
    expect(res.body.photos).toEqual([]);
    expect(cloud.__destroy).toHaveBeenCalledWith('omari/portfolio/work-' + added.body.photos[0].url.match(/work-(\d+)/)[1]);
  });

  it('only the provider or an admin can change it', async () => {
    const { providerId, owner } = await makeProvider();
    const stranger = await makeAuthedUser({ role: 'buyer' });
    const otherProvider = await makeAuthedUser({ role: 'provider' });
    const admin = await makeAuthedUser({ role: 'admin' });
    expect((await addVideo(stranger.token, providerId, 'https://youtu.be/x')).status).toBe(403);
    expect((await addVideo(otherProvider.token, providerId, 'https://youtu.be/x')).status).toBe(403);
    expect((await addPhotos(stranger.token, providerId, 1)).status).toBe(403);
    expect((await request(app).post(`/api/services/market/providers/${providerId}/portfolio/videos`).send({ url: 'https://youtu.be/x' })).status).toBe(401);

    const added = await addVideo(owner.token, providerId, 'https://youtu.be/x');
    const itemId = added.body.videos[0].id;
    expect((await request(app).delete(`/api/services/market/providers/${providerId}/portfolio/${itemId}`).set('Authorization', `Bearer ${stranger.token}`)).status).toBe(403);
    expect((await request(app).delete(`/api/services/market/providers/${providerId}/portfolio/${itemId}`).set('Authorization', `Bearer ${admin.token}`)).status).toBe(200);
  });
});

describe('who can see a portfolio', () => {
  it('is public for a verified provider', async () => {
    const { providerId, owner } = await makeProvider();
    await addVideo(owner.token, providerId, 'https://youtu.be/abc');
    await addPhotos(owner.token, providerId, 1);
    const res = await request(app).get(`/api/services/market/providers/${providerId}/portfolio`);
    expect(res.status).toBe(200);
    expect(res.body.name).toBe('Wekesa Pumuwani');
    expect(res.body.photos).toHaveLength(1);
    expect(res.body.videos).toHaveLength(1);
  });

  it('is hidden from the public until the provider is verified, but the provider can manage it', async () => {
    const { providerId, owner } = await makeProvider({ verified: false });
    await addVideo(owner.token, providerId, 'https://youtu.be/abc');
    expect((await request(app).get(`/api/services/market/providers/${providerId}/portfolio`)).status).toBe(404);
    const mine = await request(app).get('/api/services/market/providers/me/portfolio').set('Authorization', `Bearer ${owner.token}`);
    expect(mine.status).toBe(200);
    expect(mine.body).toMatchObject({ provider_id: providerId, max_photos: PORTFOLIO_MAX_PHOTOS, max_videos: PORTFOLIO_MAX_VIDEOS });
    expect(mine.body.videos).toHaveLength(1);
  });

  it('gives the public provider list a count of work photos and videos for each card', async () => {
    const { providerId, owner } = await makeProvider();
    await addPhotos(owner.token, providerId, 3);
    await addVideo(owner.token, providerId, 'https://youtu.be/abc');
    const list = await request(app).get('/api/services/market/providers');
    const card = list.body.find(p => p.id === providerId);
    expect(card.portfolio_photos).toBe(3);
    expect(card.portfolio_videos).toBe(1);
  });
});
