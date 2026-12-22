// Landlord repair bookings (2026-12-21, server/maintenanceBookings.js).
// "Find Provider" on a maintenance request books the provider through the
// full request flow, linked to the request, and the job's price becomes the
// request's cost, which the Income Statement counts as a maintenance expense.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

const BASE = '/api/services/market';
const auth = token => ({ Authorization: `Bearer ${token}` });
const patch = (path, token, body = {}) => request(app).patch(`${BASE}${path}`).set(auth(token)).send(body);

async function setup() {
  const landlord = await makeAuthedUser({ role: 'landlord' });
  const [{ id: listingId }] = await db('listings').insert({
    slug: `repair-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, title: 'Riverside Flats', type: 'rent',
    county: 'Nairobi', town: 'Kilimani', price: 25000, agent_id: landlord.user.id, status: 'live',
  }).returning('id');
  const [{ id: maintenanceId }] = await db('maintenance').insert({
    listing_id: listingId, landlord_id: landlord.user.id, title: 'Leaking kitchen sink', status: 'new', priority: 'high',
  }).returning('id');
  const providerUser = await makeAuthedUser({ role: 'provider' });
  const [{ id: providerId }] = await db('service_providers').insert({
    user_id: providerUser.user.id, name: 'Wanjiru Plumbing', phone: '0712345678', skills: JSON.stringify(['plumbing']),
  }).returning('id');
  return { landlord, listingId, maintenanceId, providerUser, providerId };
}

function book(d, extra = {}) {
  return request(app).post(`${BASE}/bookings`).set(auth(d.landlord.token)).send({
    provider_id: d.providerId, service_category: 'plumbing', description: 'Leaking kitchen sink',
    location: 'Riverside Flats, Kilimani', scheduled_at: new Date(Date.now() + 86400000).toISOString(),
    maintenance_id: d.maintenanceId, ...extra,
  });
}

async function runToCompletion(d, bookingId, price) {
  expect((await patch(`/bookings/${bookingId}/range`, d.providerUser.token, { min: 2000, max: 5000 })).status).toBe(200);
  expect((await patch(`/bookings/${bookingId}/accept-range`, d.landlord.token)).status).toBe(200);
  await patch(`/bookings/${bookingId}/agree`, d.providerUser.token, { amount: price });
  expect((await patch(`/bookings/${bookingId}/agree`, d.landlord.token, { amount: price })).body.status).toBe('confirmed');
  expect((await patch(`/bookings/${bookingId}/status`, d.providerUser.token, { status: 'in_progress' })).status).toBe(200);
  expect((await patch(`/bookings/${bookingId}/confirm-done`, d.providerUser.token)).status).toBe(200);
  expect((await patch(`/bookings/${bookingId}/confirm-done`, d.landlord.token)).status).toBe(200);
}

describe('booking a provider for a maintenance request', () => {
  it('links the booking, marks the request in progress, and tells the provider', async () => {
    const d = await setup();
    const res = await book(d);
    expect(res.status).toBe(201);
    const booking = await db('service_bookings').where({ id: res.body.id }).first();
    expect(booking.maintenance_id).toBe(d.maintenanceId);
    expect(booking.customer_id).toBe(d.landlord.user.id);
    const m = await db('maintenance').where({ id: d.maintenanceId }).first();
    expect(m.status).toBe('in_progress');
    expect(m.provider_id).toBe(d.providerId);
    const note = await db('notifications').where({ user_id: d.providerUser.user.id }).first();
    expect(note.text).toMatch(/plumbing/i);
  });

  it("refuses another landlord's request, a second open booking, and a done request", async () => {
    const d = await setup();
    const other = await makeAuthedUser({ role: 'landlord' });
    const stranger = await request(app).post(`${BASE}/bookings`).set(auth(other.token)).send({
      provider_id: d.providerId, service_category: 'plumbing', location: 'x', scheduled_at: new Date().toISOString(), maintenance_id: d.maintenanceId,
    });
    expect(stranger.status).toBe(403);
    expect((await book(d)).status).toBe(201);
    expect((await book(d)).status).toBe(409);
    await db('maintenance').where({ id: d.maintenanceId }).update({ status: 'completed' });
    await db('service_bookings').update({ status: 'cancelled' });
    expect((await book(d)).status).toBe(409);
  });

  it('refuses Mark Done on the request while the booked job is still open', async () => {
    const d = await setup();
    await book(d);
    const res = await request(app).patch(`/api/maintenance/${d.maintenanceId}`).set(auth(d.landlord.token)).send({ status: 'completed' });
    expect(res.status).toBe(409);
    expect((await db('maintenance').where({ id: d.maintenanceId }).first()).status).toBe('in_progress');
  });

  it('shows where the job stands on the maintenance list', async () => {
    const d = await setup();
    const { body } = await book(d);
    await patch(`/bookings/${body.id}/range`, d.providerUser.token, { min: 2000, max: 5000 });
    const list = await request(app).get('/api/maintenance').set(auth(d.landlord.token));
    const row = list.body.find(r => r.id === d.maintenanceId);
    expect(row.booking.status).toBe('range_sent');
    expect(Number(row.booking.range_min)).toBe(2000);
    expect(row.booking.provider_name).toBe('Wanjiru Plumbing');
  });
});

describe('when the job is done', () => {
  it('only completes the request once both confirm, then records the agreed price as an expense', async () => {
    const d = await setup();
    const { body } = await book(d);
    await runToCompletion(d, body.id, 3500);

    const m = await db('maintenance').where({ id: d.maintenanceId }).first();
    expect(m.status).toBe('completed');
    expect(Number(m.cost)).toBe(3500);
    expect(m.completed_at).toBeTruthy();

    const year = new Date().getFullYear();
    const statement = await request(app).get(`/api/landlord/income-statement?year=${year}`).set(auth(d.landlord.token));
    expect(statement.status).toBe(200);
    expect(statement.body.summary.maintenance_expense).toBe(3500);
    const property = statement.body.per_property.find(p => p.property_id === d.listingId);
    expect(property.maintenance_expense).toBe(3500);
  });

  it('records the emergency price, 30% included', async () => {
    const d = await setup();
    const { body } = await book(d, { emergency: true });
    await runToCompletion(d, body.id, 2000);
    expect(Number((await db('maintenance').where({ id: d.maintenanceId }).first()).cost)).toBe(2600);
  });

  it('does not complete the request when only the provider confirms', async () => {
    const d = await setup();
    const { body } = await book(d);
    await patch(`/bookings/${body.id}/range`, d.providerUser.token, { min: 2000, max: 5000 });
    await patch(`/bookings/${body.id}/accept-range`, d.landlord.token);
    await patch(`/bookings/${body.id}/agree`, d.providerUser.token, { amount: 3000 });
    await patch(`/bookings/${body.id}/agree`, d.landlord.token, { amount: 3000 });
    await patch(`/bookings/${body.id}/status`, d.providerUser.token, { status: 'in_progress' });
    await patch(`/bookings/${body.id}/confirm-done`, d.providerUser.token);
    const m = await db('maintenance').where({ id: d.maintenanceId }).first();
    expect(m.status).toBe('in_progress');
    expect(m.cost).toBeNull();
  });

  it('puts the request back to New when the booking is cancelled', async () => {
    const d = await setup();
    const { body } = await book(d);
    expect((await patch(`/bookings/${body.id}/status`, d.landlord.token, { status: 'cancelled' })).status).toBe(200);
    const m = await db('maintenance').where({ id: d.maintenanceId }).first();
    expect(m.status).toBe('new');
    expect(m.provider_id).toBeNull();
    expect((await book(d)).status).toBe(201);
  });
});
