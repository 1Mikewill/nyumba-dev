import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';

// The ops board (server/routes/ops.js) had zero test coverage despite being
// the one router with a bespoke authentication path: requireOpsAccess lets a
// request carrying a matching X-Ops-Token skip the JWT/admin check entirely,
// because a git hook or an agent session has no admin login to present. That
// is a deliberate back door with a shared secret, so it is worth pinning down
// precisely -- both that it works and, more importantly, that it cannot be
// opened by anything other than the exact configured secret.

const SECRET = 'test-ops-secret-value';
const originalSecret = process.env.OPS_INGEST_SECRET;

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => {
  await truncateAll();
  // truncateAll() wipes the zones seeded by initDB(), and every work item
  // needs a real zone -- re-seed the two this file uses.
  await db('zones').insert([
    { name: 'Platform', slug: 'platform' },
    { name: 'Payments', slug: 'payments' },
  ]);
  process.env.OPS_INGEST_SECRET = SECRET;
});
afterAll(() => {
  if (originalSecret === undefined) delete process.env.OPS_INGEST_SECRET;
  else process.env.OPS_INGEST_SECRET = originalSecret;
});

const withToken = req => req.set('X-Ops-Token', SECRET);

async function createItem(overrides = {}) {
  const res = await withToken(request(app).post('/api/ops/work-items'))
    .send({ zone: 'platform', title: 'Test item', ...overrides });
  return res;
}

describe('ops board access control', () => {
  it('accepts a request carrying the exact shared secret, with no JWT at all', async () => {
    const res = await withToken(request(app).get('/api/ops/zones'));
    expect(res.status).toBe(200);
    expect(res.body.map(z => z.slug).sort()).toEqual(['payments', 'platform']);
  });

  it('rejects a wrong secret rather than falling open', async () => {
    const res = await request(app).get('/api/ops/zones').set('X-Ops-Token', 'not-the-secret');
    expect(res.status).toBe(401); // falls through to requireAuth, which sees no Bearer token
  });

  it('rejects a request with no credentials of any kind', async () => {
    const res = await request(app).get('/api/ops/zones');
    expect(res.status).toBe(401);
  });

  it('never opens the token path when no secret is configured', async () => {
    // The dangerous case: if an unset secret compared equal to an absent
    // header, every ops route would be world-writable on any deploy that
    // simply forgot to configure OPS_INGEST_SECRET.
    delete process.env.OPS_INGEST_SECRET;
    expect(await request(app).get('/api/ops/zones').then(r => r.status)).toBe(401);
    expect(await request(app).get('/api/ops/zones').set('X-Ops-Token', '').then(r => r.status)).toBe(401);
    expect(await request(app).get('/api/ops/zones').set('X-Ops-Token', 'undefined').then(r => r.status)).toBe(401);
  });

  it('still allows a normal logged-in admin, and refuses a non-admin', async () => {
    const { token: adminToken } = await makeAuthedUser({ role: 'admin' });
    const { token: agentToken } = await makeAuthedUser({ role: 'agent' });

    expect(await request(app).get('/api/ops/zones')
      .set('Authorization', `Bearer ${adminToken}`).then(r => r.status)).toBe(200);
    expect(await request(app).get('/api/ops/zones')
      .set('Authorization', `Bearer ${agentToken}`).then(r => r.status)).toBe(403);
  });

  it('guards the writing routes too, not just the reads', async () => {
    const { token: agentToken } = await makeAuthedUser({ role: 'agent' });
    const res = await request(app).post('/api/ops/work-items')
      .set('Authorization', `Bearer ${agentToken}`)
      .send({ zone: 'platform', title: 'Should never exist' });
    expect(res.status).toBe(403);
    expect(await db('work_items').count('id as n').first().then(r => Number(r.n))).toBe(0);
  });
});

describe('POST /api/ops/work-items', () => {
  it('creates an item in the named zone and opens its timeline', async () => {
    const res = await createItem({ title: 'Fix the thing', kind: 'bug', owner: 'claude' });
    expect(res.status).toBe(201);
    expect(res.body.title).toBe('Fix the thing');
    expect(res.body.status).toBe('backlog');
    expect(res.body.kind).toBe('bug');

    // The timeline must never start empty -- a board that only shows current
    // status can't answer "how did it get there", which is the whole point.
    const events = await db('work_item_events').where({ work_item_id: res.body.id });
    expect(events).toHaveLength(1);
    expect(events[0].type).toBe('status_change');
    expect(events[0].payload).toEqual({ from: null, to: 'backlog' });
  });

  it('rejects a missing zone/title, an unknown zone, and an invalid kind', async () => {
    expect((await withToken(request(app).post('/api/ops/work-items')).send({ title: 'No zone' })).status).toBe(400);
    expect((await withToken(request(app).post('/api/ops/work-items')).send({ zone: 'platform' })).status).toBe(400);

    const unknownZone = await withToken(request(app).post('/api/ops/work-items'))
      .send({ zone: 'not-a-real-zone', title: 'x' });
    expect(unknownZone.status).toBe(400);
    expect(unknownZone.body.error).toMatch(/Unknown zone/);

    const badKind = await createItem({ kind: 'not-a-kind' });
    expect(badKind.status).toBe(400);

    expect(await db('work_items').count('id as n').first().then(r => Number(r.n))).toBe(0);
  });
});

describe('PATCH /api/ops/work-items/:id', () => {
  it('stamps started_at on the first move to in_progress and completed_at on done', async () => {
    const { body: item } = await createItem();
    expect(item.started_at).toBeNull();

    const started = await withToken(request(app).patch(`/api/ops/work-items/${item.id}`)).send({ status: 'in_progress' });
    expect(started.status).toBe(200);
    expect(started.body.started_at).toBeTruthy();
    expect(started.body.completed_at).toBeNull();

    const done = await withToken(request(app).patch(`/api/ops/work-items/${item.id}`)).send({ status: 'done' });
    expect(done.body.completed_at).toBeTruthy();
    // started_at records when work actually began -- reaching 'done' must not
    // overwrite it, or every completed item would look instantaneous.
    expect(new Date(done.body.started_at).toISOString()).toBe(new Date(started.body.started_at).toISOString());
  });

  it('does not reset started_at when an item re-enters in_progress after being blocked', async () => {
    const { body: item } = await createItem();
    const started = await withToken(request(app).patch(`/api/ops/work-items/${item.id}`)).send({ status: 'in_progress' });
    await withToken(request(app).patch(`/api/ops/work-items/${item.id}`)).send({ status: 'blocked' });
    const resumed = await withToken(request(app).patch(`/api/ops/work-items/${item.id}`)).send({ status: 'in_progress' });

    expect(new Date(resumed.body.started_at).toISOString()).toBe(new Date(started.body.started_at).toISOString());
  });

  it('writes one status_change event per real transition, and none for a no-op re-save', async () => {
    const { body: item } = await createItem();
    await withToken(request(app).patch(`/api/ops/work-items/${item.id}`)).send({ status: 'in_progress' });
    // Same status again: nothing actually changed, so the timeline must not
    // gain a phantom entry that would read as real activity on the board.
    await withToken(request(app).patch(`/api/ops/work-items/${item.id}`)).send({ status: 'in_progress' });
    await withToken(request(app).patch(`/api/ops/work-items/${item.id}`)).send({ title: 'Renamed, same status' });

    const events = await db('work_item_events').where({ work_item_id: item.id, type: 'status_change' }).orderBy('id');
    expect(events).toHaveLength(2); // the opening backlog event + one real transition
    expect(events[1].payload).toEqual({ from: 'backlog', to: 'in_progress' });

    const updated = await db('work_items').where({ id: item.id }).first();
    expect(updated.title).toBe('Renamed, same status');
  });

  it('rejects an invalid status without writing an event or changing the item', async () => {
    const { body: item } = await createItem();
    const res = await withToken(request(app).patch(`/api/ops/work-items/${item.id}`)).send({ status: 'almost-done' });
    expect(res.status).toBe(400);

    const after = await db('work_items').where({ id: item.id }).first();
    expect(after.status).toBe('backlog');
    expect(await db('work_item_events').where({ work_item_id: item.id }).count('id as n').first().then(r => Number(r.n))).toBe(1);
  });

  it('404s on an unknown item', async () => {
    const res = await withToken(request(app).patch('/api/ops/work-items/999999')).send({ status: 'done' });
    expect(res.status).toBe(404);
  });
});

describe('work item timeline', () => {
  it('returns the full history oldest-first alongside the item', async () => {
    const { body: item } = await createItem({ title: 'Timeline item' });
    await withToken(request(app).patch(`/api/ops/work-items/${item.id}`)).send({ status: 'in_progress' });
    await withToken(request(app).post(`/api/ops/work-items/${item.id}/events`))
      .send({ type: 'comment', payload: { text: 'halfway there' } });
    await withToken(request(app).patch(`/api/ops/work-items/${item.id}`)).send({ status: 'done' });

    const res = await withToken(request(app).get(`/api/ops/work-items/${item.id}/events`));
    expect(res.status).toBe(200);
    expect(res.body.item.id).toBe(item.id);
    expect(res.body.events.map(e => e.type)).toEqual(['status_change', 'status_change', 'comment', 'status_change']);
    expect(res.body.events[2].payload).toEqual({ text: 'halfway there' });
  });

  it('requires a type on an attached event, and 404s for an unknown item', async () => {
    const { body: item } = await createItem();
    const noType = await withToken(request(app).post(`/api/ops/work-items/${item.id}/events`)).send({ payload: { a: 1 } });
    expect(noType.status).toBe(400);

    const unknown = await withToken(request(app).post('/api/ops/work-items/999999/events')).send({ type: 'comment' });
    expect(unknown.status).toBe(404);
  });
});

describe('GET /api/ops/work-items', () => {
  it('filters by zone, status and kind, and labels each item with its zone', async () => {
    await createItem({ zone: 'platform', title: 'Platform chore', kind: 'chore' });
    const { body: payItem } = await createItem({ zone: 'payments', title: 'Payments bug', kind: 'bug' });
    await withToken(request(app).patch(`/api/ops/work-items/${payItem.id}`)).send({ status: 'in_progress' });

    const all = await withToken(request(app).get('/api/ops/work-items'));
    expect(all.body).toHaveLength(2);
    // Zone slug/name come back joined so a card can be labelled without a
    // second round trip.
    expect(all.body.every(i => i.zone_slug && i.zone_name)).toBe(true);

    const byZone = await withToken(request(app).get('/api/ops/work-items?zone=payments'));
    expect(byZone.body.map(i => i.title)).toEqual(['Payments bug']);

    const byStatus = await withToken(request(app).get('/api/ops/work-items?status=in_progress'));
    expect(byStatus.body.map(i => i.title)).toEqual(['Payments bug']);

    const byKind = await withToken(request(app).get('/api/ops/work-items?kind=chore'));
    expect(byKind.body.map(i => i.title)).toEqual(['Platform chore']);
  });

  it('reports each item\'s latest event time so a flat list can show recency', async () => {
    const { body: item } = await createItem();
    await withToken(request(app).post(`/api/ops/work-items/${item.id}/events`)).send({ type: 'commit', payload: { sha: 'abc123' } });

    const res = await withToken(request(app).get('/api/ops/work-items'));
    expect(res.body[0].last_event_at).toBeTruthy();
  });
});
