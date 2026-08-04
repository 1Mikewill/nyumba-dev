import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

describe('agent onboarding and CRM access', () => {
  it('returns a fresh JWT after creating an agent profile so the upgraded role is effective immediately', async () => {
    const { user, token } = await makeAuthedUser({ role: 'buyer' });

    const res = await request(app)
      .post('/api/agents')
      .set('Authorization', `Bearer ${token}`)
      .send({
        license_number: 'EARB/TEST/1',
        agency_name: 'Nyumba Test Agency',
        location: 'Nairobi',
        years_experience: 5,
        bio: 'Test agent',
        specialties: ['sales'],
      });

    expect(res.status).toBe(201);
    expect(res.body.token).toBeTruthy();
    expect(res.body.user).toBeTruthy();
    expect(res.body.user.role).toBe('agent');

    const updatedUser = await db('users').where({ id: user.id }).first();
    expect(updatedUser.role).toBe('agent');
  });

  it('requires an agent/admin role for viewing updates', async () => {
    const buyer = await makeAuthedUser({ role: 'buyer' });
    const [{ id }] = await db('viewings').insert({
      agent_id: buyer.user.id,
      lead_id: 1,
      listing_id: 1,
      scheduled_at: new Date(),
      status: 'pending',
      deposit_amount: 500,
    }).returning('id');

    const res = await request(app)
      .patch(`/api/crm/viewings/${id}`)
      .set('Authorization', `Bearer ${buyer.token}`)
      .send({ status: 'completed' });

    expect(res.status).toBe(403);
  });
});
