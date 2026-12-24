import { describe, it, expect } from 'vitest';
import { pageToPath, pathToRoute, personaEntryAction, ROLE_DASHBOARD_PAGES, homeRolesVisible } from '../src/js/routing.js';
import { slugify, countyFromSlug } from '../shared/site-pages.js';

describe('county addresses', () => {
  it('turn every county into an address and back into its exact name', () => {
    for (const c of ['Uasin Gishu', "Murang'a", 'Trans-Nzoia', 'Nairobi']) expect(countyFromSlug(slugify(c))).toBe(c);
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

  it('reads a town, a trade and a guide from the address', () => {
    expect(pathToRoute('/for-rent/kitengela')).toEqual({ id: 'properties', mode: 'rent', county: null, place: 'Kitengela' });
    expect(pathToRoute('/stays/ol-kalou')).toEqual({ id: 'stays', place: 'Ol Kalou', slug: 'ol-kalou' });
    expect(pathToRoute('/land/murang-a')).toEqual({ id: 'land', county: "Murang'a", slug: 'murang-a' });
    expect(pathToRoute('/services/plumbing')).toMatchObject({ id: 'services', skill: { value: 'plumbing' } });
    expect(pathToRoute('/blog/kmrc-home-loans')).toEqual({ id: 'blog', articleId: 'b3' });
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

describe('personaEntryAction ("Get Started as <role>" cards)', () => {
  it('sends a guest to signup', () => {
    expect(personaEntryAction('host', null)).toEqual({ action: 'signup' });
    expect(personaEntryAction('host', undefined)).toEqual({ action: 'signup' });
  });

  it('sends a signed-in user to their own dashboard when the card matches their role', () => {
    expect(personaEntryAction('host', { role: 'host' })).toEqual({ action: 'dashboard', page: 'host-dashboard' });
    expect(personaEntryAction('agent', { role: 'agent' })).toEqual({ action: 'dashboard', page: 'agent-dashboard' });
    expect(personaEntryAction('landlord', { role: 'landlord' })).toEqual({ action: 'dashboard', page: 'landlord-dashboard' });
    expect(personaEntryAction('provider', { role: 'provider' })).toEqual({ action: 'dashboard', page: 'provider-dashboard' });
  });

  it('denies access, naming both roles, when an agent clicks the host card', () => {
    expect(personaEntryAction('host', { role: 'agent' })).toEqual({
      action: 'deny',
      message: "Your Agent account doesn't have access to the Host Dashboard.",
    });
  });

  it('denies every mismatched role pairing rather than routing to any dashboard', () => {
    const cardRoles = ['agent', 'landlord', 'host', 'provider'];
    const userRoles = Object.values(ROLE_DASHBOARD_PAGES); // buyer, agent, landlord, provider, host, admin
    for (const card of cardRoles) {
      for (const role of userRoles) {
        const result = personaEntryAction(card, { role });
        if (role === card) {
          expect(result.action).toBe('dashboard');
        } else {
          expect(result.action).toBe('deny');
          expect(result.page).toBeUndefined();
          expect(result.message).toMatch(/doesn't have access to the (Agent|Landlord|Host|Provider) Dashboard\.$/);
        }
      }
    }
  });

  it('names buyers, admins and service providers correctly', () => {
    expect(personaEntryAction('landlord', { role: 'buyer' }).message).toBe("Your Buyer account doesn't have access to the Landlord Dashboard.");
    expect(personaEntryAction('host', { role: 'admin' }).message).toBe("Your Admin account doesn't have access to the Host Dashboard.");
    expect(personaEntryAction('agent', { role: 'provider' }).message).toBe("Your Service Provider account doesn't have access to the Agent Dashboard.");
  });

  it('still denies, without inventing a role name, for an unrecognised role', () => {
    expect(personaEntryAction('host', { role: 'mystery' })).toEqual({
      action: 'deny',
      message: "Your account doesn't have access to the Host Dashboard.",
    });
  });
});

describe('homeRolesVisible (the homepage "Who OMARI is for" cards)', () => {
  it('shows them to a signed-out visitor with no saved session', () => {
    expect(homeRolesVisible(null, false)).toBe(true);
  });
  it('hides them from anyone signed in', () => {
    expect(homeRolesVisible({ role: 'buyer' }, true)).toBe(false);
    expect(homeRolesVisible({ role: 'agent' }, false)).toBe(false);
  });
  it('hides them while a saved session is still being restored, so they never flash', () => {
    expect(homeRolesVisible(null, true)).toBe(false);
  });
});
