import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';

// GET /api/services/market/providers' top_pro filter used to check a real
// column (sp.top_pro) that nothing anywhere ever set to true -- the
// checkbox and query both genuinely worked, they just always returned zero
// real providers. It's now computed from rating + jobs_completed instead,
// both already real, already-live signals (rating from real reviews,
// jobs_completed incremented on real booking completion).

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

async function makeProvider(overrides = {}) {
  const { user } = await makeAuthedUser({ role: 'provider' });
  const [{ id }] = await db('service_providers').insert({
    user_id: user.id, name: 'Test Provider', phone: '0700111222',
    skills: JSON.stringify(['plumbing']), verified: true, available: true,
    rating: 0, jobs_completed: 0, ...overrides,
  }).returning('id');
  return { user, providerId: id };
}

describe('GET /api/services/market/providers -- top_pro is computed, not a dead flag', () => {
  it('includes a provider meeting both the rating and jobs-completed thresholds', async () => {
    await makeProvider({ rating: 4.8, jobs_completed: 15 });

    const res = await request(app).get('/api/services/market/providers?top_pro=true');
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
  });

  it('excludes a provider with a high rating but too few completed jobs', async () => {
    await makeProvider({ rating: 5.0, jobs_completed: 2 });

    const res = await request(app).get('/api/services/market/providers?top_pro=true');
    expect(res.body).toHaveLength(0);
  });

  it('excludes a provider with plenty of jobs but a low rating', async () => {
    await makeProvider({ rating: 3.2, jobs_completed: 40 });

    const res = await request(app).get('/api/services/market/providers?top_pro=true');
    expect(res.body).toHaveLength(0);
  });

  it('setting sp.top_pro=true directly no longer has any effect on its own', async () => {
    await makeProvider({ rating: 2.0, jobs_completed: 1, top_pro: true });

    const res = await request(app).get('/api/services/market/providers?top_pro=true');
    expect(res.body).toHaveLength(0);
  });

  it('with no top_pro filter, every verified+available provider still comes back', async () => {
    await makeProvider({ rating: 2.0, jobs_completed: 1 });

    const res = await request(app).get('/api/services/market/providers');
    expect(res.body).toHaveLength(1);
  });
});

describe('GET /api/services/market/providers -- location filter', () => {
  it('matches the exact stored county', async () => {
    await makeProvider({ location: 'Nairobi' });
    await makeProvider({ location: 'Mombasa' });

    const res = await request(app).get('/api/services/market/providers?location=Nairobi');
    expect(res.body).toHaveLength(1);
    expect(res.body[0].location).toBe('Nairobi');
  });
});

describe('POST /api/auth/register -- provider location is stored as a clean county value', () => {
  it('stores the submitted county on the new provider record', async () => {
    const res = await request(app).post('/api/auth/register').send({
      name: 'New Provider', email: `new_provider_${Date.now()}@example.com`, password: 'Omari9!Falcon2',
      role: 'provider', phone: '0700333444', location: 'Kisumu',
    });
    expect(res.status).toBe(201);
    const row = await db('service_providers').where({ user_id: res.body.user.id }).first();
    expect(row.location).toBe('Kisumu');
  });
});
