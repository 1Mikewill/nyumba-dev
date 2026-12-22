// Agent cards beyond the directory: sharing one, the page a shared link
// opens (/agent/<id>), clients' star ratings, and the agent's own editor.
//
// A new agent has no score until a real client gives one. Ratings come only
// from people who messaged the agent on OMARI and had a reply (checked in
// server/routes/agents.js). Sales are the agent's own figure and always say so.
import { OM2, CM, T, crmAuthHeaders, apiErrorText, navigate, showLoadError } from './ui-primitives.js';
import { escapeHtml } from './rendering.js';
import { agentShareUrl, agentRateUrl, agentSalesText } from '../../shared/agent-links.js';

const STAR = 'M12 3l2.800 5.800 6.200.900-4.500 4.400 1.100 6.300L12 17.400l-5.600 3 1.100-6.300L3 9.700l6.200-.900z';
const PENDING_RATE = 'omari_rate_agent';

function starsSvg(filled) {
  return Array.from({ length: 5 }, (_, i) =>
    `<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="${i < filled ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.800" stroke-linejoin="round"><path d="${STAR}"/></svg>`).join('');
}

// The rating and sales lines shared by the card, the contact box and the
// editor's preview.
export function agentStandingHtml(agent) {
  const n = Number(agent.review_count) || 0;
  const rating = Number(agent.rating) || 0;
  const rated = n > 0 && rating > 0;
  const text = rated ? `${rating.toFixed(1)} from ${n} client${n === 1 ? '' : 's'}` : 'New, no ratings yet';
  return `<div class="agent-standing"><div class="agent-stars"><span role="img" aria-label="${rated ? `Rated ${rating.toFixed(1)} out of 5 stars` : 'No ratings yet'}">${starsSvg(rated ? Math.round(rating) : 0)}</span>${text}</div>`
    + `<div class="agent-sales">${agentSalesText(agent.total_sales)}</div></div>`;
}

function modal(id, title) {
  let el = document.getElementById(id);
  if (!el) {
    el = document.createElement('div');
    el.className = 'mo';
    el.id = id;
    el.innerHTML = `<div class="md" style="max-width:440px;"><div class="mh"><div class="mt"></div><button class="mx" type="button" onclick="CM('${id}')" aria-label="Close">✕</button></div><div class="mb"></div></div>`;
    el.addEventListener('click', e => { if (e.target === el) CM(id); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && el.classList.contains('op')) CM(id); });
    document.body.appendChild(el);
  }
  el.querySelector('.mt').textContent = title;
  return el.querySelector('.mb');
}

const waLink = text => 'https://wa.me/?text=' + encodeURIComponent(text);

// ── Share ────────────────────────────────────────────────────────────────
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const box = document.createElement('textarea');
    box.value = text;
    box.style.cssText = 'position:fixed;opacity:0;';
    document.body.appendChild(box);
    box.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { /* reported below */ }
    box.remove();
    return ok;
  }
}

export function openAgentShare(id, name) {
  const url = agentShareUrl(id);
  const body = modal('m-agent-share', `Share ${name}’s card`);
  body.innerHTML = `<div class="share-url">${escapeHtml(url)}</div>
    <div class="two-btns"><a class="btn wa-solid" target="_blank" rel="noopener" href="${escapeHtml(waLink(`${name} is a verified agent on OMARI. See their card: ${url}`))}">WhatsApp</a><button type="button" class="btn bp">Copy link</button></div>`;
  body.querySelector('button').onclick = async e => {
    if (await copyText(url)) e.target.textContent = 'Link copied ✓';
    else T('Press and hold the link above to copy it.');
  };
  OM2('m-agent-share');
}
window.openAgentShare = openAgentShare;

// ── A shared link, /agent/<id> ───────────────────────────────────────────
export async function openAgentPage(id) {
  let agent;
  try {
    const res = await fetch('/api/agents/' + Number(id));
    if (res.status !== 404 && !res.ok) throw new Error('Agent request failed (' + res.status + ')');
    agent = res.ok ? await res.json() : null;
  } catch (err) {
    console.error('Failed to open the agent:', err);
    T('Unable to open this agent. Check your connection and try again.');
    return false;
  }
  if (!agent || !agent.verified) { T('This agent’s card is no longer available.'); return false; }
  const body = modal('m-agent-page', agent.name);
  body.innerHTML = window.renderAgentCard(agent, false) + '<div class="agent-rate" id="agent-rate"></div>';
  OM2('m-agent-page');
  await drawRating(agent);
  return true;
}

async function drawRating(agent) {
  const box = document.getElementById('agent-rate');
  if (!box) return;
  const first = escapeHtml(String(agent.name).split(' ')[0]);
  if (!window.currentUser) {
    box.innerHTML = `<strong>Worked with ${first}?</strong><span>Sign in to give a star rating.</span><button type="button" class="btn bg">Sign in to rate</button>`;
    box.querySelector('button').onclick = () => {
      try { sessionStorage.setItem(PENDING_RATE, String(agent.id)); } catch { /* they can open the link again */ }
      CM('m-agent-page');
      navigate('signin');
    };
    return;
  }
  if (window.currentUser.id === agent.user_id) { box.innerHTML = '<span>This is your card, as buyers see it.</span>'; return; }
  let state;
  try {
    const res = await fetch(`/api/agents/${agent.id}/rating`, { headers: crmAuthHeaders() });
    if (!res.ok) throw new Error('Rating request failed (' + res.status + ')');
    state = await res.json();
  } catch (err) {
    console.error('Failed to load the rating:', err);
    showLoadError(box, 'your rating', () => drawRating(agent));
    return;
  }
  if (!state.can_rate) {
    box.innerHTML = `<strong>Worked with ${first}?</strong><span>${escapeHtml(state.reason)}</span><button type="button" class="btn bg">Message ${first}</button>`;
    box.querySelector('button').onclick = () => { CM('m-agent-page'); window.startAgentConversation(agent.user_id, agent.name); };
    return;
  }
  box.innerHTML = `<strong>${state.stars ? 'Your rating' : `How was working with ${first}?`}</strong>
    <div class="rate-stars" role="group" aria-label="Choose 1 to 5 stars">${[1, 2, 3, 4, 5].map(n =>
      `<button type="button" data-stars="${n}" aria-pressed="${state.stars === n}" aria-label="${n} star${n === 1 ? '' : 's'}"${n <= state.stars ? ' class="on"' : ''}>★</button>`).join('')}</div>`;
  box.querySelector('.rate-stars').onclick = async e => {
    const pick = e.target.closest('[data-stars]');
    if (!pick) return;
    box.querySelectorAll('button').forEach(b => { b.disabled = true; });
    try {
      const res = await fetch(`/api/agents/${agent.id}/rating`, { method: 'POST', headers: crmAuthHeaders(), body: JSON.stringify({ stars: Number(pick.dataset.stars) }) });
      if (!res.ok) { T(await apiErrorText(res, 'Could not save your rating. Please try again.')); return; }
      T('Rating saved ✓');
      await openAgentPage(agent.id); // shows the new average
    } catch (err) {
      console.error('Failed to save the rating:', err);
      T('Could not save your rating. Check your connection and try again.');
    } finally {
      box.querySelectorAll('button').forEach(b => { b.disabled = false; });
    }
  };
}

// Called after sign-in: returns someone who came to rate an agent to that
// agent. True when it took over from the usual dashboard.
export function resumeAgentRating() {
  let id = 0;
  try {
    id = Number(sessionStorage.getItem(PENDING_RATE));
    sessionStorage.removeItem(PENDING_RATE);
  } catch { return false; }
  if (!id) return false;
  navigate('agents');
  openAgentPage(id);
  return true;
}

// ── The agent's own editor ───────────────────────────────────────────────
export async function openAgentCardEditor() {
  const body = modal('m-agent-edit', 'Edit my agent card');
  body.innerHTML = '<div id="agent-edit-load">Loading…</div>';
  OM2('m-agent-edit');
  let agent;
  try {
    const res = await fetch('/api/agents/me', { headers: crmAuthHeaders() });
    if (!res.ok) throw new Error('Card request failed (' + res.status + ')');
    agent = await res.json();
  } catch (err) {
    console.error('Failed to load the agent card:', err);
    showLoadError('agent-edit-load', 'your card', openAgentCardEditor);
    return;
  }
  body.innerHTML = `<div class="fg"><label class="fl" for="agent-sales">Properties sold</label>
      <input class="fi" id="agent-sales" type="number" inputmode="numeric" min="0" max="9999" step="1" placeholder="Enter a number" value="${Number(agent.total_sales) || ''}">
      <div class="agent-hint">Buyers see this as reported by you.</div></div>
    <button type="button" class="btn bp agent-save">Save card</button>
    <div class="fl" style="margin-top:20px;">How buyers see you</div>
    <div id="agent-preview" inert></div>
    <div class="agent-ask"><strong>Get ratings</strong><span>${agent.verified
      ? 'Send your rating link to clients. They can rate you once you have messaged each other on OMARI.'
      : 'You can ask clients for ratings once OMARI has verified you.'}</span>
      ${agent.verified ? `<a class="btn wa-solid" target="_blank" rel="noopener" href="${escapeHtml(waLink(`Hi, thank you for working with me. Please rate me on OMARI: ${agentRateUrl(agent.id)}`))}">Ask on WhatsApp</a>` : ''}</div>`;
  const input = body.querySelector('#agent-sales');
  const preview = () => {
    const n = Number(input.value);
    body.querySelector('#agent-preview').innerHTML = window.renderAgentCard({ ...agent, total_sales: Number.isInteger(n) ? n : 0 }, true);
  };
  input.oninput = preview;
  preview();
  const save = body.querySelector('.agent-save');
  save.onclick = async () => {
    const n = input.value.trim() === '' ? 0 : Number(input.value);
    if (!Number.isInteger(n) || n < 0 || n > 9999) { T('Enter a whole number of properties sold, from 0 to 9999'); return; }
    save.disabled = true;
    save.textContent = 'Saving…';
    try {
      const res = await fetch('/api/agents/me', { method: 'PUT', headers: crmAuthHeaders(), body: JSON.stringify({ total_sales: n }) });
      if (!res.ok) { T(await apiErrorText(res, 'Could not save your card. Please try again.')); return; }
      agent.total_sales = n;
      T('Card saved ✓');
    } catch (err) {
      console.error('Failed to save the agent card:', err);
      T('Could not save your card. Check your connection and try again.');
    } finally {
      save.disabled = false;
      save.textContent = 'Save card';
    }
  };
}
window.openAgentCardEditor = openAgentCardEditor;
