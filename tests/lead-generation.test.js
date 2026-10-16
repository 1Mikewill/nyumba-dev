import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

describe('POST /api/bookings -- "Enquire" creates a real Pipeline lead for the listing\'s agent', () => {
  it('creates a new_inquiry lead for the agent when a buyer enquires about their rent listing', async () => {
    const { user: agent } = await makeAuthedUser({ role: 'agent' });
    const { token: buyerToken, user: buyer } = await makeAuthedUser({ role: 'buyer', name: 'Real Buyer', phone: '0711223344' });
    const [{ id: listingId }] = await db('listings').insert({
      slug: 'lead-rent-listing', title: 'Lead Test Rental', type: 'rent', county: 'Nairobi', town: 'Kilimani',
      price: 40000, agent_id: agent.id, status: 'live',
    }).returning('id');

    const res = await request(app).post('/api/bookings').set('Authorization', `Bearer ${buyerToken}`)
      .send({ listing_id: listingId, type: 'rent', check_in: '2026-10-01' });
    expect(res.status).toBe(201);

    const lead = await db('leads').where({ agent_id: agent.id }).first();
    expect(lead).toBeTruthy();
    expect(lead.stage).toBe('new_inquiry');
    expect(lead.source).toBe('listing');
    expect(lead.phone).toBe(buyer.phone);
    expect(lead.name).toBe(buyer.name);
    expect(lead.matched_listing_id).toBe(listingId);
  });

  it('does not create a second lead for a repeat enquiry from the same buyer to the same agent', async () => {
    const { user: agent } = await makeAuthedUser({ role: 'agent' });
    const { token: buyerToken } = await makeAuthedUser({ role: 'buyer', phone: '0711223355' });
    const [{ id: listing1 }] = await db('listings').insert({
      slug: 'lead-rent-1', title: 'Rental One', type: 'rent', county: 'Nairobi', town: 'Kilimani', price: 30000, agent_id: agent.id, status: 'live',
    }).returning('id');
    const [{ id: listing2 }] = await db('listings').insert({
      slug: 'lead-rent-2', title: 'Rental Two', type: 'rent', county: 'Nairobi', town: 'Westlands', price: 35000, agent_id: agent.id, status: 'live',
    }).returning('id');

    await request(app).post('/api/bookings').set('Authorization', `Bearer ${buyerToken}`).send({ listing_id: listing1, type: 'rent', check_in: '2026-10-01' });
    await request(app).post('/api/bookings').set('Authorization', `Bearer ${buyerToken}`).send({ listing_id: listing2, type: 'rent', check_in: '2026-10-02' });

    const leads = await db('leads').where({ agent_id: agent.id });
    expect(leads).toHaveLength(1);
  });

  it('does not create a lead when the buyer has no phone on file', async () => {
    const { user: agent } = await makeAuthedUser({ role: 'agent' });
    const { token: buyerToken, user: buyer } = await makeAuthedUser({ role: 'buyer' });
    await db('users').where({ id: buyer.id }).update({ phone: null });
    const [{ id: listingId }] = await db('listings').insert({
      slug: 'lead-rent-nophone', title: 'No Phone Rental', type: 'rent', county: 'Nairobi', town: 'Kilimani', price: 25000, agent_id: agent.id, status: 'live',
    }).returning('id');

    const res = await request(app).post('/api/bookings').set('Authorization', `Bearer ${buyerToken}`)
      .send({ listing_id: listingId, type: 'rent', check_in: '2026-10-01' });
    expect(res.status).toBe(201); // the enquiry itself must still succeed

    const lead = await db('leads').where({ agent_id: agent.id }).first();
    expect(lead).toBeFalsy();
  });

  // Land Enquiry (P1 report Finding B): the frontend used to read from a mock
  // PROPS/AGENTS object and never call the server at all. Now real, wired
  // through the same POST /api/bookings path as Rent Enquire -- the
  // lead-creation gate below used to be rent-only, widened to include land.
  it('creates a new_inquiry lead for the agent when a buyer enquires about a land listing', async () => {
    const { user: agent } = await makeAuthedUser({ role: 'agent' });
    const { token: buyerToken, user: buyer } = await makeAuthedUser({ role: 'buyer', name: 'Land Buyer', phone: '0733112233' });
    const [{ id: listingId }] = await db('listings').insert({
      slug: 'lead-land-listing', title: 'Lead Test Plot', type: 'land', county: 'Kiambu', town: 'Ruaka',
      price: 8000000, agent_id: agent.id, status: 'live',
    }).returning('id');

    const res = await request(app).post('/api/bookings').set('Authorization', `Bearer ${buyerToken}`)
      .send({ listing_id: listingId, type: 'land', notes: 'Purpose: Residential development · Budget: 5M-10M' });
    expect(res.status).toBe(201);

    const lead = await db('leads').where({ agent_id: agent.id }).first();
    expect(lead).toBeTruthy();
    expect(lead.stage).toBe('new_inquiry');
    expect(lead.source).toBe('listing');
    expect(lead.phone).toBe(buyer.phone);
    expect(lead.name).toBe(buyer.name);
    expect(lead.matched_listing_id).toBe(listingId);
  });

  it('returns 404 for a land enquiry against a listing that does not exist', async () => {
    const { token: buyerToken } = await makeAuthedUser({ role: 'buyer', phone: '0733112244' });
    const res = await request(app).post('/api/bookings').set('Authorization', `Bearer ${buyerToken}`)
      .send({ listing_id: 999999999, type: 'land' });
    expect(res.status).toBe(404);
  });

  // Schedule Viewing ('buy' bookings) was simply missed when this gate was
  // widened from rent-only to also cover land -- the catch-all branch
  // handling 'buy' fetched the listing into a variable nothing else read,
  // so a scheduled viewing never reached the agent's Pipeline at all.
  it('creates a new_inquiry lead for the agent when a buyer schedules a viewing', async () => {
    const { user: agent } = await makeAuthedUser({ role: 'agent' });
    const { token: buyerToken, user: buyer } = await makeAuthedUser({ role: 'buyer', name: 'Viewing Buyer', phone: '0744556677' });
    const [{ id: listingId }] = await db('listings').insert({
      slug: 'lead-buy-listing', title: 'Lead Test Sale', type: 'buy', county: 'Nairobi', town: 'Lavington',
      price: 12000000, agent_id: agent.id, status: 'live',
    }).returning('id');

    const res = await request(app).post('/api/bookings').set('Authorization', `Bearer ${buyerToken}`)
      .send({ listing_id: listingId, type: 'buy', check_in: '2026-10-01', notes: 'Preferred time: Morning · Phone: 0744556677' });
    expect(res.status).toBe(201);

    const lead = await db('leads').where({ agent_id: agent.id }).first();
    expect(lead).toBeTruthy();
    expect(lead.stage).toBe('new_inquiry');
    expect(lead.source).toBe('listing');
    expect(lead.phone).toBe(buyer.phone);
    expect(lead.name).toBe(buyer.name);
    expect(lead.matched_listing_id).toBe(listingId);
  });

  it('returns 404 for a scheduled viewing against a listing that does not exist', async () => {
    const { token: buyerToken } = await makeAuthedUser({ role: 'buyer', phone: '0744556688' });
    const res = await request(app).post('/api/bookings').set('Authorization', `Bearer ${buyerToken}`)
      .send({ listing_id: 999999999, type: 'buy', check_in: '2026-10-01' });
    expect(res.status).toBe(404);
  });
});

describe('POST /api/alerts -- creating a price alert generates leads for agents with a real matching listing', () => {
  it('creates a lead for the agent of a live listing matching the new alert', async () => {
    const { user: agent } = await makeAuthedUser({ role: 'agent' });
    const { token: buyerToken, user: buyer } = await makeAuthedUser({ role: 'buyer', phone: '0722334455' });
    const [{ id: listingId }] = await db('listings').insert({
      slug: 'alert-match-listing', title: 'Matches The Alert', type: 'rent', county: 'Nairobi', town: 'Kilimani',
      price: 45000, bedrooms: 2, agent_id: agent.id, status: 'live',
    }).returning('id');

    const res = await request(app).post('/api/alerts').set('Authorization', `Bearer ${buyerToken}`)
      .send({ name: 'My Rent Alert', transaction_type: 'rent', min_price: 30000, max_price: 50000, min_bedrooms: 2, location: 'Nairobi' });
    expect(res.status).toBe(201);

    const lead = await db('leads').where({ agent_id: agent.id }).first();
    expect(lead).toBeTruthy();
    expect(lead.source).toBe('alert');
    expect(lead.phone).toBe(buyer.phone);
    expect(lead.matched_listing_id).toBe(listingId);
  });

  it('creates no lead when nothing currently live matches the new alert', async () => {
    const { user: agent } = await makeAuthedUser({ role: 'agent' });
    const { token: buyerToken } = await makeAuthedUser({ role: 'buyer' });
    await db('listings').insert({
      slug: 'alert-no-match', title: 'Way Too Expensive', type: 'rent', county: 'Nairobi', town: 'Kilimani',
      price: 500000, agent_id: agent.id, status: 'live',
    });

    const res = await request(app).post('/api/alerts').set('Authorization', `Bearer ${buyerToken}`)
      .send({ name: 'Cheap Rent Alert', transaction_type: 'rent', max_price: 40000 });
    expect(res.status).toBe(201);

    const leads = await db('leads');
    expect(leads).toHaveLength(0);
  });

  it('does not create a self-lead when an agent\'s own alert matches their own listing', async () => {
    const { token: agentToken, user: agent } = await makeAuthedUser({ role: 'agent' });
    await db('listings').insert({
      slug: 'alert-self-match', title: 'My Own Listing', type: 'rent', county: 'Nairobi', town: 'Kilimani',
      price: 40000, agent_id: agent.id, status: 'live',
    });

    const res = await request(app).post('/api/alerts').set('Authorization', `Bearer ${agentToken}`)
      .send({ name: 'Researching The Market', transaction_type: 'rent', max_price: 50000 });
    expect(res.status).toBe(201);

    const leads = await db('leads');
    expect(leads).toHaveLength(0);
  });
});
