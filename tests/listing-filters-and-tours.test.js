import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { initExtendedDB } from '../server/db.js';
import { makeAuthedUser } from './helpers/auth.js';

// Uploads are stubbed; each returns a different address.
vi.mock('cloudinary', () => {
  let n = 0;
  return { v2: { config: () => {}, uploader: { upload_stream: (_o, cb) => ({ end: () => cb(null, { secure_url: `https://res.cloudinary.com/demo/image/upload/tour${++n}.jpg` }) }), destroy: async () => ({}) } } };
});
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60)]);

let owner;
let n = 0;
beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); owner = await makeAuthedUser({ role: 'landlord' }); });

async function listing(extra) {
  const [row] = await db('listings').insert({
    slug: `f-${Date.now()}-${n++}`, title: 'Home', type: 'buy', county: 'Nairobi', town: 'Karen', price: 1000000, agent_id: owner.user.id, status: 'live', ...extra,
  }).returning('*');
  return row;
}
const titles = async qs => {
  const res = await request(app).get('/api/listings?' + qs);
  expect(res.status).toBe(200);
  expect(Number(res.body.total)).toBe(res.body.data.length);
  return res.body.data.map(r => r.title).sort();
};

describe('homepage filters on GET /api/listings', () => {
  it('finds a place in any letter case, and treats % and _ as plain text', async () => {
    await listing({ title: 'A', town: 'Kitengela', county: 'Kajiado' });
    await listing({ title: 'B', town: 'Ruiru', county: 'Kiambu' });
    expect(await titles('place=kiten')).toEqual(['A']);
    expect(await titles('place=KIAMBU')).toEqual(['B']);
    expect(await titles('place=%25')).toEqual([]);
    expect(await titles('q=kitengela')).toEqual(['A']);
  });

  it('filters land by size and leaves out sizes nobody can read', async () => {
    await listing({ title: 'eighth', type: 'land', acres: 0.1148 });
    await listing({ title: 'five', type: 'land', acres: 5 });
    await listing({ title: 'unknown', type: 'land', size: 'big plot' });
    expect(await titles('type=land&max_acres=0.126')).toEqual(['eighth']);
    expect(await titles('type=land&min_acres=1.01')).toEqual(['five']);
    expect(await titles('type=land')).toHaveLength(3);
  });

  it('a bedsitter search shows only bedsitters', async () => {
    await listing({ title: 'bedsit', type: 'rent', bedrooms: 0 });
    await listing({ title: 'two', type: 'rent', bedrooms: 2 });
    expect(await titles('type=rent&beds=0&max_beds=0')).toEqual(['bedsit']);
  });

  it('hides stays too small or already booked, using the double-booking rule', async () => {
    const guest = await makeAuthedUser({ role: 'buyer' });
    const small = await listing({ title: 'small', type: 'stay', max_guests: 2 });
    await listing({ title: 'unsaid', type: 'stay' });
    const big = await listing({ title: 'big', type: 'stay', max_guests: 8 });
    expect(await titles('type=stay&guests=4')).toEqual(['big', 'unsaid']);
    const book = (l, status) => db('bookings').insert({
      reference: `R${n++}`, user_id: guest.user.id, listing_id: l.id, type: 'stay', status, total_amount: 1000, check_in: '2027-03-10', check_out: '2027-03-12',
    });
    await book(big, 'confirmed');
    await book(small, 'cancelled');
    expect(await titles('type=stay&check_in=2027-03-11&check_out=2027-03-13')).toEqual(['small', 'unsaid']);
    // Checking in on the day the other guest leaves is fine.
    expect(await titles('type=stay&check_in=2027-03-12&check_out=2027-03-14')).toHaveLength(3);
    for (const bad of ['check_in=2027-03-12&check_out=2027-03-12', 'check_in=2027-13-40&check_out=2027-14-01', "check_in=x&check_out=y'"]) {
      expect((await request(app).get('/api/listings?type=stay&' + bad)).status).toBe(400);
    }
  });

  it('works out acres and guests when a listing is created, and lets a host set guests later', async () => {
    const host = await makeAuthedUser({ role: 'host' });
    const post = (who, body) => request(app).post('/api/listings').set('Authorization', `Bearer ${who.token}`).send({ title: 'T', county: 'Kajiado', town: 'Kitengela', price: 900000, ...body });
    const land = await post(owner, { type: 'land', size: '50x100' });
    expect(land.status).toBe(201);
    expect(Number((await db('listings').where({ id: land.body.id }).first()).acres)).toBeCloseTo(0.1148, 3);
    const stay = await post(host, { type: 'stay', max_guests: 4 });
    expect((await db('listings').where({ id: stay.body.id }).first()).max_guests).toBe(4);
    const put = body => request(app).put(`/api/listings/${stay.body.id}`).set('Authorization', `Bearer ${host.token}`).send(body);
    expect((await put({ max_guests: 6 })).status).toBe(200);
    expect((await put({ max_guests: 0 })).status).toBe(400);
    expect((await db('listings').where({ id: stay.body.id }).first()).max_guests).toBe(6);
  });
});

describe('property tour photos', () => {
  const add = (who, id, stop, file = JPEG) => {
    const req = request(app).post(`/api/listings/${id}/tour/${stop}`);
    if (who) req.set('Authorization', `Bearer ${who.token}`);
    return req.field('label', 'Kitchen').attach('photo', file, { filename: 'a.jpg', contentType: 'image/jpeg' });
  };

  it('saves one photo per stop in walking order and shows them publicly', async () => {
    const l = await listing({ type: 'rent' });
    expect((await add(owner, l.id, 'bedroom')).status).toBe(200);
    expect((await add(owner, l.id, 'extra-1')).status).toBe(200);
    const res = await add(owner, l.id, 'gate');
    expect(res.body.tour_photos.map(p => p.label)).toEqual(['Gate', 'Bedroom', 'Kitchen']);
    const pub = await request(app).get('/api/listings');
    expect(pub.body.data[0].tour_photos).toHaveLength(3);
    const del = await request(app).delete(`/api/listings/${l.id}/tour/gate`).set('Authorization', `Bearer ${owner.token}`);
    expect(del.body.tour_photos.map(p => p.stop)).toEqual(['bedroom', 'extra-1']);
  });

  it('refuses strangers, signed-out visitors, wrong stops and files that are not images', async () => {
    const l = await listing({ type: 'land' });
    const other = await makeAuthedUser({ role: 'landlord' });
    expect((await add(null, l.id, 'road')).status).toBe(401);
    expect((await add(other, l.id, 'road')).status).toBe(403);
    expect((await request(app).delete(`/api/listings/${l.id}/tour/road`).set('Authorization', `Bearer ${other.token}`)).status).toBe(403);
    expect((await add(owner, l.id, 'bedroom')).status).toBe(400);
    expect((await add(owner, l.id, 'road', Buffer.from('<script>alert(1)</script>'))).status).toBe(400);
    expect((await add(owner, 999999, 'road')).status).toBe(404);
  });

  it('keeps both photos when two are added at once', async () => {
    const l = await listing({ type: 'buy' });
    await Promise.all([add(owner, l.id, 'gate'), add(owner, l.id, 'dining')]);
    const row = await db('listings').where({ id: l.id }).first();
    expect(row.tour_photos.map(p => p.stop)).toEqual(['gate', 'dining']);
  });
});

it('upgrading fills in acres for land already listed, and leaves unreadable sizes empty', async () => {
  const read = await listing({ type: 'land', size: '1/4 acre' });
  const unread = await listing({ type: 'land', size: 'ask agent' });
  const house = await listing({ type: 'buy', size: '2' });
  await db.schema.alterTable('listings', t => { t.dropColumn('acres'); });
  await initExtendedDB();
  const acres = async l => (await db('listings').where({ id: l.id }).first()).acres;
  expect(Number(await acres(read))).toBe(0.25);
  expect(await acres(unread)).toBeNull();
  expect(await acres(house)).toBeNull();
});
