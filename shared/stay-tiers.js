// Stay badge tiers (owner request 2026-12-17). One place for the names,
// colours and rules, so the listing cards, the host dashboard, the admin
// inspection queue and the server's ordering all agree.
//
//   listed    every live stay. No badge on the cards: a badge that every
//             card carries tells a guest nothing.
//   verified  OMARI has physically inspected the stay (WiFi test,
//             appliances, security check). Teal, the colour the site
//             already uses for "checked by OMARI".
//   select    OMARI's top stays. OMARI gold on dark, the brand's premium
//             look. Shown first in stay results and counted as featured
//             automatically.
//
// Yellow is deliberately not used for Verified: on a cream and gold site it
// reads as "pending" and is easily mistaken for Select's gold.
//
// Select is awarded by an admin for now. "Top-rated" can't be automatic yet
// because stays have no guest reviews; when they do, the rule belongs here.

export const STAY_TIERS = ['listed', 'verified', 'select'];

export const STAY_TIER_INFO = {
  listed: {
    label: 'OMARI Listed',
    short: 'Listed',
    icon: '',
    bg: '#EFEAE0',
    fg: '#5F574A',
    about: 'Every live stay. No inspection, and no badge on the cards.',
  },
  verified: {
    label: 'OMARI Verified',
    short: 'Verified',
    icon: '✓',
    bg: '#2A9D8F',
    fg: '#FFFFFF',
    about: 'OMARI inspected it in person: WiFi speed test, appliances and a security check.',
  },
  select: {
    label: 'OMARI Select',
    short: 'Select',
    icon: '★',
    bg: '#0F0F0D',
    fg: '#E8CA78',
    about: 'OMARI’s top stays. Shown first in stay results and featured automatically.',
  },
};

export function normalizeStayTier(tier) {
  return STAY_TIERS.includes(tier) ? tier : 'listed';
}

// Higher is better: select 2, verified 1, listed 0.
export function stayTierRank(tier) {
  return STAY_TIERS.indexOf(normalizeStayTier(tier));
}

// The tier a card shows: only a stay carries one.
export function stayTierOf(row) {
  if (!row || row.type !== 'stay') return null;
  return normalizeStayTier(row.stay_tier);
}

// SQL for "Select first, then Verified, then the rest", for orderByRaw.
export function stayTierOrderSql(alias = 'l') {
  return `case ${alias}.stay_tier when 'select' then 0 when 'verified' then 1 else 2 end`;
}

// The card badge. '' for a listed stay and for anything that isn't a stay.
export function stayTierBadgeHtml(row) {
  const tier = stayTierOf(row);
  if (!tier || tier === 'listed') return '';
  const t = STAY_TIER_INFO[tier];
  return `<span class="stay-tier stay-tier-${tier}" title="${t.about}">${t.icon} ${t.label}</span>`;
}

// What the host is told when a stay's badge changes.
export function stayTierMessage(tier, listingTitle) {
  const stay = listingTitle ? `"${listingTitle}"` : 'Your stay';
  const t = normalizeStayTier(tier);
  if (t === 'select') return `${stay} is now OMARI Select. It shows first in stay results and is featured.`;
  if (t === 'verified') return `${stay} passed OMARI's inspection and now shows the OMARI Verified badge.`;
  return `${stay} no longer shows an OMARI badge.`;
}
