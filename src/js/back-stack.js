// ── The app's Back stack ───────────────────────────────────────────────────
// Pressing Back (the browser's, or a phone's button or swipe) always returns
// to the screen shown immediately before: a page, a dashboard section or tab,
// or whatever was behind a pop-up, menu or open conversation.
//
// It is the browser's own history, with one entry per screen. Pages are
// reported by the router (setAddress), sections and tabs by the function that
// switches them (viewChanged), and pop-ups are noticed by watching the page,
// so the many places that open and close one need no changes. An entry is:
//   i       its position in the stack
//   base    the page's address
//   path    the address shown (differs from base only when a pop-up has its
//           own link, such as /listing/12)
//   view    the section or tab showing, or null
//   layers  the pop-ups open, in order
//   own     the pop-up this entry was made for, or null. Closing that pop-up
//           by hand takes the entry off again, so Back never needs a second
//           press to do something.
//   opened  how many times each of `layers` had been opened, to tell whether
//           it still holds the same content
//   y       how far down the page was

import { ROLE_DASHBOARD_PAGES } from './routing.js';

// Pop-ups that show something, as opposed to asking for input or taking a
// payment. Going back to one of these shows it again; going back past any
// other skips to the page behind it.
const REOPENABLE = new Set(['m-real-view', 'm-prop', 'm-blog', 'm-building-view', 'm-agent-page', 'thread']);

const PORTALS = {
  'landlord-dashboard': 'landlord-portal', 'host-dashboard': 'host-portal',
  'provider-dashboard': 'provider-portal', 'admin-dashboard': 'admin-portal',
};
const PORTAL_NAV = { 'landlord-dashboard': 'ldpNav', 'host-dashboard': 'hdNav', 'provider-dashboard': 'pdNav' };
// Pages whose tabs are panels shown one at a time: the panels' id prefix, and
// the function that switches them.
const TAB_PAGES = {
  'agent-dashboard': ['crm-panel-', 'setCRMTab'],
  services: ['svc-panel-', 'setSvcTab'],
  stays: ['stays-panel-', 'setStaysTab'],
};
const HOME = { base: '/', path: '/', view: null, layers: [], own: null, opened: {}, y: 0 };
const AUTH_PAGES = ['signin', 'signup', 'forgot-password', 'reset-password'];

const $ = id => document.getElementById(id);
const onScreen = el => el.getClientRects().length > 0;
const shownPage = () => document.querySelector('.page.act')?.id || 'home';

// ── Sections and tabs ──────────────────────────────────────────────────────
function currentView(page = shownPage()) {
  if (PORTALS[page]) return $(PORTALS[page])?.querySelector('.ldp-view.active')?.id || null;
  if (TAB_PAGES[page]) {
    const [prefix] = TAB_PAGES[page];
    const panel = [...document.querySelectorAll(`[id^="${prefix}"]`)].find(el => el.style.display !== 'none');
    return panel ? panel.id.slice(prefix.length) : null;
  }
  return null;
}

function showView(page, view) {
  if (!view || currentView(page) === view) return;
  const item = (portal, name) => $(portal)?.querySelector(`.ldp-nav-item[onclick*="'${name}'"]`) || null;
  if (page === 'admin-dashboard') {
    const section = view.replace('ad-section-', '');
    window.adminSetSection?.(section, item('admin-portal', section));
  } else if (PORTAL_NAV[page]) window[PORTAL_NAV[page]]?.(item(PORTALS[page], view), view);
  else if (page === 'agent-dashboard') window.setCRMTab?.(view, item('agent-portal', view));
  else if (TAB_PAGES[page]) window[TAB_PAGES[page][1]]?.(view);
}

// ── Pop-ups, menus and open conversations ──────────────────────────────────
const LAYER_SELECTOR = '.mo, #mm, .ldp-sidebar, .help-guide-back, .notif-panel, .ldp-notif-panel, .msg-body, .ldp-msg-grid';
// Dropdowns only count where they cover the screen.
const smallScreen = () => window.matchMedia('(max-width: 900px)').matches;

function layerId(el) {
  if (el.classList.contains('mo')) return el.classList.contains('op') ? el.id : null;
  if (el.id === 'mm') return el.classList.contains('op') && onScreen(el) ? 'mm' : null;
  if (el.classList.contains('ldp-sidebar')) return el.classList.contains('mobile-open') && onScreen(el) && smallScreen() ? 'sidebar' : null;
  if (el.classList.contains('help-guide-back')) return el.hidden ? null : 'guide';
  if (el.classList.contains('notif-panel') || el.classList.contains('ldp-notif-panel')) {
    return el.classList.contains('open') && onScreen(el) && smallScreen() ? el.id : null;
  }
  // An open conversation is a screen of its own only where it hides the list.
  const back = el.querySelector('.msg-back-btn, .ldp-msg-back-btn');
  return el.classList.contains('conversation-active') && back && onScreen(back) ? 'thread' : null;
}
const threadEls = () => [...document.querySelectorAll('.msg-body, .ldp-msg-grid')].filter(onScreen);

function closeLayer(id) {
  if (id === 'mm') { $('mm').classList.remove('op'); return; }
  if (id === 'sidebar') { window.closePortalSidebar?.(); return; }
  if (id === 'guide') { document.querySelector('.help-guide-skip')?.click(); return; }
  if (id === 'thread') { threadEls().forEach(el => el.classList.remove('conversation-active')); return; }
  const el = $(id);
  if (!el) return;
  if (!el.classList.contains('mo')) { el.classList.remove('open'); return; }
  // Its own ✕, so whatever closing it normally tidies up still happens.
  el.querySelector('.mx')?.click();
  if (el.classList.contains('op')) { el.classList.remove('op'); document.body.style.overflow = ''; }
}

const timesOpened = {};
function reopenLayer(id, opened) {
  if (!REOPENABLE.has(id) || !opened || timesOpened[id] !== opened[id]) return false;
  if (id === 'thread') { threadEls().forEach(el => el.classList.add('conversation-active')); return true; }
  const el = $(id);
  if (!el) return false;
  el.classList.add('op');
  document.body.style.overflow = 'hidden';
  return true;
}

let order = [];
function openLayers() {
  const now = new Set([...document.querySelectorAll(LAYER_SELECTOR)].map(layerId).filter(Boolean));
  order = order.filter(id => now.has(id));
  for (const id of now) if (!order.includes(id)) order.push(id);
  return [...order];
}

// ── The stack ──────────────────────────────────────────────────────────────
const trail = []; // entries seen since this page load, by position
let cur;
let mode = 'boot'; // boot | live | restore
let traversing = 0; // our own history.go(), which changes nothing on screen
let queued = [];
let gesture = 0;
let layerPath = null;
let leavingY = null;

const same = (a, b) => a.length === b.length && a.every((x, n) => x === b[n]);
const openedNow = layers => Object.fromEntries(layers.map(id => [id, timesOpened[id] || 0]));
// Leaves the address alone when it is already right, so a link's ?query or
// #part is still there for whatever reads it.
const store = () => window.history.replaceState({ omari: 1, ...cur }, '', window.location.pathname === cur.path ? undefined : cur.path);

function put(entry, push) {
  if (push) {
    cur.y = leavingY ?? window.scrollY;
    store();
    cur = { ...entry, i: cur.i + 1, y: 0 };
    window.history.pushState({ omari: 1, ...cur }, '', cur.path);
    trail.length = cur.i;
  } else {
    cur = { ...cur, ...entry };
    store();
  }
  trail[cur.i] = cur;
  leavingY = null;
}

function goBy(n) {
  const id = traversing = Date.now();
  window.history.go(n);
  // A move that never happens must not leave the stack waiting for it.
  setTimeout(() => { if (traversing === id) settle(); }, 1500);
}
function settle() {
  traversing = 0;
  const jobs = queued; queued = [];
  jobs.forEach(job => job());
  sync();
}

// The router moved to a page. Outside normal use (starting up, or going back)
// the address is corrected in place, never added.
export function setAddress(path) {
  if (traversing) { queued.push(() => setAddress(path)); return; }
  if (mode !== 'live') { put({ base: path, path }, false); return; }
  if (cur.base === path) return;
  const entry = { base: path, path, view: currentView(), layers: [], own: null, opened: {}, gesture };
  // Leaving from a pop-up: keep it to come back to if it can be shown again,
  // otherwise the new page takes its place in the stack.
  put(entry, !cur.own || REOPENABLE.has(cur.own));
}
// Called before the router switches page, while the old one is still showing.
export function leavingPage() { leavingY = window.scrollY; }
export const isGoingBack = () => mode === 'restore';

// Called by whatever switches a dashboard section or a tab.
export function viewChanged() { queueMicrotask(sync); }

// The next pop-up to open is this address's own (/listing/12, /blog/…).
export function nextLayerHasAddress(path) { layerPath = path; }

// Brings the stack in line with what is on screen.
function sync() {
  if (mode !== 'live' || traversing) return;
  const view = currentView();
  const layers = openLayers();
  if (view !== cur.view) {
    // A section the app chose while arriving isn't a step the person took.
    const arrived = cur.gesture === gesture && !cur.own;
    const change = { view, layers, own: null, opened: openedNow(layers), path: cur.base, gesture };
    if (arrived || (cur.own && !layers.includes(cur.own))) put(change, false);
    else put({ ...cur, ...change }, true);
    return;
  }
  if (same(layers, cur.layers)) return;
  const added = layers.filter(id => !cur.layers.includes(id));
  if (added.length) {
    const swapped = cur.own && !layers.includes(cur.own);
    const entry = { layers, own: added[added.length - 1], opened: openedNow(layers), path: layerPath || cur.base, gesture };
    layerPath = null;
    put(swapped ? entry : { ...cur, ...entry }, !swapped);
    return;
  }
  // Something was closed by hand: take its entry off, and any closed with it.
  let steps = 0;
  while (trail[cur.i - steps]?.own && !layers.includes(trail[cur.i - steps].own)) steps += 1;
  if (steps && cur.i - steps >= 0) goBy(-steps);
  else put({ layers, opened: openedNow(layers) }, false);
}

// ── Going back (and forward) ───────────────────────────────────────────────
let router = null;
let run = 0;
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const looks = () => [cur.base, currentView(), ...openLayers()].join('|');

function returnTo(y) {
  if (!y) { window.scrollTo(0, 0); return; }
  // Lists reload after the page shows, which can shorten it again, so hold the
  // place until it has been steady for a moment. Stops as soon as the person
  // does anything.
  const from = gesture, until = Date.now() + 4000;
  let steadySince = 0;
  (function step() {
    if (gesture !== from || Date.now() > until) return;
    const most = document.documentElement.scrollHeight - window.innerHeight;
    if (Math.abs(window.scrollY - Math.min(y, most)) > 2) window.scrollTo({ top: Math.min(y, most), behavior: 'instant' });
    if (most < y) steadySince = 0;
    else if (!steadySince) steadySince = Date.now();
    else if (Date.now() - steadySince > 1000) return;
    requestAnimationFrame(step);
  })();
}

async function restore(target, back) {
  const mine = run += 1;
  const before = looks();
  // Nothing useful is on the sign-in pages once signed in: step over them, or
  // show the home page when they are where the app was opened.
  const signedInAlready = back && window.currentUser && AUTH_PAGES.includes(target.base.slice(1));
  if (signedInAlready && !target.i) target = { ...target, ...HOME };
  const pageShown = cur.base === target.base;
  mode = 'restore';
  cur = target;
  trail[cur.i] = cur;
  if (signedInAlready && cur.i > 0) { mode = 'live'; window.history.back(); return; }
  if (!pageShown) openLayers().reverse().forEach(closeLayer);
  if (!pageShown) await router.showPage(target.base);
  if (mine !== run) return;
  showView(shownPage(), target.view);
  openLayers().reverse().filter(id => !target.layers.includes(id)).forEach(closeLayer);
  for (const id of target.layers) if (!openLayers().includes(id)) reopenLayer(id, target.opened);
  // Not the same content any more, but it has a link of its own to load from.
  if (target.path !== target.base && !openLayers().length) await router.showLayer(target.path);
  await tick();
  if (mine !== run) return;
  if (!pageShown) returnTo(target.y);
  const layers = openLayers();
  const lost = target.own && !layers.includes(target.own);
  // cur.base, not target.base: the router may have redirected.
  put({ view: currentView(), layers, opened: openedNow(layers), own: lost ? null : target.own, path: lost ? cur.base : target.path, gesture }, false);
  mode = 'live';
  // Back must always change something: step over an entry that looks the same.
  if (back && cur.i > 0 && looks() === before) window.history.back();
}

window.addEventListener('popstate', e => {
  if (traversing) {
    if (e.state?.omari) { const { omari, ...entry } = e.state; cur = entry; trail[cur.i] = cur; }
    const layers = openLayers();
    if (!same(layers, cur.layers)) put({ layers, opened: openedNow(layers) }, false);
    settle();
    return;
  }
  if (!e.state?.omari) { // a bare #anchor on the same page
    if (window.location.pathname === cur.path) { cur = { ...cur, i: cur.i + 1, own: null }; store(); trail[cur.i] = cur; return; }
    restore({ i: 0, base: window.location.pathname, path: window.location.pathname, view: null, layers: [], own: null, opened: {}, y: 0 }, true);
    return;
  }
  const { omari, ...target } = e.state;
  restore(target, target.i < cur.i);
});

// For the app's own "← Back to …" links: go back if that page is what is
// behind this one, otherwise open it.
export function backTo(page, path) {
  if (trail[cur.i - 1]?.base === path) window.history.back();
  else window.SP(page);
}

// ── Starting up ────────────────────────────────────────────────────────────
// showPage(path) and showLayer(path) come from the router.
export function startBackStack(routerFns) {
  router = routerFns;
  window.history.scrollRestoration = 'manual';
  const path = window.location.pathname;
  const saved = window.history.state?.omari ? window.history.state : null;
  cur = { i: 0, view: null, y: 0, ...(saved || {}), base: path, path, layers: [], own: null, opened: {}, gesture };
  delete cur.omari;
  trail[cur.i] = cur;
  store();

  const press = () => { gesture += 1; };
  for (const type of ['pointerdown', 'keydown', 'wheel', 'touchstart']) window.addEventListener(type, press, { capture: true, passive: true });
  // href="#" is a button here; following it would add an empty step.
  window.addEventListener('click', e => { if (e.target.closest?.('a[href="#"]')) e.preventDefault(); }, true);
  window.addEventListener('pagehide', () => { if (mode === 'live') { cur.y = window.scrollY; store(); } });

  let seen = new Set();
  new MutationObserver(changes => {
    if (!changes.some(c => c.target.matches?.(LAYER_SELECTOR))) return;
    const open = new Set(openLayers());
    if (mode !== 'restore') for (const id of open) if (!seen.has(id)) timesOpened[id] = (timesOpened[id] || 0) + 1;
    seen = open;
    sync();
  }).observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['class', 'hidden'] });
}

// The first page is showing. After a refresh, a dashboard opens on its first
// section as it always has; Back still goes to the section before.
export function backStackReady() {
  if (cur.y) returnTo(cur.y);
  put({ view: currentView(), gesture }, false);
  // The app can open straight on a dashboard (an icon added while it was
  // showing, a bookmark, a link) with nothing of its own behind it, and Back
  // would leave the app. Put the home page there. Chrome's Back button skips
  // an entry added before the person has touched the page, so Back pressed
  // first thing still leaves; any tap makes this one count.
  const appBehind = window.navigation ? window.navigation.canGoBack : window.history.length > 1;
  if (!appBehind && ROLE_DASHBOARD_PAGES[cur.base.slice(1)]) {
    const dashboard = cur;
    put({ ...HOME, i: 0 }, false);
    put(dashboard, true);
  }
  mode = 'live';
  sync();
}
