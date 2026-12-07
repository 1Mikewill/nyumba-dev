import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import dns from 'dns';
import fs from 'fs';
import path from 'path';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import {
  normalizeProviderStartingPrice, providerPriceText, PROVIDER_PRICE_UNITS,
} from '../shared/provider-pricing.js';

// Providers used to type an hourly rate that every card showed as
// "From KES X/hr", even though almost every job is quoted after the provider
// sees it. The rate is replaced by an optional starting price in the unit the
// provider really charges in; with no price, the card says the job is quoted
// after viewing and shows the category's usual range.
vi.mock('../server/mailer.js', () => ({ sendMail: vi.fn(async () => ({ sent: true })) }));

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');
const { backfillProviderStartingPrices } = await import('../server/db.js');
const { priceHintForSkills } = await import('../server/routes/services_market.js');

const PASSWORD = 'Omari9!Falcon2';
const read = f => fs.readFileSync(path.join(process.cwd(), f), 'utf8');

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => {
  vi.restoreAllMocks();
  vi.spyOn(dns.promises, 'resolveMx').mockResolvedValue([{ exchange: 'mail.example.test', priority: 10 }]);
  vi.spyOn(dns.promises, 'lookup').mockResolvedValue({ address: '192.0.2.1', family: 4 });
  await truncateAll();
});

function registerProvider(extra) {
  return request(app).post('/api/auth/register').send({
    name: 'Achieng Otieno', email: `pro_${Date.now()}_${Math.random().toString(36).slice(2, 6)}@example.com`,
    password: PASSWORD, terms_accepted: true, phone: '0712345678', role: 'provider',
    skills: ['plumbing'], location: 'Nairobi', ...extra,
  });
}

async function providerRowFor(email) {
  const user = await db('users').where({ email }).first();
  return db('service_providers').where({ user_id: user.id }).first();
}

describe('normalizeProviderStartingPrice', () => {
  it('treats blank, null and zero as no starting price', () => {
    for (const blank of [undefined, null, '', 0, '0']) {
      expect(normalizeProviderStartingPrice(blank, 'visit')).toEqual({ starting_price: null, price_unit: null });
    }
  });

  it('rounds to whole shillings and defaults the unit to per job', () => {
    expect(normalizeProviderStartingPrice('1499.6')).toEqual({ starting_price: 1500, price_unit: 'job' });
    expect(normalizeProviderStartingPrice(2000, 'visit')).toEqual({ starting_price: 2000, price_unit: 'visit' });
  });

  it('rejects negative, non-numeric and absurd prices, and unknown units', () => {
    expect(normalizeProviderStartingPrice(-5).error).toMatch(/positive/);
    expect(normalizeProviderStartingPrice('abc').error).toMatch(/positive/);
    expect(normalizeProviderStartingPrice(20000000).error).toMatch(/too high/);
    expect(normalizeProviderStartingPrice(1500, 'fortnight').error).toMatch(/visit, job, hour, day/);
  });
});

describe('providerPriceText', () => {
  it('shows the starting price with its unit', () => {
    expect(providerPriceText({ starting_price: '2500.00', price_unit: 'visit' })).toBe('From KES 2,500 / visit');
    expect(providerPriceText({ starting_price: 800, price_unit: 'hour' })).toBe('From KES 800 / hour');
    expect(providerPriceText({ starting_price: 800, price_unit: null })).toBe('From KES 800 / job');
  });

  it('falls back to the usual range, then to plain quote wording', () => {
    expect(providerPriceText({ starting_price: null, price_hint: { min: 1500, max: 4000 } }))
      .toBe('Quote after viewing · usually KES 1,500–4,000');
    expect(providerPriceText({ starting_price: null, price_hint: null })).toBe('Quote after viewing the job');
    expect(providerPriceText({})).toBe('Quote after viewing the job');
  });

  it('never shows the old hourly rate', () => {
    expect(providerPriceText({ hourly_rate: 1500 })).toBe('Quote after viewing the job');
  });

  it('only offers the four units the forms list', () => {
    expect(PROVIDER_PRICE_UNITS).toEqual(['visit', 'job', 'hour', 'day']);
  });
});

describe('priceHintForSkills', () => {
  it('maps picker values and typed skills to a category range', () => {
    expect(priceHintForSkills(['plumbing'])).toEqual({ category: 'plumbing', min: 1500, max: 4000 });
    expect(priceHintForSkills(['Pest Control'])).toMatchObject({ category: 'pest' });
    expect(priceHintForSkills(['security_cctv'])).toMatchObject({ category: 'security' });
    expect(priceHintForSkills(['tutoring', 'cleaning'])).toMatchObject({ category: 'cleaning' });
  });

  it('returns null when no skill has a range', () => {
    expect(priceHintForSkills(['tutoring'])).toBeNull();
    expect(priceHintForSkills(null)).toBeNull();
  });
});

describe('signing up as a provider', () => {
  it('stores an optional starting price and unit', async () => {
    const res = await registerProvider({ email: 'priced@example.com', starting_price: 2000, price_unit: 'visit' });
    expect(res.status).toBe(201);
    const row = await providerRowFor('priced@example.com');
    expect(Number(row.starting_price)).toBe(2000);
    expect(row.price_unit).toBe('visit');
  });

  it('leaves the price empty when the provider skips it', async () => {
    const res = await registerProvider({ email: 'quote@example.com' });
    expect(res.status).toBe(201);
    const row = await providerRowFor('quote@example.com');
    expect(row.starting_price).toBeNull();
    expect(row.price_unit).toBeNull();
  });

  it('carries an hourly rate from an old browser bundle over as a per-hour price', async () => {
    const res = await registerProvider({ email: 'legacy@example.com', hourly_rate: 1200 });
    expect(res.status).toBe(201);
    const row = await providerRowFor('legacy@example.com');
    expect(Number(row.starting_price)).toBe(1200);
    expect(row.price_unit).toBe('hour');
  });

  it('refuses an invalid price before creating the account', async () => {
    const res = await registerProvider({ email: 'bad@example.com', starting_price: -100 });
    expect(res.status).toBe(400);
    expect(await db('users').where({ email: 'bad@example.com' }).first()).toBeUndefined();
  });

  it('works the same through Google sign-up', async () => {
    const token = jwt.sign({ email: 'gpro@example.com', name: 'G Pro', purpose: 'google_signup_pending' }, process.env.JWT_SECRET, { expiresIn: '15m' });
    const res = await request(app).post('/api/auth/google/complete').send({
      pending_token: token, role: 'provider', phone: '0712345678', terms_accepted: true,
      skills: ['cleaning'], starting_price: 900, price_unit: 'hour',
    });
    expect(res.status).toBe(201);
    const row = await providerRowFor('gpro@example.com');
    expect(Number(row.starting_price)).toBe(900);
    expect(row.price_unit).toBe('hour');
  });
});

describe('updating the provider profile', () => {
  async function makeProvider(overrides = {}) {
    const owner = await makeAuthedUser({ role: 'provider' });
    const [{ id }] = await db('service_providers').insert({
      user_id: owner.user.id, name: 'Kamau Fundi', phone: '0712345678',
      skills: JSON.stringify(['plumbing']), verified: true, available: true, ...overrides,
    }).returning('id');
    return { id, owner };
  }

  it('sets, changes and clears the starting price', async () => {
    const { id, owner } = await makeProvider();
    const put = body => request(app).put(`/api/services/market/providers/${id}`)
      .set('Authorization', `Bearer ${owner.token}`).send(body);

    expect((await put({ starting_price: 1800, price_unit: 'visit' })).status).toBe(200);
    let row = await db('service_providers').where({ id }).first();
    expect([Number(row.starting_price), row.price_unit]).toEqual([1800, 'visit']);

    // Changing only the unit keeps the price.
    expect((await put({ price_unit: 'job' })).status).toBe(200);
    row = await db('service_providers').where({ id }).first();
    expect([Number(row.starting_price), row.price_unit]).toEqual([1800, 'job']);

    expect((await put({ starting_price: null })).status).toBe(200);
    row = await db('service_providers').where({ id }).first();
    expect([row.starting_price, row.price_unit]).toEqual([null, null]);
  });

  it('rejects an invalid price or unit and changes nothing', async () => {
    const { id, owner } = await makeProvider({ starting_price: 1000, price_unit: 'job' });
    const bad = await request(app).put(`/api/services/market/providers/${id}`)
      .set('Authorization', `Bearer ${owner.token}`).send({ starting_price: 1500, price_unit: 'week', bio: 'changed' });
    expect(bad.status).toBe(400);
    const row = await db('service_providers').where({ id }).first();
    expect([Number(row.starting_price), row.price_unit, row.bio]).toEqual([1000, 'job', null]);
  });

  it('maps an old dashboard bundle\'s hourly_rate to a per-hour starting price', async () => {
    const { id, owner } = await makeProvider();
    const res = await request(app).put(`/api/services/market/providers/${id}`)
      .set('Authorization', `Bearer ${owner.token}`).send({ hourly_rate: 1300 });
    expect(res.status).toBe(200);
    const row = await db('service_providers').where({ id }).first();
    expect([Number(row.starting_price), row.price_unit]).toEqual([1300, 'hour']);
  });

  it('creates a profile with a starting price through POST /providers', async () => {
    const owner = await makeAuthedUser({ role: 'buyer' });
    const res = await request(app).post('/api/services/market/providers')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: 'Wanjiru Cleaners', phone: '0712345678', skills: ['cleaning'], starting_price: 2500, price_unit: 'visit' });
    expect(res.status).toBe(201);
    const row = await db('service_providers').where({ id: res.body.id }).first();
    expect([Number(row.starting_price), row.price_unit]).toEqual([2500, 'visit']);
  });
});

describe('public provider listings', () => {
  it('attach the usual range for the provider\'s category', async () => {
    const owner = await makeAuthedUser({ role: 'provider' });
    await db('service_providers').insert({
      user_id: owner.user.id, name: 'Pipe Masters', phone: '0712345678',
      skills: JSON.stringify(['plumbing']), verified: true, available: true,
    });
    const res = await request(app).get('/api/services/market/providers');
    expect(res.status).toBe(200);
    const pro = res.body.find(p => p.name === 'Pipe Masters');
    expect(pro.price_hint).toEqual({ category: 'plumbing', min: 1500, max: 4000 });
    expect(providerPriceText(pro)).toBe('Quote after viewing · usually KES 1,500–4,000');

    const one = await request(app).get(`/api/services/market/providers/${pro.id}`);
    expect(one.body.price_hint).toEqual({ category: 'plumbing', min: 1500, max: 4000 });
  });
});

describe('existing hourly rates', () => {
  it('carry over once as per-hour starting prices and never overwrite a set price', async () => {
    const a = await makeAuthedUser({ role: 'provider' });
    const b = await makeAuthedUser({ role: 'provider' });
    const c = await makeAuthedUser({ role: 'provider' });
    const base = { phone: '0712345678', skills: JSON.stringify(['plumbing']) };
    const [{ id: withRate }] = await db('service_providers').insert({ ...base, user_id: a.user.id, name: 'A', hourly_rate: 1500 }).returning('id');
    const [{ id: alreadySet }] = await db('service_providers').insert({ ...base, user_id: b.user.id, name: 'B', hourly_rate: 1500, starting_price: 3000, price_unit: 'visit' }).returning('id');
    const [{ id: noRate }] = await db('service_providers').insert({ ...base, user_id: c.user.id, name: 'C', hourly_rate: 0 }).returning('id');

    await backfillProviderStartingPrices(db);

    const rows = Object.fromEntries((await db('service_providers').select('id', 'starting_price', 'price_unit')).map(r => [r.id, r]));
    expect([Number(rows[withRate].starting_price), rows[withRate].price_unit]).toEqual([1500, 'hour']);
    expect([Number(rows[alreadySet].starting_price), rows[alreadySet].price_unit]).toEqual([3000, 'visit']);
    expect([rows[noRate].starting_price, rows[noRate].price_unit]).toEqual([null, null]);
  });
});

describe('the forms', () => {
  it('no longer ask for an hourly rate', () => {
    const html = read('index.html');
    expect(html).not.toContain('su-hourly-rate');
    expect(html).not.toContain('id="pp-rate"');
    expect(html).toContain('id="su-start-price"');
    expect(html).toContain('id="pp-start-price"');
    for (const id of ['su-price-unit', 'pp-price-unit']) {
      const select = html.slice(html.indexOf(`id="${id}"`), html.indexOf('</select>', html.indexOf(`id="${id}"`)));
      expect([...select.matchAll(/value="(\w+)"/g)].map(m => m[1])).toEqual(PROVIDER_PRICE_UNITS);
    }
  });

  it('no longer render an hourly rate on cards or in the request modal', () => {
    const src = read('src/js/services-marketplace.js');
    expect(src).not.toMatch(/hourly_rate/);
    expect(src).toContain('providerPriceText(raw)');
    expect(src).toContain('providerPriceText(p)');
  });
});
