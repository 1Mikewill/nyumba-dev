import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { subscriptionBanner, topbarFor } from '../src/js/landlord-portal.js';

// WI-22 Phase 3. Three things told users something untrue about their own
// account, and none of them was driven by any code -- they were literals in
// markup that no function ever overwrote:
//
//   * landlord-dashboard.js: "Portfolio Manager · Active Subscription ·
//     Renews May 1, 2026" -- shown to every landlord, subscribed or not.
//   * landlord-dashboard.js: "Good morning, James · April 2026" -- someone
//     else's first name and a fixed month, shown until the landlord clicked a
//     nav item (openLandlordPortal() never calls ldpNav()).
//   * agent-dashboard.js: "⭐ 4.8" response score with an 85% bar, and five
//     hardcoded per-area price movements -- identical for every agent.

describe('subscription banner (WI-22)', () => {
  it('never says "Active" for a landlord with no subscription', () => {
    const b = subscriptionBanner('ok', { active: false, amount: null, next_charge_at: null });
    expect(b.status).toBe('inactive');
    // Must not *claim* an active subscription. Asserted as "does not begin with
    // Active" rather than "does not contain the words", since the honest
    // inactive copy is "No active subscription" and contains them by design.
    expect(b.title).not.toMatch(/^Active/i);
    expect(b.title).toBe('No active subscription');
    expect(b.badge).not.toMatch(/Portfolio Manager/);
    // The specific fabrication that used to be on screen.
    expect(JSON.stringify(b)).not.toMatch(/Renews May 1, 2026/);
  });

  it('treats a missing subscription record the same as inactive', () => {
    for (const sub of [null, undefined, {}]) {
      const b = subscriptionBanner('ok', sub);
      expect(b.status).toBe('inactive');
      expect(b.title).toBe('No active subscription');
    }
  });

  it('reports a real active subscription with its real amount and renewal date', () => {
    const b = subscriptionBanner('ok', {
      active: true, amount: 1500, next_charge_at: '2026-10-01T00:00:00.000Z',
    });
    expect(b.status).toBe('active');
    expect(b.title).toMatch(/Active subscription/);
    expect(b.title).toMatch(/next charge/);
    expect(b.title).toMatch(/2026/);
    expect(b.detail).toContain('KES 1,500/month');
  });

  it('omits the renewal date entirely when the API has none, rather than inventing one', () => {
    const b = subscriptionBanner('ok', { active: true, amount: 1500, next_charge_at: null });
    expect(b.status).toBe('active');
    expect(b.title).toBe('Active subscription');
    expect(b.title).not.toMatch(/next charge/);
    // An invented renewal date is precisely what the old hardcoded banner was.
    expect(b.title).not.toMatch(/\d{4}/);
  });

  it('omits the price when the amount is missing or zero', () => {
    for (const amount of [null, 0, undefined, 'nonsense']) {
      const b = subscriptionBanner('ok', { active: true, amount, next_charge_at: null });
      expect(b.detail).not.toMatch(/KES/);
    }
  });

  it('shows an explicit "unknown" on an API error instead of implying either answer', () => {
    const b = subscriptionBanner('error');
    expect(b.status).toBe('unknown');
    expect(b.title).toMatch(/unavailable/i);
    expect(b.title).not.toMatch(/active/i);
    // Must still render something -- hiding it is how the stale banner survived.
    expect(b.detail.length).toBeGreaterThan(10);
  });
});

describe('landlord portal topbar (WI-22)', () => {
  const ctx = {
    userName: 'Grace Wanjiku',
    overview: { total_properties: 3, monthly_income: 135000, outstanding: 45000 },
    tenants: [{ status: 'active' }, { status: 'active' }, { status: 'ended' }],
    maintenance: [{ status: 'open' }, { status: 'completed' }],
    unreadMessages: 2,
    now: new Date('2026-09-15T00:00:00.000Z'),
  };

  it('greets the actual signed-in landlord, not "James"', () => {
    const t = topbarFor('ldp-dashboard', ctx);
    expect(t.sub).toContain('Grace');
    expect(t.sub).not.toContain('James');
  });

  it('uses the current month, not a hardcoded one', () => {
    const t = topbarFor('ldp-dashboard', ctx);
    expect(t.sub).toContain('September');
    expect(t.sub).toContain('2026');
    expect(t.sub).not.toContain('April');
  });

  it('falls back to a neutral greeting when the session has no name', () => {
    for (const userName of [null, '', undefined, '   ']) {
      const t = topbarFor('ldp-dashboard', { ...ctx, userName });
      expect(t.sub).toMatch(/Good day, there/);
      expect(t.sub).not.toContain('James');
    }
  });

  it('derives the other views from the real portfolio figures', () => {
    expect(topbarFor('ldp-properties', ctx).sub).toBe('3 properties listed');
    expect(topbarFor('ldp-tenants', ctx).sub).toBe('2 active tenant(s) across 3 properties');
    expect(topbarFor('ldp-rent', ctx).sub).toBe('KES 135,000 collected · KES 45,000 outstanding');
    expect(topbarFor('ldp-maintenance', ctx).sub).toBe('1 open request(s)');
    expect(topbarFor('ldp-messages-v', ctx).sub).toBe('Inbox · 2 unread');
  });

  it('pluralises a single property correctly', () => {
    const one = { ...ctx, overview: { total_properties: 1, monthly_income: 0, outstanding: 0 } };
    expect(topbarFor('ldp-properties', one).sub).toBe('1 property listed');
  });

  it('does not throw on an empty context', () => {
    expect(() => topbarFor('ldp-dashboard', {})).not.toThrow();
    expect(() => topbarFor('ldp-rent')).not.toThrow();
    expect(topbarFor('ldp-rent', {}).sub).toBe('KES 0 collected · KES 0 outstanding');
  });

  it('returns null for an unknown view rather than a blank topbar', () => {
    expect(topbarFor('not-a-view', ctx)).toBeNull();
  });

  // WI-35: the Income Statement view is a new nav destination, not a variant
  // of an existing one -- it needs its own entry in TITLES/subs or ldpNav()
  // would silently paint no title/subtitle when a landlord opens it.
  it('has a real title and subtitle for the new Income Statement view', () => {
    const t = topbarFor('ldp-income-statement', ctx);
    expect(t).not.toBeNull();
    expect(t.title).toBe('Income Statement');
    expect(t.sub.length).toBeGreaterThan(0);
  });
});

// These assert on the shipped markup itself. The values below were never
// produced by a function -- they were literals sitting in the page, which is
// exactly why nobody noticed they were wrong. A behavioural test cannot catch
// their return; reading the source can.
describe('no fabricated literals remain in dashboard markup (WI-22)', () => {
  const read = p => fs.readFileSync(path.join(process.cwd(), p), 'utf8');

  // Strip BOTH comment forms before asserting. The notes explaining each
  // removal necessarily quote the thing that was removed, and they live as
  // JS comments above the render function rather than as HTML comments inside
  // the template literal -- because a comment inside a template literal is
  // string data, ships to the browser, and lands in the live DOM. Only the
  // template's actual markup is what these assertions are about.
  const markupOf = (p, mustContain) => {
    const markup = read(p)
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    // Guard against the stripping silently eating the markup and turning every
    // not.toContain() below into a vacuous pass.
    expect(markup).toContain(mustContain);
    return markup;
  };

  it('landlord dashboard no longer hardcodes a subscription or a greeting', () => {
    const markup = markupOf('src/js/pages/landlord-dashboard.js', 'ldp-sub-banner');
    expect(markup).not.toContain('Active Subscription');
    expect(markup).not.toContain('Renews May 1, 2026');
    expect(markup).not.toContain('Good morning, James');
    expect(markup).not.toMatch(/Portfolio Manager/);
    // A second hardcoded count in the Messages view header.
    expect(markup).not.toContain('Inbox · 2 unread');
  });

  // WI-34: the bell fired a hardcoded "3 notifications - all read" toast
  // wired to nothing; the five Settings checkboxes rendered fixed `checked`
  // state and "Save" persisted nothing; Recent Activity was a static
  // "coming soon" string. All three are now backed by real data.
  it('the notification bell is wired to the real endpoint, not a fake toast', () => {
    const markup = markupOf('src/js/pages/landlord-dashboard.js', 'ldp-notif-panel');
    expect(markup).not.toMatch(/3 notifications - all read/);
    expect(markup).toMatch(/ldpToggleNotifications/);
  });

  it('notification preference checkboxes no longer hardcode `checked` or fake-save', () => {
    const markup = markupOf('src/js/pages/landlord-dashboard.js', 'ldp-pref-rent_payment_received');
    expect(markup).not.toMatch(/Notification preferences saved ✓/);
    for (const key of ['rent_payment_received', 'rent_overdue_alert', 'maintenance_request', 'new_tenant_message', 'lease_expiry']) {
      expect(markup).toContain(`id="ldp-pref-${key}"`);
      // None of the five may ship with a hardcoded checked attribute -- real
      // state comes from GET /api/landlord/notification-preferences instead.
      const tagMatch = markup.match(new RegExp(`<input[^>]*id="ldp-pref-${key}"[^>]*>`));
      expect(tagMatch, `checkbox for ${key} should exist`).toBeTruthy();
      expect(tagMatch[0]).not.toMatch(/checked/);
    }
    expect(markup).toMatch(/ldpSaveNotificationPreferences/);
  });

  it('Recent Activity is a real feed, not a "coming soon" placeholder', () => {
    const markup = markupOf('src/js/pages/landlord-dashboard.js', 'ldp-activity-feed');
    expect(markup).not.toMatch(/Activity feed coming soon/);
  });

  // WI-35: the Income Statement view's year/property pickers and its
  // "Export CSV" button must actually call the real loader/exporter, not just
  // sit there as inert markup the way the old notification checkboxes and
  // activity card once did.
  it('Income Statement view is wired to the real load/export functions, not inert markup', () => {
    const markup = markupOf('src/js/pages/landlord-dashboard.js', 'ldp-income-statement');
    expect(markup).toMatch(/id="ldp-is-year"[^>]*onchange="ldpLoadIncomeStatement\(\)"/);
    expect(markup).toMatch(/id="ldp-is-property"[^>]*onchange="ldpLoadIncomeStatement\(\)"/);
    expect(markup).toMatch(/onclick="ldpExportIncomeStatementCsv\(\)"/);
    expect(markup).toMatch(/ldpNav\(this,'ldp-income-statement'\);ldpLoadIncomeStatement\(\)/);
  });

  it('agent dashboard no longer hardcodes a response score or price trends', () => {
    const markup = markupOf('src/js/pages/agent-dashboard.js', 'cma-comparables');
    expect(markup).not.toContain('⭐ 4.8');
    expect(markup).not.toContain('id="response-score"');
    expect(markup).not.toContain('id="price-trends-list"');
    // The five invented per-area movements agents were quoting to clients.
    for (const pct of ['+3.2%', '-1.4%', '+7.1%', '+5.6%', '+8.2%']) {
      expect(markup).not.toContain(pct);
    }
  });

  // This test was originally named "keeps the real CMA panel, which derives
  // from live listings". That was wrong: runCMAReport() in src/js/app.js is
  // explicitly "// Mock market data" and renders a fabricated "OMARI Market
  // Index Q2 2026". The assertion itself is still worth keeping -- removing
  // the price-trends card next to this panel must not take the panel with it --
  // but it asserts structure, not honesty, and the name now says so.
  it('removing the price-trends card left the CMA panel structurally intact', () => {
    const src = read('src/js/pages/agent-dashboard.js');
    expect(src).toContain('cma-comparables');
  });
});

// 2026-12-21: the dashboard's occupancy card divided tenants by properties,
// so one tenant in a 10-unit building showed 100%.
describe('occupancyFigures', () => {
  it('counts units, not properties', async () => {
    const { occupancyFigures } = await import('../src/js/landlord-portal.js');
    expect(occupancyFigures({ total_properties: 1, total_units: 10, occupied_units: 1 })).toEqual({ total: 10, occupied: 1, vacant: 9, pct: 10 });
  });
  it('never reads above 100% and handles no units', async () => {
    const { occupancyFigures } = await import('../src/js/landlord-portal.js');
    expect(occupancyFigures({ total_units: 2, occupied_units: 3 }).pct).toBe(100);
    expect(occupancyFigures({ total_units: 0, occupied_units: 0 })).toEqual({ total: 0, occupied: 0, vacant: 0, pct: 0 });
    expect(occupancyFigures({ total_properties: 4, occupied_units: 2 }).pct).toBe(50);
  });
});
