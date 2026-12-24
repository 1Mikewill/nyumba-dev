// The homepage search panel and the results row under it.
//
// Until someone uses the panel the row shows featured listings
// (loadHomeFeatured() in listings.js). Choosing a tab or a filter swaps it for
// matching listings and the button counts them. What each kind of listing asks
// for, and how a choice becomes a query, lives in shared/home-filters.js.
import { HOME_FORMS, listingQuery, searchLabel, datesWrong } from '../../shared/home-filters.js';
import { countiesMatching, countyByName } from '../../shared/counties.js';
import { nairobiDateString } from '../../shared/stay-pricing.js';
import { loadHomeFeatured, renderListingRows } from './listings.js';
import { applyCurrency, navigate } from './ui-primitives.js';
import { escapeHtml } from './rendering.js';
import { watchSwipeRow } from './swipe-row.js';

const LIMIT = 24;
let state = null;
let request = 0;
let timer = null;

const $ = id => document.getElementById(id);
const CHEVRON = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 9l7 7 7-7"/></svg>';

function reducedMotion() {
  return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

function drawTabs() {
  document.querySelectorAll('#hs-tabs .hstab').forEach(tab => {
    const on = tab.dataset.mode === state.tab;
    tab.classList.toggle('on', on);
    tab.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}

function drawFields() {
  const fields = HOME_FORMS[state.tab].fields;
  const today = nairobiDateString();
  $('hs-fields').innerHTML = fields.map(f => {
    const picked = state.picks[f.key] || '';
    if (f.date) {
      const min = f.key === 'check_out' && state.picks.check_in ? state.picks.check_in : today;
      return `<label class="hsf hsf-date">${f.name}<input type="date" data-date="${f.key}" min="${min}" value="${escapeHtml(picked)}"></label>`;
    }
    return `<button type="button" class="hsf${picked ? ' picked' : ''}" data-field="${f.key}" aria-expanded="${state.open === f.key}"><span>${escapeHtml(picked || f.name)}</span>${CHEVRON}</button>`;
  }).join('');
  const field = fields.find(f => f.key === state.open);
  const box = $('hs-options');
  box.hidden = !field;
  box.innerHTML = field
    ? `<strong>${field.name}</strong><div class="hso-list">` + ['Any', ...field.options.map(o => o.label)].map(label => {
      const on = label === 'Any' ? !state.picks[field.key] : state.picks[field.key] === label;
      return `<button type="button" class="hso${on ? ' on' : ''}" aria-pressed="${on}" data-option="${escapeHtml(label)}">${escapeHtml(label)}</button>`;
    }).join('') + '</div>'
    : '';
  const note = $('hs-note');
  note.textContent = datesWrong(state.picks) ? 'Check out must be after check in.'
    : state.tab === 'stays' && state.picks.guests ? 'Stays that haven’t said how many guests they sleep are included. The host will confirm.' : '';
  note.hidden = !note.textContent;
}

function drawPlaces() {
  $('hs-places').hidden = state.open !== 'place';
  $('hs-clear').hidden = !state.place;
  if (state.open !== 'place') return;
  const text = state.place.trim();
  const exact = countyByName(text);
  const list = exact ? countiesMatching('') : countiesMatching(text);
  $('hs-places-title').textContent = !text || exact ? 'All 47 counties' : list.length ? 'Matching counties' : 'No county by that name. Searching towns and estates.';
  $('hs-counties').innerHTML = list.map(c =>
    `<button type="button" class="hso${c === exact ? ' on' : ''}" aria-pressed="${c === exact}" data-county="${escapeHtml(c)}">${escapeHtml(c)}</button>`).join('');
  const all = $('hs-everywhere');
  all.hidden = !text;
  all.textContent = `Search all of OMARI for “${text}”`;
}

function drawRowHead() {
  const results = state.mode === 'results';
  $('g-home-title').innerHTML = results ? escapeHtml(HOME_FORMS[state.tab].title) : 'Featured <span>listings</span>';
  $('g-home-link').textContent = results ? 'Show featured' : 'View all →';
  // A stay search already lists the stays, so the section below would repeat them.
  $('home-stays').hidden = results && state.tab === 'stays';
}

// The whole box folds to one line, which names what is being searched.
function drawFold() {
  $('hs-fold').setAttribute('aria-expanded', String(!state.folded));
  $('hs-fold-word').textContent = state.folded ? 'Show' : 'Hide';
  $('hs-body').hidden = state.folded;
  $('hs-panel').classList.toggle('folded', state.folded);
  $('hs-summary').textContent = state.folded
    ? [HOME_FORMS[state.tab].tab, state.place.trim(), ...HOME_FORMS[state.tab].fields.map(f => state.picks[f.key])].filter(Boolean).join(', ') : '';
}

function fold(folded) {
  Object.assign(state, { folded, open: null });
  try { localStorage.setItem('omari_home_filter', folded ? 'folded' : 'open'); } catch { /* private browsing: just not remembered */ }
  draw();
}

function savedFold() {
  try { return localStorage.getItem('omari_home_filter') === 'folded'; } catch { return false; }
}

function draw() { drawFold(); drawTabs(); drawFields(); drawPlaces(); drawRowHead(); }

function drawResults(data) {
  const grid = $('g-home');
  const rows = data.data || [];
  const total = Number(data.total) || 0;
  $('g-home-sub').textContent = total > rows.length ? `The newest ${rows.length} of ${total.toLocaleString('en-KE')}. Add a filter to narrow them.` : '';
  if (rows.length) {
    grid.innerHTML = renderListingRows(rows);
    applyCurrency();
  } else {
    grid.innerHTML = '<div class="home-none">Nothing matches these filters yet. Clear them, or post a property request and agents will reply to you.'
      + '<div><button type="button" class="btn bp" data-home-clear>Clear filters</button><button type="button" class="btn bg" onclick="SP(\'requests\')">Post a request</button></div></div>';
  }
  grid.scrollLeft = 0;
}

// Fetches the current search. The count is needed for the button even while
// featured listings are showing; the rows are drawn only in results mode.
async function search() {
  const mine = ++request;
  const mode = state.mode;
  const button = $('hs-go');
  if (datesWrong(state.picks)) { state.total = null; button.textContent = searchLabel(state.tab, null); return; }
  try {
    const res = await fetch('/api/listings?' + listingQuery(state.tab, state.picks, state.place, mode === 'results' ? LIMIT : 1));
    if (!res.ok) throw new Error('Listings request failed (' + res.status + ')');
    const data = await res.json();
    if (mine !== request) return; // a newer search has started
    state.total = Number(data.total) || 0;
    button.textContent = searchLabel(state.tab, state.total);
    if (mode === 'results') drawResults(data);
  } catch (err) {
    if (mine !== request) return;
    console.error('Homepage search failed:', err);
    state.total = null;
    button.textContent = searchLabel(state.tab, null);
    if (mode === 'results') {
      $('g-home').innerHTML = '<div class="home-none">Unable to load listings. Check your connection and try again.<div><button type="button" class="btn bp" data-home-retry>Try again</button></div></div>';
    }
  }
}

function change(patch, wait = 0) {
  Object.assign(state, patch, { mode: 'results' });
  $('g-home').dataset.mode = 'results'; // a slow featured request must not overwrite results
  draw();
  clearTimeout(timer);
  if (wait) timer = setTimeout(search, wait); else search();
}

function clearFilters() {
  $('hs').value = '';
  change({ picks: {}, place: '', open: null });
}

function showFeatured() {
  request++;
  clearTimeout(timer);
  $('hs').value = '';
  Object.assign(state, { mode: 'featured', picks: {}, place: '', open: null });
  delete $('g-home').dataset.mode;
  $('g-home').scrollLeft = 0;
  draw();
  loadHomeFeatured();
  search();
}

function showResults() {
  if (datesWrong(state.picks)) return;
  if (state.total === 0) { clearFilters(); return; }
  if (state.mode !== 'results') change({ open: null });
  else { state.open = null; draw(); }
  const top = $('home-results').getBoundingClientRect().top + window.scrollY - 64;
  window.scrollTo({ top, behavior: reducedMotion() ? 'auto' : 'smooth' });
}

export function homeSearchMarkup() {
  return `
      <div class="hsp" id="hs-panel">
        <button type="button" class="hsp-fold" id="hs-fold" aria-expanded="true" aria-controls="hs-body"><span>Search and filters<small id="hs-summary"></small></span><b><span id="hs-fold-word">Hide</span>${CHEVRON}</b></button>
        <div class="hsp-body" id="hs-body">
        <div class="hstabs" id="hs-tabs" role="group" aria-label="What are you looking for?">
          ${Object.entries(HOME_FORMS).map(([key, f], i) => `<button type="button" class="hstab${i ? '' : ' on'}" data-mode="${key}" aria-pressed="${!i}">${f.tab}</button>`).join('')}
        </div>
        <div class="hsp-place">
          <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M16.500 16.500L21 21"/></svg>
          <input type="text" id="hs" aria-label="Location" placeholder="Town, estate or county" autocomplete="off">
          <button type="button" id="hs-clear" aria-label="Clear location" hidden>✕</button>
        </div>
        <div class="hsp-box" id="hs-places" role="group" aria-label="Choose a county" hidden>
          <div class="hsp-box-head"><strong id="hs-places-title">All 47 counties</strong><button type="button" id="hs-places-close">Close</button></div>
          <div class="hsp-scroll">
            <div class="hso-list" id="hs-counties"></div>
            <div id="hs-suggest"></div>
            <button type="button" class="hsp-all" id="hs-everywhere" hidden></button>
          </div>
        </div>
        <div class="hsp-fields" id="hs-fields"></div>
        <div class="hsp-box" id="hs-options" role="group" aria-label="Choose one" hidden></div>
        <div class="hsp-note" id="hs-note" role="status" hidden></div>
        <button type="button" class="hsp-go" id="hs-go">${searchLabel('buy', null)}</button>
        </div>
      </div>`;
}

export function initHomeSearch() {
  const panel = $('hs-panel');
  if (!panel) return;
  state = { tab: 'buy', picks: {}, place: '', open: null, mode: 'featured', total: null, folded: savedFold() };
  draw();

  panel.addEventListener('click', e => {
    const hit = sel => e.target.closest(sel);
    if (hit('#hs-fold')) return fold(!state.folded);
    const tab = hit('.hstab');
    if (tab) return change({ tab: tab.dataset.mode, picks: {}, open: null });
    const field = hit('[data-field]');
    if (field) { state.open = state.open === field.dataset.field ? null : field.dataset.field; return draw(); }
    const option = hit('[data-option]');
    if (option) {
      const label = option.dataset.option;
      return change({ picks: { ...state.picks, [state.open]: label === 'Any' ? '' : label }, open: null });
    }
    const county = hit('[data-county]');
    if (county) {
      const place = countyByName(state.place) === county.dataset.county ? '' : county.dataset.county;
      $('hs').value = place;
      return change({ place, open: null });
    }
    if (hit('#hs-places-close')) { state.open = null; return draw(); }
    if (hit('#hs-clear')) { $('hs').value = ''; return change({ place: '' }); }
    if (hit('#hs-everywhere')) return window.runGlobalSearch(state.place);
    if (hit('#hs-go')) return showResults();
    return undefined;
  });
  panel.addEventListener('change', e => {
    const key = e.target.dataset && e.target.dataset.date;
    if (key) change({ picks: { ...state.picks, [key]: e.target.value } });
  });
  const input = $('hs');
  const openPlaces = () => { if (state.open !== 'place') { state.open = 'place'; draw(); } };
  input.addEventListener('focus', openPlaces);
  input.addEventListener('click', openPlaces);
  input.addEventListener('input', () => change({ place: input.value, open: 'place' }, 250));
  input.addEventListener('keydown', e => { if (e.key === 'Enter') { input.blur(); showResults(); } });
  panel.addEventListener('keydown', e => { if (e.key === 'Escape' && state.open) { state.open = null; draw(); } });

  $('g-home-link').addEventListener('click', () => {
    if (state.mode === 'results') showFeatured();
    else { navigate('properties'); window.setTgl('buy'); }
  });
  $('g-home').addEventListener('click', e => {
    if (e.target.closest('[data-home-clear]')) clearFilters();
    if (e.target.closest('[data-home-retry]')) search();
  });
  watchSwipeRow($('g-home'), $('g-home-nav'));
  // The homepage markup exists behind every page; only count for visitors
  // who are actually on it. Elsewhere the first tap does it.
  if (window.location.pathname === '/') search();
}
