import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { maskNotice } from '../server/routes/jenga-ipn.js';

// The listen-only Equity (Jenga) notice address. It records what arrives and
// changes nothing else.

const saved = { u: process.env.JENGA_IPN_USERNAME, p: process.env.JENGA_IPN_PASSWORD };
const USER = 'jenga';
const PASS = 'a-long-test-password';
const NOTICE = {
  callbackType: 'IPN',
  customer: { name: 'Jane Tenant', mobileNumber: '254708374149' },
  transaction: { reference: 'ABC123', billNumber: 'A4', amount: 10 },
};

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => {
  process.env.JENGA_IPN_USERNAME = USER;
  process.env.JENGA_IPN_PASSWORD = PASS;
  await truncateAll();
});
afterAll(() => {
  for (const [name, value] of [['JENGA_IPN_USERNAME', saved.u], ['JENGA_IPN_PASSWORD', saved.p]]) {
    if (value === undefined) delete process.env[name]; else process.env[name] = value;
  }
});

const send = (password = PASS) => request(app).post('/api/jenga/ipn').auth(USER, password).send(NOTICE);

describe('Jenga notice listener', () => {
  it('records a notice, keeping the reference and code but masking the phone and name', async () => {
    const res = await send();

    expect(res.status).toBe(200);
    const [row] = await db('bank_notices');
    expect(row).toMatchObject({ source: 'jenga', accepted: true, auth_scheme: 'Basic' });
    expect(row.body).toContain('"billNumber":"A4"');
    expect(row.body).toContain('"reference":"ABC123"');
    expect(row.body).not.toContain('254708374149');
    expect(row.body).toContain('*********149');
    expect(row.body).not.toContain('Jane Tenant');
  });

  it('records a notice that is not JSON, exactly as sent', async () => {
    await request(app).post('/api/jenga/ipn').auth(USER, PASS)
      .set('Content-Type', 'application/x-www-form-urlencoded').send('billNumber=A4&customerName=Jane&amount=10');
    const [row] = await db('bank_notices');
    expect(row.body).toBe('billNumber=A4&customerName=(name)&amount=10');
  });

  it('touches no rent or payment records', async () => {
    await send();
    expect(await db('mpesa_transactions')).toHaveLength(0);
    expect(await db('landlord_mpesa_receipts')).toHaveLength(0);
    expect(await db('ledger_transactions')).toHaveLength(0);
  });

  it('refuses a wrong password and stores none of what was sent', async () => {
    const res = await send('wrong-password-here');
    expect(res.status).toBe(401);
    const [row] = await db('bank_notices');
    expect(row).toMatchObject({ accepted: false, body: null, auth_scheme: 'Basic' });
  });

  it('does not exist until both settings are there, with a long enough password', async () => {
    delete process.env.JENGA_IPN_PASSWORD;
    expect((await send()).status).toBe(404);
    process.env.JENGA_IPN_PASSWORD = 'short';
    expect((await send('short')).status).toBe(404);
    expect((await request(app).get('/api/jenga/ipn/recent')).status).toBe(404);
    expect(await db('bank_notices')).toHaveLength(0);
  });

  it('shows recent notices only to someone with the password', async () => {
    await send();
    const closed = await request(app).get('/api/jenga/ipn/recent');
    expect(closed.status).toBe(401);
    expect(closed.headers['www-authenticate']).toMatch(/^Basic/);

    const open = await request(app).get('/api/jenga/ipn/recent').auth(USER, PASS);
    expect(open.status).toBe(200);
    expect(open.headers['cache-control']).toBe('no-store');
    expect(open.body.notices).toHaveLength(1);
  });

  it('keeps at most 200 rows', async () => {
    await db('bank_notices').insert(Array.from({ length: 205 }, () => ({ source: 'jenga', accepted: false })));
    await send();
    const [{ n }] = await db('bank_notices').count('* as n');
    expect(Number(n)).toBe(200);
  });

  it('masks local-format numbers too', () => {
    expect(maskNotice('paid by 0708374149')).toBe('paid by *******149');
  });
});
