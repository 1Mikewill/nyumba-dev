import { adAuthHeaders } from './admin-ui.js';
import { refreshAdminCounts } from './admin-counts.js';
import { escapeHtml } from './rendering.js';

function adminPaybillMessage(message, isError = false) {
  const el = document.getElementById('ad-paybill-message');
  if (!el) return;
  el.textContent = message;
  el.style.color = isError ? 'var(--red, #c0392b)' : 'var(--stone)';
}

async function adminPaybillRequest(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { ...adAuthHeaders(), ...(options.headers || {}) },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}

function renderAccounts(accounts) {
  if (!accounts.length) return '<div style="padding:12px;color:var(--stone);">No landlord Paybill accounts are connected.</div>';
  return accounts.map(account => `
    <article class="ldp-card" style="padding:14px;margin-bottom:10px;">
      <div><strong>${escapeHtml(account.landlord_name)}</strong> · ${escapeHtml(account.landlord_email)}</div>
      <div>Paybill ${escapeHtml(account.shortcode)} · Registration: ${escapeHtml(account.registration_status)}</div>
      <div>Verification: ${escapeHtml(account.verification_state)}</div>
      ${account.verification_state !== 'verified'
        ? `<button class="btn bg" onclick="adminVerifyPaybillAccount(${Number(account.landlord_id)})">Verify account against statement</button>`
        : '<span>Verified</span>'}
    </article>`).join('');
}

function renderReceipts(receipts) {
  if (!receipts.length) return '<div style="padding:12px;color:var(--stone);">No known-shortcode receipts are awaiting verification.</div>';
  return receipts.map(receipt => `
    <article class="ldp-card" style="padding:14px;margin-bottom:10px;">
      <div><strong>${escapeHtml(receipt.receipt_number)}</strong> · KES ${Number(receipt.amount).toLocaleString()}</div>
      <div>${escapeHtml(receipt.landlord_name || 'Unknown landlord')} · ${({ EQUITY: 'Equity account', KCB: 'KCB account' })[receipt.shortcode] || ('Paybill ' + escapeHtml(receipt.shortcode))}</div>
      <div>Reference: ${escapeHtml(receipt.bill_ref_raw || 'None')} · Sender: ${escapeHtml(receipt.phone_masked || 'Unavailable')}</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px;">
        <button class="btn bg" onclick="adminVerifyPaybillReceipt(${Number(receipt.id)})">Verify against landlord statement</button>
        <button class="btn bgo" onclick="adminRejectPaybillReceipt(${Number(receipt.id)})">Reject</button>
      </div>
    </article>`).join('');
}

function renderQuarantine(receipts, accounts) {
  if (!receipts.length) return '<div style="padding:12px;color:var(--stone);">No unknown-shortcode receipts are quarantined.</div>';
  return receipts.map(receipt => {
    const matches = accounts.filter(account =>
      account.shortcode === receipt.shortcode && account.verification_state === 'verified'
    );
    const selectId = `ad-paybill-quarantine-${Number(receipt.id)}`;
    return `
      <article class="ldp-card" style="padding:14px;margin-bottom:10px;">
        <div><strong>${escapeHtml(receipt.receipt_number)}</strong> · KES ${Number(receipt.amount).toLocaleString()}</div>
        <div>Unmatched Paybill ${escapeHtml(receipt.shortcode)} · Reference: ${escapeHtml(receipt.bill_ref_raw || 'None')}</div>
        ${matches.length
          ? `<select id="${selectId}" aria-label="Verified landlord account for receipt ${Number(receipt.id)}">${matches.map(account =>
            `<option value="${Number(account.landlord_id)}">${escapeHtml(account.landlord_name)} (${escapeHtml(account.landlord_email)})</option>`
          ).join('')}</select><button class="btn bg" onclick="adminAssignPaybillReceipt(${Number(receipt.id)}, '${selectId}')">Assign to verified account</button>`
          : '<div>No verified landlord account matches this shortcode. Verify the matching account first.</div>'}
      </article>`;
  }).join('');
}

// Landlords' bank accounts (Equity, KCB), checked the same way as their Paybills.
function renderBankAccounts(accounts) {
  if (!accounts.length) return '<div style="padding:12px;color:var(--stone);">No landlord bank accounts are set up.</div>';
  return accounts.map(account => `
    <article class="ldp-card" style="padding:14px;margin-bottom:10px;">
      <div><strong>${escapeHtml(account.landlord_name)}</strong> · ${escapeHtml(account.landlord_email)} · ${escapeHtml(account.bank_label)}</div>
      <div>Last notice: ${account.last_notice_at ? escapeHtml(new Date(account.last_notice_at).toLocaleString('en-KE')) : 'none yet'}</div>
      <div>Verification: ${escapeHtml(account.verification_state)}</div>
      ${account.verification_state !== 'verified'
        ? `<button class="btn bg" onclick="adminVerifyBankAccount(${Number(account.landlord_id)}, '${escapeHtml(account.provider)}')">Verify account against statement</button>`
        : '<span>Verified</span>'}
    </article>`).join('');
}

export function adminVerifyBankAccount(landlordId, provider) {
  return submitEvidence(
    `/api/landlord/bank/admin/accounts/${Number(landlordId)}/${encodeURIComponent(provider)}/verify`,
    'Verify this landlord bank account against a statement?'
  );
}

export async function loadAdminPaybill() {
  const accountsEl = document.getElementById('ad-paybill-accounts');
  const receiptsEl = document.getElementById('ad-paybill-receipts');
  const quarantineEl = document.getElementById('ad-paybill-quarantine');
  if (!accountsEl || !receiptsEl || !quarantineEl) return;
  adminPaybillMessage('Loading Paybill review queues…');
  try {
    const [accountData, receiptData, quarantineData] = await Promise.all([
      adminPaybillRequest('/api/landlord/mpesa/admin/accounts'),
      adminPaybillRequest('/api/landlord/mpesa/admin/receipts'),
      adminPaybillRequest('/api/landlord/mpesa/admin/quarantine'),
    ]);
    accountsEl.innerHTML = renderAccounts(accountData.accounts || []);
    const bankEl = document.getElementById('ad-bank-accounts');
    if (bankEl) bankEl.innerHTML = renderBankAccounts((await adminPaybillRequest('/api/landlord/bank/admin/accounts')).accounts || []);
    receiptsEl.innerHTML = renderReceipts(receiptData.receipts || []);
    quarantineEl.innerHTML = renderQuarantine(quarantineData.receipts || [], accountData.accounts || []);
    refreshAdminCounts();
    adminPaybillMessage('Review receipts against the landlord’s Safaricom statement before verification.');
  } catch (err) {
    console.error('Failed to load Paybill review queues:', err);
    adminPaybillMessage(err.message || 'Unable to load Paybill review queues.', true);
  }
}

async function submitEvidence(path, label) {
  const evidence = window.prompt(`${label} Enter the statement date and how the match was confirmed:`, '');
  if (evidence === null) return;
  if (evidence.trim().length < 8) {
    adminPaybillMessage('Evidence note must contain at least 8 characters.', true);
    return;
  }
  try {
    await adminPaybillRequest(path, { method: 'POST', body: JSON.stringify({ evidence }) });
    await loadAdminPaybill();
  } catch (err) {
    console.error('Paybill evidence verification failed:', err);
    adminPaybillMessage(err.message || 'Could not verify Paybill evidence.', true);
  }
}

export function adminVerifyPaybillAccount(landlordId) {
  return submitEvidence(
    `/api/landlord/mpesa/admin/accounts/${Number(landlordId)}/verify`,
    'Verify this landlord Paybill against a statement?'
  );
}

export async function adminVerifyPaybillReceipt(receiptId) {
  // Unlike account-level verification, a receipt is one specific amount --
  // typing it in and having the server check it against what's actually
  // stored is the real check; an evidence note alone never verified
  // anything, it just recorded a claim that someone looked.
  const amountText = window.prompt('Enter the exact amount shown for this payment on the landlord\'s Safaricom statement (KES):', '');
  if (amountText === null) return;
  const confirmedAmount = Number(amountText.replace(/[^0-9.]/g, ''));
  if (!Number.isFinite(confirmedAmount) || confirmedAmount <= 0) {
    adminPaybillMessage('Enter a valid amount.', true);
    return;
  }
  const evidence = window.prompt('Enter the statement date and how the match was confirmed:', '');
  if (evidence === null) return;
  if (evidence.trim().length < 8) {
    adminPaybillMessage('Evidence note must contain at least 8 characters.', true);
    return;
  }
  try {
    await adminPaybillRequest(`/api/landlord/mpesa/admin/receipts/${Number(receiptId)}/verify`, {
      method: 'POST', body: JSON.stringify({ confirmed_amount: confirmedAmount, evidence }),
    });
    await loadAdminPaybill();
  } catch (err) {
    console.error('Paybill receipt verification failed:', err);
    adminPaybillMessage(err.message || 'Could not verify Paybill receipt.', true);
  }
}

export async function adminRejectPaybillReceipt(receiptId) {
  const evidence = window.prompt('Why is this receipt being rejected?', '');
  if (evidence === null) return;
  if (evidence.trim().length < 8) {
    adminPaybillMessage('Reason must contain at least 8 characters.', true);
    return;
  }
  try {
    await adminPaybillRequest(`/api/landlord/mpesa/admin/receipts/${Number(receiptId)}/reject`, {
      method: 'POST', body: JSON.stringify({ evidence }),
    });
    await loadAdminPaybill();
  } catch (err) {
    console.error('Paybill receipt rejection failed:', err);
    adminPaybillMessage(err.message || 'Could not reject Paybill receipt.', true);
  }
}

export async function adminAssignPaybillReceipt(receiptId, selectId) {
  const landlordId = Number(document.getElementById(selectId)?.value);
  if (!Number.isInteger(landlordId) || landlordId <= 0) {
    adminPaybillMessage('Choose a verified landlord account.', true);
    return;
  }
  try {
    await adminPaybillRequest(`/api/landlord/mpesa/admin/quarantine/${Number(receiptId)}/assign`, {
      method: 'POST',
      body: JSON.stringify({ landlord_id: landlordId }),
    });
    await loadAdminPaybill();
  } catch (err) {
    console.error('Paybill quarantine assignment failed:', err);
    adminPaybillMessage(err.message || 'Could not assign the quarantined receipt.', true);
  }
}
