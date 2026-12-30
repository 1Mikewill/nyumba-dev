import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';
import { ALL_ADMIN_PERMISSIONS } from '../../shared/permissions.js';

// The provider, host and agent dashboards have a Messages section (the one
// OMARI inbox, borrowed from the public Messages page) with an unread count
// on the side menu, and the provider and admin dashboards have a
// notifications bell like the other dashboards (src/js/portal-inbox.js).

const PASSWORD = 'Omari9!Falcon2';

test.describe('messages and notifications in every dashboard', () => {
  let db;
  const users = [];
  const listings = [];
  test.beforeAll(() => { db = knex({ client: 'pg', connection: process.env.DATABASE_URL }); });
  test.afterAll(async () => {
    if (users.length) {
      await db('messages').whereIn('sender_id', users).orWhereIn('recipient_id', users).delete();
      await db('notifications').whereIn('user_id', users).delete();
      await db('service_providers').whereIn('user_id', users).delete();
    }
    if (listings.length) await db('listings').whereIn('id', listings).delete();
    if (users.length) await db('users').whereIn('id', users).delete();
    await db.destroy();
  });

  async function register(request, role, label) {
    const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
    const reg = await request.post('/api/auth/register', {
      data: { name: `${label} ${stamp}`, email: `dmn_${role || 'buyer'}_${stamp}@example.com`, password: PASSWORD, terms_accepted: true, phone: `07${stamp.slice(-8)}`, ...(role ? { role } : {}) },
    }).then(r => r.json());
    users.push(reg.user.id);
    return reg;
  }

  async function signIn(page, token, path) {
    await page.goto('/');
    await page.evaluate(t => localStorage.setItem('omari_token', t), token);
    await page.goto(path);
    await page.waitForFunction(() => !!window.currentUser);
  }

  async function unread(userId) {
    const row = await db('messages').where({ recipient_id: userId, read: false }).count('* as n').first();
    return Number(row.n);
  }

  test('a provider reads and answers a customer in Messages, and uses the bell', async ({ page, request }) => {
    test.setTimeout(60000);
    const provider = await register(request, 'provider', 'DMN Provider');
    const buyer = await register(request, null, 'DMN Buyer');
    const [{ id: providerId }] = await db('service_providers').insert({
      user_id: provider.user.id, name: 'DMN Plumbing', phone: '0700123456', skills: JSON.stringify(['plumbing']), verified: true,
    }).returning('id');
    await db('messages').insert({ sender_id: buyer.user.id, recipient_id: provider.user.id, provider_id: providerId, body: 'Can you fix a leaking tap on Saturday?', read: false });
    await db('notifications').insert({ user_id: provider.user.id, type: 'new_booking_received', text: 'DMN: a new booking request arrived', link: 'provider-dashboard', read: false });

    await signIn(page, provider.token, '/provider-dashboard');
    await expect(page.locator('#provider-portal')).toHaveClass(/open/);

    // Unread count on the side menu.
    await expect(page.locator('#pd-badge-msgs')).toHaveText('1');
    await page.locator('#pd-nav-messages').click();
    await expect(page.locator('#pd-messages')).toHaveClass(/active/);
    await expect(page.locator('#pd-msg-mount #msg-threads')).toContainText('Can you fix a leaking tap on Saturday?');
    await expect(page.locator('#pd-msg-mount #msg-chat')).toContainText('Can you fix a leaking tap on Saturday?');
    await expect.poll(() => unread(provider.user.id)).toBe(0);
    await expect(page.locator('#pd-badge-msgs')).toBeHidden();

    // Reply from the dashboard.
    await page.locator('#pd-msg-mount #msg-input').fill('Yes, Saturday at 10 works.');
    await page.locator('#pd-msg-mount #msg-send-btn').click();
    await expect(page.locator('#pd-msg-mount #msg-chat')).toContainText('Yes, Saturday at 10 works.');
    await expect.poll(async () => (await db('messages').where({ sender_id: provider.user.id, recipient_id: buyer.user.id }).first())?.body).toBe('Yes, Saturday at 10 works.');

    // Bell: unread dot and count, then marking it read.
    await expect(page.locator('#pd-notif-dot')).toBeVisible();
    await page.locator('#pd-notif-btn').click();
    await expect(page.locator('#pd-notif-list')).toContainText('DMN: a new booking request arrived');
    await expect(page.locator('#pd-notif-count')).toHaveText('1');
    await page.locator('#pd-notif-panel .notif-clear').click();
    await expect(page.locator('#pd-notif-count')).toHaveText('0');
    await expect(page.locator('#pd-notif-dot')).toBeHidden();
    await expect.poll(async () => (await db('notifications').where({ user_id: provider.user.id }).first()).read).toBe(true);

    // The public Messages page still has its inbox after the dashboard borrowed it.
    await page.evaluate(() => window.SP('messages'));
    await expect(page.locator('#messages #msg-body')).toBeVisible();
    await expect(page.locator('#messages #msg-threads')).toContainText('Yes, Saturday at 10 works.');
  });

  test('a host and an agent each get Messages with the unread count', async ({ page, request }) => {
    test.setTimeout(60000);
    const host = await register(request, 'host', 'DMN Host');
    const agent = await register(request, 'agent', 'DMN Agent');
    const guest = await register(request, null, 'DMN Guest');
    const stamp = Date.now();
    const [{ id: stayId }] = await db('listings').insert({
      title: `DMN Lakeside Stay ${stamp}`, type: 'stay', county: 'Nakuru', town: 'Nakuru', price: 5000, status: 'live', agent_id: host.user.id,
    }).returning('id');
    const [{ id: flatId }] = await db('listings').insert({
      title: `DMN Kilimani Flat ${stamp}`, type: 'rent', county: 'Nairobi', town: 'Kilimani', price: 60000, status: 'live', agent_id: agent.user.id,
    }).returning('id');
    listings.push(stayId, flatId);
    await db('messages').insert([
      { sender_id: guest.user.id, recipient_id: host.user.id, listing_id: stayId, body: 'Is the stay free over Christmas?', read: false },
      { sender_id: guest.user.id, recipient_id: agent.user.id, listing_id: flatId, body: 'Can I view the flat on Monday?', read: false },
    ]);

    await signIn(page, host.token, '/host-dashboard');
    await expect(page.locator('#host-dashboard')).toHaveClass(/act/, { timeout: 10000 });
    await expect(page.locator('#hd-badge-msgs')).toHaveText('1');
    await page.locator('#hd-nav-messages').click();
    await expect(page.locator('#hd-msg-mount #msg-threads')).toContainText(`DMN Lakeside Stay ${stamp}`);
    await expect(page.locator('#hd-msg-mount #msg-chat')).toContainText('Is the stay free over Christmas?');
    await expect.poll(() => unread(host.user.id)).toBe(0);
    await expect(page.locator('#hd-badge-msgs')).toBeHidden();

    await signIn(page, agent.token, '/agent-dashboard');
    await expect(page.locator('#agent-portal')).toHaveClass(/open/);
    await expect(page.locator('#agp-badge-msgs')).toHaveText('1');
    await page.locator('#agp-nav-messages').click();
    await expect(page.locator('#crm-panel-messages')).toBeVisible();
    await expect(page.locator('#agp-msg-mount #msg-chat')).toContainText('Can I view the flat on Monday?');
    await expect.poll(() => unread(agent.user.id)).toBe(0);
    await expect(page.locator('#agp-badge-msgs')).toBeHidden();
  });

  test('an admin has a notifications bell, and opening one goes where it points', async ({ page, request }) => {
    test.setTimeout(60000);
    const admin = await register(request, null, 'DMN Admin');
    await db('users').where({ id: admin.user.id }).update({ role: 'admin', admin_permissions: JSON.stringify(ALL_ADMIN_PERMISSIONS) });
    const { token } = await request.post('/api/auth/login', { data: { email: admin.user.email, password: PASSWORD } }).then(r => r.json());
    await db('notifications').insert({ user_id: admin.user.id, type: 'property_request', text: 'DMN: a host asked for an inspection', link: 'admin-dashboard', read: false });

    await signIn(page, token, '/admin-dashboard');
    await expect(page.locator('#admin-portal')).toHaveClass(/open/);
    await expect(page.locator('#ad-notif-dot')).toBeVisible();
    await page.locator('#ad-notif-btn').click();
    await expect(page.locator('#ad-notif-list')).toContainText('DMN: a host asked for an inspection');
    await page.locator('#ad-notif-list .notif-item').first().click();
    await expect(page.locator('#ad-notif-panel')).not.toHaveClass(/open/);
    await expect(page.locator('#ad-notif-dot')).toBeHidden();
    await expect.poll(async () => (await db('notifications').where({ user_id: admin.user.id }).first()).read).toBe(true);
  });

  test('a bell that can\'t load says so instead of showing nothing', async ({ page, request }) => {
    const provider = await register(request, 'provider', 'DMN Provider Two');
    await db('service_providers').insert({ user_id: provider.user.id, name: 'DMN Two', phone: '0700123457', skills: JSON.stringify(['cleaning']) });
    await signIn(page, provider.token, '/provider-dashboard');
    await page.route('**/api/notifications', route => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"down"}' }));
    await page.locator('#pd-notif-btn').click();
    await expect(page.locator('#pd-notif-list [role="alert"]')).toContainText('Couldn’t load your notifications');
  });
});
