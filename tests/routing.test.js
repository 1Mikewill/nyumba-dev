import { describe, it, expect } from 'vitest';
import { slugifyCounty, unslugifyCounty, pageToPath, pathToRoute } from '../src/js/routing.js';

describe('slugifyCounty / unslugifyCounty', () => {
  it('slugifies a multi-word county name', () => {
    expect(slugifyCounty('Uasin Gishu')).toBe('uasin-gishu');
  });

  it('strips punctuation and collapses separators', () => {
    expect(slugifyCounty("Murang'a")).toBe('murang-a');
  });

  it('round-trips a simple county name through slugify/unslugify', () => {
    expect(unslugifyCounty(slugifyCounty('Nairobi'))).toBe('Nairobi');
  });

  it('unslugifies a hyphenated slug back to title case', () => {
    expect(unslugifyCounty('trans-nzoia')).toBe('Trans Nzoia');
  });
});

describe('pageToPath', () => {
  it('maps home to the root path', () => {
    expect(pageToPath('home')).toBe('/');
  });

  it('maps any other page id to /id', () => {
    expect(pageToPath('stays')).toBe('/stays');
  });
});

describe('pathToRoute', () => {
  it('maps the root path to home', () => {
    expect(pathToRoute('/')).toEqual({ id: 'home' });
    expect(pathToRoute('')).toEqual({ id: 'home' });
  });

  it('parses /for-sale with no county', () => {
    expect(pathToRoute('/for-sale')).toEqual({ id: 'properties', mode: 'buy', county: null });
  });

  it('parses /for-rent with a county slug, unslugifying it', () => {
    expect(pathToRoute('/for-rent/uasin-gishu')).toEqual({ id: 'properties', mode: 'rent', county: 'Uasin Gishu' });
  });

  it('tolerates a trailing slash', () => {
    expect(pathToRoute('/for-sale/kiambu/')).toEqual({ id: 'properties', mode: 'buy', county: 'Kiambu' });
  });

  it('falls back to a plain page id for any other path', () => {
    expect(pathToRoute('/agents')).toEqual({ id: 'agents' });
    expect(pathToRoute('/market/')).toEqual({ id: 'market' });
  });

  it('is the inverse of pageToPath for simple page ids', () => {
    expect(pathToRoute(pageToPath('services'))).toEqual({ id: 'services' });
  });
});
