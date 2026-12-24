import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';
import { agentMeta } from '../server/seo.js';

let agentUser; let agent; let client;
beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => {
  await truncateAll();
  agentUser = await makeAuthedUser({ role: 'agent' });
  client = await makeAuthedUser({ role: 'buyer' });
  [agent] = await db('agents').insert({ user_id: agentUser.user.id, verified: true, location: 'Nairobi' }).returning('*');
});
const auth = who => ({ Authorization: `Bearer ${who.token}` });
const rate = (who, stars, id = agent.id) => request(app).post(`/api/agents/${id}/rating`).set(auth(who)).send({ stars });
const message = (from, to) => db('messages').insert({ sender_id: from.user.id, recipient_id: to.user.id, body: 'Hi' });

describe('agent sales', () => {
  it('an agent sets their own figure, and only a sensible one', async () => {
    const put = (who, total_sales) => request(app).put('/api/agents/me').set(auth(who)).send({ total_sales });
    expect((await put(agentUser, 12)).status).toBe(200);
    expect((await request(app).get('/api/agents/me').set(auth(agentUser))).body).toMatchObject({ id: agent.id, total_sales: 12, review_count: 0 });
    for (const bad of [-1, 1.5, 10000, '5', null]) expect((await put(agentUser, bad)).status).toBe(400);
    expect((await put(client, 5)).status).toBe(403);
    expect((await db('agents').where({ id: agent.id }).first()).total_sales).toBe(12);
  });

  it('cannot set their own rating or verify themselves through it', async () => {
    await request(app).put('/api/agents/me').set(auth(agentUser)).send({ total_sales: 3, rating: 5, review_count: 40, is_featured: true });
    const row = await db('agents').where({ id: agent.id }).first();
    expect(Number(row.rating)).toBe(0);
    expect(row.review_count).toBe(0);
  });
});

describe('agent ratings', () => {
  it('starts with none, and opens only after a real conversation', async () => {
    expect((await request(app).get('/api/agents')).body[0]).toMatchObject({ review_count: 0 });
    expect((await rate(client, 5)).status).toBe(403);
    await message(client, agentUser);
    expect((await rate(client, 5)).status).toBe(403); // the agent hasn't replied
    await message(agentUser, client);
    expect((await request(app).get(`/api/agents/${agent.id}/rating`).set(auth(client))).body).toMatchObject({ can_rate: true, stars: null });
    expect((await rate(client, 5)).body).toMatchObject({ rating: 5, review_count: 1 });
  });

  it('keeps one rating a client and averages them', async () => {
    const second = await makeAuthedUser({ role: 'buyer' });
    for (const c of [client, second]) { await message(c, agentUser); await message(agentUser, c); }
    await rate(client, 1);
    await rate(client, 4);
    expect((await rate(second, 5)).body).toMatchObject({ rating: 4.5, review_count: 2 });
    expect(await db('agent_ratings').where({ agent_id: agent.id })).toHaveLength(2);
  });

  it('refuses self-rating, bad stars, unverified and unknown agents, and signed-out visitors', async () => {
    await message(client, agentUser); await message(agentUser, client);
    expect((await rate(agentUser, 5)).status).toBe(403);
    for (const bad of [0, 6, 4.5, '5', undefined]) expect((await rate(client, bad)).status).toBe(400);
    expect((await rate(client, 5, 999999)).status).toBe(404);
    expect((await rate(client, 5, 'abc')).status).toBe(404);
    expect((await request(app).post(`/api/agents/${agent.id}/rating`).send({ stars: 5 })).status).toBe(401);
    await db('agents').where({ id: agent.id }).update({ verified: false });
    expect((await rate(client, 5)).status).toBe(404);
  });
});

it('a shared card previews only what is true', () => {
  expect(agentMeta({ name: 'Jane', location: 'Nairobi', review_count: 0, total_sales: 0, rating: 0 }, '/agent/3').desc)
    .toBe('Verified agent in Nairobi. See their card and message them on OMARI.');
  expect(agentMeta({ name: 'Jane', location: '', review_count: 1, total_sales: 2, rating: 5 }, '/agent/3').desc)
    .toBe('Verified agent in Kenya. Rated 5 out of 5 by 1 client. 2 properties sold, reported by agent. See their card and message them on OMARI.');
});
