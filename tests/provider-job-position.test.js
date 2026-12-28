// A client may follow their provider while the job is on, and not after, nor
// on anyone else's job.
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import request from 'supertest';
import { app } from './helpers/app.js';
import { db, ensureTestSchema, truncateAll } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';
import { initExtendedDB } from '../server/db.js';
import { saveJobPosition } from '../server/jobPosition.js';
import { EMERGENCY_SURCHARGE_RATE } from '../shared/service-pricing.js';

beforeAll(ensureTestSchema);
beforeEach(truncateAll);
afterAll(() => db.destroy());

const BASE = '/api/services/market/bookings';
let ref = 0;

async function setUp() {
  const providerUser = await makeAuthedUser({ role: 'provider' });
  const [{ id: providerId }] = await db('service_providers').insert({
    user_id: providerUser.user.id, name: 'Jane', phone: '0712345678', skills: JSON.stringify(['plumbing']), verified: true,
  }).returning('id');
  return { providerUser, providerId };
}
async function job(providerId, fields = {}) {
  const customer = await makeAuthedUser({ role: 'buyer' });
  const [{ id }] = await db('service_bookings').insert({
    provider_id: providerId, customer_id: customer.user.id, reference: 'SVC-POS-' + (ref += 1),
    service_category: 'plumbing', status: 'in_progress', ...fields,
  }).returning('id');
  return { id, customer };
}
const seen = async j => (await request(app).get(`${BASE}/${j.id}`).set('Authorization', `Bearer ${j.customer.token}`)).body.provider;
const stored = id => db('service_providers').where({ id }).first('current_lat', 'current_lng', 'last_location_update', 'location_booking_id');
const EMPTY = { current_lat: null, current_lng: null, last_location_update: null };
const patch = (path, token, body = {}) => request(app).patch(`${BASE}${path}`).set('Authorization', `Bearer ${token}`).send(body);

describe('a provider\'s live job position', () => {
  it('is shown to that job\'s client while the job is on, and to no other client', async () => {
    const { providerId } = await setUp();
    const mine = await job(providerId);
    const waiting = await job(providerId, { status: 'accepted' });
    expect(await saveJobPosition(providerId, mine.id, -1.29, 36.82)).toBe(true);
    expect(Number((await seen(mine)).current_lat)).toBe(-1.29);
    expect(await seen(waiting)).toMatchObject({ name: 'Jane', ...EMPTY });
  });

  it('is hidden once the job is over, even if it were still stored', async () => {
    const { providerId } = await setUp();
    const mine = await job(providerId);
    await saveJobPosition(providerId, mine.id, -1.29, 36.82);
    for (const status of ['completed', 'cancelled']) {
      await db('service_bookings').where({ id: mine.id }).update({ status });
      expect(await seen(mine)).toMatchObject(EMPTY);
    }
  });

  it('is erased when both sides confirm an open job is done', async () => {
    const { providerId, providerUser } = await setUp();
    const mine = await job(providerId, { quoted_amount: 2000 });
    await saveJobPosition(providerId, mine.id, -1.29, 36.82);
    expect((await patch(`/${mine.id}/confirm-done`, providerUser.token)).status).toBe(200);
    expect((await stored(providerId)).location_booking_id).toBe(mine.id);
    expect((await patch(`/${mine.id}/confirm-done`, mine.customer.token)).status).toBe(200);
    expect(await stored(providerId)).toEqual({ ...EMPTY, location_booking_id: null });
  });

  it('is erased when a fixed-price job is completed', async () => {
    const { providerId, providerUser } = await setUp();
    const [{ id: itemId }] = await db('provider_services').insert({ provider_id: providerId, name: 'Tap', price: 1500, status: 'live' }).returning('id');
    const mine = await job(providerId, { service_item_id: itemId });
    await saveJobPosition(providerId, mine.id, -1.29, 36.82);
    expect((await patch(`/${mine.id}/status`, providerUser.token, { status: 'completed' })).status).toBe(200);
    expect(await stored(providerId)).toEqual({ ...EMPTY, location_booking_id: null });
  });

  it('is erased when the job is cancelled, but not when a different one is', async () => {
    const { providerId, providerUser } = await setUp();
    const mine = await job(providerId, { status: 'confirmed' });
    const other = await job(providerId, { status: 'accepted' });
    await saveJobPosition(providerId, mine.id, -1.29, 36.82);
    await patch(`/${other.id}/status`, providerUser.token, { status: 'cancelled' });
    expect((await stored(providerId)).location_booking_id).toBe(mine.id);
    expect((await patch(`/${mine.id}/status`, mine.customer.token, { status: 'cancelled' })).status).toBe(200);
    expect(await stored(providerId)).toEqual({ ...EMPTY, location_booking_id: null });
  });

  it('is not saved after the job ends or for someone else\'s job', async () => {
    const a = await setUp(), b = await setUp();
    const done = await job(a.providerId, { status: 'completed' });
    const theirs = await job(b.providerId);
    expect(await saveJobPosition(a.providerId, done.id, -1.29, 36.82)).toBe(false);
    expect(await saveJobPosition(a.providerId, theirs.id, -1.29, 36.82)).toBe(false);
    expect((await stored(a.providerId)).current_lat).toBeNull();
  });

  it('erases positions left over from before, at the first startup', async () => {
    const { providerId } = await setUp();
    await db('service_providers').where({ id: providerId }).update({ current_lat: -1.29, current_lng: 36.82, last_location_update: new Date() });
    await db.schema.alterTable('service_providers', t => t.dropColumn('location_booking_id'));
    await initExtendedDB();
    expect(await stored(providerId)).toEqual({ ...EMPTY, location_booking_id: null });
  });
});

it('the Emergency tab states the surcharge that is charged', () => {
  expect(EMERGENCY_SURCHARGE_RATE).toBe(0.3);
  const page = readFileSync(new URL('../src/js/pages/services.js', import.meta.url), 'utf8');
  expect(page).toContain('${Math.round(EMERGENCY_SURCHARGE_RATE * 100)}% extra applies');
  expect(page).not.toMatch(/50% surge/);
});
