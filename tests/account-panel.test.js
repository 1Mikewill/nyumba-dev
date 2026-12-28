import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';
import { dashboardPageForRole } from '../src/js/routing.js';

// Guards the account panel that replaced the standalone account page. The Account
// button and the profile avatar in each dashboard both lead here, so these checks
// cover the role mapping, the old page being gone, and the rule that a save only
// says "saved" after the server has accepted it.

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (...p) => readFileSync(path.join(here, '..', ...p), 'utf8');

const indexHtml = read('index.html');
const panel = read('src', 'js', 'account-panel.js');
// SP() (and its account-redirect line, checked below) moved from app.js to
// router.js during WI-28, the page-router Phase 4 split.
const router = read('src', 'js', 'router.js');

describe('dashboardPageForRole', () => {
  it('sends each role to its own dashboard', () => {
    expect(dashboardPageForRole('agent')).toBe('agent-dashboard');
    expect(dashboardPageForRole('landlord')).toBe('landlord-dashboard');
    expect(dashboardPageForRole('provider')).toBe('provider-dashboard');
    expect(dashboardPageForRole('host')).toBe('host-dashboard');
    expect(dashboardPageForRole('admin')).toBe('admin-dashboard');
  });

  it('sends buyers, and any unknown role, to the buyer dashboard', () => {
    expect(dashboardPageForRole('buyer')).toBe('user-dashboard');
    expect(dashboardPageForRole('something-else')).toBe('user-dashboard');
    expect(dashboardPageForRole(undefined)).toBe('user-dashboard');
  });
});

describe('the standalone account page is gone', () => {
  it('no longer has an #account page in index.html', () => {
    expect(indexHtml).not.toMatch(/id="account" class="page"/);
  });

  it('redirects old #account navigation to the dashboard, and guests to sign-in', () => {
    expect(router).toMatch(/if\(id==='account'\) id = window\.currentUser \? dashboardPageForRole\(window\.currentUser\.role\) : 'signin';/);
  });

  it('nav Account button targets the role dashboard for signed-in users (auth.js)', () => {
    const auth = read('src', 'js', 'auth.js');
    expect(auth).toMatch(/const target = loggedIn \? dashboardPageForRole\(window\.currentUser\.role\) : 'signin';/);
  });
});

describe('profile avatar opens the account panel in every dashboard', () => {
  const pages = {
    'buyer (user-dashboard.js)': 'src/js/pages/user-dashboard.js',
    'agent (agent-dashboard.js)': 'src/js/pages/agent-dashboard.js',
    'provider (provider-dashboard.js)': 'src/js/pages/provider-dashboard.js',
    'landlord (landlord-dashboard.js)': 'src/js/pages/landlord-dashboard.js',
    'admin (admin-dashboard.js)': 'src/js/pages/admin-dashboard.js',
  };
  for (const [role, rel] of Object.entries(pages)) {
    it(`${role} has an avatar wired to openAccountPanel()`, () => {
      expect(read(...rel.split('/'))).toMatch(/onclick="openAccountPanel\(\)"/);
    });
  }
});

describe('account panel saves only what the server confirms', () => {
  it('saves name and phone through PUT /api/auth/me', () => {
    expect(panel).toMatch(/fetch\('\/api\/auth\/me', \{\s*method: 'PUT'/);
  });

  it('only says "saved" after a successful response', () => {
    const save = panel.slice(panel.indexOf('export async function saveAccountProfile'));
    const fetchAt = save.indexOf("fetch('/api/auth/me'");
    const okAt = save.indexOf('if (!res.ok)');
    const savedAt = save.indexOf("T('Profile saved");
    expect(fetchAt).toBeGreaterThan(-1);
    expect(okAt).toBeGreaterThan(fetchAt);
    expect(savedAt).toBeGreaterThan(okAt);
  });

  it('does not show the old fake confirmations', () => {
    expect(indexHtml).not.toMatch(/Profile updated successfully/);
    expect(indexHtml).not.toMatch(/Notification preferences saved/);
    expect(panel).not.toMatch(/Notification preferences saved/);
  });

  it('puts a news choice back to what the server has when saving fails', () => {
    const save = panel.slice(panel.indexOf('export async function saveNewsChoice'));
    expect(save.indexOf('if (!res.ok) throw')).toBeLessThan(save.indexOf("T('Saved')"));
    expect(save).toMatch(/box\.checked = !!window\.currentUser\?\.\[key\]/);
  });
});
