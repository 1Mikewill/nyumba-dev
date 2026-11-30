import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import fs from 'fs';
import path from 'path';

// Geocoding is best-effort and network-bound; it has nothing to do with
// what these tests pin.
vi.mock('../server/routes/geocode.js', async (orig) => ({
  ...(await orig()),
  geocodePlace: vi.fn(async () => null),
}));

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');
const { COUNTY_VIBE } = await import('../server/stayVibe.js');

// The Add a Property / Add a Stay / Add Land Listing form and the browse
// filters have to agree: every field the form saves is one a filter reads,
// using the same codes. These pin the server side of that contract -- stay
// search details saved in one request and picked up by the Monthly Stays tab
// and its guest chips, the Stays category a host can correct, and the
// Destinations tab reading real listings instead of typed-in prices.

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

function postListing(token, body) {
  return request(app).post('/api/listings').set('Authorization', `Bearer ${token}`).send(body);
}
const stay = (over = {}) => ({ title: 'Palm Breeze Cottage', type: 'stay', county: 'Kwale', town: 'Diani', price: 9000, nightly_rate: 9000, ...over });

async function goLive(id) { await db('listings').where({ id }).update({ status: 'live' }); }

describe('POST /api/listings -- stay search details', () => {
  it('saves Booking Duration and Best Suited For as a stays_listings row the Monthly Stays tab reads', async () => {
    const { token } = await makeAuthedUser({ role: 'host' });
    const res = await postListing(token, stay({ booking_duration: 'monthly', target_guest: 'corporate', weekly_rate: 50000, monthly_rate: 160000 }));
    expect(res.status).toBe(201);

    const meta = await db('stays_listings').where({ listing_id: res.body.id }).first();
    expect(meta.stay_category).toBe('medium');
    expect(meta.min_nights).toBe(7);
    expect(meta.max_nights).toBe(30);
    expect(meta.target_guest).toBe('corporate');
    expect(Number(meta.weekly_rate)).toBe(50000);
    expect(Number(meta.monthly_rate)).toBe(160000);
  });

  it('files an Extended (31-90 night) stay as long, and the Monthly tab lists medium and long but not short', async () => {
    const { token } = await makeAuthedUser({ role: 'host' });
    const monthly = await postListing(token, stay({ title: 'Monthly Flat', booking_duration: 'monthly', target_guest: 'digital_nomad' }));
    const extended = await postListing(token, stay({ title: 'Extended Villa', booking_duration: 'extended', target_guest: 'digital_nomad' }));
    const short = await postListing(token, stay({ title: 'Weekend Room', booking_duration: 'short', target_guest: 'digital_nomad' }));
    for (const r of [monthly, extended, short]) await goLive(r.body.id);
    expect((await db('stays_listings').where({ listing_id: extended.body.id }).first()).stay_category).toBe('long');

    const res = await request(app).get('/api/stays/ext/listings?category=medium,long&target_guest=digital_nomad');
    expect(res.status).toBe(200);
    const titles = res.body.data.map(r => r.title).sort();
    expect(titles).toEqual(['Extended Villa', 'Monthly Flat']);
  });

  it('only the chosen guest type matches a guest chip', async () => {
    const { token } = await makeAuthedUser({ role: 'host' });
    const ngo = await postListing(token, stay({ title: 'Gigiri Flat', county: 'Nairobi', town: 'Gigiri', booking_duration: 'monthly', target_guest: 'ngo_embassy' }));
    const any = await postListing(token, stay({ title: 'Any Guest Flat', county: 'Nairobi', town: 'Kilimani', booking_duration: 'monthly' }));
    await goLive(ngo.body.id); await goLive(any.body.id);

    const res = await request(app).get('/api/stays/ext/listings?category=medium,long&target_guest=ngo_embassy');
    expect(res.body.data.map(r => r.title)).toEqual(['Gigiri Flat']);
    const all = await request(app).get('/api/stays/ext/listings?category=medium,long');
    expect(all.body.data.map(r => r.title).sort()).toEqual(['Any Guest Flat', 'Gigiri Flat']);
  });

  it('creates no stays_listings row for a stay sent without any search details (unchanged behaviour)', async () => {
    const { token } = await makeAuthedUser({ role: 'host' });
    const res = await postListing(token, stay());
    expect(res.status).toBe(201);
    expect(await db('stays_listings').where({ listing_id: res.body.id }).first()).toBeFalsy();
  });

  it('uses the Stay Category the host picked, and falls back to the county default when none is sent', async () => {
    const { token } = await makeAuthedUser({ role: 'host' });
    const picked = await postListing(token, stay({ title: 'Shimba Hills Lodge', stay_vibe: 'mountain' }));
    const derived = await postListing(token, stay({ title: 'Diani Beach House' }));
    const laikipia = await postListing(token, stay({ title: 'Conservancy Tents', county: 'Laikipia', town: 'Nanyuki' }));
    expect((await db('listings').where({ id: picked.body.id }).first()).stay_vibe).toBe('mountain');
    expect((await db('listings').where({ id: derived.body.id }).first()).stay_vibe).toBe('beachfront');
    // Laikipia had no category at all before; Nanyuki is one of the Stays
    // page's own destinations.
    expect((await db('listings').where({ id: laikipia.body.id }).first()).stay_vibe).toBe('safari');
  });

  it.each([
    ['stay_vibe', 'desert'],
    ['target_guest', 'tourist'],
    ['booking_duration', 'forever'],
  ])('rejects a %s no filter would ever match (%s)', async (field, value) => {
    const { token } = await makeAuthedUser({ role: 'host' });
    const res = await postListing(token, stay({ [field]: value }));
    expect(res.status).toBe(400);
    expect(await db('listings').count('id as n').first()).toEqual({ n: '0' });
  });
});

describe('Destinations', () => {
  it('GET /api/listings?destination= returns only stays in that place', async () => {
    const { token } = await makeAuthedUser({ role: 'host' });
    const ids = {};
    for (const [key, county, town] of [
      ['diani', 'Kwale', 'Diani Beach Road'],
      ['ukunda', 'Kwale', 'Ukunda'],
      ['msambweni', 'Kwale', 'Msambweni'],
      ['naivasha', 'Nakuru', 'Naivasha'],
      ['nakuru', 'Nakuru', 'Nakuru Town'],
      ['mombasa', 'Mombasa', 'Nyali'],
    ]) {
      const r = await postListing(token, stay({ title: `Stay ${key}`, county, town }));
      ids[key] = r.body.id;
      await goLive(r.body.id);
    }

    const diani = await request(app).get('/api/listings?type=stay&destination=diani');
    expect(diani.body.data.map(r => r.title).sort()).toEqual(['Stay diani', 'Stay ukunda']);
    const naivasha = await request(app).get('/api/listings?type=stay&destination=naivasha');
    expect(naivasha.body.data.map(r => r.title)).toEqual(['Stay naivasha']);
    const nakuru = await request(app).get('/api/listings?type=stay&destination=nakuru');
    expect(nakuru.body.data.map(r => r.title)).toEqual(['Stay nakuru']);
    // An unknown destination matches nothing, never everything.
    const unknown = await request(app).get('/api/listings?type=stay&destination=atlantis');
    expect(unknown.body.data).toEqual([]);
  });

  it('GET /api/stays/ext/destinations counts live stays and quotes the cheapest real nightly price', async () => {
    const { token } = await makeAuthedUser({ role: 'host' });
    const a = await postListing(token, stay({ title: 'Cheap Diani', price: 6500, nightly_rate: 6500 }));
    const b = await postListing(token, stay({ title: 'Dear Diani', price: 22000, nightly_rate: 22000 }));
    const pending = await postListing(token, stay({ title: 'Pending Diani', price: 3000, nightly_rate: 3000 }));
    await goLive(a.body.id); await goLive(b.body.id);

    const res = await request(app).get('/api/stays/ext/destinations');
    expect(res.status).toBe(200);
    const diani = res.body.find(d => d.id === 'diani');
    expect(diani.listings_count).toBe(2);
    expect(diani.from_nightly).toBe(6500); // the pending KES 3,000 stay is not live
    const lamu = res.body.find(d => d.id === 'lamu');
    expect(lamu.listings_count).toBe(0);
    expect(lamu.from_nightly).toBeNull();
    // No invented averages left in the payload.
    expect(res.body.every(d => d.avg_nightly === undefined)).toBe(true);
    expect(pending.status).toBe(201);
  });
});

describe('the form pre-picks the same Stay Category the server would derive', () => {
  it('keeps the client county table in app.js identical to server/stayVibe.js', () => {
    const src = fs.readFileSync(path.join(process.cwd(), 'src/js/app.js'), 'utf8');
    const block = src.match(/var AB_COUNTY_VIBE = \{([\s\S]*?)\};/)[1];
    const client = {};
    for (const m of block.matchAll(/(?:'([^']+)'|([A-Za-z]+))\s*:\s*'([a-z]+)'/g)) client[m[1] || m[2]] = m[3];
    expect(client).toEqual(COUNTY_VIBE);
  });
});
