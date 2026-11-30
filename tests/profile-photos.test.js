import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import * as cloud from 'cloudinary';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';
import { sniffImageType } from '../server/routes/avatars.js';

// Cloudinary is replaced with a stub: no real uploads happen in tests. The stub returns
// an approved moderation result unless a test changes it through __setNextUpload.
vi.mock('cloudinary', () => {
  let next = { moderation: [{ status: 'approved' }] };
  const destroy = vi.fn(async () => ({ result: 'ok' }));
  return {
    v2: {
      config: () => {},
      uploader: {
        upload_stream: (_opts, cb) => ({
          end: () => cb(null, {
            secure_url: 'https://res.cloudinary.com/demo/image/upload/omari/avatars/photo.jpg',
            public_id: 'omari/avatars/photo',
            ...next,
          }),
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

async function verifiedAgent(extra = {}) {
  const { user, token } = await makeAuthedUser({ role: 'agent', ...extra });
  await db('agents').insert({ user_id: user.id, verified: true });
  return { user, token };
}

function uploadAs(token, buffer = JPEG, filename = 'me.jpg', contentType = 'image/jpeg') {
  return request(app).post('/api/avatars').set('Authorization', `Bearer ${token}`).attach('photo', buffer, { filename, contentType });
}

describe('sniffImageType', () => {
  it('recognises JPG, PNG and WebP by their first bytes', () => {
    expect(sniffImageType(JPEG)).toBe('jpeg');
    expect(sniffImageType(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20)]))).toBe('png');
    expect(sniffImageType(Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('WEBP'), Buffer.alloc(20)]))).toBe('webp');
  });

  it('rejects anything else, whatever the file name says', () => {
    expect(sniffImageType(Buffer.from('<script>alert(1)</script>'))).toBeNull();
  });
});

describe('who can add a profile photo', () => {
  it('blocks buyers', async () => {
    const { token } = await makeAuthedUser({ role: 'buyer' });
    const res = await uploadAs(token);
    expect(res.status).toBe(403);
  });

  it('blocks landlords and hosts', async () => {
    for (const role of ['landlord', 'host']) {
      const { token } = await makeAuthedUser({ role });
      const res = await uploadAs(token);
      expect(res.status).toBe(403);
    }
  });

  // The signup form uploads a photo straight after registering, before any
  // verification -- the photo only shows publicly where the profile does,
  // and the public agent/provider lists only include verified profiles.
  it('lets an agent upload right after signing up, before verification', async () => {
    const { user, token } = await makeAuthedUser({ role: 'agent' });
    await db('agents').insert({ user_id: user.id, verified: false });
    const res = await uploadAs(token);
    expect(res.status).toBe(200);
    expect((await db('users').where({ id: user.id }).first()).avatar_url).toBe(res.body.avatar_url);
  });

  it('lets a service provider upload right after signing up, before verification', async () => {
    const { user, token } = await makeAuthedUser({ role: 'provider' });
    await db('service_providers').insert({ user_id: user.id, name: 'New Provider', phone: '0700111222', verified: false });
    const res = await uploadAs(token);
    expect(res.status).toBe(200);
  });

  it('still runs moderation on an unverified upload', async () => {
    const { user, token } = await makeAuthedUser({ role: 'agent' });
    cloud.__setNextUpload({ moderation: [{ status: 'rejected' }] });
    const res = await uploadAs(token);
    expect(res.status).toBe(422);
    expect((await db('users').where({ id: user.id }).first()).avatar_url).toBeNull();
  });

  it('lets a verified agent upload, and records the upload', async () => {
    const { user, token } = await verifiedAgent();
    const res = await uploadAs(token);
    expect(res.status).toBe(200);
    expect(res.body.avatar_url).toMatch(/^https:\/\/res\.cloudinary\.com\//);
    const row = await db('users').where({ id: user.id }).first();
    expect(row.avatar_url).toBe(res.body.avatar_url);
    const event = await db('avatar_events').where({ user_id: user.id, action: 'uploaded' }).first();
    expect(event.file_hash).toHaveLength(64);
  });
});

describe('automatic checks at upload', () => {
  it('refuses a file that is not a real JPG, PNG or WebP', async () => {
    const { token } = await verifiedAgent();
    const res = await uploadAs(token, Buffer.from('not an image at all, just text'), 'photo.jpg', 'image/jpeg');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/not a JPG, PNG or WebP/);
  });

  it('refuses a photo that moderation does not approve, and keeps nothing', async () => {
    const { user, token } = await verifiedAgent();
    cloud.__setNextUpload({ moderation: [{ status: 'rejected' }] });
    const res = await uploadAs(token);
    expect(res.status).toBe(422);
    const row = await db('users').where({ id: user.id }).first();
    expect(row.avatar_url).toBeNull();
    expect(cloud.__destroy).toHaveBeenCalledWith('omari/avatars/photo');
  });
});

describe('reporting a photo', () => {
  async function agentWithPhoto() {
    const agent = await verifiedAgent();
    await db('users').where({ id: agent.user.id }).update({ avatar_url: 'https://example.com/a.jpg', avatar_public_id: 'omari/avatars/a' });
    return agent;
  }

  it('lets another signed-in user report it once', async () => {
    const agent = await agentWithPhoto();
    const { token } = await makeAuthedUser({ role: 'buyer' });
    const first = await request(app).post(`/api/avatars/${agent.user.id}/report`).set('Authorization', `Bearer ${token}`).send({ reason: 'Not a real headshot' });
    expect(first.status).toBe(201);
    const again = await request(app).post(`/api/avatars/${agent.user.id}/report`).set('Authorization', `Bearer ${token}`).send({});
    expect(again.status).toBe(200);
    expect(await db('avatar_reports').where({ owner_user_id: agent.user.id, status: 'open' }).count('id as n').first().then(r => Number(r.n))).toBe(1);
  });

  it('does not let people report their own photo, or a user with no photo', async () => {
    const agent = await agentWithPhoto();
    const own = await request(app).post(`/api/avatars/${agent.user.id}/report`).set('Authorization', `Bearer ${agent.token}`).send({});
    expect(own.status).toBe(400);
    const { user: plain, token: plainToken } = await makeAuthedUser({ role: 'buyer' });
    const none = await request(app).post(`/api/avatars/${plain.id}/report`).set('Authorization', `Bearer ${agent.token}`).send({});
    expect(none.status).toBe(404);
  });
});

describe('admin review of reported photos', () => {
  async function reportedAgent() {
    const agent = await verifiedAgent();
    await db('users').where({ id: agent.user.id }).update({ avatar_url: 'https://example.com/a.jpg', avatar_public_id: 'omari/avatars/a' });
    const { token: reporterToken } = await makeAuthedUser({ role: 'buyer' });
    await request(app).post(`/api/avatars/${agent.user.id}/report`).set('Authorization', `Bearer ${reporterToken}`).send({ reason: 'Logo, not a person' });
    return agent;
  }

  it('is closed to non-admins', async () => {
    const { token } = await makeAuthedUser({ role: 'buyer' });
    const res = await request(app).get('/api/admin/avatar-reports').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
  });

  it('lists reported photos with their reasons', async () => {
    const agent = await reportedAgent();
    const { token } = await makeAuthedUser({ role: 'admin' });
    const res = await request(app).get('/api/admin/avatar-reports').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    const row = res.body.find(r => r.user_id === agent.user.id);
    expect(Number(row.open_reports)).toBe(1);
    expect(row.reasons).toEqual(['Logo, not a person']);
  });

  it('removes a photo as a first strike, and turns uploads off on the second', async () => {
    const agent = await reportedAgent();
    const { token } = await makeAuthedUser({ role: 'admin' });

    const first = await request(app).post(`/api/admin/avatar-reports/${agent.user.id}/remove`).set('Authorization', `Bearer ${token}`);
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ strikes: 1, upload_blocked: false });
    expect(cloud.__destroy).toHaveBeenCalledWith('omari/avatars/a');

    // Put a photo back and remove it again: that is the second strike.
    await db('users').where({ id: agent.user.id }).update({ avatar_url: 'https://example.com/b.jpg', avatar_public_id: 'omari/avatars/b' });
    const second = await request(app).post(`/api/admin/avatar-reports/${agent.user.id}/remove`).set('Authorization', `Bearer ${token}`);
    expect(second.body).toMatchObject({ strikes: 2, upload_blocked: true });

    const retry = await uploadAs(agent.token);
    expect(retry.status).toBe(403);
    expect(retry.body.error).toMatch(/turned off/);
  });

  it('dismisses reports and leaves the photo up', async () => {
    const agent = await reportedAgent();
    const { token } = await makeAuthedUser({ role: 'admin' });
    const res = await request(app).post(`/api/admin/avatar-reports/${agent.user.id}/dismiss`).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.dismissed).toBe(1);
    const row = await db('users').where({ id: agent.user.id }).first();
    expect(row.avatar_url).toBe('https://example.com/a.jpg');
    expect(await db('avatar_reports').where({ owner_user_id: agent.user.id, status: 'open' }).count('id as n').first().then(r => Number(r.n))).toBe(0);
  });
});
