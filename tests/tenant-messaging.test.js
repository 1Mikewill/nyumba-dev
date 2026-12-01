import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import request from 'supertest';

// No real SMTP call ever fires: these tests are about who gets what, on
// which channel, and what gets recorded -- not a mail provider.
vi.mock('../server/mailer.js', () => ({
  sendMail: vi.fn(async () => ({ messageId: 'test' })),
}));

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');
const { sendMail } = await import('../server/mailer.js');
const {
  sendAutomaticRentReminders, rentReminderText, autoReminderDue, manualCooldownUntil,
  nairobiDate, dateOnly, cleanTenantEmail, AUTO_REMINDER_MAX_PER_CHARGE,
} = await import('../server/tenantMessaging.js');

// Landlord -> tenant messages and rent reminders (server/tenantMessaging.js,
// server/routes/tenant-messages.js). What matters here: a message only claims
// a channel it actually used, nobody but the owning landlord can reach a
// tenant, in-app delivery only goes to an account that proved it owns the
// tenant's email, reminders quote what's really still owed, and the cooldown
// and automatic-reminder limits hold.

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => {
  await truncateAll();
  sendMail.mockReset();
  sendMail.mockImplementation(async () => ({ messageId: 'test' }));
});

let seq = 0;
async function makeLandlord(name = 'Grace Wanjiku') {
  const { user, token } = await makeAuthedUser({ role: 'landlord', name });
  return { landlord: user, token };
}

async function makeListing(ownerId, overrides = {}) {
  seq += 1;
  const [{ id }] = await db('listings').insert({
    slug: `tm-listing-${Date.now()}-${seq}`, title: overrides.title || `Kilimani Heights ${seq}`, type: 'rent',
    county: 'Nairobi', town: 'Kilimani', price: 25000, agent_id: ownerId, status: 'live',
  }).returning('id');
  return id;
}

async function makeTenant(landlordId, listingId, overrides = {}) {
  seq += 1;
  const [{ id }] = await db('tenants').insert({
    landlord_id: landlordId, listing_id: listingId, name: `Jane Tenant${seq}`, phone: '0712345678',
    email: `tenant${seq}@example.com`, unit_label: '3A', monthly_rent: 25000, status: 'active', ...overrides,
  }).returning('id');
  return db('tenants').where({ id }).first();
}

async function makeCharge(landlordId, tenantId, overrides = {}) {
  const [{ id }] = await db('rent_payments').insert({
    tenant_id: tenantId, landlord_id: landlordId, amount: 25000, status: 'pending',
    period: '2026-07', due_date: '2026-07-01', ...overrides,
  }).returning('id');
  await db('rent_payments').where({ id }).update({ payment_reference: `RP${id.toString(36).toUpperCase()}` });
  return db('rent_payments').where({ id }).first();
}

const auth = token => ({ Authorization: `Bearer ${token}` });

describe('GET /api/landlord/rent overdue status', () => {
  it('marks a pending charge whose due date has passed as overdue', async () => {
    const { landlord, token } = await makeLandlord();
    const listingId = await makeListing(landlord.id);
    const tenant = await makeTenant(landlord.id, listingId);
    await makeCharge(landlord.id, tenant.id, { period: '2026-01', due_date: '2026-01-01' });
    await makeCharge(landlord.id, tenant.id, { period: '2099-01', due_date: '2099-01-01' });

    const res = await request(app).get('/api/landlord/rent').set(auth(token));
    expect(res.status).toBe(200);
    const byPeriod = Object.fromEntries(res.body.map(row => [row.period, row.display_status]));
    expect(byPeriod['2026-01']).toBe('overdue');
    expect(byPeriod['2099-01']).toBe('pending');
  });
});

describe('tenant email on the tenant record', () => {
  it('stores a normalized email and rejects a malformed one', async () => {
    const { landlord, token } = await makeLandlord();
    const listingId = await makeListing(landlord.id);
    const ok = await request(app).post('/api/landlord/tenants').set(auth(token))
      .send({ listing_id: listingId, name: 'Jane', phone: '0712345678', monthly_rent: 25000, email: '  Jane@Example.COM ' });
    expect(ok.status).toBe(201);
    expect((await db('tenants').where({ id: ok.body.id }).first()).email).toBe('jane@example.com');

    const bad = await request(app).post('/api/landlord/tenants').set(auth(token))
      .send({ listing_id: listingId, name: 'Jo', phone: '0712345679', monthly_rent: 25000, email: 'not-an-email' });
    expect(bad.status).toBe(400);

    const blank = await request(app).put(`/api/landlord/tenants/${ok.body.id}`).set(auth(token)).send({ email: '' });
    expect(blank.status).toBe(200);
    expect((await db('tenants').where({ id: ok.body.id }).first()).email).toBeNull();

    const badUpdate = await request(app).put(`/api/landlord/tenants/${ok.body.id}`).set(auth(token)).send({ email: 'nope@' });
    expect(badUpdate.status).toBe(400);
  });

  it('pure helper treats blank as no email', () => {
    expect(cleanTenantEmail('')).toEqual({ ok: true, email: null });
    expect(cleanTenantEmail(undefined)).toEqual({ ok: true, email: null });
    expect(cleanTenantEmail('a@b.co')).toEqual({ ok: true, email: 'a@b.co' });
    expect(cleanTenantEmail(42).ok).toBe(false);
  });
});

describe('POST /api/landlord/tenant-messages (one tenant)', () => {
  it('emails the tenant from OMARI with the landlord as Reply-To and records the channel', async () => {
    const { landlord, token } = await makeLandlord();
    const listingId = await makeListing(landlord.id, { title: 'Riverside Court' });
    const tenant = await makeTenant(landlord.id, listingId);

    const res = await request(app).post('/api/landlord/tenant-messages').set(auth(token))
      .send({ tenant_id: tenant.id, body: 'The water will be off on Saturday morning.' });
    expect(res.status).toBe(201);
    expect(res.body.message.channels).toEqual({ email: 'sent' });
    expect(res.body.message.kind).toBe('message');

    expect(sendMail).toHaveBeenCalledTimes(1);
    const mail = sendMail.mock.calls[0][0];
    expect(mail.to).toBe(tenant.email);
    expect(mail.replyTo).toBe(landlord.email);
    expect(mail.subject).toContain('Riverside Court (3A)');
    expect(mail.text).toContain('The water will be off on Saturday morning.');
    expect(mail.html).toContain('Reply to this email to reach');

    const activity = await db('landlord_activity').where({ landlord_id: landlord.id, type: 'tenant_message_sent' });
    expect(activity).toHaveLength(1);
  });

  it('records "logged" when no real email is configured, never "sent"', async () => {
    sendMail.mockImplementation(async () => ({ devMode: true }));
    const { landlord, token } = await makeLandlord();
    const tenant = await makeTenant(landlord.id, await makeListing(landlord.id));
    const res = await request(app).post('/api/landlord/tenant-messages').set(auth(token))
      .send({ tenant_id: tenant.id, body: 'Hello' });
    expect(res.status).toBe(201);
    expect(res.body.message.channels).toEqual({ email: 'logged' });
  });

  it('records "failed" when the email throws, instead of failing the request', async () => {
    sendMail.mockImplementation(async () => { throw new Error('SMTP down'); });
    const { landlord, token } = await makeLandlord();
    const tenant = await makeTenant(landlord.id, await makeListing(landlord.id));
    const res = await request(app).post('/api/landlord/tenant-messages').set(auth(token))
      .send({ tenant_id: tenant.id, body: 'Hello' });
    expect(res.status).toBe(201);
    expect(res.body.message.channels).toEqual({ email: 'failed' });
  });

  it('refuses an automatic send to a tenant with no email or account, pointing to WhatsApp/SMS', async () => {
    const { landlord, token } = await makeLandlord();
    const tenant = await makeTenant(landlord.id, await makeListing(landlord.id), { email: null });
    const res = await request(app).post('/api/landlord/tenant-messages').set(auth(token))
      .send({ tenant_id: tenant.id, body: 'Hello' });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('no_channel');
    expect(res.body.error).toMatch(/WhatsApp or SMS/);
    expect(sendMail).not.toHaveBeenCalled();
    expect(await db('tenant_messages').count('id as n').first()).toEqual({ n: '0' });
  });

  it('records a WhatsApp or SMS send without emailing anyone', async () => {
    const { landlord, token } = await makeLandlord();
    const tenant = await makeTenant(landlord.id, await makeListing(landlord.id), { email: null });
    for (const channel of ['whatsapp', 'sms']) {
      const res = await request(app).post('/api/landlord/tenant-messages').set(auth(token))
        .send({ tenant_id: tenant.id, body: 'Hi from my phone', channel });
      expect(res.status).toBe(201);
      expect(res.body.message.channels).toEqual({ [channel]: 'opened' });
    }
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('can add WhatsApp to an existing message, only for the landlord who sent it', async () => {
    const { landlord, token } = await makeLandlord();
    const other = await makeLandlord('Other Landlord');
    const tenant = await makeTenant(landlord.id, await makeListing(landlord.id));
    const sent = await request(app).post('/api/landlord/tenant-messages').set(auth(token))
      .send({ tenant_id: tenant.id, body: 'Hello' });
    const id = sent.body.message.tm_id;

    const foreign = await request(app).post(`/api/landlord/tenant-messages/${id}/channels`).set(auth(other.token)).send({ channel: 'whatsapp' });
    expect(foreign.status).toBe(404);
    const invalid = await request(app).post(`/api/landlord/tenant-messages/${id}/channels`).set(auth(token)).send({ channel: 'email' });
    expect(invalid.status).toBe(400);
    const ok = await request(app).post(`/api/landlord/tenant-messages/${id}/channels`).set(auth(token)).send({ channel: 'whatsapp' });
    expect(ok.status).toBe(200);
    expect(ok.body.message.channels).toEqual({ email: 'sent', whatsapp: 'opened' });
  });

  it('validates the body, and never lets one landlord message another\'s tenant or an ended tenancy', async () => {
    const { landlord, token } = await makeLandlord();
    const other = await makeLandlord('Other Landlord');
    const tenant = await makeTenant(landlord.id, await makeListing(landlord.id));
    const ended = await makeTenant(landlord.id, await makeListing(landlord.id), { status: 'ended' });

    expect((await request(app).post('/api/landlord/tenant-messages').set(auth(token)).send({ tenant_id: tenant.id, body: '   ' })).status).toBe(400);
    expect((await request(app).post('/api/landlord/tenant-messages').set(auth(token)).send({ tenant_id: tenant.id, body: 'x'.repeat(2001) })).status).toBe(400);
    expect((await request(app).post('/api/landlord/tenant-messages').set(auth(token)).send({ tenant_id: tenant.id, body: 'Hi', channel: 'pigeon' })).status).toBe(400);
    expect((await request(app).post('/api/landlord/tenant-messages').set(auth(other.token)).send({ tenant_id: tenant.id, body: 'Hi' })).status).toBe(404);
    expect((await request(app).post('/api/landlord/tenant-messages').set(auth(token)).send({ tenant_id: ended.id, body: 'Hi' })).status).toBe(409);

    const buyer = await makeAuthedUser({ role: 'buyer' });
    expect((await request(app).get('/api/landlord/tenant-messages').set(auth(buyer.token))).status).toBe(403);
    expect((await request(app).get('/api/landlord/tenant-messages')).status).toBe(401);
    expect(sendMail).not.toHaveBeenCalled();
  });
});

describe('in-app delivery to a linked OMARI account', () => {
  it('delivers into a Google-verified account with the tenant\'s email, and the reply shows in the tenant thread', async () => {
    const { landlord, token } = await makeLandlord();
    const listingId = await makeListing(landlord.id);
    const tenantUser = await makeAuthedUser({ role: 'buyer', email: 'jane.linked@example.com', name: 'Jane Linked' });
    await db('users').where({ id: tenantUser.user.id }).update({ provider: 'google' });
    const tenant = await makeTenant(landlord.id, listingId, { email: 'Jane.Linked@example.com' });

    const res = await request(app).post('/api/landlord/tenant-messages').set(auth(token))
      .send({ tenant_id: tenant.id, body: 'Your new key is ready at the office.' });
    expect(res.status).toBe(201);
    expect(res.body.message.channels).toEqual({ email: 'sent', app: 'delivered' });

    const inbox = await request(app).get('/api/messages').set(auth(tenantUser.token));
    expect(inbox.body).toHaveLength(1);
    expect(inbox.body[0].body).toBe('Your new key is ready at the office.');
    expect(inbox.body[0].listing_id).toBe(listingId);

    // The tenant replies from their own inbox -- the existing thread lets
    // them, even though they never started a conversation themselves.
    const reply = await request(app).post('/api/messages').set(auth(tenantUser.token))
      .send({ recipient_id: landlord.id, listing_id: listingId, body: 'Thanks, I will pick it up today.' });
    expect(reply.status).toBe(201);

    const thread = await request(app).get('/api/landlord/tenant-messages').set(auth(token));
    expect(thread.status).toBe(200);
    const mine = thread.body.messages.filter(m => m.tenant_id === tenant.id);
    expect(mine.map(m => [m.direction, m.body])).toEqual([
      ['out', 'Your new key is ready at the office.'],
      ['in', 'Thanks, I will pick it up today.'],
    ]);
    expect(mine[1].read).toBe(false);
    expect(thread.body.contacts.find(c => c.tenant_id === tenant.id)).toEqual({ tenant_id: tenant.id, has_email: true, app_linked: true });
    expect(thread.body.links).toEqual([{ tenant_id: tenant.id, user_id: tenantUser.user.id, listing_id: listingId }]);
  });

  it('never delivers in-app to an email/password account that merely claims the tenant\'s email', async () => {
    const { landlord, token } = await makeLandlord();
    const listingId = await makeListing(landlord.id);
    const claimant = await makeAuthedUser({ role: 'buyer', email: 'claimed@example.com' });
    const tenant = await makeTenant(landlord.id, listingId, { email: 'claimed@example.com' });

    const res = await request(app).post('/api/landlord/tenant-messages').set(auth(token))
      .send({ tenant_id: tenant.id, body: 'Private: your balance is KES 25,000.' });
    expect(res.status).toBe(201);
    expect(res.body.message.channels).toEqual({ email: 'sent' });
    const inbox = await request(app).get('/api/messages').set(auth(claimant.token));
    expect(inbox.body).toHaveLength(0);
  });
});

describe('POST /api/landlord/tenant-messages (several tenants)', () => {
  it('emails every reachable current tenant and lists the ones OMARI cannot reach', async () => {
    const { landlord, token } = await makeLandlord();
    const listingA = await makeListing(landlord.id);
    const listingB = await makeListing(landlord.id);
    await makeTenant(landlord.id, listingA);
    await makeTenant(landlord.id, listingB);
    const noEmail = await makeTenant(landlord.id, listingB, { email: null, name: 'Peter NoEmail' });
    await makeTenant(landlord.id, listingA, { status: 'ended' });
    await makeTenant(landlord.id, listingA, { status: 'notice' });

    const res = await request(app).post('/api/landlord/tenant-messages').set(auth(token))
      .send({ scope: 'all', body: 'The lift will be serviced on Monday.' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ reached: 3, sent: 3, logged: 0, failed: 0, app: 0 });
    expect(res.body.unreachable).toEqual([{ tenant_id: noEmail.id, name: 'Peter NoEmail', phone: '0712345678' }]);
    expect(sendMail).toHaveBeenCalledTimes(3);
    const rows = await db('tenant_messages').where({ landlord_id: landlord.id });
    expect(rows.every(row => row.audience === 'all')).toBe(true);
  });

  it('scopes to one owned listing and refuses someone else\'s', async () => {
    const { landlord, token } = await makeLandlord();
    const other = await makeLandlord('Other Landlord');
    const listingA = await makeListing(landlord.id);
    const listingB = await makeListing(landlord.id);
    const foreignListing = await makeListing(other.landlord.id);
    await makeTenant(landlord.id, listingA);
    await makeTenant(landlord.id, listingB);

    const res = await request(app).post('/api/landlord/tenant-messages').set(auth(token))
      .send({ scope: 'listing', listing_id: listingA, body: 'Notice for block A' });
    expect(res.status).toBe(201);
    expect(res.body.reached).toBe(1);

    const foreign = await request(app).post('/api/landlord/tenant-messages').set(auth(token))
      .send({ scope: 'listing', listing_id: foreignListing, body: 'Hi' });
    expect(foreign.status).toBe(403);
    const manual = await request(app).post('/api/landlord/tenant-messages').set(auth(token))
      .send({ scope: 'all', body: 'Hi', channel: 'whatsapp' });
    expect(manual.status).toBe(400);
  });
});

describe('rent reminders', () => {
  it('previews the real remaining balance, with Paybill account numbers only for a registered Paybill', async () => {
    const { landlord, token } = await makeLandlord('Grace Wanjiku');
    const listingId = await makeListing(landlord.id, { title: 'Riverside Court' });
    const tenant = await makeTenant(landlord.id, listingId, { name: 'Jane Achieng' });
    const june = await makeCharge(landlord.id, tenant.id, { period: '2026-06', due_date: '2026-06-01' });
    await makeCharge(landlord.id, tenant.id, { period: '2026-05', due_date: '2026-05-01', status: 'paid' });

    let res = await request(app).get(`/api/landlord/tenant-messages/reminders/preview?tenant_id=${tenant.id}`).set(auth(token));
    expect(res.status).toBe(200);
    expect(res.body.amount_due).toBe(25000);
    expect(res.body.paybill).toBeNull();
    expect(res.body.text).toContain('Hi Jane, this is a rent reminder from Grace Wanjiku for Riverside Court (3A).');
    expect(res.body.text).toContain('- June 2026: KES 25,000, overdue since 1 Jun 2026');
    expect(res.body.text).not.toContain('Paybill');
    expect(res.body.text).not.toContain('May 2026');

    await db('landlord_mpesa_accounts').insert({
      landlord_id: landlord.id, shortcode: '654321', encrypted_consumer_key: 'x', encrypted_consumer_secret: 'y',
      registration_status: 'registered',
    });
    res = await request(app).get(`/api/landlord/tenant-messages/reminders/preview?tenant_id=${tenant.id}`).set(auth(token));
    expect(res.body.paybill).toBe('654321');
    expect(res.body.text).toContain(`account no. ${june.payment_reference}`);
    expect(res.body.text).toContain('Paybill 654321');
  });

  it('leaves a Paybill out of the reminder while its registration has not succeeded', async () => {
    const { landlord, token } = await makeLandlord();
    const tenant = await makeTenant(landlord.id, await makeListing(landlord.id));
    await makeCharge(landlord.id, tenant.id);
    await db('landlord_mpesa_accounts').insert({
      landlord_id: landlord.id, shortcode: '111111', encrypted_consumer_key: 'x', encrypted_consumer_secret: 'y',
      registration_status: 'failed',
    });
    const res = await request(app).get(`/api/landlord/tenant-messages/reminders/preview?tenant_id=${tenant.id}`).set(auth(token));
    expect(res.body.paybill).toBeNull();
    expect(res.body.text).not.toContain('111111');
  });

  it('reminds for what is left after a partial Paybill allocation', async () => {
    const { landlord, token } = await makeLandlord();
    const tenant = await makeTenant(landlord.id, await makeListing(landlord.id));
    const charge = await makeCharge(landlord.id, tenant.id);
    const [{ id: receiptId }] = await db('landlord_mpesa_receipts').insert({
      landlord_id: landlord.id, shortcode: '654321', receipt_number: 'QWE123', amount: 10000,
    }).returning('id');
    await db('landlord_receipt_allocations').insert({
      receipt_id: receiptId, rent_payment_id: charge.id, landlord_id: landlord.id, amount: 10000, allocation_type: 'manual',
    });
    const res = await request(app).get(`/api/landlord/tenant-messages/reminders/preview?tenant_id=${tenant.id}`).set(auth(token));
    expect(res.body.amount_due).toBe(15000);
    expect(res.body.text).toContain('KES 15,000');
  });

  it('refuses a reminder when nothing is owed', async () => {
    const { landlord, token } = await makeLandlord();
    const tenant = await makeTenant(landlord.id, await makeListing(landlord.id));
    await makeCharge(landlord.id, tenant.id, { status: 'paid' });
    const res = await request(app).post('/api/landlord/tenant-messages/reminders').set(auth(token)).send({ tenant_id: tenant.id });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('nothing_due');
  });

  it('sends one reminder per 24 hours by email, but still allows WhatsApp during the cooldown', async () => {
    const { landlord, token } = await makeLandlord();
    const tenant = await makeTenant(landlord.id, await makeListing(landlord.id));
    const charge = await makeCharge(landlord.id, tenant.id);

    const first = await request(app).post('/api/landlord/tenant-messages/reminders').set(auth(token)).send({ tenant_id: tenant.id });
    expect(first.status).toBe(201);
    expect(first.body.message.kind).toBe('rent_reminder');
    expect(first.body.message.amount_due).toBe(25000);
    expect(first.body.message.rent_payment_ids).toEqual([charge.id]);
    expect(sendMail.mock.calls[0][0].subject).toMatch(/^Rent reminder: KES 25,000 for /);

    const second = await request(app).post('/api/landlord/tenant-messages/reminders').set(auth(token)).send({ tenant_id: tenant.id });
    expect(second.status).toBe(429);
    expect(second.body.code).toBe('cooldown');
    expect(new Date(second.body.cooldown_until).getTime()).toBeGreaterThan(Date.now());

    const whatsapp = await request(app).post('/api/landlord/tenant-messages/reminders').set(auth(token))
      .send({ tenant_id: tenant.id, channel: 'whatsapp', body: 'Hi Jane, rent reminder (edited).' });
    expect(whatsapp.status).toBe(201);
    expect(whatsapp.body.message.channels).toEqual({ whatsapp: 'opened' });
    expect(whatsapp.body.message.body).toBe('Hi Jane, rent reminder (edited).');
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it('does not start a cooldown when the email only got logged', async () => {
    sendMail.mockImplementation(async () => ({ devMode: true }));
    const { landlord, token } = await makeLandlord();
    const tenant = await makeTenant(landlord.id, await makeListing(landlord.id));
    await makeCharge(landlord.id, tenant.id);
    const first = await request(app).post('/api/landlord/tenant-messages/reminders').set(auth(token)).send({ tenant_id: tenant.id });
    expect(first.body.message.channels).toEqual({ email: 'logged' });
    const second = await request(app).post('/api/landlord/tenant-messages/reminders').set(auth(token)).send({ tenant_id: tenant.id });
    expect(second.status).toBe(201);
  });

  it('bulk-reminds tenants with rent due, skipping the recently reminded, future-only and unreachable', async () => {
    const { landlord, token } = await makeLandlord();
    const listingId = await makeListing(landlord.id);
    const due = await makeTenant(landlord.id, listingId);
    const recent = await makeTenant(landlord.id, listingId);
    const futureOnly = await makeTenant(landlord.id, listingId);
    const unreachable = await makeTenant(landlord.id, listingId, { email: null, name: 'Peter NoEmail' });
    const paid = await makeTenant(landlord.id, listingId);
    await makeCharge(landlord.id, due.id);
    await makeCharge(landlord.id, recent.id);
    await makeCharge(landlord.id, futureOnly.id, { period: '2099-01', due_date: '2099-01-01' });
    await makeCharge(landlord.id, unreachable.id);
    await makeCharge(landlord.id, paid.id, { status: 'paid' });
    await request(app).post('/api/landlord/tenant-messages/reminders').set(auth(token)).send({ tenant_id: recent.id });
    sendMail.mockClear();

    const res = await request(app).post('/api/landlord/tenant-messages/reminders/bulk').set(auth(token)).send({});
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ reminded: 1, sent: 1, skipped_recent: 1, remaining: 0 });
    expect(res.body.unreachable).toEqual([{ tenant_id: unreachable.id, name: 'Peter NoEmail', phone: '0712345678' }]);
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(sendMail.mock.calls[0][0].to).toBe(due.email);
  });

  it('pure text helper lists every unpaid month with its state', () => {
    const text = rentReminderText({
      tenantName: 'Jane Achieng', landlordName: 'Grace', property: 'Riverside Court (3A)',
      charges: [
        { period: '2026-06', due_date: '2026-06-01', remaining_balance: 25000, payment_reference: 'RP1' },
        { period: '2026-07', due_date: '2026-07-01', remaining_balance: 25000, payment_reference: 'RP2' },
        { period: '2026-08', due_date: '2026-08-01', remaining_balance: 25000, payment_reference: 'RP3' },
      ],
      paybillShortcode: '654321',
      today: '2026-07-01',
    });
    expect(text).toContain('Balance: KES 75,000');
    expect(text).toContain('- June 2026: KES 25,000, overdue since 1 Jun 2026, account no. RP1');
    expect(text).toContain('- July 2026: KES 25,000, due today, account no. RP2');
    expect(text).toContain('- August 2026: KES 25,000, due 1 Aug 2026, account no. RP3');
  });

  it('reads Kenyan dates, not the server\'s', () => {
    // 22:30 UTC on 30 June is already 1 July in Nairobi.
    expect(nairobiDate(new Date('2026-06-30T22:30:00Z'))).toBe('2026-07-01');
    expect(dateOnly(new Date(2026, 6, 1))).toBe('2026-07-01');
    expect(dateOnly('2026-07-01T00:00:00.000Z')).toBe('2026-07-01');
  });
});

describe('cooldown and automatic-reminder rules', () => {
  const now = new Date('2026-07-10T09:00:00Z');
  const hoursAgo = h => new Date(now.getTime() - h * 3600 * 1000).toISOString();

  it('manual cooldown counts only reminders that reached the tenant', () => {
    expect(manualCooldownUntil([{ channels: { email: 'sent' }, created_at: hoursAgo(2) }], now)).not.toBeNull();
    expect(manualCooldownUntil([{ channels: { email: 'logged' }, created_at: hoursAgo(2) }], now)).toBeNull();
    expect(manualCooldownUntil([{ channels: { whatsapp: 'opened' }, created_at: hoursAgo(2) }], now)).toBeNull();
    expect(manualCooldownUntil([{ channels: { app: 'delivered' }, created_at: hoursAgo(25) }], now)).toBeNull();
  });

  it('automatic reminders wait the interval and stop at the per-charge cap', () => {
    expect(autoReminderDue([], [1], now)).toBe(true);
    expect(autoReminderDue([], [], now)).toBe(false);
    expect(autoReminderDue([{ trigger: 'auto', channels: { email: 'failed' }, rent_payment_ids: [1], created_at: hoursAgo(24) }], [1], now)).toBe(false);
    expect(autoReminderDue([{ trigger: 'manual', channels: { email: 'sent' }, rent_payment_ids: [1], created_at: hoursAgo(24) }], [1], now)).toBe(false);
    const capped = Array.from({ length: AUTO_REMINDER_MAX_PER_CHARGE }, (_, i) => ({
      trigger: 'auto', channels: { email: 'sent' }, rent_payment_ids: [1], created_at: hoursAgo(24 * 4 * (i + 1)),
    }));
    expect(autoReminderDue(capped, [1], now)).toBe(false);
    // A newly due charge gets its own allowance.
    expect(autoReminderDue(capped, [1, 2], now)).toBe(true);
  });
});

describe('automatic rent reminders (hourly sweep)', () => {
  // 09:00 Nairobi time on 10 July 2026.
  const morning = new Date('2026-07-10T06:00:00Z');

  async function landlordWithDueRent({ autoRemind = true } = {}) {
    const { landlord, token } = await makeLandlord();
    const tenant = await makeTenant(landlord.id, await makeListing(landlord.id));
    await makeCharge(landlord.id, tenant.id);
    if (autoRemind) await request(app).put('/api/landlord/tenant-messages/settings').set(auth(token)).send({ auto_remind: true });
    return { landlord, token, tenant };
  }

  it('only reminds tenants of landlords who turned it on', async () => {
    const on = await landlordWithDueRent();
    await landlordWithDueRent({ autoRemind: false });
    const result = await sendAutomaticRentReminders({ now: morning });
    expect(result.reminded).toBe(1);
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(sendMail.mock.calls[0][0].to).toBe(on.tenant.email);
    const row = await db('tenant_messages').first();
    expect(row.trigger).toBe('auto');
    expect(row.kind).toBe('rent_reminder');
    expect(await db('landlord_activity').where({ landlord_id: on.landlord.id, type: 'rent_reminders_auto' })).toHaveLength(1);
  });

  it('stays quiet at night, waits between reminders, and stops after the cap', async () => {
    await landlordWithDueRent();
    // 09:00 Nairobi time today. Reminder history is read by its stored
    // created_at, so each step backdates it the way real elapsed time would.
    const nineAm = new Date();
    nineAm.setUTCHours(6, 0, 0, 0);
    const daysBefore = days => new Date(nineAm.getTime() - days * 86400 * 1000);
    const night = new Date(nineAm.getTime() + 14 * 3600 * 1000); // 23:00 Nairobi

    expect(await sendAutomaticRentReminders({ now: night })).toEqual({ reminded: 0, quiet_hours: true });
    expect((await sendAutomaticRentReminders({ now: nineAm })).reminded).toBe(1);
    await db('tenant_messages').update({ created_at: daysBefore(1) });
    expect((await sendAutomaticRentReminders({ now: nineAm })).reminded).toBe(0);

    for (let sent = 2; sent <= AUTO_REMINDER_MAX_PER_CHARGE; sent++) {
      await db('tenant_messages').update({ created_at: daysBefore(4) });
      expect((await sendAutomaticRentReminders({ now: nineAm })).reminded).toBe(1);
    }
    await db('tenant_messages').update({ created_at: daysBefore(4) });
    expect((await sendAutomaticRentReminders({ now: nineAm })).reminded).toBe(0);
    expect(await db('tenant_messages').count('id as n').first()).toEqual({ n: String(AUTO_REMINDER_MAX_PER_CHARGE) });
  });

  it('settings validate input', async () => {
    const { token } = await makeLandlord();
    expect((await request(app).get('/api/landlord/tenant-messages/settings').set(auth(token))).body).toEqual({ auto_remind: false });
    expect((await request(app).put('/api/landlord/tenant-messages/settings').set(auth(token)).send({ auto_remind: 'yes' })).status).toBe(400);
    expect((await request(app).put('/api/landlord/tenant-messages/settings').set(auth(token)).send({ auto_remind: true })).body).toEqual({ auto_remind: true });
  });
});
