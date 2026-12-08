// Pickers for forms that need one of the user's own listings, so nobody has
// to look up and type a listing id: the agent CRM's Schedule a Viewing form
// (src/js/agent-crm.js) and the host's Dynamic Pricing check
// (src/js/pages/host-dashboard.js). Pure functions that return <option>
// markup and which option to select, kept here so they can be tested
// without a browser.

import { escapeHtml } from './rendering.js';

// A listing as the CRM shows it: title, place, and its status when it isn't
// live yet.
export function viewingListingLabel(l) {
  const place = l.town || l.area || '';
  const status = l.status && l.status !== 'live' ? ' (' + String(l.status).replace(/_/g, ' ') + ')' : '';
  return (l.title || 'Listing #' + l.id) + (place ? ' · ' + place : '') + status;
}

// The agent's listings for a viewing. selectedId is the listing the lead
// enquired about (leads.matched_listing_id) or the one already chosen; an
// agent with a single listing has it chosen for them.
export function viewingListingOptions(listings, selectedId) {
  if (!listings || !listings.length) {
    return { html: '<option value="">No listings yet. Add one under My Listings first.</option>', selected: '', empty: true };
  }
  const want = selectedId != null && selectedId !== '' ? String(selectedId) : '';
  const found = want && listings.some(l => String(l.id) === want);
  return {
    html: '<option value="">Select listing…</option>' + listings.map(l =>
      `<option value="${l.id}">${escapeHtml(viewingListingLabel(l))}</option>`).join(''),
    selected: found ? want : (listings.length === 1 ? String(listings[0].id) : ''),
    empty: false,
  };
}

// Dynamic Pricing compares nightly rates, so only the host's stays are
// offered. With one stay it's picked for them.
export function pricingListingOptions(listings) {
  const stays = (listings || []).filter(function(l) { return l.type === 'stay'; });
  if (!stays.length) return { html: '<option value="">No stays yet. Add a stay first.</option>', selected: '' };
  return {
    html: (stays.length > 1 ? '<option value="">Choose a stay…</option>' : '') + stays.map(function(l) {
      const place = l.town || l.area || '';
      return '<option value="' + l.id + '">' + escapeHtml((l.unit_type || l.title) + (place ? ' · ' + place : '')) + '</option>';
    }).join(''),
    selected: stays.length === 1 ? String(stays[0].id) : '',
  };
}
