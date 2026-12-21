// What an agent's or landlord's plan card says, from GET /api/billing/plan.
// Pure (no DOM, no fetch) so the agent dashboard, the landlord portal and the
// tests all read the same decisions. Prices and rules live in
// shared/plans.js; this only words them.

export function formatYmd(ymd) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || ''));
  if (!m) return '';
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

function kes(n) {
  return 'KES ' + Math.round(Number(n) || 0).toLocaleString('en-KE');
}

// tone: 'free' (nothing to pay yet), 'ok' (paid up), 'due' (payment needed).
// pay: the payments this account can start right now.
export function planSummary(plan) {
  if (!plan) return null;
  const isAgent = plan.plan === 'agent_pro';
  const isProvider = plan.plan === 'provider';
  const name = isAgent ? 'Agent Pro' : isProvider ? 'Provider plan' : 'Landlord plan';
  const after = isAgent
    ? `${kes(plan.price_month)} a month or ${kes(plan.price_year)} a year`
    : isProvider
      ? `${kes(plan.price_month)} a month`
      : `${kes(plan.price_month)} a month for ${plan.units} units`;
  const pay = [];
  if (isAgent) {
    pay.push({ interval: 'month', amount: plan.price_month, label: `Pay ${kes(plan.price_month)} for a month` });
    pay.push({ interval: 'year', amount: plan.price_year, label: `Pay ${kes(plan.price_year)} for a year` });
  } else if (Number(plan.price_month) > 0) {
    pay.push({ interval: 'month', amount: plan.price_month, label: `Pay ${kes(plan.price_month)} for a month` });
  }

  if (plan.status === 'free_tier') {
    return {
      tone: 'free', badge: 'Free', title: 'Your first unit is free',
      detail: plan.units === 1
        ? 'Landlords with one unit never pay. Each unit you add from the second costs KES 150 a month (KES 100 above 20).'
        : 'Add your first unit to start. One unit is always free; each unit from the second costs KES 150 a month.',
      pay: [],
    };
  }
  if (plan.status === 'launch') {
    return {
      tone: 'free', badge: 'Free launch period',
      title: `${name} is free until ${formatYmd(plan.free_until)}`,
      detail: isAgent
        ? `You have every Agent Pro feature until then. After that, Agent Pro is ${after}. Paying early adds your month or year after the free period, so you lose no free days.`
        : `After that, your plan is ${after}. Paying early adds your month after the free period, so you lose no free days.`,
      pay,
    };
  }
  if (plan.status === 'trial') {
    return {
      tone: 'free', badge: 'Free trial',
      title: `${name} is free until ${formatYmd(plan.trial_ends)}`,
      detail: `After your trial it's ${after}. Paying now starts your paid period when the trial ends.`,
      pay,
    };
  }
  if (plan.status === 'paid') {
    return {
      tone: 'ok', badge: name,
      title: `Paid up to ${formatYmd(plan.paid_through)}`,
      detail: `Renew any time: a payment adds a ${isAgent ? 'month or year' : 'month'} after ${formatYmd(plan.paid_through)}.`,
      pay,
    };
  }
  return {
    tone: 'due', badge: 'Payment due',
    title: isAgent ? 'Your Agent Pro free period has ended' : isProvider ? 'Your provider plan is due' : 'Your landlord plan is due',
    detail: isProvider
      ? `You're not taking new requests until it's paid. Jobs already agreed carry on. The provider plan is ${after}, and OMARI takes no commission on your jobs.`
      : isAgent
      ? `Pro features are paused: you can read your leads and viewings but not change them, listing stats are locked, and you can reply to ${plan.request_replies_limit || 3} Property Requests a month (${plan.request_replies_used || 0} used). Agent Pro is ${after}. Listings, enquiries and messages stay free.`
      : `You manage ${plan.units} units, so your plan is ${kes(plan.price_month)} a month. Your current tenants keep working; adding tenants is paused until it's paid.`,
    pay,
  };
}
