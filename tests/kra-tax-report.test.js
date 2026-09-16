import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';
import { DEFAULT_STAY_COMMISSION_RATE } from '../server/commissionRates.js';

// H5 (backend architecture audit): GET /api/stays/ext/kra-report filtered
// bookings.user_id -- the GUEST who made the booking -- so a host opening
// their own annual tax export saw their personal travel SPENDING reported as
// rental INCOME. The host is the listing's owner (listings.agent_id).
//
// This is a document someone files tax from, so the test asserts the two
// failure directions separately: the host's real income must be IN it, and
// the host's own spending as a guest elsewhere must be OUT of it.

const YEAR = 2026;

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

let seq = 0;
async function makeStayListing(ownerId, { status = 'live' } = {}) {
  seq += 1;
  const [{ id }] = await db('listings').insert({
    slug: `kra-listing-${Date.now()}-${seq}`, title: `KRA Listing ${seq}`, type: 'stay',
    county: 'Nairobi', town: 'Kilimani', price: 50000, nightly_rate: 50000,
    agent_id: ownerId, status,
  }).returning('id');
  return id;
}

async function makePaidStayBooking({ listingId, guestId, amount, checkIn }) {
  seq += 1;
  const [{ id }] = await db('bookings').insert({
    reference: `NYM-KRA-${Date.now()}-${seq}`, user_id: guestId, listing_id: listingId,
    type: 'stay', total_amount: amount, status: 'confirmed', payment_status: 'paid',
    check_in: checkIn, check_out: checkIn,
  }).returning('id');
  return id;
}

describe('GET /api/stays/ext/kra-report -- reports the HOST\'s income', () => {
  it("reports income from the host's own listings, not bookings the host made as a guest", async () => {
    const { user: host, token: hostToken } = await makeAuthedUser({ role: 'agent' });
    const { user: guest } = await makeAuthedUser({ role: 'buyer' });
    const { user: otherHost } = await makeAuthedUser({ role: 'agent' });

    // Real income: a guest paid 200,000 to stay at the host's listing.
    const hostListing = await makeStayListing(host.id);
    await makePaidStayBooking({ listingId: hostListing, guestId: guest.id, amount: 200000, checkIn: `${YEAR}-03-10` });

    // Noise: the host personally went and stayed somewhere else for 75,000.
    // That is SPENDING. Before the fix it was the only thing the report showed.
    const otherListing = await makeStayListing(otherHost.id);
    await makePaidStayBooking({ listingId: otherListing, guestId: host.id, amount: 75000, checkIn: `${YEAR}-04-02` });

    const res = await request(app).get(`/api/stays/ext/kra-report?year=${YEAR}`)
      .set('Authorization', `Bearer ${hostToken}`);
    expect(res.status).toBe(200);

    expect(res.body.summary.total_bookings).toBe(1);
    expect(res.body.summary.gross_income).toBe(200000);
    // The host's own 75,000 of travel spending must not appear anywhere.
    expect(res.body.summary.gross_income).not.toBe(75000);
    expect(res.body.summary.gross_income).not.toBe(275000);
    expect(res.body.bookings.every(b => b.listing_id === hostListing)).toBe(true);
  });

  it('still counts income from a listing that has since been delisted', async () => {
    // A tax report covers the whole year. Income from a listing that is no
    // longer live is still declarable -- scoping to live listings (as the
    // host dashboard reasonably does for current inventory) would under-report.
    const { user: host, token: hostToken } = await makeAuthedUser({ role: 'agent' });
    const { user: guest } = await makeAuthedUser({ role: 'buyer' });
    const soldListing = await makeStayListing(host.id, { status: 'sold' });
    await makePaidStayBooking({ listingId: soldListing, guestId: guest.id, amount: 120000, checkIn: `${YEAR}-06-01` });

    const res = await request(app).get(`/api/stays/ext/kra-report?year=${YEAR}`)
      .set('Authorization', `Bearer ${hostToken}`);
    expect(res.status).toBe(200);
    expect(res.body.summary.gross_income).toBe(120000);
  });

  it('nets income at the real ledger commission rate, not a hardcoded 9%', async () => {
    // The M6 half of this route: gross 200,000 at the real 3% leaves 194,000,
    // where the old hardcoded 0.09/0.91 produced 182,000.
    const { user: host, token: hostToken } = await makeAuthedUser({ role: 'agent' });
    const { user: guest } = await makeAuthedUser({ role: 'buyer' });
    const listingId = await makeStayListing(host.id);
    await db('stays_listings').insert({ listing_id: listingId, direct_booking_rate: DEFAULT_STAY_COMMISSION_RATE });
    await makePaidStayBooking({ listingId, guestId: guest.id, amount: 200000, checkIn: `${YEAR}-03-10` });

    const res = await request(app).get(`/api/stays/ext/kra-report?year=${YEAR}`)
      .set('Authorization', `Bearer ${hostToken}`);
    expect(res.status).toBe(200);
    expect(res.body.summary.platform_commission).toBe(Math.round(200000 * DEFAULT_STAY_COMMISSION_RATE));
    expect(res.body.summary.net_income).toBe(Math.round(200000 * (1 - DEFAULT_STAY_COMMISSION_RATE)));
    expect(res.body.summary.net_income).not.toBe(Math.round(200000 * 0.91));
  });

  it('excludes another host\'s income and unpaid bookings', async () => {
    const { user: host, token: hostToken } = await makeAuthedUser({ role: 'agent' });
    const { user: guest } = await makeAuthedUser({ role: 'buyer' });
    const { user: otherHost } = await makeAuthedUser({ role: 'agent' });

    const hostListing = await makeStayListing(host.id);
    await makePaidStayBooking({ listingId: hostListing, guestId: guest.id, amount: 100000, checkIn: `${YEAR}-05-05` });

    // Another host's earnings must never leak into this host's filing.
    const otherListing = await makeStayListing(otherHost.id);
    await makePaidStayBooking({ listingId: otherListing, guestId: guest.id, amount: 999000, checkIn: `${YEAR}-05-06` });

    // An unpaid booking is not income.
    seq += 1;
    await db('bookings').insert({
      reference: `NYM-KRA-UNPAID-${seq}`, user_id: guest.id, listing_id: hostListing,
      type: 'stay', total_amount: 500000, status: 'pending', payment_status: 'unpaid',
      check_in: `${YEAR}-05-07`, check_out: `${YEAR}-05-07`,
    });

    const res = await request(app).get(`/api/stays/ext/kra-report?year=${YEAR}`)
      .set('Authorization', `Bearer ${hostToken}`);
    expect(res.status).toBe(200);
    expect(res.body.summary.total_bookings).toBe(1);
    expect(res.body.summary.gross_income).toBe(100000);
  });

  it('returns a clean empty report for a host with no listings at all', async () => {
    const { token } = await makeAuthedUser({ role: 'buyer' });
    const res = await request(app).get(`/api/stays/ext/kra-report?year=${YEAR}`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.summary.total_bookings).toBe(0);
    expect(res.body.summary.gross_income).toBe(0);
    expect(res.body.summary.net_income).toBe(0);
    expect(res.body.bookings).toEqual([]);
  });

  it('files a first-of-the-month booking under that month, not the one before', async () => {
    // bookings.check_in is a DATE, which pg hands back as a JS Date at LOCAL
    // midnight. Reading it with the UTC getters in any timezone ahead of UTC
    // (Kenya is UTC+3) yields the previous day -- which would file 1 March's
    // income under February on a tax return. This pins the boundary.
    const { user: host, token: hostToken } = await makeAuthedUser({ role: 'agent' });
    const { user: guest } = await makeAuthedUser({ role: 'buyer' });
    const listingId = await makeStayListing(host.id);
    await makePaidStayBooking({ listingId, guestId: guest.id, amount: 100000, checkIn: `${YEAR}-03-01` });

    const res = await request(app).get(`/api/stays/ext/kra-report?year=${YEAR}`)
      .set('Authorization', `Bearer ${hostToken}`);
    expect(res.status).toBe(200);
    expect(res.body.monthly_breakdown[`${YEAR}-03`].bookings).toBe(1);
    expect(res.body.monthly_breakdown[`${YEAR}-03`].gross).toBe(100000);
    expect(res.body.monthly_breakdown[`${YEAR}-02`].bookings).toBe(0);
    expect(res.body.monthly_breakdown[`${YEAR}-02`].gross).toBe(0);
  });

  it('scopes to the requested tax year', async () => {
    const { user: host, token: hostToken } = await makeAuthedUser({ role: 'agent' });
    const { user: guest } = await makeAuthedUser({ role: 'buyer' });
    const listingId = await makeStayListing(host.id);
    await makePaidStayBooking({ listingId, guestId: guest.id, amount: 100000, checkIn: `${YEAR}-07-01` });
    await makePaidStayBooking({ listingId, guestId: guest.id, amount: 300000, checkIn: `${YEAR - 1}-07-01` });

    const res = await request(app).get(`/api/stays/ext/kra-report?year=${YEAR}`)
      .set('Authorization', `Bearer ${hostToken}`);
    expect(res.status).toBe(200);
    expect(res.body.summary.gross_income).toBe(100000);
    expect(res.body.year).toBe(YEAR);
  });
});
