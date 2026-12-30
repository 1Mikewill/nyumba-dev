// What each admin may do: every admin route has a rule, nobody gets anything by
// default, the owner alone can do the most powerful things, and contact details
// stay hidden unless the admin may see them.
import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, vi } from 'vitest';
vi.mock('../server/mailer.js', () => ({ sendMail: vi.fn().mockResolvedValue({}) }));
import request from 'supertest';
import { app } from './helpers/app.js';
import { db, ensureTestSchema, truncateAll } from './helpers/db.js';
import { makeAuthedUser, tokenFor } from './helpers/auth.js';
import adminRouter from '../server/routes/admin/index.js';
import { ADMIN_POLICY, policyFor } from '../server/adminPolicy.js';
import { ALL_ADMIN_PERMISSIONS, cleanPermissions, listAllows, PERMISSION_PRESETS } from '../shared/permissions.js';

beforeAll(ensureTestSchema);
beforeEach(truncateAll);
afterEach(() => { delete process.env.OWNER_EMAIL; });
afterAll(() => db.destroy());

const as = token => ({ Authorization: `Bearer ${token}` });
const get = (path, who) => request(app).get(`/api/admin${path}`).set(as(who.token));
const send = (method, path, who, body = {}) => request(app)[method](`/api/admin${path}`).set(as(who.token)).send(body);
const adminWith = (permissions, extra = {}) => makeAuthedUser({ role: 'admin', adminPermissions: permissions, ...extra });
const makeOwner = async () => { const o = await makeAuthedUser({ role: 'admin', adminPermissions: [] }); process.env.OWNER_EMAIL = o.user.email.toUpperCase(); return o; };

// Every route registered on the admin router, as { method, path } with sample values for :params.
function adminRoutes() {
  const out = [];
  const walk = stack => {
    for (const layer of stack) {
      if (layer.route) {
        for (const method of Object.keys(layer.route.methods)) {
          out.push({ method: method.toUpperCase(), path: layer.route.path.replace(/:\w+(\([^)]*\))?/g, '1') });
        }
      } else if (layer.handle?.stack) walk(layer.handle.stack);
    }
  };
  walk(adminRouter.stack);
  return out;
}

describe('every admin route has a rule', () => {
  it('lists a rule for each registered route, so a new route is never open to every admin by accident', () => {
    const routes = adminRoutes();
    expect(routes.length).toBeGreaterThan(50);
    const missing = routes.filter(r => !ADMIN_POLICY.some(rule => rule.method === r.method && rule.pattern.test(r.path)));
    expect(missing).toEqual([]);
  });

  it('has no rule that matches no route', () => {
    const routes = adminRoutes();
    const dead = ADMIN_POLICY.filter(rule => !routes.some(r => r.method === rule.method && rule.pattern.test(r.path)));
    expect(dead.map(r => `${r.method} ${r.path}`)).toEqual([]);
  });

  it('only uses keys that exist, or any/owner', () => {
    const unknown = ADMIN_POLICY.filter(r => !['any', 'owner', ...ALL_ADMIN_PERMISSIONS].includes(r.key));
    expect(unknown).toEqual([]);
  });

  it('treats a route with no rule as the owner’s alone', () => {
    expect(policyFor('GET', '/something-new')).toBe('owner');
    expect(policyFor('DELETE', '/users/1')).toBe('owner');
  });

  it('matches paths the way Express does: any case, and a trailing slash', () => {
    expect(policyFor('GET', '/Users/')).toBe('users.view');
    expect(policyFor('GET', '/users/export.csv')).toBe('users.contact');
  });
});

describe('the permission list', () => {
  it('keeps only known keys, once each', () => {
    expect(cleanPermissions(['users.view', 'users.view', 'made.up', 5, null])).toEqual(['users.view']);
    expect(cleanPermissions('users.view')).toEqual([]);
  });
  it('lets manage allow view of the same area, and nothing else', () => {
    expect(listAllows(['users.manage'], 'users.view')).toBe(true);
    expect(listAllows(['users.view'], 'users.manage')).toBe(false);
    expect(listAllows(['users.manage'], 'listings.view')).toBe(false);
    expect(listAllows(null, 'users.view')).toBe(false);
  });
  it('has presets made only of real keys', () => {
    for (const preset of PERMISSION_PRESETS) expect(cleanPermissions(preset.keys).sort()).toEqual([...preset.keys].sort());
  });
  it('never offers the owner’s own powers as a tick box', () => {
    for (const key of ALL_ADMIN_PERMISSIONS) expect(key).not.toMatch(/pricing|landlord_accounts|audit|invite|permissions/);
  });
});

describe('nobody gets anything by default', () => {
  it('refuses an admin with no list, an empty list, and one whose list was never saved', async () => {
    const none = await adminWith([]);
    const never = await adminWith(null);
    for (const who of [none, never]) {
      const res = await get('/users', who);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('no_permission');
    }
  });

  it('says "not available", never "sign in", so nothing reveals a limit', async () => {
    const res = await get('/mpesa-transactions', await adminWith([]));
    expect(res.status).toBe(403);
    expect(res.body.error).not.toMatch(/admin|sign in|permission|owner/i); // the words a person could ever see
  });

  it('refuses someone who is no longer an admin, even with an old admin sign-in', async () => {
    const was = await adminWith(ALL_ADMIN_PERMISSIONS);
    await db('users').where({ id: was.user.id }).update({ role: 'buyer' });
    expect((await get('/users', was)).status).toBe(403);
  });

  it('lets any admin load the landing page, but the page holds nothing they may not see', async () => {
    const nothing = await adminWith([]);
    const overview = await get('/overview', nothing);
    expect(overview.status).toBe(200);
    expect(overview.body).toEqual({});
    expect((await get('/pending-counts', nothing)).body).toEqual({});
    expect((await get('/access', nothing)).body).toEqual({ is_owner: false, permissions: [] });
  });

  it('sends each part of the landing page only to an admin who may see it', async () => {
    const money = await adminWith(['money.view']);
    const body = (await get('/overview', money)).body;
    expect(body.mpesa).toBeDefined();
    expect(body.revenueTrend).toBeDefined();
    expect(body.users).toBeUndefined();
    expect(body.listings).toBeUndefined();
    expect(body.bookings).toBeUndefined();
    const users = (await get('/overview', await adminWith(['users.view']))).body;
    expect(users.users).toBeDefined();
    expect(users.mpesa).toBeUndefined();
  });

  it('counts only the waiting queues an admin may open', async () => {
    const [{ id: userId }] = await db('users').insert({ name: 'Pay Me', email: 'pay_me@example.com', password_hash: 'x', role: 'buyer' }).returning('id');
    await db('payout_requests').insert({ requested_by: userId, amount: 100, status: 'pending_approval', destination_phone: '254700000001' }).catch(() => {});
    const counts = (await get('/pending-counts', await adminWith(['verification.view']))).body;
    expect(Object.keys(counts).sort()).toEqual(['agent_ids', 'licences', 'listing_verifications', 'provider_verifications']);
    expect((await get('/pending-counts', await adminWith(['money.view']))).body).toHaveProperty('payouts');
  });
});

describe('viewing, managing and contact details', () => {
  it('lets someone with users.view see users with phone and email hidden, but not show them', async () => {
    const viewer = await adminWith(['users.view']);
    const person = await makeAuthedUser({ role: 'buyer', phone: '0712345678' });
    const list = await get('/users', viewer);
    expect(list.status).toBe(200);
    expect(list.body.data[0].email_masked).toBeDefined();
    expect(JSON.stringify(list.body)).not.toContain(person.user.email);
    expect((await send('post', `/users/${person.user.id}/reveal`, viewer)).status).toBe(403);
    expect((await get('/users/export.csv', viewer)).status).toBe(403);
  });

  it('lets someone with users.contact show contact details and export, and records it', async () => {
    const viewer = await adminWith(['users.view', 'users.contact']);
    const person = await makeAuthedUser({ role: 'buyer' });
    const shown = await send('post', `/users/${person.user.id}/reveal`, viewer);
    expect(shown.status).toBe(200);
    expect(shown.body.email).toBe(person.user.email);
    expect((await get('/users/export.csv', viewer)).status).toBe(200);
    expect(await db('admin_audit_log').where({ action: 'user.contact_view' })).toHaveLength(1);
  });

  it('lets users.manage see the list too, and suspend a user', async () => {
    const manager = await adminWith(['users.manage']);
    const person = await makeAuthedUser({ role: 'buyer' });
    expect((await get('/users', manager)).status).toBe(200);
    expect((await send('patch', `/users/${person.user.id}/suspend`, manager, { suspended: true })).status).toBe(200);
    expect((await send('patch', `/users/${person.user.id}/suspend`, await adminWith(['users.view']), { suspended: false })).status).toBe(403);
  });

  it('keeps admin targets the owner’s alone, even for users.manage', async () => {
    const manager = await adminWith(['users.manage']);
    const other = await adminWith([]);
    expect((await send('patch', `/users/${other.user.id}/suspend`, manager, { suspended: true })).status).toBe(403);
    const person = await makeAuthedUser({ role: 'buyer' });
    expect((await send('patch', `/users/${person.user.id}/role`, manager, { role: 'admin' })).status).toBe(403);
    expect((await db('users').where({ id: person.user.id }).first()).role).toBe('buyer');
  });
});

describe('money', () => {
  const payment = async () => {
    const guest = await makeAuthedUser({ role: 'buyer', phone: '0712345678' });
    await db('mpesa_transactions').insert({ checkout_request_id: 'ws_CO_mask_1', merchant_request_id: 'm1', phone: '254712345678', amount: 500, status: 'success', source_table: 'bookings', source_id: 1 });
    return guest;
  };

  it('lets money.view see payments with phone numbers hidden, and users.contact with them shown', async () => {
    await payment();
    const hidden = await get('/mpesa-transactions', await adminWith(['money.view']));
    expect(hidden.status).toBe(200);
    expect(hidden.body.data[0].phone).not.toContain('254712345678');
    expect(hidden.body.data[0].phone).toMatch(/•/);
    const shown = await get('/mpesa-transactions', await adminWith(['money.view', 'users.contact']));
    expect(shown.body.data[0].phone).toBe('254712345678');
    expect((await get('/mpesa-transactions', await adminWith(['money.view']))).body.data[0].phone).toMatch(/•/);
  });

  it('lets only the matching switch approve or reject payouts, and the owner everything', async () => {
    const owner = await makeOwner();
    const viewer = await adminWith(['money.view', 'money.receipts', 'money.refunds', 'money.disputes', 'money.prompts']);
    const trusted = await adminWith(['money.payouts']);
    expect((await send('patch', '/payouts/999999/approve', viewer)).status).toBe(403);
    expect((await send('patch', '/payouts/999999/reject', viewer, { reason: 'x' })).status).toBe(403);
    expect((await send('patch', '/payouts/999999/approve', trusted)).status).not.toBe(403);
    expect((await send('patch', '/payouts/999999/approve', owner)).status).not.toBe(403);
  });

  it('keeps prices, fees, commissions and the free period the owner’s alone', async () => {
    const everything = await adminWith(ALL_ADMIN_PERMISSIONS);
    expect((await send('put', '/billing/free-period', everything, { free_until: '2027-01-01' })).status).toBe(403);
    expect((await send('patch', '/commissions/1/status', everything, { status: 'verified' })).status).toBe(403);
    expect((await send('patch', '/landlords/1/subscription', everything, { active: true })).status).toBe(403);
    expect((await get('/audit-log', everything)).status).toBe(403);
    const owner = await makeOwner();
    expect((await get('/audit-log', owner)).status).toBe(200);
    expect((await send('put', '/billing/free-period', owner, { free_until: '2027-01-01' })).status).not.toBe(403);
  });

  it('needs money.refunds as well to cancel a booking that was paid', async () => {
    const guest = await makeAuthedUser({ role: 'buyer' });
    const host = await makeAuthedUser({ role: 'host' });
    const [{ id: listingId }] = await db('listings').insert({ slug: `perm-stay-${Date.now()}`, title: 'Stay', type: 'stay', county: 'Nairobi', town: 'CBD', price: 1000, agent_id: host.user.id, status: 'live' }).returning('id');
    const booking = async (payment_status, check_in, check_out) => (await db('bookings').insert({ reference: `NYM-P-${Math.random()}`, user_id: guest.user.id, listing_id: listingId, type: 'stay', total_amount: 1000, status: 'pending', payment_status, check_in, check_out }).returning('id'))[0].id;
    const unpaid = await booking('unpaid', '2027-06-10', '2027-06-12'), paid = await booking('paid', '2027-07-10', '2027-07-12');
    const bookingsOnly = await adminWith(['bookings.manage']);
    const reason = { reason: 'Property not available' };
    expect((await send('patch', `/bookings/${paid}/cancel`, bookingsOnly, reason)).status).toBe(403);
    expect((await db('bookings').where({ id: paid }).first()).status).toBe('pending');
    expect((await send('patch', `/bookings/${unpaid}/cancel`, bookingsOnly, reason)).status).toBe(200);
    const both = await adminWith(['bookings.manage', 'money.refunds']);
    expect((await send('patch', `/bookings/${paid}/cancel`, both, reason)).status).toBe(200);
  });

  it('refuses a refund-sent mark and a dispute decision without their own switch', async () => {
    const bookingsOnly = await adminWith(['bookings.manage', 'services.manage']);
    expect((await send('post', '/bookings/1/refund-sent', bookingsOnly, { mpesa_ref: 'ABC123DEF' })).status).toBe(403);
    expect((await send('patch', '/service-disputes/1/status', bookingsOnly, { status: 'resolved' })).status).toBe(403);
    const money = await adminWith(['money.refunds', 'money.disputes']);
    expect((await send('post', '/bookings/1/refund-sent', money, { mpesa_ref: 'ABC123DEF' })).status).not.toBe(403);
    expect((await send('patch', '/service-disputes/1/status', money, { status: 'resolved' })).status).not.toBe(403);
  });

  it('lets only money.prompts check a payment on someone else’s record', async () => {
    const guest = await makeAuthedUser({ role: 'buyer' });
    await db('mpesa_transactions').insert({ checkout_request_id: 'ws_CO_other_1', merchant_request_id: 'm2', phone: '254700000002', amount: 100, status: 'success', source_table: 'bookings', source_id: 999999 });
    const ask = who => request(app).post('/api/mpesa/query').set(as(who.token)).send({ checkout_request_id: 'ws_CO_other_1' });
    expect((await ask(await adminWith(['money.view']))).status).toBe(403);
    expect((await ask(await adminWith(['money.prompts']))).status).toBe(200);
    expect(guest.user.id).toBeDefined();
  });

  it('keeps a landlord’s Paybill and bank checks to the owner, and receipts to money.receipts', async () => {
    const receiptsOnly = await adminWith(['money.view', 'money.receipts']);
    const owner = await makeOwner();
    const verifyAccount = who => request(app).post('/api/landlord/mpesa/admin/accounts/1/verify').set(as(who.token)).send({ evidence: 'Statement checked on the day' });
    expect((await verifyAccount(receiptsOnly)).status).toBe(403);
    expect((await verifyAccount(owner)).status).not.toBe(403);
    const verifyBank = who => request(app).post('/api/landlord/bank/admin/accounts/1/equity/verify').set(as(who.token)).send({ evidence: 'Statement checked on the day' });
    expect((await verifyBank(receiptsOnly)).status).toBe(403);
    const rejectReceipt = who => request(app).post('/api/landlord/mpesa/admin/receipts/1/reject').set(as(who.token)).send({ reason: 'Does not match' });
    expect((await rejectReceipt(await adminWith(['money.view']))).status).toBe(403);
    expect((await rejectReceipt(receiptsOnly)).status).not.toBe(403);
    expect((await request(app).get('/api/landlord/mpesa/admin/accounts').set(as((await adminWith([])).token))).status).toBe(403);
    expect((await request(app).get('/api/landlord/mpesa/admin/accounts').set(as(receiptsOnly.token))).status).toBe(200);
  });
});

describe('the other areas', () => {
  it('lets each area’s switch open that area, and no other', async () => {
    const cases = [
      ['listings.view', '/listings', '/agent-licences'],
      ['verification.view', '/agent-licences', '/service-items'],
      ['services.view', '/service-items', '/bookings'],
      ['bookings.view', '/bookings', '/listings'],
      ['messages.use', '/broadcasts', '/users'],
    ];
    for (const [key, allowed, other] of cases) {
      const who = await adminWith([key]);
      expect((await get(allowed, who)).status).toBe(200);
      expect((await get(other, who)).status).toBe(403);
    }
  });

  it('lets a view switch read but not change', async () => {
    const viewer = await adminWith(['listings.view', 'verification.view']);
    expect((await send('patch', '/listings/1/status', viewer, { status: 'live' })).status).toBe(403);
    expect((await send('patch', '/agent-licences/1/status', viewer, { status: 'verified' })).status).toBe(403);
    const manager = await adminWith(['listings.manage']);
    expect((await get('/listings', manager)).status).toBe(200);
    expect((await send('patch', '/listings/999999/status', manager, { status: 'live' })).status).not.toBe(403);
  });
});

describe('only the owner chooses what each admin may do', () => {
  it('saves the owner’s choice, drops unknown keys, logs it, and takes effect on the next request', async () => {
    const owner = await makeOwner();
    const helper = await adminWith([]);
    expect((await get('/users', helper)).status).toBe(403);
    const res = await send('patch', `/users/${helper.user.id}/permissions`, owner, { permissions: ['users.view', 'made.up', 'users.view'] });
    expect(res.status).toBe(200);
    expect(res.body.permissions).toEqual(['users.view']);
    expect((await get('/users', helper)).status).toBe(200);
    const log = await db('admin_audit_log').where({ action: 'user.permissions' }).first();
    expect(log).toMatchObject({ admin_id: owner.user.id });
    expect(log.details).toMatchObject({ from: [], to: ['users.view'] });
    await send('patch', `/users/${helper.user.id}/permissions`, owner, { permissions: [] });
    expect((await get('/users', helper)).status).toBe(403);
  });

  it('refuses everyone but the owner, even an admin who has every switch', async () => {
    const owner = await makeOwner();
    const everything = await adminWith(ALL_ADMIN_PERMISSIONS);
    const target = await adminWith([]);
    expect((await send('patch', `/users/${target.user.id}/permissions`, everything, { permissions: ALL_ADMIN_PERMISSIONS })).status).toBe(403);
    expect((await send('patch', `/users/${everything.user.id}/permissions`, everything, { permissions: ALL_ADMIN_PERMISSIONS })).status).toBe(403);
    expect(owner.user.id).toBeDefined();
  });

  it('refuses everyone when OWNER_EMAIL is empty', async () => {
    const would = await adminWith(ALL_ADMIN_PERMISSIONS);
    const target = await adminWith([]);
    expect((await send('patch', `/users/${target.user.id}/permissions`, would, { permissions: ['users.view'] })).status).toBe(403);
  });

  it('refuses the owner choosing their own, or for someone who is not an admin, or a bad list', async () => {
    const owner = await makeOwner();
    const person = await makeAuthedUser({ role: 'buyer' });
    expect((await send('patch', `/users/${owner.user.id}/permissions`, owner, { permissions: [] })).status).toBe(400);
    expect((await send('patch', `/users/${person.user.id}/permissions`, owner, { permissions: [] })).status).toBe(409);
    const helper = await adminWith([]);
    expect((await send('patch', `/users/${helper.user.id}/permissions`, owner, { permissions: 'users.view' })).status).toBe(400);
  });

  it('shows what an admin may do to the owner only', async () => {
    const owner = await makeOwner();
    const helper = await adminWith(['users.view', 'money.view']);
    const seen = await get(`/users/${helper.user.id}`, owner);
    expect(seen.body.permissions).toEqual(['users.view', 'money.view']);
    const viewer = await adminWith(['users.view']);
    expect((await get(`/users/${helper.user.id}`, viewer)).body.permissions).toBeUndefined();
  });

  it('starts a new admin with exactly what the owner ticked, and nothing when nothing is ticked', async () => {
    const owner = await makeOwner();
    const a = await makeAuthedUser({ role: 'buyer' });
    const b = await makeAuthedUser({ role: 'buyer' });
    expect((await send('post', '/users/invite-admin', owner, { email: a.user.email, permissions: ['users.view', 'nonsense'] })).status).toBe(200);
    expect((await send('post', '/users/invite-admin', owner, { email: b.user.email })).status).toBe(200);
    const token = u => ({ token: tokenFor({ ...u, role: 'admin', token_version: 1 }) });
    expect((await db('users').where({ id: a.user.id }).first()).admin_permissions).toEqual(['users.view']);
    expect((await db('users').where({ id: b.user.id }).first()).admin_permissions).toEqual([]);
    expect((await get('/users', token((await db('users').where({ id: a.user.id }).first())))).status).toBe(200);
    expect((await get('/users', token((await db('users').where({ id: b.user.id }).first())))).status).toBe(403);
  });

  it('starts someone made admin through the Role menu with nothing, and clears the list when they stop being one', async () => {
    const owner = await makeOwner();
    const person = await makeAuthedUser({ role: 'buyer' });
    expect((await send('patch', `/users/${person.user.id}/role`, owner, { role: 'admin' })).status).toBe(200);
    expect((await db('users').where({ id: person.user.id }).first()).admin_permissions).toEqual([]);
    await send('patch', `/users/${person.user.id}/permissions`, owner, { permissions: ['money.view'] });
    expect((await send('patch', `/users/${person.user.id}/role`, owner, { role: 'buyer' })).status).toBe(200);
    expect((await db('users').where({ id: person.user.id }).first()).admin_permissions).toBeNull();
  });
});

describe('the owner', () => {
  it('can do everything without any list, and is told so', async () => {
    const owner = await makeOwner();
    expect((await get('/users', owner)).status).toBe(200);
    expect((await get('/access', owner)).body).toEqual({ is_owner: true, permissions: ALL_ADMIN_PERMISSIONS });
  });

  it('is nobody when OWNER_EMAIL is empty', async () => {
    const would = await adminWith([]);
    expect((await get('/access', would)).body.is_owner).toBe(false);
    expect((await get('/users', would)).status).toBe(403);
  });
});

describe('admin shortcuts outside the admin area', () => {
  const owner = async () => makeOwner();
  const listingBy = async agent => (await db('listings').insert({ slug: `perm-l-${Date.now()}-${Math.random()}`, title: 'Original', type: 'rent', county: 'Nairobi', town: 'CBD', price: 1000, agent_id: agent.user.id, status: 'live' }).returning('id'))[0].id;
  const edit = (id, who, body = { title: 'Changed by admin' }) => request(app).put(`/api/listings/${id}`).set(as(who.token)).send(body);

  it('lets an admin edit or remove someone’s listing only with listings.manage, and the owner always', async () => {
    const agent = await makeAuthedUser({ role: 'agent' });
    const id = await listingBy(agent);
    expect((await edit(id, await adminWith(['listings.view']))).status).toBe(403);
    expect((await edit(id, await adminWith([]))).status).toBe(403);
    expect((await db('listings').where({ id }).first()).title).toBe('Original');
    expect((await edit(id, await adminWith(['listings.manage']))).status).toBe(200);
    expect((await edit(id, await owner(), { title: 'Owner edit' })).status).toBe(200);
    expect((await edit(id, agent, { title: 'Agent edit' })).status).toBe(200);
    const view = await adminWith(['listings.view']);
    expect((await request(app).delete(`/api/listings/${id}`).set(as(view.token))).status).toBe(403);
    expect(await db('listings').where({ id }).first()).toBeTruthy();
  });

  it('lets only listings.manage change a listing’s status through the normal edit route', async () => {
    const agent = await makeAuthedUser({ role: 'agent' });
    const id = await listingBy(agent);
    await edit(id, await adminWith(['listings.view']), { status: 'rejected' });
    expect((await db('listings').where({ id }).first()).status).toBe('live');
    await edit(id, await adminWith(['listings.manage']), { status: 'rejected' });
    expect((await db('listings').where({ id }).first()).status).toBe('rejected');
  });

  it('lets an admin edit someone’s building only with listings.manage', async () => {
    const landlord = await makeAuthedUser({ role: 'landlord' });
    const [{ id }] = await db('properties').insert({ title: 'Original Court', county: 'Nairobi', town: 'CBD', agent_id: landlord.user.id, status: 'live' }).returning('id');
    const put = who => request(app).put(`/api/properties/${id}`).set(as(who.token)).send({ title: 'Changed' });
    expect((await put(await adminWith(['listings.view']))).status).toBe(403);
    expect((await put(await adminWith(['listings.manage']))).status).toBe(200);
  });

  it('lets an admin change a provider’s service only with services.manage', async () => {
    const provider = await makeAuthedUser({ role: 'provider' });
    const [{ id: providerId }] = await db('service_providers').insert({ user_id: provider.user.id, name: 'P', phone: '0712345678', skills: JSON.stringify(['plumbing']), location: 'Nakuru', verified: false }).returning('id');
    const [{ id: itemId }] = await db('provider_services').insert({ provider_id: providerId, name: 'Pipe repair', price: 1500, status: 'pending' }).returning('id');
    const put = who => request(app).put(`/api/services/market/providers/${providerId}/items/${itemId}`).set(as(who.token)).send({ name: 'Edited by admin' });
    expect((await put(await adminWith(['services.view', 'listings.manage']))).status).toBe(403);
    expect((await db('provider_services').where({ id: itemId }).first()).name).toBe('Pipe repair');
    expect((await put(await adminWith(['services.manage']))).status).toBe(200);
  });

  it('lets an admin read a service job with services.view, and change it only with money.disputes', async () => {
    const customer = await makeAuthedUser({ role: 'buyer' });
    const provider = await makeAuthedUser({ role: 'provider' });
    const [{ id: providerId }] = await db('service_providers').insert({ user_id: provider.user.id, name: 'P2', phone: '0712345679', skills: JSON.stringify(['plumbing']), location: 'Nakuru', verified: true }).returning('id');
    const [{ id }] = await db('service_bookings').insert({ reference: `SVC-PERM-${Date.now()}`, customer_id: customer.user.id, provider_id: providerId, service_category: 'plumbing', status: 'pending', payment_status: 'unpaid' }).returning('id');
    const read = who => request(app).get(`/api/services/market/bookings/${id}`).set(as(who.token));
    expect((await read(await adminWith(['listings.view']))).status).toBe(403);
    expect((await read(await adminWith(['services.view']))).status).toBe(200);
    const cancel = who => request(app).patch(`/api/services/market/bookings/${id}/status`).set(as(who.token)).send({ status: 'cancelled' });
    expect((await cancel(await adminWith(['services.manage']))).status).toBe(403);
    expect((await db('service_bookings').where({ id }).first()).status).toBe('pending');
    expect((await cancel(await adminWith(['money.disputes']))).status).not.toBe(403);
  });

  it('keeps other people’s maintenance requests and the market data to the owner', async () => {
    const landlord = await makeAuthedUser({ role: 'landlord' });
    const [{ id }] = await db('maintenance').insert({ landlord_id: landlord.user.id, tenant_id: landlord.user.id, title: 'Leak', description: 'Roof', status: 'open' }).returning('id');
    const patch = who => request(app).patch(`/api/maintenance/${id}`).set(as(who.token)).send({ status: 'in_progress' });
    expect((await patch(await adminWith(ALL_ADMIN_PERMISSIONS))).status).toBe(403);
    expect((await patch(await makeOwner())).status).not.toBe(403);
    const market = who => request(app).post('/api/crm/market').set(as(who.token)).send({ location: 'Kilimani', property_type: 'apartment', period: '2026-12' });
    expect((await market(await adminWith(ALL_ADMIN_PERMISSIONS))).status).toBe(403);
    expect((await market(await makeOwner())).status).not.toBe(403);
  });
});

describe('the ops board, live rooms and alerts', () => {
  it('lets only an admin with ops.use (or the owner) into the ops board, and keeps the script key working', async () => {
    const opsGet = who => request(app).get('/api/ops/zones').set(as(who.token));
    expect((await opsGet(await adminWith(['money.view']))).status).toBe(403);
    expect((await opsGet(await adminWith(['ops.use']))).status).toBe(200);
    expect((await opsGet(await makeOwner())).status).toBe(200);
    process.env.OPS_INGEST_SECRET = 'test-ops-secret';
    try {
      expect((await request(app).get('/api/ops/zones').set('X-Ops-Token', 'test-ops-secret')).status).toBe(200);
    } finally { delete process.env.OPS_INGEST_SECRET; }
  });

  it('lets an admin into the ops live room, or a job’s live room, only with the matching switch, checked fresh', async () => {
    const { userCanJoinOps, userCanJoinBooking } = await import('../server/sockets/index.js');
    const customer = await makeAuthedUser({ role: 'buyer' });
    const providerUser = await makeAuthedUser({ role: 'provider' });
    const [{ id: providerId }] = await db('service_providers').insert({ user_id: providerUser.user.id, name: 'P3', phone: '0712345670', skills: JSON.stringify(['plumbing']), location: 'Nakuru', verified: true }).returning('id');
    const [{ id: bookingId }] = await db('service_bookings').insert({ reference: `SVC-ROOM-${Date.now()}`, customer_id: customer.user.id, provider_id: providerId, service_category: 'plumbing', status: 'confirmed', payment_status: 'unpaid' }).returning('id');
    const none = await adminWith([]);
    const ops = await adminWith(['ops.use']);
    const services = await adminWith(['services.view']);
    const payload = u => ({ id: u.user.id, role: 'admin' });
    expect(await userCanJoinOps(payload(none))).toBe(false);
    expect(await userCanJoinOps(payload(ops))).toBe(true);
    expect(await userCanJoinBooking(payload(none), bookingId)).toBe(false);
    expect(await userCanJoinBooking(payload(ops), bookingId)).toBe(false);
    expect(await userCanJoinBooking(payload(services), bookingId)).toBe(true);
    // The people who belong in the room are unaffected.
    expect(await userCanJoinBooking({ id: customer.user.id, role: 'buyer' }, bookingId)).toBe(true);
    expect(await userCanJoinBooking({ id: providerUser.user.id, role: 'provider' }, bookingId)).toBe(true);
    // Taking the switch away works at once, even for a connection made earlier.
    await db('users').where({ id: services.user.id }).update({ admin_permissions: JSON.stringify([]) });
    expect(await userCanJoinBooking(payload(services), bookingId)).toBe(false);
    // Someone no longer an admin gets nothing, whatever their old token said.
    await db('users').where({ id: ops.user.id }).update({ role: 'buyer' });
    expect(await userCanJoinOps(payload(ops))).toBe(false);
  });

  it('tells only the admins who may open inspection requests about a new one', async () => {
    const owner = await makeOwner();
    const mayOpen = await adminWith(['listings.view']);
    const mayNot = await adminWith(['money.view']);
    const host = await makeAuthedUser({ role: 'host', name: 'Hosty' });
    const [{ id: listingId }] = await db('listings').insert({ slug: `perm-insp-${Date.now()}`, title: 'Lake Stay', type: 'stay', county: 'Nakuru', town: 'Naivasha', price: 5000, agent_id: host.user.id, status: 'live' }).returning('id');
    const res = await request(app).post('/api/stays/ext/host-dashboard/inspection-requests').set(as(host.token)).send({ listing_id: listingId, note: 'Please inspect' });
    expect(res.status).toBe(201);
    const told = async u => (await db('notifications').where({ user_id: u.user.id, type: 'inspection_request' })).length;
    expect(await told(mayOpen)).toBe(1);
    expect(await told(owner)).toBe(1);
    expect(await told(mayNot)).toBe(0);
  });
});

describe('no new "any admin may do this" shortcut', () => {
  const listJs = async dir => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const out = [];
    const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith('.js')) out.push(p); } };
    walk(dir);
    return out.map(p => ({ file: p.replace(/\\/g, '/'), text: fs.readFileSync(p, 'utf8') }));
  };
  const outsideAdmin = async () => (await listJs('server')).filter(f => !f.file.startsWith('server/routes/admin/') && !['server/owner.js', 'server/db.js', 'server/adminPolicy.js'].includes(f.file));

  it('treats "role is admin" as permission to do something only through can()', async () => {
    const offenders = [];
    for (const f of await outsideAdmin()) {
      f.text.split('\n').forEach((line, i) => {
        if (/role\s*[!=]==?\s*['"]admin['"]/.test(line) && !/can\(|accessFor\(/.test(line)) offenders.push(`${f.file}:${i + 1}`);
      });
    }
    expect(offenders).toEqual([]);
  });

  it('lets only these files open a whole route to every admin with requireRole(..., "admin")', async () => {
    // Each of these only lets an admin use an agent or landlord screen on their own data.
    const reviewed = ['crm.js', 'landlord-bank.js', 'landlord-mpesa.js', 'landlord.js', 'listings.js', 'meta.js', 'ops.js', 'properties.js', 'stays_ext.js', 'tenant-messages.js', 'whatsapp.js'];
    const found = (await outsideAdmin())
      .filter(f => f.text.split('\n').some(line => !line.trim().startsWith('//') && /requireRole\([^)]*['"]admin['"]/.test(line)))
      .map(f => f.file.split('/').pop()).sort();
    expect(found).toEqual(reviewed.sort());
  });
});

describe('taking a switch away', () => {
  it('removes someone from the ops and job live rooms at once, and leaves their other rooms', async () => {
    const { useSocketServer, dropAdminRooms } = await import('../server/sockets/index.js');
    const left = [];
    const socket = { rooms: new Set(['user:9', 'ops', 'booking:3']), leave: room => left.push(room) };
    useSocketServer({ in: name => ({ fetchSockets: async () => (name === 'user:9' ? [socket] : []) }) });
    try {
      await dropAdminRooms(9);
      expect(left.sort()).toEqual(['booking:3', 'ops']);
      await dropAdminRooms(10); // nobody connected: nothing happens, nothing breaks
      useSocketServer(null);
      await dropAdminRooms(9); // no server running yet (start-up): nothing happens
    } finally { useSocketServer(null); }
  });

  it('does it when the owner changes an admin’s permissions or role', async () => {
    const { useSocketServer } = await import('../server/sockets/index.js');
    const asked = [];
    useSocketServer({ in: name => ({ fetchSockets: async () => { asked.push(name); return []; } }) });
    try {
      const owner = await makeOwner();
      const helper = await adminWith(['ops.use']);
      await send('patch', `/users/${helper.user.id}/permissions`, owner, { permissions: [] });
      expect(asked).toContain(`user:${helper.user.id}`);
      asked.length = 0;
      await send('patch', `/users/${helper.user.id}/role`, owner, { role: 'buyer' });
      expect(asked).toContain(`user:${helper.user.id}`);
    } finally { useSocketServer(null); }
  });
});
