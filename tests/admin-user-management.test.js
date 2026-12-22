import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';

// No real email is ever sent from a test.
vi.mock('../server/mailer.js', () => ({ sendMail: vi.fn().mockResolvedValue({}) }));

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); delete process.env.OWNER_EMAIL; });

// The owner is whoever OWNER_EMAIL names, set on the server, never in the site.
const makeOwner = async () => {
  const owner = await makeAuthedUser({ role: 'admin' });
  process.env.OWNER_EMAIL = owner.user.email.toUpperCase(); // matching ignores case
  return owner;
};

describe('GET /api/admin/users', () => {
  it('rejects a non-admin', async () => {
    const { token } = await makeAuthedUser({ role: 'buyer' });
    const res = await request(app).get('/api/admin/users').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
  });

  it('lists, searches by name/email, and filters by role', async () => {
    const { token } = await makeAuthedUser({ role: 'admin' });
    await makeAuthedUser({ name: 'Amina Wanjiru', email: 'amina@example.com', role: 'agent' });
    await makeAuthedUser({ name: 'Brian Otieno', email: 'brian@example.com', role: 'buyer' });

    const all = await request(app).get('/api/admin/users').set('Authorization', `Bearer ${token}`);
    expect(all.status).toBe(200);
    expect(all.body.total).toBeGreaterThanOrEqual(3); // includes the admin itself

    const searched = await request(app).get('/api/admin/users?search=amina').set('Authorization', `Bearer ${token}`);
    expect(searched.body.data.map(u => u.name)).toEqual(['Amina Wanjiru']);

    const filtered = await request(app).get('/api/admin/users?role=agent').set('Authorization', `Bearer ${token}`);
    expect(filtered.body.data.every(u => u.role === 'agent')).toBe(true);
    expect(filtered.body.data.some(u => u.name === 'Amina Wanjiru')).toBe(true);
  });

  it('never includes password_hash in the response', async () => {
    const { token } = await makeAuthedUser({ role: 'admin' });
    await makeAuthedUser({ role: 'buyer' });
    const res = await request(app).get('/api/admin/users').set('Authorization', `Bearer ${token}`);
    expect(res.body.data.every(u => !('password_hash' in u))).toBe(true);
  });

  it('reports subscription_status for a landlord with an active subscription, and null for everyone else', async () => {
    const { token } = await makeAuthedUser({ role: 'admin' });
    const { user: landlord } = await makeAuthedUser({ role: 'landlord' });
    await db('landlord_subscriptions').insert({ landlord_id: landlord.id, amount: 500, status: 'active' });
    await makeAuthedUser({ role: 'buyer' });

    const res = await request(app).get('/api/admin/users').set('Authorization', `Bearer ${token}`);
    const row = res.body.data.find(u => u.id === landlord.id);
    expect(row.subscription_status).toBe('active');
    expect(res.body.data.filter(u => u.role !== 'landlord').every(u => u.subscription_status === null)).toBe(true);
  });
});

describe('PATCH /api/admin/users/:id/suspend', () => {
  it('rejects a non-admin', async () => {
    const { token } = await makeAuthedUser({ role: 'buyer' });
    const target = await makeAuthedUser({ role: 'buyer' });
    const res = await request(app).patch(`/api/admin/users/${target.user.id}/suspend`)
      .set('Authorization', `Bearer ${token}`).send({ suspended: true });
    expect(res.status).toBe(403);
  });

  it('blocks an admin from suspending themselves', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const res = await request(app).patch(`/api/admin/users/${admin.user.id}/suspend`)
      .set('Authorization', `Bearer ${admin.token}`).send({ suspended: true });
    expect(res.status).toBe(400);
  });

  it('suspending a user blocks future login and immediately kills their current session', async () => {
    const { token: adminToken } = await makeAuthedUser({ role: 'admin' });
    const target = await makeAuthedUser({ role: 'buyer' });

    // The target's existing token works before suspension.
    const before = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${target.token}`);
    expect(before.status).toBe(200);

    const suspend = await request(app).patch(`/api/admin/users/${target.user.id}/suspend`)
      .set('Authorization', `Bearer ${adminToken}`).send({ suspended: true });
    expect(suspend.status).toBe(200);

    // Same token, now rejected everywhere -- not just on a fresh login.
    const after = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${target.token}`);
    expect(after.status).toBe(403);

    const login = await request(app).post('/api/auth/login').send({ email: target.user.email, password: 'Omari9!Falcon2' });
    expect(login.status).toBe(403);
  });

  it('reactivating clears the suspension and allows login again', async () => {
    const { token: adminToken } = await makeAuthedUser({ role: 'admin' });
    const target = await makeAuthedUser({ role: 'buyer' });
    await request(app).patch(`/api/admin/users/${target.user.id}/suspend`)
      .set('Authorization', `Bearer ${adminToken}`).send({ suspended: true });

    const reactivate = await request(app).patch(`/api/admin/users/${target.user.id}/suspend`)
      .set('Authorization', `Bearer ${adminToken}`).send({ suspended: false });
    expect(reactivate.status).toBe(200);

    const login = await request(app).post('/api/auth/login').send({ email: target.user.email, password: 'Omari9!Falcon2' });
    expect(login.status).toBe(200);
  });
});

describe('PATCH /api/admin/users/:id/role', () => {
  it('rejects an invalid role', async () => {
    const { token } = await makeAuthedUser({ role: 'admin' });
    const target = await makeAuthedUser({ role: 'buyer' });
    const res = await request(app).patch(`/api/admin/users/${target.user.id}/role`)
      .set('Authorization', `Bearer ${token}`).send({ role: 'superuser' });
    expect(res.status).toBe(400);
  });

  it('blocks an admin from changing their own role', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const res = await request(app).patch(`/api/admin/users/${admin.user.id}/role`)
      .set('Authorization', `Bearer ${admin.token}`).send({ role: 'buyer' });
    expect(res.status).toBe(400);
  });

  it('changes the role and revokes the old token so the stale role cannot be used', async () => {
    const { token: adminToken } = await makeAuthedUser({ role: 'admin' });
    const target = await makeAuthedUser({ role: 'buyer' });
    const staleToken = target.token;

    const res = await request(app).patch(`/api/admin/users/${target.user.id}/role`)
      .set('Authorization', `Bearer ${adminToken}`).send({ role: 'agent' });
    expect(res.status).toBe(200);

    const row = await db('users').where({ id: target.user.id }).first();
    expect(row.role).toBe('agent');

    // The old token embeds role:'buyer' and a stale token_version -- both
    // must be rejected, not silently treated as still-valid-but-wrong-role.
    const staleUse = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${staleToken}`);
    expect(staleUse.status).toBe(401);

    const freshLogin = await request(app).post('/api/auth/login').send({ email: target.user.email, password: 'Omari9!Falcon2' });
    expect(freshLogin.body.user.role).toBe('agent');
  });
});

describe('Users page: hidden contact details', () => {
  it('lists only masked contact details, never the full email or phone', async () => {
    const { token } = await makeAuthedUser({ role: 'admin' });
    await makeAuthedUser({ name: 'Faith Muthoni', email: 'faith.muthoni@example.com', phone: '0712345678', role: 'buyer' });
    const res = await request(app).get('/api/admin/users?search=faith').set('Authorization', `Bearer ${token}`);
    const row = res.body.data[0];
    expect(row.email_masked).toBe('f•••••@example.com');
    expect(row.phone_masked).toBe('07•• ••• 678');
    expect(JSON.stringify(res.body)).not.toContain('faith.muthoni@example.com');
    expect(JSON.stringify(res.body)).not.toContain('0712345678');
  });

  it('shows the real contact details on request and writes the look to the audit log, without the details', async () => {
    const { token, user: admin } = await makeAuthedUser({ role: 'admin' });
    const { user } = await makeAuthedUser({ email: 'grace@example.com', phone: '0722000111', role: 'landlord' });
    const res = await request(app).post(`/api/admin/users/${user.id}/reveal`).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ email: 'grace@example.com', phone: '0722000111' });
    const log = await db('admin_audit_log').where({ action: 'user.contact_view' }).first();
    expect(log).toMatchObject({ admin_id: admin.id, target_id: user.id });
    expect(JSON.stringify(log)).not.toContain('grace@example.com');
  });

  it('refuses a non-admin and a missing user', async () => {
    const { token: buyer } = await makeAuthedUser({ role: 'buyer' });
    const { user } = await makeAuthedUser({ role: 'buyer' });
    expect((await request(app).post(`/api/admin/users/${user.id}/reveal`).set('Authorization', `Bearer ${buyer}`)).status).toBe(403);
    const { token } = await makeAuthedUser({ role: 'admin' });
    expect((await request(app).post('/api/admin/users/999999/reveal').set('Authorization', `Bearer ${token}`)).status).toBe(404);
  });
});

describe('Users page: summary and details', () => {
  it('counts everyone by role and the agents waiting for verification, whatever the search', async () => {
    const { token } = await makeAuthedUser({ role: 'admin' });
    await makeAuthedUser({ role: 'agent' }); // makeAuthedUser files a pending ID document for an agent
    await makeAuthedUser({ role: 'buyer' });
    const res = await request(app).get('/api/admin/users?role=buyer').set('Authorization', `Bearer ${token}`);
    expect(res.body.overall.total).toBe(3);
    expect(res.body.overall.byRole).toMatchObject({ admin: 1, agent: 1, buyer: 1 });
    expect(res.body.overall.agentsWaiting).toBe(1);
    expect(res.body.overall.reviewSection).toBe('agent-ids');
    expect(res.body.overall.trend).toHaveLength(30);
    expect(res.body.overall.joinedLast30Days).toBe(3);
  });

  it('gives a user\'s listings, claimed requests and agent status', async () => {
    const { token } = await makeAuthedUser({ role: 'admin' });
    const { user: agent } = await makeAuthedUser({ role: 'agent' });
    await db('listings').insert({ slug: `um-${Date.now()}`, title: 'One', type: 'buy', county: 'Nairobi', town: 'Karen', price: 1, agent_id: agent.id, status: 'live' });
    const res = await request(app).get(`/api/admin/users/${agent.id}`).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: agent.id, listings: 1, claimed_requests: 0, status_label: 'Waiting for review', review: 'agent-ids' });
    expect((await request(app).get('/api/admin/users/999999').set('Authorization', `Bearer ${token}`)).status).toBe(404);
  });
});

describe('Users page: export', () => {
  it('downloads a CSV of the filtered users, protects formulas, and logs the export', async () => {
    const { token, user: admin } = await makeAuthedUser({ role: 'admin' });
    await makeAuthedUser({ name: '=HYPERLINK("http://x")', email: 'evil@example.com', role: 'buyer' });
    await makeAuthedUser({ name: 'Plain Person', email: 'plain@example.com', role: 'agent' });
    const res = await request(app).get('/api/admin/users/export.csv?role=buyer').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.text).toContain('Name,Email,Phone,Role');
    expect(res.text).toContain("\"'=HYPERLINK");
    expect(res.text).toContain('evil@example.com');
    expect(res.text).not.toContain('plain@example.com');
    const log = await db('admin_audit_log').where({ action: 'user.export' }).first();
    expect(log.admin_id).toBe(admin.id);
  });

  it('refuses a non-admin', async () => {
    const { token } = await makeAuthedUser({ role: 'buyer' });
    expect((await request(app).get('/api/admin/users/export.csv').set('Authorization', `Bearer ${token}`)).status).toBe(403);
  });
});

describe('Users page: invite admin', () => {
  it('makes an existing account an admin, logs it, and ends their old sessions', async () => {
    const { token, user: admin } = await makeOwner();
    const { user } = await makeAuthedUser({ email: 'future.admin@example.com', role: 'buyer' });
    const res = await request(app).post('/api/admin/users/invite-admin').set('Authorization', `Bearer ${token}`).send({ email: 'Future.Admin@Example.com' });
    expect(res.status).toBe(200);
    const after = await db('users').where({ id: user.id }).first();
    expect(after.role).toBe('admin');
    expect(after.token_version).toBe(user.token_version + 1);
    const log = await db('admin_audit_log').where({ action: 'user.invite_admin' }).first();
    expect(log).toMatchObject({ admin_id: admin.id, target_id: user.id });
  });

  it('says so when there is no account, the person is already an admin, or they are suspended', async () => {
    const { token } = await makeOwner();
    expect((await request(app).post('/api/admin/users/invite-admin').set('Authorization', `Bearer ${token}`).send({ email: 'nobody@example.com' })).status).toBe(404);
    expect((await request(app).post('/api/admin/users/invite-admin').set('Authorization', `Bearer ${token}`).send({ email: 'nope' })).status).toBe(400);
    const { user: other } = await makeAuthedUser({ email: 'other.admin@example.com', role: 'admin' });
    expect((await request(app).post('/api/admin/users/invite-admin').set('Authorization', `Bearer ${token}`).send({ email: other.email })).status).toBe(409);
    const { user: held } = await makeAuthedUser({ email: 'held@example.com', role: 'buyer' });
    await db('users').where({ id: held.id }).update({ suspended: true });
    expect((await request(app).post('/api/admin/users/invite-admin').set('Authorization', `Bearer ${token}`).send({ email: 'held@example.com' })).status).toBe(409);
  });

  it('refuses a non-admin', async () => {
    const { token } = await makeAuthedUser({ role: 'buyer' });
    expect((await request(app).post('/api/admin/users/invite-admin').set('Authorization', `Bearer ${token}`).send({ email: 'x@example.com' })).status).toBe(403);
  });
});

describe('Only the owner can handle admin access', () => {
  const as = token => ({ Authorization: `Bearer ${token}` });

  it('refuses a normal admin on every admin-granting or admin-changing action', async () => {
    await makeOwner();
    const normal = await makeAuthedUser({ role: 'admin' });
    const buyer = await makeAuthedUser({ email: 'target.buyer@example.com', role: 'buyer' });
    const otherAdmin = await makeAuthedUser({ role: 'admin' });

    expect((await request(app).post('/api/admin/users/invite-admin').set(as(normal.token)).send({ email: buyer.user.email })).status).toBe(403);
    expect((await request(app).patch(`/api/admin/users/${buyer.user.id}/role`).set(as(normal.token)).send({ role: 'admin' })).status).toBe(403);
    expect((await request(app).patch(`/api/admin/users/${otherAdmin.user.id}/role`).set(as(normal.token)).send({ role: 'buyer' })).status).toBe(403);
    expect((await request(app).patch(`/api/admin/users/${otherAdmin.user.id}/suspend`).set(as(normal.token)).send({ suspended: true })).status).toBe(403);

    expect((await db('users').where({ id: buyer.user.id }).first()).role).toBe('buyer');
    expect((await db('users').where({ id: otherAdmin.user.id }).first())).toMatchObject({ role: 'admin', suspended: false });
  });

  it('lets a normal admin keep every other power', async () => {
    await makeOwner();
    const normal = await makeAuthedUser({ role: 'admin' });
    const buyer = await makeAuthedUser({ role: 'buyer' });
    expect((await request(app).patch(`/api/admin/users/${buyer.user.id}/role`).set(as(normal.token)).send({ role: 'agent' })).status).toBe(200);
    expect((await request(app).patch(`/api/admin/users/${buyer.user.id}/suspend`).set(as(normal.token)).send({ suspended: true })).status).toBe(200);
  });

  it('lets the owner grant, demote and suspend admins', async () => {
    const owner = await makeOwner();
    const buyer = await makeAuthedUser({ role: 'buyer' });
    const other = await makeAuthedUser({ role: 'admin' });
    expect((await request(app).patch(`/api/admin/users/${buyer.user.id}/role`).set(as(owner.token)).send({ role: 'admin' })).status).toBe(200);
    expect((await request(app).patch(`/api/admin/users/${other.user.id}/suspend`).set(as(owner.token)).send({ suspended: true })).status).toBe(200);
    expect((await request(app).patch(`/api/admin/users/${other.user.id}/role`).set(as(owner.token)).send({ role: 'buyer' })).status).toBe(200);
  });

  it('fails closed: with no OWNER_EMAIL set, nobody can grant admin', async () => {
    const admin = await makeAuthedUser({ role: 'admin' });
    const buyer = await makeAuthedUser({ email: 'nobody.owner@example.com', role: 'buyer' });
    expect((await request(app).post('/api/admin/users/invite-admin').set(as(admin.token)).send({ email: buyer.user.email })).status).toBe(403);
    expect((await request(app).patch(`/api/admin/users/${buyer.user.id}/role`).set(as(admin.token)).send({ role: 'admin' })).status).toBe(403);
  });

  it('tells the screen who the owner is, so only they see the controls', async () => {
    const owner = await makeOwner();
    const normal = await makeAuthedUser({ role: 'admin' });
    expect((await request(app).get('/api/admin/users').set(as(owner.token))).body.overall.isOwner).toBe(true);
    expect((await request(app).get('/api/admin/users').set(as(normal.token))).body.overall.isOwner).toBe(false);
  });
});

describe('Users page: profile photos', () => {
  it('sends a profile photo for the list, and none when it is blocked or missing', async () => {
    const { token } = await makeAuthedUser({ role: 'admin' });
    const shown = await makeAuthedUser({ name: 'Pic Shown', role: 'agent' });
    const blocked = await makeAuthedUser({ name: 'Pic Blocked', role: 'provider' });
    const none = await makeAuthedUser({ name: 'Pic None', role: 'landlord' });
    await db('users').where({ id: shown.user.id }).update({ avatar_url: 'https://res.cloudinary.com/demo/image/upload/a.jpg' });
    await db('users').where({ id: blocked.user.id }).update({ avatar_url: 'https://res.cloudinary.com/demo/image/upload/b.jpg', avatar_blocked: true });

    const res = await request(app).get('/api/admin/users?limit=100').set('Authorization', `Bearer ${token}`);
    const byName = Object.fromEntries(res.body.data.map(u => [u.name, u]));
    expect(byName['Pic Shown'].avatar_url).toBe('https://res.cloudinary.com/demo/image/upload/a.jpg');
    expect(byName['Pic Blocked'].avatar_url).toBeNull();
    expect(byName['Pic None'].avatar_url).toBeNull();
    expect(JSON.stringify(res.body)).not.toContain('avatar_blocked'); // the flag itself stays server-side
  });
});
