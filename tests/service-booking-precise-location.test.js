import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

async function makeProvider() {
  const { user } = await makeAuthedUser({ role: 'provider' });
  const [{ id: providerId }] = await db('service_providers').insert({
    user_id: user.id, name: 'Test Provider', phone: '0712345678',
    skills: JSON.stringify(['plumbing']), hourly_rate: 1500,
  }).returning('id');
  return providerId;
}

describe('POST /api/services/market/bookings -- precise pickup location', () => {
  it('stores pickup_lat/pickup_lng when the customer supplies a precise pin', async () => {
    const { token, user: customer } = await makeAuthedUser({ role: 'buyer' });
    const providerId = await makeProvider();

    const res = await request(app).post('/api/services/market/bookings').set('Authorization', `Bearer ${token}`)
      .send({ provider_id: providerId, service_category: 'plumbing', location: 'Kilimani, Nairobi', scheduled_at: '2026-10-01T10:00:00Z', pickup_lat: -1.2921, pickup_lng: 36.7819 });
    expect(res.status).toBe(201);

    const booking = await db('service_bookings').where({ id: res.body.id }).first();
    expect(Number(booking.pickup_lat)).toBeCloseTo(-1.2921, 4);
    expect(Number(booking.pickup_lng)).toBeCloseTo(36.7819, 4);

    const getRes = await request(app).get(`/api/services/market/bookings/${res.body.id}`).set('Authorization', `Bearer ${token}`);
    expect(getRes.status).toBe(200);
    expect(Number(getRes.body.pickup_lat)).toBeCloseTo(-1.2921, 4);
    expect(Number(getRes.body.pickup_lng)).toBeCloseTo(36.7819, 4);
  });

  it('leaves pickup_lat/pickup_lng null when the customer only typed free text -- the pre-existing, still-supported path', async () => {
    const { token } = await makeAuthedUser({ role: 'buyer' });
    const providerId = await makeProvider();

    const res = await request(app).post('/api/services/market/bookings').set('Authorization', `Bearer ${token}`)
      .send({ provider_id: providerId, service_category: 'plumbing', location: 'Somewhere vague', scheduled_at: '2026-10-01T10:00:00Z' });
    expect(res.status).toBe(201);

    const booking = await db('service_bookings').where({ id: res.body.id }).first();
    expect(booking.pickup_lat).toBeNull();
    expect(booking.pickup_lng).toBeNull();
  });
});
