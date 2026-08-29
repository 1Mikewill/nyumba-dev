import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';
import { postLedgerTransaction } from '../server/ledger.js';

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

async function makeServiceBooking() {
  const customer = await makeAuthedUser({ role: 'buyer' });
  const providerUser = await makeAuthedUser({ role: 'provider' });
  const [{ providerId }] = await db('service_providers').insert({
    user_id: providerUser.user.id,
    name: 'Test Provider',
    phone: '0712345678',
    skills: JSON.stringify(['plumbing']),
    hourly_rate: 1500,
  }).returning('id as providerId');
  const [{ bookingId }] = await db('service_bookings').insert({
    reference: `SVC-TEST-${Date.now()}-${Math.random()}`,
    customer_id: customer.user.id,
    provider_id: providerId,
    service_category: 'plumbing',
    location: 'Nairobi',
    scheduled_at: new Date(),
    status: 'pending',
  }).returning('id as bookingId');
  return { customer, providerUser, providerId, bookingId };
}

describe('service marketplace booking status authorization', () => {
  it('rejects an unauthenticated caller', async () => {
    const { bookingId } = await makeServiceBooking();
    const res = await request(app).patch(`/api/services/market/bookings/${bookingId}/status`).send({ status: 'cancelled' });
    expect(res.status).toBe(401);
  });

  it('does not allow an unrelated signed-in user to change a job', async () => {
    const { bookingId } = await makeServiceBooking();
    const attacker = await makeAuthedUser();
    const res = await request(app)
      .patch(`/api/services/market/bookings/${bookingId}/status`)
      .set('Authorization', `Bearer ${attacker.token}`)
      .send({ status: 'cancelled' });

    expect(res.status).toBe(403);
    expect((await db('service_bookings').where({ id: bookingId }).first()).status).toBe('pending');
  });

  it('allows the customer to cancel a pending booking, but not set a final amount', async () => {
    const { customer, bookingId } = await makeServiceBooking();
    const amountAttempt = await request(app)
      .patch(`/api/services/market/bookings/${bookingId}/status`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ status: 'cancelled', final_amount: 9000 });
    expect(amountAttempt.status).toBe(403);

    const cancelled = await request(app)
      .patch(`/api/services/market/bookings/${bookingId}/status`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ status: 'cancelled' });
    expect(cancelled.status).toBe(200);
  });

  it('lets the assigned provider fulfil a job once and counts completion once', async () => {
    const { providerUser, providerId, bookingId } = await makeServiceBooking();
    const setStatus = status => request(app)
      .patch(`/api/services/market/bookings/${bookingId}/status`)
      .set('Authorization', `Bearer ${providerUser.token}`)
      .send({ status, final_amount: status === 'completed' ? 3200 : undefined });

    expect((await setStatus('confirmed')).status).toBe(200);
    expect((await setStatus('in_progress')).status).toBe(200);
    expect((await setStatus('completed')).status).toBe(200);
    expect((await setStatus('completed')).status).toBe(409);

    const provider = await db('service_providers').where({ id: providerId }).first();
    const booking = await db('service_bookings').where({ id: bookingId }).first();
    expect(provider.jobs_completed).toBe(1);
    expect(Number(booking.final_amount)).toBe(3200);
  });
});

describe('completing a job releases the provider\'s held ledger earnings', () => {
  it('flips the provider\'s pending balance to available exactly on the in_progress -> completed transition', async () => {
    const { providerUser, providerId, bookingId } = await makeServiceBooking();
    await postLedgerTransaction(db, {
      type: 'service_payment', sourceTable: 'service_bookings', sourceId: bookingId, amount: 3200,
      entries: [
        { ownerType: 'mpesa_suspense', ownerId: null, direction: 'debit', amount: 3200 },
        { ownerType: 'user', ownerId: providerUser.user.id, direction: 'credit', amount: 3200 },
      ],
    });
    const beforeAccount = await db('ledger_accounts').where({ owner_type: 'user', owner_id: providerUser.user.id }).first();
    expect(Number(beforeAccount.pending_balance)).toBe(3200);
    expect(Number(beforeAccount.available_balance)).toBe(0);

    const setStatus = status => request(app)
      .patch(`/api/services/market/bookings/${bookingId}/status`)
      .set('Authorization', `Bearer ${providerUser.token}`)
      .send({ status });
    expect((await setStatus('confirmed')).status).toBe(200);
    expect((await setStatus('in_progress')).status).toBe(200);

    // Still pending after in_progress -- release is tied to 'completed' only.
    const midAccount = await db('ledger_accounts').where({ owner_type: 'user', owner_id: providerUser.user.id }).first();
    expect(Number(midAccount.pending_balance)).toBe(3200);
    expect(Number(midAccount.available_balance)).toBe(0);

    expect((await setStatus('completed')).status).toBe(200);

    const afterAccount = await db('ledger_accounts').where({ owner_type: 'user', owner_id: providerUser.user.id }).first();
    expect(Number(afterAccount.pending_balance)).toBe(0);
    expect(Number(afterAccount.available_balance)).toBe(3200);

    const provider = await db('service_providers').where({ id: providerId }).first();
    expect(provider.jobs_completed).toBe(1); // unaffected by the added release call
  });

  it('is a silent no-op when a job completes with no prior ledger transaction (e.g. never paid through M-Pesa)', async () => {
    const { providerUser, bookingId } = await makeServiceBooking();
    const setStatus = status => request(app)
      .patch(`/api/services/market/bookings/${bookingId}/status`)
      .set('Authorization', `Bearer ${providerUser.token}`)
      .send({ status });
    expect((await setStatus('confirmed')).status).toBe(200);
    expect((await setStatus('in_progress')).status).toBe(200);
    expect((await setStatus('completed')).status).toBe(200);
    expect((await db('service_bookings').where({ id: bookingId }).first()).status).toBe('completed');
  });
});

describe('provider can set quoted_amount on confirm', () => {
  it('lets the assigned provider set a real quote when confirming a job with no preset hourly_rate', async () => {
    const { providerUser, bookingId } = await makeServiceBooking();
    const res = await request(app)
      .patch(`/api/services/market/bookings/${bookingId}/status`)
      .set('Authorization', `Bearer ${providerUser.token}`)
      .send({ status: 'confirmed', quoted_amount: 4500 });
    expect(res.status).toBe(200);
    expect(Number((await db('service_bookings').where({ id: bookingId }).first()).quoted_amount)).toBe(4500);
  });

  it('rejects a zero or negative quoted_amount', async () => {
    const { providerUser, bookingId } = await makeServiceBooking();
    const res = await request(app)
      .patch(`/api/services/market/bookings/${bookingId}/status`)
      .set('Authorization', `Bearer ${providerUser.token}`)
      .send({ status: 'confirmed', quoted_amount: 0 });
    expect(res.status).toBe(400);
  });

  it('does not let the customer set their own quoted_amount', async () => {
    const { customer, bookingId } = await makeServiceBooking();
    const res = await request(app)
      .patch(`/api/services/market/bookings/${bookingId}/status`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ status: 'cancelled', quoted_amount: 1 });
    expect(res.status).toBe(403);
    expect((await db('service_bookings').where({ id: bookingId }).first()).quoted_amount).toBeNull();
  });
});

describe('POST /api/services/market/providers -- phone format validation', () => {
  it('rejects an invalid phone -- this is what the real Contact-a-provider WhatsApp/SMS links get built from', async () => {
    const { token } = await makeAuthedUser({ role: 'provider' });
    const res = await request(app).post('/api/services/market/providers')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Bad Phone Provider', phone: 'not-a-phone', skills: ['plumbing'] });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/valid Kenyan phone/);
    const row = await db('service_providers').where({ name: 'Bad Phone Provider' }).first();
    expect(row).toBeUndefined();
  });

  it('accepts a well-formed phone', async () => {
    const { token } = await makeAuthedUser({ role: 'provider' });
    const res = await request(app).post('/api/services/market/providers')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Good Phone Provider', phone: '0712345678', skills: ['plumbing'] });
    expect(res.status).toBe(201);
  });
});
