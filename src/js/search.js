// ── Global search ─────────────────────────────────────────────────────────
// The hero search bar's "Search" button used to call doSearch(), which never
// actually searched anything -- it just routed to whichever page the Buy/
// Rent/Stays/Land tab happened to be on and showed a toast claiming to show
// results for the typed text. Raised directly by the user, who wanted one
// search covering properties, stays, agents and service providers at once.
//
// All three backend searches it hits were already real and already working
// before this file existed -- GET /api/listings?q=, GET /api/agents?q=, and
// GET /api/services/market/providers?q= all already filter on a real text
// match; they just had no UI calling them with a free-typed query. No new
// backend work, confirmed by reading each route before writing this.
//
// Deliberately NOT touched here: the live-typing dropdown that appears under
// the search box as you type (initSearchOverlay() in ui-utility.js) was a
// separate, older system backed by the PROPS demo object at the time this
// file was written -- it has SINCE been fixed in its own, separate commit to
// hit this same GET /api/listings?q= endpoint instead (see its own header
// comment there), so that claim no longer applies. PROPS/AGENTS themselves
// are still live, dead-but-present code elsewhere in app.js (the legacy
// quick-view popup, share modal fallback, comparables) -- removing them is
// its own separate cleanup (WI-43), not this file's concern.
import { navigate, renderPropertyCard, getPropertyCache, applyCurrency, getHeroMode } from './ui-primitives.js';
import { renderProviders } from './services-marketplace.js';
import { escapeHtml } from './rendering.js';

// Matches the hero's #hs-price <select> options exactly (home.js) -- not
// imported from anywhere since that markup has no shared source today.
const PRICE_RANGES = {
  'Under 5M': { max_price: 5000000 },
  '5M–20M': { min_price: 5000000, max_price: 20000000 },
  '20M–50M': { min_price: 20000000, max_price: 50000000 },
  '50M+': { min_price: 50000000 },
};

function setCount(id, n) {
  const el = document.getElementById(id);
  if (el) el.textContent = n ? `(${n})` : '';
}

function showEmpty(id, text) {
  const el = document.getElementById(id);
  if (el) el.innerHTML = `<div style="grid-column:1/-1;text-align:center;padding:30px;color:var(--stone);font-size:13px;">${text}</div>`;
}

function showLoading(id) {
  const el = document.getElementById(id);
  if (el) el.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:30px;color:var(--stone);">Loading…</div>';
}

export async function runGlobalSearch(query, opts) {
  const q = (query || '').trim();
  opts = opts || {};
  navigate('search-results');

  const label = document.getElementById('search-query-label');
  if (label) label.textContent = q ? `for "${q}"` : 'Results';

  const sections = ['search-properties', 'search-stays', 'search-agents', 'search-providers'];
  if (!q) {
    // Reset any section hidden by a previous search's category filter --
    // an empty query shouldn't leave a stale hidden section behind.
    const propSectionEl = document.getElementById('search-properties-section');
    const staysSectionEl = document.getElementById('search-stays-section');
    if (propSectionEl)  propSectionEl.style.display  = '';
    if (staysSectionEl) staysSectionEl.style.display = '';
    sections.forEach(id => showEmpty(id, 'Type something to search for.'));
    sections.forEach(id => setCount(id.replace('search-', 'search-count-'), 0));
    return;
  }
  sections.forEach(showLoading);

  const listingsQs = new URLSearchParams({ q, limit: '24' });
  if (opts.minPrice) listingsQs.set('min_price', String(opts.minPrice));
  if (opts.maxPrice) listingsQs.set('max_price', String(opts.maxPrice));
  if (opts.beds)     listingsQs.set('beds', String(opts.beds));
  // Narrows the Properties/Stays split below to one or the other -- Agents/
  // Providers are unaffected (a category tab says nothing about what kind
  // of agent or provider the customer wants, so neither section fetch below
  // takes `type` at all).
  if (opts.type)     listingsQs.set('type', opts.type);

  // A section whose request failed is marked FAILED, so it says it couldn't
  // search rather than "No properties match".
  const FAILED = { failed: true };
  const fetchOr = (url) => fetch(url).then(r => (r.ok ? r.json() : FAILED)).catch(() => FAILED);
  const [listingsData, agents, providers] = await Promise.all([
    fetchOr('/api/listings?' + listingsQs.toString()),
    fetchOr('/api/agents?q=' + encodeURIComponent(q) + '&limit=12'),
    fetchOr('/api/services/market/providers?q=' + encodeURIComponent(q) + '&limit=12'),
  ]);
  const failedMsg = (what) => `We couldn't search ${what} just now. Check your connection and search again.`;

  // One real endpoint covers every property type at once (omitting `type`
  // searches across buy/rent/land/stay together) -- split client-side so
  // Stays gets its own section instead of being buried among sale/rent rows.
  const rows = Array.isArray(listingsData.data) ? listingsData.data : [];
  const cache = getPropertyCache();
  rows.forEach(r => { cache[r.id] = r; });
  const properties = rows.filter(r => r.type !== 'stay');
  const stays = rows.filter(r => r.type === 'stay');

  // With a specific type picked on the hero's search switch, exactly one of
  // Properties/Stays is relevant, and showing the other as a permanently-
  // empty section would just be confusing rather than honest. With "All"
  // (no type), both show.
  const propSectionEl = document.getElementById('search-properties-section');
  const staysSectionEl = document.getElementById('search-stays-section');
  if (propSectionEl)  propSectionEl.style.display  = opts.type === 'stay' ? 'none' : '';
  if (staysSectionEl) staysSectionEl.style.display = opts.type && opts.type !== 'stay' ? 'none' : '';

  const listingsFailed = listingsData === FAILED;
  const propEl = document.getElementById('search-properties');
  if (propEl) propEl.innerHTML = properties.map(renderPropertyCard).join('');
  if (!properties.length) showEmpty('search-properties', listingsFailed ? failedMsg('properties') : `No properties match "${escapeHtml(q)}".`);
  setCount('search-count-properties', properties.length);

  const staysEl = document.getElementById('search-stays');
  if (staysEl) staysEl.innerHTML = stays.map(renderPropertyCard).join('');
  if (!stays.length) showEmpty('search-stays', listingsFailed ? failedMsg('stays') : `No stays match "${escapeHtml(q)}".`);
  setCount('search-count-stays', stays.length);

  const agentList = Array.isArray(agents) ? agents : [];
  const agentsEl = document.getElementById('search-agents');
  if (agentsEl) {
    agentsEl.innerHTML = agentList.length
      ? agentList.map(a => window.renderAgentCard(a, false)).join('')
      : '';
  }
  if (!agentList.length) showEmpty('search-agents', agents === FAILED ? failedMsg('agents') : `No agents match "${escapeHtml(q)}".`);
  setCount('search-count-agents', agentList.length);

  // renderProviders() already handles its own empty state.
  if (providers === FAILED) showEmpty('search-providers', failedMsg('service providers'));
  else renderProviders(Array.isArray(providers) ? providers : [], 'search-providers');
  setCount('search-count-providers', Array.isArray(providers) ? providers.length : 0);

  applyCurrency();
}
window.runGlobalSearch = runGlobalSearch;

// Replaces the old fake doSearch() (SP(page) + a toast, query never sent
// anywhere) -- same function name and window export, since ui-primitives.js's
// runFullSearch() (called by the hero's own live-typing dropdown) calls
// window.doSearch() by that exact name.
export function doSearch() {
  const q = (document.getElementById('hs') || {}).value || '';
  const priceSel = document.getElementById('hs-price');
  const range = priceSel ? (PRICE_RANGES[priceSel.value] || {}) : {};
  const bedsSel = document.getElementById('hs-beds');
  const beds = bedsSel && bedsSel.value ? bedsSel.value : undefined;
  // 'stays' (the tab's own mode value, home.js) vs 'stay' (listings.type's
  // real, singular value) -- every other mode value already matches type
  // exactly (buy/rent/land), so stays is the one case worth a comment.
  const mode = getHeroMode();
  const type = mode === 'stays' ? 'stay' : mode;
  runGlobalSearch(q, { minPrice: range.min_price, maxPrice: range.max_price, beds, type });
}
window.doSearch = doSearch;
