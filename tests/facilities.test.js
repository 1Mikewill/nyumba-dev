import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

// A host's bookable extras (Sawela Resort's Spa, Go-Karting, a Conference
// Room), deliberately a fresh table from provider_services -- these tests
// cover the bug that replacement fixes: a facility must only ever surface
// for its own property/listing, never mixed into an unrelated marketplace
// category the way provider_services' shared catalog previously allowed.
describe('Listing facilities', () => {
  describe('POST /api/facilities', () => {
    it('creates a property-level facility for a property the host owns', async () => {
      const { token: hostToken, user: host } = await makeAuthedUser({ role: 'host' });
      const [{ id: propertyId }] = await db('properties').insert({
        title: 'Sawela Resort', county: 'Nakuru', town: 'Naivasha', agent_id: host.id, status: 'live',
      }).returning('id');

      const res = await request(app).post('/api/facilities').set('Authorization', `Bearer ${hostToken}`)
        .send({ property_id: propertyId, name: 'Spa', price: 3500, rate_unit: 'per_guest' });
      expect(res.status).toBe(201);
      const facility = await db('listing_facilities').where({ id: res.body.id }).first();
      expect(facility.property_id).toBe(propertyId);
      expect(facility.listing_id).toBeNull();
      expect(Number(facility.price)).toBe(3500);
      expect(facility.status).toBe('live');
    });

    it('creates a listing-level facility for a standalone stay the host owns', async () => {
      const { token: hostToken, user: host } = await makeAuthedUser({ role: 'host' });
      const [{ id: listingId }] = await db('listings').insert({
        slug: 'standalone-stay', title: 'Lone Cabin', type: 'stay', county: 'Nyeri', town: 'Nyeri Town',
        price: 8000, agent_id: host.id, status: 'live',
      }).returning('id');

      const res = await request(app).post('/api/facilities').set('Authorization', `Bearer ${hostToken}`)
        .send({ listing_id: listingId, name: 'Bonfire Setup', price: 1500, rate_unit: 'per_booking' });
      expect(res.status).toBe(201);
      const facility = await db('listing_facilities').where({ id: res.body.id }).first();
      expect(facility.listing_id).toBe(listingId);
      expect(facility.property_id).toBeNull();
    });

    it('rejects adding a facility to a property the caller does not own', async () => {
      const { user: owner } = await makeAuthedUser({ role: 'host' });
      const { token: attackerToken } = await makeAuthedUser({ role: 'host' });
      const [{ id: propertyId }] = await db('properties').insert({
        title: 'Not Yours Resort', county: 'Nakuru', town: 'Naivasha', agent_id: owner.id, status: 'live',
      }).returning('id');

      const res = await request(app).post('/api/facilities').set('Authorization', `Bearer ${attackerToken}`)
        .send({ property_id: propertyId, name: 'Spa', price: 1000, rate_unit: 'per_guest' });
      expect(res.status).toBe(403);
      expect(await db('listing_facilities').where({ property_id: propertyId })).toHaveLength(0);
    });

    it('rejects a request with both property_id and listing_id, or neither', async () => {
      const { token } = await makeAuthedUser({ role: 'host' });
      const bothRes = await request(app).post('/api/facilities').set('Authorization', `Bearer ${token}`)
        .send({ property_id: 1, listing_id: 1, name: 'X', price: 100 });
      expect(bothRes.status).toBe(400);
      const neitherRes = await request(app).post('/api/facilities').set('Authorization', `Bearer ${token}`)
        .send({ name: 'X', price: 100 });
      expect(neitherRes.status).toBe(400);
    });

    // OMARI REVIEWER finding (High, confirmed): rate_unit reached the
    // public booking page's innerHTML unescaped, so an unchecked value here
    // was a real stored-XSS vector -- a host could PATCH in a script payload
    // that ran in every guest's (or admin's) browser the moment they opened
    // that stay's booking modal, with no review queue to catch it afterward.
    it('rejects a rate_unit that is not one of the four real values, closing the stored-XSS path', async () => {
      const { token, user: host } = await makeAuthedUser({ role: 'host' });
      const [{ id: listingId }] = await db('listings').insert({
        slug: 'xss-rate-unit-listing', title: 'XSS Test Cabin', type: 'stay', county: 'Nyeri', town: 'Nyeri Town',
        price: 8000, agent_id: host.id, status: 'live',
      }).returning('id');

      const res = await request(app).post('/api/facilities').set('Authorization', `Bearer ${token}`)
        .send({ listing_id: listingId, name: 'Spa', price: 1000, rate_unit: '"><img src=x onerror=alert(1)>' });
      expect(res.status).toBe(400);
      expect(await db('listing_facilities').where({ listing_id: listingId })).toHaveLength(0);
    });

    it('rejects a negative or non-numeric price', async () => {
      const { token, user: host } = await makeAuthedUser({ role: 'host' });
      const [{ id: listingId }] = await db('listings').insert({
        slug: 'bad-price-listing', title: 'Bad Price Cabin', type: 'stay', county: 'Nyeri', town: 'Nyeri Town',
        price: 8000, agent_id: host.id, status: 'live',
      }).returning('id');

      const negativeRes = await request(app).post('/api/facilities').set('Authorization', `Bearer ${token}`)
        .send({ listing_id: listingId, name: 'Spa', price: -500 });
      expect(negativeRes.status).toBe(400);
      const nonNumericRes = await request(app).post('/api/facilities').set('Authorization', `Bearer ${token}`)
        .send({ listing_id: listingId, name: 'Spa', price: 'abc' });
      expect(nonNumericRes.status).toBe(400);
      expect(await db('listing_facilities').where({ listing_id: listingId })).toHaveLength(0);
    });
  });

  describe('GET /api/facilities/for-listing/:listingId', () => {
    it('shows a property-level facility on every room-type listing under that property, not just one', async () => {
      const { user: host } = await makeAuthedUser({ role: 'host' });
      const [{ id: propertyId }] = await db('properties').insert({
        title: 'Sawela Resort', county: 'Nakuru', town: 'Naivasha', agent_id: host.id, status: 'live',
      }).returning('id');
      const [{ id: room1 }] = await db('listings').insert({
        slug: 'sawela-room-1', title: 'Garden Room', type: 'stay', county: 'Nakuru', town: 'Naivasha',
        price: 9000, property_id: propertyId, agent_id: host.id, status: 'live',
      }).returning('id');
      const [{ id: room2 }] = await db('listings').insert({
        slug: 'sawela-room-2', title: 'Lake View Suite', type: 'stay', county: 'Nakuru', town: 'Naivasha',
        price: 15000, property_id: propertyId, agent_id: host.id, status: 'live',
      }).returning('id');
      await db('listing_facilities').insert({ property_id: propertyId, name: 'Go-Karting', price: 2000, rate_unit: 'per_session', status: 'live' });

      const res1 = await request(app).get(`/api/facilities/for-listing/${room1}`);
      const res2 = await request(app).get(`/api/facilities/for-listing/${room2}`);
      expect(res1.body.map(f => f.name)).toContain('Go-Karting');
      expect(res2.body.map(f => f.name)).toContain('Go-Karting');
    });

    it('shows a listing-level facility only for that standalone listing', async () => {
      const { user: host } = await makeAuthedUser({ role: 'host' });
      const [{ id: listingId }] = await db('listings').insert({
        slug: 'solo-cabin', title: 'Solo Cabin', type: 'stay', county: 'Nyeri', town: 'Nyeri Town',
        price: 8000, agent_id: host.id, status: 'live',
      }).returning('id');
      const [{ id: otherListingId }] = await db('listings').insert({
        slug: 'other-cabin', title: 'Other Cabin', type: 'stay', county: 'Nyeri', town: 'Nyeri Town',
        price: 7000, agent_id: host.id, status: 'live',
      }).returning('id');
      await db('listing_facilities').insert({ listing_id: listingId, name: 'Bonfire', price: 1500, rate_unit: 'per_booking', status: 'live' });

      const res = await request(app).get(`/api/facilities/for-listing/${otherListingId}`);
      expect(res.body).toHaveLength(0);
    });

    it('never returns a hidden facility publicly', async () => {
      const { user: host } = await makeAuthedUser({ role: 'host' });
      const [{ id: listingId }] = await db('listings').insert({
        slug: 'hidden-fac-listing', title: 'Hidden Fac Cabin', type: 'stay', county: 'Nyeri', town: 'Nyeri Town',
        price: 8000, agent_id: host.id, status: 'live',
      }).returning('id');
      await db('listing_facilities').insert({ listing_id: listingId, name: 'Retired Facility', price: 1000, rate_unit: 'per_booking', status: 'hidden' });

      const res = await request(app).get(`/api/facilities/for-listing/${listingId}`);
      expect(res.body).toHaveLength(0);
    });
  });

  describe('GET /api/facilities/mine', () => {
    it('groups facilities under their owning property/listing title', async () => {
      const { token: hostToken, user: host } = await makeAuthedUser({ role: 'host' });
      const [{ id: propertyId }] = await db('properties').insert({
        title: 'Sawela Resort', county: 'Nakuru', town: 'Naivasha', agent_id: host.id, status: 'live',
      }).returning('id');
      await db('listing_facilities').insert([
        { property_id: propertyId, name: 'Spa', price: 3500, rate_unit: 'per_guest', status: 'live' },
        { property_id: propertyId, name: 'Go-Karting', price: 2000, rate_unit: 'per_session', status: 'live' },
      ]);

      const res = await request(app).get('/api/facilities/mine').set('Authorization', `Bearer ${hostToken}`);
      expect(res.status).toBe(200);
      expect(res.body).toHaveLength(2);
      expect(res.body.every(f => f.property_title === 'Sawela Resort')).toBe(true);
    });

    it('does not leak another host\'s facilities', async () => {
      const { user: otherHost } = await makeAuthedUser({ role: 'host' });
      const { token: myToken } = await makeAuthedUser({ role: 'host' });
      const [{ id: propertyId }] = await db('properties').insert({
        title: 'Someone Else\'s Resort', county: 'Nakuru', town: 'Naivasha', agent_id: otherHost.id, status: 'live',
      }).returning('id');
      await db('listing_facilities').insert({ property_id: propertyId, name: 'Spa', price: 3500, rate_unit: 'per_guest', status: 'live' });

      const res = await request(app).get('/api/facilities/mine').set('Authorization', `Bearer ${myToken}`);
      expect(res.body).toHaveLength(0);
    });
  });

  describe('PATCH/DELETE /api/facilities/:id', () => {
    it('lets the owner hide and later delete their own facility', async () => {
      const { token: hostToken, user: host } = await makeAuthedUser({ role: 'host' });
      const [{ id: propertyId }] = await db('properties').insert({
        title: 'Sawela Resort', county: 'Nakuru', town: 'Naivasha', agent_id: host.id, status: 'live',
      }).returning('id');
      const [{ id: facilityId }] = await db('listing_facilities').insert({
        property_id: propertyId, name: 'Spa', price: 3500, rate_unit: 'per_guest', status: 'live',
      }).returning('id');

      const patchRes = await request(app).patch(`/api/facilities/${facilityId}`).set('Authorization', `Bearer ${hostToken}`)
        .send({ status: 'hidden' });
      expect(patchRes.status).toBe(200);
      expect((await db('listing_facilities').where({ id: facilityId }).first()).status).toBe('hidden');

      const deleteRes = await request(app).delete(`/api/facilities/${facilityId}`).set('Authorization', `Bearer ${hostToken}`);
      expect(deleteRes.status).toBe(200);
      expect(await db('listing_facilities').where({ id: facilityId }).first()).toBeFalsy();
    });

    it('rejects a non-owner updating or deleting a facility', async () => {
      const { user: owner } = await makeAuthedUser({ role: 'host' });
      const { token: attackerToken } = await makeAuthedUser({ role: 'host' });
      const [{ id: propertyId }] = await db('properties').insert({
        title: 'Sawela Resort', county: 'Nakuru', town: 'Naivasha', agent_id: owner.id, status: 'live',
      }).returning('id');
      const [{ id: facilityId }] = await db('listing_facilities').insert({
        property_id: propertyId, name: 'Spa', price: 3500, rate_unit: 'per_guest', status: 'live',
      }).returning('id');

      const patchRes = await request(app).patch(`/api/facilities/${facilityId}`).set('Authorization', `Bearer ${attackerToken}`)
        .send({ status: 'hidden' });
      expect(patchRes.status).toBe(403);
      const deleteRes = await request(app).delete(`/api/facilities/${facilityId}`).set('Authorization', `Bearer ${attackerToken}`);
      expect(deleteRes.status).toBe(403);
    });

    it('rejects a PATCH with a bad rate_unit, price, or status, leaving the facility unchanged', async () => {
      const { token: hostToken, user: host } = await makeAuthedUser({ role: 'host' });
      const [{ id: propertyId }] = await db('properties').insert({
        title: 'Sawela Resort', county: 'Nakuru', town: 'Naivasha', agent_id: host.id, status: 'live',
      }).returning('id');
      const [{ id: facilityId }] = await db('listing_facilities').insert({
        property_id: propertyId, name: 'Spa', price: 3500, rate_unit: 'per_guest', status: 'live',
      }).returning('id');

      const badRateUnit = await request(app).patch(`/api/facilities/${facilityId}`).set('Authorization', `Bearer ${hostToken}`)
        .send({ rate_unit: '"><script>alert(1)</script>' });
      expect(badRateUnit.status).toBe(400);
      const badPrice = await request(app).patch(`/api/facilities/${facilityId}`).set('Authorization', `Bearer ${hostToken}`)
        .send({ price: -100 });
      expect(badPrice.status).toBe(400);
      const badStatus = await request(app).patch(`/api/facilities/${facilityId}`).set('Authorization', `Bearer ${hostToken}`)
        .send({ status: 'pending' }); // a real value elsewhere in this app, just not a valid one here
      expect(badStatus.status).toBe(400);

      const facility = await db('listing_facilities').where({ id: facilityId }).first();
      expect(facility.rate_unit).toBe('per_guest');
      expect(Number(facility.price)).toBe(3500);
      expect(facility.status).toBe('live');
    });
  });

  describe('POST /api/bookings -- facility_ids fold into a stay booking\'s total', () => {
    it('adds a per_guest facility, priced server-side off real guest count, never the client total', async () => {
      const { user: host } = await makeAuthedUser({ role: 'host' });
      const { token: buyerToken } = await makeAuthedUser({ role: 'buyer' });
      const [{ id: propertyId }] = await db('properties').insert({
        title: 'Sawela Resort', county: 'Nakuru', town: 'Naivasha', agent_id: host.id, status: 'live',
      }).returning('id');
      const [{ id: listingId }] = await db('listings').insert({
        slug: 'sawela-booking-room', title: 'Garden Room', type: 'stay', county: 'Nakuru', town: 'Naivasha',
        price: 10000, nightly_rate: 10000, cleaning_fee: 0, property_id: propertyId, agent_id: host.id, status: 'live',
      }).returning('id');
      const [{ id: facilityId }] = await db('listing_facilities').insert({
        property_id: propertyId, name: 'Spa', price: 1000, rate_unit: 'per_guest', status: 'live',
      }).returning('id');

      const res = await request(app).post('/api/bookings').set('Authorization', `Bearer ${buyerToken}`)
        .send({
          listing_id: listingId, type: 'stay', check_in: '2026-11-01', check_out: '2026-11-02', guests: 3,
          facility_ids: [facilityId], total_amount: 1, // deliberately wrong -- must be ignored
        });
      expect(res.status).toBe(201);

      const booking = await db('bookings').where({ id: res.body.id }).first();
      // 10000 (1 night) + 3000 (spa, 3 guests) = 13000, + the 4% guest service fee = 13520
      expect(Number(booking.total_amount)).toBe(13520);

      const bf = await db('booking_facilities').where({ booking_id: booking.id }).first();
      expect(bf.facility_id).toBe(facilityId);
      expect(bf.quantity).toBe(3);
      expect(Number(bf.price)).toBe(1000);
    });

    it('silently drops a facility_id that does not belong to the booked listing, charging nothing for it', async () => {
      const { user: host } = await makeAuthedUser({ role: 'host' });
      const { token: buyerToken } = await makeAuthedUser({ role: 'buyer' });
      const [{ id: listingId }] = await db('listings').insert({
        slug: 'no-facility-room', title: 'Plain Room', type: 'stay', county: 'Nyeri', town: 'Nyeri Town',
        price: 5000, nightly_rate: 5000, cleaning_fee: 0, agent_id: host.id, status: 'live',
      }).returning('id');
      const [{ id: unrelatedListingId }] = await db('listings').insert({
        slug: 'unrelated-room', title: 'Unrelated Room', type: 'stay', county: 'Nyeri', town: 'Nyeri Town',
        price: 6000, agent_id: host.id, status: 'live',
      }).returning('id');
      const [{ id: unrelatedFacilityId }] = await db('listing_facilities').insert({
        listing_id: unrelatedListingId, name: 'Not This Room\'s Facility', price: 5000, rate_unit: 'per_booking', status: 'live',
      }).returning('id');

      const res = await request(app).post('/api/bookings').set('Authorization', `Bearer ${buyerToken}`)
        .send({ listing_id: listingId, type: 'stay', check_in: '2026-11-01', check_out: '2026-11-02', guests: 1, facility_ids: [unrelatedFacilityId] });
      expect(res.status).toBe(201);

      const booking = await db('bookings').where({ id: res.body.id }).first();
      // 5000 (1 night), + the 4% guest service fee = 5200 -- the unrelated facility's 5000 never applies.
      expect(Number(booking.total_amount)).toBe(5200);
      expect(await db('booking_facilities').where({ booking_id: booking.id })).toHaveLength(0);
    });

    // OMARI REVIEWER finding (Medium, confirmed): a fractional guest count
    // (2.5) reached booking_facilities.quantity, an integer column, and the
    // insert was rejected -- but only after the bookings row had already
    // been written, leaving a real payable booking with no record of what
    // it was actually for. Guests are now floored before use; this proves
    // the booking succeeds cleanly instead of 500ing.
    it('rounds a fractional guest count down before pricing a per_guest facility, never 500ing', async () => {
      const { user: host } = await makeAuthedUser({ role: 'host' });
      const { token: buyerToken } = await makeAuthedUser({ role: 'buyer' });
      const [{ id: listingId }] = await db('listings').insert({
        slug: 'fractional-guests-room', title: 'Fractional Room', type: 'stay', county: 'Nakuru', town: 'Naivasha',
        price: 10000, nightly_rate: 10000, cleaning_fee: 0, agent_id: host.id, status: 'live',
      }).returning('id');
      const [{ id: facilityId }] = await db('listing_facilities').insert({
        listing_id: listingId, name: 'Spa', price: 1000, rate_unit: 'per_guest', status: 'live',
      }).returning('id');

      const res = await request(app).post('/api/bookings').set('Authorization', `Bearer ${buyerToken}`)
        .send({ listing_id: listingId, type: 'stay', check_in: '2026-11-01', check_out: '2026-11-02', guests: 2.5, facility_ids: [facilityId] });
      expect(res.status).toBe(201);

      const bf = await db('booking_facilities').where({ booking_id: res.body.id }).first();
      expect(bf.quantity).toBe(2); // floor(2.5), not rejected as a non-integer
    });

    it('charges a repeated facility_id once, not once per repetition', async () => {
      const { user: host } = await makeAuthedUser({ role: 'host' });
      const { token: buyerToken } = await makeAuthedUser({ role: 'buyer' });
      const [{ id: listingId }] = await db('listings').insert({
        slug: 'dup-facility-room', title: 'Dup Room', type: 'stay', county: 'Nakuru', town: 'Naivasha',
        price: 10000, nightly_rate: 10000, cleaning_fee: 0, agent_id: host.id, status: 'live',
      }).returning('id');
      const [{ id: facilityId }] = await db('listing_facilities').insert({
        listing_id: listingId, name: 'Spa', price: 1000, rate_unit: 'per_booking', status: 'live',
      }).returning('id');

      const res = await request(app).post('/api/bookings').set('Authorization', `Bearer ${buyerToken}`)
        .send({ listing_id: listingId, type: 'stay', check_in: '2026-11-01', check_out: '2026-11-02', guests: 1, facility_ids: [facilityId, facilityId, facilityId] });
      expect(res.status).toBe(201);

      const rows = await db('booking_facilities').where({ booking_id: res.body.id });
      expect(rows).toHaveLength(1);
      // 10000 (1 night) + 1000 (spa, once) = 11000, +4% = 11440 -- not charged three times.
      const booking = await db('bookings').where({ id: res.body.id }).first();
      expect(Number(booking.total_amount)).toBe(11440);
    });
  });
});
