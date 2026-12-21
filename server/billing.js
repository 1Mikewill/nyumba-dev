// Agent and landlord plans (shared/plans.js) and the launch free period, on
// the server: where an account stands today, what it owes, and the gates that
// apply once the free period and its trial are over. Since 2026-12-15 the
// free period also pauses the host's stay commission (stayCommissionRate
// below); the guest's service fee is still charged. Every function takes a
// knex instance or an open transaction, so callers can use them inside the
// money path.
import { nairobiDateString } from '../shared/stay-pricing.js';
import { stayCommissionRateOn } from '../shared/commission-rates.js';
import {
  planStatus, PROVIDER_MONTHLY_KES, landlordMonthlyPrice, agentProPrice, isYmd, addDays, addMonths,
  AGENT_PRO_YEARLY_KES, FREE_AGENT_REQUEST_REPLIES_PER_MONTH,
} from '../shared/plans.js';

// A DATE column comes back from pg as a Date at local midnight; its local
// calendar fields are the stored date whatever time zone the server runs in.
export function ymdOf(value) {
  if (!value) return null;
  if (value instanceof Date) {
    const pad = n => String(n).padStart(2, '0');
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
  }
  const s = String(value).slice(0, 10);
  return isYmd(s) ? s : null;
}

// The last day of the launch free period, or null when there isn't one.
export async function getFreeUntil(conn) {
  const row = await conn('platform_settings').where({ key: 'free_until' }).first('value');
  return row && isYmd(row.value) ? row.value : null;
}

// The commission rate a stay booked today pays: 0 during the free period,
// otherwise the listing's own rate (stays_listings.direct_booking_rate) or
// the standard one. listingRate may be null.
export async function stayCommissionRate(conn, listingRate = null, today = nairobiDateString()) {
  return stayCommissionRateOn(today, await getFreeUntil(conn), listingRate);
}

// What the host dashboard and booking terms say about commission today.
export async function stayCommissionTerms(conn, listingRate = null, today = nairobiDateString()) {
  const freeUntil = await getFreeUntil(conn);
  const rate = stayCommissionRateOn(today, freeUntil, listingRate);
  const standard = stayCommissionRateOn(null, null, listingRate);
  return {
    commission_rate: rate,
    standard_commission_rate: standard,
    commission_free_until: rate === 0 && standard > 0 ? freeUntil : null,
  };
}

export async function setFreeUntil(conn, ymd, adminId = null) {
  await conn('platform_settings')
    .insert({ key: 'free_until', value: ymd, updated_by: adminId })
    .onConflict('key')
    .merge({ value: ymd, updated_by: adminId, updated_at: new Date() });
}

export function planForRole(role) {
  if (role === 'agent') return 'agent_pro';
  if (role === 'landlord') return 'landlord';
  if (role === 'provider') return 'provider';
  return null;
}

// Units a landlord is billed for: the capacity of their rent listings that
// are live or waiting for review (a standalone listing is one unit; a
// building's unit type counts its own unit_count). Drafts and rejected
// listings don't count, and nor do stays, which earn OMARI a commission
// instead.
export async function landlordBillableUnits(conn, landlordId) {
  const row = await conn('listings')
    .where({ agent_id: landlordId, type: 'rent' })
    .whereIn('status', ['live', 'pending'])
    .select(conn.raw('coalesce(sum(coalesce(unit_count, 1)), 0) as n'))
    .first();
  return Number(row?.n) || 0;
}

function monthStart(today) {
  return today.slice(0, 8) + '01';
}

// Property Requests an agent has claimed this calendar month (Nairobi time),
// counting each request once even if they released and reclaimed it.
export async function requestRepliesThisMonth(conn, agentId, today = nairobiDateString()) {
  const row = await conn('agent_request_claims')
    .where({ agent_id: agentId })
    .where('claimed_at', '>=', conn.raw("(?::date)::timestamp AT TIME ZONE 'Africa/Nairobi'", [monthStart(today)]))
    .count('id as n')
    .first();
  return Number(row?.n) || 0;
}

// Where `user`'s plan stands today. Null for roles without a plan.
export async function planForUser(conn, user, today = nairobiDateString()) {
  const plan = planForRole(user?.role);
  if (!plan) return null;
  // Sequential, not Promise.all: inside a transaction every query shares one
  // connection, and pg refuses overlapping queries on a single client.
  const freeUntil = await getFreeUntil(conn);
  const sub = await conn('subscriptions').where({ user_id: user.id }).first();
  const account = await conn('users').where({ id: user.id }).first('created_at');
  const accountStart = account?.created_at ? nairobiDateString(new Date(account.created_at)) : today;
  const units = plan === 'landlord' ? await landlordBillableUnits(conn, user.id) : null;
  const priceMonth = plan === 'landlord' ? landlordMonthlyPrice(units) : plan === 'provider' ? PROVIDER_MONTHLY_KES : agentProPrice('month');
  const paidThrough = ymdOf(sub?.paid_through);
  const status = planStatus({ plan, today, freeUntil, accountStart, paidThrough, price: priceMonth });
  const result = {
    plan,
    ...status,
    today,
    free_until: freeUntil,
    paid_through: paidThrough,
    is_paying: !!paidThrough && today <= paidThrough,
    billing_interval: sub?.billing_interval || null,
    price_month: priceMonth,
    price_year: plan === 'agent_pro' ? AGENT_PRO_YEARLY_KES : null,
    units,
  };
  if (plan === 'agent_pro') {
    result.request_replies_used = await requestRepliesThisMonth(conn, user.id, today);
    result.request_replies_limit = status.active ? null : FREE_AGENT_REQUEST_REPLIES_PER_MONTH;
  }
  return result;
}

// The period a payment made now would buy: from the day after whatever is
// already covered (or today, if nothing is), for a month or a year.
export function periodFrom(planState, interval) {
  const start = planState.next_period_start;
  const end = addDays(addMonths(start, interval === 'year' ? 12 : 1), -1);
  return { start, end };
}

export const AGENT_PRO_REQUIRED = {
  code: 'agent_pro_required',
  error: 'This is part of Agent Pro. Your free period has ended: subscribe from Plan & Billing in your dashboard to keep using it.',
};

// Express middleware for Agent Pro features. Only agents are gated (admins
// and other roles pass), and only once the free period, their trial and any
// paid period are all over.
export function requireAgentPro(conn) {
  return async (req, res, next) => {
    try {
      if (req.user?.role !== 'agent') return next();
      const state = await planForUser(conn, req.user);
      if (state && !state.active) return res.status(402).json(AGENT_PRO_REQUIRED);
      next();
    } catch (err) { next(err); }
  };
}
