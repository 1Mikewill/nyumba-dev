// ── Admin dashboard — Listings moderation ───────────────────────────────
// Extracted from src/js/pages/admin-dashboard.js (WI-33). Same "pure logic
// extracted, thin orchestrator left behind" split as ai-assistant.js and
// landlord-portal.js, applied to one of the file's 12 near-identical
// load/render/act/tab sections.

import { escapeHtml } from './rendering.js';
import { showLoadError } from './ui-primitives.js';
import { adAuthHeaders, adminIsAuthError, adminShowAuthRequired, renderAdminListSummary, renderAdminTable } from './admin-ui.js';
import { refreshAdminCounts } from './admin-counts.js';
import { STAY_CATEGORIES } from '../../shared/request-options.js';

let ADMIN_LISTINGS = [];
let ADMIN_LISTINGS_TOTAL = 0;
let ADMIN_LISTINGS_SUMMARY = {};
const ADMIN_LISTINGS_LIMIT = 20;
let ADMIN_LISTINGS_OFFSET = 0;
let ADMIN_STATUS_FILTER = 'pending';

export async function loadAdminListings(status) {
  if (status) { ADMIN_STATUS_FILTER = status; ADMIN_LISTINGS_OFFSET = 0; }
  const listEl = document.getElementById('ad-listings');
  if (listEl) listEl.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try {
    const qs = new URLSearchParams({ status: ADMIN_STATUS_FILTER, limit: ADMIN_LISTINGS_LIMIT, offset: ADMIN_LISTINGS_OFFSET });
    const res = await fetch(`/api/admin/listings?${qs}`, { headers: adAuthHeaders() });
    if (adminIsAuthError(res.status)) { adminShowAuthRequired('ad-listings'); return; }
    if (!res.ok) { showLoadError(listEl, 'listings', loadAdminListings); return; }
    const data = await res.json();
    ADMIN_LISTINGS = data.data || [];
    ADMIN_LISTINGS_TOTAL = data.total || 0;
    ADMIN_LISTINGS_SUMMARY = data.summary || {};
  } catch (err) {
    console.error('Failed to load admin listings:', err);
    showLoadError(listEl, 'listings', loadAdminListings);
    return;
  }
  renderAdminListings();
  refreshAdminCounts();
}
export function adminListingsPage(direction) { ADMIN_LISTINGS_OFFSET = Math.max(0, ADMIN_LISTINGS_OFFSET + direction * ADMIN_LISTINGS_LIMIT); loadAdminListings(); }

// Fraud/plausibility signals (server/routes/admin/listings.js, computed fresh per
// request, never persisted) -- rendered as a warning strip so an admin sees
// the concrete numbers before clicking Approve, not just a bare "suspicious".
function renderListingFlagsStrip(flags) {
  if (!flags) return '';
  const items = [];
  if (flags.price) {
    const p = flags.price;
    const word = p.direction === 'high' ? 'above' : 'below';
    items.push(`⚠️ Price is ${p.ratio}× the median of ${p.comparableCount} comparable listings in this county (${word} the typical range)`);
  }
  if (flags.duplicatePhotos) {
    const d = flags.duplicatePhotos;
    items.push(`⚠️ Shares ${d.sharedCount} photo(s) with "${escapeHtml(d.listingTitle)}" (listing #${d.listingId}, different agent)`);
  }
  if (flags.duplicateDescription) {
    const d = flags.duplicateDescription;
    items.push(`⚠️ Description is ${Math.round(d.similarity * 100)}% similar to "${escapeHtml(d.listingTitle)}" (listing #${d.listingId}, different agent)`);
  }
  if (!items.length) return '';
  return `<div style="background:rgba(230,126,34,.1);border:1px solid rgba(230,126,34,.3);border-radius:8px;padding:8px 12px;margin-top:8px;font-size:11.5px;color:var(--d-amber,#E67E22);display:flex;flex-direction:column;gap:3px;">${items.join('')}</div>`;
}

// Beside an agent's name: their EARB licence status and whether they're a
// featured agent (shared/featuring.js: a verified EARB licence, or an
// admin's approval). The admin can approve or withdraw featuring for an
// agent without a verified licence. Listings themselves can be featured
// whatever this says. Not shown for landlords or hosts.
const ADMIN_EARB_NOTE = {
  verified: ['var(--d-green,#1E6B3E)', 'EARB licence verified · featured agent'],
  pending: ['var(--d-amber,#9C6B1F)', 'EARB licence waiting for review'],
  rejected: ['var(--d-red,#A32020)', 'EARB licence not accepted'],
  expired: ['var(--d-red,#A32020)', 'EARB licence expired'],
  none: ['var(--stone)', 'No EARB licence submitted'],
};
function adminListingEarbNote(l) {
  if (!l.agent_earb_status) return '';
  const [color, text] = ADMIN_EARB_NOTE[l.agent_earb_status] || ADMIN_EARB_NOTE.none;
  const verified = l.agent_earb_status === 'verified';
  const approval = verified ? '' : (l.agent_featuring_override
    ? `<div style="font-size:11px;color:var(--d-green,#1E6B3E);margin-top:2px;">Featured agent by admin approval · <button type="button" class="ad-feat-approval" style="font-size:11px;background:none;border:0;padding:0;color:var(--stone);text-decoration:underline;cursor:pointer;" onclick="adminSetFeaturingApproval(${l.agent_id},false)">Withdraw</button></div>`
    : `<div style="font-size:11px;color:var(--stone);margin-top:2px;">Not a featured agent · <button type="button" class="ad-feat-approval" style="font-size:11px;background:none;border:0;padding:0;color:var(--text);text-decoration:underline;cursor:pointer;" onclick="adminSetFeaturingApproval(${l.agent_id},true)">Make featured agent</button></div>`);
  return `<div class="ad-earb-note" style="font-size:11px;color:${color};margin-top:2px;">${text}</div>${approval}`;
}

// Make an agent without a verified EARB licence a featured agent, or take
// that back.
export async function adminSetFeaturingApproval(userId, approved) {
  try {
    const res = await fetch(`/api/admin/agents/${userId}/featuring-approval`, {
      method: 'PUT', headers: adAuthHeaders(), body: JSON.stringify({ approved }),
    });
    const data = await res.json().catch(() => ({}));
    if (typeof window.T === 'function') window.T(res.ok ? data.message : (data.error || 'Couldn’t update featured agent approval. Try again.'));
    if (res.ok) await loadAdminListings();
  } catch (err) {
    console.error(err);
    if (typeof window.T === 'function') window.T('Unable to update. Check your connection and try again.');
  }
}

export function renderAdminListings() {
  const el = document.getElementById('ad-listings');
  const pageInfo = document.getElementById('ad-listings-page-info');
  if (pageInfo) {
    const from = ADMIN_LISTINGS_TOTAL === 0 ? 0 : ADMIN_LISTINGS_OFFSET + 1;
    const to = Math.min(ADMIN_LISTINGS_OFFSET + ADMIN_LISTINGS_LIMIT, ADMIN_LISTINGS_TOTAL);
    pageInfo.textContent = `${from}–${to} of ${ADMIN_LISTINGS_TOTAL}`;
  }
  const prevBtn = document.getElementById('ad-listings-prev');
  const nextBtn = document.getElementById('ad-listings-next');
  if (prevBtn) prevBtn.disabled = ADMIN_LISTINGS_OFFSET === 0;
  if (nextBtn) nextBtn.disabled = ADMIN_LISTINGS_OFFSET + ADMIN_LISTINGS_LIMIT >= ADMIN_LISTINGS_TOTAL;
  if (!el) return;

  const s = ADMIN_LISTINGS_SUMMARY;
  const summaryHtml = renderAdminListSummary({
    cards: [{ label: `Matching listings (${ADMIN_STATUS_FILTER})`, value: ADMIN_LISTINGS_TOTAL }],
    trend: s.trend, trendOpts: { title: 'Listings submitted, last 30 days', unitLabel: 'listing' },
    breakdowns: [{ data: s.status, title: 'By status (all listings)', unitLabel: 'listing' }],
  });

  const tableHtml = renderAdminTable({
    headers: ['Listing', 'Agent', 'Price', 'Submitted', 'Flags', 'Actions'],
    offset: ADMIN_LISTINGS_OFFSET,
    emptyMessage: `No ${ADMIN_STATUS_FILTER} listings.`,
    rows: ADMIN_LISTINGS.map(l => [
      `<strong>${escapeHtml(l.title)}</strong><div style="font-size:11px;color:var(--stone);">${escapeHtml(l.type)} · ${escapeHtml(l.area || l.town)}, ${escapeHtml(l.county)}</div>`,
      `${escapeHtml(l.agent_name)}<div style="font-size:11px;color:var(--stone);">${escapeHtml(l.agent_email)}${l.agent_phone ? ', ' + escapeHtml(l.agent_phone) : ''}</div>${adminListingEarbNote(l)}`,
      `KES ${Number(l.price).toLocaleString()}`,
      new Date(l.created_at).toLocaleDateString('en-KE', { year: 'numeric', month: 'short', day: 'numeric' }),
      renderListingFlagsStrip(l.flags) || '—',
      `<div style="display:flex;gap:6px;flex-wrap:wrap;">
        ${ADMIN_STATUS_FILTER !== 'live' ? `<button class="btn bp" style="font-size:12px;" onclick="adminSetListingStatus(${l.id},'live')">Approve</button>` : ''}
        ${ADMIN_STATUS_FILTER !== 'rejected' ? `<button class="btn bg" style="font-size:12px;" onclick="adminSetListingStatus(${l.id},'rejected')">Reject</button>` : ''}
        ${ADMIN_STATUS_FILTER !== 'pending' ? `<button class="btn bg" style="font-size:12px;" onclick="adminSetListingStatus(${l.id},'pending')">Reset</button>` : ''}
        ${ADMIN_STATUS_FILTER === 'live' ? `<button class="btn ${l.featured ? 'bda' : 'bg'}" style="font-size:12px;" onclick="adminSetListingFeatured(${l.id},${!l.featured})">${l.featured ? '★ Unfeature' : '☆ Feature'}</button>` : ''}
      </div>${adminStayCategoryPicker(l)}`,
    ]),
  });
  el.innerHTML = summaryHtml + tableHtml;
}

export async function adminSetListingFeatured(id, featured) {
  try {
    const res = await fetch(`/api/admin/listings/${id}/featured`, {
      method: 'PATCH', headers: adAuthHeaders(), body: JSON.stringify({ featured }),
    });
    const data = await res.json();
    if (!res.ok) { if (typeof window.T === 'function') window.T(data.error || 'Failed to update'); return; }
    if (typeof window.T === 'function') window.T(data.message);
    await loadAdminListings();
  } catch (err) {
    console.error(err);
    if (typeof window.T === 'function') window.T('Unable to update. Check your connection and try again.');
  }
}

export async function adminSetListingStatus(id, status) {
  try {
    const res = await fetch(`/api/admin/listings/${id}/status`, {
      method: 'PATCH', headers: adAuthHeaders(), body: JSON.stringify({ status }),
    });
    const data = await res.json();
    if (!res.ok) { if (typeof window.T === 'function') window.T(data.error || 'Failed to update'); return; }
    if (typeof window.T === 'function') window.T(data.message);
    await loadAdminListings();
  } catch (err) {
    console.error(err);
    if (typeof window.T === 'function') window.T('Unable to update — check your connection');
  }
}

export function adminSetTab(status, el) {
  document.querySelectorAll('.ad-tab').forEach(t => {
    t.style.background = 'transparent';
    t.style.color = 'var(--stone)';
  });
  if (el) { el.style.background = 'var(--sur2)'; el.style.color = 'var(--text)'; }
  loadAdminListings(status);
}

// A stay's Stays category (the Browse Stays pills), changeable here: e.g. a
// town BnB whose county filed it under Lakeside can move to BnBs. Saved via
// PATCH /api/admin/listings/:id/stay-category, which writes the audit log.
function adminStayCategoryPicker(l) {
  if (l.type !== 'stay') return '';
  const opts = [{ value: '', label: 'No category (All Stays only)' }].concat(STAY_CATEGORIES)
    .map(o => `<option value="${o.value}"${(l.stay_vibe || '') === o.value ? ' selected' : ''}>${escapeHtml(o.label)}</option>`).join('');
  return `<label style="display:flex;align-items:center;gap:6px;font-size:11px;color:var(--stone);margin-top:4px;">Stays category
    <select class="fs ad-stay-category" data-listing-id="${Number(l.id)}" style="font-size:11.5px;padding:3px 6px;width:auto;" onchange="adminSetStayCategory(${Number(l.id)}, this)">${opts}</select></label>`;
}

export async function adminSetStayCategory(id, selectEl) {
  const listing = ADMIN_LISTINGS.find(x => x.id === id);
  const value = selectEl.value;
  const label = (STAY_CATEGORIES.find(o => o.value === value) || { label: 'no category' }).label;
  if (!window.confirm(`Move "${listing ? listing.title : 'this stay'}" to ${label} on the Stays page? The host is told, and the change is logged.`)) {
    selectEl.value = listing ? (listing.stay_vibe || '') : '';
    return;
  }
  try {
    const res = await fetch(`/api/admin/listings/${id}/stay-category`, {
      method: 'PATCH', headers: adAuthHeaders(), body: JSON.stringify({ stay_vibe: value || null }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (typeof window.T === 'function') window.T(data.error || 'Could not change the category');
      selectEl.value = listing ? (listing.stay_vibe || '') : '';
      return;
    }
    if (listing) listing.stay_vibe = data.stay_vibe;
    if (typeof window.T === 'function') window.T(data.message);
  } catch (err) {
    console.error(err);
    if (typeof window.T === 'function') window.T('Could not change the category. Check your connection and try again.');
    selectEl.value = listing ? (listing.stay_vibe || '') : '';
  }
}
