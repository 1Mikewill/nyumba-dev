import { escapeHtml } from '../rendering.js';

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
          <div class="ssub">Your buyer hub for saved properties, market alerts, and fast property matching.</div>
        </div>
        <div style="display:flex;gap:9px;flex-wrap:wrap;">
          <button class="btn bp" style="font-size:12.5px;" onclick="SP('properties');setTgl('buy')">Browse Properties</button>
          <button class="btn bg" style="font-size:12.5px;" onclick="SP('alerts')">Manage Alerts</button>
          <button class="btn bgo" style="font-size:12.5px;" onclick="SP('wishlist')">Saved Properties</button>
        </div>
      </div>

      <div style="display:grid;grid-template-columns:repeat(2,minmax(160px,1fr));gap:14px;margin-bottom:24px;max-width:400px;">
        <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:18px;text-align:center;">
          <div style="font-size:11px;color:var(--stone);text-transform:uppercase;letter-spacing:.08em;margin-bottom:10px;">Saved Properties</div>
          <div style="font-size:28px;font-weight:700;color:var(--dark);" id="user-dashboard-saved">${typeof window.getSavedListingsCount === 'function' ? window.getSavedListingsCount() : 0}</div>
        </div>
        <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:18px;text-align:center;">
          <div style="font-size:11px;color:var(--stone);text-transform:uppercase;letter-spacing:.08em;margin-bottom:10px;">Recently Viewed</div>
          <div style="font-size:28px;font-weight:700;color:#2A9D8F;" id="user-dashboard-rv-count">${typeof window.getRecentlyViewedCount === 'function' ? window.getRecentlyViewedCount() : 0}</div>
        </div>
      </div>

      <div style="display:grid;grid-template-columns:1.4fr 0.9fr;gap:20px;">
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
            <div class="st" style="font-size:18px;margin-bottom:10px;">Recently Viewed</div>
            <div id="rv-section">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
                <div style="font-size:12px;font-weight:700;color:var(--stone);text-transform:uppercase;letter-spacing:.08em;">History</div>
                <button class="btn bg" style="font-size:12px;" onclick="clearRecentlyViewed()">Clear</button>
              </div>
              <div class="rv-strip" id="rv-strip"></div>
            </div>
          </div>
          <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:20px;">
            <div class="st" style="font-size:18px;margin-bottom:12px;">Quick Start</div>
            <button class="btn bg" style="width:100%;justify-content:center;margin-bottom:10px;" onclick="SP('alerts')">Create Price Alert</button>
            <button class="btn bg" style="width:100%;justify-content:center;margin-bottom:10px;" onclick="SP('map-search')">Search by Map</button>
            <button class="btn bg" style="width:100%;justify-content:center;" onclick="OM2('m-mortg');calcMortg()">Open Mortgage Calc</button>
          </div>
        </div>
      </div>
    </div>
  `;

  if (typeof updateDashboardLabels === 'function') updateDashboardLabels();
  if (typeof updateAccSaved === 'function') updateAccSaved();
  if (typeof renderRecentlyViewed === 'function') renderRecentlyViewed();

  loadFeaturedListings();
}

function userDashboardListingCard(l) {
  const priceLabel = l.price_unit === 'KES' ? `KES ${Number(l.price).toLocaleString()}` : `${escapeHtml(l.price_unit || '')} ${Number(l.price).toLocaleString()}`;
  // Same type-aware routing as navGoProperties() -- land/stay are their own
  // pages, not a Properties-grid toggle.
  const nav = l.type === 'land' ? "SP('land')" : l.type === 'stay' ? "SP('stays')" : `SP('properties');setTgl('${l.type === 'rent' ? 'rent' : 'buy'}')`;
  return `
    <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;overflow:hidden;cursor:pointer;" onclick="${nav}">
      <div style="height:120px;background:var(--sur2);display:flex;align-items:center;justify-content:center;color:var(--stone);font-size:24px;">🏠</div>
      <div style="padding:12px 14px;">
        <div style="font-size:13px;font-weight:600;color:var(--dark);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(l.title)}</div>
        <div style="font-size:11.5px;color:var(--stone);margin:2px 0 6px;">📍 ${escapeHtml(l.area || l.town)}, ${escapeHtml(l.county)}</div>
        <div class="pp" style="font-size:13px;font-weight:700;color:var(--dark);">${priceLabel}</div>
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
