// OMARI's subscription prices and free periods, shared by the server (what is
// charged and enforced) and the browser bundle (what dashboards show). Pure,
// with no imports, so either side can load it.
//
// Pricing (December 2026, from OMARI_Pricing_Model_Recommendation):
//   Agents:    listings, enquiries, messages and a profile are free, with 3
//              Property Request replies a month. Agent Pro is KES 2,500 a
//              month or KES 25,000 a year and adds unlimited replies, the CRM
//              pipeline, the viewing scheduler, listing stats and Pro
//              placement in Find an Agent. New agents get 60 days of Pro.
//   Landlords: the first unit is free forever. Units 2 to 20 cost KES 150
//              each a month and every unit above 20 costs KES 100, so there
//              is no price cliff. New landlords get 30 days free.
//   Providers: KES 500 a month (owner's decision 2026-12-19: providers pay a
//              subscription instead of OMARI taking commission on jobs).
//              New providers get 30 days free. Unpaid after that, a provider
//              takes no new requests until they pay.
//   Launch:    no agent or landlord is charged for a plan until the launch
//              free period ends. Its end date lives in platform_settings so
//              OMARI can move it (see server/billing.js). It covers these
//              subscriptions only: stays pay their fees from day one.

export const AGENT_PRO_MONTHLY_KES = 2500;
export const AGENT_PRO_YEARLY_KES = 25000;
export const AGENT_TRIAL_DAYS = 60;
export const FREE_AGENT_REQUEST_REPLIES_PER_MONTH = 3;

export const LANDLORD_TRIAL_DAYS = 30;
export const LANDLORD_FREE_UNITS = 1;
export const LANDLORD_UNIT_PRICE_KES = 150;
export const LANDLORD_UNIT_PRICE_BREAK = 20;
export const LANDLORD_LARGE_UNIT_PRICE_KES = 100;

export const PROVIDER_MONTHLY_KES = 500;
export const PROVIDER_TRIAL_DAYS = 30;

export const LAUNCH_FREE_MONTHS = 2;

export const BILLING_INTERVALS = ['month', 'year'];

// KES a month for a landlord managing `units` units: the first is free, units
// 2 to 20 are KES 150 each, and each unit above 20 is KES 100.
export function landlordMonthlyPrice(units) {
  const n = Math.max(0, Math.floor(Number(units) || 0));
  if (n <= LANDLORD_FREE_UNITS) return 0;
  const standard = Math.min(n, LANDLORD_UNIT_PRICE_BREAK) - LANDLORD_FREE_UNITS;
  const large = Math.max(0, n - LANDLORD_UNIT_PRICE_BREAK);
  return standard * LANDLORD_UNIT_PRICE_KES + large * LANDLORD_LARGE_UNIT_PRICE_KES;
}

export function agentProPrice(interval) {
  return interval === 'year' ? AGENT_PRO_YEARLY_KES : AGENT_PRO_MONTHLY_KES;
}

// ── Calendar dates as YYYY-MM-DD strings ─────────────────────────────────
// Billing runs on Kenyan calendar days, so dates are kept as plain strings
// and shifted in UTC, never through a machine's own time zone.

function parseYmd(ymd) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(ymd ?? ''));
  return m ? { y: Number(m[1]), mo: Number(m[2]), d: Number(m[3]) } : null;
}

export function isYmd(value) {
  const p = parseYmd(value);
  if (!p || String(value).length !== 10) return false;
  const t = new Date(Date.UTC(p.y, p.mo - 1, p.d));
  return t.getUTCFullYear() === p.y && t.getUTCMonth() === p.mo - 1 && t.getUTCDate() === p.d;
}

export function addDays(ymd, days) {
  const p = parseYmd(ymd);
  if (!p) return null;
  return new Date(Date.UTC(p.y, p.mo - 1, p.d + Number(days))).toISOString().slice(0, 10);
}

// Calendar months, clamped to the end of a shorter month (31 Jan + 1 month
// is 28 Feb or 29 Feb, never 3 March).
export function addMonths(ymd, months) {
  const p = parseYmd(ymd);
  if (!p) return null;
  const target = new Date(Date.UTC(p.y, p.mo - 1 + Number(months), 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(p.d, lastDay));
  return target.toISOString().slice(0, 10);
}

export function maxYmd(...dates) {
  return dates.filter(isYmd).sort().pop() || null;
}

// The last day a free period of `months` months starting on `startYmd`
// covers: 1 Dec + 2 months is free through 31 Jan.
export function freePeriodEnd(startYmd, months = LAUNCH_FREE_MONTHS) {
  return addDays(addMonths(startYmd, months), -1);
}

// Where one account's plan stands on `today`. Every date is inclusive: an
// account is covered on any day up to and including its covered_until.
//   plan:          'agent_pro', 'landlord' or 'provider'
//   freeUntil:     last day of the launch free period
//   accountStart:  the day the account was created (starts its trial)
//   paidThrough:   last day covered by a payment, or null
//   price:         what a month (agents) or this month (landlords) costs
export function planStatus({ plan, today, freeUntil, accountStart, paidThrough, price }) {
  const trialDays = plan === 'landlord' ? LANDLORD_TRIAL_DAYS : plan === 'provider' ? PROVIDER_TRIAL_DAYS : AGENT_TRIAL_DAYS;
  const trialEnds = isYmd(accountStart) ? addDays(accountStart, trialDays - 1) : null;
  const coveredUntil = maxYmd(freeUntil, trialEnds, paidThrough);
  let status;
  if (plan === 'landlord' && !(Number(price) > 0)) status = 'free_tier';
  else if (isYmd(freeUntil) && today <= freeUntil) status = 'launch';
  else if (isYmd(trialEnds) && today <= trialEnds) status = 'trial';
  else if (isYmd(paidThrough) && today <= paidThrough) status = 'paid';
  else status = 'due';
  return {
    status,
    active: status !== 'due',
    trial_ends: trialEnds,
    covered_until: coveredUntil,
    // Payments always extend from the end of what's already covered, so
    // paying early during the free period or a trial never wastes free days.
    next_period_start: coveredUntil && coveredUntil >= today ? addDays(coveredUntil, 1) : today,
  };
}
