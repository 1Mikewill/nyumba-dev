// Agent identity document: the card on Agent CRM -> EARB Licence, and the
// step that asks for it before an agent's first listing. The server rule is
// in server/agentIdentity.js: a document waiting for review is enough to
// list; a missing or rejected one blocks it. Files are private (only the
// agent and admins can open them), so viewing one fetches it with the
// agent's token rather than linking to it.

import { escapeHtml } from './rendering.js';
import { T, OM2, CM, crmAuthHeaders, apiErrorText } from './ui-primitives.js';

const TYPE_LABEL = { national_id: 'National ID card', passport: 'Passport' };
const STATUS_TEXT = {
  pending: ['Waiting for review', 'You can list while OMARI checks it.'],
  verified: ['Verified', 'Your ID has been checked.'],
  rejected: ['Not accepted', 'Upload a new one to keep listing.'],
};

export const EARB_FEATURING_REMINDER = 'Add your EARB registration number under EARB Licence. A verified EARB licence makes you a featured agent on OMARI, unless OMARI admin approves featuring for you. OMARI checks your number against the EARB register, and a verified licence also earns the Verified Agent badge.';

let AGENT_ID_STATE = null;
let PENDING_LIST_CONTINUE = null;

function authOnly() {
  const h = { ...crmAuthHeaders() };
  delete h['Content-Type'];
  return h;
}

async function fetchAgentId() {
  const res = await fetch('/api/agent-id', { headers: crmAuthHeaders() });
  if (!res.ok) throw new Error(await apiErrorText(res, 'Could not load your ID status'));
  AGENT_ID_STATE = await res.json();
  return AGENT_ID_STATE;
}

function uploadFormHtml(prefix) {
  return `<div class="agent-id-form">
    <div class="fg"><label class="fl" for="${prefix}-type">Document</label>
      <select class="fs" id="${prefix}-type"><option value="national_id">National ID card</option><option value="passport">Passport</option></select>
    </div>
    <div class="fg"><label class="fl" for="${prefix}-files">Photos or scan (up to 3 files)</label>
      <input class="fi" id="${prefix}-files" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" multiple>
      <div style="font-size:11.5px;color:var(--stone);margin-top:4px;">Both sides of an ID card, or the photo page of a passport. JPG, PNG, WebP or PDF, 8 MB each at most. Only you and OMARI's reviewers can see it.</div>
    </div>
    <div class="form-error" id="${prefix}-error" role="alert" style="display:none;"></div>
    <button class="btn bp" type="button" id="${prefix}-btn" style="width:100%;justify-content:center;" onclick="agentIdUpload('${prefix}')">Upload ID</button>
  </div>`;
}

function statusHtml(doc) {
  if (!doc) return '<div style="font-size:13px;color:var(--stone);margin-bottom:12px;">No ID uploaded yet. You need one before you can list.</div>';
  const [label, sub] = STATUS_TEXT[doc.status] || [doc.status, ''];
  const files = (doc.files || []).map(f => `<button type="button" class="btn bg" style="font-size:11.5px;padding:5px 9px;" onclick="agentIdViewFile(${Number(f.index)})">View ${escapeHtml(f.filename)}</button>`).join(' ');
  return `<div style="padding:12px;background:var(--sur2);border-radius:8px;margin-bottom:12px;">
    <div style="font-size:13px;font-weight:700;">${escapeHtml(TYPE_LABEL[doc.document_type] || 'ID')}: ${escapeHtml(label)}</div>
    <div style="font-size:12px;color:var(--stone);margin-top:2px;">${escapeHtml(sub)}</div>
    ${doc.status === 'rejected' && doc.rejection_reason ? `<div style="font-size:12px;color:var(--d-red,#A32020);margin-top:6px;">Reason: ${escapeHtml(doc.rejection_reason)}</div>` : ''}
    ${files ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;">${files}</div>` : ''}
  </div>`;
}

export async function loadAgentIdCard() {
  const el = document.getElementById('agent-id-card');
  if (!el) return;
  try {
    const data = await fetchAgentId();
    const doc = data.document;
    el.innerHTML = `<div style="font-size:14px;font-weight:700;margin-bottom:8px;">🪪 Your ID document</div>`
      + statusHtml(doc)
      + (doc && doc.status === 'verified' ? '' : uploadFormHtml('agent-id-card'));
  } catch (err) {
    el.innerHTML = `<div class="form-error" role="alert">${escapeHtml(err.message || 'Could not load your ID status')}. Refresh to try again.</div>`;
  }
}

// Before an agent's listing form opens: resolves true when they may list,
// otherwise shows the ID step and calls `onReady` once they've uploaded.
export async function agentIdReadyToList(onReady) {
  const user = window.currentUser;
  if (!user || user.role !== 'agent') return true;
  try {
    const data = await fetchAgentId();
    if (data.document && data.document.status !== 'rejected') return true;
    openAgentIdStep(onReady, data.document);
  } catch (err) {
    T(err.message || 'Could not check your ID. Please try again.');
  }
  return false;
}

export function openAgentIdStep(onReady, doc) {
  PENDING_LIST_CONTINUE = typeof onReady === 'function' ? onReady : null;
  const body = document.getElementById('agent-id-step-body');
  if (body) {
    body.innerHTML = `<div style="font-size:13.5px;line-height:1.6;margin-bottom:14px;">Before you list, upload your national ID or passport. OMARI checks it privately; you can list while it's being reviewed.</div>`
      + (doc ? statusHtml(doc) : '')
      + uploadFormHtml('agent-id-step');
  }
  OM2('m-agent-id');
}

export async function agentIdUpload(prefix) {
  const typeEl = document.getElementById(`${prefix}-type`);
  const filesEl = document.getElementById(`${prefix}-files`);
  const errEl = document.getElementById(`${prefix}-error`);
  const btn = document.getElementById(`${prefix}-btn`);
  const showErr = msg => { if (errEl) { errEl.textContent = msg; errEl.style.display = 'block'; } else T(msg); };
  if (errEl) errEl.style.display = 'none';
  const files = filesEl ? Array.from(filesEl.files || []) : [];
  if (!files.length) { showErr('Choose a photo or scan of your ID first.'); return; }
  if (files.length > 3) { showErr('Choose up to 3 files.'); return; }
  const form = new FormData();
  form.append('document_type', typeEl ? typeEl.value : 'national_id');
  files.forEach(f => form.append('files', f));
  if (btn) { btn.disabled = true; btn.textContent = 'Uploading…'; }
  try {
    const res = await fetch('/api/agent-id', { method: 'POST', headers: authOnly(), body: form });
    if (!res.ok) { showErr(await apiErrorText(res, 'Your ID could not be uploaded')); return; }
    const data = await res.json();
    T(data.earb_status === 'verified' ? data.message : `${data.message} ${EARB_FEATURING_REMINDER}`);
    loadAgentIdCard();
    if (prefix === 'agent-id-step') {
      CM('m-agent-id');
      const next = PENDING_LIST_CONTINUE;
      PENDING_LIST_CONTINUE = null;
      if (next) next();
    }
  } catch (err) {
    showErr('Could not reach OMARI. Check your connection and try again.');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Upload ID'; }
  }
}

export async function agentIdViewFile(index) {
  try {
    const res = await fetch(`/api/agent-id/files/${Number(index)}`, { headers: authOnly() });
    if (!res.ok) { T(await apiErrorText(res, 'Could not open the file')); return; }
    const url = URL.createObjectURL(await res.blob());
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (err) {
    T('Could not open the file. Check your connection and try again.');
  }
}

if (typeof window !== 'undefined') {
  window.agentIdUpload = agentIdUpload;
  window.agentIdViewFile = agentIdViewFile;
  window.loadAgentIdCard = loadAgentIdCard;
}
