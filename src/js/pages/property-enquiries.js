import { crmAuthHeaders, T } from '../ui-primitives.js';
import { escapeHtml, safeInteger } from '../rendering.js';

let enquiries = [];
let selectedTab = 'received';

function formatDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? 'Date unavailable'
    : date.toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' });
}

function enquiryMarkup(enquiry) {
  const userId = Number(window.currentUser?.id);
  const isSent = Number(enquiry.sender_id) === userId;
  const otherName = isSent ? enquiry.recipient_name : enquiry.sender_name;
  const propertyType = enquiry.listing_type === 'rent'
    ? 'Rental'
    : enquiry.listing_type === 'land' ? 'Land' : 'Property for sale';
  const unread = !isSent && !enquiry.message_read;
  const details = [
    enquiry.phone ? `Phone shared: ${escapeHtml(enquiry.phone)}` : '',
    enquiry.move_in_date ? `Preferred move-in: ${escapeHtml(formatDate(enquiry.move_in_date))}` : '',
    enquiry.lease_duration_months ? `Lease: ${escapeHtml(String(enquiry.lease_duration_months))} months` : '',
  ].filter(Boolean);

  return `<article style="padding:16px;border:1px solid var(--bdr);border-radius:var(--r);background:var(--sur);">
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;">
      <div style="min-width:0;">
        <div style="font-size:11px;color:var(--stone);">${propertyType} · ${escapeHtml(formatDate(enquiry.created_at))}</div>
        <h3 style="margin:5px 0;font-size:16px;color:var(--dark);">${escapeHtml(enquiry.listing_title)}</h3>
        <div style="font-size:12px;color:var(--stone);">${escapeHtml([enquiry.listing_town, enquiry.listing_county].filter(Boolean).join(', '))}</div>
      </div>
      ${unread ? '<span style="font-size:11px;font-weight:600;color:var(--gold);white-space:nowrap;">New</span>' : ''}
    </div>
    <div style="margin-top:12px;font-size:13px;color:var(--dark);">${isSent ? 'Sent to' : 'From'} ${escapeHtml(otherName || 'OMARI member')}</div>
    <div style="margin-top:8px;font-size:13px;color:var(--stone);white-space:pre-wrap;">${escapeHtml(enquiry.message || `I'm interested in this ${propertyType.toLowerCase()}.`)}</div>
    ${details.length ? `<div style="margin-top:10px;font-size:12px;color:var(--stone);">${details.join(' · ')}</div>` : ''}
    <button class="btn bp" type="button" data-open-enquiry="${safeInteger(enquiry.id)}" style="margin-top:14px;">Open conversation</button>
  </article>`;
}

function renderList() {
  const root = document.getElementById('property-enquiry-list');
  if (!root) return;
  const userId = Number(window.currentUser?.id);
  const selected = enquiries.filter(enquiry => selectedTab === 'sent'
    ? Number(enquiry.sender_id) === userId
    : Number(enquiry.recipient_id) === userId);

  if (!selected.length) {
    root.innerHTML = `<div style="padding:28px;text-align:center;color:var(--stone);background:var(--sur);border:1px solid var(--bdr);border-radius:var(--r);">
      No ${selectedTab} enquiries yet.
    </div>`;
    return;
  }
  root.innerHTML = `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr));gap:12px;">${selected.map(enquiryMarkup).join('')}</div>`;
  root.querySelectorAll('[data-open-enquiry]').forEach(button => {
    button.addEventListener('click', () => {
      const enquiry = selected.find(item => Number(item.id) === Number(button.dataset.openEnquiry));
      if (!enquiry) return;
      const isSent = Number(enquiry.sender_id) === userId;
      window.openListingConversation?.(
        enquiry.listing_id,
        isSent ? enquiry.recipient_id : enquiry.sender_id,
        isSent ? enquiry.recipient_name : enquiry.sender_name,
        enquiry.listing_title,
        enquiry.listing_type,
      );
    });
  });
}

function setTab(tab) {
  selectedTab = tab;
  document.querySelectorAll('[data-enquiry-tab]').forEach(button => {
    const active = button.dataset.enquiryTab === tab;
    button.classList.toggle('bp', active);
    button.classList.toggle('bg', !active);
    button.setAttribute('aria-pressed', String(active));
  });
  renderList();
}

export async function renderPropertyEnquiriesPage() {
  const root = document.getElementById('property-enquiry-list');
  if (!window.currentUser) {
    T('Sign in to view your enquiries');
    window.SP('signin');
    return;
  }
  document.querySelectorAll('[data-enquiry-tab]').forEach(button => {
    button.onclick = () => setTab(button.dataset.enquiryTab);
  });
  setTab(selectedTab);
  if (root) root.innerHTML = '<div style="padding:24px;color:var(--stone);">Loading enquiries…</div>';
  try {
    const response = await fetch('/api/enquiries/property', { headers: crmAuthHeaders() });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Unable to load enquiries');
    enquiries = data;
    renderList();
  } catch (error) {
    console.error('Failed to load property enquiries:', error);
    if (root) {
      root.innerHTML = '<div style="padding:24px;color:var(--stone);">Unable to load enquiries. Please try again.</div>';
    }
  }
}
