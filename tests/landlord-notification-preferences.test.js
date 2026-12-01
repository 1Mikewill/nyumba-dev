import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';

// Mock axios before importing anything that transitively imports it (server/
// routes/mpesa.js), same as tests/mpesa.test.js -- the real Safaricom API
// must never be hit. Only the /callback path is exercised here, which never
// calls out to axios itself, but mpesa.js imports it unconditionally.
vi.mock('axios', () => ({
  default: { get: vi.fn(async () => ({ data: { access_token: 'fake-token' } })), post: vi.fn(async () => ({ data: {} })) },
}));

// New messages no longer create a bell notification (they're counted on the
// Messages button); the "New tenant message" setting now gates the phone push
// they still send, so that's what the message tests below check.
vi.mock('../server/webPush.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, sendPushToUser: vi.fn(async () => {}) };
});

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');
const { sendPushToUser } = await import('../server/webPush.js');

// WI-34. Settings > Notifications used to be five checkboxes with hardcoded
// `checked` state whose "Save" button fired a toast and persisted nothing.
// These tests pin two separate things: the preferences actually persist
// (GET/PUT /api/landlord/notification-preferences), and -- the requirement
// that actually matters -- unchecking one actually stops the matching
// notifyUser() call from firing, not just a second UI-only control next to a
// real one that ignores it.

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

async function makeLandlord() {
  const { user, token } = await makeAuthedUser({ role: 'landlord' });
  return { landlord: user, token };
}

async function makeMessageListing(landlordId) {
  const [{ id }] = await db('listings').insert({
    slug: `message-pref-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    title: 'Message Preference Listing', type: 'rent', county: 'Nairobi',
    town: 'Kilimani', price: 40000, agent_id: landlordId, status: 'live',
  }).returning('id');
  return id;
}

describe('GET/PUT /api/landlord/notification-preferences', () => {
  it('returns real defaults for a landlord who has never saved any', async () => {
    const { token } = await makeLandlord();
    const res = await request(app).get('/api/landlord/notification-preferences').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      rent_payment_received: true, rent_overdue_alert: true, maintenance_request: true,
      new_tenant_message: true, lease_expiry: false,
    });
  });

  it('persists a partial update without resetting fields the caller did not send', async () => {
    const { token } = await makeLandlord();
    const first = await request(app).put('/api/landlord/notification-preferences')
      .set('Authorization', `Bearer ${token}`).send({ rent_payment_received: false });
    expect(first.status).toBe(200);
    expect(first.body.rent_payment_received).toBe(false);
    expect(first.body.maintenance_request).toBe(true); // untouched, still the default

    const second = await request(app).put('/api/landlord/notification-preferences')
      .set('Authorization', `Bearer ${token}`).send({ lease_expiry: true });
    expect(second.body.lease_expiry).toBe(true);
    // The earlier save must survive a later, unrelated partial save.
    expect(second.body.rent_payment_received).toBe(false);

    const get = await request(app).get('/api/landlord/notification-preferences').set('Authorization', `Bearer ${token}`);
    expect(get.body).toMatchObject({ rent_payment_received: false, lease_expiry: true });
  });

  it("never lets one landlord read or change another's preferences", async () => {
    const { token: aliceToken } = await makeLandlord();
    const { token: bobToken } = await makeLandlord();
    await request(app).put('/api/landlord/notification-preferences').set('Authorization', `Bearer ${aliceToken}`).send({ maintenance_request: false });

    const bobPrefs = await request(app).get('/api/landlord/notification-preferences').set('Authorization', `Bearer ${bobToken}`);
    expect(bobPrefs.body.maintenance_request).toBe(true);
  });

  it('requires authentication and the landlord role', async () => {
    expect((await request(app).get('/api/landlord/notification-preferences')).status).toBe(401);
    const { token } = await makeAuthedUser({ role: 'buyer' });
    expect((await request(app).get('/api/landlord/notification-preferences').set('Authorization', `Bearer ${token}`)).status).toBe(403);
  });
});

describe('preferences actually gate real notifications', () => {
  it('"New tenant message" off stops the message push from firing', async () => {
    const { landlord, token: landlordToken } = await makeLandlord();
    const { token: senderToken } = await makeAuthedUser();
    const listingId = await makeMessageListing(landlord.id);
    sendPushToUser.mockClear();

    await request(app).put('/api/landlord/notification-preferences')
      .set('Authorization', `Bearer ${landlordToken}`).send({ new_tenant_message: false });

    const res = await request(app).post('/api/messages').set('Authorization', `Bearer ${senderToken}`)
      .send({ recipient_id: landlord.id, listing_id: listingId, body: 'Hi landlord' });
    expect(res.status).toBe(201);
    await new Promise(r => setTimeout(r, 50));
    expect(sendPushToUser).not.toHaveBeenCalled();
    expect(await db('notifications').where({ user_id: landlord.id }).count('id as n').first().then(r => Number(r.n))).toBe(0);
  });

  it('a recipient with no saved preferences still gets the message push (default stays on), and no bell entry', async () => {
    const { landlord } = await makeLandlord(); // never saves any preference
    const { token: senderToken } = await makeAuthedUser();
    const listingId = await makeMessageListing(landlord.id);
    sendPushToUser.mockClear();

    const res = await request(app).post('/api/messages').set('Authorization', `Bearer ${senderToken}`)
      .send({ recipient_id: landlord.id, listing_id: listingId, body: 'Hi landlord' });
    expect(res.status).toBe(201);
    await vi.waitFor(() => expect(sendPushToUser).toHaveBeenCalledTimes(1));
    expect(sendPushToUser.mock.calls[0][0]).toBe(landlord.id);
    expect(await db('notifications').where({ user_id: landlord.id, type: 'message' }).first()).toBeUndefined();
  });

  it('"Maintenance request" off stops the landlord notification but the activity feed still records it', async () => {
    const { landlord, token: landlordToken } = await makeLandlord();
    const [{ id: listingId }] = await db('listings').insert({
      slug: `pref-listing-${Date.now()}`, title: 'Pref Test Listing', type: 'rent',
      county: 'Nairobi', town: 'Kilimani', price: 40000, agent_id: landlord.id, status: 'live',
    }).returning('id');
    const { token: tenantToken } = await makeAuthedUser({ role: 'buyer' });

    await request(app).put('/api/landlord/notification-preferences')
      .set('Authorization', `Bearer ${landlordToken}`).send({ maintenance_request: false });

    const res = await request(app).post('/api/maintenance').set('Authorization', `Bearer ${tenantToken}`)
      .send({ listing_id: listingId, title: 'Broken lock' });
    expect(res.status).toBe(201);

    expect(await db('notifications').where({ user_id: landlord.id, type: 'maintenance_request' }).first()).toBeFalsy();
    // The preference gates the notification, not the activity feed -- the
    // landlord should still see this happened even with alerts turned off.
    expect(await db('landlord_activity').where({ landlord_id: landlord.id, type: 'maintenance_created' }).first()).toBeTruthy();
  });

  it('"Maintenance request" on (the default) notifies the real landlord', async () => {
    const { landlord } = await makeLandlord();
    const [{ id: listingId }] = await db('listings').insert({
      slug: `pref-listing2-${Date.now()}`, title: 'Pref Test Listing 2', type: 'rent',
      county: 'Nairobi', town: 'Kilimani', price: 40000, agent_id: landlord.id, status: 'live',
    }).returning('id');
    const { token: tenantToken } = await makeAuthedUser({ role: 'buyer' });

    const res = await request(app).post('/api/maintenance').set('Authorization', `Bearer ${tenantToken}`)
      .send({ listing_id: listingId, title: 'Broken lock' });
    expect(res.status).toBe(201);

    const notif = await db('notifications').where({ user_id: landlord.id, type: 'maintenance_request' }).first();
    expect(notif).toBeTruthy();
    expect(notif.text).toMatch(/Broken lock/);
  });

  it('never notifies a landlord about a maintenance request they filed themselves', async () => {
    const { landlord, token } = await makeLandlord();
    const [{ id: listingId }] = await db('listings').insert({
      slug: `pref-listing3-${Date.now()}`, title: 'Pref Test Listing 3', type: 'rent',
      county: 'Nairobi', town: 'Kilimani', price: 40000, agent_id: landlord.id, status: 'live',
    }).returning('id');
    const [{ id: tenantId }] = await db('tenants').insert({
      landlord_id: landlord.id, listing_id: listingId, name: 'Real Tenant', phone: '0711000111', monthly_rent: 40000,
    }).returning('id');

    const res = await request(app).post('/api/maintenance').set('Authorization', `Bearer ${token}`)
      .send({ listing_id: listingId, tenant_id: tenantId, title: 'Filed on tenant\'s behalf' });
    expect(res.status).toBe(201);
    expect(await db('notifications').where({ user_id: landlord.id }).count('id as n').first().then(r => Number(r.n))).toBe(0);
    // Still a real activity-feed entry -- only the notification is suppressed.
    expect(await db('landlord_activity').where({ landlord_id: landlord.id, type: 'maintenance_created' }).first()).toBeTruthy();
  });

  it('"Rent payment received" off stops the M-Pesa auto-collection notification', async () => {
    const { landlord, token: landlordToken } = await makeLandlord();
    const [{ id: listingId }] = await db('listings').insert({
      slug: `pref-rent-${Date.now()}`, title: 'Pref Rent Listing', type: 'rent',
      county: 'Nairobi', town: 'Kilimani', price: 30000, agent_id: landlord.id, status: 'live',
    }).returning('id');
    const [{ id: tenantId }] = await db('tenants').insert({
      landlord_id: landlord.id, listing_id: listingId, name: 'Paying Tenant', phone: '0722999888', monthly_rent: 30000,
    }).returning('id');
    const [{ id: rentPaymentId }] = await db('rent_payments').insert({
      tenant_id: tenantId, landlord_id: landlord.id, amount: 30000, due_date: '2026-08-01', status: 'pending',
    }).returning('id');
    await db('mpesa_transactions').insert({
      checkout_request_id: 'PREF_RENT_OFF', merchant_request_id: 'mr1', phone: '254722999888',
      amount: 30000, description: 'test', source_table: 'rent_payments', source_id: rentPaymentId, status: 'pending',
    });

    await request(app).put('/api/landlord/notification-preferences')
      .set('Authorization', `Bearer ${landlordToken}`).send({ rent_payment_received: false });

    const res = await request(app).post('/api/mpesa/callback').send({
      Body: { stkCallback: { CheckoutRequestID: 'PREF_RENT_OFF', ResultCode: 0, ResultDesc: 'Success',
        CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: 'RCPT1' }, { Name: 'Amount', Value: 30000 }, { Name: 'PhoneNumber', Value: '254722999888' }] } } },
    });
    expect(res.status).toBe(200);
    // The payment itself must still go through -- only the notification is gated.
    expect((await db('rent_payments').where({ id: rentPaymentId }).first()).status).toBe('paid');
    expect(await db('notifications').where({ user_id: landlord.id, type: 'rent_payment_received' }).first()).toBeFalsy();
  });

  it('"Rent payment received" on (the default) notifies the real landlord with the real tenant and amount', async () => {
    const { landlord } = await makeLandlord();
    const [{ id: listingId }] = await db('listings').insert({
      slug: `pref-rent2-${Date.now()}`, title: 'Pref Rent Listing 2', type: 'rent',
      county: 'Nairobi', town: 'Kilimani', price: 30000, agent_id: landlord.id, status: 'live',
    }).returning('id');
    const [{ id: tenantId }] = await db('tenants').insert({
      landlord_id: landlord.id, listing_id: listingId, name: 'Paying Tenant', phone: '0722999888', monthly_rent: 30000,
    }).returning('id');
    const [{ id: rentPaymentId }] = await db('rent_payments').insert({
      tenant_id: tenantId, landlord_id: landlord.id, amount: 30000, due_date: '2026-08-01', status: 'pending',
    }).returning('id');
    await db('mpesa_transactions').insert({
      checkout_request_id: 'PREF_RENT_ON', merchant_request_id: 'mr2', phone: '254722999888',
      amount: 30000, description: 'test', source_table: 'rent_payments', source_id: rentPaymentId, status: 'pending',
    });

    const res = await request(app).post('/api/mpesa/callback').send({
      Body: { stkCallback: { CheckoutRequestID: 'PREF_RENT_ON', ResultCode: 0, ResultDesc: 'Success',
        CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: 'RCPT2' }, { Name: 'Amount', Value: 30000 }, { Name: 'PhoneNumber', Value: '254722999888' }] } } },
    });
    expect(res.status).toBe(200);

    const notif = await db('notifications').where({ user_id: landlord.id, type: 'rent_payment_received' }).first();
    expect(notif).toBeTruthy();
    expect(notif.text).toMatch(/Paying Tenant/);
    expect(notif.text).toMatch(/30,000/);
  });
});
