import { readFileSync } from 'node:fs';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import {
  LAND_USES, PROPERTY_TYPES, REQUEST_LAYOUT, STAY_CATEGORIES, STAY_DURATIONS, STAY_GUESTS, STAY_TYPES,
  cleanRequestDetails, requestDetailChips,
} from '../shared/request-options.js';
import { STAY_VIBES } from '../server/stayVibe.js';
import { BOOKING_DURATIONS, TARGET_GUESTS } from '../server/stayListingMeta.js';

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

const appSrc = readFileSync(new URL('../src/js/app.js', import.meta.url), 'utf8');
const listOf = name => {
  const m = appSrc.match(new RegExp(`${name}:\\s*\\{[^\\n]*ptypes:(\\[[^\\]]*\\])`));
  return JSON.parse(m[1].replace(/'/g, '"'));
};

describe('the request form uses the listing form\'s choices', () => {
  it('matches the Add a Property form and the stay search codes', () => {
    expect(PROPERTY_TYPES).toEqual(listOf('rent'));
    expect(PROPERTY_TYPES).toEqual(listOf('buy'));
    expect(STAY_TYPES).toEqual(listOf('stay'));
    expect(appSrc).toContain("['Residential','Commercial','Agricultural','Mixed-use','Industrial']");
    expect(LAND_USES).toEqual(['Residential', 'Commercial', 'Agricultural', 'Mixed-use', 'Industrial']);
    expect(STAY_CATEGORIES.map(o => o.value)).toEqual(STAY_VIBES);
    expect(STAY_DURATIONS.map(o => o.value)).toEqual(Object.keys(BOOKING_DURATIONS));
    expect(STAY_GUESTS.map(o => o.value)).toEqual(TARGET_GUESTS);
  });

  it('keeps only the details that belong to each kind of request', () => {
    const input = { town: ' Juja ', zoning: 'Agricultural', plot_size: '0.5', stay_vibe: 'beachfront', off_plan: true };
    expect(cleanRequestDetails('land', input).details).toEqual({ town: 'Juja', zoning: 'Agricultural', plot_size: 0.5 });
    expect(cleanRequestDetails('buy', input).details).toEqual({ town: 'Juja', off_plan: true });
    expect(cleanRequestDetails('stay', { stay_vibe: 'beachfront', booking_duration: 'monthly', target_guest: 'corporate' }).details)
      .toEqual({ stay_vibe: 'beachfront', booking_duration: 'monthly', target_guest: 'corporate' });
    expect(cleanRequestDetails('rent', null).details).toEqual({});
  });

  it('refuses a choice no listing uses', () => {
    expect(cleanRequestDetails('land', { zoning: 'Swamp' }).error).toMatch(/zoning/);
    expect(cleanRequestDetails('stay', { stay_vibe: 'moon' }).error).toMatch(/stay_vibe/);
    expect(cleanRequestDetails('land', { plot_size: -1 }).error).toMatch(/plot_size/);
    expect(cleanRequestDetails('castle', {}).error).toMatch(/req_type/);
  });

  it('describes a request\'s details as short chips', () => {
    expect(requestDetailChips({ details: { town: 'Diani', stay_vibe: 'beachfront', booking_duration: 'monthly', target_guest: 'diaspora' } }))
      .toEqual(['📍 Diani', '🏖 Beachfront', 'Monthly (7–30 nights)', '✈️ Diaspora']);
    expect(requestDetailChips({ details: { zoning: 'Agricultural', plot_size: 1 } })).toEqual(['Agricultural land', 'From 1 acre']);
    expect(requestDetailChips({})).toEqual([]);
  });

  it('prices a stay budget per night and a rental per month', () => {
    expect(REQUEST_LAYOUT.stay.budgetUnit).toBe('/night');
    expect(REQUEST_LAYOUT.rent.budgetUnit).toBe('/mo');
    expect(REQUEST_LAYOUT.land.bedrooms).toBe(false);
  });
});

describe('POST /api/requests with the form\'s details', () => {
  const post = (token, body) => request(app).post('/api/requests').set('Authorization', `Bearer ${token}`)
    .send({ contact_name: 'Wanjiku', contact_phone: '0712345678', ...body });

  it('stores a land request\'s land use, plot size and town, and drops bedrooms', async () => {
    const buyer = await makeAuthedUser({ role: 'buyer' });
    const res = await post(buyer.token, {
      req_type: 'land', min_bedrooms: 3, location: 'Kiambu',
      details: { town: 'Juja', zoning: 'Agricultural', plot_size: 0.25, stay_vibe: 'city' },
    });
    expect(res.status).toBe(201);
    const row = await db('requests').where({ id: res.body.id }).first();
    expect(row.min_bedrooms).toBeNull();
    expect(row.details).toEqual({ town: 'Juja', zoning: 'Agricultural', plot_size: 0.25 });
  });

  it('stores a stay request\'s stay type and search details', async () => {
    const buyer = await makeAuthedUser({ role: 'buyer' });
    const res = await post(buyer.token, {
      req_type: 'stay', property_type: 'Cottage', min_bedrooms: 2,
      details: { stay_vibe: 'beachfront', booking_duration: 'monthly', target_guest: 'digital_nomad' },
    });
    expect(res.status).toBe(201);
    const row = await db('requests').where({ id: res.body.id }).first();
    expect(row.property_type).toBe('Cottage');
    expect(row.details).toEqual({ stay_vibe: 'beachfront', booking_duration: 'monthly', target_guest: 'digital_nomad' });
  });

  it('refuses a property type or detail that doesn\'t belong to the request', async () => {
    const buyer = await makeAuthedUser({ role: 'buyer' });
    expect((await post(buyer.token, { req_type: 'land', property_type: 'Villa' })).status).toBe(400);
    expect((await post(buyer.token, { req_type: 'stay', property_type: 'Penthouse' })).status).toBe(400);
    expect((await post(buyer.token, { req_type: 'land', details: { zoning: 'Swamp' } })).status).toBe(400);
  });

  it('still accepts a plain request with no details, and agents see the details', async () => {
    const buyer = await makeAuthedUser({ role: 'buyer' });
    expect((await post(buyer.token, { req_type: 'buy', location: 'Nairobi' })).status).toBe(201);
    await post(buyer.token, { req_type: 'buy', property_type: 'Apartment', details: { off_plan: true, town: 'Kilimani' } });
    const agent = await makeAuthedUser({ role: 'agent' });
    const list = await request(app).get('/api/requests').set('Authorization', `Bearer ${agent.token}`);
    const withDetails = list.body.find(r => r.property_type === 'Apartment');
    expect(withDetails.details).toEqual({ town: 'Kilimani', off_plan: true });
  });
});

describe('request cards name the kind of request', () => {
  it('says Land or Stay rather than "property" when no type was picked', () => {
    const src = readFileSync(new URL('../src/js/app.js', import.meta.url), 'utf8');
    expect(src).toContain("var REQUEST_NOUN = { buy:'Property to buy', rent:'Rental', land:'Land', commercial:'Commercial property', stay:'Stay' };");
    // Opening /requests directly waits for the saved session first.
    expect(src).toMatch(/if\(!window\.currentUser && localStorage\.getItem\('omari_token'\) && window\.sessionRestorePromise\)/);
  });
});
