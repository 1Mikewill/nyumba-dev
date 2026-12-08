import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');
const { inspectionStatusMessage } = await import('../shared/inspection-requests.js');

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

// A host asks OMARI to inspect a stay for the OMARI Verified badge (it used
// to be a button that only showed "submitted" and sent nothing). Admins see
// the request, move it along, and the host is told each time.
async function setup() {
  const host = await makeAuthedUser({ role: 'host', name: 'Wanjiku Host' });
  const admin = await makeAuthedUser({ role: 'admin' });
  const [{ id: stayId }] = await db('listings').insert({ title: 'Lake Cabin', type: 'stay', county: 'Nakuru', town: 'Naivasha', price: 6000, nightly_rate: 6000, agent_id: host.user.id, status: 'live' }).returning('id');
  const [{ id: rentId }] = await db('listings').insert({ title: 'Flat', type: 'rent', county: 'Nairobi', town: 'Kilimani', price: 50000, agent_id: host.user.id, status: 'live' }).returning('id');
  return { host, admin, stayId, rentId };
}
const ask = (who, body) => request(app).post('/api/stays/ext/host-dashboard/inspection-requests').set('Authorization', `Bearer ${who.token}`).send(body);
const move = (who, id, body) => request(app).patch(`/api/admin/inspection-requests/${id}`).set('Authorization', `Bearer ${who.token}`).send(body);

describe('host inspection requests', () => {
  it('saves the request, tells every admin, and shows it to the host', async () => {
    const { host, admin, stayId } = await setup();
    const res = await ask(host, { listing_id: stayId, note: 'Weekdays after 10am' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ listing_id: stayId, status: 'pending', note: 'Weekdays after 10am', listing_title: 'Lake Cabin' });

    const notes = await db('notifications').where({ user_id: admin.user.id });
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ type: 'inspection_request', link: 'admin-dashboard' });
    expect(notes[0].text).toBe('Wanjiku Host asked for an inspection of "Lake Cabin" in Naivasha.');

    const mine = await request(app).get('/api/stays/ext/host-dashboard/inspection-requests').set('Authorization', `Bearer ${host.token}`);
    expect(mine.body).toHaveLength(1);
    expect(mine.body[0]).toMatchObject({ listing_title: 'Lake Cabin', status: 'pending' });
  });

  it('allows one open request per stay', async () => {
    const { host, stayId } = await setup();
    expect((await ask(host, { listing_id: stayId })).status).toBe(201);
    const again = await ask(host, { listing_id: stayId });
    expect(again.status).toBe(409);
    expect(again.body.error).toBe('This stay already has an inspection request with OMARI.');
  });

  it('only takes the host’s own stays, and a short note', async () => {
    const { host, stayId, rentId } = await setup();
    const other = await makeAuthedUser({ role: 'host' });
    expect((await ask(other, { listing_id: stayId })).status).toBe(404);
    expect((await ask(host, { listing_id: rentId })).status).toBe(400);
    expect((await ask(host, {})).status).toBe(400);
    expect((await ask(host, { listing_id: stayId, note: 'x'.repeat(501) })).status).toBe(400);
    expect((await request(app).post('/api/stays/ext/host-dashboard/inspection-requests').send({ listing_id: stayId })).status).toBe(401);
  });
});

describe('admin inspection queue', () => {
  it('lists waiting requests with the host’s contact details, for admins only', async () => {
    const { host, admin, stayId } = await setup();
    await ask(host, { listing_id: stayId });
    const res = await request(app).get('/api/admin/inspection-requests?status=pending').set('Authorization', `Bearer ${admin.token}`);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(1);
    expect(res.body.data[0]).toMatchObject({ host_name: 'Wanjiku Host', host_email: host.user.email, listing_title: 'Lake Cabin', listing_town: 'Naivasha' });
    expect((await request(app).get('/api/admin/inspection-requests').set('Authorization', `Bearer ${host.token}`)).status).toBe(403);
  });

  it('books, completes or declines a request, and tells the host each time', async () => {
    const { host, admin, stayId } = await setup();
    const { body: created } = await ask(host, { listing_id: stayId });

    const booked = await move(admin, created.id, { status: 'scheduled', admin_note: 'Thursday 12 Dec, 10am' });
    expect(booked.status).toBe(200);
    let row = await db('stay_inspection_requests').where({ id: created.id }).first();
    expect(row).toMatchObject({ status: 'scheduled', admin_note: 'Thursday 12 Dec, 10am', handled_by: admin.user.id });
    let told = await db('notifications').where({ user_id: host.user.id }).orderBy('id', 'desc').first();
    expect(told.text).toBe('Your inspection for "Lake Cabin" is booked. Thursday 12 Dec, 10am');

    expect((await move(admin, created.id, { status: 'done' })).status).toBe(200);
    told = await db('notifications').where({ user_id: host.user.id }).orderBy('id', 'desc').first();
    expect(told.text).toBe('OMARI has inspected "Lake Cabin".');
    const audit = await db('admin_audit_log').where({ target_type: 'inspection_request', target_id: created.id });
    expect(audit).toHaveLength(2);

    // Done: no longer open, so the host can ask again.
    expect((await ask(host, { listing_id: stayId })).status).toBe(201);
  });

  it('needs a reason to decline, and a real status', async () => {
    const { host, admin, stayId } = await setup();
    const { body: created } = await ask(host, { listing_id: stayId });
    const noReason = await move(admin, created.id, { status: 'declined' });
    expect(noReason.status).toBe(400);
    expect((await move(admin, created.id, { status: 'approved' })).status).toBe(400);
    expect((await move(admin, 999999, { status: 'done' })).status).toBe(404);
    expect((await move(admin, created.id, { status: 'declined', admin_note: 'We don’t cover this area yet.' })).status).toBe(200);
    expect(inspectionStatusMessage('declined', 'Lake Cabin', 'We don’t cover this area yet.'))
      .toBe('Your inspection request for "Lake Cabin" was declined. We don’t cover this area yet.');
  });
});
