// ── Landlord Portal — pure presentation logic ───────────────────────────
// No DOM/window access, so it can be unit-tested without importing app.js's
// side-effect bundle. Same pattern as routing.js, rendering.js and
// ai-assistant.js; app.js turns these plain objects into markup.
//
// WI-22. Two things in the portal told every landlord something untrue:
//
//  1. A hardcoded banner reading "Portfolio Manager · Active Subscription ·
//     Renews May 1, 2026". The real subscription state was already being
//     fetched (GET /api/landlord/subscription) but rendered into a different
//     element in Settings, so the dashboard's copy was simply false for anyone
//     who had never subscribed -- telling them they were paying for something
//     they weren't. subscriptionBanner() is now the single decision for both.
//
//  2. A topbar subtitle reading "Good morning, James · April 2026" -- someone
//     else's first name and a fixed month. ldpNav() always computed the real
//     greeting, but openLandlordPortal() never calls ldpNav(), so the portal
//     opened on the static markup and kept it until the landlord clicked a nav
//     item. topbarFor() is now shared by the initial render and every nav.

// What the dashboard subscription banner should say.
//
// `state` is 'ok' when the API answered and 'error' when it did not. An error
// deliberately renders a visible "unknown" rather than hiding the banner:
// showing nothing is how the stale "Active" went unnoticed for so long, and
// silently implying either answer is the bug this work item exists to remove.
export function subscriptionBanner(state, sub) {
  if (state === 'error') {
    return {
      status: 'unknown',
      badge: 'Subscription',
      title: 'Status unavailable',
      detail: "Couldn't reach the server to check your subscription — rent collection is unaffected.",
      action: null,
    };
  }

  if (sub && sub.active) {
    const amount = Number(sub.amount);
    const hasAmount = Number.isFinite(amount) && amount > 0;
    // A missing next_charge_at is left out entirely rather than filled with a
    // guessed renewal date -- an invented date here is exactly what the old
    // hardcoded "Renews May 1, 2026" was.
    const next = sub.next_charge_at ? formatDate(sub.next_charge_at) : null;
    return {
      status: 'active',
      badge: 'Rent Collection Premium',
      title: 'Active subscription' + (next ? ' · next charge ' + next : ''),
      detail: (hasAmount ? 'KES ' + amount.toLocaleString() + '/month. ' : '')
        + 'Manage or cancel it under Settings.',
      action: 'manage',
    };
  }

  return {
    status: 'inactive',
    badge: 'Free',
    title: 'No active subscription',
    detail: 'Rent collection works without one — the premium is a recurring fee, not a feature unlock.',
    action: 'plans',
  };
}

function formatDate(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('en-KE', { year: 'numeric', month: 'short', day: 'numeric' });
}

const TITLES = {
  'ldp-dashboard': 'Landlord Dashboard',
  'ldp-properties': 'My Properties',
  'ldp-tenants': 'Tenants',
  'ldp-rent': 'Rent Collection',
  'ldp-income-statement': 'Income Statement',
  'ldp-analytics': 'Analytics',
  'ldp-maintenance': 'Maintenance Requests',
  'ldp-messages-v': 'Messages',
  'ldp-docs': 'Documents',
  'ldp-settings': 'Settings',
};

function plural(n, singular, pluralForm) {
  return n === 1 ? singular : pluralForm;
}

/**
 * Topbar title + subtitle for one portal view.
 *
 * @param {string} viewId
 * @param {object} ctx
 *   ctx.userName        the signed-in landlord's full name (falsy -> neutral greeting)
 *   ctx.overview        { total_properties, monthly_income, outstanding }
 *   ctx.tenants         landlord's tenant rows
 *   ctx.maintenance     landlord's maintenance rows
 *   ctx.unreadMessages  count of unread threads
 *   ctx.now             injectable Date, so the greeting's month is testable
 * @returns {{title: string, sub: string}|null}
 */
export function topbarFor(viewId, ctx) {
  if (!TITLES[viewId]) return null;
  ctx = ctx || {};
  const overview = ctx.overview || {};
  const tenants = Array.isArray(ctx.tenants) ? ctx.tenants : [];
  const maintenance = Array.isArray(ctx.maintenance) ? ctx.maintenance : [];
  const total = Number(overview.total_properties) || 0;
  const income = Number(overview.monthly_income) || 0;
  const outstanding = Number(overview.outstanding) || 0;
  const openMaint = maintenance.filter(m => m.status !== 'completed' && m.status !== 'done').length;
  const activeTenants = tenants.filter(t => t.status === 'active').length;
  const now = ctx.now instanceof Date ? ctx.now : new Date();

  // "there" when the session has no name yet -- neutral and true, rather than
  // the previous hardcoded "James".
  const firstName = String(ctx.userName || '').trim().split(/\s+/)[0] || 'there';

  const subs = {
    'ldp-dashboard': 'Good day, ' + firstName + ' · ' + now.toLocaleDateString('en-KE', { month: 'long', year: 'numeric' }),
    'ldp-properties': total + ' ' + plural(total, 'property', 'properties') + ' listed',
    'ldp-tenants': activeTenants + ' active tenant(s) across ' + total + ' ' + plural(total, 'property', 'properties'),
    'ldp-rent': 'KES ' + income.toLocaleString() + ' collected · KES ' + outstanding.toLocaleString() + ' outstanding',
    'ldp-income-statement': 'Monthly income vs. expenses, per property',
    'ldp-analytics': 'Income, occupancy, and yield trends',
    'ldp-maintenance': openMaint + ' open request(s)',
    'ldp-messages-v': 'Inbox · ' + (Number(ctx.unreadMessages) || 0) + ' unread',
    'ldp-docs': 'Leases, receipts, compliance documents',
    'ldp-settings': 'Account & notification preferences',
  };

  return { title: TITLES[viewId], sub: subs[viewId] || '' };
}
