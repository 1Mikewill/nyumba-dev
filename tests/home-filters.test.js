import { describe, it, expect } from 'vitest';
import { HOME_FORMS, listingQuery, searchLabel, datesWrong } from '../shared/home-filters.js';
import { KENYA_COUNTIES, POPULAR_COUNTIES, countiesForPicker, countiesMatching, countyByName } from '../shared/counties.js';
import { parseAcres } from '../shared/plot-size.js';
import { tourPhotos, isTourStop, withTourPhoto, withoutTourPhoto, hasTour } from '../shared/property-tour.js';
import { agentIdFromPath, agentSalesText } from '../shared/agent-links.js';
import { pathToRoute } from '../src/js/routing.js';

const params = (...args) => Object.fromEntries(new URLSearchParams(listingQuery(...args)));

describe('homepage search forms', () => {
  it('never asks for bedrooms when looking for land', () => {
    expect(HOME_FORMS.land.fields.map(f => f.name)).toEqual(['Plot size', 'Land use', 'Price']);
    expect(HOME_FORMS.stays.fields.map(f => f.name)).toEqual(['Check in', 'Check out', 'Guests', 'Price a night']);
  });

  it('turns choices into listing parameters', () => {
    expect(params('buy', { ptype: 'Villa', beds: '3 or more', price: 'KES 5M to 20M' }, 'nairobi')).toEqual({
      type: 'buy', limit: '24', county: 'Nairobi', property_type: 'Villa', beds: '3', min_price: '5000000', max_price: '20000000',
    });
    expect(params('rent', { beds: 'Bedsitter' }, 'Kilimani')).toEqual({ type: 'rent', limit: '24', place: 'Kilimani', beds: '0', max_beds: '0' });
    expect(params('land', { acres: 'Over 1 acre', zoning: 'Agricultural' })).toEqual({ type: 'land', limit: '24', min_acres: '1.01', zoning: 'Agricultural' });
  });

  it('sends stay dates only as a valid pair', () => {
    expect(params('stays', { check_in: '2027-01-05' }).check_in).toBeUndefined();
    expect(datesWrong({ check_in: '2027-01-05', check_out: '2027-01-05' })).toBe(true);
    expect(params('stays', { check_in: '2027-01-05', check_out: '2027-01-05' }).check_in).toBeUndefined();
    expect(params('stays', { check_in: '2027-01-05', check_out: '2027-01-08', guests: '4 guests' })).toMatchObject({ check_in: '2027-01-05', check_out: '2027-01-08', guests: '4' });
  });

  it('counts on the button in plain words', () => {
    expect(searchLabel('land', 3)).toBe('Show 3 plots');
    expect(searchLabel('land', 1)).toBe('Show 1 plot');
    expect(searchLabel('buy', 0)).toBe('No matches, clear filters');
    expect(searchLabel('rent', null)).toBe('Search rentals');
  });
});

describe('counties', () => {
  it('lists all 47 once, popular ones first', () => {
    const list = countiesForPicker();
    expect(list).toHaveLength(47);
    expect(new Set(list).size).toBe(47);
    expect(list.slice(0, 8)).toEqual(POPULAR_COUNTIES);
    expect(list.slice(8)).toEqual([...list.slice(8)].sort());
    expect(KENYA_COUNTIES).toHaveLength(47);
  });

  it('matches however it is typed', () => {
    expect(countyByName('trans nzoia')).toBe('Trans-Nzoia');
    expect(countyByName('MURANGA')).toBe("Murang'a");
    expect(countyByName('Thika')).toBeNull();
    expect(countyByName('')).toBeNull();
    expect(countiesMatching('nya')).toEqual(['Nyamira', 'Nyandarua', 'Kirinyaga']);
  });
});

describe('parseAcres', () => {
  it.each([
    ['0.125', 0.125], ['1/8 acre', 0.125], ['1 1/2 acres', 1.5], ['½ acre', 0.5], ['1½ acres', 1.5], ['2 acres', 2], ['5-acre', 5], [3, 3],
    ['50x100', 0.1148], ['50 x 100 ft', 0.1148], ['50 by 100', 0.1148], ['40×80', 0.0735], ['15m x 30m', 0.1112],
    ['1 ha', 2.4711], ['0.5 hectares', 1.2355], ['1,000 sqm', 0.2471], ['500 m²', 0.1236], ['5000 sq ft', 0.1148],
  ])('reads %s as %s acres', (text, acres) => { expect(parseAcres(text)).toBeCloseTo(acres, 3); });

  it.each(['', null, undefined, 'big', '3 bedroom', '0', '1/0 acre', 'ready title'])('leaves %s unread', text => {
    expect(parseAcres(text)).toBeNull();
  });
});

describe('property tour', () => {
  it('puts photos in walking order, whatever order they were added', () => {
    let row = { type: 'rent', tour_photos: '[]' };
    for (const stop of ['extra-1', 'bedroom', 'gate', 'living']) row = { ...row, tour_photos: withTourPhoto(row, { stop, label: 'Kitchen', url: `https://x/${stop}.jpg` }) };
    expect(tourPhotos(row).map(p => p.label)).toEqual(['Gate', 'Table room', 'Bedroom', 'Kitchen']);
    row = { ...row, tour_photos: withTourPhoto(row, { stop: 'gate', url: 'https://x/new.jpg' }) };
    expect(tourPhotos(row)[0].url).toBe('https://x/new.jpg');
    expect(withoutTourPhoto(row, 'gate').map(p => p.stop)).toEqual(['living', 'bedroom', 'extra-1']);
  });

  it('keeps land and home stops apart and survives bad data', () => {
    expect(isTourStop('land', 'road')).toBe(true);
    expect(isTourStop('land', 'bedroom')).toBe(false);
    expect(isTourStop('rent', 'extra-11')).toBe(false);
    expect(hasTour({ type: 'land', tour_photos: [{ stop: 'bedroom', url: 'x' }] })).toBe(false);
    expect(hasTour({ type: 'buy', tour_photos: 'not json' })).toBe(false);
    expect(hasTour({ type: 'buy' })).toBe(false);
  });
});

describe('agent links', () => {
  it('routes /agent/12 and nothing else', () => {
    expect(pathToRoute('/agent/12')).toEqual({ id: 'agent', agentId: 12 });
    expect(agentIdFromPath('/agent/0')).toBeNull();
    expect(agentIdFromPath('/agents')).toBeNull();
    expect(pathToRoute('/agent-dashboard').id).toBe('agent-dashboard');
  });
  it('says sales come from the agent', () => {
    expect(agentSalesText(12)).toBe('12 properties sold, reported by agent');
    expect(agentSalesText(1)).toBe('1 property sold, reported by agent');
    expect(agentSalesText(0)).toBe('Sales not added yet');
  });
});
