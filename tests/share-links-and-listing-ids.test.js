import { readFileSync } from 'node:fs';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { SITE_URL } from '../shared/site.js';
import { listingIdFromPath, listingShareUrl } from '../shared/share-photos.js';

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');
const { initExtendedDB } = await import('../server/db.js');
const { viewingListingOptions, viewingListingLabel, pricingListingOptions } = await import('../src/js/listing-pickers.js');

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

describe('share links use omariplatform.co.ke and open the listing', () => {
  it('share links, ad copy and the share card never point at omari.co.ke', () => {
    for (const file of ['src/js/ui-utility.js', 'index.html', 'server/stayListingMeta.js', 'shared/share-photos.js']) {
      expect(read(file), file).not.toContain('omari.co.ke');
    }
    expect(SITE_URL).toBe('https://omariplatform.co.ke');
    expect(read('index.html')).toContain('Listed on OMARI · omariplatform.co.ke');
  });

  it('a shared link names the listing, and both link shapes open it', () => {
    expect(listingShareUrl(42)).toBe('https://omariplatform.co.ke/listing/42');
    expect(listingIdFromPath('/listing/42')).toBe(42);
    expect(listingIdFromPath('/stay/havana-beach-front-17')).toBe(17);
    expect(listingIdFromPath('/listing/')).toBeNull();
    expect(listingIdFromPath('/for-rent/nairobi')).toBeNull();
  });

  it('a stay\'s direct booking link is a full https link on the real domain', async () => {
    const host = await makeAuthedUser({ role: 'agent' });
    const [{ id }] = await db('listings').insert({
      title: 'Cozy Studio!', type: 'stay', county: 'Nairobi', town: 'Kilimani', price: 4000,
      agent_id: host.user.id, status: 'live',
    }).returning('id');
    const res = await request(app).post(`/api/stays/ext/listings/${id}`)
      .set('Authorization', `Bearer ${host.token}`)
      .send({ min_nights: 1, max_nights: 6 });
    expect(res.status).toBe(200);
    expect(res.body.direct_booking_link).toBe(`https://omariplatform.co.ke/stay/cozy-studio-${id}`);
    expect(listingIdFromPath(new URL(res.body.direct_booking_link).pathname)).toBe(id);
  });

  it('rewrites direct booking links stored on the old domain, so the host\'s list shows the real one', async () => {
    await db('stays_listings').insert([
      { listing_id: 1, direct_booking_link: 'omari.co.ke/stay/beach-house-1' },
      { listing_id: 2, direct_booking_link: 'https://omariplatform.co.ke/stay/flat-2' },
    ]);
    await initExtendedDB();
    const links = (await db('stays_listings').orderBy('listing_id')).map(r => r.direct_booking_link);
    expect(links).toEqual([
      'https://omariplatform.co.ke/stay/beach-house-1',
      'https://omariplatform.co.ke/stay/flat-2',
    ]);
  });
});

describe('forms pick the listing instead of asking for its id', () => {
  it('the agent CRM viewing form and the host pricing check use a picker, not a typed id', () => {
    const agent = read('src/js/pages/agent-dashboard.js');
    expect(agent).toContain('<select class="fi" id="view-listing-id"');
    expect(agent).not.toContain('placeholder="e.g. 12"');
    expect(agent).toContain('onchange="onViewingLeadChange()"');
    const host = read('src/js/pages/host-dashboard.js');
    expect(host).toContain('<select class="fi" id="dp-listing-id"');
    expect(host).not.toContain('placeholder="Enter listing ID"');
  });

  it('a lead\'s enquired listing is picked for the viewing automatically', () => {
    const listings = [
      { id: 7, title: 'Kilimani 2BR', town: 'Kilimani', status: 'live' },
      { id: 9, title: 'Runda Villa', area: 'Runda', status: 'live' },
    ];
    expect(viewingListingOptions(listings, 9).selected).toBe('9');
    expect(viewingListingOptions(listings, '').selected).toBe('');
    // A listing that isn't the agent's (or no longer exists) isn't picked.
    expect(viewingListingOptions(listings, 99).selected).toBe('');
  });

  it('an agent with one listing has it picked, and one with none is told why', () => {
    expect(viewingListingOptions([{ id: 3, title: 'Only One', status: 'live' }]).selected).toBe('3');
    const none = viewingListingOptions([]);
    expect(none.empty).toBe(true);
    expect(none.html).toContain('No listings yet');
  });

  it('listing names are escaped and say when a listing isn\'t live', () => {
    const opts = viewingListingOptions([{ id: 4, title: '<b>Flat</b>', town: 'Westlands', status: 'pending_review' }]);
    expect(opts.html).toContain('&lt;b&gt;Flat&lt;/b&gt;');
    expect(opts.html).not.toContain('<b>Flat');
    expect(viewingListingLabel({ id: 4, title: 'Flat', town: 'Westlands', status: 'pending_review' }))
      .toBe('Flat · Westlands (pending review)');
  });

  it('the host pricing check lists only stays, and picks the only one', () => {
    const one = pricingListingOptions([
      { id: 1, type: 'stay', title: 'Havana Beach Front', town: 'Diani' },
      { id: 2, type: 'rent', title: 'A Flat' },
    ]);
    expect(one.selected).toBe('1');
    expect(one.html).toContain('Havana Beach Front · Diani');
    expect(one.html).not.toContain('A Flat');
    const two = pricingListingOptions([
      { id: 1, type: 'stay', title: 'A' }, { id: 5, type: 'stay', title: 'B' },
    ]);
    expect(two.selected).toBe('');
    expect(two.html).toContain('Choose a stay');
    expect(pricingListingOptions([]).html).toContain('No stays yet');
  });
});

describe('a CRM viewing must name a real listing', () => {
  async function agentWithLead() {
    const { user, token } = await makeAuthedUser({ role: 'agent' });
    const [{ id: leadId }] = await db('leads').insert({
      agent_id: user.id, name: 'Wanjiru', phone: '0700000001', source: 'direct', stage: 'new_inquiry', archived: false,
    }).returning('id');
    return { user, token, leadId };
  }

  it('refuses a listing id that doesn\'t exist and leaves the lead where it was', async () => {
    const { token, leadId } = await agentWithLead();
    const res = await request(app).post('/api/crm/viewings').set('Authorization', `Bearer ${token}`)
      .send({ lead_id: leadId, listing_id: 999999, scheduled_at: '2027-01-10T10:00:00Z' });
    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/Choose one of your listings/);
    expect(await db('viewings').count('* as n').first()).toEqual({ n: '0' });
    expect((await db('leads').where({ id: leadId }).first()).stage).toBe('new_inquiry');
  });

  it('refuses an id that isn\'t a number', async () => {
    const { token, leadId } = await agentWithLead();
    const res = await request(app).post('/api/crm/viewings').set('Authorization', `Bearer ${token}`)
      .send({ lead_id: leadId, listing_id: 'abc', scheduled_at: '2027-01-10T10:00:00Z' });
    expect(res.status).toBe(404);
  });

  it('schedules a viewing for a real listing', async () => {
    const { user, token, leadId } = await agentWithLead();
    const [{ id: listingId }] = await db('listings').insert({
      title: 'Kilimani 2BR', type: 'rent', county: 'Nairobi', town: 'Kilimani', price: 60000,
      agent_id: user.id, status: 'live',
    }).returning('id');
    const res = await request(app).post('/api/crm/viewings').set('Authorization', `Bearer ${token}`)
      .send({ lead_id: leadId, listing_id: listingId, scheduled_at: '2027-01-10T10:00:00Z' });
    expect(res.status).toBe(201);
    expect((await db('viewings').where({ id: res.body.id }).first()).listing_id).toBe(listingId);
  });
});
