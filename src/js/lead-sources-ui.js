// Agent CRM: "Lead Sources" panel (connect a Facebook Page so its lead-form
// ads arrive as CRM leads, choose which listing each form advertises) plus
// the source badge and "Came from" line every lead card and the lead detail
// use. Talks to server/routes/meta.js.

import { T, crmAuthHeaders, showLoadError } from './ui-primitives.js';
import { escapeHtml } from './rendering.js';
import { leadSourceLabel, leadOriginText, AUTOMATIC_LEAD_SOURCES } from '../../shared/lead-sources.js';

// Colours that pass 4.5:1 as text on their tint.
const SOURCE_STYLE = {
  facebook_form: ['#E2EAF5', '#1D4579'],
  instagram_form: ['#F3E3EE', '#7D2760'],
  whatsapp_ad: ['#E1F0E6', '#1E6B3E'],
  whatsapp: ['#E1F0E6', '#1E6B3E'],
  omari_share: ['#F3EAD0', '#6A5212'],
};

export function leadSourceBadgeHtml(source) {
  const [bg, ink] = SOURCE_STYLE[source] || ['var(--sur2)', 'var(--stone)'];
  return `<span class="lead-src-badge${AUTOMATIC_LEAD_SOURCES.includes(source) ? ' auto' : ''}" style="background:${bg};color:${ink};">${escapeHtml(leadSourceLabel(source))}</span>`;
}

export function leadOriginHtml(lead) {
  return escapeHtml(leadOriginText(lead));
}

let META_STATUS = null;
let WA_STATUS = null;

async function fetchJson(url, opts = {}) {
  const res = await fetch(url, { headers: crmAuthHeaders(), ...opts });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { ok: res.ok, status: res.status, data };
}

export async function loadLeadSources() {
  const box = document.getElementById('lead-sources-body');
  if (!box) return;
  box.innerHTML = '<div style="font-size:13px;color:var(--stone);padding:12px 0;">Loading your connected accounts…</div>';
  let r, w;
  try { [r, w] = await Promise.all([fetchJson('/api/meta/status'), fetchJson('/api/whatsapp/status')]); } catch { r = { ok: false }; }
  if (!r.ok || !w?.ok) { showLoadError(box, 'your connected accounts', loadLeadSources); return; }
  META_STATUS = r.data;
  WA_STATUS = w.data;
  box.innerHTML = whatsappCardHtml(w.data) + facebookCardHtml(r.data) + '<div id="lead-forms-box"></div>';
  if ((r.data.connections || []).some(c => c.status === 'active')) loadLeadForms();
}

// "1 lead so far" / "3 leads so far", shown beside each card's title.
function leadCount(n) {
  const count = Number(n) || 0;
  return `${count} ${count === 1 ? 'lead' : 'leads'} so far`;
}

// "2 Jan, 4:19 pm" in Nairobi time.
function formatLeadTime(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Africa/Nairobi' }).replace(' at ', ', ');
}

function facebookCardHtml(status) {
  const conns = status.connections || [];
  const active = conns.filter(c => c.status === 'active');
  const rows = conns.map(c => `
    <div class="lead-src-row">
      <div style="flex:1;min-width:0;">
        <div style="font-weight:600;font-size:13px;">${escapeHtml(c.page_name || 'Facebook Page')}</div>
        <div style="font-size:12px;color:var(--stone);">${c.status === 'active'
          ? (c.last_lead_at ? 'Last lead ' + escapeHtml(formatLeadTime(c.last_lead_at)) : 'Connected, waiting for the first lead')
          : escapeHtml(c.last_error || 'Needs reconnecting')}</div>
      </div>
      <span class="lead-src-state ${c.status === 'active' ? 'on' : 'off'}">${c.status === 'active' ? 'Connected' : 'Problem'}</span>
      <button type="button" class="btn bg" style="font-size:12px;padding:6px 10px;" onclick="metaDisconnectPage(${Number(c.id)})">Disconnect</button>
    </div>`).join('');
  const action = !status.configured
    ? `<div class="lead-src-note" role="status">Connecting Facebook isn’t switched on for OMARI yet. Once it is, this button will work.</div>
       <button type="button" class="btn bp" disabled aria-disabled="true">Connect Facebook</button>`
    : `<button type="button" class="btn bp" id="meta-connect-btn" onclick="metaConnectFacebook()">${active.length ? 'Connect another Page' : 'Connect Facebook'}</button>`;
  return `
    <div class="lead-src-card">
      <div style="display:flex;align-items:center;gap:12px;margin-bottom:10px;">
        <span aria-hidden="true" class="lead-src-icon" style="background:#E2EAF5;color:#1D4579;">FB</span>
        <div style="flex:1;">
          <div style="font-weight:700;font-size:14px;">Facebook &amp; Instagram forms</div>
          <div style="font-size:12.5px;color:var(--stone);">Form leads arrive in New Inquiry, with the ad they came from.</div>
        </div>
        <span class="lead-src-count">${leadCount(status.form_leads)}</span>
      </div>
      ${rows || '<div style="font-size:12.5px;color:var(--stone);margin-bottom:10px;">No Page connected yet.</div>'}
      <div style="display:flex;flex-direction:column;gap:8px;align-items:flex-start;margin-top:10px;">${action}</div>
    </div>`;
}

export async function metaConnectFacebook() {
  const btn = document.getElementById('meta-connect-btn');
  if (btn) { btn.disabled = true; btn.textContent = 'Opening Facebook…'; }
  try {
    const r = await fetchJson('/api/meta/connect/start');
    if (!r.ok || !r.data?.url) {
      T(r.data?.error || 'Couldn’t start connecting Facebook. Please try again.');
      if (btn) { btn.disabled = false; btn.textContent = 'Connect Facebook'; }
      return;
    }
    window.location.href = r.data.url;
  } catch {
    T('Couldn’t reach OMARI. Check your connection and try again.');
    if (btn) { btn.disabled = false; btn.textContent = 'Connect Facebook'; }
  }
}

export async function metaDisconnectPage(id) {
  if (!window.confirm('Disconnect this Page? New leads from its forms will stop arriving in your CRM. Leads you already have stay.')) return;
  try {
    const r = await fetchJson(`/api/meta/connections/${Number(id)}`, { method: 'DELETE' });
    T(r.ok ? r.data.message : (r.data?.error || 'Couldn’t disconnect that Page'));
  } catch { T('Couldn’t reach OMARI. Check your connection and try again.'); }
  loadLeadSources();
}

async function loadLeadForms() {
  const box = document.getElementById('lead-forms-box');
  if (!box) return;
  box.innerHTML = '<div style="font-size:13px;color:var(--stone);padding:12px 0;">Loading your lead forms…</div>';
  let forms, listings;
  try {
    const [f, l] = await Promise.all([fetchJson('/api/meta/forms'), fetchJson('/api/listings/mine')]);
    if (!f.ok || !l.ok) throw new Error('load');
    forms = f.data; listings = l.data || [];
  } catch { showLoadError(box, 'your lead forms', loadLeadForms); return; }
  const options = sel => '<option value="">No listing</option>' + listings.map(x =>
    `<option value="${Number(x.id)}"${String(x.id) === String(sel) ? ' selected' : ''}>${escapeHtml((x.title || 'Listing #' + x.id) + (x.town ? ' · ' + x.town : ''))}</option>`).join('');
  const byId = new Map(listings.map(x => [String(x.id), x]));
  // A form with no listing yet may carry a guess from its name; the agent
  // confirms it with one tap, and nothing is saved until they do.
  const suggestionHtml = f => {
    const l = !f.listing_id && f.suggested_listing_id != null ? byId.get(String(f.suggested_listing_id)) : null;
    if (!l) return '';
    return `<div class="lead-src-suggest" style="flex-basis:100%;display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px;color:var(--stone);">
        <span>Looks like <strong style="color:var(--text);">${escapeHtml(l.title || 'Listing #' + l.id)}</strong></span>
        <button type="button" class="btn bg" style="font-size:12px;padding:5px 10px;" onclick="metaUseSuggestedListing('${escapeHtml(f.form_id)}', ${Number(l.id)})">Use this</button>
      </div>`;
  };
  const rows = (forms.forms || []).map(f => `
    <div class="lead-src-row">
      <div style="flex:1;min-width:160px;">
        <div style="font-weight:600;font-size:13px;">${escapeHtml(f.form_name || 'Form ' + f.form_id)}</div>
        <div style="font-size:12px;color:var(--stone);">${escapeHtml(f.page_name || '')}${f.status && f.status !== 'ACTIVE' ? ' · ' + escapeHtml(String(f.status).toLowerCase()) : ''}</div>
      </div>
      <label class="sr-only" for="form-listing-${escapeHtml(f.form_id)}">Listing for ${escapeHtml(f.form_name || 'this form')}</label>
      <select class="fi" id="form-listing-${escapeHtml(f.form_id)}" style="font-size:12.5px;max-width:280px;"
        data-form="${escapeHtml(f.form_id)}" data-page="${escapeHtml(f.page_id)}" data-name="${escapeHtml(f.form_name || '')}"
        onchange="metaSaveFormListing(this)">${options(f.listing_id)}</select>
      ${suggestionHtml(f)}
    </div>`).join('');
  const errs = (forms.errors || []).map(e => `<div class="lead-src-note" role="alert">${escapeHtml(e.page_name || 'A Page')}: ${escapeHtml(e.error)}</div>`).join('');
  box.innerHTML = `
    <div class="lead-src-card">
      <div style="font-weight:700;font-size:14px;margin-bottom:4px;">Link forms to listings</div>
      <div style="font-size:12.5px;color:var(--stone);margin-bottom:10px;">Pick the listing each form is for.</div>
      ${errs}${rows || '<div style="font-size:12.5px;color:var(--stone);">No lead forms on your connected Pages yet. Forms you create in Meta Ads Manager show up here.</div>'}
    </div>`;
}

export function metaUseSuggestedListing(formId, listingId) {
  const sel = document.getElementById(`form-listing-${formId}`);
  if (!sel) return;
  sel.value = String(listingId);
  sel.closest('.lead-src-row')?.querySelector('.lead-src-suggest')?.remove();
  metaSaveFormListing(sel);
}

export async function metaSaveFormListing(sel) {
  sel.disabled = true;
  try {
    const r = await fetchJson(`/api/meta/forms/${encodeURIComponent(sel.dataset.form)}`, {
      method: 'PUT',
      body: JSON.stringify({ page_id: sel.dataset.page, form_name: sel.dataset.name, listing_id: sel.value || null }),
    });
    T(r.ok ? r.data.message : (r.data?.error || 'Couldn’t save that choice'));
  } catch { T('Couldn’t reach OMARI. Check your connection and try again.'); }
  sel.disabled = false;
}

// Facebook sends the agent back to /agent-dashboard?meta=...; say what
// happened and open this panel. Returns true when there was something to show.
const RETURN_MESSAGES = {
  connected: p => `Facebook connected${Number(p.get('pages')) > 1 ? ` (${Number(p.get('pages'))} Pages)` : ''}. New form leads will appear in your CRM.`,
  cancelled: () => 'Facebook wasn’t connected. You can try again whenever you’re ready.',
  error: p => ({
    no_pages: 'Facebook didn’t share any Pages with OMARI. Try again and tick the Page your ads run from.',
    expired: 'That Facebook link expired. Please try connecting again.',
    not_configured: 'Connecting Facebook isn’t switched on for OMARI yet.',
    subscribe_failed: 'OMARI couldn’t switch on lead notifications for that Page. Check you’re an admin of the Page and try again.',
  }[p.get('reason')] || 'Facebook couldn’t be connected. Please try again.'),
};

export function handleMetaReturn() {
  let params;
  try { params = new URLSearchParams(window.location.search); } catch { return false; }
  const kind = params.get('meta');
  if (!kind || !RETURN_MESSAGES[kind]) return false;
  T(RETURN_MESSAGES[kind](params));
  try { window.history.replaceState(window.history.state, '', window.location.pathname); } catch { /* ignore */ }
  return true;
}

export function metaStatusSnapshot() { return META_STATUS; }

// ── WhatsApp (phase 2) ─────────────────────────────────────────────────────
function whatsappCardHtml(status) {
  const c = status.connection;
  let body;
  if (c && c.status === 'active') {
    body = `
      <div class="lead-src-row">
        <div style="flex:1;min-width:0;">
          <div style="font-weight:600;font-size:13px;">${escapeHtml(c.display_phone || 'Your WhatsApp number')}${c.verified_name ? ' · ' + escapeHtml(c.verified_name) : ''}</div>
          <div style="font-size:12px;color:var(--stone);">Reply from your WhatsApp Business app as usual.</div>
        </div>
        <span class="lead-src-state on">Connected</span>
        <button type="button" class="btn bg" style="font-size:12px;padding:6px 10px;" onclick="whatsappDisconnect()">Disconnect</button>
      </div>
      <div class="lead-src-row">
        <label for="wa-auto-reply" style="flex:1;font-size:13px;">
          <span style="font-weight:600;">Auto-reply</span><br>
          <span style="font-size:12px;color:var(--stone);">Asks new chats for budget, area and move date.</span><br>
          <span style="font-size:12px;color:var(--gm);">Meta may charge for replies sent outside its free window.</span>
        </label>
        <input type="checkbox" id="wa-auto-reply" ${c.auto_reply ? 'checked' : ''} onchange="whatsappToggleAutoReply(this)" style="width:22px;height:22px;">
      </div>`;
  } else if (c) {
    body = `<div class="lead-src-note" role="alert">${escapeHtml(c.last_error || 'Your WhatsApp connection needs reconnecting.')}</div>`;
  } else {
    body = '<div style="font-size:12.5px;color:var(--stone);margin-bottom:10px;">No number connected yet. You’ll need the WhatsApp Business app on your phone (free), not personal WhatsApp.</div>';
  }
  const action = !status.configured
    ? `<div class="lead-src-note" role="status">Connecting WhatsApp isn’t switched on for OMARI yet. Once it is, this button will work.</div>
       <button type="button" class="btn bp" disabled aria-disabled="true">Connect WhatsApp</button>`
    : (c && c.status === 'active' ? '' : '<button type="button" class="btn bp" id="wa-connect-btn" onclick="whatsappConnect()">Connect WhatsApp</button>');
  return `
    <div class="lead-src-card">
      <div style="display:flex;align-items:center;gap:12px;margin-bottom:10px;">
        <span aria-hidden="true" class="lead-src-icon" style="background:#E1F0E6;color:#1E6B3E;">WA</span>
        <div style="flex:1;">
          <div style="font-weight:700;font-size:14px;">WhatsApp</div>
          <div style="font-size:12.5px;color:var(--stone);">Chats from your Click-to-WhatsApp ads and listing links become leads, matched to the listing.</div>
        </div>
        <span class="lead-src-count">${leadCount(status.whatsapp_leads)}</span>
      </div>
      ${body}
      ${action ? `<div style="display:flex;flex-direction:column;gap:8px;align-items:flex-start;margin-top:10px;">${action}</div>` : ''}
    </div>`;
}

// Facebook's JS SDK, loaded only when an agent actually connects.
let fbSdkPromise = null;
function loadFacebookSdk(appId, version) {
  if (window.FB) return Promise.resolve(window.FB);
  if (fbSdkPromise) return fbSdkPromise;
  fbSdkPromise = new Promise((resolve, reject) => {
    window.fbAsyncInit = () => {
      window.FB.init({ appId, autoLogAppEvents: true, xfbml: false, version });
      resolve(window.FB);
    };
    const s = document.createElement('script');
    s.src = 'https://connect.facebook.net/en_US/sdk.js';
    s.async = true; s.defer = true; s.crossOrigin = 'anonymous';
    s.onerror = () => { fbSdkPromise = null; reject(new Error('sdk')); };
    document.head.appendChild(s);
  });
  return fbSdkPromise;
}

// Embedded Signup with Coexistence: the agent keeps their WhatsApp Business
// app; Facebook's popup reports the account ids by postMessage and hands back
// a code OMARI's server swaps for a token.
export async function whatsappConnect() {
  const st = WA_STATUS;
  const btn = document.getElementById('wa-connect-btn');
  const reset = () => { if (btn) { btn.disabled = false; btn.textContent = 'Connect WhatsApp'; } };
  if (!st || !st.configured || !st.config_id) { T('Connecting WhatsApp isn’t switched on for OMARI yet.'); return; }
  if (btn) { btn.disabled = true; btn.textContent = 'Opening WhatsApp signup…'; }
  let FB;
  try { FB = await loadFacebookSdk(st.app_id, st.graph_version); }
  catch { T('Couldn’t load Facebook’s signup. Check your connection, or turn off any blocker for facebook.com, and try again.'); reset(); return; }

  const session = {};
  const onMessage = event => {
    if (!/(^|\.)facebook\.com$/.test(new URL(event.origin).hostname)) return;
    let data = event.data;
    try { if (typeof data === 'string') data = JSON.parse(data); } catch { return; }
    if (!data || data.type !== 'WA_EMBEDDED_SIGNUP') return;
    if (String(data.event).startsWith('FINISH')) Object.assign(session, data.data || {});
    if (data.event === 'CANCEL') session.cancelled = true;
  };
  window.addEventListener('message', onMessage);

  const finish = async response => {
    // The session message can land just after the login callback.
    await new Promise(r => setTimeout(r, 400));
    window.removeEventListener('message', onMessage);
    const code = response && response.authResponse && response.authResponse.code;
    if (!code || !session.waba_id) {
      T(session.cancelled ? 'WhatsApp wasn’t connected. You can try again whenever you’re ready.' : 'WhatsApp signup didn’t finish. Please try again.');
      reset();
      return;
    }
    try {
      const r = await fetchJson('/api/whatsapp/connect', {
        method: 'POST',
        body: JSON.stringify({ code, waba_id: session.waba_id, phone_number_id: session.phone_number_id || null }),
      });
      T(r.ok ? r.data.message : (r.data?.error || 'WhatsApp couldn’t be connected. Please try again.'));
    } catch { T('Couldn’t reach OMARI. Check your connection and try again.'); }
    loadLeadSources();
  };

  try {
    // Facebook's SDK only accepts a plain function here: it throws on an async
    // one before the signup window opens.
    FB.login(response => { finish(response); }, {
      config_id: st.config_id,
      response_type: 'code',
      override_default_response_type: true,
      extras: { setup: {}, featureType: 'whatsapp_business_app_onboarding', sessionInfoVersion: '3' },
    });
  } catch (err) {
    console.error('WhatsApp signup could not open:', err);
    window.removeEventListener('message', onMessage);
    T('WhatsApp signup couldn’t open. Reload the page and try again.');
    reset();
  }
}

export async function whatsappToggleAutoReply(box) {
  box.disabled = true;
  try {
    const r = await fetchJson('/api/whatsapp/settings', { method: 'PATCH', body: JSON.stringify({ auto_reply: box.checked }) });
    if (!r.ok) box.checked = !box.checked;
    T(r.ok ? r.data.message : (r.data?.error || 'Couldn’t save that setting'));
  } catch { box.checked = !box.checked; T('Couldn’t reach OMARI. Check your connection and try again.'); }
  box.disabled = false;
}

export async function whatsappDisconnect() {
  if (!window.confirm('Disconnect WhatsApp from OMARI? New chats will stop arriving as leads. Your number keeps working in the WhatsApp Business app.')) return;
  try {
    const r = await fetchJson('/api/whatsapp/connection', { method: 'DELETE' });
    T(r.ok ? r.data.message : (r.data?.error || 'Couldn’t disconnect WhatsApp'));
  } catch { T('Couldn’t reach OMARI. Check your connection and try again.'); }
  loadLeadSources();
}

// The lead detail shows the WhatsApp conversation, if there is one.
export async function renderLeadConversation(lead) {
  const box = document.getElementById('lead-detail-extra');
  if (!box || !lead) return;
  box.innerHTML = '';
  let r;
  try { r = await fetchJson(`/api/whatsapp/leads/${Number(lead.id)}/messages`); } catch { r = { ok: false }; }
  if (!r.ok) { showLoadError(box, 'the WhatsApp conversation', () => renderLeadConversation(lead)); return; }
  const msgs = r.data.messages || [];
  if (!msgs.length) return;
  box.innerHTML = `
    <div style="font-size:12px;font-weight:700;margin-bottom:8px;">WhatsApp conversation</div>
    <div class="wa-thread" id="lead-wa-thread">${msgs.map(m => `
      <div class="wa-msg ${m.direction === 'in' ? 'in' : 'out'}">
        <div class="wa-who">${m.direction === 'in' ? 'Buyer' : (m.auto ? 'Auto-reply' : 'You')}</div>
        <div>${escapeHtml(m.body || '(' + (m.msg_type || 'message') + ')')}</div>
        ${m.error ? '<div class="wa-err">Not delivered: ' + escapeHtml(m.error) + '</div>' : ''}
      </div>`).join('')}</div>`;
}
