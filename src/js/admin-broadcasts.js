// Admin dashboard, Users → Message Users: write one message and send it to
// everyone, or to some kinds of user, in the app, by email or by WhatsApp
// (server/broadcasts.js).
import { adAuthHeaders, adminIsAuthError, adminShowAuthRequired } from './admin-ui.js';
import { escapeHtml } from './rendering.js';
import { T, showLoadError } from './ui-primitives.js';
import { checkBroadcast, BROADCAST_CHANNELS, BROADCAST_ROLES, TITLE_MAX, BODY_MAX } from '../../shared/broadcasts.js';

const API = '/api/admin/broadcasts';
const $ = id => document.getElementById(id);
const number = n => Number(n || 0).toLocaleString('en-KE');
const people = n => `${number(n)} ${Number(n) === 1 ? 'person' : 'people'}`;
const ROLE_NAMES = { buyer: 'Buyers', agent: 'Agents', landlord: 'Landlords', provider: 'Service providers', host: 'Hosts', admin: 'Admins' };
const CHANNEL_NAMES = { app: 'In the app', email: 'Email', whatsapp: 'WhatsApp' };

let setup = null;      // which channels work, from the server
let counts = null;     // how many people each reaches, for the current choices
let countRun = 0;
let requestKey = '';   // stays the same until a message is accepted, so a retry can't send twice
let refreshTimer = null;

const newKey = () => (window.crypto?.randomUUID ? window.crypto.randomUUID() : Array.from({ length: 4 }, () => Math.random().toString(36).slice(2, 10)).join('-'));
const checked = name => [...document.querySelectorAll(`#ad-broadcasts input[name="${name}"]:checked`)].map(i => i.value);
const draft = () => ({ kind: checked('bc-kind')[0], roles: checked('bc-role'), channels: checked('bc-channel'), title: $('bc-title').value, body: $('bc-body').value });

async function call(path, options = {}) {
  const res = await fetch(API + path, { headers: adAuthHeaders(), ...options });
  const data = await res.json().catch(() => ({}));
  return { res, data };
}
const post = (path, body = {}) => call(path, { method: 'POST', body: JSON.stringify(body) });

export async function loadAdminBroadcasts() {
  const el = $('ad-broadcasts');
  if (!el) return;
  try {
    const { res, data } = await call('');
    if (adminIsAuthError(res.status)) { adminShowAuthRequired('ad-broadcasts'); return; }
    if (!res.ok) throw new Error(data.error || 'failed');
    setup = data;
    // Redraw when a different admin has signed in on the same page: the form must match who is looking.
    if (!$('bc-history') || !!$('bc-title') !== !!setup.is_owner) { requestKey = newKey(); drawForm(el); }
    drawHistory(data.broadcasts);
    if (setup.is_owner) await adminBroadcastChanged();
  } catch (err) {
    console.error('Failed to load messages:', err);
    if (!$('bc-history')) showLoadError(el, 'messages', loadAdminBroadcasts);
  }
}

const option = (type, name, value, label, hint = '', on = false, off = false) => `<label class="bc-option${off ? ' bc-off' : ''}"><input type="${type}" name="${name}" value="${value}"${on ? ' checked' : ''}${off ? ' disabled' : ''} onchange="adminBroadcastChanged()"><span><b>${label}</b>${hint ? `<small${name === 'bc-channel' ? ` id="bc-reach-${value}"` : ''}>${hint}</small>` : ''}</span></label>`;

// Only the owner sees the form. Other admins see the history (and can stop a
// message that is going out); the server refuses a send from anyone else.
function drawForm(el) {
  const form = !setup.is_owner ? '' : `
    <div class="hd-card bc-card">
      <div class="bc-group" role="group" aria-labelledby="bc-l1"><div class="fl" id="bc-l1">What kind of message is it?</div>
        ${option('radio', 'bc-kind', 'notice', 'Service notice', 'About their account or how OMARI works. Can go to everyone.', true)}
        ${option('radio', 'bc-kind', 'news', 'News or offer', 'Email goes only to people who agreed to news, as your Privacy Policy promises.')}</div>
      <div class="bc-group" role="group" aria-labelledby="bc-l2"><div class="fl" id="bc-l2">Who should get it?</div>
        <div class="bc-roles">${BROADCAST_ROLES.map(r => option('checkbox', 'bc-role', r, ROLE_NAMES[r], '', r !== 'admin')).join('')}</div></div>
      <div class="bc-group" role="group" aria-labelledby="bc-l3"><div class="fl" id="bc-l3">How should it go out?</div>
        ${option('checkbox', 'bc-channel', 'app', CHANNEL_NAMES.app, '…', true)}
        ${option('checkbox', 'bc-channel', 'email', CHANNEL_NAMES.email, '…', false, !setup.email.ready)}
        ${option('checkbox', 'bc-channel', 'whatsapp', CHANNEL_NAMES.whatsapp, '…', false, !setup.whatsapp.ready)}</div>
      <div class="fg"><label class="fl" for="bc-title">Title</label><input class="fi" id="bc-title" maxlength="${TITLE_MAX}" placeholder="e.g. OMARI will be down on Sunday night"></div>
      <div class="fg"><label class="fl" for="bc-body">Message</label><textarea class="ft" id="bc-body" maxlength="${BODY_MAX}" rows="7" placeholder="Write it as you want people to read it."></textarea></div>
      <div class="bc-actions"><button type="button" class="btn bg" id="bc-test" onclick="adminBroadcastTest()">Send a test to me</button><button type="button" class="btn bp" id="bc-send" onclick="adminBroadcastReview()">Review and send</button></div>
      <div id="bc-review" class="bc-review" role="alert" hidden></div>
    </div>`;
  el.innerHTML = `${form}
    <h3 class="bc-heading">Sent messages</h3>
    <div id="bc-history"></div>`;
  if (!setup.is_owner) return;
  $('bc-title').addEventListener('input', hideReview);
  $('bc-body').addEventListener('input', hideReview);
}

function hideReview() { const el = $('bc-review'); if (el) { el.hidden = true; el.innerHTML = ''; } }

export async function adminBroadcastChanged() {
  hideReview();
  const { kind, roles } = draft();
  const mine = countRun += 1;
  counts = null;
  try {
    const { res, data } = await post('/count', { kind, roles });
    if (mine !== countRun || !$('bc-title')) return;
    counts = res.ok ? data : null;
  } catch { /* shown below as unknown */ }
  if (mine !== countRun) return;
  const set = (id, text) => { const el = $('bc-reach-' + id); if (el) el.textContent = text; };
  if (!counts) { BROADCAST_CHANNELS.forEach(c => set(c, 'Couldn’t count people. Check your connection.')); return; }
  set('app', `${people(counts.app)}, in their notifications`);
  const days = n => (n > 1 ? ` Takes about ${n} days at ${number(setup.email.per_day)} a day.` : '');
  set('email', setup.email.ready ? `${people(counts.email)}${kind === 'news' ? ' who agreed to news' : ''}.${days(Math.ceil(counts.email / setup.email.per_day))}` : 'Not set up on this server yet');
  set('whatsapp', setup.whatsapp.ready ? `${people(counts.whatsapp)} who agreed to WhatsApp. Meta charges for each message.` : 'Not set up yet. OMARI’s number (0181 878 304) has to be connected to WhatsApp Business Platform, with a message template approved by Meta.');
}

function valid() {
  const { message, error } = checkBroadcast(draft());
  if (error) { T(error); return null; }
  if (!counts) { T('Still counting people. Try again in a moment.'); return null; }
  return message;
}

export async function adminBroadcastTest() {
  const message = valid();
  if (!message) return;
  const btn = $('bc-test');
  btn.disabled = true;
  try {
    const { res, data } = await post('/test', message);
    const bad = res.ok ? Object.entries(data.results).filter(([, r]) => r !== 'sent') : [];
    T(!res.ok ? data.error || 'The test wasn’t sent' : bad.length ? `${CHANNEL_NAMES[bad[0][0]]}: ${bad[0][1]}` : 'Test sent to you. Check how it looks.');
  } catch { T('The test wasn’t sent. Check your connection.'); }
  btn.disabled = false;
}

// Sending can't be taken back, so the numbers and the words are shown once
// more, with the button that really sends it.
export function adminBroadcastReview() {
  const message = valid();
  if (!message) return;
  const lines = message.channels.map(c => `<li>${CHANNEL_NAMES[c]}: <b>${people(counts[c])}</b></li>`).join('');
  const el = $('bc-review');
  el.innerHTML = `<b>Send this now?</b> Messages that have gone out can’t be taken back.<ul>${lines}</ul>
    <div class="bc-preview"><b>${escapeHtml(message.title)}</b><p>${escapeHtml(message.body)}</p></div>
    <div class="bc-actions"><button type="button" class="btn bg" onclick="adminBroadcastEdit()">Keep editing</button><button type="button" class="btn bp" id="bc-confirm" onclick="adminBroadcastSend()">Send now</button></div>`;
  el.hidden = false;
  el.scrollIntoView({ block: 'nearest' });
}
export function adminBroadcastEdit() { hideReview(); $('bc-body').focus(); }

export async function adminBroadcastSend() {
  const message = valid();
  if (!message) return;
  const btn = $('bc-confirm');
  btn.disabled = true; btn.textContent = 'Sending…';
  try {
    const { res, data } = await post('', { ...message, request_key: requestKey });
    if (!res.ok) { T(data.error || 'The message wasn’t sent'); btn.disabled = false; btn.textContent = 'Send now'; return; }
    requestKey = newKey();
    $('bc-title').value = ''; $('bc-body').value = '';
    hideReview();
    T('Message is going out');
    await loadAdminBroadcasts();
  } catch {
    T('We couldn’t reach the server. Press Send now again; it won’t send twice.');
    btn.disabled = false; btn.textContent = 'Send now';
  }
}

export async function adminBroadcastStop(id) {
  if (!window.confirm('Stop this message? People who already got it keep it.')) return;
  try {
    const { res, data } = await post(`/${Number(id)}/stop`);
    T(res.ok ? `Stopped. ${number(data.not_sent)} not sent.` : data.error || 'Couldn’t stop it');
    await loadAdminBroadcasts();
  } catch { T('Couldn’t stop it. Check your connection.'); }
}

function progressText(b, channel) {
  const p = b.progress[channel] || {};
  const total = Object.values(p).reduce((a, n) => a + n, 0);
  const parts = [`${number((p.sent || 0) + (p.logged || 0))} of ${number(total)} sent`];
  if (p.failed) parts.push(`${number(p.failed)} failed`);
  if (p.skipped) parts.push(`${number(p.skipped)} skipped`);
  if (p.cancelled) parts.push(`${number(p.cancelled)} stopped`);
  const paused = b[channel + '_paused_until'];
  if (b.status === 'sending' && paused && new Date(paused) > new Date()) parts.push('paused, will try again by itself');
  return `${CHANNEL_NAMES[channel]}: ${parts.join(', ')}`;
}

function drawHistory(list) {
  const el = $('bc-history');
  if (!el) return;
  el.innerHTML = list.length ? list.map(b => `<div class="hd-card bc-item">
      <div class="bc-item-top"><b>${escapeHtml(b.title)}</b><span class="bc-state bc-${escapeHtml(b.status)}">${{ sending: 'Sending', done: 'Finished', stopped: 'Stopped' }[b.status] || ''}</span></div>
      <p>${escapeHtml(b.body)}</p>
      <small>${b.kind === 'news' ? 'News or offer' : 'Service notice'} to ${b.roles.map(r => ROLE_NAMES[r]).join(', ')}. Sent by ${escapeHtml(b.sent_by || 'an admin')} on ${new Date(b.created_at).toLocaleString('en-KE', { dateStyle: 'medium', timeStyle: 'short' })}.</small>
      <small>${b.channels.map(c => progressText(b, c)).join('<br>')}</small>
      ${b.status === 'sending' ? `<button type="button" class="btn bg" onclick="adminBroadcastStop(${Number(b.id)})">Stop sending</button>` : ''}
    </div>`).join('') : '<p class="bc-empty">Nothing sent yet.</p>';
  clearTimeout(refreshTimer);
  // Keeps the numbers moving while something is going out and this is open.
  if (list.some(b => b.status === 'sending')) refreshTimer = setTimeout(refreshHistory, 10000);
}
async function refreshHistory() {
  if (!$('ad-section-broadcasts')?.classList.contains('active') || !$('admin-portal')?.classList.contains('open')) return;
  try { const { res, data } = await call(''); if (res.ok) drawHistory(data.broadcasts); } catch { /* next visit reloads it */ }
}

Object.assign(window, { loadAdminBroadcasts, adminBroadcastChanged, adminBroadcastTest, adminBroadcastReview, adminBroadcastEdit, adminBroadcastSend, adminBroadcastStop });
