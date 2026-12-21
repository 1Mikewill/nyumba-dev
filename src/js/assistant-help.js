// ── OMARI assistant: platform help, dashboard help and navigation ────────
// Pure functions (no DOM), unit-tested in tests/assistant-help.test.js.
//
// Owner's request 2026-12-21: the assistant should answer questions about
// each user's own dashboard and about using OMARI, and take people where
// they ask to go ("agents" opens Agents, "bnbs" opens Stays). It has no
// language model behind it, so it answers from three things that are true:
//   1. DASHBOARD_HELP (dashboard-help-content.js), the same words as the
//      dashboards' own "About this page" notes, matched to the question;
//   2. PLATFORM_FAQ below, how the platform works;
//   3. DESTINATIONS below, the pages a question can ask for.
// Live figures (tenants, rent, CRM leads, listings) still come from
// ai-assistant.js's getAIReply(), which this falls back to.

import { DASHBOARD_HELP } from './dashboard-help-content.js';
import { escapeHtml } from './rendering.js';

// The dashboard page for each role (routing.js's ROLE_DASHBOARD_PAGES).
export const DASHBOARD_PAGE = {
  buyer: 'user-dashboard', agent: 'agent-dashboard', landlord: 'landlord-dashboard',
  provider: 'provider-dashboard', host: 'host-dashboard', admin: 'admin-dashboard',
};

const STOP = new Set(('a an and are as at be by can could do does did for from get go got have how i if in is it its '
  + 'me my of on or our please show so take tell that the their them there this to up want was we what when where which '
  + 'who why will with you your yours am im i\'m would like need help find see open looking look any some about').split(' '));

function stem(w) {
  if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.length > 5 && w.endsWith('ing')) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith('ed')) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

export function tokens(text) {
  return String(text || '').toLowerCase().replace(/[’']/g, '').split(/[^a-z0-9]+/)
    .filter(w => w && !STOP.has(w)).map(stem);
}

// A how-to or why question, as opposed to "take me to ..." or a bare noun.
export function isHowTo(question) {
  return /^\s*(how|why|what|where|when|can|could|do|does|is|are|should|which|who|explain)\b/i.test(String(question || ''))
    || /\bhow (do|can|to|does|much)\b/i.test(String(question || ''));
}

// Everyday words for what the help notes call something else.
const SYNONYMS = {
  payout: ['withdraw', 'balance', 'payment'], money: ['payment', 'balance', 'income'], paid: ['payment'],
  pay: ['payment'], earn: ['income', 'balance'], earning: ['income', 'balance'], cash: ['withdraw', 'balance'],
  house: ['property'], building: ['property', 'unit'], room: ['unit'], renter: ['tenant'], occupant: ['tenant'],
  repair: ['maintenance'], fix: ['maintenance'], subscription: ['plan'], photo: ['photo', 'portfolio'],
  customer: ['client', 'lead'], buyer: ['lead', 'client'], licence: ['earb'], license: ['earb'],
};
function expand(qTokens) {
  return [...new Set(qTokens.flatMap(w => [w, ...(SYNONYMS[w] || [])]))];
}

function overlap(qTokens, text) {
  const t = new Set(tokens(text));
  return qTokens.filter(w => t.has(w)).length;
}

// ── 1. Dashboard help ──────────────────────────────────────────────────
// The best-matching topic of this role's dashboard help, with the items
// that match the question (or the topic's first few), and the view that
// topic belongs to so the reply can open it.
export function dashboardHelpAnswer(question, role) {
  const help = DASHBOARD_HELP[role];
  if (!help) return null;
  const q = expand(tokens(question));
  if (!q.length) return null;
  let best = null;
  for (const [key, topic] of Object.entries(help.topics)) {
    let score = overlap(q, topic.title) * 3 + overlap(q, topic.intro);
    const items = topic.items.map(([label, text]) => ({ label, text, s: overlap(q, label) * 3 + overlap(q, text) }));
    score += items.reduce((sum, i) => sum + i.s, 0);
    if (!best || score > best.score) best = { key, topic, items, score };
  }
  if (!best || best.score < 3) return null;
  const matched = best.items.filter(i => i.s > 0).sort((a, b) => b.s - a.s).slice(0, 3);
  const shown = matched.length ? matched : best.items.slice(0, 3);
  const view = Object.keys(help.pages).find(v => help.pages[v] === best.key) || null;
  return { role, key: best.key, title: best.topic.title, intro: best.topic.intro, items: shown, view, score: best.score, dashboard: help.name };
}

export function dashboardHelpHtml(ans) {
  return '🧭 <strong>' + escapeHtml(ans.title) + '</strong> <span style="color:var(--stone);">(' + escapeHtml(ans.dashboard) + ')</span><br>'
    + escapeHtml(ans.intro)
    + (ans.items.length ? '<br><br>' + ans.items.map(i => '• <strong>' + escapeHtml(i.label) + '</strong>: ' + escapeHtml(i.text)).join('<br>') : '');
}

// ── 2. How OMARI works ─────────────────────────────────────────────────
// Each entry: words that signal it, the answer, and where it can take you.
export const PLATFORM_FAQ = [
  { words: ['sign up', 'signup', 'register', 'create account', 'new account', 'join'],
    answer: 'Tap <strong>Sign up</strong>, pick what you are (buyer or renter, agent, landlord, BnB host or service provider), and fill in your name, email, phone and a password. Agents, hosts and providers then finish their profile from their dashboard.',
    to: 'signup' },
  { words: ['sign in', 'signin', 'log in', 'login', 'forgot password', 'reset password', 'password'],
    answer: 'Use <strong>Sign in</strong> with your email and password. If you forgot it, tap <strong>Forgot password</strong> on the sign-in page and we email you a link to set a new one.',
    to: 'signin' },
  { words: ['list property', 'list a property', 'post property', 'post listing', 'add listing', 'advertise', 'sell my', 'rent out'],
    answer: 'Agents, landlords and BnB hosts can list. Open <strong>List a Property</strong>, add the details, price and photos, and submit. OMARI reviews it before it goes live. Listing is free.',
    to: 'list-property' },
  { words: ['book stay', 'book bnb', 'book a stay', 'reserve', 'check in', 'nights'],
    answer: 'Open <strong>BnB &amp; Stays</strong>, pick a place, choose your dates and guests, and pay with M-Pesa. Your booking shows under <strong>My Bookings</strong>.',
    to: 'stays' },
  { words: ['pay', 'mpesa', 'm-pesa', 'payment', 'stk'],
    answer: 'Payments on OMARI go through M-Pesa: you get a prompt on your phone, enter your PIN, and the payment is recorded against your booking or plan. Rent goes straight to your landlord’s own Paybill.' },
  { words: ['viewing', 'visit property', 'contact agent', 'enquire', 'enquiry', 'call agent', 'whatsapp agent'],
    answer: 'On any listing, use <strong>Enquire</strong> or <strong>Message</strong> to reach the agent or landlord, or book a viewing time. Their replies land in <strong>Messages</strong>.',
    to: 'messages' },
  { words: ['request', 'property request', 'cant find', 'can t find', 'looking for a house', 'post request'],
    answer: 'Post a <strong>Property Request</strong> with what you want, where and your budget. Agents with a match contact you.',
    to: 'requests' },
  { words: ['become agent', 'agent account', 'earb', 'verified agent', 'agent licence', 'agent license'],
    answer: 'Sign up as an agent, then verify your EARB licence in <strong>Agent CRM → EARB</strong>. Verified agents get a badge and are featured on OMARI.' },
  { words: ['become provider', 'service provider account', 'offer service', 'fundi', 'join as provider'],
    answer: 'Sign up as a service provider, add your skills, area and photos of your work, and upload your ID and a trade certificate. Once OMARI verifies you, clients can book you. Clients pay you directly.' },
  { words: ['become host', 'host account', 'list bnb', 'my bnb', 'airbnb host'],
    answer: 'Sign up as a BnB host, add your stay with photos, nightly rate and house rules, and manage bookings and payouts from your Host Dashboard.' },
  { words: ['saved', 'wishlist', 'favourite', 'favorite', 'heart'],
    answer: 'Tap ♡ on a listing to save it. Your saved places are under <strong>Saved</strong>, where you can compare up to three.',
    to: 'wishlist' },
  { words: ['my booking', 'bookings', 'my stay', 'my reservation'],
    answer: 'Everything you’ve booked (stays, viewings and service jobs) is under <strong>My Bookings</strong>.',
    to: 'bookings' },
  { words: ['scam', 'fraud', 'fake', 'report', 'safe', 'safety', 'title deed', 'trust'],
    answer: 'Never pay a deposit before viewing and checking ownership. Verify land titles on <strong>Ardhi Sasa</strong>. Use <strong>Report</strong> on any listing that looks wrong and OMARI reviews it.' },
  { words: ['plan', 'subscription', 'fee', 'fees', 'charge', 'commission', 'cost to list', 'free'],
    answer: 'Browsing, enquiring and listing are free. Agents, landlords and providers have a monthly plan, and hosts pay a commission on bookings; each dashboard shows yours and what’s due. Everything is free during the launch period.' },
  { words: ['contact omari', 'support', 'customer care', 'help desk', 'talk to someone', 'complain'],
    answer: 'Reach OMARI support from the <strong>About</strong> page or reply to any email we sent you. For a problem with a listing, use <strong>Report</strong> on it.',
    to: 'about' },
];

export function faqAnswer(question) {
  const ql = ' ' + String(question || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ') + ' ';
  let best = null;
  for (const entry of PLATFORM_FAQ) {
    const hits = entry.words.filter(w => ql.includes(' ' + w + ' ') || (w.includes(' ') && ql.includes(w))).length;
    const len = entry.words.filter(w => ql.includes(w)).reduce((m, w) => Math.max(m, w.length), 0);
    if (hits && (!best || len > best.len)) best = { entry, len };
  }
  return best ? best.entry : null;
}

// ── 3. Where people ask to go ──────────────────────────────────────────
export const DESTINATIONS = [
  { key: 'agents', page: 'agents', label: 'Agents', words: ['agent', 'broker', 'realtor', 'estate agent'] },
  { key: 'stays', page: 'stays', label: 'BnB & Stays', words: ['bnb', 'airbnb', 'stay', 'short stay', 'holiday home', 'vacation', 'cottage', 'guest house'] },
  { key: 'land', page: 'land', label: 'Land & Plots', words: ['land', 'plot', 'acre', 'shamba'] },
  { key: 'rent', page: 'properties', tgl: 'rent', label: 'Properties to rent', words: ['rent', 'rental', 'to let', 'bedsitter', 'apartment', 'house to rent'] },
  { key: 'buy', page: 'properties', tgl: 'buy', label: 'Properties for sale', words: ['buy', 'for sale', 'purchase', 'home to buy', 'house for sale'] },
  { key: 'properties', page: 'properties', label: 'Properties', words: ['property', 'house', 'home', 'listing', 'flat', 'maisonette', 'villa'] },
  { key: 'services', page: 'services', label: 'Home Services', words: ['service', 'provider', 'plumber', 'electrician', 'cleaner', 'cleaning', 'fundi', 'carpenter', 'painter', 'mover', 'pest', 'repair'] },
  { key: 'map', page: 'map-search', label: 'Map Search', words: ['map'] },
  { key: 'requests', page: 'requests', label: 'Property Requests', words: ['property request', 'requests'] },
  { key: 'list', page: 'list-property', label: 'List a Property', words: ['list a property', 'list property', 'list my'] },
  { key: 'messages', page: 'messages', label: 'Messages', words: ['message', 'inbox', 'chat'] },
  { key: 'bookings', page: 'bookings', label: 'My Bookings', words: ['my booking', 'bookings'] },
  { key: 'wishlist', page: 'wishlist', label: 'Saved', words: ['saved', 'wishlist', 'favourite', 'favorite'] },
  { key: 'blog', page: 'blog', label: 'Blog', words: ['blog', 'article', 'guide'] },
  { key: 'dashboard', page: 'dashboard', label: 'Your dashboard', words: ['dashboard', 'portal', 'my account'] },
];

export function destinationFor(question) {
  const ql = ' ' + String(question || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ') + ' ';
  const forms = w => [w, w + 's', w + 'es', w.endsWith('y') ? w.slice(0, -1) + 'ies' : null].filter(Boolean);
  for (const d of DESTINATIONS) {
    if (d.words.some(w => forms(w).some(f => ql.includes(' ' + f + ' ')))) return d;
  }
  return null;
}

export function pageForDestination(d, role) {
  if (d.page === 'dashboard') return role ? DASHBOARD_PAGE[role] || 'user-dashboard' : 'signin';
  return d.page;
}

// ── Putting it together ────────────────────────────────────────────────
/**
 * @param {string} question
 * @param {object} ctx  { role, inDashboard, dataReply }
 *   role         the signed-in user's role, or null
 *   inDashboard  true when the question was asked from inside a dashboard
 *   dataReply    (question) => html|null : the live-data answer from
 *                ai-assistant.js, for questions about the user's own figures
 * @returns {{html: string, action: object|null, go: boolean}}
 *   action  { type: 'page', page, tgl?, label } or { type: 'view', role, view, label }
 *   go      true to take the user there straight away (they asked to go)
 */
export function getAssistantResponse(question, ctx) {
  ctx = ctx || {};
  const q = String(question || '').trim();
  const role = ctx.role || null;
  const ql = q.toLowerCase();
  const howTo = isHowTo(q);
  const dataReply = typeof ctx.dataReply === 'function' ? ctx.dataReply : () => null;

  if (/^(hi|hello|hey|hii|habari|jambo|niaje|sasa)\b/.test(ql) && q.split(/\s+/).length <= 3) {
    return { html: greeting(role, ctx.inDashboard), action: null, go: false };
  }

  // The user's own live figures ("which tenants are overdue", "my leads")
  // come first, unless they're asking how or where to do something.
  const data = dataReply(q);
  const howOrWhere = /\b(how|where)\b/i.test(q);
  if (data && data.personal && data.html && !howOrWhere) return { html: data.html, action: null, go: false };

  // Outside a dashboard, a how-to about the platform ("how do I list a
  // property") is answered as such before any dashboard note.
  if (howTo && !ctx.inDashboard) {
    const faq = faqAnswer(q);
    if (faq) return faqResponse(faq);
  }

  // Questions about the user's own dashboard ("how do I add a tenant",
  // "where do I see my payouts"), answered from its own help notes.
  const asksAboutDashboard = ctx.inDashboard || /\b(dashboard|portal|my (account|plan|payout|tenant|listing|lead|booking|service|portfolio))\b/.test(ql);
  if (role && DASHBOARD_HELP[role] && (howTo || asksAboutDashboard)) {
    const ans = dashboardHelpAnswer(q, role);
    if (ans && (ans.score >= 4 || ctx.inDashboard)) {
      return {
        html: dashboardHelpHtml(ans),
        action: { type: 'view', role, view: ans.view, label: 'Open ' + ans.title },
        go: false,
      };
    }
  }

  // How the platform works.
  if (howTo) {
    const faq = faqAnswer(q);
    if (faq) return faqResponse(faq);
  }

  const dest = destinationFor(q);

  // "agents", "show me bnbs in Naivasha", "take me to land": go there.
  if (dest && !howTo && !(data && data.personal)) {
    const page = pageForDestination(dest, role);
    const listed = data && data.html && !data.generic ? data.html + '<br><br>' : '';
    return {
      html: listed + '➡️ Taking you to <strong>' + escapeHtml(dest.label) + '</strong>.',
      action: { type: 'page', page, tgl: dest.tgl, label: 'Open ' + dest.label },
      go: true,
    };
  }

  if (data && data.html && !data.generic) return { html: data.html, action: dest ? { type: 'page', page: pageForDestination(dest, role), tgl: dest.tgl, label: 'Open ' + dest.label } : null, go: false };

  const faq = faqAnswer(q);
  if (faq) return faqResponse(faq);
  if (role && DASHBOARD_HELP[role]) {
    const ans = dashboardHelpAnswer(q, role);
    if (ans) return { html: dashboardHelpHtml(ans), action: { type: 'view', role, view: ans.view, label: 'Open ' + ans.title }, go: false };
  }
  if (dest) {
    return { html: '➡️ <strong>' + escapeHtml(dest.label) + '</strong> has what you’re after.', action: { type: 'page', page: pageForDestination(dest, role), tgl: dest.tgl, label: 'Open ' + dest.label }, go: false };
  }
  return { html: data && data.html ? data.html : fallback(role), action: null, go: false };
}

function faqResponse(faq) {
  const d = faq.to ? DESTINATIONS.find(x => x.page === faq.to) : null;
  return {
    html: '💡 ' + faq.answer,
    action: faq.to ? { type: 'page', page: faq.to, tgl: d && d.tgl, label: 'Open ' + (d ? d.label : labelFor(faq.to)) } : null,
    go: false,
  };
}

function labelFor(page) {
  return { signup: 'Sign up', signin: 'Sign in', about: 'About', bookings: 'My Bookings', messages: 'Messages' }[page] || page;
}

function greeting(role, inDashboard) {
  const help = role && DASHBOARD_HELP[role];
  return '👋 Jambo! I’m the OMARI assistant.<br>'
    + (help && inDashboard ? 'Ask me anything about your <strong>' + escapeHtml(help.name) + '</strong>: what a button does, where to find something, or how to get a task done.<br>' : '')
    + 'I can also take you to properties, BnBs, land, agents or home services, and explain how OMARI works.';
}

function fallback(role) {
  const help = role && DASHBOARD_HELP[role];
  return '🤔 I didn’t catch that. Try:<br>'
    + '• <em>“Show me BnBs in Naivasha”</em> or <em>“agents”</em> to go there<br>'
    + '• <em>“How do I list a property?”</em> or <em>“How do I pay?”</em><br>'
    + (help ? '• <em>“How do I …”</em> anything in your <strong>' + escapeHtml(help.name) + '</strong><br>' : '')
    + '• <em>“Find a plumber”</em> for home services';
}

export function welcomeHtml(role, inDashboard) {
  const help = role && DASHBOARD_HELP[role];
  return '👋 Hi! I’m your OMARI assistant. Ask me to:<br>'
    + '• Find properties, BnBs, land or agents, and I’ll take you there<br>'
    + '• Book home services<br>'
    + '• Explain how anything on OMARI works'
    + (help ? '<br>• Help with your <strong>' + escapeHtml(help.name) + '</strong>' + (inDashboard ? ', page by page' : '') : '');
}
