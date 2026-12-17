import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';

// Hosts can run seasonal deals (a percentage off or a lower nightly price
// between two dates) and add video links to their stays. A deal shows on the
// public listing with the old price struck through and is applied night by
// night when a stay is booked; videos are links that open on the platform.

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');
const { stayLodging, dealNightlyRate, bestDealForNight, nairobiDateString } = await import('../shared/stay-pricing.js');
const { addDays } = await import('../shared/plans.js');
const { validateDeal, advertisedDeal } = await import('../server/stayExtras.js');
const { parseVideoLinkFor, STAY_VIDEO_HOSTS, PORTFOLIO_VIDEO_HOSTS } = await import('../server/videoLinks.js');
const { parseVideoLink } = await import('../server/routes/provider-portfolio.js');
const { dealDisplay, dealDates, dealOffer } = await import('../src/js/stay-deals.js');
const { hostStayPaymentSummary } = await import('../src/js/stay-payment-state.js');

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

const today = () => nairobiDateString();
let seq = 0;

async function hostWithStay({ nightly = 5000, cleaning = 0 } = {}) {
  seq += 1;
  const host = await makeAuthedUser({ role: 'host' });
  const [{ id: listingId }] = await db('listings').insert({
    slug: `deal-stay-${seq}-${Date.now()}`, title: `Deal Stay ${seq}`, type: 'stay', county: 'Kwale', town: 'Diani',
    price: nightly, nightly_rate: nightly, cleaning_fee: cleaning, agent_id: host.user.id, status: 'live',
  }).returning('id');
  return { host, listingId };
}

function addDeal(token, body) {
  return request(app).post('/api/stays/ext/host-dashboard/deals').set('Authorization', `Bearer ${token}`).send(body);
}

describe('pricing a stay night by night', () => {
  const xmas = { id: 1, name: 'Christmas Special', starts_on: '2026-12-20', ends_on: '2026-12-22', discount_type: 'percent', percent_off: 20 };
  const fixed = { id: 2, name: 'Boxing Day', starts_on: '2026-12-22', ends_on: '2026-12-23', discount_type: 'price', deal_price: 3000 };

  it('discounts only the nights a deal covers, and the cheaper deal wins on a shared night', () => {
    const l = stayLodging({ baseRate: 5000, checkIn: '2026-12-19', nights: 5, deals: [xmas, fixed] });
    // 19th full price, 20th and 21st 20% off, 22nd and 23rd at the fixed 3,000.
    expect(l).toEqual({
      lodging: 19000, fullLodging: 25000, discount: 6000,
      deals: [{ id: 1, name: 'Christmas Special', nights: 2, saved: 2000 }, { id: 2, name: 'Boxing Day', nights: 2, saved: 4000 }],
    });
  });

  it('ignores deals outside the stay and deals that would not lower the price', () => {
    expect(stayLodging({ baseRate: 5000, checkIn: '2027-01-05', nights: 2, deals: [xmas] }).discount).toBe(0);
    expect(dealNightlyRate({ discount_type: 'price', deal_price: 9000 }, 5000)).toBe(5000);
    expect(bestDealForNight([{ ...fixed, deal_price: 9000 }], '2026-12-22', 5000)).toBeNull();
  });
});

describe('validating a deal', () => {
  const listing = { id: 9, price: 8000, nightly_rate: 8000 };
  const base = { name: 'Easter Escape', starts_on: '2027-03-26', ends_on: '2027-03-29', discount_type: 'percent', percent_off: 15 };
  const t = '2026-12-01';

  it('accepts a percentage or a lower nightly price', () => {
    expect(validateDeal(base, listing, t).deal).toMatchObject({ discount_type: 'percent', percent_off: 15, deal_price: null });
    expect(validateDeal({ ...base, discount_type: 'price', deal_price: 6400 }, listing, t).deal).toMatchObject({ discount_type: 'price', deal_price: 6400 });
  });

  it('refuses what would mislead or make no sense', () => {
    const errors = [
      [{ ...base, name: '' }, /name/],
      [{ ...base, ends_on: '2027-03-20' }, /end on or after/],
      [{ ...base, starts_on: '2026-11-01', ends_on: '2026-11-05' }, /already be over/],
      [{ ...base, ends_on: '2028-06-01' }, /up to a year/],
      [{ ...base, percent_off: 3 }, /5% to 90%/],
      [{ ...base, percent_off: 95 }, /5% to 90%/],
      [{ ...base, percent_off: 12.5 }, /whole percentage/],
      [{ ...base, discount_type: 'price', deal_price: 8000 }, /below the normal KES 8,000/],
      [{ ...base, discount_type: 'free' }, /percentage off or a new nightly price/],
    ];
    for (const [body, msg] of errors) expect(validateDeal(body, listing, t).error).toMatch(msg);
    expect(validateDeal({ ...base, discount_type: 'price', deal_price: 100 }, null, t).error).toMatch(/one listing/);
  });
});

describe('a host running deals', () => {
  it('adds, lists and removes deals on their own stays only', async () => {
    const { host, listingId } = await hostWithStay({ nightly: 8000 });
    const res = await addDeal(host.token, { listing_id: listingId, name: 'Christmas Special', starts_on: addDays(today(), 10), ends_on: addDays(today(), 20), discount_type: 'percent', percent_off: 20 });
    expect(res.status).toBe(201);
    const allStays = await addDeal(host.token, { listing_id: null, name: 'Long Rains', starts_on: addDays(today(), 30), ends_on: addDays(today(), 60), discount_type: 'percent', percent_off: 10 });
    expect(allStays.status).toBe(201);

    const list = await request(app).get('/api/stays/ext/host-dashboard/deals').set('Authorization', `Bearer ${host.token}`);
    expect(list.body.map(d => [d.name, d.listing_title])).toEqual([['Christmas Special', expect.stringContaining('Deal Stay')], ['Long Rains', null]]);

    const other = await hostWithStay();
    expect((await addDeal(other.host.token, { listing_id: listingId, name: 'Hijack', starts_on: addDays(today(), 1), ends_on: addDays(today(), 2), discount_type: 'percent', percent_off: 50 })).status).toBe(404);
    expect((await request(app).delete(`/api/stays/ext/host-dashboard/deals/${res.body.id}`).set('Authorization', `Bearer ${other.host.token}`)).status).toBe(404);
    expect((await request(app).delete(`/api/stays/ext/host-dashboard/deals/${res.body.id}`).set('Authorization', `Bearer ${host.token}`)).status).toBe(200);
  });

  it('shows the deal on the public listing, struck-through price included', async () => {
    const { host, listingId } = await hostWithStay({ nightly: 8000 });
    await addDeal(host.token, { listing_id: listingId, name: 'Festive Week', starts_on: addDays(today(), -1), ends_on: addDays(today(), 5), discount_type: 'percent', percent_off: 20 });

    const feed = await request(app).get('/api/listings?type=stay');
    const row = feed.body.data.find(r => r.id === listingId);
    expect(row.deal).toMatchObject({ name: 'Festive Week', active_now: true, deal_rate: 6400, base_rate: 8000 });
    expect(row.videos).toEqual([]);
    expect(dealDisplay(row)).toMatchObject({ now: true, base: 8000, rate: 6400, ribbon: 'Festive Week · 20% off' });

    const one = await request(app).get(`/api/listings/${listingId}`);
    expect(one.body.deal.name).toBe('Festive Week');
  });

  it('advertises an upcoming deal within 60 days without striking the price yet', async () => {
    const { host, listingId } = await hostWithStay({ nightly: 8000 });
    await addDeal(host.token, { listing_id: listingId, name: 'Easter Escape', starts_on: addDays(today(), 20), ends_on: addDays(today(), 23), discount_type: 'price', deal_price: 6000 });
    await addDeal(host.token, { listing_id: listingId, name: 'Far Off', starts_on: addDays(today(), 90), ends_on: addDays(today(), 95), discount_type: 'percent', percent_off: 50 });
    const row = (await request(app).get('/api/listings?type=stay')).body.data.find(r => r.id === listingId);
    expect(row.deal).toMatchObject({ name: 'Easter Escape', active_now: false, deal_rate: 6000 });
    const shown = dealDisplay(row);
    expect(shown.now).toBe(false);
    expect(shown.note).toMatch(/^Easter Escape: KES 6,000 a night, /);
  });

  it('prices a booking night by night and freezes the saving on it', async () => {
    const { host, listingId } = await hostWithStay({ nightly: 5000 });
    // A 20% deal covering the 2nd and 3rd of a 4-night stay.
    await addDeal(host.token, { listing_id: listingId, name: 'Midweek Deal', starts_on: addDays(today(), 31), ends_on: addDays(today(), 32), discount_type: 'percent', percent_off: 20 });
    const guest = await makeAuthedUser({ role: 'buyer' });
    const res = await request(app).post('/api/bookings').set('Authorization', `Bearer ${guest.token}`)
      .send({ listing_id: listingId, type: 'stay', check_in: addDays(today(), 30), check_out: addDays(today(), 34), guests: 2 });
    expect(res.status).toBe(201);
    const b = await db('bookings').where({ id: res.body.id }).first();
    // 4 × 5,000 = 20,000 less 2 × 1,000 = 18,000; + 4% guest fee (720) = 18,720.
    expect([Number(b.subtotal_amount), Number(b.discount_amount), b.deal_summary, Number(b.total_amount), Number(b.commission_amount)])
      .toEqual([18000, 2000, 'Midweek Deal', 18720, 720]);
    expect(res.body).toMatchObject({ discount_amount: 2000, deal_summary: 'Midweek Deal' });

    // Deleting the deal later never changes the booking.
    const deals = await request(app).get('/api/stays/ext/host-dashboard/deals').set('Authorization', `Bearer ${host.token}`);
    await request(app).delete(`/api/stays/ext/host-dashboard/deals/${deals.body[0].id}`).set('Authorization', `Bearer ${host.token}`);
    expect(Number((await db('bookings').where({ id: b.id }).first()).total_amount)).toBe(18720);

    const list = await request(app).get('/api/stays/ext/host-dashboard/bookings').set('Authorization', `Bearer ${host.token}`);
    expect(hostStayPaymentSummary(list.body[0]).lines).toContain('Midweek Deal: guest saved KES 2,000');
  });

  it('applies a host\'s all-stays deal, and gives the booking modal every deal from today on', async () => {
    const { host, listingId } = await hostWithStay({ nightly: 10000 });
    await addDeal(host.token, { listing_id: null, name: 'Launch Week', starts_on: addDays(today(), 40), ends_on: addDays(today(), 45), discount_type: 'percent', percent_off: 10 });
    const terms = await request(app).get(`/api/stays/ext/booking-terms/${listingId}`);
    expect(terms.body.deals).toEqual([expect.objectContaining({ name: 'Launch Week', listing_id: null, percent_off: 10 })]);
    const guest = await makeAuthedUser({ role: 'buyer' });
    const res = await request(app).post('/api/bookings').set('Authorization', `Bearer ${guest.token}`)
      .send({ listing_id: listingId, type: 'stay', check_in: addDays(today(), 40), check_out: addDays(today(), 42), guests: 1 });
    expect(Number((await db('bookings').where({ id: res.body.id }).first()).subtotal_amount)).toBe(18000);
  });
});

describe('advertisedDeal', () => {
  it('prefers the cheapest deal running today, then the soonest upcoming one', () => {
    const t = '2026-12-10';
    const deals = [
      { id: 1, name: 'A', starts_on: '2026-12-01', ends_on: '2026-12-31', discount_type: 'percent', percent_off: 10 },
      { id: 2, name: 'B', starts_on: '2026-12-05', ends_on: '2026-12-15', discount_type: 'percent', percent_off: 25 },
      { id: 3, name: 'C', starts_on: '2026-12-20', ends_on: '2026-12-25', discount_type: 'percent', percent_off: 50 },
    ];
    expect(advertisedDeal(deals, 1000, t)).toMatchObject({ id: 2, active_now: true, deal_rate: 750 });
    expect(advertisedDeal(deals.slice(2), 1000, t)).toMatchObject({ id: 3, active_now: false });
    expect(advertisedDeal([], 1000, t)).toBeNull();
  });

  it('words dates and offers for the cards', () => {
    expect(dealDates({ starts_on: '2026-12-20', ends_on: '2027-01-02' })).toBe('20 Dec 2026 – 2 Jan 2027');
    expect(dealDates({ starts_on: '2027-04-02', ends_on: '2027-04-05' })).toBe('2 Apr – 5 Apr 2027');
    expect(dealOffer({ discount_type: 'percent', percent_off: 20 })).toBe('20% off');
    expect(dealOffer({ discount_type: 'price', deal_price: 6400 })).toBe('KES 6,400 a night');
  });
});

describe('video links on stays', () => {
  it('accepts YouTube, TikTok, Instagram and Facebook links for stays, and keeps providers to their three', () => {
    expect(parseVideoLinkFor(STAY_VIDEO_HOSTS, 'https://www.facebook.com/omari/videos/123')).toEqual({ url: 'https://www.facebook.com/omari/videos/123', platform: 'facebook' });
    expect(parseVideoLinkFor(STAY_VIDEO_HOSTS, 'fb.watch/abc123')).toMatchObject({ platform: 'facebook' });
    expect(parseVideoLinkFor(STAY_VIDEO_HOSTS, 'https://youtu.be/xyz#t=10')).toEqual({ url: 'https://youtu.be/xyz', platform: 'youtube' });
    expect(parseVideoLinkFor(STAY_VIDEO_HOSTS, 'https://evil.example.com/video')).toBeNull();
    expect(parseVideoLinkFor(STAY_VIDEO_HOSTS, 'javascript:alert(1)')).toBeNull();
    expect(parseVideoLink('https://www.facebook.com/omari/videos/123')).toBeNull();
    expect(Object.values(PORTFOLIO_VIDEO_HOSTS)).not.toContain('facebook');
  });

  it('a host adds and removes videos on their own stays, up to six, and they show on the listing', async () => {
    const { host, listingId } = await hostWithStay();
    // consent: the owner confirms it's their video and everyone in it agreed
    // (2026-12-17); videos show publicly only on a verified listing.
    const add = (token, url, extra = {}) => request(app).post('/api/stays/ext/host-dashboard/videos').set('Authorization', `Bearer ${token}`).send({ listing_id: listingId, url, consent: true, ...extra });
    await db('listings').where({ id: listingId }).update({ verified: true });
    const first = await add(host.token, 'https://www.youtube.com/watch?v=abc', { caption: 'Sunset from the deck' });
    expect(first.status).toBe(201);
    expect((await add(host.token, 'https://www.youtube.com/watch?v=abc')).status).toBe(409);
    expect((await add(host.token, 'https://example.com/v')).status).toBe(400);
    const other = await hostWithStay();
    expect((await add(other.host.token, 'https://www.tiktok.com/@x/video/1')).status).toBe(404);

    for (let i = 2; i <= 6; i += 1) expect((await add(host.token, `https://www.tiktok.com/@omari/video/${i}`)).status).toBe(201);
    expect((await add(host.token, 'https://www.tiktok.com/@omari/video/7')).status).toBe(400);

    const row = (await request(app).get('/api/listings?type=stay')).body.data.find(r => r.id === listingId);
    expect(row.videos).toHaveLength(6);
    expect(row.videos[0]).toMatchObject({ platform: 'youtube', caption: 'Sunset from the deck' });

    const del = await request(app).delete(`/api/stays/ext/host-dashboard/videos/${first.body.id}`).set('Authorization', `Bearer ${other.host.token}`);
    expect(del.status).toBe(404);
    expect((await request(app).delete(`/api/stays/ext/host-dashboard/videos/${first.body.id}`).set('Authorization', `Bearer ${host.token}`)).status).toBe(200);
    const mine = await request(app).get('/api/stays/ext/host-dashboard/videos').set('Authorization', `Bearer ${host.token}`);
    expect(mine.body).toHaveLength(5);
  });
});
