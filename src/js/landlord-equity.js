// Landlord portal, Rent Collection: "Your Equity account". Gives the landlord
// the address, username and password to enter in their own Jenga account, so
// OMARI can record rent paid into it. The payments themselves appear in the
// same "Payments received" and "Needs attention" lists as Paybill payments.
// The whole card stays hidden until the server says the feature is on.

import { T, crmAuthHeaders } from './ui-primitives.js';
import { escapeHtml } from './rendering.js';

let ACCOUNT = null;
let NEW_PASSWORD = null; // shown once, straight after it is made

async function request(path, options = {}) {
  const res = await fetch('/api/landlord/equity' + path, { headers: crmAuthHeaders(), ...options });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, data };
}

export async function ldpLoadEquity() {
  const card = document.getElementById('ldp-equity-card');
  if (!card) return;
  NEW_PASSWORD = null;
  try {
    const { ok, data } = await request('/account');
    if (!ok || !data.enabled) { card.style.display = 'none'; return; }
    ACCOUNT = data.account;
    card.style.display = '';
    render();
  } catch (err) {
    console.error('Failed to load Equity setup:', err);
    card.style.display = 'none';
  }
}

const row = (label, value) =>
  `<div style="margin-top:8px;"><div style="font-size:11px;color:var(--stone);text-transform:uppercase;letter-spacing:.06em;">${label}</div>`
  + `<div style="font-family:monospace;font-size:13px;word-break:break-all;user-select:all;">${escapeHtml(value)}</div></div>`;

function render() {
  const body = document.getElementById('ldp-equity-body');
  if (!body) return;
  if (!ACCOUNT) {
    body.innerHTML = '<div style="font-size:12.5px;color:var(--stone);line-height:1.6;margin-bottom:12px;">You need your own Jenga account with Equity. OMARI never asks for your bank keys and cannot move your money.</div>'
      + '<button class="ldp-btn-gold" onclick="ldpSetUpEquity()">Set up Equity notices</button>';
    return;
  }
  const verified = ACCOUNT.verification_state === 'verified';
  const heard = ACCOUNT.last_notice_at
    ? 'Last notice ' + new Date(ACCOUNT.last_notice_at).toLocaleString('en-KE')
    : 'No notice received yet';
  body.innerHTML = `<div><span class="ldp-pill ${ACCOUNT.last_notice_at ? 'green' : 'amber'}"><span class="ldp-dot2"></span>${escapeHtml(heard)}</span></div>`
    + '<div style="font-size:12.5px;color:var(--stone);line-height:1.6;margin-top:10px;">In your Jenga account open Settings, then IPN, then New IPN, and enter these three. Ask your tenants to type their payment code when they pay.</div>'
    + row('Callback address', ACCOUNT.url)
    + row('Username', ACCOUNT.username)
    + (NEW_PASSWORD
      ? row('Password (copy it now, it is not shown again)', NEW_PASSWORD)
      : '')
    + (verified
      ? `<label style="display:flex;align-items:flex-start;gap:8px;font-size:12.5px;margin-top:14px;"><input type="checkbox" ${ACCOUNT.auto_allocate_enabled ? 'checked' : ''} onchange="ldpToggleEquityAutoAllocate(this.checked)">Match payments to rent automatically using each tenant’s payment code, oldest month first.</label>`
      : '<div style="font-size:12.5px;color:var(--stone);margin-top:12px;">OMARI will check this account before payments can be matched automatically.</div>')
    + '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:14px;">'
    + '<button class="ldp-btn-outline" onclick="ldpSetUpEquity()">New password</button>'
    + '<button class="ldp-btn-outline" onclick="ldpTurnOffEquity()">Turn off</button></div>';
}

export async function ldpSetUpEquity() {
  if (ACCOUNT && !confirm('Make a new password? You must then update it in your Jenga account, or notices stop arriving.')) return;
  try {
    const { ok, data } = await request('/account', { method: 'POST', body: '{}' });
    if (!ok) { T(data.error || 'That did not work'); return; }
    ACCOUNT = data.account;
    NEW_PASSWORD = data.password;
    render();
  } catch { T('Couldn’t reach OMARI. Check your connection and try again.'); }
}

export async function ldpTurnOffEquity() {
  if (!confirm('Stop recording Equity payments? Payments already received are kept.')) return;
  try {
    const { ok, data } = await request('/account', { method: 'DELETE' });
    if (!ok) { T(data.error || 'That did not work'); return; }
    await ldpLoadEquity();
    T('Equity notices are off');
  } catch { T('Couldn’t reach OMARI. Check your connection and try again.'); }
}

export async function ldpToggleEquityAutoAllocate(enabled) {
  try {
    const { ok, data } = await request('/account/auto-allocate', { method: 'POST', body: JSON.stringify({ enabled }) });
    if (!ok) throw new Error(data.error || 'Setting was not changed');
    ACCOUNT.auto_allocate_enabled = data.auto_allocate_enabled;
    T(enabled ? 'Automatic matching is on' : 'Automatic matching is off');
  } catch (err) {
    T(err.message);
    render();
  }
}
