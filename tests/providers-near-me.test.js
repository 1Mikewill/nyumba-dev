import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import dns from 'dns';
import request from 'supertest';
import { app } from './helpers/app.js';
import { db, ensureTestSchema, truncateAll, verifyTestDatabase } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';
import { parsePoint, distanceText } from '../shared/near-me.js';

beforeAll(async () => { await ensureTestSchema(); await verifyTestDatabase(); });
beforeEach(async () => {
  await truncateAll();
  // Sign-up checks the email domain has a mail server; no network here.
  vi.spyOn(dns.promises, 'resolveMx').mockResolvedValue([{ exchange: 'mail.example.test', priority: 10 }]);
});
afterAll(() => db.destroy());

const BASE = '/api/services/market/providers';
const KILIMANI = { lat: -1.29, lng: 36.79 };
const near = (at = KILIMANI, extra = {}) => request(app).get(BASE + '/near').query({ ...at, ...extra });
const names = res => res.body.providers.map(p => p.name);

let n = 0;
async function provider(name, fields = {}) {
  const { user, token } = await makeAuthedUser({ role: 'provider' });
  const [{ id }] = await db('service_providers').insert({
    user_id: user.id, name, phone: '0712345678', skills: JSON.stringify(['plumbing']), location: 'Nairobi',
    verified: true, available: true, base_area: 'Secret Estate ' + (n += 1), base_lat: -1.29, base_lng: 36.79, ...fields,
  }).returning('id');
  return { id, user, token };
}

describe('GET /providers/near', () => {
  it('lists the providers who cover the spot, nearest first', async () => {
    await provider('Six km', { base_lat: -1.34 });
    await provider('Same place');
    await provider('Three km', { base_lat: -1.32 });
    const res = await near();
    expect(res.status).toBe(200);
    expect(res.body.widened).toBe(false);
    expect(names(res)).toEqual(['Same place', 'Three km', 'Six km']);
    expect(res.body.providers.map(p => p.distance_km)).toEqual([0, 3, 6]);
  });

  it('goes by each provider\'s own travel distance', async () => {
    await provider('Stays close', { base_lat: -1.38, service_radius_km: 5 });
    await provider('Goes far', { base_lat: -1.38, service_radius_km: 20 });
    expect(names(await near())).toEqual(['Goes far']);
  });

  it('says so when it had to look further, and never past 50 km', async () => {
    await provider('Thika', { base_lat: -1.04, base_lng: 37.08 });
    await provider('Kisumu', { base_lat: -0.09, base_lng: 34.77 });
    const res = await near();
    expect(res.body.widened).toBe(true);
    expect(names(res)).toEqual(['Thika']);
    const none = await near({ lat: 3.12, lng: 35.6 });
    expect(none.body).toEqual({ widened: true, providers: [] });
  });

  it('leaves out anyone unverified, not taking jobs or with no saved place', async () => {
    await provider('Unverified', { verified: false });
    await provider('Off', { available: false });
    await provider('No place', { base_lat: null, base_lng: null });
    expect(names(await near())).toEqual([]);
  });

  it('puts someone on a job after those who are free', async () => {
    const busy = await provider('On a job');
    await provider('Free', { base_lat: -1.32 });
    await db('service_bookings').insert({ provider_id: busy.id, customer_id: busy.user.id, reference: 'SVC-NEAR-1', service_category: 'plumbing', status: 'in_progress' });
    expect(names(await near())).toEqual(['Free', 'On a job']);
  });

  it('filters by service', async () => {
    await provider('Plumber');
    await provider('Painter', { skills: JSON.stringify(['painting']) });
    expect(names(await near(KILIMANI, { skill: 'painting' }))).toEqual(['Painter']);
    expect((await near(KILIMANI, { category: 'Nope' })).status).toBe(400);
  });

  it('refuses a missing, blank or foreign place', async () => {
    for (const at of [{}, { lat: '', lng: '' }, { lat: 'x', lng: 36 }, { lat: 51.5, lng: -0.1 }]) expect((await near(at)).status).toBe(400);
  });
});

describe('a provider\'s position stays private', () => {
  const PRIVATE = ['current_lat', 'current_lng', 'last_location_update', 'base_area', 'base_lat', 'base_lng', 'service_radius_km'];
  it('is in no public answer', async () => {
    const { id } = await provider('Jane', { current_lat: -1.2921, current_lng: 36.8219, last_location_update: new Date() });
    const list = (await request(app).get(BASE)).body[0];
    const one = (await request(app).get(`${BASE}/${id}`)).body;
    const close = (await near()).body.providers[0];
    for (const shown of [list, one, close]) {
      expect(shown.name).toBe('Jane');
      expect(shown.phone).toBe('0712345678');
      for (const key of PRIVATE) expect(shown).not.toHaveProperty(key);
      expect(JSON.stringify(shown)).not.toMatch(/Secret Estate|36\.8219/);
    }
  });

  it('is shown to the provider on their own profile', async () => {
    const { token } = await provider('Jane');
    const me = (await request(app).get(BASE + '/me').set('Authorization', `Bearer ${token}`)).body;
    expect(me).toMatchObject({ service_radius_km: 10 });
    expect(Number(me.base_lat)).toBe(-1.29);
  });

  it('is only ever rounded to about 1 km', () => {
    expect(parsePoint(-1.292066, 36.821945)).toEqual({ lat: -1.29, lng: 36.82 });
    expect(parsePoint(null, null)).toBeNull();
    expect(parsePoint(0, 36)).toEqual({ lat: 0, lng: 36 }); // the equator is in Kenya
    expect(distanceText(0)).toBe('Less than 2 km away');
    expect(distanceText(6)).toBe('About 6 km away');
    expect(distanceText(undefined)).toBe('');
  });
});

describe('saving where a provider works from', () => {
  const save = (p, body) => request(app).put(`${BASE}/${p.id}`).set('Authorization', `Bearer ${p.token}`).send(body);
  const row = id => db('service_providers').where({ id }).first();

  it('rounds the phone\'s position before storing it', async () => {
    const p = await provider('A', { base_lat: null, base_lng: null });
    const res = await save(p, { base_area: '', base_lat: -1.292066, base_lng: 36.821945, service_radius_km: 20 });
    expect(res.body.on_map).toBe(true);
    const saved = await row(p.id);
    expect([Number(saved.base_lat), Number(saved.base_lng), saved.service_radius_km]).toEqual([-1.29, 36.82, 20]);
  });

  it('looks up a typed place, and keeps it until it changes', async () => {
    const p = await provider('A', { base_lat: null, base_lng: null });
    await db('geocode_cache').insert({ query: 'karen, nairobi', lat: -1.3197, lng: 36.7073 });
    expect((await save(p, { base_area: 'Karen' })).body.on_map).toBe(true);
    await db('geocode_cache').delete();
    await save(p, { base_area: 'Karen', bio: 'Hi' });
    expect(Number((await row(p.id)).base_lat)).toBe(-1.32);
  });

  it('saves the profile and says so when a place can\'t be found', async () => {
    const p = await provider('A');
    const res = await save(p, { base_area: 'Nowhere at all', bio: 'Saved' });
    expect(res.status).toBe(200);
    expect(res.body.on_map).toBe(false);
    expect(await row(p.id)).toMatchObject({ bio: 'Saved', base_area: 'Nowhere at all', base_lat: null });
  });

  it('can be removed', async () => {
    const p = await provider('A');
    await save(p, { base_area: '', base_lat: null });
    expect(await row(p.id)).toMatchObject({ base_area: null, base_lat: null, base_lng: null });
  });

  it('refuses a position abroad, an odd distance and someone else\'s profile', async () => {
    const p = await provider('A');
    const other = await provider('B');
    expect((await save(p, { base_lat: 51.5, base_lng: 0 })).status).toBe(400);
    expect((await save(p, { service_radius_km: 5000 })).status).toBe(400);
    expect((await save({ id: other.id, token: p.token }, { base_lat: -1, base_lng: 37 })).status).toBe(403);
  });

  it('is taken at sign-up, and a bad value never blocks one', async () => {
    const join = (email, extra) => request(app).post('/api/auth/register').send({
      name: 'Jane Fundi', email, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0712345678',
      role: 'provider', skills: ['plumbing'], location: 'Nairobi', ...extra,
    });
    const good = await join(`near_a_${Date.now()}@example.com`, { base_lat: -1.3, base_lng: 36.8, service_radius_km: 5 });
    expect(good.status).toBe(201);
    expect(await db('service_providers').where({ user_id: good.body.user.id }).first()).toMatchObject({ service_radius_km: 5 });
    const bad = await join(`near_b_${Date.now()}@example.com`, { base_lat: 51.5, base_lng: 0 });
    expect(bad.status).toBe(201);
    expect(await db('service_providers').where({ user_id: bad.body.user.id }).first()).toMatchObject({ base_lat: null, service_radius_km: 10 });
  });
});
