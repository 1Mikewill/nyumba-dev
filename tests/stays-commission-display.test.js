import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  DEFAULT_STAY_COMMISSION_RATE, AIRBNB_BENCHMARK_RATE, formatRatePct,
} from '../shared/commission-rates.js';
import * as serverRates from '../server/commissionRates.js';
import { kraYearRange } from '../src/js/pages/stays.js';

// WI-22 Phase 4. M6 in the backend architecture audit found four places
// disagreeing about OMARI's stay commission, with only the ledger (3%) moving
// real money. The public Stays page was a fifth, and the loudest: its banner
// advertised "8-10% commission" and a bare "8%" tile, while further down the
// SAME page it told hosts they pay "only 3% commission (vs 8-10% standard)" --
// quoting OMARI's real rate as a discount off a rate OMARI has never charged.
//
// It also promised "Instant M-Pesa payouts" and a "24h" payout tile, when
// server/ledger.js's HOLD_POLICY releases a stay booking at 'check_in'; and
// headlined "Save up to KES 180,000/year vs Airbnb", a figure that only holds
// for a ~KES 7,900/night listing at the unsourced 42% occupancy constant in
// stays_ext.js.

const read = p => fs.readFileSync(path.join(process.cwd(), p), 'utf8');
// The fabrications only ever existed as literals in markup, so the source is
// where they have to be pinned -- a behavioural test cannot catch their return.
// Comments are stripped first so the explanations of what was removed don't
// themselves trip the assertions.
const staysMarkup = () => read('src/js/pages/stays.js')
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/^\s*\/\/.*$/gm, '');

describe('commission constants are shared, not duplicated (WI-22)', () => {
  it('the server re-exports the identical shared constants', () => {
    // If someone re-adds a separate literal to server/commissionRates.js, the
    // two halves of the app can drift apart again -- which is exactly M6.
    expect(serverRates.DEFAULT_STAY_COMMISSION_RATE).toBe(DEFAULT_STAY_COMMISSION_RATE);
    expect(serverRates.AIRBNB_BENCHMARK_RATE).toBe(AIRBNB_BENCHMARK_RATE);
  });

  it('the shared module matches what the ledger actually charges', () => {
    // 4% since the December 2026 fee change (3% before it).
    expect(DEFAULT_STAY_COMMISSION_RATE).toBe(0.04);
  });

  it('the shared module has no imports, so it is safe in a browser bundle', () => {
    // The whole reason these constants were lifted out of server/: that file
    // has db-taking helpers, and the day someone adds `import { db }` to it, a
    // client-side import would drag knex and pg into the browser bundle.
    const src = read('shared/commission-rates.js').replace(/^\s*\/\/.*$/gm, '');
    expect(src).not.toMatch(/^\s*import\s/m);
    expect(src).not.toMatch(/require\(/);
  });

  it('formats a rate for display without callers re-deriving the percentage', () => {
    expect(formatRatePct(0.03)).toBe('3%');
    expect(formatRatePct(0.18)).toBe('18%');
    expect(formatRatePct(0.97)).toBe('97%');
    expect(formatRatePct(0.025)).toBe('2.5%');
    expect(formatRatePct('nonsense')).toBe('');
  });
});

describe('stays page quotes the real commission (WI-22)', () => {
  it('derives its commission figures instead of hardcoding them', () => {
    const src = read('src/js/pages/stays.js');
    expect(src).toMatch(/from '\.\.\/\.\.\/\.\.\/shared\/commission-rates\.js'/);
    expect(src).toContain('formatRatePct(DEFAULT_STAY_COMMISSION_RATE)');
  });

  it('no longer advertises a commission rate OMARI does not charge', () => {
    const markup = staysMarkup();
    expect(markup).not.toMatch(/8[–-]10%/);
    expect(markup).not.toMatch(/>8%</);
    // Even the *correct* number must not be typed -- a hardcoded "3%" is the
    // same defect, just currently agreeing with reality by luck.
    expect(markup).not.toMatch(/>3% commission</);
    expect(markup).not.toMatch(/vs 8/);
  });

  it('no longer promises a payout speed the ledger does not honour', () => {
    const markup = staysMarkup();
    expect(markup).not.toContain('Instant M-Pesa payouts');
    expect(markup).not.toMatch(/>24h</);
  });

  it('no longer headlines an invented annual saving', () => {
    const markup = staysMarkup();
    expect(markup).not.toContain('180,000');
    expect(markup).not.toMatch(/Save up to KES/);
  });
});

describe('KRA tax-report year picker (WI-22)', () => {
  it('offers the current tax year, which the old hardcoded list could not', () => {
    const years = kraYearRange(new Date('2026-09-15T00:00:00Z'));
    expect(years).toContain(2026);
    expect(years[0]).toBe(2026); // newest first, so it is the default selection
  });

  it('covers the current year plus an amendment window, newest first', () => {
    expect(kraYearRange(new Date('2026-09-15T00:00:00Z'))).toEqual([2026, 2025, 2024, 2023]);
  });

  it('rolls over on its own instead of going stale', () => {
    // The original bug was a list that could not move. This one must.
    expect(kraYearRange(new Date('2027-01-01T00:00:00Z'))).toEqual([2027, 2026, 2025, 2024]);
    expect(kraYearRange(new Date('2030-06-30T00:00:00Z'))[0]).toBe(2030);
  });

  it('defaults to the real current year when given no date', () => {
    expect(kraYearRange()[0]).toBe(new Date().getFullYear());
  });

  it('the markup no longer pins the old hardcoded options', () => {
    // The KRA Tax Report itself moved from stays.js into the real Host
    // Dashboard (src/js/pages/host-dashboard.js) -- this guarantee now has
    // to hold there, not in the page it moved out of.
    const markup = read('src/js/pages/host-dashboard.js');
    expect(markup).not.toMatch(/<option value="2025">2025<\/option>/);
    expect(markup).not.toMatch(/<option value="2024">2024<\/option>/);
    expect(markup).toContain('${KRA_YEAR_OPTIONS}');
  });
});
