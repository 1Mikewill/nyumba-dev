import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

describe('GET /api/admin/overview', () => {
  it('rejects a non-admin', async () => {
    const { token } = await makeAuthedUser({ role: 'buyer' });
    const res = await request(app).get('/api/admin/overview').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
  });

  it('returns accurate aggregate counts across users, listings, and bookings', async () => {
    const { token } = await makeAuthedUser({ role: 'admin' });
    const agent = await makeAuthedUser({ role: 'agent' });
    await makeAuthedUser({ role: 'buyer' });
    const suspended = await makeAuthedUser({ role: 'buyer' });
    await db('users').where({ id: suspended.user.id }).update({ suspended: true });

    await db('listings').insert([
      { slug: 'a-' + Date.now(), title: 'A', type: 'buy', county: 'Nairobi', town: 'CBD', price: 1000000, agent_id: agent.user.id, status: 'pending' },
      { slug: 'b-' + Date.now(), title: 'B', type: 'buy', county: 'Nairobi', town: 'CBD', price: 2000000, agent_id: agent.user.id, status: 'live' },
      { slug: 'c-' + Date.now(), title: 'C', type: 'buy', county: 'Nairobi', town: 'CBD', price: 3000000, agent_id: agent.user.id, status: 'live' },
    ]);

    const [{ id: listingId }] = await db('listings').where({ status: 'live' }).limit(1).select('id');
    await db('bookings').insert([
      { reference: 'OV-1-' + Date.now(), user_id: agent.user.id, listing_id: listingId, type: 'stay', status: 'confirmed', payment_status: 'paid', total_amount: 5000 },
      { reference: 'OV-2-' + Date.now(), user_id: agent.user.id, listing_id: listingId, type: 'stay', status: 'pending', payment_status: 'unpaid', total_amount: 7000 },
    ]);

    const res = await request(app).get('/api/admin/overview').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);

    expect(res.body.users.total).toBe(4); // admin + agent + buyer + suspended buyer
    expect(res.body.users.suspended).toBe(1);
    expect(res.body.users.byRole.agent).toBe(1);

    expect(res.body.listings.byStatus.pending).toBe(1);
    expect(res.body.listings.byStatus.live).toBe(2);

    expect(res.body.bookings.byStatus.confirmed).toBe(1);
    expect(res.body.bookings.byStatus.pending).toBe(1);
    expect(res.body.bookings.paidRevenue).toBe(5000); // only the paid one counts
  });

  it('returns zeroed/empty structures rather than erroring on a fresh database with no data', async () => {
    const { token } = await makeAuthedUser({ role: 'admin' });
    const res = await request(app).get('/api/admin/overview').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.listings.byStatus).toEqual({});
    expect(res.body.bookings.paidRevenue).toBe(0);
    expect(res.body.mpesa.successAmount).toBe(0);
  });
});
