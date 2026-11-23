import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');

beforeAll(async () => {
  const result = await db.raw('SELECT current_database() AS database_name');
  const databaseName = result.rows[0].database_name;
  console.log(`Property enquiry tests are using database: ${databaseName}`);
  if (!/test/i.test(databaseName)) {
    throw new Error(`Refusing to mutate non-test database "${databaseName}"`);
  }
  await ensureTestSchema();
});
beforeEach(async () => { await truncateAll(); });

async function makeListing(contactId, type, overrides = {}) {
  const [{ id }] = await db('listings').insert({
    slug: `enquiry-${type}-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    title: `A ${type} listing`,
    type,
    county: 'Nairobi',
    town: 'Westlands',
    price: 50000,
    agent_id: contactId,
    status: 'live',
    ...overrides,
  }).returning('id');
  return id;
}

describe('authenticated property enquiries', () => {
  it('saves a rental enquiry and its message together, without creating a payable booking', async () => {
    const { user: renter, token: renterToken } = await makeAuthedUser({ name: 'Renter' });
    const { user: landlord, token: landlordToken } = await makeAuthedUser({ name: 'Landlord', role: 'landlord' });
    const { token: unrelatedToken } = await makeAuthedUser({ name: 'Unrelated' });
    const listingId = await makeListing(landlord.id, 'rent');

    const response = await request(app).post('/api/enquiries/property')
      .set('Authorization', `Bearer ${renterToken}`)
      .send({
        listing_id: listingId,
        type: 'rent',
        phone: '+254 700 123 456',
        message: 'Can I view the property this week?',
        move_in_date: '2027-01-15',
        lease_duration_months: 12,
      });

    expect(response.status).toBe(201);
    const enquiry = await db('property_enquiries').where({ id: response.body.id }).first();
    const message = await db('messages').where({ id: response.body.messageId }).first();
    expect(enquiry).toMatchObject({
      listing_id: listingId,
      sender_id: renter.id,
      recipient_id: landlord.id,
      message: 'Can I view the property this week?',
      phone: '+254 700 123 456',
      lease_duration_months: 12,
    });
    const storedMoveInDate = new Date(enquiry.move_in_date);
    expect([storedMoveInDate.getFullYear(), storedMoveInDate.getMonth() + 1, storedMoveInDate.getDate()])
      .toEqual([2027, 1, 15]);
    expect(message).toMatchObject({
      sender_id: renter.id,
      recipient_id: landlord.id,
      listing_id: listingId,
      read: false,
    });
    expect(message.body).toContain('Can I view the property this week?');
    expect(message.body).toContain('+254 700 123 456');
    expect(message.body).toContain('Preferred move-in date: 2027-01-15');
    expect(await db('bookings').count('id as count').first()).toMatchObject({ count: '0' });

    const [sent, received, privateToUnrelated] = await Promise.all([
      request(app).get('/api/enquiries/property').set('Authorization', `Bearer ${renterToken}`),
      request(app).get('/api/enquiries/property').set('Authorization', `Bearer ${landlordToken}`),
      request(app).get('/api/enquiries/property').set('Authorization', `Bearer ${unrelatedToken}`),
    ]);
    expect(sent.body).toHaveLength(1);
    expect(sent.body[0]).toMatchObject({
      sender_id: renter.id,
      recipient_id: landlord.id,
      listing_title: 'A rent listing',
      listing_type: 'rent',
      sender_name: 'Renter',
      recipient_name: 'Landlord',
      message_read: false,
    });
    expect(received.body).toEqual(sent.body);
    expect(privateToUnrelated.body).toEqual([]);
  });

  it.each(['buy', 'land'])('supports a %s enquiry with optional fields left blank', async type => {
    const { user: buyer, token } = await makeAuthedUser();
    const { user: contact } = await makeAuthedUser({ role: 'agent' });
    const listingId = await makeListing(contact.id, type);

    const response = await request(app).post('/api/enquiries/property')
      .set('Authorization', `Bearer ${token}`)
      .send({ listing_id: listingId, type });

    expect(response.status).toBe(201);
    expect(await db('property_enquiries').where({ id: response.body.id }).first()).toMatchObject({
      sender_id: buyer.id,
      recipient_id: contact.id,
      message: null,
      phone: null,
      move_in_date: null,
      lease_duration_months: null,
    });
    const message = await db('messages').where({ id: response.body.messageId }).first();
    expect(message.body).toContain(`I'm interested in this ${type === 'buy' ? 'property' : 'land'}:`);
    expect(await db('bookings').count('id as count').first()).toMatchObject({ count: '0' });
    expect(await db('leads').where({ agent_id: contact.id }).count('id as count').first())
      .toMatchObject({ count: '1' });
  });

  it('rejects invalid fields, unavailable contacts, self-enquiries, and non-live listings', async () => {
    const { user: renter, token } = await makeAuthedUser();
    const { user: contact } = await makeAuthedUser({ role: 'agent' });
    const liveRentalId = await makeListing(contact.id, 'rent');
    const noContactRentalId = await makeListing(null, 'rent');
    const pendingRentalId = await makeListing(contact.id, 'rent', { status: 'pending' });

    const post = data => request(app).post('/api/enquiries/property')
      .set('Authorization', `Bearer ${token}`)
      .send(data);

    expect((await post({ listing_id: liveRentalId, type: 'rent', phone: '123' })).status).toBe(400);
    expect((await post({ listing_id: liveRentalId, type: 'rent', move_in_date: '2027-02-30' })).status).toBe(400);
    expect((await post({ listing_id: liveRentalId, type: 'rent', lease_duration_months: 121 })).status).toBe(400);
    expect((await post({ listing_id: liveRentalId, type: 'rent', message: 'x'.repeat(1001) })).status).toBe(400);
    expect((await post({ listing_id: liveRentalId, type: 'stay' })).status).toBe(400);
    expect((await post({ listing_id: noContactRentalId, type: 'rent' })).status).toBe(409);
    expect((await post({ listing_id: pendingRentalId, type: 'rent' })).status).toBe(404);

    const ownListingId = await makeListing(renter.id, 'rent');
    expect((await post({ listing_id: ownListingId, type: 'rent' })).status).toBe(400);
    expect(await db('property_enquiries').count('id as count').first()).toMatchObject({ count: '0' });
  });

  it('requires authentication and keeps the existing public enquiry endpoint intact', async () => {
    const { user: contact } = await makeAuthedUser({ role: 'agent' });
    const listingId = await makeListing(contact.id, 'buy');

    const unauthenticated = await request(app).post('/api/enquiries/property').send({ listing_id: listingId, type: 'buy' });
    expect(unauthenticated.status).toBe(401);

    const legacy = await request(app).post('/api/enquiries').send({
      listing_id: listingId,
      name: 'Legacy Visitor',
      phone: '0700000000',
      message: 'Please call me',
    });
    expect(legacy.status).toBe(201);
    expect(await db('enquiries').where({ id: legacy.body.id }).first()).toMatchObject({
      listing_id: listingId,
      name: 'Legacy Visitor',
      phone: '0700000000',
    });
  });
});
