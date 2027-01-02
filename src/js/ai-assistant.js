// ── OMARI AI assistant — reply generation ───────────────────────────────
// Pure functions (no DOM/window access) extracted from app.js so they can be
// unit-tested in isolation without importing the whole app.js side-effect
// bundle, same as routing.js and rendering.js.
//
// Two problems this file exists to fix (WI-22):
//
// 1. FABRICATION. The Stays/Agents/Land/Summary branches used to answer out
//    of the hardcoded PROPS/AGENTS demo objects, so a real user asking "what
//    stays do you have in Diani?" was handed a fictional villa at a fictional
//    nightly rate and had no way to tell it wasn't bookable inventory. Every
//    branch here either answers from real data the caller passes in, or says
//    something true and generic and points at the tab that lists the real
//    thing. Nothing in this file invents a name, a price, or a statistic.
//
//    The same rule covers market/price/mortgage commentary: where OMARI has
//    no real data source (there is no market-index table and no analytics),
//    the honest answer is to say so, not to quote a confident-sounding YoY
//    percentage nobody measured. This mirrors the line server/routes/admin/
//    listings.js already draws -- it returns null rather than inventing a
//    benchmark when it has too few real comparables.
//
// 2. ROLE SCOPING. getAIReplyFull() was reachable from the PUBLIC homepage
//    chat tile (home.js -> openAIChat), not just the Landlord Portal, and it
//    had no role check of its own -- the only thing standing between a
//    signed-out visitor and a landlord's tenant list was which page happened
//    to have opened the modal. Each role-scoped branch below now checks the
//    caller's role explicitly and, when it doesn't match, says plainly why it
//    can't answer instead of going quiet or making something up.
//
//    The role sets mirror the server's own guards, which are the real
//    authority (a refusal here is a UX nicety; the API is what actually
//    protects the data):
//      * /api/landlord/*   -> requireRole('landlord','admin')
//      * /api/crm/*        -> requireRole('agent','admin')
//      * /api/maintenance  -> requireAuth only (rows are scoped to the
//                             caller as either landlord_id or tenant_id)

import { escapeHtml } from './rendering.js';
import { KENYA_COUNTIES } from '../../shared/counties.js';
import { SECTIONS, slugify } from '../../shared/site-pages.js';

// ── Links ───────────────────────────────────────────────────────────────
// Replies link to the real pages. data-page-link makes a click move within
// the app (router.js) instead of reloading; the chat closes itself when a
// link in it is clicked (app.js).
export function pageLink(path, label) {
  return '<a href="' + escapeHtml(path) + '" data-page-link><strong>' + label + '</strong></a>';
}

// The county a question names, if any ("bnbs in Kwale" -> "Kwale"). Only the
// 47 counties count, since each has its own page.
export function countyIn(question) {
  const q = ' ' + String(question || '').toLowerCase().replace(/[^a-z' ]+/g, ' ') + ' ';
  return KENYA_COUNTIES.find(c => q.includes(' ' + c.toLowerCase().replace(/[^a-z' ]+/g, ' ').trim() + ' ')) || null;
}

function sectionLink(key, county, label) {
  const path = SECTIONS[key].path + (county ? '/' + slugify(county) : '');
  return pageLink(path, label || (SECTIONS[key].nav + (county ? ' in ' + escapeHtml(county) : '')));
}

// Mirrors server/routes/landlord.js:42
export const LANDLORD_ROLES = ['landlord', 'admin'];
// Mirrors server/routes/crm.js (every route)
export const CRM_ROLES = ['agent', 'admin'];

function roleOf(ctx) {
  return (ctx && typeof ctx.role === 'string' && ctx.role) || null;
}

function hasRole(ctx, roles) {
  const role = roleOf(ctx);
  return !!role && roles.includes(role);
}

function arr(v) {
  return Array.isArray(v) ? v : [];
}

// Honest refusal. Says what the data is, who it belongs to, and what the
// reader would have to be to see it -- never silence, never a fabricated
// stand-in, and never a fake-looking empty summary ("0 tenants") that reads
// as though the asker has an empty portfolio when really they just aren't a
// landlord.
function refuse(ctx, subject, roles) {
  const role = roleOf(ctx);
  const who = roles.includes('landlord') ? 'a landlord account'
    : roles.includes('agent') ? 'an agent account'
      : 'a signed-in account';
  if (!role) {
    return '🔒 ' + subject + ' is private to the account it belongs to, so I can\'t show it to a signed-out visitor.<br><br>'
      + 'Sign in with ' + who + ' and ask me again — I\'ll pull up your real figures.';
  }
  return '🔒 ' + subject + ' lives in ' + who + ', and you\'re signed in as a '
    + escapeHtml(role) + '.<br><br>'
    + 'I can still help with listings, stays, land, services, and how buying or renting on OMARI works.';
}

function requireSignIn(ctx, subject) {
  if (roleOf(ctx)) return null;
  return '🔒 ' + subject + ' is tied to your own account, so I need you signed in before I can look it up.<br><br>'
    + 'Sign in and ask me again.';
}

// ── Real-data formatters ────────────────────────────────────────────────
// Every value that reaches these came out of the database and is rendered
// into the chat with innerHTML by the caller, so it gets escaped here.
// (The old PROPS-backed code never needed this because its strings were
// hardcoded; real listing titles are typed by agents and are not trusted.)

function money(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return null;
  return 'KES ' + Math.round(v).toLocaleString();
}

function placeOf(row) {
  const parts = [row.town || row.area, row.county].filter(Boolean);
  return parts.join(', ');
}

function listingLine(row, suffix) {
  const price = money(row.price);
  const place = placeOf(row);
  const title = escapeHtml(String(row.title || 'Untitled listing'));
  const id = Number(row.id);
  return '• ' + (Number.isSafeInteger(id) && id > 0 ? '<a href="/listing/' + id + '" data-page-link>' + title + '</a>' : title)
    + (price ? ' — ' + price + (suffix || '') : '')
    + (place ? ' (' + escapeHtml(place) + ')' : '');
}

const MAX_LISTED = 5;

// Renders up to MAX_LISTED real rows, or null when there are none cached --
// the caller then falls back to a generic answer rather than inventing any.
function realListingBlock(rows, suffix) {
  const list = arr(rows).filter(r => r && r.title);
  if (!list.length) return null;
  const shown = list.slice(0, MAX_LISTED).map(r => listingLine(r, suffix)).join('<br>');
  const more = list.length > MAX_LISTED
    ? '<br>…and ' + (list.length - MAX_LISTED) + ' more'
    : '';
  return { text: shown + more, count: list.length };
}

// ── Reply ───────────────────────────────────────────────────────────────

/**
 * @param {string} question  what the user typed
 * @param {object} ctx       real data + the caller's role. All fields optional;
 *                           anything missing degrades to an honest generic
 *                           answer, never to sample data.
 *   ctx.role       'buyer'|'agent'|'landlord'|'provider'|'admin'|null
 *   ctx.landlord   { tenants, rent, maintenance, properties, overview, propTitle }
 *   ctx.crm        { leads, stages, viewings, commissions }
 *   ctx.listings   { stays, land }   real rows from REAL_PROPERTIES_CACHE
 *   ctx.agents     real rows from /api/agents
 */
export function getAIReply(question, ctx) {
  const ql = String(question || '').toLowerCase();
  ctx = ctx || {};
  const landlord = ctx.landlord || {};
  const crm = ctx.crm || {};
  const listings = ctx.listings || {};

  // ── TENANTS / RENT COLLECTION ─ landlord data ────────────────────────
  if (ql.includes('tenant') || ql.includes('overdue') || ql.includes('rent collection') || ql.includes('evict')) {
    if (!hasRole(ctx, LANDLORD_ROLES)) return refuse(ctx, 'Tenant and rent-collection data', LANDLORD_ROLES);
    const rent = arr(landlord.rent);
    const tenants = arr(landlord.tenants);
    const paid = rent.filter(r => r.status === 'paid').length;
    const pending = rent.filter(r => r.status === 'pending').length;
    const overdue = rent.filter(r => r.status === 'overdue');
    const names = overdue.map(r => escapeHtml(String(r.tenant_name || 'Unnamed tenant')));
    return '🏢 <strong>Tenant Overview (' + tenants.length + ' total):</strong><br>'
      + '✅ Rent paid this period: ' + paid + '<br>'
      + '⏳ Pending: ' + pending + '<br>'
      + '🚨 Overdue: ' + overdue.length + '<br><br>'
      + (names.length ? 'Overdue tenants: <strong>' + names.join(', ') + '</strong><br><br>' : '')
      + 'Manage tenants and mark rent paid from the <strong>Landlord Portal → Tenants / Rent Collection</strong> tabs.';
  }

  // ── MAINTENANCE ─ any signed-in user (landlord or tenant side) ───────
  if (ql.includes('mainten') || ql.includes('repair') || ql.includes('plumb') || ql.includes('electric')
    || ql.includes('broken') || ql.includes('leak') || ql.includes('fault') || ql.includes('fix')) {
    const gate = requireSignIn(ctx, 'Maintenance requests');
    if (gate) return gate;
    const open = arr(landlord.maintenance).filter(m => m.status !== 'completed' && m.status !== 'done');
    const propTitle = typeof landlord.propTitle === 'function' ? landlord.propTitle : () => '';
    const lines = open.slice(0, MAX_LISTED).map(m => {
      const icon = m.priority === 'urgent' ? '🚨' : m.priority === 'high' ? '🔴' : m.priority === 'low' ? '🟢' : '🟡';
      const where = propTitle(m.listing_id);
      return icon + ' ' + escapeHtml(String(m.priority || 'medium')) + ': ' + escapeHtml(String(m.title || 'Untitled'))
        + (where ? ' — ' + escapeHtml(String(where)) : '');
    }).join('<br>');
    return '🔧 <strong>Maintenance Requests (' + open.length + ' open):</strong><br>'
      + (lines || 'No open requests.') + '<br><br>'
      + 'Use the <strong>"Find Provider"</strong> button in the Landlord Portal → Maintenance tab to reach the right specialist — '
      + 'it detects the problem type (plumbing, electrical, and so on) and shows real providers who cover it.';
  }

  // ── SERVICES / PROVIDERS ─ public, already generic and true ──────────
  if (ql.includes('service') || ql.includes('provider') || ql.includes('book') || ql.includes('cleaner')
    || ql.includes('carpenter') || ql.includes('pest') || ql.includes('landscap')) {
    return '🛠️ <strong>Home Services:</strong><br>'
      + 'Plumbing, electrical, cleaning, carpentry, landscaping, security and more — real, verified providers with their own live pricing and ratings.<br><br>'
      + 'Browse them on ' + sectionLink('services', null, 'Home services') + '. Each provider sets their own rates.';
  }

  // ── CRM / LEADS ─ agent data ─────────────────────────────────────────
  if (ql.includes('lead') || ql.includes('crm') || ql.includes('pipeline') || ql.includes('prospect') || ql.includes('viewing')) {
    if (!hasRole(ctx, CRM_ROLES)) return refuse(ctx, 'CRM pipeline data', CRM_ROLES);
    const leads = arr(crm.leads);
    const stages = arr(crm.stages);
    const pendingCommission = arr(crm.commissions)
      .filter(c => c.status === 'pending')
      .reduce((s, c) => s + (Number(c.commission_amount) || 0), 0);
    const stageLines = stages.length
      ? stages.map(s => '• ' + escapeHtml(String(s.label)) + ': ' + leads.filter(l => l.stage === s.id).length + ' leads').join('<br>')
      : '• No pipeline stages configured yet.';
    return '👥 <strong>CRM Pipeline Summary:</strong><br>'
      + stageLines
      + '<br><br>📅 <strong>Upcoming Viewings:</strong> ' + arr(crm.viewings).length + '<br>'
      + '💰 <strong>Pipeline Commission:</strong> ' + (money(pendingCommission) || 'KES 0')
      + '<br><br>Use the <strong>Agent CRM</strong> tab to manage leads, schedule viewings, and track commissions.';
  }

  // ── ANALYTICS / INCOME ─ landlord data ───────────────────────────────
  if (ql.includes('income') || ql.includes('revenue') || ql.includes('earning') || ql.includes('analytic')
    || ql.includes('occupancy') || ql.includes('profit')) {
    if (!hasRole(ctx, LANDLORD_ROLES)) return refuse(ctx, 'Portfolio income and occupancy data', LANDLORD_ROLES);
    const overview = landlord.overview || {};
    const total = Number(overview.total_properties) || 0;
    const occPct = total > 0 ? Math.round(((Number(overview.occupied_units) || 0) / total) * 100) : 0;
    const tenants = arr(landlord.tenants);
    const propLines = arr(landlord.properties).slice(0, MAX_LISTED).map(p => {
      const occupied = tenants.some(t => t.listing_id === p.id && t.status === 'active');
      const price = money(p.price);
      return '• ' + escapeHtml(String(p.title || 'Untitled')) + ': ' + (occupied ? 'occupied' : 'vacant')
        + (price ? ' — ' + price + '/mo' : '');
    }).join('<br>');
    return '📊 <strong>Portfolio Analytics:</strong><br>'
      + '💰 Monthly income: <strong>' + (money(overview.monthly_income) || 'KES 0') + '</strong><br>'
      + '⚠️ Outstanding: <strong>' + (money(overview.outstanding) || 'KES 0') + '</strong><br>'
      + '🏠 Occupancy: <strong>' + occPct + '%</strong> (' + total + ' properties)<br><br>'
      + (propLines ? '<strong>Property breakdown:</strong><br>' + propLines + '<br><br>' : '')
      + 'View full charts in <strong>Landlord Portal → Analytics</strong>.';
  }

  // ── STAYS ─ real stay listings, or an honest generic pointer ─────────
  if (ql.includes('stay') || ql.includes('vacation') || ql.includes('airbnb') || ql.includes('short-term')
    || ql.includes('holiday') || ql.includes('bnb')) {
    const county = countyIn(question);
    const rows = county ? arr(listings.stays).filter(r => r && r.county === county) : listings.stays;
    const block = realListingBlock(rows, '/night');
    const link = sectionLink('stays', county, county ? 'BnBs &amp; stays in ' + escapeHtml(county) : 'all BnBs &amp; stays');
    if (!block) {
      return '🏖️ <strong>BnB &amp; Stays:</strong><br>'
        + 'Short stays across Kenya, bookable and payable by M-Pesa.<br><br>'
        + 'See ' + link + ' for what\'s available now.';
    }
    return '🏖️ <strong>BnB &amp; Stays</strong>' + (county ? ' in ' + escapeHtml(county) : '') + ':<br>'
      + block.text + '<br><br>'
      + 'See ' + link + '. 💳 M-Pesa accepted.';
  }

  // ── AGENTS ─ real verified agents, or an honest generic pointer ──────
  if (ql.includes('agent') || ql.includes('broker') || ql.includes('earb')) {
    const agents = arr(ctx.agents).filter(a => a && a.name);
    if (!agents.length) {
      return '👤 <strong>Agents on OMARI:</strong><br>'
        + 'Every agent listed on the platform is verified before they appear, and each profile shows their own real rating and coverage area.<br><br>'
        + 'See ' + sectionLink('agents', null, 'all agents') + ' to contact them directly.';
    }
    const lines = agents.slice(0, MAX_LISTED).map(a => {
      const where = a.location ? ' · ' + escapeHtml(String(a.location)) : '';
      const id = Number(a.id);
      const name = escapeHtml(String(a.name));
      const rating = Number(a.rating);
      const stars = Number.isFinite(rating) && rating > 0 ? ' · ⭐' + rating : '';
      return '• ' + (Number.isSafeInteger(id) && id > 0 ? '<a href="/agent/' + id + '" data-page-link>' + name + '</a>' : name) + where + stars;
    }).join('<br>');
    const more = agents.length > MAX_LISTED ? '<br>…and ' + (agents.length - MAX_LISTED) + ' more' : '';
    return '👤 <strong>Verified Agents:</strong><br>'
      + lines + more + '<br><br>'
      + 'See ' + sectionLink('agents', null, 'all agents') + '.';
  }

  // ── LAND ─ real land listings, or an honest generic pointer ──────────
  if (ql.includes('land') || ql.includes('plot') || ql.includes('acre') || ql.includes('title deed') || ql.includes('ardhi')) {
    const county = countyIn(question);
    const rows = county ? arr(listings.land).filter(r => r && r.county === county) : listings.land;
    const block = realListingBlock(rows, '');
    const link = sectionLink('land', county, county ? 'land in ' + escapeHtml(county) : 'all land &amp; plots');
    const advice = '⚠️ Whatever you buy, verify the title deed through <strong>Ardhi Sasa</strong> (lands.go.ke) before any money moves.';
    if (!block) {
      return '📐 <strong>Land &amp; Plots:</strong><br>'
        + 'Land and plots across Kenya, with the seller\'s asking price and title details.<br><br>'
        + 'See ' + link + '.<br><br>'
        + advice;
    }
    return '📐 <strong>Land Listings</strong>' + (county ? ' in ' + escapeHtml(county) : '') + ':<br>'
      + block.text + '<br><br>'
      + 'See ' + link + '.<br>'
      + advice;
  }

  // ── MARKET / PRICES ─ no real source, so no invented figures ─────────
  // Previously answered with specific YoY percentages, per-area KES/m² prices
  // and "best ROI area" rankings. OMARI measures none of that -- there is no
  // market-index table anywhere in the schema -- so those numbers were made
  // up. Removed rather than replaced, since inventing a different number
  // would be the same bug with fresher digits.
  if (ql.includes('market') || ql.includes('trend') || ql.includes('invest') || ql.includes('appreciation')
    || ql.includes('roi') || ql.includes('yield') || ql.includes('price') || ql.includes('cost')
    || ql.includes('how much') || ql.includes('expensive') || ql.includes('cheap') || ql.includes('affordable')) {
    return '📈 <strong>Prices and market trends:</strong><br>'
      + 'I don\'t publish a market index, as OMARI doesn\'t measure one.<br><br>'
      + 'For an area, compare the asking prices on ' + sectionLink('rent', countyIn(question), 'rentals') + ' or ' + sectionLink('sale', countyIn(question), 'homes for sale') + '. '
      + 'Each listing\'s <strong>Mortgage Calculator</strong> works out the monthly cost at a rate you enter.';
  }

  // ── MORTGAGE / FINANCE ─ no rate feed, so no quoted rates ────────────
  if (ql.includes('mortgage') || ql.includes('loan') || ql.includes('finance') || ql.includes('kmrc')
    || ql.includes('bank') || ql.includes('sacco')) {
    return '🏦 <strong>Financing a purchase:</strong><br>'
      + 'Mortgages in Kenya come mainly from the commercial banks, from SACCOs, and through the KMRC-backed affordable-housing schemes for buyers who qualify.<br><br>'
      + 'I don\'t have a live rate feed, so get a current quote from the lender.<br><br>'
      + 'Then the <strong>Mortgage Calculator</strong> on any listing turns it into a monthly figure. '
      + 'Guides: ' + pageLink('/blog', 'Property guides') + '.';
  }

  // ── DIASPORA ─ process guidance, no invented figures ─────────────────
  if (ql.includes('diaspora') || ql.includes('abroad') || ql.includes('overseas') || ql.includes('remote')) {
    return '🌍 <strong>Buying from abroad:</strong><br>'
      + '1. Get a KRA PIN online via iTax<br>'
      + '2. Set up Power of Attorney for someone you trust locally<br>'
      + '3. Verify the title through Ardhi Sasa before any money moves<br>'
      + '4. Book a video viewing with the agent rather than relying on photos<br><br>'
      + '⚠️ The two things that catch people out are title fraud and off-plan delays — check the title yourself, and ask for bank guarantees on anything off-plan.';
  }

  // ── GREETING ─────────────────────────────────────────────────────────
  if (ql.includes('hello') || ql.includes('hi ') || ql.includes('hii') || ql.includes('habari')
    || ql.includes('jambo') || ql === 'hi') {
    return '👋 Jambo! I\'m the OMARI assistant. I can help with:<br>'
      + '• 🏠 Listings — buy, rent, land and stays<br>'
      + '• 🏖️ What\'s available in an area<br>'
      + '• 👷 Service providers and bookings<br>'
      + '• 🌍 Buying from the diaspora<br>'
      + '• 🏢 Your own portfolio, tenants and rent, if you\'re signed in as a landlord<br>'
      + '• 👥 Your CRM pipeline, if you\'re signed in as an agent<br><br>'
      + 'What are you after?';
  }

  // ── SUMMARY ─ real counts only, and only what the asker may see ──────
  if (ql.includes('summary') || ql.includes('overview') || ql.includes('dashboard') || ql.includes('status')) {
    const stays = arr(listings.stays).length;
    const land = arr(listings.land).length;
    const agents = arr(ctx.agents).filter(a => a && a.name).length;
    const publicLines = [];
    if (stays) publicLines.push('• <strong>' + stays + '</strong> ' + sectionLink('stays', null, 'stays'));
    if (land) publicLines.push('• <strong>' + land + '</strong> ' + sectionLink('land', null, 'land listings'));
    if (agents) publicLines.push('• <strong>' + agents + '</strong> ' + sectionLink('agents', null, 'verified agents'));
    let out = '🏡 <strong>Where things stand:</strong><br>'
      + (publicLines.length
        ? publicLines.join('<br>') + '<br><br>'
        : 'Browse ' + sectionLink('rent', null, 'rentals') + ', ' + sectionLink('stays', null, 'stays') + ' or ' + sectionLink('agents', null, 'agents') + '.<br><br>');
    if (hasRole(ctx, LANDLORD_ROLES)) {
      const overview = landlord.overview || {};
      out += '<strong>Your portfolio:</strong><br>'
        + '• <strong>' + arr(landlord.tenants).length + '</strong> tenants<br>'
        + '• <strong>' + (money(overview.monthly_income) || 'KES 0') + '</strong> monthly rental income<br><br>';
    }
    if (hasRole(ctx, CRM_ROLES)) {
      const leads = arr(crm.leads);
      out += '<strong>Your pipeline:</strong><br>'
        + '• <strong>' + leads.length + '</strong> CRM leads — '
        + leads.filter(l => l.stage === 'closed').length + ' closed<br><br>';
    }
    return out + 'Ask me about any of it in more detail.';
  }

  // ── DEFAULT ──────────────────────────────────────────────────────────
  return '🤔 I can help with:<br>'
    + '• <strong>Listings</strong> — "what stays do you have?", "any land in Kiambu?"<br>'
    + '• <strong>Agents</strong> — who\'s verified and how to reach them<br>'
    + '• <strong>Services</strong> — "find a plumber", "book cleaning"<br>'
    + '• <strong>Buying from abroad</strong> — the process end to end<br>'
    + '• <strong>Tenants, rent and analytics</strong> — for landlord accounts<br>'
    + '• <strong>CRM and viewings</strong> — for agent accounts<br><br>'
    + 'Try: <em>"What stays are available?"</em>';
}
