import { isCommitmentDeposit } from '../../../shared/service-deposit.js';
import { navigate, unlockBodyScroll, closePortalSidebar, setAvatarVerifiedRing, CM, showLoadError, balanceLoadFailed } from '../ui-primitives.js';
import { avatarHtml, safeAssetUrl, cloudinarySized } from '../rendering.js';
import { VIDEO_CONSENT_TEXT, videoStatusText } from '../video-trust.js';
import { escapeHtml } from '../rendering.js';
import { SKILL_OPTIONS as PROVIDER_SKILL_OPTIONS, skillsByCategory } from '../service-skills.js';
import { downloadCsv } from '../download.js';
import { directionsUrl, rangeText, formatKes, EMERGENCY_SURCHARGE_RATE, parseYearsExperience, ratingText } from '../../../shared/service-pricing.js';
import { portalBellHtml, portalInboxViewHtml, openPortalInbox } from '../portal-inbox.js';
import { renderProviderArea, readProviderArea } from '../provider-area.js';
import { fetchPlan, planCardHtml, planStripHtml, startPlanPayment } from '../plan-billing.js';

function pdAuthHeaders() {
  const token = localStorage.getItem('omari_token');
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  return headers;
}

export async function pdLoadBalance() {
  try {
    const res = await fetch('/api/payouts/balance', { headers: pdAuthHeaders() });
    if (!res.ok) { balanceLoadFailed(['pd-earnings-month', 'pd-balance-pending']); return; }
    const bal = await res.json();
    const set = (id, v) => { const el = document.getElementById(id); if (el) { el.textContent = 'KES ' + Number(v).toLocaleString(); el.title = ''; } };
    set('pd-earnings-month', bal.available);
    set('pd-balance-pending', bal.pending);
  } catch (err) {
    console.error('Failed to load provider balance:', err);
    balanceLoadFailed(['pd-earnings-month', 'pd-balance-pending']);
  }
}

async function pdWithdraw() {
  const availEl = document.getElementById('pd-earnings-month');
  const amountStr = prompt('Withdraw how much? (KES)' + (availEl ? '\nAvailable: ' + availEl.textContent : ''));
  if (!amountStr) return;
  const amount = Number(amountStr);
  if (!Number.isFinite(amount) || amount <= 0) { alert('Enter a valid amount'); return; }
  try {
    const res = await fetch('/api/payouts', { method: 'POST', headers: pdAuthHeaders(), body: JSON.stringify({ amount }) });
    const data = await res.json();
    if (!res.ok) { alert(data.error || 'Unable to withdraw'); return; }
    alert(data.status === 'pending_approval' ? 'Withdrawal submitted — awaiting admin approval.' : 'Withdrawal initiated.');
    pdLoadBalance();
  } catch (err) { console.error(err); alert('Unable to reach the server — check your connection'); }
}
window.pdWithdraw = pdWithdraw;

async function pdExportCsv() {
  try {
    await downloadCsv('/api/services/market/bookings/provider.csv', `omari-job-history-${new Date().getFullYear()}.csv`, pdAuthHeaders());
  } catch (err) { console.error(err); alert('Unable to export — check your connection'); }
}
window.pdExportCsv = pdExportCsv;

// The dashboard's own "Update profile" -- create the provider's real
// service_providers row on first use (nothing else in the app ever calls
// POST /providers, so without this a new provider has no way to ever
// complete the profile the dashboard keeps telling them to complete), or
// edit it afterwards. name/phone are only editable at creation -- PUT
// /providers/:id deliberately doesn't allow changing them.
let _ppProviderId = null;

// PROVIDER_SKILL_OPTIONS/skillsByCategory now come from service-skills.js --
// see that file's header for why. window.PROVIDER_SKILL_OPTIONS kept for any
// inline onclick markup elsewhere in this file that still reads it as a
// global, same name as before so nothing downstream needed to change.
window.PROVIDER_SKILL_OPTIONS = PROVIDER_SKILL_OPTIONS;

function ppSkillOptionsHtml() {
  return '<option value="">Select a service…</option>'
    + skillsByCategory().map(g => '<optgroup label="' + g.category + '">'
      + g.skills.map(o => `<option value="${o.value}">${o.icon} ${o.label}</option>`).join('')
      + '</optgroup>').join('')
    + '<option value="other">✏️ Other (please specify)</option>';
}

// Two pickers rather than a checkbox list with a counter -- capping at 2 is
// then just "there are 2 dropdowns" instead of extra JS to enforce a limit.
// The one behavior that does need enforcing here: the same real category
// can't be picked in both dropdowns at once.
function handlePpSkillChange(which) {
  const sel = document.getElementById('pp-skill-' + which);
  const other = document.getElementById('pp-skill-' + which + '-other');
  other.style.display = sel.value === 'other' ? '' : 'none';
  if (sel.value !== 'other') other.value = '';

  const otherWhich = which === 1 ? 2 : 1;
  const otherSel = document.getElementById('pp-skill-' + otherWhich);
  if (sel.value && sel.value !== 'other' && sel.value === otherSel.value) {
    window.T('You already picked that service in the other slot');
    sel.value = '';
    other.style.display = 'none';
  }
}
window.handlePpSkillChange = handlePpSkillChange;

// Reads the two pickers back into a plain skills array for saving/prefilling
// -- 'other' resolves to whatever free text the provider typed, not the
// literal word "other".
function readPpSkills() {
  const skills = [];
  [1, 2].forEach(n => {
    const val = document.getElementById('pp-skill-' + n).value;
    if (!val) return;
    if (val === 'other') {
      const text = document.getElementById('pp-skill-' + n + '-other').value.trim();
      if (text) skills.push(text);
    } else {
      skills.push(val);
    }
  });
  return skills;
}

// The inverse of readPpSkills() -- given up to 2 saved skill strings, put
// each into a dropdown slot (as a real category if it matches one, else as
// a custom "other" entry with its own text filled in).
function fillPpSkills(skills) {
  const known = new Set(PROVIDER_SKILL_OPTIONS.map(o => o.value));
  [1, 2].forEach(n => {
    const sel = document.getElementById('pp-skill-' + n);
    const other = document.getElementById('pp-skill-' + n + '-other');
    const val = skills[n - 1];
    if (val && known.has(val)) {
      sel.value = val; other.style.display = 'none'; other.value = '';
    } else if (val) {
      sel.value = 'other'; other.style.display = ''; other.value = val;
    } else {
      sel.value = ''; other.style.display = 'none'; other.value = '';
    }
  });
}

async function openProviderProfileModal() {
  window.OM2('m-provider-profile');
  const titleEl = document.getElementById('pp-t');
  const statusEl = document.getElementById('pp-status');
  const identityRow = document.getElementById('pp-identity-row');
  document.getElementById('pp-skill-1').innerHTML = ppSkillOptionsHtml();
  document.getElementById('pp-skill-2').innerHTML = ppSkillOptionsHtml();
  try {
    const res = await fetch('/api/services/market/providers/me', { headers: pdAuthHeaders() });
    if (res.ok) {
      const p = await res.json();
      _ppProviderId = p.id;
      titleEl.textContent = 'Update Profile';
      identityRow.style.display = 'none';
      statusEl.style.display = 'block';
      statusEl.innerHTML = (p.verified ? '✅ Verified' : '⏳ Pending admin verification')
        + ' · ' + (p.jobs_completed || 0) + ' jobs completed'
        + ' · ' + ratingText(p);
      document.getElementById('pp-location').value = p.location || '';
      renderProviderArea('pp', p);
      document.getElementById('pp-start-price').value = Number(p.starting_price) > 0 ? Math.round(Number(p.starting_price)) : '';
      document.getElementById('pp-price-unit').value = p.price_unit || 'job';
      document.getElementById('pp-bio').value = p.bio || '';
      document.getElementById('pp-experience').value = p.years_experience ?? '';
      document.getElementById('pp-available').checked = !!p.available;
      fillPpSkills(Array.isArray(p.skills) ? p.skills.slice(0, 2) : []);
    } else {
      _ppProviderId = null;
      titleEl.textContent = 'Complete Your Provider Profile';
      identityRow.style.display = '';
      statusEl.style.display = 'none';
      document.getElementById('pp-name').value = (window.currentUser && window.currentUser.name) || '';
      document.getElementById('pp-phone').value = '';
      document.getElementById('pp-location').value = '';
      renderProviderArea('pp');
      document.getElementById('pp-start-price').value = '';
      document.getElementById('pp-price-unit').value = 'job';
      document.getElementById('pp-bio').value = '';
      document.getElementById('pp-experience').value = '';
      document.getElementById('pp-available').checked = true;
      fillPpSkills([]);
    }
  } catch (err) {
    console.error('Failed to load provider profile:', err);
    window.T('Unable to load your profile — check your connection');
  }
}
window.openProviderProfileModal = openProviderProfileModal;

// ── Provider documents: an ID, and a trade permit or accredited certificate ──
// Both must be verified before customers can find the provider and before
// any of their services go live (shared/provider-documents.js). Each is
// uploaded here as 1 to 3 photos or a PDF; the files are private, so viewing
// one fetches it with the provider's own token.
const PD_DOC_STATUS = {
  pending: ['#FFF6E0', '#9C6B1F', 'Waiting for review'],
  verified: ['#E8F5EE', '#1E6B3E', 'Verified'],
  rejected: ['#FBE9E7', '#A32020', 'Not accepted'],
};
let _pdDocs = null;
const _pdDocFormOpen = {};

function pdDocFormHtml(slot) {
  const typeField = slot === 'identity'
    ? '<input type="hidden" id="pd-doc-identity-type" value="id_document">'
    : `<div class="fg"><label class="fl" for="pd-doc-trade-type">Document</label>
        <select class="fs" id="pd-doc-trade-type" onchange="pdDocTypeChanged()">
          <option value="business_permit">Trade or business permit</option>
          <option value="certification">Certificate from an accredited institution</option>
        </select></div>
      <div class="fg" id="pd-doc-trade-issuer-wrap" style="display:none;"><label class="fl" for="pd-doc-trade-issuer">Issued by (the institution)</label>
        <input class="fi" id="pd-doc-trade-issuer" maxlength="200" placeholder="e.g. NITA, KNEC, a registered polytechnic">
        <div style="font-size:11.5px;color:var(--stone);margin-top:4px;">The certificate should be for the services you offer.</div></div>`;
  return `<div style="margin-top:10px;">${typeField}
    <div class="fg"><label class="fl" for="pd-doc-${slot}-files">Photos or scan (up to 3 files)</label>
      <input class="fi" id="pd-doc-${slot}-files" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" multiple>
      <div style="font-size:11.5px;color:var(--stone);margin-top:4px;">${slot === 'identity' ? 'Both sides of an ID card, or the photo page of a passport.' : 'The whole permit or certificate, readable.'} JPG, PNG, WebP or PDF, 8 MB each at most. Only you and OMARI's reviewers can see it.</div>
    </div>
    <div class="form-error" id="pd-doc-${slot}-error" role="alert" style="display:none;"></div>
    <button class="btn bp" type="button" id="pd-doc-${slot}-btn" onclick="pdUploadProviderDoc('${slot}')">Upload</button>
  </div>`;
}

function pdDocBlockHtml(slot, row) {
  const title = slot === 'identity' ? 'ID (national ID or passport)' : 'Trade permit, or a certificate from an accredited institution';
  const st = row ? PD_DOC_STATUS[row.status] : null;
  const badge = st ? `<span class="vbdg" style="background:${st[0]};color:${st[1]};">${st[2]}</span>` : '<span class="vbdg" style="background:#FBE9E7;color:#A32020;">Not uploaded</span>';
  const what = row ? escapeHtml(row.document_type === 'certification' ? `Certificate${row.issuer ? ' from ' + row.issuer : ''}` : row.document_type === 'business_permit' ? 'Trade or business permit' : 'ID') : '';
  const files = row && row.files.length ? '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;">' + row.files.map(f => `<button type="button" class="btn bg" style="font-size:11.5px;padding:4px 8px;" onclick="pdViewProviderDoc(${Number(row.id)},${Number(f.index)})">View ${escapeHtml(f.filename)}</button>`).join('') + '</div>' : '';
  const reason = row && row.status === 'rejected' && row.rejection_reason ? `<div style="font-size:12px;color:var(--d-red,#A32020);margin-top:4px;">Reason: ${escapeHtml(row.rejection_reason)}</div>` : '';
  const showForm = !row || row.status === 'rejected' || _pdDocFormOpen[slot];
  const replace = !showForm ? `<button type="button" class="btn bg" style="font-size:11.5px;padding:4px 8px;margin-top:6px;" onclick="pdShowDocForm('${slot}')">Replace</button>` : '';
  return `<div class="pd-doc" id="pd-doc-${slot}" style="padding:12px 0;border-top:1px solid var(--bdr);">
    <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center;"><b style="font-size:13px;">${title}</b>${badge}</div>
    ${what ? `<div style="font-size:12px;color:var(--stone);margin-top:2px;">${what}</div>` : ''}${reason}${files}${replace}
    ${showForm ? pdDocFormHtml(slot) : ''}
  </div>`;
}

function pdRenderDocs() {
  const el = document.getElementById('pd-verification-status');
  if (!el || !_pdDocs) return;
  el.innerHTML = (_pdDocs.complete
    ? '<div style="font-size:12.5px;color:var(--d-green,#1E6B3E);font-weight:600;margin-bottom:6px;">Both documents are verified. Customers can find and book you.</div>'
    : '<div style="font-size:12.5px;color:var(--stone);margin-bottom:6px;">Customers can find you, and your services can go live, once both are verified.</div>')
    + pdDocBlockHtml('identity', _pdDocs.identity) + pdDocBlockHtml('trade', _pdDocs.trade);
}

export async function pdLoadVerificationStatus() {
  const el = document.getElementById('pd-verification-status');
  if (!el || !_ppProviderId) return;
  try {
    const res = await fetch('/api/services/market/providers/' + _ppProviderId + '/verification', { headers: pdAuthHeaders() });
    if (!res.ok) throw new Error('Verification status request failed (' + res.status + ')');
    _pdDocs = await res.json();
    pdRenderDocs();
  } catch (err) {
    console.error('Failed to load provider verification status:', err);
    el.innerHTML = '<span class="vbdg" style="background:var(--sur2);color:var(--stone);">Couldn’t check</span> '
      + '<span class="ldp-card-act" onclick="pdLoadVerificationStatus()">Try again</span>';
  }
}
window.pdLoadVerificationStatus = pdLoadVerificationStatus;

function pdShowDocForm(slot) { _pdDocFormOpen[slot] = true; pdRenderDocs(); }
window.pdShowDocForm = pdShowDocForm;

function pdDocTypeChanged() {
  const type = document.getElementById('pd-doc-trade-type');
  const wrap = document.getElementById('pd-doc-trade-issuer-wrap');
  if (wrap) wrap.style.display = type && type.value === 'certification' ? '' : 'none';
}
window.pdDocTypeChanged = pdDocTypeChanged;

async function pdUploadProviderDoc(slot) {
  if (!_ppProviderId) { window.T('Complete your provider profile first'); return; }
  const errEl = document.getElementById('pd-doc-' + slot + '-error');
  const btn = document.getElementById('pd-doc-' + slot + '-btn');
  const showErr = msg => { if (errEl) { errEl.textContent = msg; errEl.style.display = 'block'; } };
  if (errEl) errEl.style.display = 'none';
  const files = Array.from((document.getElementById('pd-doc-' + slot + '-files') || {}).files || []);
  if (!files.length) { showErr('Choose a photo or scan first.'); return; }
  if (files.length > 3) { showErr('Choose up to 3 files.'); return; }
  const type = (document.getElementById('pd-doc-' + slot + '-type') || {}).value || 'id_document';
  const issuer = ((document.getElementById('pd-doc-trade-issuer') || {}).value || '').trim();
  if (type === 'certification' && issuer.length < 3) { showErr('Name the institution that issued the certificate.'); return; }
  const body = new FormData();
  body.append('document_type', type);
  if (type === 'certification') body.append('issuer', issuer);
  files.forEach(f => body.append('files', f));
  if (btn) { btn.disabled = true; btn.textContent = 'Uploading…'; }
  try {
    const token = localStorage.getItem('omari_token');
    const res = await fetch('/api/services/market/providers/' + _ppProviderId + '/verification', {
      method: 'POST', headers: token ? { Authorization: 'Bearer ' + token } : {}, body,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { showErr(data.error || 'Your document could not be uploaded. Please try again.'); return; }
    window.T(data.message);
    _pdDocFormOpen[slot] = false;
    await pdLoadVerificationStatus();
  } catch (err) {
    console.error(err);
    showErr('Could not reach OMARI. Check your connection and try again.');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Upload'; }
  }
}
window.pdUploadProviderDoc = pdUploadProviderDoc;

async function pdViewProviderDoc(rowId, index) {
  try {
    const token = localStorage.getItem('omari_token');
    const res = await fetch('/api/services/market/providers/' + _ppProviderId + '/verification/' + Number(rowId) + '/files/' + Number(index), { headers: token ? { Authorization: 'Bearer ' + token } : {} });
    if (!res.ok) { window.T('Could not open the file'); return; }
    const url = URL.createObjectURL(await res.blob());
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (err) { window.T('Could not open the file. Check your connection and try again.'); }
}
window.pdViewProviderDoc = pdViewProviderDoc;

async function submitProviderProfile() {
  const skills = readPpSkills();
  if (!skills.length) { window.T('Select at least one service you offer'); return; }
  const location = document.getElementById('pp-location').value.trim();
  // Optional. A blank price is sent as null, which clears it on the server
  // and puts "Quote after viewing" back on the card.
  const priceStr = document.getElementById('pp-start-price').value.trim();
  const starting_price = priceStr ? Number(priceStr) : null;
  if (starting_price !== null && (!Number.isFinite(starting_price) || starting_price < 0)) {
    window.T('Enter a starting price in KES, or leave it blank');
    return;
  }
  const price_unit = document.getElementById('pp-price-unit').value || 'job';
  const bio = document.getElementById('pp-bio').value.trim();
  const available = document.getElementById('pp-available').checked;
  const expStr = document.getElementById('pp-experience').value.trim();
  const experience = parseYearsExperience(expStr);
  if (experience.error) { window.T(experience.error); return; }
  const years_experience = experience.value;
  const area = readProviderArea('pp');

  const btn = document.getElementById('pp-submit-btn');
  btn.disabled = true; btn.textContent = 'Saving…';
  try {
    let res;
    if (_ppProviderId) {
      res = await fetch('/api/services/market/providers/' + _ppProviderId, {
        method: 'PUT', headers: pdAuthHeaders(),
        body: JSON.stringify({ skills, location, ...area, starting_price, price_unit, bio, available, years_experience }),
      });
    } else {
      const name = document.getElementById('pp-name').value.trim();
      const phone = document.getElementById('pp-phone').value.trim();
      if (!name || !phone) { window.T('Name and phone are required'); btn.disabled = false; btn.textContent = 'Save Profile'; return; }
      res = await fetch('/api/services/market/providers', {
        method: 'POST', headers: pdAuthHeaders(),
        body: JSON.stringify({ name, phone, skills, location, ...area, starting_price, price_unit, bio, years_experience }),
      });
    }
    const data = await res.json();
    if (!res.ok) { window.T(data.error || 'Unable to save profile'); btn.disabled = false; btn.textContent = 'Save Profile'; return; }
    window.T(area.base_area && !data.on_map
      ? 'Profile saved, but we couldn’t find “' + area.base_area + '” on the map. Try a bigger estate or town, or use your current location.'
      : _ppProviderId ? 'Profile updated' : 'Profile created — pending admin verification');
    window.CM('m-provider-profile');
    loadProviderDashboardData();
  } catch (err) {
    console.error('Failed to save provider profile:', err);
    window.T('Unable to reach the server — check your connection');
  }
  btn.disabled = false; btn.textContent = 'Save Profile';
}
window.submitProviderProfile = submitProviderProfile;

// Real status-transition actions, wired to the same PATCH
// /bookings/:id/status the admin/customer paths already use. A pending job
// has no button styling class 'bp'/'bg' collision issue since these render
// inside a plain string template, not JSX.
//
// WI-46: an open booking (no service_item_id) replaces the old
// guess-a-price-on-confirm flow with a real deposit/quote/dual-confirm one
// -- a catalog-item booking (a real, known price already) is completely
// unaffected and keeps the exact actions it always had.
const PD_BTN = 'font-size:11px;padding:5px 10px;';
const PD_WAIT = 'font-size:11px;color:var(--stone);';

// Directions to the client's pinned spot (Google Maps picks up the
// provider's own location as the start). Shown once the provider is
// actually going: an accepted open request (the visit) or a confirmed or
// running job. No pin falls back to the typed address.
function pdDirectionsButton(b) {
  if (!['accepted', 'confirmed', 'in_progress'].includes(b.status)) return '';
  const url = directionsUrl(b);
  if (!url) return '';
  return `<a class="btn bg" style="${PD_BTN}text-decoration:none;" href="${escapeHtml(url)}" target="_blank" rel="noopener" onclick="pdShareLocation(${Number(b.id)})">📍 Directions</a>`;
}

// 2026-12-19 (owner's decision): open requests have no deposit and no visit
// fee. The provider sends a cost range before seeing the job, the client
// accepts it, the provider visits, and both type the price they agreed;
// matching figures confirm the job. Clients pay the provider directly.
// Older bookings that already took a deposit keep the WI-46 quote flow.
function pdJobActions(b) {
  const { id, status } = b;
  const isOpen = !b.service_item_id;
  const commitment = isCommitmentDeposit(b);
  const holding = commitment && b.payment_status === 'paid' && !b.deposit_outcome;
  const legacyDeposit = isOpen && !commitment && b.deposit_amount != null && Number(b.deposit_amount) > 0;
  const decline = `<button class="btn bg" style="${PD_BTN}" onclick="pdUpdateBookingStatus(${id},'cancelled')">Decline</button>`;
  const cancel = `<button class="btn bg" style="${PD_BTN}" onclick="pdUpdateBookingStatus(${id},'cancelled')">Cancel</button>`;
  const directions = pdDirectionsButton(b);
  const visitPassed = !b.scheduled_at || new Date(b.scheduled_at) < new Date();
  const missed = holding && visitPassed ? `<button class="btn bg" style="${PD_BTN}" onclick="pdReportNoShow(${id})">Client wasn\u2019t there?</button>` : '';
  const paidNote = holding ? ` The client paid a ${formatKes(b.deposit_amount)} deposit; it is added to your OMARI balance when the job is done, so collect that much less from them.` : '';
  if (status === 'pending') {
    if (legacyDeposit) {
      if (b.payment_status !== 'paid') return `<span style="${PD_WAIT}">Awaiting the customer's deposit</span>`;
      return `<button class="btn bp" style="${PD_BTN}" onclick="pdSubmitQuote(${id})">Submit Quote</button>` + decline;
    }
    if (isOpen) return `<button class="btn bp" style="${PD_BTN}" onclick="pdSendRange(${id})">Send cost range</button>` + decline;
    return `<button class="btn bp" style="${PD_BTN}" onclick="pdConfirmBooking(${id})">Confirm</button>` + decline;
  }
  if (status === 'range_sent') {
    return `<span style="${PD_WAIT}">Range sent: ${escapeHtml(rangeText(b.range_min, b.range_max))}. Waiting on the client.</span>`
      + `<button class="btn bg" style="${PD_BTN}" onclick="pdSendRange(${id})">Change range</button>` + decline;
  }
  if (status === 'deposit_due') {
    return `<span style="${PD_WAIT}">Range accepted. Waiting on the client's deposit before you visit.</span>` + decline;
  }
  if (status === 'accepted') {
    const mine = b.provider_agreed_amount != null ? Number(b.provider_agreed_amount) : null;
    const theirs = b.customer_agreed_amount != null ? Number(b.customer_agreed_amount) : null;
    let note = 'Client accepted your range. Visit, agree the price, then enter it.';
    if (mine != null && theirs != null && mine !== theirs) note = `You entered ${formatKes(mine)}, the client entered ${formatKes(theirs)}. Talk it over and enter the price you both agreed.`;
    else if (mine != null) note = `You entered ${formatKes(mine)}. Waiting on the client to enter theirs.`;
    else if (theirs != null) note = 'The client has entered the agreed price. Enter yours to confirm the job.';
    return `<span style="${PD_WAIT}flex-basis:100%;">${escapeHtml(note + paidNote)}</span>`
      + `<button class="btn bp" style="${PD_BTN}" onclick="pdEnterAgreedPrice(${id})">Enter agreed price</button>` + directions + cancel + missed;
  }
  if (status === 'quoted') {
    return `<span style="${PD_WAIT}">Waiting on the customer to approve your quote</span>`;
  }
  if (status === 'confirmed') {
    return (paidNote ? `<span style="${PD_WAIT}flex-basis:100%;">${escapeHtml(paidNote.trim())}</span>` : '')
      + `<button class="btn bp" style="${PD_BTN}" onclick="pdUpdateBookingStatus(${id},'in_progress')">Start Job</button>` + directions + cancel + missed;
  }
  if (status === 'in_progress') {
    if (isOpen) {
      if (b.provider_confirmed_at) return `<span style="${PD_WAIT}">Marked done, waiting on the customer</span>` + directions;
      return `<button class="btn bp" style="${PD_BTN}" onclick="pdMarkJobDone(${id})">Mark Done</button>` + directions
        + `<button class="btn bg" style="${PD_BTN}" onclick="pdDisputeCompletion(${id})">Job done, customer won't confirm?</button>`;
    }
    return `<button class="btn bp" style="${PD_BTN}" onclick="pdCompleteBooking(${id})">Mark Complete</button>` + directions;
  }
  return '';
}

// ── Provider plan (2026-12-19) ──────────────────────────────────────────
// OMARI takes no commission on service jobs; providers pay a flat monthly
// plan instead (shared/plans.js), free during the launch period and a
// 30-day trial. A lapsed plan only stops new requests (POST /bookings).
async function pdLoadPlan() {
  const plan = await fetchPlan();
  const strip = document.getElementById('pd-plan-strip');
  const card = document.getElementById('pd-plan-card');
  if (!plan || plan.plan !== 'provider') { if (strip) strip.innerHTML = ''; if (card) card.innerHTML = ''; return; }
  // Free or paid up: just the one-line strip; its link opens the full card.
  // Due: the card itself, so the Pay button is right there.
  const due = !plan.active;
  if (strip) strip.innerHTML = due ? '' : planStripHtml(plan, 'pdShowPlanCard()');
  if (card) { card.innerHTML = planCardHtml(plan, 'pdPayPlan'); card.style.display = due ? '' : 'none'; }
}

function pdShowPlanCard() {
  const card = document.getElementById('pd-plan-card');
  if (!card) return;
  card.style.display = '';
  card.scrollIntoView({ behavior: 'smooth', block: 'center' });
}
window.pdShowPlanCard = pdShowPlanCard;

function pdPayPlan(interval) {
  return startPlanPayment(interval, pdLoadPlan);
}
window.pdPayPlan = pdPayPlan;

// ── Reviews and replies ─────────────────────────────────────────────────
function pdRenderReviews(bookings) {
  const el = document.getElementById('pd-reviews');
  if (!el) return;
  const rated = (bookings || []).filter(b => b.rating != null && !b.review_hidden)
    .sort((a, b) => new Date(b.reviewed_at || b.updated_at || 0) - new Date(a.reviewed_at || a.updated_at || 0))
    .slice(0, 20);
  if (!rated.length) {
    el.innerHTML = '<div style="color:var(--stone);font-size:13px;">No reviews yet. You show as 5.0 until your first one.</div>';
    return;
  }
  el.innerHTML = rated.map(b => {
    const n = Math.max(0, Math.min(5, Number(b.rating) || 0));
    return `<div class="svc-review">
      <div class="svc-review-head"><span class="svc-review-stars">${'★'.repeat(n)}${'☆'.repeat(5 - n)}</span><span>${escapeHtml(String(b.customer_name || 'Client').trim().split(/\s+/)[0])} · ${escapeHtml(b.service_category || '')}</span></div>
      ${b.review ? `<div class="svc-review-text">${escapeHtml(b.review)}</div>` : ''}
      ${b.review_reply ? `<div class="svc-review-reply"><strong>Your reply:</strong> ${escapeHtml(b.review_reply)}</div>` : ''}
      <span class="ldp-card-act" style="display:inline-block;margin-top:6px;" onclick="pdReplyToReview(${Number(b.id)})">${b.review_reply ? 'Edit reply' : 'Reply'}</span>
    </div>`;
  }).join('');
}

function pdReplyToReview(id) {
  const reply = prompt('Your public reply to this review (up to 500 characters):', '');
  if (reply === null) return;
  if (!reply.trim()) { window.T('Write a reply first'); return; }
  pdPost(`/api/services/market/bookings/${Number(id)}/review-reply`, { reply: reply.trim() }, 'Reply posted');
}
window.pdReplyToReview = pdReplyToReview;

async function pdPost(url, body, okMessage) {
  try {
    const res = await fetch(url, { method: 'POST', headers: pdAuthHeaders(), body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { alert(data.error || 'Unable to save'); return; }
    if (window.T) window.T(okMessage);
    loadProviderDashboardData();
  } catch (err) { console.error(err); alert('Unable to reach the server. Check your connection.'); }
}

// Live location while heading to the client, so their tracking map moves.
function pdShareLocation(id) {
  if (window.startProviderLocationSharing) window.startProviderLocationSharing(id);
}
window.pdShareLocation = pdShareLocation;

function pdSendRange(id) {
  const minStr = prompt('Lowest this job is likely to cost (KES), before you see it:');
  if (minStr === null) return;
  const maxStr = prompt('Highest this job is likely to cost (KES):');
  if (maxStr === null) return;
  const note = prompt('Anything the client should know about the range? (optional)', '') || '';
  pdRequest(`/api/services/market/bookings/${id}/range`, { min: minStr, max: maxStr, note }, 'Range sent to the client');
}
window.pdSendRange = pdSendRange;

function pdEnterAgreedPrice(id) {
  const amountStr = prompt('The price you and the client agreed after seeing the job (KES). The client pays you directly.');
  if (amountStr === null) return;
  pdRequest(`/api/services/market/bookings/${id}/agree`, { amount: amountStr }, null);
}
window.pdEnterAgreedPrice = pdEnterAgreedPrice;

async function pdRequest(url, body, okMessage) {
  try {
    const res = await fetch(url, { method: 'PATCH', headers: pdAuthHeaders(), body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { alert(data.error || 'Unable to update the job'); return; }
    if (window.T) window.T(okMessage || data.message || 'Saved');
    loadProviderDashboardData();
  } catch (err) { console.error(err); alert('Unable to reach the server. Check your connection.'); }
}

// WI-46: the provider actually seeing the job replaces the old
// guess-a-price-on-confirm quote. deposit_amount is shown, not asked for --
// it was already set (and already paid) at request time.
function pdSubmitQuote(id) {
  const remainingStr = prompt('What is the remaining cost for this job, on top of the deposit already paid (KES)?');
  if (remainingStr === null) return;
  const remaining_amount = Number(remainingStr);
  if (!Number.isFinite(remaining_amount) || remaining_amount <= 0) { alert('Enter a valid amount'); return; }
  pdSubmitQuoteRequest(id, remaining_amount);
}
window.pdSubmitQuote = pdSubmitQuote;

async function pdSubmitQuoteRequest(id, remaining_amount) {
  try {
    const res = await fetch(`/api/services/market/bookings/${id}/quote`, {
      method: 'PATCH', headers: pdAuthHeaders(), body: JSON.stringify({ remaining_amount }),
    });
    const data = await res.json();
    if (!res.ok) { alert(data.error || 'Unable to submit quote'); return; }
    loadProviderDashboardData();
  } catch (err) { console.error(err); alert('Unable to reach the server — check your connection'); }
}

function pdMarkJobDone(id) {
  if (!confirm('Mark this job as done on your side? The customer still needs to confirm it too before it closes out.')) return;
  pdConfirmDoneRequest(id);
}
window.pdMarkJobDone = pdMarkJobDone;

async function pdConfirmDoneRequest(id) {
  try {
    const res = await fetch(`/api/services/market/bookings/${id}/confirm-done`, { method: 'PATCH', headers: pdAuthHeaders() });
    const data = await res.json();
    if (!res.ok) { alert(data.error || 'Unable to confirm'); return; }
    if (window.T) window.T(data.completed ? 'Job completed!' : "Marked done — waiting on the customer's confirmation");
    loadProviderDashboardData();
  } catch (err) { console.error(err); alert('Unable to reach the server — check your connection'); }
}

// A lightweight escape hatch -- the customer marked the job done on their
// side disagreeing, or simply never will; the provider can still raise it
// with the admin review queue, optionally attaching real evidence photos.
function pdDisputeCompletion(id) {
  const reason = prompt('Describe why this job should be marked complete (an admin will review this):');
  if (reason === null) return;
  const input = document.createElement('input');
  input.type = 'file'; input.accept = 'image/*'; input.multiple = true;
  input.onchange = () => pdSubmitDispute(id, reason, input.files);
  input.click();
}
window.pdDisputeCompletion = pdDisputeCompletion;

function pdReportNoShow(id) {
  const reason = prompt('Tell OMARI what happened. If the client missed the visit, their deposit is added to your balance.');
  if (reason !== null) pdSubmitDispute(id, reason, [], 'client_no_show');
}
window.pdReportNoShow = pdReportNoShow;

async function pdSubmitDispute(id, reason, files, kind = 'completion_dispute') {
  try {
    const fd = new FormData();
    fd.append('kind', kind);
    fd.append('reason', reason);
    Array.from(files || []).forEach(f => fd.append('evidence', f));
    const res = await fetch(`/api/services/market/bookings/${id}/disputes`, {
      method: 'POST', headers: { Authorization: 'Bearer ' + localStorage.getItem('omari_token') }, body: fd,
    });
    const data = await res.json();
    if (!res.ok) { alert(data.error || 'Unable to submit dispute'); return; }
    if (window.T) window.T('Dispute submitted for admin review');
    loadProviderDashboardData();
  } catch (err) { console.error(err); alert('Unable to reach the server — check your connection'); }
}

async function pdUpdateBookingStatus(id, status, extra) {
  try {
    const res = await fetch(`/api/services/market/bookings/${id}/status`, {
      method: 'PATCH', headers: pdAuthHeaders(), body: JSON.stringify({ status, ...extra }),
    });
    const data = await res.json();
    if (!res.ok) { alert(data.error || 'Unable to update booking'); return; }
    // The customer's tracking map only wants live GPS while a job is
    // confirmed/in_progress -- share on those transitions, stop otherwise
    // (completed/cancelled), rather than leaving watchPosition running
    // indefinitely after a job is no longer trackable.
    if (['confirmed', 'in_progress'].includes(status)) {
      if (window.startProviderLocationSharing) window.startProviderLocationSharing(id);
    } else if (window.stopProviderLocationSharing) {
      window.stopProviderLocationSharing();
    }
    loadProviderDashboardData();
  } catch (err) { console.error(err); alert('Unable to reach the server — check your connection'); }
}
window.pdUpdateBookingStatus = pdUpdateBookingStatus;

// Confirming is also the one moment a job with no catalog-item price gets a
// real price -- quoted_amount is what /api/mpesa/stk's AMOUNT_SOURCES keys
// collection off, so a booking can never be paid without one.
function pdConfirmBooking(id) {
  const quoteStr = prompt('Confirm this job. Enter a quote (KES) if one isn\'t already set, or leave blank to keep the existing quote:');
  if (quoteStr === null) return;
  const extra = {};
  if (quoteStr.trim()) {
    const quoted_amount = Number(quoteStr);
    if (!Number.isFinite(quoted_amount) || quoted_amount <= 0) { alert('Enter a valid quote amount'); return; }
    extra.quoted_amount = quoted_amount;
  }
  pdUpdateBookingStatus(id, 'confirmed', extra);
}
window.pdConfirmBooking = pdConfirmBooking;

function pdCompleteBooking(id) {
  const amountStr = prompt('Mark this job complete. Enter the final amount (KES), or leave blank to use the quoted amount:');
  if (amountStr === null) return;
  const extra = {};
  if (amountStr.trim()) {
    const final_amount = Number(amountStr);
    if (!Number.isFinite(final_amount) || final_amount < 0) { alert('Enter a valid amount'); return; }
    extra.final_amount = final_amount;
  }
  pdUpdateBookingStatus(id, 'completed', extra);
}
window.pdCompleteBooking = pdCompleteBooking;

// ── Availability (Availability & Skills → Availability card) ──
// The provider's own on/off switch (service_providers.available), plus the
// one thing that also stops bookings without them touching it: being on a
// job (a confirmed or in-progress booking -- see ACTIVE_JOB_STATUSES in
// server/routes/services_market.js). Both show on the public card too.
let _pdAvailable = null;

function pdRenderAvailability(provider) {
  const pill = document.getElementById('pd-avail-pill');
  const text = document.getElementById('pd-avail-text');
  const btn = document.getElementById('pd-avail-toggle');
  if (!pill || !text || !btn) return;
  if (!provider) {
    _pdAvailable = null;
    pill.style.display = 'none';
    text.textContent = 'Complete your provider profile to set your availability.';
    btn.style.display = 'none';
    return;
  }
  _pdAvailable = provider.available !== false;
  const job = provider.active_job;
  let state;
  if (!_pdAvailable) {
    state = { label: 'Not available', bg: '#FBE9E7', fg: '#C0392B', text: "You're not taking new requests. Customers still see your card, marked Not available." };
  } else if (provider.busy) {
    state = { label: 'Booked', bg: '#FDF5E6', fg: 'var(--p-amber,#B7791F)', text: `You're on a job${job && job.reference ? ' (' + job.reference + ')' : ''}. New bookings open again once it's marked complete.` };
  } else {
    state = { label: 'Available', bg: '#E8F5EE', fg: 'var(--p-green,#2A9D8F)', text: 'You are available for new service requests.' };
  }
  pill.textContent = state.label;
  pill.style.background = state.bg;
  pill.style.color = state.fg;
  pill.style.display = '';
  text.textContent = state.text;
  btn.textContent = _pdAvailable ? 'Turn off availability' : 'Turn on availability';
  btn.style.display = '';
}

async function pdToggleAvailability() {
  if (!_ppProviderId || _pdAvailable === null) { window.T('Complete your provider profile first'); return; }
  const next = !_pdAvailable;
  const btn = document.getElementById('pd-avail-toggle');
  const msg = document.getElementById('pd-avail-msg');
  if (btn) btn.disabled = true;
  try {
    const res = await fetch(`/api/services/market/providers/${_ppProviderId}`, {
      method: 'PUT', headers: pdAuthHeaders(), body: JSON.stringify({ available: next }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { window.T(data.error || 'Could not update your availability'); return; }
    // Re-read rather than assume: being on a job is decided server-side.
    const meRes = await fetch('/api/services/market/providers/me', { headers: pdAuthHeaders() });
    pdRenderAvailability(meRes.ok ? await meRes.json() : { available: next });
    if (msg) {
      msg.textContent = next ? 'You are now available for requests.' : "You are now unavailable. New requests are paused until you turn this back on.";
      msg.classList.toggle('pd-avail-msg-off', !next);
      msg.style.display = '';
    }
  } catch (err) {
    window.T('Could not update your availability — check your connection');
  } finally {
    if (btn) btn.disabled = false;
  }
}
window.pdToggleAvailability = pdToggleAvailability;

// ── Portfolio (Portfolio view) ──
// Work photos and video links customers see from the provider's card
// (server/routes/provider-portfolio.js has the rules and limits).
const PF_PLATFORM_LABELS = { tiktok: 'TikTok', youtube: 'YouTube', instagram: 'Instagram' };
const PF_PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const PF_MAX_PHOTO_BYTES = 8 * 1024 * 1024;
const PF_PHOTOS_PER_UPLOAD = 6;
let _pdPortfolio = null;

// No Content-Type here: a FormData upload needs the browser to set its own
// multipart boundary, which pdAuthHeaders()'s JSON content type would break.
function pdPortfolioAuth() {
  const token = localStorage.getItem('omari_token');
  return token ? { Authorization: 'Bearer ' + token } : {};
}

async function pdLoadPortfolio() {
  try {
    const res = await fetch('/api/services/market/providers/me/portfolio', { headers: pdPortfolioAuth() });
    // 404 is a provider with no profile yet (pdRenderPortfolio(null) says so).
    // Anything else failed, and must not read as "complete your profile".
    if (!res.ok && res.status !== 404) throw new Error('Portfolio request failed (' + res.status + ')');
    pdRenderPortfolio(res.ok ? await res.json() : null);
  } catch (err) {
    console.error('Failed to load portfolio:', err);
    const photosEl = document.getElementById('pd-pf-photos');
    if (photosEl) showLoadError(photosEl, 'your work photos and videos', pdLoadPortfolio);
    const videosEl = document.getElementById('pd-pf-videos');
    if (videosEl) videosEl.textContent = '';
  }
}

function pdRenderPortfolio(data) {
  const photosEl = document.getElementById('pd-pf-photos');
  const videosEl = document.getElementById('pd-pf-videos');
  if (!photosEl || !videosEl) return;
  _pdPortfolio = data;
  const photoCount = document.getElementById('pd-pf-photo-count');
  const videoCount = document.getElementById('pd-pf-video-count');
  if (!data) {
    photosEl.textContent = 'Complete your provider profile to add your work.';
    videosEl.textContent = '';
    if (photoCount) photoCount.textContent = '';
    if (videoCount) videoCount.textContent = '';
    return;
  }
  const photos = data.photos || [];
  const videos = data.videos || [];
  if (photoCount) photoCount.textContent = `${photos.length} of ${data.max_photos}`;
  if (videoCount) videoCount.textContent = `${videos.length} of ${data.max_videos}`;
  photosEl.innerHTML = photos.length
    ? photos.map(p => {
        const url = safeAssetUrl(p.url);
        if (!url) return '';
        return `<div class="pd-pf-photo"><img src="${escapeHtml(cloudinarySized(url, 'c_fill,w_240,h_240,q_auto,f_auto'))}" data-full="${escapeHtml(url)}" onerror="this.onerror=null;this.src=this.dataset.full" alt="" loading="lazy"><button type="button" class="pd-pf-remove" aria-label="Remove photo" title="Remove photo" onclick="pdRemovePortfolioItem(${Number(p.id)})">✕</button></div>`;
      }).join('')
    : '<div class="pd-pf-empty">No photos yet.</div>';
  videosEl.innerHTML = videos.length
    ? videos.map(v => `<div class="pd-pf-video"><span class="pd-pf-platform">${escapeHtml(PF_PLATFORM_LABELS[v.platform] || 'Video')}</span><a href="${escapeHtml(v.url)}" target="_blank" rel="noopener noreferrer nofollow ugc">${escapeHtml(v.caption || v.url)}</a>${videoStatusText(v.status) ? `<span style="font-size:11px;color:#C8A84B;font-weight:600;">${escapeHtml(videoStatusText(v.status))}</span>` : ''}${v.status === 'reported' || v.status === 'removed' ? '' : `<button type="button" class="pd-pf-remove-link" onclick="pdRemovePortfolioItem(${Number(v.id)})">Remove</button>`}</div>`).join('')
    : '<div class="pd-pf-empty">No videos yet.</div>';
  const photoAdd = document.getElementById('pd-pf-photo-add');
  if (photoAdd) photoAdd.classList.toggle('pd-pf-full', photos.length >= data.max_photos);
}

async function pdAddPortfolioPhotos(fileList) {
  if (!_pdPortfolio) { window.T('Complete your provider profile first'); return; }
  const picked = Array.from(fileList || []);
  if (!picked.length) return;
  const files = picked.filter(f => PF_PHOTO_TYPES.includes(f.type) && f.size <= PF_MAX_PHOTO_BYTES);
  if (!files.length) { window.T('Choose JPG, PNG or WebP photos, up to 8 MB each'); return; }
  const room = _pdPortfolio.max_photos - (_pdPortfolio.photos || []).length;
  if (room <= 0) { window.T(`You already have ${_pdPortfolio.max_photos} photos. Remove one to add another.`); return; }
  const batch = files.slice(0, Math.min(PF_PHOTOS_PER_UPLOAD, room));
  const skipped = picked.length - batch.length;
  const label = document.getElementById('pd-pf-photo-add');
  const labelText = label ? label.firstChild : null;
  if (labelText) labelText.textContent = 'Uploading…';
  try {
    const body = new FormData();
    batch.forEach(f => body.append('photos', f));
    const res = await fetch(`/api/services/market/providers/${_pdPortfolio.provider_id}/portfolio/photos`, { method: 'POST', headers: pdPortfolioAuth(), body });
    const data = await res.json().catch(() => ({}));
    if (data.photos) pdRenderPortfolio({ ..._pdPortfolio, photos: data.photos, videos: data.videos });
    if (!res.ok) { window.T(data.error || 'Could not upload the photos'); return; }
    const parts = [`${data.added} photo${data.added === 1 ? '' : 's'} added ✓`];
    if (data.refused) parts.push(`${data.refused} not accepted: use clear photos of your own work`);
    if (skipped > 0) parts.push(`${skipped} left out (type, size or limit)`);
    window.T(parts.join('. '));
  } catch (err) {
    window.T('Could not upload the photos — check your connection');
  } finally {
    if (labelText) labelText.textContent = 'Add photos';
  }
}

async function pdAddPortfolioVideo() {
  if (!_pdPortfolio) { window.T('Complete your provider profile first'); return; }
  const urlEl = document.getElementById('pd-pf-video-url');
  const captionEl = document.getElementById('pd-pf-video-caption');
  const url = (urlEl?.value || '').trim();
  if (!url) { window.T('Paste a link to your video first'); return; }
  const consentEl = document.getElementById('pd-pf-video-consent');
  if (!consentEl?.checked) { window.T('Tick the box to confirm this is your own video and everyone in it agreed to be shown'); return; }
  const btn = document.getElementById('pd-pf-video-add');
  if (btn) btn.disabled = true;
  try {
    const res = await fetch(`/api/services/market/providers/${_pdPortfolio.provider_id}/portfolio/videos`, {
      method: 'POST', headers: pdAuthHeaders(), body: JSON.stringify({ url, caption: (captionEl?.value || '').trim(), consent: true }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { window.T(data.error || 'Could not add the link'); return; }
    pdRenderPortfolio({ ..._pdPortfolio, photos: data.photos, videos: data.videos });
    if (urlEl) urlEl.value = '';
    if (captionEl) captionEl.value = '';
    if (consentEl) consentEl.checked = false;
    window.T('Video link added ✓');
  } catch (err) {
    window.T('Could not add the link — check your connection');
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function pdRemovePortfolioItem(itemId) {
  if (!_pdPortfolio) return;
  try {
    const res = await fetch(`/api/services/market/providers/${_pdPortfolio.provider_id}/portfolio/${Number(itemId)}`, { method: 'DELETE', headers: pdPortfolioAuth() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { window.T(data.error || 'Could not remove it'); return; }
    pdRenderPortfolio({ ..._pdPortfolio, photos: data.photos, videos: data.videos });
  } catch (err) {
    window.T('Could not remove it — check your connection');
  }
}
window.pdAddPortfolioPhotos = pdAddPortfolioPhotos;
window.pdAddPortfolioVideo = pdAddPortfolioVideo;
window.pdRemovePortfolioItem = pdRemovePortfolioItem;

function pdStatusLabel(status) {
  const labels = { pending: 'Pending', range_sent: 'Range sent', deposit_due: 'Awaiting deposit', accepted: 'Visit agreed', quoted: 'Quoted', confirmed: 'Confirmed', in_progress: 'In Progress', completed: 'Completed', cancelled: 'Cancelled' };
  const colors = { pending: '#C8A84B', range_sent: '#C8A84B', deposit_due: '#C8A84B', accepted: 'var(--d-green,#2A9D8F)', quoted: '#C8A84B', confirmed: 'var(--d-green,#2A9D8F)', in_progress: 'var(--d-blue,#2563EB)', completed: 'var(--d-grey,#6B7280)', cancelled: 'var(--d-red,#E63946)' };
  return `<span style="color:${colors[status] || 'var(--d-grey,#666)'};font-weight:700;">${escapeHtml(labels[status] || status)}</span>`;
}

// ── Getting ready to take jobs ──────────────────────────────────────────
// The steps the welcome email lists, on the dashboard itself, each with the
// button that does it. The card goes away once they're all done.
let _pdItems = [];
async function pdRenderSteps(provider) {
  const card = document.getElementById('pd-steps-card');
  const list = document.getElementById('pd-steps');
  if (!card || !list) return;
  let verification = null;
  let portfolioPhotos = 0;
  try {
    const [vRes, pRes] = await Promise.all([
      fetch('/api/services/market/providers/' + provider.id + '/verification', { headers: pdAuthHeaders() }),
      fetch('/api/services/market/providers/me/portfolio', { headers: pdAuthHeaders() }),
    ]);
    verification = vRes.ok ? await vRes.json() : null;
    portfolioPhotos = pRes.ok ? ((await pRes.json()).photos || []).length : 0;
  } catch (_) { /* steps still render from what's known */ }
  const hasPhoto = !!(window.currentUser && window.currentUser.avatar_url);
  const steps = [
    { done: (provider.skills || []).length > 0 && !!provider.location && !!provider.bio, label: 'Complete your profile (services, area and a short bio)', action: 'openProviderProfileModal()', cta: 'Edit profile' },
    { done: provider.base_lat != null, label: 'Set where you work from, so customers nearby can find you', action: 'openProviderProfileModal()', cta: 'Set location' },
    { done: hasPhoto, label: 'Add a profile photo', action: 'openAccountPanel()', cta: 'Add photo' },
    { done: !!(verification && verification.identity && verification.identity.status !== 'rejected'), label: verification && verification.identity && verification.identity.status === 'rejected' ? 'Upload a new ID (the last one wasn\u2019t accepted)' : 'Upload your national ID or passport', action: "pdNav(null,'pd-availability')", cta: 'Upload ID' },
    { done: !!(verification && verification.trade && verification.trade.status !== 'rejected'), label: verification && verification.trade && verification.trade.status === 'rejected' ? 'Upload a new trade permit or certificate (the last one wasn\u2019t accepted)' : 'Upload a trade permit, or a certificate from an accredited institution', action: "pdNav(null,'pd-availability')", cta: 'Upload' },
    { done: !!provider.verified, label: provider.verified ? 'Verified by OMARI' : 'Wait for OMARI to verify you (customers see you once verified)', action: '', cta: '' },
    { done: portfolioPhotos > 0, label: 'Add photos of your work', action: "pdNav(null,'pd-portfolio')", cta: 'Add photos' },
    { done: _pdItems.length > 0, label: 'Add a fixed-price service customers can book', action: 'pdOpenServiceForm()', cta: 'Add service' },
  ];
  const left = steps.filter(st => !st.done).length;
  card.style.display = left ? '' : 'none';
  const title = document.getElementById('pd-steps-title');
  if (title) title.textContent = left === 1 ? '1 step left to get bookings' : left + ' steps left to get bookings';
  list.innerHTML = steps.map(st => `<div class="pd-step${st.done ? ' done' : ''}"><span class="pd-step-mark">${st.done ? '✓' : ''}</span><b>${escapeHtml(st.label)}</b>${!st.done && st.action ? `<button class="btn bg" style="font-size:11.5px;padding:5px 10px;" onclick="${st.action}">${st.cta}</button>` : ''}</div>`).join('');
}

// ── Fixed-price services (provider_services) ────────────────────────────
// Added and edited here; each goes to admin review before customers see
// it, and goes back to review when it's changed.
const PD_SERVICE_UNITS = [['job', 'per job'], ['visit', 'per visit'], ['hour', 'per hour'], ['day', 'per day'], ['session', 'per session'], ['event', 'per event']];
let _pdEditingItemId = null;
function pdOpenServiceForm(itemId) {
  const item = itemId ? _pdItems.find(i => Number(i.id) === Number(itemId)) : null;
  _pdEditingItemId = item ? item.id : null;
  if (!_ppProviderId) { window.T('Complete your provider profile first'); return; }
  document.getElementById('pds-title').textContent = item ? 'Edit service' : 'Add a service';
  document.getElementById('pds-name').value = item ? item.name : '';
  document.getElementById('pds-desc').value = item ? (item.description || '') : '';
  document.getElementById('pds-price').value = item ? Math.round(Number(item.price)) : '';
  document.getElementById('pds-unit').innerHTML = PD_SERVICE_UNITS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
  document.getElementById('pds-unit').value = item ? (item.rate_unit || 'job') : 'job';
  document.getElementById('pds-photos').value = '';
  document.getElementById('pds-note').textContent = item && item.status === 'live'
    ? 'Changes go back to OMARI for review before customers see them.'
    : 'OMARI reviews each service before customers see it.';
  window.OM2('m-provider-service');
}
window.pdOpenServiceForm = pdOpenServiceForm;

async function pdSaveService() {
  const name = document.getElementById('pds-name').value.trim();
  const description = document.getElementById('pds-desc').value.trim();
  const price = Number(document.getElementById('pds-price').value);
  const rate_unit = document.getElementById('pds-unit').value;
  const files = Array.from(document.getElementById('pds-photos').files || []);
  if (!name) { window.T('Give the service a name'); return; }
  if (!(price > 0)) { window.T('Enter the price in KES'); return; }
  if (files.some(f => !/^image\/(jpeg|png|webp)$/.test(f.type))) { window.T('Photos must be JPG, PNG or WebP'); return; }
  const btn = document.getElementById('pds-save');
  btn.disabled = true; btn.textContent = 'Saving…';
  try {
    const base = '/api/services/market/providers/' + _ppProviderId + '/items';
    const res = await fetch(_pdEditingItemId ? base + '/' + _pdEditingItemId : base, {
      method: _pdEditingItemId ? 'PUT' : 'POST', headers: pdAuthHeaders(),
      body: JSON.stringify({ name, description, price, rate_unit }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { window.T(data.error || 'Could not save the service'); return; }
    const itemId = _pdEditingItemId || data.id;
    let photoNote = '';
    if (files.length) {
      const body = new FormData();
      files.forEach(f => body.append('photos', f));
      const token = localStorage.getItem('omari_token');
      const pRes = await fetch(base + '/' + itemId + '/photos', { method: 'POST', headers: token ? { Authorization: 'Bearer ' + token } : {}, body });
      const pData = await pRes.json().catch(() => ({}));
      if (!pRes.ok) photoNote = ' but the photos weren\'t added: ' + (pData.error || 'try again');
    }
    window.CM('m-provider-service');
    window.T((_pdEditingItemId ? 'Service updated' : 'Service added') + photoNote + (photoNote ? '' : '. OMARI will review it shortly ✓'));
    loadProviderDashboardData();
  } catch (err) {
    console.error('Failed to save service:', err);
    window.T('Unable to reach the server — check your connection');
  } finally {
    btn.disabled = false; btn.textContent = 'Save service';
  }
}
window.pdSaveService = pdSaveService;

export async function loadProviderDashboardData() {
  const jobsEl = document.getElementById('pd-jobs-list');
  try {
    const [profileRes, bookingsRes] = await Promise.all([
      fetch('/api/services/market/providers/me', { headers: pdAuthHeaders() }),
      fetch('/api/services/market/bookings/provider', { headers: pdAuthHeaders() }),
    ]);

    if (!profileRes.ok) {
      setAvatarVerifiedRing('pd-user-avatar', false);
      pdRenderAvailability(null);
      pdRenderPortfolio(null);
      if (jobsEl) jobsEl.innerHTML = '<div style="color:var(--stone);font-size:13px;padding:20px 0;">Complete your provider profile to start receiving requests. <a href="#" onclick="openProviderProfileModal();return false;" style="color:var(--gold);font-weight:600;">Complete it now →</a></div>';
      return;
    }
    const provider = await profileRes.json();
    setAvatarVerifiedRing('pd-user-avatar', !!provider.verified);
    _ppProviderId = provider.id;
    pdRenderAvailability(provider);
    pdLoadPortfolio();
    pdLoadVerificationStatus();
    renderProviderServiceItems(provider.items || []);
    pdRenderSteps(provider);
    const bookings = bookingsRes.ok ? await bookingsRes.json() : [];

    const upcoming = bookings.filter(b => ['pending', 'range_sent', 'deposit_due', 'accepted', 'quoted', 'confirmed', 'in_progress'].includes(b.status));
    const activeClients = new Set(bookings.map(b => b.customer_id)).size;
    _pdUpcomingCount = upcoming.length;
    pdRefreshTopbarIfOnDashboard();

    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    set('pd-upcoming-jobs', upcoming.length);
    // WI-47: real backend aggregation (GET /providers/me), not computed
    // client-side -- monthly_revenue is explicitly labeled an estimate
    // since an open booking's remaining amount is paid directly to the
    // provider outside the app, not something OMARI can verify.
    set('pd-balance-outstanding', 'KES ' + Number(provider.outstanding || 0).toLocaleString());
    set('pd-balance-monthly', 'KES ' + Number(provider.monthly_revenue || 0).toLocaleString());
    set('pd-active-clients', activeClients);
    // rating comes back as "0.00" for a provider nobody has reviewed yet.
    set('pd-rating', ratingText(provider).replace('⭐ ', ''));
    pdRenderReviews(bookings);
    pdLoadPlan();

    const skillsEl = document.getElementById('pd-skills-list');
    if (skillsEl) {
      // A known category gets its real icon + proper multi-word label from
      // PROVIDER_SKILL_OPTIONS; a custom "other" entry (free text the
      // provider typed themselves) is shown exactly as they wrote it, not
      // run through slug-formatting meant for the fixed category list.
      const skills = Array.isArray(provider.skills) ? provider.skills : [];
      skillsEl.innerHTML = skills.length
        ? skills.map(s => {
            const known = PROVIDER_SKILL_OPTIONS.find(o => o.value === s);
            return `<div>${known ? known.icon + ' ' + known.label : '✏️ ' + escapeHtml(s)}</div>`;
          }).join('')
        : '<div>No skills listed yet</div>';
    }

    function renderProviderServiceItems(items) {
      _pdItems = items;
      const el = document.getElementById('pd-service-items');
      if (!el) return;
      const statusStyles = {
        pending: ['#FFF6E0', '#9C6B1F', 'Pending Review'],
        live: ['#E8F5EE', 'var(--p-green,#2A9D8F)', 'Live'],
        rejected: ['#FBE9E7', '#C0392B', 'Rejected'],
      };
      el.innerHTML = items.length
        ? items.map(item => {
          const style = statusStyles[item.status] || ['var(--sur2)', 'var(--stone)', item.status];
          const photos = (Array.isArray(item.photos) ? item.photos : []).map(u => safeAssetUrl(u)).filter(Boolean).slice(0, 4);
          return `<div class="pd-svc-row">
            <div><div style="font-size:13px;font-weight:600;">${escapeHtml(item.name)}</div>
              <div style="font-size:11px;color:var(--stone);">KES ${Number(item.price).toLocaleString()} / ${escapeHtml(item.rate_unit || 'job')}</div>
              ${item.description ? `<div style="font-size:11.5px;color:var(--stone);margin-top:3px;">${escapeHtml(item.description)}</div>` : ''}
              ${photos.length ? `<div class="pd-svc-thumbs">${photos.map(u => `<img alt="" src="${escapeHtml(u)}">`).join('')}</div>` : ''}
              ${item.status === 'pending' ? '<div class="pd-svc-note">OMARI checks it before customers can book it. It goes live once your ID and trade permit or certificate are verified too.</div>' : ''}
              ${item.status === 'rejected' && item.review_note ? `<div class="pd-svc-note pd-svc-note-bad">Not approved: ${escapeHtml(item.review_note)} Edit it to send it back for review.</div>` : ''}
              <span class="ldp-card-act" style="display:inline-block;margin-top:6px;" onclick="pdOpenServiceForm(${Number(item.id)})">Edit</span>
            </div>
            <span class="vbdg" style="background:${style[0]};color:${style[1]};">${escapeHtml(style[2])}</span>
          </div>`;
        }).join('')
        : '<div style="color:var(--stone);font-size:13px;">No fixed-price services yet. Add one, like "Fix a leaking tap, KES 1,500 per job", so customers can book you at a set price.</div>';
    }

    if (jobsEl) {
      jobsEl.innerHTML = upcoming.length
        ? upcoming.slice(0, 10).map(b => {
            const dt = b.scheduled_at ? new Date(b.scheduled_at) : null;
            const when = dt ? dt.toLocaleDateString('en-KE', { weekday: 'short', month: 'short', day: 'numeric' }) + ' ' + dt.toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit' }) : 'Unscheduled';
            const rawCategory = b.service_category || '';
            const rawBooking = b;
            b = {
              ...b,
              service_category: escapeHtml(rawCategory),
              description: b.description ? escapeHtml(b.description) : '',
              location: escapeHtml(b.location || 'Location TBC'),
            };
            // directionsUrl needs the raw address, not the escaped copy.
            const actions = pdJobActions({ ...b, location: rawBooking.location });
            // An agreed job shows the price the client pays (emergency
            // surcharge included); an open request shows its range; older
            // WI-46 bookings keep deposit + remaining quote.
            const amountLabel = b.final_amount != null
              ? formatKes(b.final_amount)
              : b.quoted_amount
                ? formatKes(Number(b.quoted_amount) + Number(b.deposit_amount || 0))
                : b.range_min != null
                  ? 'Range: ' + escapeHtml(rangeText(b.range_min, b.range_max))
                  : (b.deposit_amount ? 'Deposit: ' + formatKes(b.deposit_amount) : '—');
            const emergencyTag = b.emergency ? `<span style="font-size:10.5px;font-weight:700;color:var(--d-red,#E63946);"> · Emergency +${Math.round(EMERGENCY_SURCHARGE_RATE * 100)}%</span>` : '';
            return `
            <div style="display:flex;justify-content:space-between;gap:12px;padding:14px;border-radius:12px;background:var(--sur2);flex-wrap:wrap;">
              <div><div style="font-size:13px;font-weight:600;">${b.service_category.charAt(0).toUpperCase() + b.service_category.slice(1)}${b.description ? ' - ' + b.description : ''}</div><div style="font-size:11px;color:var(--stone);">${b.location || 'Location TBC'} · ${when}${emergencyTag}</div>
                ${actions ? `<div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap;">${actions}</div>` : ''}
              </div>
              <div style="text-align:right;"><div style="font-size:12px;">${pdStatusLabel(b.status)}</div><div style="font-size:12px;color:var(--stone);">${amountLabel}</div></div>
            </div>`;
          }).join('')
        : '<div style="color:var(--stone);font-size:13px;padding:20px 0;">No upcoming requests yet.</div>';
    }
  } catch (err) {
    console.error('Failed to load provider dashboard:', err);
    if (jobsEl) jobsEl.innerHTML = '<div style="color:var(--stone);font-size:13px;padding:20px 0;">Unable to load your bookings — check your connection.</div>';
  }
}

// Same full-screen sidebar shell as the Landlord Portal / Agent CRM (see
// main.css's .ldp-* classes) -- reused here rather than reskinned by hand,
// since those classes are already generic, not landlord-specific.
export function renderProviderDashboardPage() {
  const root = document.getElementById('provider-dashboard');
  if (!root || root.dataset.rendered === '1') return;
  root.dataset.rendered = '1';
  root.innerHTML = `
    <div id="provider-portal">

      <div class="ldp-sidebar-backdrop" onclick="togglePortalSidebar()"></div>

      <aside class="ldp-sidebar">
        <div class="ldp-logo">
          <img class="ldp-logo-mark" src="/omari-mark.png" alt="OMARI" style="object-fit:cover;">
          <div>
            <div class="ldp-logo-text">OMARI</div>
            <div class="ldp-logo-sub">Provider Dashboard</div>
          </div>
          <button class="ldp-exit" onclick="closeProviderPortal()" title="Back to OMARI">✕</button>
        </div>

        <div class="ldp-nav">
          <div class="ldp-nav-label">Overview</div>
          <div class="ldp-nav-item ldp-active" onclick="pdNav(this,'pd-dashboard')">
            <span class="ldp-nav-icon">⊞</span> Dashboard
          </div>

          <div class="ldp-nav-label">Business</div>
          <div class="ldp-nav-item" onclick="pdNav(this,'pd-availability')">
            <span class="ldp-nav-icon">🔧</span> Availability &amp; Skills
          </div>
          <div class="ldp-nav-item" onclick="pdNav(this,'pd-portfolio')">
            <span class="ldp-nav-icon">📷</span> Portfolio
          </div>
          <div class="ldp-nav-item" id="pd-nav-messages" onclick="pdNav(this,'pd-messages')">
            <span class="ldp-nav-icon">💬</span> Messages
            <span class="ldp-badge" id="pd-badge-msgs" style="display:none;"></span>
          </div>

          <div class="ldp-nav-label">Account</div>
          <div class="ldp-nav-item" onclick="openProviderProfileModal()">
            <span class="ldp-nav-icon">👤</span> Profile
          </div>
        </div>

        <div class="ldp-user">
          <div class="ldp-avatar" id="pd-user-avatar" role="button" tabindex="0" title="My account" onclick="openAccountPanel()" style="cursor:pointer;">—</div>
          <div>
            <div class="ldp-user-name" id="pd-user-name">—</div>
            <div class="ldp-user-role">Provider</div>
          </div>
        </div>
      </aside>

      <div class="ldp-main">
        <div class="ldp-topbar">
          <div class="ldp-hamburger" onclick="togglePortalSidebar()">☰</div>
          <div id="pd-topbar-info">
            <div class="ldp-topbar-title">Provider Dashboard</div>
            <div class="ldp-topbar-sub">Manage bookings, availability, earnings and client requests.</div>
          </div>
          <div class="ldp-topbar-right">
            <div class="ldp-icon-btn" onclick="toggleTheme()" title="Toggle dark mode"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg></div>
            ${portalBellHtml('pd')}
            <button class="ldp-btn-outline" onclick="closeProviderPortal()">← Exit Portal</button>
          </div>
        </div>

        <div class="ldp-content" id="pd-content-area">

          <!-- ── VIEW: DASHBOARD ── -->
          <div class="ldp-view active" id="pd-dashboard">
            <div id="pd-plan-strip"></div>
            <div id="pd-plan-card" style="display:none;margin-bottom:20px;"></div>
            <div id="pd-steps-card" style="display:none;background:var(--sur);border:1px solid rgba(200,168,75,.45);border-radius:14px;padding:18px;margin-bottom:20px;">
              <div style="font-size:14px;font-weight:700;margin-bottom:4px;" id="pd-steps-title">Get ready to take jobs</div>
              <div style="font-size:12px;color:var(--stone);margin-bottom:12px;">Finish these so customers can find and book you.</div>
              <div class="pd-steps" id="pd-steps"></div>
            </div>
            <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin-bottom:24px;">
              <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:18px;">
                <div style="font-size:11px;color:var(--stone);text-transform:uppercase;letter-spacing:.08em;margin-bottom:10px;">Upcoming Jobs</div>
                <div style="font-size:28px;font-weight:700;color:var(--text);" id="pd-upcoming-jobs">—</div>
              </div>
              <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:18px;">
                <div style="font-size:11px;color:var(--stone);text-transform:uppercase;letter-spacing:.08em;margin-bottom:10px;" data-help="earnings">Available Balance</div>
                <div style="font-size:28px;font-weight:700;color:var(--d-green,#2A9D8F);" id="pd-earnings-month">—</div>
                <div style="font-size:11px;color:var(--stone);margin-top:6px;">Pending: <span id="pd-balance-pending">—</span></div>
                <div style="font-size:11px;color:var(--stone);margin-top:2px;">Outstanding: <span id="pd-balance-outstanding">—</span></div>
                <div style="font-size:11px;color:var(--stone);margin-top:2px;">Monthly Revenue (est.): <span id="pd-balance-monthly">—</span></div>
                <button class="btn bg" style="font-size:11px;padding:6px 12px;margin-top:8px;" onclick="pdWithdraw()">↗ Withdraw</button>
                <button class="btn bg" style="font-size:11px;padding:6px 12px;margin-top:8px;margin-left:6px;" onclick="pdExportCsv()">⬇ Export</button>
              </div>
              <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:18px;">
                <div style="font-size:11px;color:var(--stone);text-transform:uppercase;letter-spacing:.08em;margin-bottom:10px;">Active Clients</div>
                <div style="font-size:28px;font-weight:700;color:var(--text);" id="pd-active-clients">—</div>
              </div>
              <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:18px;">
                <div style="font-size:11px;color:var(--stone);text-transform:uppercase;letter-spacing:.08em;margin-bottom:10px;">Rating</div>
                <div style="font-size:28px;font-weight:700;color:#C8A84B;" id="pd-rating">—</div>
              </div>
            </div>

            <div id="pd-jobs-card" style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:20px;">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;"><div><div style="font-size:14px;font-weight:700;" data-help="requests">Upcoming Service Requests</div><div style="font-size:12px;color:var(--stone);">Respond quickly to keep your rating high.</div></div></div>
              <div id="pd-jobs-list" style="display:flex;flex-direction:column;gap:12px;">
                <div style="color:var(--stone);font-size:13px;padding:20px 0;">Loading…</div>
              </div>
              <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:20px;margin-top:18px;">
                <div style="font-size:14px;font-weight:700;margin-bottom:4px;">Your reviews</div>
                <div style="font-size:12px;color:var(--stone);margin-bottom:12px;">Clients' reviews are public on your profile. A short, polite reply shows under each one.</div>
                <div id="pd-reviews" style="display:flex;flex-direction:column;gap:10px;">Loading…</div>
              </div>
              <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:20px;margin-top:18px;">
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;gap:10px;"><div style="font-size:14px;font-weight:700;" data-help="services">My Service Listings</div><button class="btn bp" style="font-size:12px;padding:6px 12px;" onclick="pdOpenServiceForm()">＋ Add a service</button></div>
                <div id="pd-service-items" style="display:flex;flex-direction:column;gap:10px;">Loading…</div>
              </div>
            </div>
          </div>

          <!-- ── VIEW: AVAILABILITY & SKILLS ── -->
          <div class="ldp-view" id="pd-availability">
            <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:20px;margin-bottom:20px;" id="pd-availability-card">
              <div style="font-size:14px;font-weight:700;margin-bottom:12px;">Availability</div>
              <div class="pd-avail-row"><span class="vbdg" id="pd-avail-pill" style="display:none;"></span><span id="pd-avail-text" class="pd-avail-text">Loading…</span></div>
              <button class="btn bp pd-avail-toggle" id="pd-avail-toggle" style="display:none;" onclick="pdToggleAvailability()">Turn off availability</button>
              <div id="pd-avail-msg" class="pd-avail-msg" role="status" style="display:none;"></div>
            </div>
            <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:20px;margin-bottom:20px;">
              <div style="font-size:14px;font-weight:700;margin-bottom:8px;">Verification</div>
              <div style="font-size:12.5px;color:var(--stone);margin-bottom:12px;">Upload your national ID or passport, and a trade permit (or a certificate from an accredited institution for the services you offer, in its place). OMARI reviews both; verified providers get a badge, appear in the marketplace, and their services can go live.</div>
              <div id="pd-verification-status" style="font-size:12.5px;">Loading…</div>
            </div>
            <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:20px;">
              <div style="font-size:14px;font-weight:700;margin-bottom:12px;">Top Skills</div>
              <div style="display:flex;flex-direction:column;gap:8px;font-size:12.5px;color:var(--stone);" id="pd-skills-list">Loading…</div>
            </div>
          </div>

          <!-- Work portfolio: photos of past jobs and links to videos of the
               provider's work (routes/provider-portfolio.js). Customers open
               it from the provider's public card. -->
          ${portalInboxViewHtml('pd-messages', 'pd-msg-mount', 'Conversations with customers about your services.')}

          <div class="ldp-view" id="pd-portfolio">
            <div class="pd-pf-card">
              <div class="pd-pf-head"><div class="pd-pf-title">Work photos</div><div class="pd-pf-count" id="pd-pf-photo-count"></div></div>
              <div class="pd-pf-sub">Show customers jobs you've done. Before-and-after pairs work best. Every photo is checked automatically before it goes up, so use clear photos of your own work, and leave clients' faces, house numbers and gate details out of shot.</div>
              <div class="pd-pf-grid" id="pd-pf-photos">Loading…</div>
              <label class="btn bp pd-pf-add" id="pd-pf-photo-add">Add photos<input type="file" id="pd-pf-photo-input" accept="image/jpeg,image/png,image/webp" multiple style="display:none;" onchange="pdAddPortfolioPhotos(this.files);this.value=''"></label>
            </div>
            <div class="pd-pf-card">
              <div class="pd-pf-head"><div class="pd-pf-title">Videos</div><div class="pd-pf-count" id="pd-pf-video-count"></div></div>
              <div class="pd-pf-sub">Paste links to videos of your work on TikTok, YouTube or Instagram. They open on that site, so customers only use data on the videos they choose to watch.</div>
              <div class="pd-pf-videos" id="pd-pf-videos">Loading…</div>
              <div class="pd-pf-form">
                <input class="fi" id="pd-pf-video-url" type="url" placeholder="https://www.tiktok.com/@you/video/…">
                <input class="fi" id="pd-pf-video-caption" type="text" maxlength="140" placeholder="What's in the video? (optional)">
                <label style="display:flex;gap:8px;align-items:flex-start;font-size:12.5px;"><input type="checkbox" id="pd-pf-video-consent" style="margin-top:2px;"> <span>${VIDEO_CONSENT_TEXT}</span></label>
                <button class="btn bp" id="pd-pf-video-add" onclick="pdAddPortfolioVideo()">Add link</button>
              </div>
              <div class="pd-pf-sub" style="margin-top:8px;">Customers can report a video, which hides it until OMARI checks it.</div>
            </div>
          </div>

        </div>
      </div>
    </div>
  `;

  var name = (window.currentUser && window.currentUser.name) || 'Provider';
  var nameEl = document.getElementById('pd-user-name'); if (nameEl) nameEl.textContent = name;
  var avEl = document.getElementById('pd-user-avatar');
  if (avEl) avEl.innerHTML = avatarHtml(name, window.currentUser?.avatar_url);

  loadProviderDashboardData();
  pdLoadBalance();
}

// Mirrors ldpNav()'s dispatch shape (see app.js), scoped to #provider-portal
// specifically so it can never affect another portal's nav-item/view state.
function pdNav(navEl, viewId) {
  if (typeof closePortalSidebar === 'function') closePortalSidebar();
  var portal = document.getElementById('provider-portal');
  if (!portal) return;
  if (navEl) {
    portal.querySelectorAll('.ldp-nav-item').forEach(function(n) { n.classList.remove('ldp-active'); });
    navEl.classList.add('ldp-active');
  }
  portal.querySelectorAll('.ldp-view').forEach(function(v) { v.classList.remove('active'); });
  var target = document.getElementById(viewId);
  if (target) target.classList.add('active');

  var titles = {
    'pd-dashboard': ['Provider Dashboard', pdDashboardSubtitle()],
    'pd-availability': ['Availability & Skills', 'Control when you show up in the marketplace, and what for.'],
    'pd-portfolio': ['Portfolio', 'Show customers your past work: photos and video links.'],
    'pd-messages': ['Messages', 'Conversations with customers about your services.'],
  };
  var info = document.getElementById('pd-topbar-info');
  if (info && titles[viewId]) {
    info.innerHTML = '<div class="ldp-topbar-title">' + titles[viewId][0] + '</div>'
      + '<div class="ldp-topbar-sub">' + titles[viewId][1] + '</div>';
  }
  var ca = document.getElementById('pd-content-area');
  if (ca) ca.scrollTop = 0;
  if (viewId === 'pd-messages') openPortalInbox('pd-msg-mount');
  window.viewChanged?.();
}
window.pdNav = pdNav;

// WI-47: a real, data-driven line instead of the same fixed sentence every
// time -- mirrors the shape of the Landlord Portal's own topbarFor()
// (src/js/landlord-portal.js), built from whatever loadProviderDashboardData()
// already has in hand, no new fetch.
var _pdUpcomingCount = 0;
function pdDashboardSubtitle() {
  if (_pdUpcomingCount === 0) return 'Manage bookings, availability, earnings and client requests.';
  return _pdUpcomingCount + (_pdUpcomingCount === 1 ? ' job needs' : ' jobs need') + ' your attention right now.';
}
// Keeps the topbar in sync when dashboard data refreshes while the provider
// is already looking at it, not just on the next nav click.
function pdRefreshTopbarIfOnDashboard() {
  var dash = document.getElementById('pd-dashboard');
  var info = document.getElementById('pd-topbar-info');
  if (dash && info && dash.classList.contains('active')) {
    info.innerHTML = '<div class="ldp-topbar-title">Provider Dashboard</div>'
      + '<div class="ldp-topbar-sub">' + pdDashboardSubtitle() + '</div>';
  }
}

// Leaves the provider portal and goes back to the public site. The Exit buttons in this file
// call it by name. It was lost during the Agent CRM extraction, so both buttons silently did
// nothing. Mirrors closeAdminPortal() and closeLandlordPortal().
export function closeProviderPortal() {
  document.getElementById('provider-portal')?.classList.remove('open');
  document.body.classList.remove('provider-mode');
  unlockBodyScroll();
  closePortalSidebar();
  if (document.getElementById('provider-dashboard')?.classList.contains('act')) {
    navigate('home');
  }
}
window.closeProviderPortal = closeProviderPortal;

// The provider profile dialog closes on a click outside it and on Escape, like the other dialogs.
// Its markup is static in index.html, so it is wired once when this module loads.
(function initProviderProfileDialog(){
  const dialog = document.getElementById('m-provider-profile');
  if (!dialog) return;
  dialog.addEventListener('click', (e) => { if (e.target === dialog) CM('m-provider-profile'); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && dialog.classList.contains('op')) CM('m-provider-profile'); });
})();
