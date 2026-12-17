import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');
const { nairobiDateString } = await import('../shared/stay-pricing.js');
const { addDays } = await import('../shared/plans.js');

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

// A stay's facilities, videos and current deal ride along with the listing
// row. Saved Properties and Recently Viewed used to send the bare row, and
// the app keeps one copy of each listing, so whichever loaded last won: after
// the home page refreshed Recently Viewed, the stay's quick view lost its
// facilities, videos and deal until the stays page was opened again.
async function stayWithExtras() {
  const host = await makeAuthedUser({ role: 'host' });
  const guest = await makeAuthedUser({ role: 'buyer' });
  const [{ id: propertyId }] = await db('properties').insert({ title: 'Havana', county: 'Kilifi', town: 'Watamu', agent_id: host.user.id, status: 'live' }).returning('id');
  const [{ id: stayId }] = await db('listings').insert({ title: 'Havana Beach Front', type: 'stay', county: 'Kilifi', town: 'Watamu', price: 4500, nightly_rate: 4500, property_id: propertyId, agent_id: host.user.id, status: 'live', verified: true }).returning('id');
  await db('listing_facilities').insert({ property_id: propertyId, name: 'Boat Ride', price: 2000, rate_unit: 'per_session', status: 'live' });
  await db('listing_videos').insert({ listing_id: stayId, url: 'https://www.youtube.com/watch?v=abc123', platform: 'youtube' });
  const today = nairobiDateString();
  await db('stay_deals').insert({ host_id: host.user.id, listing_id: stayId, name: 'December offer', starts_on: today, ends_on: addDays(today, 10), discount_type: 'percent', percent_off: 20 });
  return { host, guest, stayId };
}

function expectExtras(row) {
  expect(row.facilities.map(f => f.name)).toEqual(['Boat Ride']);
  expect(row.videos.map(v => v.url)).toEqual(['https://www.youtube.com/watch?v=abc123']);
  expect(row.deal).toMatchObject({ name: 'December offer' });
}

describe('every feed that lists a stay carries its extras', () => {
  it('Saved Properties', async () => {
    const { guest, stayId } = await stayWithExtras();
    await request(app).post('/api/saved-properties').set('Authorization', `Bearer ${guest.token}`).send({ listing_id: stayId });
    const res = await request(app).get('/api/saved-properties').set('Authorization', `Bearer ${guest.token}`);
    expect(res.status).toBe(200);
    expectExtras(res.body.find(r => r.id === stayId));
  });

  it('Recently Viewed', async () => {
    const { guest, stayId } = await stayWithExtras();
    await request(app).post('/api/recently-viewed').set('Authorization', `Bearer ${guest.token}`).send({ listing_id: stayId });
    const res = await request(app).get('/api/recently-viewed').set('Authorization', `Bearer ${guest.token}`);
    expect(res.status).toBe(200);
    expectExtras(res.body.find(r => r.id === stayId));
  });

  it('the stays feed and the single listing, as before', async () => {
    const { stayId } = await stayWithExtras();
    expectExtras((await request(app).get('/api/listings?type=stay')).body.data.find(r => r.id === stayId));
    expectExtras((await request(app).get(`/api/listings/${stayId}`)).body);
  });
});
