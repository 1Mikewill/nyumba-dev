import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';
import { serviceDepositFor } from '../server/routes/services_market.js';

// SERVICE_DEPOSIT_OVERRIDE_KES: a temporary switch so a real-money payment can
// be tried for a few shillings. Unset, every deposit is the category's own.

const saved = process.env.SERVICE_DEPOSIT_OVERRIDE_KES;
beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { delete process.env.SERVICE_DEPOSIT_OVERRIDE_KES; await truncateAll(); });
afterAll(() => { if (saved === undefined) delete process.env.SERVICE_DEPOSIT_OVERRIDE_KES; else process.env.SERVICE_DEPOSIT_OVERRIDE_KES = saved; });

async function book(category = 'plumbing') {
  const customer = await makeAuthedUser({ role: 'buyer' });
  const providerUser = await makeAuthedUser({ role: 'provider' });
  const [{ id: providerId }] = await db('service_providers').insert({
    user_id: providerUser.user.id, name: 'Test Plumber', phone: '0712345678',
    skills: JSON.stringify([category]), hourly_rate: 1500,
  }).returning('id');
  const res = await request(app).post('/api/services/market/bookings')
    .set('Authorization', `Bearer ${customer.token}`)
    .send({ provider_id: providerId, service_category: category, location: 'Nairobi', scheduled_at: new Date(Date.now() + 86400000).toISOString() });
  return res.body;
}

describe('service deposit override', () => {
  // 2026-12-19: new bookings take no deposit at all, override or not.
  it('takes no deposit on a new booking, even with the override set', async () => {
    expect((await book('plumbing')).deposit_amount ?? null).toBeNull();
    process.env.SERVICE_DEPOSIT_OVERRIDE_KES = '1';
    const created = await book('plumbing');
    const row = await db('service_bookings').where({ id: created.id }).first();
    expect(row.deposit_amount).toBeNull();
  });

  it('shows the override on the categories list too, so the screen and the charge agree', async () => {
    process.env.SERVICE_DEPOSIT_OVERRIDE_KES = '1';
    const res = await request(app).get('/api/services/market/categories');
    expect(res.body.length).toBeGreaterThan(0);
    expect(res.body.every(c => c.deposit_amount === 1)).toBe(true);
  });

  it('ignores anything that is not a whole number of 1 or more', () => {
    for (const bad of ['', '0', '-5', 'abc', '1.5', '1e3', ' ', 'NaN']) {
      process.env.SERVICE_DEPOSIT_OVERRIDE_KES = bad;
      expect(serviceDepositFor({ deposit_amount: 200 })).toBe(200);
    }
    process.env.SERVICE_DEPOSIT_OVERRIDE_KES = '5';
    expect(serviceDepositFor({ deposit_amount: 200 })).toBe(5);
  });
});
