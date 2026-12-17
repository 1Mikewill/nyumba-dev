// Landlord portal, Rent Collection: one card per bank the landlord can use
// ("Your Equity account", "Your KCB account"). Each gives the address (and for
// Equity a username and password) to enter in their bank, so OMARI can record
// rent paid into it. The payments appear in the same "Payments received" and
// "Needs attention" lists as Paybill payments. A card stays hidden until the
// server says that bank is switched on.

import { T, crmAuthHeaders } from './ui-primitives.js';
import { escapeHtml } from './rendering.js';

let BANKS = [];
const NEW_PASSWORD = {}; // shown once, straight after it is made

const STEPS = {
  equity: 'In your Jenga account open Settings, then IPN, then New IPN, and enter these three. Ask your tenants to type their payment code when they pay.',
  kcb: 'Ask KCB to send payment notices for your account to this address. KCB asks for a signed request letter, sent to buni@kcbgroup.com. Ask your tenants to type their payment code as the reference when they pay.',
};

async function request(path, options = {}) {
  const res = await fetch('/api/landlord/bank' + path, { headers: crmAuthHeaders(), ...options });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, data };
}

export async function ldpLoadBankNotices() {
  const holder = document.getElementById('ldp-bank-cards');
  if (!holder) return;
  Object.keys(NEW_PASSWORD).forEach(key => delete NEW_PASSWORD[key]);
  try {
    const { ok, data } = await request('/accounts');
    BANKS = ok ? (data.banks || []) : [];
  } catch (err) {
    console.error('Failed to load bank setup:', err);
    BANKS = [];
  }
  render();
}

const row = (label, value) =>
  `<div style="margin-top:8px;"><div style="font-size:11px;color:var(--stone);text-transform:uppercase;letter-spacing:.06em;">${escapeHtml(label)}</div>`
  + `<div style="font-family:monospace;font-size:13px;word-break:break-all;user-select:all;">${escapeHtml(value)}</div></div>`;

function cardHtml(bank) {
  const account = bank.account;
  const label = escapeHtml(bank.label);
  let body;
  if (!account) {
    body = `<div style="font-size:12.5px;color:var(--stone);line-height:1.6;margin-bottom:12px;">You need a ${label} account in your own name. OMARI never asks for your bank keys and cannot move your money.</div>`
      + `<button class="ldp-btn-gold" onclick="ldpSetUpBank('${bank.provider}')">Set up ${label} notices</button>`;
  } else {
    const heard = account.last_notice_at
      ? 'Last notice ' + new Date(account.last_notice_at).toLocaleString('en-KE')
      : 'No notice received yet';
    const verified = account.verification_state === 'verified';
    body = `<div><span class="ldp-pill ${account.last_notice_at ? 'green' : 'amber'}"><span class="ldp-dot2"></span>${escapeHtml(heard)}</span></div>`
      + `<div style="font-size:12.5px;color:var(--stone);line-height:1.6;margin-top:10px;">${escapeHtml(STEPS[bank.provider] || '')}</div>`
      + row('Callback address', account.url)
      + (account.username ? row('Username', account.username) : '')
      + (NEW_PASSWORD[bank.provider] ? row('Password (copy it now, it is not shown again)', NEW_PASSWORD[bank.provider]) : '')
      + (verified
        ? `<label style="display:flex;align-items:flex-start;gap:8px;font-size:12.5px;margin-top:14px;"><input type="checkbox" ${account.auto_allocate_enabled ? 'checked' : ''} onchange="ldpToggleBankAutoAllocate('${bank.provider}', this.checked)">Match payments to rent automatically using each tenant’s payment code, oldest month first.</label>`
        : '<div style="font-size:12.5px;color:var(--stone);margin-top:12px;">OMARI will check this account before payments can be matched automatically.</div>')
      + '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:14px;">'
      + (bank.uses_login ? `<button class="ldp-btn-outline" onclick="ldpSetUpBank('${bank.provider}')">New password</button>` : '')
      + `<button class="ldp-btn-outline" onclick="ldpTurnOffBank('${bank.provider}')">Turn off</button></div>`;
  }
  return `<div class="ldp-card" style="margin-bottom:16px;" id="ldp-bank-card-${bank.provider}">`
    + '<div class="ldp-card-hdr"><div>'
    + `<div class="ldp-card-title">Your ${label} account</div>`
    + `<div class="ldp-card-sub">Rent goes straight to your ${label} account. OMARI only records it and never holds your money.</div>`
    + `</div></div><div class="ldp-card-body">${body}</div></div>`;
}

function render() {
  const holder = document.getElementById('ldp-bank-cards');
  if (holder) holder.innerHTML = BANKS.map(cardHtml).join('');
}

const find = provider => BANKS.find(bank => bank.provider === provider);

export async function ldpSetUpBank(provider) {
  const bank = find(provider);
  if (bank?.account && !confirm('Make a new password? You must then update it with your bank, or notices stop arriving.')) return;
  try {
    const { ok, data } = await request(`/${provider}/account`, { method: 'POST', body: '{}' });
    if (!ok) { T(data.error || 'That did not work'); return; }
    if (data.password) NEW_PASSWORD[provider] = data.password;
    if (bank) bank.account = data.account;
    render();
  } catch { T('Couldn’t reach OMARI. Check your connection and try again.'); }
}

export async function ldpTurnOffBank(provider) {
  if (!confirm('Stop recording payments from this bank? Payments already received are kept.')) return;
  try {
    const { ok, data } = await request(`/${provider}/account`, { method: 'DELETE' });
    if (!ok) { T(data.error || 'That did not work'); return; }
    await ldpLoadBankNotices();
    T('Notices are off');
  } catch { T('Couldn’t reach OMARI. Check your connection and try again.'); }
}

export async function ldpToggleBankAutoAllocate(provider, enabled) {
  try {
    const { ok, data } = await request(`/${provider}/account/auto-allocate`, { method: 'POST', body: JSON.stringify({ enabled }) });
    if (!ok) throw new Error(data.error || 'Setting was not changed');
    const bank = find(provider);
    if (bank?.account) bank.account.auto_allocate_enabled = data.auto_allocate_enabled;
    T(enabled ? 'Automatic matching is on' : 'Automatic matching is off');
  } catch (err) {
    T(err.message);
    render();
  }
}
