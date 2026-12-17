import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

// A town BnB in Nakuru gets 'lake' from its county (server/stayVibe.js).
// An admin can move it to the BnBs category without touching data by hand.
async function makeStay(owner, overrides = {}) {
  const [{ id }] = await db('listings').insert({
    slug: 'bnb-move-' + Date.now() + Math.random(), title: 'Nakuru Town BnB', type: 'stay',
    county: 'Nakuru', town: 'Nakuru', price: 3500, agent_id: owner.user.id, status: 'live', stay_vibe: 'lake', ...overrides,
  }).returning('id');
  return id;
}

const move = (id, token, stay_vibe) => request(app).patch(`/api/admin/listings/${id}/stay-category`)
  .set('Authorization', `Bearer ${token}`).send({ stay_vibe });

describe('PATCH /api/admin/listings/:id/stay-category', () => {
  it('moves a stay into BnBs, logs it, tells the host, and the BnBs filter then finds it', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const host = await makeAuthedUser({ role: 'host' });
    const id = await makeStay(host);

    const res = await move(id, admin.token, 'bnb');
    expect(res.status).toBe(200);
    expect(res.body.stay_vibe).toBe('bnb');
    expect((await db('listings').where({ id }).first()).stay_vibe).toBe('bnb');

    const log = await db('admin_audit_log').where({ action: 'listing.stay_category', target_id: id }).first();
    expect(log).toBeTruthy();
    expect(log.admin_id).toBe(admin.user.id);
    const details = typeof log.details === 'string' ? JSON.parse(log.details) : log.details;
    expect(details).toEqual({ from: 'lake', to: 'bnb' });

    const note = await db('notifications').where({ user_id: host.user.id }).first();
    expect(note.text).toMatch(/now shows under BnBs/);

    const bnbs = await request(app).get('/api/listings?type=stay&stay_vibe=bnb');
    expect(bnbs.body.data.map(l => l.id)).toEqual([id]);
    const lake = await request(app).get('/api/listings?type=stay&stay_vibe=lake');
    expect(lake.body.data).toHaveLength(0);
  });

  it('can clear the category, and refuses unknown categories and non-stay listings', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const host = await makeAuthedUser({ role: 'host' });
    const id = await makeStay(host);
    expect((await move(id, admin.token, 'castle')).status).toBe(400);
    expect((await move(id, admin.token, null)).status).toBe(200);
    expect((await db('listings').where({ id }).first()).stay_vibe).toBeNull();

    const rental = await makeStay(host, { type: 'rent', stay_vibe: null });
    expect((await move(rental, admin.token, 'bnb')).status).toBe(409);
    expect((await move(999999, admin.token, 'bnb')).status).toBe(404);
  });

  it('is admin only', async () => {
    const host = await makeAuthedUser({ role: 'host' });
    const id = await makeStay(host);
    expect((await move(id, host.token, 'bnb')).status).toBe(403);
    expect((await db('listings').where({ id }).first()).stay_vibe).toBe('lake');
  });

  it('lets a host pick BnBs on the Add a Stay form', async () => {
    const host = await makeAuthedUser({ role: 'host' });
    const res = await request(app).post('/api/listings').set('Authorization', `Bearer ${host.token}`).send({
      title: 'Town Guesthouse', type: 'stay', county: 'Nakuru', town: 'Nakuru', price: 3000, stay_vibe: 'bnb',
    });
    expect(res.status).toBe(201);
    expect((await db('listings').where({ title: 'Town Guesthouse' }).first()).stay_vibe).toBe('bnb');
  });
});
