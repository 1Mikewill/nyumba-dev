// Dashboard help: what each page, section and button is for.
//
// Three pieces, all reading the words in dashboard-help-content.js:
//   - an ⓘ beside a section title (any element marked data-help="topic")
//     opens a short note about that section;
//   - "About this page" in the top bar explains the page that's showing,
//     button by button;
//   - "How it works" opens a step-by-step guide, which also opens by itself
//     the first time someone opens their dashboard on a device.
//
// One shared note and one shared guide live on <body>, above the dashboards
// and their modals. Clicks are handled by one delegated listener, so the
// dashboards' markup only carries data attributes.
import { DASHBOARD_HELP, pageTopicKey } from './dashboard-help-content.js';
import { escapeHtml } from './rendering.js';

const SEEN_KEY = role => 'omari_guide_seen_' + role;

// Where each dashboard's views live, to tell which page is showing.
const PORTALS = {
  landlord: '#landlord-portal', host: '#host-portal', provider: '#provider-portal', agent: '#agent-portal',
};
// Each dashboard's outermost element.
const ROOTS = { ...PORTALS, buyer: '#user-dashboard' };

// Called each time a dashboard opens (router.js): puts the help buttons in
// its top bar, an ⓘ on its marked sections, and opens the guide if this is
// the first visit on this device.
export function showDashboardHelp(role) {
  const root = ROOTS[role] ? document.querySelector(ROOTS[role]) : null;
  if (!root || !DASHBOARD_HELP[role]) return;
  // First in a dashboard's top bar; after the buttons on the buyer page.
  const ownBar = root.querySelector('[data-help-bar]');
  const bar = ownBar || root.querySelector('.ldp-topbar-right');
  if (bar && !bar.querySelector('.help-bar')) bar.insertAdjacentHTML(ownBar ? 'beforeend' : 'afterbegin', helpBarHtml(role));
  attachDashboardHelp(role, root);
  maybeShowDashboardGuide(role, function () { return dashboardShowing(role); });
}

function dashboardShowing(role) {
  if (!window.currentUser) return false;
  const root = ROOTS[role] ? document.querySelector(ROOTS[role]) : null;
  if (!root) return false;
  return role === 'buyer' ? root.classList.contains('act') : root.classList.contains('open');
}

export function helpIconHtml(role, key) {
  const topic = DASHBOARD_HELP[role] && DASHBOARD_HELP[role].topics[key];
  if (!topic) return '';
  return '<button type="button" class="help-i" data-help-role="' + escapeHtml(role) + '" data-help-key="' + escapeHtml(key) + '"'
    + ' aria-label="What is ' + escapeHtml(topic.title) + '?" title="What is this?">i</button>';
}

// The top bar's two help buttons. withPage is false for the buyer
// dashboard, which is a single page.
export function helpBarHtml(role, withPage = true) {
  return '<span class="help-bar">'
    + (withPage ? '<button type="button" class="help-bar-btn help-page-btn" data-help-role="' + escapeHtml(role) + '" title="About this page" aria-label="About this page"><span aria-hidden="true">ⓘ</span><span class="help-bar-label">About this page</span></button>' : '')
    + '<button type="button" class="help-bar-btn help-guide-btn" data-guide-role="' + escapeHtml(role) + '" title="How it works" aria-label="How it works"><span aria-hidden="true">?</span><span class="help-bar-label">How it works</span></button>'
    + '</span>';
}

// Adds an ⓘ to every [data-help] title inside root (once), and names the
// icon-only controls (menu, bell, settings) for screen readers.
export function attachDashboardHelp(role, root) {
  if (!root || !DASHBOARD_HELP[role]) return;
  root.querySelectorAll('[data-help]').forEach(function (el) {
    if (el.querySelector(':scope > .help-i')) return;
    el.insertAdjacentHTML('beforeend', ' ' + helpIconHtml(role, el.getAttribute('data-help')));
  });
  labelIconControls(root);
}

const ICON_LABELS = [
  ['.ldp-hamburger', 'Open menu'],
  ['[id$="-notif-btn"]', 'Notifications'],
  ['.ldp-icon-btn[onclick*="ldp-settings"]', 'Settings'],
  ['.ldp-icon-btn[onclick*="toggleTheme"]', 'Switch light or dark mode'],
];

function labelIconControls(root) {
  ICON_LABELS.forEach(function ([sel, label]) {
    root.querySelectorAll(sel).forEach(function (el) {
      if (!el.getAttribute('aria-label')) el.setAttribute('aria-label', label);
      if (!el.getAttribute('title')) el.setAttribute('title', label);
      // These are <div>s; make them reachable and usable by keyboard too.
      if (el.tagName !== 'BUTTON') {
        el.setAttribute('role', 'button');
        if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '0');
      }
    });
  });
}

// ── The note (one at a time) ─────────────────────────────────────────────
let noteEl = null;
let noteTrigger = null;

function ensureNote() {
  if (noteEl) return noteEl;
  noteEl = document.createElement('div');
  noteEl.id = 'help-note';
  noteEl.className = 'help-note';
  noteEl.setAttribute('role', 'dialog');
  noteEl.setAttribute('aria-labelledby', 'help-note-title');
  noteEl.hidden = true;
  noteEl.innerHTML = '<button type="button" class="help-note-x" aria-label="Close">✕</button>'
    + '<div class="help-note-title" id="help-note-title"></div><div class="help-note-body"></div>';
  noteEl.querySelector('.help-note-x').addEventListener('click', closeHelpNote);
  document.body.appendChild(noteEl);
  return noteEl;
}

export function topicHtml(topic) {
  const items = (topic.items || []).map(function ([label, text]) {
    return '<li><b>' + escapeHtml(label) + '</b> ' + escapeHtml(text) + '</li>';
  }).join('');
  return (topic.intro ? '<p>' + escapeHtml(topic.intro) + '</p>' : '') + (items ? '<ul>' + items + '</ul>' : '');
}

export function openHelpNote(role, key, trigger) {
  const topic = DASHBOARD_HELP[role] && DASHBOARD_HELP[role].topics[key];
  if (!topic) return;
  const el = ensureNote();
  if (!el.hidden && noteTrigger === trigger) { closeHelpNote(); return; }
  closeHelpNote();
  el.querySelector('.help-note-title').textContent = topic.title;
  el.querySelector('.help-note-body').innerHTML = topicHtml(topic);
  el.dataset.role = role;
  el.dataset.key = key;
  el.hidden = false;
  noteTrigger = trigger || null;
  if (noteTrigger) noteTrigger.setAttribute('aria-expanded', 'true');
  placeNote(el, noteTrigger);
  el.querySelector('.help-note-x').focus({ preventScroll: true });
}

// Beside the button on a wide screen; a sheet from the bottom on a phone
// (CSS does that below 640px, so only the wide case needs placing).
function placeNote(el, trigger) {
  el.style.left = ''; el.style.top = '';
  if (!trigger || window.innerWidth < 640) return;
  const r = trigger.getBoundingClientRect();
  const w = el.offsetWidth, h = el.offsetHeight, gap = 8, pad = 12;
  let left = Math.min(Math.max(pad, r.left + r.width / 2 - w / 2), window.innerWidth - w - pad);
  let top = r.bottom + gap;
  if (top + h > window.innerHeight - pad && r.top - gap - h > pad) top = r.top - gap - h;
  el.style.left = Math.round(left) + 'px';
  el.style.top = Math.round(Math.max(pad, top)) + 'px';
}

export function closeHelpNote() {
  if (!noteEl || noteEl.hidden) return;
  noteEl.hidden = true;
  if (noteTrigger) {
    noteTrigger.setAttribute('aria-expanded', 'false');
    if (document.activeElement && noteEl.contains(document.activeElement)) noteTrigger.focus({ preventScroll: true });
  }
  noteTrigger = null;
}

// The page that's showing in a dashboard: its active view, or for the
// agent CRM the panel that isn't hidden.
export function activeViewId(role) {
  // The buyer dashboard is a single page with no views.
  const portal = PORTALS[role] ? document.querySelector(PORTALS[role]) : null;
  if (!portal) return null;
  if (role === 'agent') {
    const panel = Array.from(portal.querySelectorAll('[id^="crm-panel-"]')).find(p => p.style.display !== 'none');
    return panel ? panel.id : null;
  }
  const view = portal.querySelector('.ldp-view.active');
  return view ? view.id : null;
}

export function openPageHelp(role, trigger) {
  const key = pageTopicKey(role, activeViewId(role));
  if (key) openHelpNote(role, key, trigger);
}

// ── The guide ────────────────────────────────────────────────────────────
let guideEl = null;
let guideRole = null;
let guideStep = 0;
let guideTrigger = null;

function ensureGuide() {
  if (guideEl) return guideEl;
  guideEl = document.createElement('div');
  guideEl.id = 'help-guide';
  guideEl.className = 'help-guide-back';
  guideEl.hidden = true;
  guideEl.innerHTML = '<div class="help-guide" role="dialog" aria-modal="true" aria-labelledby="help-guide-title">'
    + '<div class="help-guide-top"><span class="help-guide-count"></span>'
    + '<button type="button" class="help-guide-skip">Skip</button></div>'
    + '<div class="help-guide-title" id="help-guide-title"></div>'
    + '<div class="help-guide-body"></div>'
    + '<div class="help-guide-dots" aria-hidden="true"></div>'
    + '<div class="help-guide-nav"><button type="button" class="btn bg help-guide-prev">Back</button>'
    + '<button type="button" class="btn bp help-guide-next">Next</button></div>'
    + '</div>';
  guideEl.querySelector('.help-guide-skip').addEventListener('click', closeDashboardGuide);
  guideEl.querySelector('.help-guide-prev').addEventListener('click', function () { showGuideStep(guideStep - 1); });
  guideEl.querySelector('.help-guide-next').addEventListener('click', function () {
    const steps = DASHBOARD_HELP[guideRole].guide;
    if (guideStep >= steps.length - 1) closeDashboardGuide(); else showGuideStep(guideStep + 1);
  });
  // A tap on the dimmed background closes it, like the app's other modals.
  guideEl.addEventListener('click', function (e) { if (e.target === guideEl) closeDashboardGuide(); });
  document.body.appendChild(guideEl);
  return guideEl;
}

function showGuideStep(i) {
  const steps = DASHBOARD_HELP[guideRole].guide;
  guideStep = Math.max(0, Math.min(i, steps.length - 1));
  const step = steps[guideStep];
  const el = guideEl;
  el.querySelector('.help-guide-count').textContent = DASHBOARD_HELP[guideRole].name + ' · ' + (guideStep + 1) + ' of ' + steps.length;
  el.querySelector('.help-guide-title').textContent = step.title;
  el.querySelector('.help-guide-body').textContent = step.body;
  el.querySelector('.help-guide-dots').innerHTML = steps.map((_, n) => '<span class="' + (n === guideStep ? 'on' : '') + '"></span>').join('');
  el.querySelector('.help-guide-prev').style.visibility = guideStep === 0 ? 'hidden' : '';
  const last = guideStep === steps.length - 1;
  el.querySelector('.help-guide-next').textContent = last ? 'Got it' : 'Next';
  el.querySelector('.help-guide-skip').style.visibility = last ? 'hidden' : '';
  el.querySelector('.help-guide-next').focus({ preventScroll: true });
}

export function openDashboardGuide(role, trigger) {
  if (!DASHBOARD_HELP[role] || !DASHBOARD_HELP[role].guide.length) return;
  closeHelpNote();
  ensureGuide();
  guideRole = role;
  guideTrigger = trigger || null;
  guideEl.hidden = false;
  showGuideStep(0);
  markGuideSeen(role);
}

export function closeDashboardGuide() {
  if (!guideEl || guideEl.hidden) return;
  guideEl.hidden = true;
  if (guideTrigger) guideTrigger.focus({ preventScroll: true });
  guideTrigger = null;
}

function markGuideSeen(role) {
  try { localStorage.setItem(SEEN_KEY(role), '1'); } catch (e) { /* private mode: it may show again */ }
}

export function guideSeen(role) {
  try { return localStorage.getItem(SEEN_KEY(role)) === '1'; } catch (e) { return true; }
}

// Opens the guide the first time this dashboard is opened on this device.
// Automated browsers (the test suite) don't get it unasked, or it would sit
// over every dashboard test; a test that wants it sets omari_guide_autoopen.
export function maybeShowDashboardGuide(role, isShowing) {
  if (guideSeen(role)) return;
  let forced = false;
  try { forced = localStorage.getItem('omari_guide_autoopen') === '1'; } catch (e) { /* ignore */ }
  if (navigator.webdriver && !forced) return;
  // After the dashboard has painted, and only if it's still the page on
  // screen (the person may have moved on).
  setTimeout(function () {
    if (guideSeen(role)) return;
    if (typeof isShowing === 'function' && !isShowing()) return;
    openDashboardGuide(role);
  }, 700);
}

// ── One listener for every help control on the page ──────────────────────
if (typeof document !== 'undefined') {
  document.addEventListener('click', function (e) {
    const t = e.target.closest && e.target.closest('.help-i, .help-page-btn, .help-guide-btn');
    if (t) {
      e.preventDefault();
      e.stopPropagation();
      if (t.classList.contains('help-i')) openHelpNote(t.dataset.helpRole, t.dataset.helpKey, t);
      else if (t.classList.contains('help-page-btn')) openPageHelp(t.dataset.helpRole, t);
      else openDashboardGuide(t.dataset.guideRole, t);
      return;
    }
    if (noteEl && !noteEl.hidden && !noteEl.contains(e.target)) closeHelpNote();
  }, true);
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      if (guideEl && !guideEl.hidden) { closeDashboardGuide(); return; }
      if (noteEl && !noteEl.hidden) { closeHelpNote(); return; }
    }
    // The labelled icon <div>s act like buttons from the keyboard.
    if ((e.key === 'Enter' || e.key === ' ') && e.target && e.target.getAttribute
      && e.target.getAttribute('role') === 'button' && e.target.tagName !== 'BUTTON'
      && e.target.matches('.ldp-hamburger, .ldp-icon-btn')) {
      e.preventDefault();
      e.target.click();
    }
  });
  window.addEventListener('resize', closeHelpNote);
  window.openDashboardGuide = openDashboardGuide;
}
