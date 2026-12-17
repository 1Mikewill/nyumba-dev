import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';

// Keeping linked videos honest (owner request 2026-12-17, server/videoTrust.js):
// consent to add, verified listings only, reports hide a video until an admin
// looks, and a weekly check hides dead links and ones whose account changed.

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');
const { checkVideoLinks, lookupVideo, oembedUrlFor } = await import('../server/videoTrust.js');
const { videoStatusText, videoTrustNote } = await import('../src/js/video-trust.js');

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

const auth = token => ({ Authorization: `Bearer ${token}` });
let seq = 0;
async function stayWithVideo({ verified = true } = {}) {
  seq += 1;
  const host = await makeAuthedUser({ role: 'host' });
  const [{ id: listingId }] = await db('listings').insert({
    slug: `trust-${seq}-${Date.now()}`, title: `Trust Stay ${seq}`, type: 'stay', county: 'Nairobi', town: 'Kilimani',
    price: 5000, nightly_rate: 5000, agent_id: host.user.id, status: 'live', verified,
  }).returning('id');
  const add = await request(app).post('/api/stays/ext/host-dashboard/videos').set(auth(host.token))
    .send({ listing_id: listingId, url: `https://youtu.be/vid${seq}`, consent: true });
  expect(add.status).toBe(201);
  return { host, listingId, videoId: add.body.id };
}
const publicVideos = async id => (await request(app).get(`/api/listings/${id}`)).body.videos;

describe('adding a video', () => {
  it('needs the owner to confirm it is theirs and everyone in it agreed', async () => {
    const host = await makeAuthedUser({ role: 'host' });
    const [{ id }] = await db('listings').insert({ slug: `c-${Date.now()}`, title: 'C', type: 'stay', county: 'Nairobi', town: 'Kilimani', price: 1, agent_id: host.user.id, status: 'live' }).returning('id');
    const res = await request(app).post('/api/stays/ext/host-dashboard/videos').set(auth(host.token)).send({ listing_id: id, url: 'https://youtu.be/abc' });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain('everyone in it agreed');
  });
});

describe('who sees stay videos', () => {
  it('only shows them on a verified listing, and tells the host why', async () => {
    const { host, listingId } = await stayWithVideo({ verified: false });
    expect(await publicVideos(listingId)).toEqual([]);
    const mine = await request(app).get('/api/stays/ext/host-dashboard/videos').set(auth(host.token));
    expect(mine.body[0]).toMatchObject({ status: 'live', listing_verified: false });
    expect(videoStatusText('live', { verified: false })).toBe('Shows once this listing’s ownership is verified');
    await db('listings').where({ id: listingId }).update({ verified: true });
    expect(await publicVideos(listingId)).toHaveLength(1);
  });
});

describe('reporting a video', () => {
  it('hides it at once, an admin restores it, and the owner cannot dodge a report by deleting it', async () => {
    const { host, listingId, videoId } = await stayWithVideo();
    const guest = await makeAuthedUser({ role: 'buyer' });
    const admin = await makeAuthedUser({ role: 'admin' });

    expect((await request(app).post('/api/video-reports').send({ kind: 'listing', video_id: videoId })).status).toBe(401);
    expect((await request(app).post('/api/video-reports').set(auth(host.token)).send({ kind: 'listing', video_id: videoId })).status).toBe(400);
    const rep = await request(app).post('/api/video-reports').set(auth(guest.token)).send({ kind: 'listing', video_id: videoId, reason: 'Not this house' });
    expect(rep.status).toBe(201);
    expect(await publicVideos(listingId)).toEqual([]);

    const del = await request(app).delete(`/api/stays/ext/host-dashboard/videos/${videoId}`).set(auth(host.token));
    expect(del.status).toBe(409);

    const counts = await request(app).get('/api/admin/pending-counts').set(auth(admin.token));
    expect(counts.body.video_reports).toBe(1);
    const queue = await request(app).get('/api/admin/video-reports').set(auth(admin.token));
    expect(queue.body).toHaveLength(1);
    expect(queue.body[0]).toMatchObject({ kind: 'listing', video_id: videoId, owner: { id: host.user.id } });
    expect(queue.body[0].reports[0]).toMatchObject({ reason: 'Not this house' });

    expect((await request(app).post(`/api/admin/video-reports/listing/${videoId}/restore`).set(auth(admin.token))).status).toBe(200);
    expect(await publicVideos(listingId)).toHaveLength(1);
    expect((await request(app).get('/api/admin/pending-counts').set(auth(admin.token))).body.video_reports).toBe(0);
  });

  it('an admin removing it keeps it off and tells the owner', async () => {
    const { host, listingId, videoId } = await stayWithVideo();
    const guest = await makeAuthedUser({ role: 'buyer' });
    const admin = await makeAuthedUser({ role: 'admin' });
    await request(app).post('/api/video-reports').set(auth(guest.token)).send({ kind: 'listing', video_id: videoId });
    expect((await request(app).post(`/api/admin/video-reports/listing/${videoId}/remove`).set(auth(admin.token))).status).toBe(200);
    expect(await publicVideos(listingId)).toEqual([]);
    expect((await db('listing_videos').where({ id: videoId }).first()).status).toBe('removed');
    expect(await db('notifications').where({ user_id: host.user.id, type: 'video_link_removed' }).first()).toBeTruthy();
    // Re-adding the same link is refused while the removed one stays.
    const again = await request(app).post('/api/stays/ext/host-dashboard/videos').set(auth(host.token))
      .send({ listing_id: listingId, url: (await db('listing_videos').where({ id: videoId }).first()).url, consent: true });
    expect(again.status).toBe(409);
  });

  it('works on a provider portfolio too', async () => {
    const user = await makeAuthedUser({ role: 'provider' });
    const [{ id: providerId }] = await db('service_providers').insert({ user_id: user.user.id, name: 'Wekesa Electric', phone: '0712345678', skills: JSON.stringify(['electrical']), verified: true, available: true }).returning('id');
    const add = await request(app).post(`/api/services/market/providers/${providerId}/portfolio/videos`).set(auth(user.token))
      .send({ url: 'https://www.tiktok.com/@wekesa/video/7301234567890', consent: true });
    expect(add.status).toBe(201);
    const videoId = add.body.videos[0].id;
    const guest = await makeAuthedUser({ role: 'buyer' });
    expect((await request(app).post('/api/video-reports').set(auth(guest.token)).send({ kind: 'portfolio', video_id: videoId })).status).toBe(201);
    const pub = await request(app).get(`/api/services/market/providers/${providerId}/portfolio`);
    expect(pub.body.videos).toEqual([]);
    const own = await request(app).get('/api/services/market/providers/me/portfolio').set(auth(user.token));
    expect(own.body.videos[0].status).toBe('reported');
  });
});

describe('the weekly check', () => {
  const reply = (status, body = {}) => async () => ({ status, ok: status >= 200 && status < 300, json: async () => body });

  it('remembers who posted a video, then hides it and raises a report if that changes', async () => {
    const { listingId, videoId } = await stayWithVideo();
    expect(await checkVideoLinks(db, { fetchImpl: reply(200, { author_name: 'Teirah Stays' }) })).toEqual({ ok: 1 });
    expect((await db('listing_videos').where({ id: videoId }).first()).author_name).toBe('Teirah Stays');

    // Nothing is due again until a week has passed.
    expect(await checkVideoLinks(db, { fetchImpl: reply(200, { author_name: 'Someone Else' }) })).toEqual({});
    const later = new Date(Date.now() + 8 * 24 * 3600 * 1000);
    expect(await checkVideoLinks(db, { fetchImpl: reply(200, { author_name: 'Someone Else' }), now: later })).toEqual({ author_changed: 1 });
    expect(await publicVideos(listingId)).toEqual([]);
    const report = await db('video_reports').where({ kind: 'listing', video_id: videoId }).first();
    expect(report).toMatchObject({ reporter_id: null, status: 'open' });
    expect(report.reason).toContain('Someone Else');
  });

  it('hides a video after two "not found" answers in a row, and tells the owner', async () => {
    const { host, listingId, videoId } = await stayWithVideo();
    const week = n => new Date(Date.now() + n * 8 * 24 * 3600 * 1000);
    expect(await checkVideoLinks(db, { fetchImpl: reply(404) })).toEqual({ gone_once: 1 });
    expect(await publicVideos(listingId)).toHaveLength(1);
    expect(await checkVideoLinks(db, { fetchImpl: reply(404), now: week(1) })).toEqual({ dead: 1 });
    expect(await publicVideos(listingId)).toEqual([]);
    expect(await db('notifications').where({ user_id: host.user.id, type: 'video_link_dead' }).first()).toBeTruthy();
    expect((await db('listing_videos').where({ id: videoId }).first()).status).toBe('dead');
  });

  it('never hides a video because the platform was down', async () => {
    const { listingId } = await stayWithVideo();
    await checkVideoLinks(db, { fetchImpl: reply(503) });
    await checkVideoLinks(db, { fetchImpl: async () => { throw new Error('offline'); }, now: new Date(Date.now() + 8 * 24 * 3600 * 1000) });
    expect(await publicVideos(listingId)).toHaveLength(1);
  });

  it('leaves Instagram and Facebook unchecked without a Meta token', async () => {
    delete process.env.META_OEMBED_TOKEN;
    expect(oembedUrlFor('instagram', 'https://www.instagram.com/reel/x/')).toBeNull();
    expect(await lookupVideo('facebook', 'https://fb.watch/x')).toEqual({ state: 'unknown' });
    expect(oembedUrlFor('youtube', 'https://youtu.be/x')).toMatch(/^https:\/\/www\.youtube\.com\/oembed/);
  });
});

describe('what visitors read', () => {
  it('says the videos are not checked and to pay through OMARI', () => {
    expect(videoTrustNote('host')).toMatch(/not checked by OMARI.*pay through OMARI/);
    expect(videoTrustNote('provider')).toMatch(/provider’s own videos/);
  });
});
