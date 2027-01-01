import { escapeHtml, escapeInlineHandlerValue, safeAssetUrl, safeInteger, avatarHtml } from '../rendering.js';
import { getUnreadMessageCount } from '../messages.js';
import { crmAuthHeaders } from '../ui-primitives.js';
import { stayPaymentState } from '../stay-payment-state.js';
import { helpIconHtml } from '../dashboard-help.js';

export function renderUserDashboardPage() {
  const root = document.getElementById('user-dashboard');
  if (!root) return;

  const firstName = (window.currentUser?.name || 'Buyer').split(' ')[0];
  const label = typeof window.getDashboardLabel === 'function' ? window.getDashboardLabel() : 'Dashboard';

  root.innerHTML = `
    <div class="sec">
      <div style="display:flex;align-items:flex-start;justify-content:space-between;flex-wrap:wrap;gap:16px;margin-bottom:24px;">
        <div>
          <div class="st" style="margin-bottom:4px;">${escapeHtml(firstName)} <span>${escapeHtml(label)}</span></div>
          <div class="ssub">Your buyer hub for saved properties, property requests, and fast property matching.</div>
        </div>
        <div style="display:flex;gap:9px;flex-wrap:wrap;align-items:center;">
          <button class="btn bp" style="font-size:12.5px;" onclick="SP('properties');setTgl('buy')">Browse Properties</button>
          <button class="btn bg" style="font-size:12.5px;" onclick="SP('requests')">My Requests</button>
          <button class="btn bgo" style="font-size:12.5px;" onclick="SP('wishlist')">Saved Properties</button>
          <span data-help-bar style="display:contents;"></span>
          <div class="ldp-avatar" id="buyer-user-avatar" role="button" tabindex="0" title="My account" onclick="openAccountPanel()" style="cursor:pointer;">${avatarHtml(window.currentUser?.name || 'Buyer', window.currentUser?.avatar_url)}</div>
        </div>
      </div>

      <!-- The signed-in user's own live state comes first, above the browse
           content. Filled by loadUserDashboardBookings() below. -->
      <div id="user-dashboard-bookings" style="margin-bottom:24px;"></div>

      <!-- Only appears once this user has actually accepted a landlord's
           invite (tenants.linked_user_id) and that landlord has shared at
           least one document -- stays empty/hidden for every other buyer,
           unlike the bookings panel above which always shows something.
           Filled by loadUserDashboardDocuments() below. -->
      <div id="user-dashboard-documents"></div>

      <!-- auto-fit/minmax instead of a fixed column count: collapses to
           fewer columns on a narrow phone with no separate breakpoint
           needed, since every card here is still built with an inline
           style and a @media rule can't target those. -->
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:14px;margin-bottom:24px;">
        <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:18px;text-align:center;cursor:pointer;" onclick="SP('wishlist')">
          <div style="font-size:11px;color:var(--stone);text-transform:uppercase;letter-spacing:.08em;margin-bottom:10px;">Saved Properties</div>
          <div style="font-size:28px;font-weight:700;color:var(--text);" id="user-dashboard-saved">${typeof window.getSavedListingsCount === 'function' ? window.getSavedListingsCount() : 0}</div>
        </div>
        <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:18px;text-align:center;cursor:pointer;" onclick="SP('requests')">
          <div style="font-size:11px;color:var(--stone);text-transform:uppercase;letter-spacing:.08em;margin-bottom:10px;">Property Requests</div>
          <div style="font-size:28px;font-weight:700;color:var(--text);" id="user-dashboard-requests">—</div>
        </div>
        <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:18px;text-align:center;cursor:pointer;" onclick="SP('property-enquiries')">
          <div style="font-size:11px;color:var(--stone);text-transform:uppercase;letter-spacing:.08em;margin-bottom:10px;">My Enquiries</div>
          <div style="font-size:28px;font-weight:700;color:var(--text);" id="user-dashboard-enquiries">—</div>
        </div>
        <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:18px;text-align:center;cursor:pointer;position:relative;" onclick="SP('messages')">
          <div style="font-size:11px;color:var(--stone);text-transform:uppercase;letter-spacing:.08em;margin-bottom:10px;">Messages</div>
          <div style="font-size:28px;font-weight:700;color:var(--text);" id="user-dashboard-messages">—</div>
          <div id="user-dashboard-messages-badge" style="display:none;position:absolute;top:10px;right:10px;background:var(--f-red,#E63946);color:#fff;font-size:10px;font-weight:700;padding:2px 7px;border-radius:20px;"></div>
        </div>
        <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:18px;text-align:center;">
          <div style="font-size:11px;color:var(--stone);text-transform:uppercase;letter-spacing:.08em;margin-bottom:10px;">Recently Viewed</div>
          <div style="font-size:28px;font-weight:700;color:var(--d-green,#2A9D8F);" id="user-dashboard-rv-count">${typeof window.getRecentlyViewedCount === 'function' ? window.getRecentlyViewedCount() : 0}</div>
        </div>
      </div>

      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:20px;">
        <div>
          <div style="display:flex;justify-content:space-between;align-items:flex-end;margin-bottom:16px;">
            <div>
              <div class="st" style="margin-bottom:4px;font-size:18px;">Featured Properties</div>
              <div class="ssub">A sample of current listings on OMARI.</div>
            </div>
            <button class="btn bg" style="font-size:12px;" onclick="SP('properties');setTgl('buy')">See all</button>
          </div>
          <div id="user-dashboard-recommendations" style="display:grid;grid-template-columns:1fr 1fr;gap:14px;"></div>
        </div>
        <div>
          <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:20px;margin-bottom:20px;">
            <div class="st" style="font-size:18px;margin-bottom:10px;" data-help="recent">Recently Viewed</div>
            <!-- Unique ids: the home page renders its own Recently Viewed strip
                 and both pages live in the DOM at once, so sharing rv-section/
                 rv-strip meant getElementById always resolved home's copy and
                 this one never filled. renderRecentlyViewed() keys off the
                 .rv-section/.rv-strip classes now. -->
            <div id="ud-rv-section" class="rv-section">
              <!-- Plain wrapper with no display of its own: renderRecentlyViewed
                   toggles display on [data-rv-filled], which would clobber an
                   inline display:flex if it were on the flex row itself. -->
              <div data-rv-filled>
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
                  <div style="font-size:12px;font-weight:700;color:var(--stone);text-transform:uppercase;letter-spacing:.08em;">History</div>
                  <button class="btn bg" style="font-size:12px;" onclick="clearRecentlyViewed()">Clear</button>
                </div>
              </div>
              <div class="rv-strip" id="ud-rv-strip"></div>
              <!-- Same .wle empty-state component the Bookings page (#bk-emp)
                   and Wishlist (#wl-emp) use, rather than a header over nothing. -->
              <div data-rv-empty style="display:none;">
                <div class="wle" style="padding:24px 12px;">
                  <div class="icon">👀</div>
                  <div style="font-family:'Playfair Display',serif;font-size:18px;font-weight:600;margin-bottom:6px;">Nothing viewed yet</div>
                  <div style="font-size:12.5px;color:var(--stone);margin-bottom:16px;">Properties you open will show up here</div>
                  <button class="btn bp" style="font-size:12px;" onclick="SP('properties');setTgl('buy')">Browse Properties</button>
                </div>
              </div>
            </div>
          </div>
          <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:20px;">
            <div class="st" style="font-size:18px;margin-bottom:12px;" data-help="quickstart">Quick Start</div>
            <button class="btn bg" style="width:100%;justify-content:center;margin-bottom:10px;padding:13px 17px;min-height:44px;" onclick="SP('requests')">Post a Property Request</button>
            <button class="btn bg" style="width:100%;justify-content:center;margin-bottom:10px;padding:13px 17px;min-height:44px;" onclick="SP('map-search')">Search by Map</button>
            <button class="btn bg" style="width:100%;justify-content:center;padding:13px 17px;min-height:44px;" onclick="OM2('m-mortg');calcMortg()">Open Mortgage Calc</button>
          </div>
        </div>
      </div>
    </div>
  `;

  if (typeof updateDashboardLabels === 'function') updateDashboardLabels();
  if (typeof updateAccSaved === 'function') updateAccSaved();
  if (typeof renderRecentlyViewed === 'function') renderRecentlyViewed();

  loadUserDashboardBookings();
  loadUserDashboardDocuments();
  loadFeaturedListings();
  loadDashboardActivityCounts();
}

// ── The user's own bookings, surfaced on the page they land on after signing
// in. Before this, an unpaid booking had zero presence here: the only "Pay via
// M-Pesa" button in the app lived on the separate Bookings page. Nothing new
// is fetched or computed server-side -- GET /api/bookings already returns
// payment_status, total_amount and the listing join this needs. ──────────────

// Deliberately mirrors bookingActions() in src/js/app.js: the dashboard must
// never offer a Pay button on a booking the Bookings page itself would not.
// If that predicate changes, change it in both places.
// A stay's stage comes from stayPaymentState(), the same helper the Bookings
// page uses, so a stay booked with a deposit shows the deposit as the amount
// due before it's paid and the balance after.
function isAwaitingPayment(row) {
  if (row.type === 'stay') {
    const stage = stayPaymentState(row).stage;
    return stage === 'payment_due' || stage === 'deposit_due';
  }
  return row.type === 'rent'
    && row.payment_status !== 'paid'
    && row.status !== 'cancelled';
}

function isBalanceDue(row) {
  return row.type === 'stay' && stayPaymentState(row).stage === 'balance_due';
}

function bookingAmountLabel(row) {
  let amount = Number(row.total_amount);
  if (row.type === 'stay') {
    const stay = stayPaymentState(row);
    if (stay.stage === 'deposit_due' || stay.stage === 'payment_due') amount = stay.upfront;
    else if (stay.stage === 'balance_due') amount = stay.balance;
  }
  return Number.isFinite(amount) && amount > 0 ? `KES ${amount.toLocaleString()}` : '—';
}

function bookingAmountHeading(row, awaiting, balanceDue) {
  if (balanceDue) return 'Balance due';
  if (!awaiting) return 'Total';
  return row.type === 'stay' && stayPaymentState(row).stage === 'deposit_due' ? 'Deposit due' : 'Amount due';
}

function dashboardBookingRow(row) {
  const id = safeInteger(row.id);
  if (id === null) return '';
  const awaiting = isAwaitingPayment(row);
  const balanceDue = isBalanceDue(row);
  const highlight = awaiting || balanceDue;
  const loc = [row.listing_town, row.listing_county].filter(Boolean).map(escapeHtml).join(', ');
  const meta = [escapeHtml(row.reference || ''), loc ? `📍 ${loc}` : ''].filter(Boolean).join(' · ');
  // Status is deliberately NOT shown here. The one-word status pill is being
  // reworked into a real named-stage timeline in its own later phase; this
  // panel stays strictly about payment state so it doesn't have to be
  // revisited (or conflict) when that lands.
  return `
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:14px;flex-wrap:wrap;padding:14px;border:1px solid ${highlight ? '#E9C46A' : 'var(--bdr)'};background:${highlight ? 'rgba(233,196,106,.10)' : 'var(--sur2)'};border-radius:12px;margin-bottom:10px;">
      <div style="min-width:0;flex:1;">
        <div style="font-size:13.5px;font-weight:600;color:var(--text);">${escapeHtml(row.listing_title || 'Booking')}</div>
        <div style="font-size:11.5px;color:var(--stone);margin-top:3px;">${meta}</div>
      </div>
      <div style="text-align:right;">
        <div style="font-size:10.5px;color:var(--stone);text-transform:uppercase;letter-spacing:.07em;">${bookingAmountHeading(row, awaiting, balanceDue)}</div>
        <div class="pp" style="font-size:14px;font-weight:700;color:var(--text);">${bookingAmountLabel(row)}</div>
        ${row.payment_status === 'paid' ? `<div style="font-size:10.5px;color:var(--d-green,#2A9D8F);font-weight:600;margin-top:2px;">✓ ${balanceDue ? 'Deposit paid' : 'Paid'}</div>` : ''}
      </div>
      ${awaiting ? `<div style="flex-basis:100%;">
        <button class="btn bp" style="font-size:12px;" data-pay-booking="${id}" onclick="resumeStkPayment(${id}, window.refreshUserDashboardBookings)">Pay via M-Pesa</button>
      </div>` : ''}
      ${balanceDue ? `<div style="flex-basis:100%;">
        <button class="btn bp" style="font-size:12px;" data-pay-balance="${id}" onclick="resumeBalancePayment(${id}, window.refreshUserDashboardBookings)">Pay balance via M-Pesa</button>
        <span style="font-size:11.5px;color:var(--stone);margin-left:8px;">or pay your host at check-in</span>
      </div>` : ''}
    </div>`;
}

function bookingsPanel(inner, subtitle) {
  return `
    <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:20px;">
      <div style="display:flex;justify-content:space-between;align-items:flex-end;margin-bottom:14px;gap:12px;flex-wrap:wrap;">
        <div>
          <div class="st" style="margin-bottom:4px;font-size:18px;">Your Bookings ${helpIconHtml('buyer', 'bookings')}</div>
          <div class="ssub">${subtitle}</div>
        </div>
        <button class="btn bg" style="font-size:12px;" onclick="SP('bookings')">View all</button>
      </div>
      ${inner}
    </div>`;
}

async function loadUserDashboardBookings() {
  const root = document.getElementById('user-dashboard-bookings');
  if (!root) return;
  const token = localStorage.getItem('omari_token');
  if (!token) { root.innerHTML = ''; return; }

  root.innerHTML = bookingsPanel('<div style="text-align:center;padding:24px;color:var(--stone);font-size:13px;">Loading…</div>', 'Your reservations and enquiries.');

  let rows = [];
  try {
    const res = await fetch('/api/bookings', { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error(`Request failed: ${res.status}`);
    rows = await res.json();
  } catch (err) {
    console.error('Failed to load dashboard bookings:', err);
    root.innerHTML = bookingsPanel('<div style="text-align:center;padding:24px;color:var(--stone);font-size:13px;">Unable to load your bookings — check your connection.</div>', 'Your reservations and enquiries.');
    return;
  }

  if (!Array.isArray(rows) || rows.length === 0) {
    // Same .wle empty-state component the Bookings page (#bk-emp) and the
    // Wishlist (#wl-emp) already use, with its full-page padding tightened
    // for a dashboard panel.
    root.innerHTML = bookingsPanel(`
      <div class="wle" style="padding:30px 20px;">
        <div class="icon">📋</div>
        <div style="font-family:'Playfair Display',serif;font-size:21px;font-weight:600;margin-bottom:7px;">No bookings yet</div>
        <div style="font-size:13.5px;color:var(--stone);margin-bottom:22px;">Browse Stays, Buy, or Rent listings to get started</div>
        <button class="btn bp" onclick="SP('properties');setTgl('buy')">Browse Properties</button>
      </div>`, 'Your reservations and enquiries.');
    return;
  }

  const awaiting = rows.filter(isAwaitingPayment);
  // Anything still owing money is what the user actually needs to act on, so
  // it sorts to the top regardless of age. Array.prototype.sort is stable, so
  // within each group the API's own created_at-desc order survives.
  const ordered = rows.slice().sort((a, b) => Number(isAwaitingPayment(b)) - Number(isAwaitingPayment(a)));
  const subtitle = awaiting.length
    ? `${awaiting.length} booking${awaiting.length === 1 ? '' : 's'} awaiting payment.`
    : 'You’re all paid up — nothing needs your attention.';

  root.innerHTML = bookingsPanel(
    ordered.slice(0, 3).map(dashboardBookingRow).join('')
      + (rows.length > 3 ? `<div style="font-size:12px;color:var(--stone);text-align:center;padding-top:4px;">Showing 3 of ${rows.length} bookings.</div>` : ''),
    subtitle,
  );
  if (typeof window.applyCurrencyToPrices === 'function') window.applyCurrencyToPrices();
}

// Exposed so resumeStkPayment()'s onSuccess hook can refresh this panel the
// moment an M-Pesa payment actually confirms, rather than leaving a just-paid
// booking still showing "Amount due" until the next navigation.
window.refreshUserDashboardBookings = loadUserDashboardBookings;

// Documents a landlord has shared, once this account is linked to a tenant
// record (server/routes/my-tenancy.js) -- list and download only, no
// preview. Stays empty/hidden rather than showing an empty-state card: most
// buyers are never a linked tenant at all.
export async function loadUserDashboardDocuments(rootId = 'user-dashboard-documents', showEmpty = false) {
  const root = document.getElementById(rootId);
  if (!root) return;
  const token = localStorage.getItem('omari_token');
  if (!token) { root.innerHTML = ''; return; }

  let rows = [];
  try {
    const res = await fetch('/api/my-tenancy/documents', { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error(`Request failed: ${res.status}`);
    rows = await res.json();
  } catch (err) {
    console.error('Failed to load shared documents:', err);
    root.textContent = 'Unable to load shared documents. Please try again.';
    return;
  }
  if (!Array.isArray(rows)) {
    console.error('Invalid shared documents response');
    root.textContent = 'Unable to load shared documents. Please try again.';
    return;
  }
  if (!rows.length) { root.textContent = showEmpty ? 'No documents have been shared with you yet.' : ''; return; }

  root.innerHTML = `
    <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:var(--rl);padding:20px;margin-bottom:24px;">
      <div style="font-size:13px;font-weight:700;color:var(--stone);text-transform:uppercase;letter-spacing:.05em;margin-bottom:14px;">Shared with you</div>
      ${rows.map(doc => `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 0;border-bottom:1px solid var(--bdr);">
          <div style="min-width:0;">
            <div style="font-size:13.5px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(doc.filename)}</div>
            <div style="font-size:11.5px;color:var(--stone);">${escapeHtml(doc.category || 'Document')}</div>
          </div>
          <button class="btn bg" style="font-size:12px;flex-shrink:0;" onclick="downloadMyTenancyDocument(${safeInteger(doc.id)}, ${escapeInlineHandlerValue(doc.filename)})">Download</button>
        </div>
      `).join('')}
    </div>`;
}

window.downloadMyTenancyDocument = async function(id, filename) {
  try {
    const res = await fetch('/api/my-tenancy/documents/' + id + '/file', {
      headers: { Authorization: `Bearer ${localStorage.getItem('omari_token')}` },
    });
    if (!res.ok) { alert('Unable to download this document.'); return; }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
  } catch (err) { console.error(err); alert('Unable to download — check your connection.'); }
};

// "My Activity" consolidation (moved out of the mobile nav menu and onto
// this dashboard, as its own cards): open Property Requests count and
// unread Messages count. Both fetch fresh rather than reusing some other
// page's cached state, since neither the Requests page nor the Messages
// page is necessarily ever opened in the same session before this one is.
async function loadDashboardActivityCounts() {
  const token = localStorage.getItem('omari_token');
  if (!token) return;

  const requestsEl = document.getElementById('user-dashboard-requests');
  if (requestsEl) {
    try {
      const res = await fetch('/api/requests', { headers: crmAuthHeaders() });
      // "—" rather than a 0 that would read as "none".
      if (!res.ok) throw new Error('Requests count failed (' + res.status + ')');
      const rows = await res.json();
      requestsEl.textContent = String(Array.isArray(rows) ? rows.length : 0);
    } catch {
      requestsEl.textContent = '—';
    }
  }

  const enquiriesEl = document.getElementById('user-dashboard-enquiries');
  if (enquiriesEl) {
    try {
      const res = await fetch('/api/enquiries/property', { headers: crmAuthHeaders() });
      if (!res.ok) throw new Error('Enquiries count failed (' + res.status + ')');
      const rows = await res.json();
      enquiriesEl.textContent = String(Array.isArray(rows) ? rows.length : 0);
    } catch {
      enquiriesEl.textContent = '—';
    }
  }

  const messagesEl = document.getElementById('user-dashboard-messages');
  const badgeEl = document.getElementById('user-dashboard-messages-badge');
  if (messagesEl) {
    const unread = await getUnreadMessageCount();
    messagesEl.textContent = String(unread);
    if (badgeEl) {
      if (unread > 0) { badgeEl.textContent = String(unread); badgeEl.style.display = ''; }
      else badgeEl.style.display = 'none';
    }
  }
}

function userDashboardListingCard(l) {
  const priceLabel = l.price_unit === 'KES' ? `KES ${Number(l.price).toLocaleString()}` : `${escapeHtml(l.price_unit || '')} ${Number(l.price).toLocaleString()}`;
  // Same type-aware routing as navGoProperties() -- land/stay are their own
  // pages, not a Properties-grid toggle.
  const nav = l.type === 'land' ? "SP('land')" : l.type === 'stay' ? "SP('stays')" : `SP('properties');setTgl('${l.type === 'rent' ? 'rent' : 'buy'}')`;
  // Real cover photo, the same way realPropCard() and the Recently Viewed
  // chips in app.js already do it: safeAssetUrl() rejects anything that isn't
  // an http(s) or site-relative URL before it reaches the src attribute, and
  // the house emoji stays as the fallback for a listing with no photo yet
  // (plenty of live listings still have cover_photo null).
  const cover = safeAssetUrl(l.cover_photo);
  return `
    <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;overflow:hidden;cursor:pointer;" onclick="${nav}">
      <div style="height:120px;background:var(--sur2);display:flex;align-items:center;justify-content:center;color:var(--stone);font-size:24px;overflow:hidden;">${cover ? `<img src="${cover}" alt="" loading="lazy" style="width:100%;height:100%;object-fit:cover;">` : '🏠'}</div>
      <div style="padding:12px 14px;">
        <div style="font-size:13px;font-weight:600;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(l.title)}</div>
        <div style="font-size:11.5px;color:var(--stone);margin:2px 0 6px;">📍 ${escapeHtml(l.area || l.town)}, ${escapeHtml(l.county)}</div>
        <div class="pp" style="font-size:13px;font-weight:700;color:var(--text);">${priceLabel}</div>
      </div>
    </div>`;
}

async function loadFeaturedListings() {
  const recRoot = document.getElementById('user-dashboard-recommendations');
  if (!recRoot) return;
  try {
    let res = await fetch('/api/listings?limit=4&featured=true');
    let data = await res.json();
    if (!data.data || !data.data.length) {
      res = await fetch('/api/listings?limit=4');
      data = await res.json();
    }
    recRoot.innerHTML = (data.data || []).map(userDashboardListingCard).join('')
      || '<div style="grid-column:1/-1;color:var(--stone);font-size:13px;padding:20px;text-align:center;">No listings available yet.</div>';
    if (typeof window.applyCurrencyToPrices === 'function') window.applyCurrencyToPrices();
  } catch (err) {
    console.error('Failed to load featured listings:', err);
    recRoot.innerHTML = '<div style="grid-column:1/-1;color:var(--stone);font-size:13px;padding:20px;text-align:center;">Unable to load listings — check your connection.</div>';
  }
}
