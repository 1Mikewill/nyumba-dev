import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';

// WI-42. Before this, a host had no enquiry signal and no per-booking list --
// only a monthly aggregate on the dashboard stats (GET /api/stays/ext/host-
// dashboard, already covered elsewhere). Covers: the new bookings-list route,
// the real notification fired on stay-booking creation (and the preference
// that gates it, same shape as tests/landlord-notification-preferences.test.js),
// and the new preferences route this feature needed of its own.

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

let seq = 0;
async function makeStayListing(hostId, overrides = {}) {
  seq += 1;
  const [{ id }] = await db('listings').insert({
    slug: `host-bk-${Date.now()}-${seq}`, title: `Stay ${seq}`, type: 'stay',
    county: 'Nairobi', town: 'Kilimani', price: 8000, nightly_rate: 8000,
    agent_id: hostId, status: 'live', ...overrides,
  }).returning('id');
  return id;
}

describe('GET /api/stays/ext/host-dashboard/bookings', () => {
  it("returns only the caller's own stay listings' bookings, newest first, with guest info", async () => {
    const { user: host, token: hostToken } = await makeAuthedUser({ role: 'host' });
    const listingId = await makeStayListing(host.id, { title: 'Cozy Studio' });
    const { user: guest, token: guestToken } = await makeAuthedUser({ role: 'buyer', name: 'Real Guest' });

    const bookRes = await request(app).post('/api/bookings').set('Authorization', `Bearer ${guestToken}`)
      .send({ listing_id: listingId, type: 'stay', check_in: '2026-11-01', check_out: '2026-11-03', guests: 2 });
    expect(bookRes.status).toBe(201);

    const res = await request(app).get('/api/stays/ext/host-dashboard/bookings').set('Authorization', `Bearer ${hostToken}`);
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0]).toMatchObject({ listing_title: 'Cozy Studio', guest_name: 'Real Guest', status: 'pending', payment_status: 'unpaid' });
  });

  it("never leaks another host's bookings", async () => {
    const { user: hostA, token: tokenA } = await makeAuthedUser({ role: 'host' });
    const { user: hostB } = await makeAuthedUser({ role: 'host' });
    const listingB = await makeStayListing(hostB.id);
    const { token: guestToken } = await makeAuthedUser({ role: 'buyer' });
    await request(app).post('/api/bookings').set('Authorization', `Bearer ${guestToken}`)
      .send({ listing_id: listingB, type: 'stay', check_in: '2026-11-01', check_out: '2026-11-02' });

    const res = await request(app).get('/api/stays/ext/host-dashboard/bookings').set('Authorization', `Bearer ${tokenA}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  it('includes a booking against a listing the host has since delisted (pipeline visibility, not an income figure)', async () => {
    const { user: host, token: hostToken } = await makeAuthedUser({ role: 'host' });
    const listingId = await makeStayListing(host.id);
    const { token: guestToken } = await makeAuthedUser({ role: 'buyer' });
    await request(app).post('/api/bookings').set('Authorization', `Bearer ${guestToken}`)
      .send({ listing_id: listingId, type: 'stay', check_in: '2026-11-01', check_out: '2026-11-02' });
    await db('listings').where({ id: listingId }).update({ status: 'paused' });

    const res = await request(app).get('/api/stays/ext/host-dashboard/bookings').set('Authorization', `Bearer ${hostToken}`);
    expect(res.body).toHaveLength(1);
  });

  it('requires authentication', async () => {
    expect((await request(app).get('/api/stays/ext/host-dashboard/bookings')).status).toBe(401);
  });
});

describe('a stay booking notifies the host (the "enquiry" signal)', () => {
  it('fires on creation, before payment -- not just once paid', async () => {
    const { user: host } = await makeAuthedUser({ role: 'host' });
    const listingId = await makeStayListing(host.id, { title: 'Signal Studio' });
    const { token: guestToken } = await makeAuthedUser({ role: 'buyer' });

    const res = await request(app).post('/api/bookings').set('Authorization', `Bearer ${guestToken}`)
      .send({ listing_id: listingId, type: 'stay', check_in: '2026-11-01', check_out: '2026-11-02' });
    expect(res.status).toBe(201);

    const notif = await db('notifications').where({ user_id: host.id, type: 'new_booking_received' }).first();
    expect(notif).toBeTruthy();
    expect(notif.text).toMatch(/Signal Studio/);
  });

  it('"Notify me of new bookings" off stops the notification', async () => {
    const { user: host, token: hostToken } = await makeAuthedUser({ role: 'host' });
    const listingId = await makeStayListing(host.id);
    const { token: guestToken } = await makeAuthedUser({ role: 'buyer' });

    await request(app).put('/api/stays/ext/host-dashboard/notification-preferences')
      .set('Authorization', `Bearer ${hostToken}`).send({ new_booking_received: false });

    const res = await request(app).post('/api/bookings').set('Authorization', `Bearer ${guestToken}`)
      .send({ listing_id: listingId, type: 'stay', check_in: '2026-11-01', check_out: '2026-11-02' });
    expect(res.status).toBe(201);
    expect(await db('notifications').where({ user_id: host.id }).count('id as n').first().then(r => Number(r.n))).toBe(0);
  });

  it('never notifies on a rent or land booking (unchanged -- those already use the Pipeline lead)', async () => {
    const { user: landlord } = await makeAuthedUser({ role: 'landlord' });
    seq += 1;
    const [{ id: listingId }] = await db('listings').insert({
      slug: `host-bk-rent-${Date.now()}-${seq}`, title: 'Rent Unit', type: 'rent',
      county: 'Nairobi', town: 'Kilimani', price: 30000, agent_id: landlord.id, status: 'live',
    }).returning('id');
    const { token: tenantToken } = await makeAuthedUser({ role: 'buyer' });

    const res = await request(app).post('/api/bookings').set('Authorization', `Bearer ${tenantToken}`)
      .send({ listing_id: listingId, type: 'rent' });
    expect(res.status).toBe(201);
    expect(await db('notifications').where({ user_id: landlord.id, type: 'new_booking_received' }).first()).toBeFalsy();
  });
});

describe('GET/PUT /api/stays/ext/host-dashboard/notification-preferences', () => {
  it('defaults new_booking_received to true for a host who has never saved any', async () => {
    const { token } = await makeAuthedUser({ role: 'host' });
    const res = await request(app).get('/api/stays/ext/host-dashboard/notification-preferences').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.new_booking_received).toBe(true);
  });

  it('persists a save and a later read reflects it', async () => {
    const { token } = await makeAuthedUser({ role: 'host' });
    const put = await request(app).put('/api/stays/ext/host-dashboard/notification-preferences')
      .set('Authorization', `Bearer ${token}`).send({ new_booking_received: false });
    expect(put.body.new_booking_received).toBe(false);

    const get = await request(app).get('/api/stays/ext/host-dashboard/notification-preferences').set('Authorization', `Bearer ${token}`);
    expect(get.body.new_booking_received).toBe(false);
  });

  it('requires authentication', async () => {
    expect((await request(app).get('/api/stays/ext/host-dashboard/notification-preferences')).status).toBe(401);
  });
});
