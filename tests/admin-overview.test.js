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
    // Distinct, non-overlapping check_in/check_out -- bookings_no_overlapping_stay_dates
    // (server/db.js) rejects two 'stay' rows on the same listing with overlapping (or,
    // as here, both-null/both-infinite) date ranges, same as it would in real usage.
    await db('bookings').insert([
      { reference: 'OV-1-' + Date.now(), user_id: agent.user.id, listing_id: listingId, type: 'stay', status: 'confirmed', payment_status: 'paid', total_amount: 5000, check_in: '2030-01-01', check_out: '2030-01-03' },
      { reference: 'OV-2-' + Date.now(), user_id: agent.user.id, listing_id: listingId, type: 'stay', status: 'pending', payment_status: 'unpaid', total_amount: 7000, check_in: '2030-02-01', check_out: '2030-02-03' },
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

  it('zero-fills bookingsTrend to exactly 30 days, oldest first, with no gaps on days with no bookings', async () => {
    const { token } = await makeAuthedUser({ role: 'admin' });
    const agent = await makeAuthedUser({ role: 'agent' });
    const [{ id: listingId }] = await db('listings').insert({
      slug: 'trend-' + Date.now(), title: 'Trend Listing', type: 'buy', county: 'Nairobi', town: 'CBD', price: 1000000, agent_id: agent.user.id, status: 'live',
    }).returning('id');
    // Two bookings today, none yesterday -- confirms today's count aggregates
    // correctly and yesterday isn't silently dropped from the 30-day window.
    // Distinct, non-overlapping check_in/check_out -- see the comment on the
    // identical pattern above (bookings_no_overlapping_stay_dates).
    await db('bookings').insert([
      { reference: 'TR-1-' + Date.now(), user_id: agent.user.id, listing_id: listingId, type: 'stay', total_amount: 1000, check_in: '2030-03-01', check_out: '2030-03-03' },
      { reference: 'TR-2-' + Date.now(), user_id: agent.user.id, listing_id: listingId, type: 'stay', total_amount: 1000, check_in: '2030-04-01', check_out: '2030-04-03' },
    ]);

    const res = await request(app).get('/api/admin/overview').set('Authorization', `Bearer ${token}`);
    expect(res.body.bookingsTrend).toHaveLength(30);
    const today = new Date().toISOString().slice(0, 10);
    expect(res.body.bookingsTrend[29].day).toBe(today);
    expect(res.body.bookingsTrend[29].count).toBe(2);
    expect(res.body.bookingsTrend[28].count).toBe(0); // yesterday: present as a real zero, not missing
    // oldest-first ordering
    expect(new Date(res.body.bookingsTrend[0].day).getTime()).toBeLessThan(new Date(res.body.bookingsTrend[29].day).getTime());
  });

  it('returns listingsByCounty sorted by count descending, capped at 10, live listings only', async () => {
    const { token } = await makeAuthedUser({ role: 'admin' });
    const agent = await makeAuthedUser({ role: 'agent' });
    await db('listings').insert([
      { slug: 'nb1-' + Date.now(), title: 'Nairobi 1', type: 'buy', county: 'Nairobi', town: 'CBD', price: 1000000, agent_id: agent.user.id, status: 'live' },
      { slug: 'nb2-' + Date.now(), title: 'Nairobi 2', type: 'buy', county: 'Nairobi', town: 'CBD', price: 1000000, agent_id: agent.user.id, status: 'live' },
      { slug: 'mb1-' + Date.now(), title: 'Mombasa 1', type: 'buy', county: 'Mombasa', town: 'Nyali', price: 1000000, agent_id: agent.user.id, status: 'live' },
      { slug: 'pend-' + Date.now(), title: 'Pending', type: 'buy', county: 'Kisumu', town: 'CBD', price: 1000000, agent_id: agent.user.id, status: 'pending' },
    ]);

    const res = await request(app).get('/api/admin/overview').set('Authorization', `Bearer ${token}`);
    const byCounty = res.body.listingsByCounty.data;
    expect(byCounty[0]).toEqual({ county: 'Nairobi', count: 2 });
    expect(byCounty.find(r => r.county === 'Mombasa')).toEqual({ county: 'Mombasa', count: 1 });
    expect(byCounty.find(r => r.county === 'Kisumu')).toBeUndefined(); // pending listings excluded
    expect(res.body.listingsByCounty.total).toBe(2); // 2 distinct live counties (Nairobi, Mombasa) -- pending Kisumu doesn't count
  });

  it('caps listingsByCounty.data at 10 but reports the real total county count, so a bare cap never looks like the whole picture', async () => {
    const { token } = await makeAuthedUser({ role: 'admin' });
    const agent = await makeAuthedUser({ role: 'agent' });
    const counties = ['Nairobi', 'Mombasa', 'Kisumu', 'Nakuru', 'Kiambu', 'Uasin Gishu', 'Kilifi', 'Machakos', 'Meru', 'Kakamega', 'Nyeri', 'Kericho'];
    await db('listings').insert(counties.map((county, i) => ({
      slug: `cap-${i}-${Date.now()}`, title: `Listing ${i}`, type: 'buy', county, town: 'Town',
      price: 1000000, agent_id: agent.user.id, status: 'live',
    })));

    const res = await request(app).get('/api/admin/overview').set('Authorization', `Bearer ${token}`);
    expect(res.body.listingsByCounty.data).toHaveLength(10); // capped for the chart
    expect(res.body.listingsByCounty.total).toBe(12); // but the real count of distinct counties is not hidden
  });
});

describe('GET /api/admin/overview -- revenue per day', () => {
  it('gives 30 days of confirmed M-Pesa money, counting only successful payments', async () => {
    const { token } = await makeAuthedUser({ role: 'admin' });
    await db('mpesa_transactions').insert([
      { checkout_request_id: `ov_a_${Date.now()}`, phone: '254700000000', amount: 500, status: 'success' },
      { checkout_request_id: `ov_b_${Date.now()}`, phone: '254700000000', amount: 250, status: 'success' },
      { checkout_request_id: `ov_c_${Date.now()}`, phone: '254700000000', amount: 999, status: 'failed' },
    ]);

    const res = await request(app).get('/api/admin/overview').set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.revenueTrend).toHaveLength(30);
    expect(res.body.revenueTrend.at(-1).amount).toBe(750);
    expect(res.body.revenueTrend.reduce((sum, d) => sum + d.amount, 0)).toBe(750);
  });
});
