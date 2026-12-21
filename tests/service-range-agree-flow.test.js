// 2026-12-19 services overhaul: open requests take no deposit and no visit
// fee. The provider sends a cost range before seeing the job, the client
// accepts it, and after the visit both enter the agreed price; matching
// figures confirm the job. Emergency adds 30%. Clients pay the provider
// directly. Reviews are public, providers can reply, admin can hide one,
// and a provider with no reviews shows 5.0. Providers pay a monthly plan.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';
import {
  withEmergency, checkRange, publicRating, ratingText, directionsUrl, parseYearsExperience, experienceText,
} from '../shared/service-pricing.js';

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

const BASE = '/api/services/market';

async function makeProvider(extra = {}) {
  const providerUser = await makeAuthedUser({ role: 'provider' });
  const [{ id: providerId }] = await db('service_providers').insert({
    user_id: providerUser.user.id, name: 'Wanjiru Plumbing', phone: '0712345678',
    skills: JSON.stringify(['plumbing']), ...extra,
  }).returning('id');
  return { providerUser, providerId };
}

async function openRequest({ emergency = false, provider } = {}) {
  const customer = await makeAuthedUser({ role: 'buyer' });
  const p = provider || await makeProvider();
  const res = await request(app).post(`${BASE}/bookings`).set('Authorization', `Bearer ${customer.token}`).send({
    provider_id: p.providerId, service_category: 'plumbing', location: 'Kilimani, Nairobi',
    scheduled_at: new Date(Date.now() + 86400000).toISOString(), emergency,
    pickup_lat: -1.2921, pickup_lng: 36.7871,
  });
  expect(res.status).toBe(201);
  return { customer, ...p, bookingId: res.body.id };
}

const patch = (path, token, body = {}) => request(app).patch(`${BASE}${path}`).set('Authorization', `Bearer ${token}`).send(body);

async function toAccepted(opts) {
  const b = await openRequest(opts);
  expect((await patch(`/bookings/${b.bookingId}/range`, b.providerUser.token, { min: 2000, max: 5000 })).status).toBe(200);
  expect((await patch(`/bookings/${b.bookingId}/accept-range`, b.customer.token)).status).toBe(200);
  return b;
}

describe('shared/service-pricing.js', () => {
  it('adds 30% for an emergency, rounding up to the shilling', () => {
    expect(withEmergency(1000, true)).toBe(1300);
    expect(withEmergency(1001, true)).toBe(1302);
    expect(withEmergency(1000, false)).toBe(1000);
  });

  it('checks a range', () => {
    expect(checkRange(2000, 5000)).toEqual({ min: 2000, max: 5000 });
    expect(checkRange(5000, 2000).error).toBeTruthy();
    expect(checkRange(0, 100).error).toBeTruthy();
    expect(checkRange('abc', 100).error).toBeTruthy();
  });

  it('shows 5.0 for a provider with no reviews, and the real average after', () => {
    expect(publicRating({ rating: 0, review_count: 0 })).toEqual({ rating: 5, review_count: 0, is_new: true });
    expect(ratingText({ rating: 0, review_count: 0 })).toBe('⭐ 5.0 · New');
    expect(ratingText({ rating: 3.5, review_count: 2 })).toBe('⭐ 3.5 · 2 reviews');
  });

  it("builds directions to the client's pin, falling back to the address", () => {
    expect(directionsUrl({ pickup_lat: -1.2921, pickup_lng: 36.7871 }))
      .toBe('https://www.google.com/maps/dir/?api=1&destination=-1.2921,36.7871&travelmode=driving');
    expect(directionsUrl({ pickup_lat: null, pickup_lng: null, location: 'Kilimani' })).toContain('Kilimani%2C%20Kenya');
    expect(directionsUrl({})).toBeNull();
  });

  it('parses years of experience', () => {
    expect(parseYearsExperience('7')).toEqual({ value: 7 });
    expect(parseYearsExperience('')).toEqual({ value: null });
    expect(parseYearsExperience('2.5').error).toBeTruthy();
    expect(parseYearsExperience('61').error).toBeTruthy();
    expect(experienceText(1)).toBe('1 year of experience');
    expect(experienceText(0)).toBe('Under a year of experience');
  });
});

describe('open request: range, accept, agree', () => {
  it('lets only the provider send a range, and only the client accept it', async () => {
    const b = await openRequest();
    expect((await patch(`/bookings/${b.bookingId}/range`, b.customer.token, { min: 2000, max: 5000 })).status).toBe(403);
    expect((await patch(`/bookings/${b.bookingId}/range`, b.providerUser.token, { min: 5000, max: 2000 })).status).toBe(400);
    const sent = await patch(`/bookings/${b.bookingId}/range`, b.providerUser.token, { min: 2000, max: 5000, note: 'Depends on the pipe' });
    expect(sent.status).toBe(200);
    let row = await db('service_bookings').where({ id: b.bookingId }).first();
    expect(row.status).toBe('range_sent');
    expect(Number(row.range_min)).toBe(2000);
    expect(row.range_note).toBe('Depends on the pipe');

    expect((await patch(`/bookings/${b.bookingId}/accept-range`, b.providerUser.token)).status).toBe(403);
    expect((await patch(`/bookings/${b.bookingId}/accept-range`, b.customer.token)).status).toBe(200);
    row = await db('service_bookings').where({ id: b.bookingId }).first();
    expect(row.status).toBe('accepted');
    expect(row.deposit_amount).toBeNull();
  });

  it('confirms the job only when both enter the same price', async () => {
    const b = await toAccepted();
    const first = await patch(`/bookings/${b.bookingId}/agree`, b.providerUser.token, { amount: 3500 });
    expect(first.status).toBe(200);
    expect(first.body.status).toBe('accepted');

    const wrong = await patch(`/bookings/${b.bookingId}/agree`, b.customer.token, { amount: 3000 });
    expect(wrong.body.mismatch).toBe(true);
    expect((await db('service_bookings').where({ id: b.bookingId }).first()).status).toBe('accepted');

    const right = await patch(`/bookings/${b.bookingId}/agree`, b.customer.token, { amount: 3500 });
    expect(right.body.status).toBe('confirmed');
    const row = await db('service_bookings').where({ id: b.bookingId }).first();
    expect(row.status).toBe('confirmed');
    expect(Number(row.final_amount)).toBe(3500);
    expect(row.confirmed_at).toBeTruthy();
  });

  it('adds 30% to the agreed price for an emergency', async () => {
    const b = await toAccepted({ emergency: true });
    await patch(`/bookings/${b.bookingId}/agree`, b.providerUser.token, { amount: 2000 });
    const res = await patch(`/bookings/${b.bookingId}/agree`, b.customer.token, { amount: 2000 });
    expect(res.body.final_amount).toBe(2600);
    const row = await db('service_bookings').where({ id: b.bookingId }).first();
    expect(Number(row.quoted_amount)).toBe(2000);
    expect(Number(row.final_amount)).toBe(2600);
  });

  it('refuses agreeing before the range is accepted, or by someone else', async () => {
    const b = await openRequest();
    expect((await patch(`/bookings/${b.bookingId}/agree`, b.providerUser.token, { amount: 3000 })).status).toBe(409);
    const stranger = await makeAuthedUser({ role: 'buyer' });
    await patch(`/bookings/${b.bookingId}/range`, b.providerUser.token, { min: 2000, max: 5000 });
    await patch(`/bookings/${b.bookingId}/accept-range`, b.customer.token);
    expect((await patch(`/bookings/${b.bookingId}/agree`, stranger.token, { amount: 3000 })).status).toBe(403);
    expect((await patch(`/bookings/${b.bookingId}/agree`, b.customer.token, { amount: 'x' })).status).toBe(400);
  });

  it('keeps the entered price but does not confirm while the provider is on another job', async () => {
    const provider = await makeProvider();
    const busy = await toAccepted({ provider });
    await patch(`/bookings/${busy.bookingId}/agree`, provider.providerUser.token, { amount: 1000 });
    await patch(`/bookings/${busy.bookingId}/agree`, busy.customer.token, { amount: 1000 });
    expect((await db('service_bookings').where({ id: busy.bookingId }).first()).status).toBe('confirmed');

    // A second request accepted before the first one finished.
    const customer = await makeAuthedUser({ role: 'buyer' });
    const [{ id: secondId }] = await db('service_bookings').insert({
      reference: 'SVC-BUSY-2', customer_id: customer.user.id, provider_id: provider.providerId,
      service_category: 'plumbing', location: 'Nairobi', scheduled_at: new Date(), status: 'accepted', range_min: 1000, range_max: 2000,
    }).returning('id');
    await patch(`/bookings/${secondId}/agree`, provider.providerUser.token, { amount: 1500 });
    const res = await patch(`/bookings/${secondId}/agree`, customer.token, { amount: 1500 });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('provider_busy');
    const row = await db('service_bookings').where({ id: secondId }).first();
    expect(row.status).toBe('accepted');
    expect(Number(row.customer_agreed_amount)).toBe(1500);
  });

  it('lets the client cancel an accepted request', async () => {
    const b = await toAccepted();
    const res = await patch(`/bookings/${b.bookingId}/status`, b.customer.token, { status: 'cancelled' });
    expect(res.status).toBe(200);
    expect((await db('service_bookings').where({ id: b.bookingId }).first()).status).toBe('cancelled');
  });

  it('gives the provider the pinned location and the client first name', async () => {
    const b = await openRequest();
    const res = await request(app).get(`${BASE}/bookings/provider`).set('Authorization', `Bearer ${b.providerUser.token}`);
    expect(res.status).toBe(200);
    expect(Number(res.body[0].pickup_lat)).toBeCloseTo(-1.2921);
    expect(Number(res.body[0].pickup_lng)).toBeCloseTo(36.7871);
    expect(res.body[0].customer_name).not.toContain(' ');
  });
});

describe('listed services', () => {
  it('prices an emergency booking of a listed service at +30%', async () => {
    const { providerId } = await makeProvider();
    const [{ id: itemId }] = await db('provider_services').insert({
      provider_id: providerId, name: 'Fix a tap', price: 1500, rate_unit: 'job', status: 'live',
    }).returning('id');
    const { token } = await makeAuthedUser({ role: 'buyer' });
    const res = await request(app).post(`${BASE}/bookings`).set('Authorization', `Bearer ${token}`).send({
      service_item_id: itemId, location: 'Nairobi', scheduled_at: new Date(Date.now() + 86400000).toISOString(), emergency: true,
    });
    expect(res.status).toBe(201);
    expect(Number(res.body.quoted_amount)).toBe(1950);
  });
});

describe('public reviews', () => {
  async function completedJob(provider) {
    const customer = await makeAuthedUser({ role: 'buyer', name: 'Akinyi Otieno' });
    const [{ id }] = await db('service_bookings').insert({
      reference: `SVC-DONE-${Math.random().toString(36).slice(2, 8)}`, customer_id: customer.user.id, provider_id: provider.providerId,
      service_category: 'plumbing', location: 'Nairobi', scheduled_at: new Date(), status: 'completed', final_amount: 3000,
    }).returning('id');
    return { customer, bookingId: id };
  }
  const review = (id, token, body) => request(app).post(`${BASE}/bookings/${id}/review`).set('Authorization', `Bearer ${token}`).send(body);

  it('starts a provider at 5.0 in search, then uses the real average', async () => {
    const provider = await makeProvider({ rating: 0, verified: true });
    let list = await request(app).get(`${BASE}/providers`);
    const found = list.body.find(p => p.id === provider.providerId);
    expect(Number(found.review_count)).toBe(0);
    expect(ratingText(found)).toBe('⭐ 5.0 · New');

    const a = await completedJob(provider);
    const b = await completedJob(provider);
    expect((await review(a.bookingId, a.customer.token, { rating: 4, review: 'Fixed it fast' })).status).toBe(200);
    expect((await review(b.bookingId, b.customer.token, { rating: 3 })).status).toBe(200);
    const row = await db('service_providers').where({ id: provider.providerId }).first();
    expect(Number(row.rating)).toBe(3.5);
    expect(row.review_count).toBe(2);
  });

  it('shows reviews publicly with the first name only, and refuses a second review', async () => {
    const provider = await makeProvider();
    const job = await completedJob(provider);
    await review(job.bookingId, job.customer.token, { rating: 5, review: 'Great work' });
    expect((await review(job.bookingId, job.customer.token, { rating: 1 })).status).toBe(409);
    const res = await request(app).get(`${BASE}/providers/${provider.providerId}`);
    expect(res.body.recent_reviews).toHaveLength(1);
    expect(res.body.recent_reviews[0].reviewer).toBe('Akinyi');
    expect(res.body.recent_reviews[0].review).toBe('Great work');
  });

  it('refuses a rating outside 1 to 5 or a review that is too long', async () => {
    const provider = await makeProvider();
    const job = await completedJob(provider);
    expect((await review(job.bookingId, job.customer.token, { rating: 6 })).status).toBe(400);
    expect((await review(job.bookingId, job.customer.token, { rating: 2.5 })).status).toBe(400);
    expect((await review(job.bookingId, job.customer.token, { rating: 4, review: 'x'.repeat(1001) })).status).toBe(400);
  });

  it('lets only the provider reply, and shows the reply', async () => {
    const provider = await makeProvider();
    const job = await completedJob(provider);
    await review(job.bookingId, job.customer.token, { rating: 4, review: 'Good' });
    const reply = (token, body) => request(app).post(`${BASE}/bookings/${job.bookingId}/review-reply`).set('Authorization', `Bearer ${token}`).send(body);
    expect((await reply(job.customer.token, { reply: 'Thanks' })).status).toBe(403);
    expect((await reply(provider.providerUser.token, { reply: 'Asante, karibu tena' })).status).toBe(200);
    const res = await request(app).get(`${BASE}/providers/${provider.providerId}`);
    expect(res.body.recent_reviews[0].review_reply).toBe('Asante, karibu tena');
  });

  it('lets admin hide a review, which drops it from the profile and the average', async () => {
    const provider = await makeProvider();
    const good = await completedJob(provider);
    const bad = await completedJob(provider);
    await review(good.bookingId, good.customer.token, { rating: 5 });
    await review(bad.bookingId, bad.customer.token, { rating: 1, review: 'abuse' });
    const admin = await makeAuthedUser({ role: 'admin' });
    const hideAs = (token, body) => request(app).patch(`/api/admin/service-reviews/${bad.bookingId}`).set('Authorization', `Bearer ${token}`).send(body);

    expect((await hideAs(good.customer.token, { hidden: true, reason: 'abuse' })).status).toBe(403);
    expect((await hideAs(admin.token, { hidden: true })).status).toBe(400);
    expect((await hideAs(admin.token, { hidden: true, reason: 'Abusive language' })).status).toBe(200);

    let row = await db('service_providers').where({ id: provider.providerId }).first();
    expect(Number(row.rating)).toBe(5);
    expect(row.review_count).toBe(1);
    const res = await request(app).get(`${BASE}/providers/${provider.providerId}`);
    expect(res.body.recent_reviews.map(r => r.review)).not.toContain('abuse');

    const list = await request(app).get('/api/admin/service-reviews?hidden=true').set('Authorization', `Bearer ${admin.token}`);
    expect(list.body.data.map(r => r.id)).toEqual([bad.bookingId]);

    expect((await hideAs(admin.token, { hidden: false })).status).toBe(200);
    row = await db('service_providers').where({ id: provider.providerId }).first();
    expect(Number(row.rating)).toBe(3);
    expect(row.review_count).toBe(2);
  });
});

describe('years of experience', () => {
  it('saves it on create and update, and rejects a bad value', async () => {
    const { token } = await makeAuthedUser({ role: 'provider' });
    const created = await request(app).post(`${BASE}/providers`).set('Authorization', `Bearer ${token}`).send({
      name: 'Otieno Electric', phone: '0712345678', skills: ['electrical'], location: 'Kasarani', years_experience: 6,
    });
    expect(created.status).toBe(201);
    expect((await db('service_providers').where({ id: created.body.id }).first()).years_experience).toBe(6);

    const bad = await request(app).put(`${BASE}/providers/${created.body.id}`).set('Authorization', `Bearer ${token}`).send({ years_experience: 'lots' });
    expect(bad.status).toBe(400);
    const ok = await request(app).put(`${BASE}/providers/${created.body.id}`).set('Authorization', `Bearer ${token}`).send({ years_experience: 8 });
    expect(ok.status).toBe(200);
    expect((await db('service_providers').where({ id: created.body.id }).first()).years_experience).toBe(8);
  });
});

describe('provider plan', () => {
  it('gives providers a KES 500 monthly plan', async () => {
    const { token } = await makeAuthedUser({ role: 'provider' });
    const res = await request(app).get('/api/billing/plan').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.plan).toBe('provider');
    expect(res.body.price_month).toBe(500);
    expect(res.body.active).toBe(true);
  });

  it('takes no new requests for a provider whose plan is unpaid after the trial', async () => {
    await db('platform_settings').insert({ key: 'free_until', value: '2020-01-01' })
      .onConflict('key').merge();
    const provider = await makeProvider();
    await db('users').where({ id: provider.providerUser.user.id }).update({ created_at: new Date('2020-01-01T00:00:00Z') });
    const customer = await makeAuthedUser({ role: 'buyer' });
    const res = await request(app).post(`${BASE}/bookings`).set('Authorization', `Bearer ${customer.token}`).send({
      provider_id: provider.providerId, service_category: 'plumbing', location: 'Nairobi',
      scheduled_at: new Date(Date.now() + 86400000).toISOString(),
    });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('provider_plan_due');
  });
});
