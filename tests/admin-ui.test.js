import { describe, it, expect } from 'vitest';
import {
  fmtKES, statCard, adminColorFor, adminLabelFor, adminIsAuthError,
  renderAdminTable, renderAdminPager, renderBreakdownChart, renderTrendChart,
  renderListingsByCountyChart, renderAdminListSummary,
} from '../src/js/admin-ui.js';

// WI-33. src/js/pages/admin-dashboard.js (1,993 lines, 12 near-identical
// load/render/act/tab sections) had none of its shared chart/table/pager
// helpers under test -- every one of them was reachable only by mounting the
// whole admin portal in a browser. Pulling them into src/js/admin-ui.js (same
// "pure logic extracted, thin orchestrator left behind" split as ai-assistant.js
// and landlord-portal.js before it) makes them importable on their own, so
// this is genuinely new coverage, not a relocation of existing tests.

describe('fmtKES', () => {
  it('formats a number with the KES prefix and thousands separators', () => {
    expect(fmtKES(1500)).toBe('KES 1,500');
    expect(fmtKES(1000000)).toBe('KES 1,000,000');
  });

  it('treats missing input (null/undefined/0) as zero rather than throwing', () => {
    expect(fmtKES(null)).toBe('KES 0');
    expect(fmtKES(undefined)).toBe('KES 0');
    expect(fmtKES(0)).toBe('KES 0');
  });

  // Pre-existing behavior, unchanged by this extraction: `n || 0` only
  // substitutes zero for a falsy n (null/undefined/0/''), so a genuinely
  // non-numeric-but-truthy value still reaches Number() and prints "KES
  // NaN" rather than being caught. Every real caller passes either a DB
  // numeric column or null/undefined, so this is dormant in practice --
  // logged as a pre-existing rough edge (WI-33 note), not fixed here since
  // this task is a pure extraction.
  it('does not sanitize a non-numeric truthy value (documents existing behavior)', () => {
    expect(fmtKES('nonsense')).toBe('KES NaN');
  });
});

describe('adminIsAuthError', () => {
  it('is true only for 401 and 403', () => {
    expect(adminIsAuthError(401)).toBe(true);
    expect(adminIsAuthError(403)).toBe(true);
  });

  it('is false for a real response status, including other error codes', () => {
    for (const status of [200, 404, 500, 0, undefined, null]) {
      expect(adminIsAuthError(status)).toBe(false);
    }
  });
});

describe('statCard', () => {
  it('renders the label and value, escaping both', () => {
    const html = statCard('<b>Users</b>', '<script>1</script>');
    expect(html).not.toContain('<b>Users</b>');
    expect(html).toContain('&lt;b&gt;Users&lt;/b&gt;');
    expect(html).not.toContain('<script>1</script>');
  });

  it('omits the sub line entirely when none is given, rather than an empty div', () => {
    const withSub = statCard('Listings', 5, 'none yet');
    const withoutSub = statCard('Listings', 5);
    expect(withSub).toContain('none yet');
    expect(withoutSub.match(/<div/g).length).toBe(withSub.match(/<div/g).length - 1);
  });

  it('renders opt-in overview cards with escaped summary chips', () => {
    const html = statCard('Total Users', 8, [{ label: '<b>agents</b>', value: 5 }], 'ad-metric-card');
    expect(html).toContain('class="ad-metric-card"');
    expect(html).toContain('class="ad-summary-chip"');
    expect(html).toContain('&lt;b&gt;agents&lt;/b&gt;');
    expect(html).toContain('<strong>5</strong>');
    expect(html).not.toContain('<b>agents</b>');
  });
});

describe('adminColorFor / adminLabelFor', () => {
  it('maps known statuses to their assigned color', () => {
    expect(adminColorFor('pending')).toBe('#C8A84B');
    expect(adminColorFor('live')).toBe('#2A9D8F');
    expect(adminColorFor('rejected')).toBe('#E63946');
  });

  it('falls back to a stable neutral color for an unlisted key, not undefined', () => {
    expect(adminColorFor('some_future_status')).toBe('#7C7264');
    expect(adminColorFor('some_future_status')).toBe(adminColorFor('some_future_status'));
  });

  it('turns boolean-shaped and underscored keys into readable labels', () => {
    expect(adminLabelFor('true')).toBe('Yes');
    expect(adminLabelFor('false')).toBe('No');
    expect(adminLabelFor('none')).toBe('None');
    expect(adminLabelFor('pending_approval')).toBe('pending approval');
  });
});

describe('renderAdminTable', () => {
  const headers = ['Name', 'Status'];

  it('shows the empty message and no table when there are no rows', () => {
    const html = renderAdminTable({ headers, rows: [] });
    expect(html).toContain('No records match this search/filter.');
    expect(html).not.toContain('<table');
  });

  it('uses a caller-supplied empty message', () => {
    const html = renderAdminTable({ headers, rows: [], emptyMessage: 'No pending licences.' });
    expect(html).toContain('No pending licences.');
  });

  it('numbers rows starting from offset + 1, not always from 1', () => {
    const rows = [['Row A', 'ok'], ['Row B', 'ok']];
    const first = renderAdminTable({ headers, rows, offset: 0 });
    const secondPage = renderAdminTable({ headers, rows, offset: 20 });
    expect(first).toContain('>1<');
    expect(first).toContain('>2<');
    expect(secondPage).toContain('>21<');
    expect(secondPage).toContain('>22<');
  });

  it('escapes header text but leaves pre-built cell HTML alone (rows are caller-escaped)', () => {
    const html = renderAdminTable({ headers: ['<b>H</b>'], rows: [['<strong>cell</strong>']] });
    expect(html).toContain('&lt;b&gt;H&lt;/b&gt;');
    expect(html).toContain('<strong>cell</strong>');
  });
});

describe('renderAdminPager', () => {
  it('disables Prev at offset 0 and Next once the last page is reached', () => {
    const first = renderAdminPager({ idPrefix: 'ad-x', offset: 0, limit: 20, total: 45 });
    expect(first).toContain('id="ad-x-prev"');
    expect(first).toMatch(/id="ad-x-prev"[^>]*disabled/);
    expect(first).not.toMatch(/id="ad-x-next"[^>]*disabled/);

    const last = renderAdminPager({ idPrefix: 'ad-x', offset: 40, limit: 20, total: 45 });
    expect(last).toMatch(/id="ad-x-next"[^>]*disabled/);

    // Exact-boundary case: offset + limit lands precisely on total (a page
    // ending exactly at the last record). Must still disable Next -- an
    // off-by-one here (>` instead of `>=`) would leave it clickable on a
    // page that already shows everything, requesting an empty next page.
    const exact = renderAdminPager({ idPrefix: 'ad-x', offset: 25, limit: 20, total: 45 });
    expect(exact).toMatch(/id="ad-x-next"[^>]*disabled/);
  });

  it('computes the from-to range, capping "to" at the real total', () => {
    const html = renderAdminPager({ idPrefix: 'ad-x', offset: 20, limit: 20, total: 25 });
    expect(html).toContain('21–25 of 25');
  });

  it('shows 0 of 0 rather than 1 of 0 for an empty result set', () => {
    const html = renderAdminPager({ idPrefix: 'ad-x', offset: 0, limit: 20, total: 0 });
    expect(html).toContain('0–0 of 0');
  });
});

describe('renderBreakdownChart', () => {
  it('shows a "no data yet" placeholder for an empty breakdown, not a blank chart', () => {
    const html = renderBreakdownChart({}, { title: 'By status' });
    expect(html).toContain('By status');
    expect(html).toContain('no data yet');
  });

  it('orders bars by count, largest first', () => {
    const html = renderBreakdownChart({ rejected: 2, live: 10, pending: 5 }, { title: 'By status' });
    const liveIdx = html.indexOf('live');
    const pendingIdx = html.indexOf('pending');
    const rejectedIdx = html.indexOf('rejected');
    expect(liveIdx).toBeGreaterThan(-1);
    expect(liveIdx).toBeLessThan(pendingIdx);
    expect(pendingIdx).toBeLessThan(rejectedIdx);
  });

  it('escapes a key that came back as arbitrary data', () => {
    const html = renderBreakdownChart({ '<img src=x>': 3 }, { title: 'By status' });
    expect(html).not.toContain('<img src=x>');
  });
});

describe('renderTrendChart', () => {
  it('renders nothing for an empty or missing trend', () => {
    expect(renderTrendChart([], { title: 'Bookings' })).toBe('');
    expect(renderTrendChart(null, { title: 'Bookings' })).toBe('');
  });

  it('totals the counts and includes the chart title', () => {
    const trend = [
      { day: '2026-09-01', count: 3 },
      { day: '2026-09-02', count: 5 },
    ];
    const html = renderTrendChart(trend, { title: 'Bookings, last 30 days', unitLabel: 'booking' });
    expect(html).toContain('Bookings, last 30 days');
    expect(html).toContain('8 total');
  });
});

describe('renderListingsByCountyChart', () => {
  it('shows a placeholder when there are no live listings yet', () => {
    const html = renderListingsByCountyChart({ data: [], total: 0 });
    expect(html).toContain('No live listings yet');
  });

  it('reports how many more counties exist beyond the shown rows', () => {
    const html = renderListingsByCountyChart({
      data: [{ county: 'Nairobi', count: 12 }, { county: 'Kiambu', count: 4 }],
      total: 9,
    });
    expect(html).toContain('Top 2 of 9 counties');
    expect(html).toContain('+ 7 more counties not shown');
  });

  it('escapes a county name that came back as arbitrary data', () => {
    const html = renderListingsByCountyChart({ data: [{ county: '<script>x</script>', count: 1 }], total: 1 });
    expect(html).not.toContain('<script>x</script>');
  });
});

describe('renderAdminListSummary', () => {
  it('omits the cards row entirely when no cards are given', () => {
    const html = renderAdminListSummary({});
    expect(html).toBe('');
  });

  it('includes a trend chart only when at least one day has a nonzero count', () => {
    const allZero = renderAdminListSummary({
      cards: [{ label: 'Matching', value: 0 }],
      trend: [{ day: '2026-09-01', count: 0 }],
      trendOpts: { title: 'Trend' },
    });
    expect(allZero).not.toContain('Trend');

    const hasData = renderAdminListSummary({
      cards: [{ label: 'Matching', value: 3 }],
      trend: [{ day: '2026-09-01', count: 3 }],
      trendOpts: { title: 'Trend' },
    });
    expect(hasData).toContain('Trend');
  });

  it('renders a breakdown panel for each entry supplied', () => {
    const html = renderAdminListSummary({
      breakdowns: [
        { data: { live: 2 }, title: 'By status' },
        { data: { agent: 1 }, title: 'By role' },
      ],
    });
    expect(html).toContain('By status');
    expect(html).toContain('By role');
  });
});
