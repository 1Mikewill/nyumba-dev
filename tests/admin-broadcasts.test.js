// Admin messages to many users: who gets them, consent, no double sends, the
// daily email limit, and what happens when a channel is refused.
import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach, vi } from 'vitest';
vi.mock('../server/mailer.js', () => ({ sendMail: vi.fn(async () => ({ messageId: 'x' })), EmailSendError: class extends Error {} }));
import request from 'supertest';
import { app } from './helpers/app.js';
import { db, ensureTestSchema, truncateAll } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';
import { sendMail } from '../server/mailer.js';
import { setGraphFetch } from '../server/metaGraph.js';
import { sendQueuedBroadcasts, newsOffToken, broadcastEmail } from '../server/broadcasts.js';

beforeAll(ensureTestSchema);
let admin;
beforeEach(async () => {
  await truncateAll();
  sendMail.mockReset(); sendMail.mockResolvedValue({ messageId: 'x' });
  admin = await makeAuthedUser({ role: 'admin', name: 'Ada Admin' });
  process.env.OWNER_EMAIL = admin.user.email; // this admin is the owner, unless a test says otherwise
});
afterEach(() => {
  delete process.env.OWNER_EMAIL;
  for (const k of Object.keys(process.env)) if (k.startsWith('BROADCAST_')) delete process.env[k];
});
afterAll(() => db.destroy());

const API = '/api/admin/broadcasts';
const NOON = new Date('2026-12-28T09:00:00Z'), NIGHT = new Date('2026-12-28T23:00:00Z');
let key = 0;
const post = (path, body, who = admin) => request(app).post(API + path).set('Authorization', `Bearer ${who.token}`).send(body);
const message = (extra = {}) => ({ kind: 'notice', roles: ['buyer', 'agent'], channels: ['email'], title: 'Maintenance', body: 'OMARI is down on Sunday.', request_key: `key-for-test-${key += 1}-abcdef`, ...extra });
const person = async (fields = {}, role = 'buyer') => { const p = await makeAuthedUser({ role, name: fields.name, phone: fields.phone }); await db('users').where({ id: p.user.id }).update({ suspended: false, ...fields }); return p; };
const statuses = async () => (await db('admin_broadcast_deliveries').orderBy('id')).map(d => d.status);
const mailedTo = () => sendMail.mock.calls.map(c => c[0].to);

describe('who may send', () => {
  it('is admins only, on every route', async () => {
    const agent = await person({}, 'agent');
    for (const path of ['', '/count', '/test', '/1/stop']) expect((await post(path, message(), agent)).status).toBe(403);
    expect((await request(app).get(API)).status).toBe(401);
    expect(await db('admin_broadcasts')).toHaveLength(0);
  });
});

describe('only the owner may send to many people', () => {
  const rows = async () => ({ sent: await db('admin_broadcasts'), deliveries: await db('admin_broadcast_deliveries') });

  it('lets the owner send', async () => {
    await person();
    expect((await post('', message({ channels: ['app'] }))).status).toBe(201);
  });

  it('refuses another admin, and writes nothing', async () => {
    await person();
    const other = await makeAuthedUser({ role: 'admin', name: 'Other Admin' });
    const res = await post('', message({ channels: ['app'] }), other);
    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/Only the OMARI owner/);
    const { sent, deliveries } = await rows();
    expect(sent).toHaveLength(0);
    expect(deliveries).toHaveLength(0);
    expect(await db('admin_audit_log').where({ action: 'broadcast.send' })).toHaveLength(0);
  });

  it('refuses everyone, even the would-be owner, when OWNER_EMAIL is empty', async () => {
    delete process.env.OWNER_EMAIL;
    await person();
    expect((await post('', message({ channels: ['app'] }))).status).toBe(403);
    expect((await rows()).sent).toHaveLength(0);
  });

  it('refuses a send that is invalid before saying anything about the message, so nothing is learned', async () => {
    const other = await makeAuthedUser({ role: 'admin', name: 'Other Admin' });
    expect((await post('', { kind: 'bogus' }, other)).status).toBe(403);
  });

  it('lets another admin see history and counts, send themself a test, and stop a message', async () => {
    const a = await person(), b = await person();
    const other = await makeAuthedUser({ role: 'admin', name: 'Other Admin' });
    const sent = await post('', message({ channels: ['app'] }));
    expect(sent.status).toBe(201);
    const history = await request(app).get(API).set('Authorization', `Bearer ${other.token}`);
    expect(history.status).toBe(200);
    expect(history.body.is_owner).toBe(false);
    expect(history.body.broadcasts).toHaveLength(1);
    expect((await request(app).get(API).set('Authorization', `Bearer ${admin.token}`)).body.is_owner).toBe(true);
    expect((await post('/count', { kind: 'notice', roles: ['buyer'] }, other)).status).toBe(200);
    expect((await post('/test', { kind: 'notice', roles: ['buyer'], channels: ['app'], title: 'Test', body: 'Only me' }, other)).status).toBe(200);
    expect(await db('notifications').where({ user_id: other.user.id })).toHaveLength(1);
    expect(await db('notifications').whereIn('user_id', [a.user.id, b.user.id])).toHaveLength(0);
    expect((await post(`/${sent.body.id}/stop`, {}, other)).status).toBe(200);
  });
});

describe('who gets it', () => {
  it('sends a notice to every active user of the chosen kinds, once each', async () => {
    const a = await person(), b = await person({}, 'agent');
    await person({ suspended: true }); await person({}, 'landlord');
    const res = await post('', message({ channels: ['app', 'email'] }));
    expect(res.status).toBe(201);
    await sendQueuedBroadcasts({ now: NOON }); await sendQueuedBroadcasts({ now: NOON });
    expect(mailedTo().sort()).toEqual([a.user.email, b.user.email].sort());
    const notes = await db('notifications').orderBy('user_id');
    expect(notes.map(n => n.user_id)).toEqual([a.user.id, b.user.id]);
    expect(notes[0]).toMatchObject({ type: 'announcement', text: 'Maintenance\nOMARI is down on Sunday.' });
    expect((await db('admin_broadcasts').first()).status).toBe('done');
    expect(await db('admin_audit_log').where({ action: 'broadcast.send' }).first()).toMatchObject({ admin_id: admin.user.id, details: { people: { app: 2, email: 2 } } });
  });

  it('emails news only to people who agreed, with a way to stop it', async () => {
    await person();
    const yes = await person({ news_email: true });
    await post('', message({ kind: 'news' }));
    await sendQueuedBroadcasts({ now: NOON });
    expect(mailedTo()).toEqual([yes.user.email]);
    const mail = sendMail.mock.calls[0][0];
    expect(mail.headers['List-Unsubscribe']).toContain(newsOffToken(yes.user.id));
    expect(mail.text).toContain('Stop these emails');
  });

  it('checks again as it sends: someone who just opted out or was suspended is skipped', async () => {
    const a = await person({ news_email: true }), b = await person({ news_email: true });
    await post('', message({ kind: 'news' }));
    await db('users').where({ id: a.user.id }).update({ news_email: false });
    await db('users').where({ id: b.user.id }).update({ suspended: true });
    await sendQueuedBroadcasts({ now: NOON });
    expect(sendMail).not.toHaveBeenCalled();
    expect(await statuses()).toEqual(['skipped', 'skipped']);
  });

  it('counts people before sending, and refuses a message nobody would get', async () => {
    await person(); await person({ news_email: true });
    expect((await post('/count', { kind: 'news', roles: ['buyer'] })).body).toMatchObject({ app: 2, email: 1, whatsapp: 0 });
    expect((await post('', message({ kind: 'news', roles: ['host'] }))).body.error).toMatch(/Nobody/);
  });
});

describe('sending safely', () => {
  it('sends once when the same request arrives twice', async () => {
    await person();
    const same = message();
    const [one, two] = await Promise.all([post('', same), post('', same)]);
    expect(one.body.id).toBe(two.body.id);
    expect(await statuses()).toEqual(['pending']);
  });

  it('goes slowly and stops at the daily limit, then carries on the next day', async () => {
    process.env.BROADCAST_EMAILS_PER_DAY = '7';
    for (let i = 0; i < 9; i++) await person();
    await post('', message());
    for (const n of [5, 7, 7]) { await sendQueuedBroadcasts({ now: new Date() }); expect(sendMail).toHaveBeenCalledTimes(n); }
    await sendQueuedBroadcasts({ now: new Date(Date.now() + 25 * 3600000) });
    expect(sendMail).toHaveBeenCalledTimes(9);
  });

  it('rests the mailbox when the provider blocks it, and loses nobody', async () => {
    for (let i = 0; i < 3; i++) await person();
    await post('', message());
    sendMail.mockRejectedValueOnce(Object.assign(new Error('paused'), { code: 'email_sending_blocked', responseCode: 550 }));
    await sendQueuedBroadcasts({ now: NOON });
    expect(await statuses()).toEqual(['pending', 'pending', 'pending']);
    await sendQueuedBroadcasts({ now: new Date(NOON.getTime() + 3600000) });
    expect(sendMail).toHaveBeenCalledTimes(1);
    await sendQueuedBroadcasts({ now: new Date(NOON.getTime() + 7 * 3600000) });
    expect(await statuses()).toEqual(['sent', 'sent', 'sent']);
  });

  it('marks one refused address as failed and carries on', async () => {
    await person(); await person();
    await post('', message());
    sendMail.mockRejectedValueOnce(Object.assign(new Error('No such mailbox'), { responseCode: 550, code: 'email_rejected' }));
    await sendQueuedBroadcasts({ now: NOON });
    expect(await statuses()).toEqual(['failed', 'sent']);
  });

  it('holds news at night but not a notice', async () => {
    await person({ news_email: true });
    await post('', message({ kind: 'news' }));
    await sendQueuedBroadcasts({ now: NIGHT });
    expect(sendMail).not.toHaveBeenCalled();
    await post('', message());
    await sendQueuedBroadcasts({ now: NIGHT });
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it('can be stopped: nothing more goes out', async () => {
    for (let i = 0; i < 7; i++) await person();
    const { body } = await post('', message());
    await sendQueuedBroadcasts({ now: NOON });
    expect((await post(`/${body.id}/stop`)).body).toEqual({ not_sent: 2 });
    await sendQueuedBroadcasts({ now: NOON });
    expect(sendMail).toHaveBeenCalledTimes(5);
    expect((await post(`/${body.id}/stop`)).status).toBe(409);
  });

  it('does not resend one that was cut off by a restart', async () => {
    await person();
    await post('', message());
    await db('admin_broadcast_deliveries').update({ status: 'sending', updated_at: new Date(NOON.getTime() - 3600000) });
    await sendQueuedBroadcasts({ now: NOON });
    expect(sendMail).not.toHaveBeenCalled();
    expect(await statuses()).toEqual(['failed']);
  });

  it('refuses an incomplete message', async () => {
    for (const bad of [{ title: ' ' }, { body: '' }, { roles: [] }, { channels: ['sms'] }, { kind: 'x' }, { request_key: 'short' }, { title: 'x'.repeat(101) }]) {
      expect((await post('', message(bad))).status).toBe(400);
    }
  });

  it('sends a test to the admin alone', async () => {
    await person();
    expect((await post('/test', message({ channels: ['app', 'email'] }))).body.results).toEqual({ app: 'sent', email: 'sent' });
    expect(mailedTo()).toEqual([admin.user.email]);
    expect((await db('notifications')).map(n => n.user_id)).toEqual([admin.user.id]);
  });
});

describe('WhatsApp', () => {
  let restore;
  afterEach(() => restore?.());
  const setUp = () => Object.assign(process.env, { BROADCAST_WHATSAPP_PHONE_ID: '111', BROADCAST_WHATSAPP_TOKEN: 'tok', BROADCAST_WHATSAPP_TEMPLATE: 'omari_update' });

  it('is refused until it is set up', async () => {
    await person({ news_whatsapp: true });
    expect((await post('', message({ channels: ['whatsapp'] }))).body.error).toMatch(/isn’t set up/);
  });

  it('sends the approved template to people who agreed and have a Kenyan mobile', async () => {
    setUp();
    const calls = [];
    restore = setGraphFetch(async (url, init) => { calls.push([url, JSON.parse(init.body)]); return { ok: true, status: 200, json: async () => ({ messages: [{ id: 'w' }] }) }; });
    await person({ phone: '0712345678', news_whatsapp: true, name: 'Jane Wanjiku' });
    await person({ phone: '0712000000' });
    await person({ phone: '12', news_whatsapp: true });
    await post('', message({ channels: ['whatsapp'], body: 'Line one\nLine two' }));
    await sendQueuedBroadcasts({ now: NOON });
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toContain('/111/messages');
    expect(calls[0][1]).toMatchObject({ to: '254712345678', type: 'template', template: { name: 'omari_update' } });
    expect(calls[0][1].template.components[0].parameters.map(p => p.text)).toEqual(['Jane', 'Line one Line two']);
  });

  it('rests when Meta limits the number', async () => {
    setUp();
    restore = setGraphFetch(async () => ({ ok: false, status: 429, json: async () => ({ error: { message: 'limit', code: 130429 } }) }));
    await person({ phone: '0712345678', news_whatsapp: true });
    await post('', message({ channels: ['whatsapp'] }));
    await sendQueuedBroadcasts({ now: NOON });
    expect(await statuses()).toEqual(['pending']);
    expect((await db('admin_broadcasts').first()).whatsapp_paused_until).toBeTruthy();
  });
});

describe('choosing news', () => {
  it('is off until chosen, and saved from the account panel', async () => {
    const p = await person();
    const me = () => request(app).get('/api/auth/me').set('Authorization', `Bearer ${p.token}`);
    expect((await me()).body).toMatchObject({ news_email: false, news_whatsapp: false });
    await request(app).put('/api/auth/me').set('Authorization', `Bearer ${p.token}`).send({ news_email: true, role: 'admin' });
    expect((await me()).body).toMatchObject({ news_email: true, news_whatsapp: false, role: 'buyer' });
    expect((await db('users').where({ id: p.user.id }).first()).news_choice_at).toBeTruthy();
  });

  it('turns off from the email link only when the button is pressed', async () => {
    const p = await person({ news_email: true });
    const on = async () => (await db('users').where({ id: p.user.id }).first()).news_email;
    const url = '/api/news/off/' + newsOffToken(p.user.id);
    expect((await request(app).get(url)).status).toBe(200);
    expect(await on()).toBe(true);
    expect((await request(app).post(url)).status).toBe(200);
    expect(await on()).toBe(false);
  });

  it('refuses a made-up link, and the link is not a way to sign in', async () => {
    const p = await person({ news_email: true });
    expect((await request(app).post(`/api/news/off/${p.user.id}.nope`)).status).toBe(404);
    expect((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${newsOffToken(p.user.id)}`)).status).toBe(401);
  });

  it('escapes the message in the email and links addresses', () => {
    const { html } = broadcastEmail({ kind: 'notice', title: '<b>Hi', body: '<script>x</script> see https://omariplatform.co.ke.' }, { id: 1, name: 'Jane', email: 'j@x.co' });
    expect(html).not.toContain('<script>x');
    expect(html).toContain('<a href="https://omariplatform.co.ke"');
  });
});
