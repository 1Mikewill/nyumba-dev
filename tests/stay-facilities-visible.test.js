import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

// A host's facilities come with the stay wherever it's listed publicly, so
// cards and the quick view can show them (server/stayExtras.js).
describe('stay facilities on public listings', () => {
  async function setup() {
    const host = await makeAuthedUser({ role: 'host' });
    const [{ id: propertyId }] = await db('properties').insert({ title: 'Lodge', county: 'Nakuru', town: 'Naivasha', agent_id: host.user.id, status: 'live' }).returning('id');
    const [{ id: roomId }] = await db('listings').insert({ title: 'Room', type: 'stay', county: 'Nakuru', town: 'Naivasha', price: 8000, nightly_rate: 8000, property_id: propertyId, agent_id: host.user.id, status: 'live' }).returning('id');
    const [{ id: cabinId }] = await db('listings').insert({ title: 'Cabin', type: 'stay', county: 'Nakuru', town: 'Naivasha', price: 6000, nightly_rate: 6000, agent_id: host.user.id, status: 'live' }).returning('id');
    await db('listing_facilities').insert([
      { property_id: propertyId, name: 'Spa', price: 3500, rate_unit: 'per_guest', status: 'live' },
      { property_id: propertyId, name: 'Sauna', price: 1000, rate_unit: 'per_booking', status: 'hidden' },
      { listing_id: cabinId, name: 'Bonfire', price: 500, rate_unit: 'per_booking', status: 'live' },
    ]);
    return { propertyId, roomId, cabinId };
  }

  it('lists a property\'s live facilities on its rooms, and a standalone stay\'s own', async () => {
    const { roomId, cabinId } = await setup();
    const res = await request(app).get('/api/listings?type=stay');
    const room = res.body.data.find(r => r.id === roomId);
    const cabin = res.body.data.find(r => r.id === cabinId);
    expect(room.facilities.map(f => f.name)).toEqual(['Spa']);
    expect(room.facilities[0]).toMatchObject({ price: 3500, rate_unit: 'per_guest' });
    expect(cabin.facilities.map(f => f.name)).toEqual(['Bonfire']);
    expect((await request(app).get(`/api/listings/${roomId}`)).body.facilities.map(f => f.name)).toEqual(['Spa']);
  });

  it('shows the facilities on the building view too', async () => {
    const { propertyId } = await setup();
    const res = await request(app).get(`/api/properties/${propertyId}`);
    expect(res.body.facilities.map(f => f.name)).toEqual(['Spa']);
  });

  it('leaves listings that aren\'t stays alone', async () => {
    const agent = await makeAuthedUser({ role: 'agent' });
    await db('listings').insert({ title: 'Flat', type: 'rent', county: 'Nairobi', town: 'Kilimani', price: 50000, agent_id: agent.user.id, status: 'live' });
    const res = await request(app).get('/api/listings?type=rent');
    expect(res.body.data[0].facilities).toBeUndefined();
  });
});
