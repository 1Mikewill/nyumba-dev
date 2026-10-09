// ── Host Dashboard ───────────────────────────────────────────────────────
// First real slice of the host role (brainstormed, then planned, in this
// same session): a host is a hotel/corporate-stays operator -- formalizing
// what the app already informally called "a host" (any agent/landlord with
// a stay-type listing, see app.js's loadHostDashboard()/the Stays page's
// Host tab). Deliberately scoped to the ROOMS side only for this pass --
// corporate facilities/bookable services are an explicit, separate
// follow-up, not bundled in here.
//
// Reuses existing, already-tested infrastructure rather than building new
// backend: the multi-unit-type buildings feature (a hotel IS a building,
// a room type IS a unit type -- openAddBuildingModal()/openAddUnitTypeModal()
// in app.js work unchanged for a host) and the Stays extension's own
// GET /api/stays/ext/host-dashboard stats endpoint, already real and
// already tested, just never had its own dedicated page -- only a tab
// buried in the public Stays page. loadHostDashboard() in app.js already
// knows how to fill #hs-gross-month/#hs-net-month/#hs-bookings/#hs-occupancy;
// this page reuses those exact ids rather than duplicating that fetch.

import { escapeHtml } from '../rendering.js';

export function renderHostDashboardPage() {
  const root = document.getElementById('host-dashboard');
  if (!root || root.dataset.rendered === '1') return;
  root.dataset.rendered = '1';
  root.innerHTML = `
    <div class="sec">
      <div class="st" style="margin-bottom:4px;">Host <span>Dashboard</span></div>
      <div class="ssub" style="margin-bottom:24px;">Manage your rooms and room types across every property you operate</div>

      <div id="host-stats-row" style="display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-bottom:28px;">
        <div class="trend-card"><div class="trend-area">Gross — This Month</div><div class="trend-price" id="hs-gross-month">—</div></div>
        <div class="trend-card"><div class="trend-area">Net — This Month</div><div class="trend-price" id="hs-net-month">—</div></div>
        <div class="trend-card"><div class="trend-area">Bookings — This Month</div><div class="trend-price" id="hs-bookings">—</div></div>
        <div class="trend-card"><div class="trend-area">Occupancy</div><div class="trend-price" id="hs-occupancy">—</div></div>
      </div>

      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;flex-wrap:wrap;gap:10px;">
        <div style="font-family:'Playfair Display',serif;font-size:19px;font-weight:700;color:var(--dark);">My Properties</div>
        <button class="btn bg" style="background:var(--sur2);" onclick="openAddBuildingModal()">🏢 Add a Property</button>
      </div>
      <div id="host-props-full" style="margin-bottom:32px;"></div>

      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;flex-wrap:wrap;gap:10px;">
        <div style="font-family:'Playfair Display',serif;font-size:19px;font-weight:700;color:var(--dark);">Facilities</div>
        <button class="btn bg" style="background:var(--sur2);" onclick="openAddFacilityModal()">🤝 Add a Facility</button>
      </div>
      <div id="host-facilities-full"></div>
    </div>
  `;
}

// Fetches the host's own buildings + their room-type listings and renders
// them grouped -- same underlying data openAddBuildingModal()/
// openAddUnitTypeModal() write to, just read back here. Occupancy shown is
// the aggregate figure from the real stats endpoint (#hs-occupancy above),
// not a per-room-type figure -- unlike the Landlord Portal's tenant-based
// occupancy, a host's occupancy comes from bookings, which aren't tracked
// per unit-type listing yet, so showing a fabricated per-room "occupied"
// status here would be dishonest. Room types instead show their real price
// and review status, which is what's actually known per row today.
export async function loadAndRenderHostProperties() {
  const el = document.getElementById('host-props-full');
  if (!el) return;
  el.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try {
    const token = localStorage.getItem('omari_token');
    const [propsRes, listingsRes] = await Promise.all([
      fetch('/api/properties/mine', { headers: { Authorization: 'Bearer ' + token } }),
      fetch('/api/listings/mine', { headers: { Authorization: 'Bearer ' + token } }),
    ]);
    const buildings = propsRes.ok ? await propsRes.json() : [];
    const listings = listingsRes.ok ? await listingsRes.json() : [];

    if (!buildings.length) {
      el.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);font-size:13px;">No properties yet. Use "Add a Property" to list your first one.</div>';
      return;
    }

    el.innerHTML = buildings.map(function(b) {
      var units = listings.filter(function(l) { return l.property_id === b.id; });
      var bStatus = b.status === 'live' ? 'Active' : b.status === 'pending' ? 'Pending Review' : b.status;
      var addUnitOnclick = "openAddUnitTypeModal(" + b.id + ",'" + escapeHtml(b.title).replace(/'/g, "\\'") + "','"
        + escapeHtml(b.county || '') + "','" + escapeHtml(b.town || '') + "')";
      var unitRows = units.map(function(u) {
        var uStatus = u.status === 'live' ? 'Active' : u.status === 'pending' ? 'Pending Review' : u.status;
        return '<tr><td style="padding-left:24px;">' + escapeHtml(u.unit_type || u.title) + '</td>'
          + '<td>KES ' + Number(u.price).toLocaleString() + '/night</td>'
          + '<td><span class="ldp-pill ' + (u.status === 'live' ? 'high' : 'mid') + '"><span class="ldp-dot2"></span>' + uStatus + '</span></td>'
        + '</tr>';
      }).join('');
      return '<div style="background:var(--sur);border:1px solid var(--bdr);border-radius:var(--rl);margin-bottom:16px;overflow:hidden;">'
        + '<div style="padding:14px 18px;background:var(--sur2);display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">'
          + '<div><div style="font-weight:700;color:var(--dark);">🏨 ' + escapeHtml(b.title) + '</div>'
          + '<div style="font-size:12px;color:var(--stone);">📍 ' + escapeHtml((b.area || b.town || '') + ', ' + (b.county || '')) + '</div></div>'
          + '<div style="display:flex;align-items:center;gap:10px;">'
            + '<span class="ldp-pill ' + (b.status === 'live' ? 'high' : 'mid') + '"><span class="ldp-dot2"></span>' + bStatus + '</span>'
            + '<span class="ldp-card-act" onclick="' + addUnitOnclick + '">+ Add Room Type</span>'
          + '</div>'
        + '</div>'
        + (units.length
            ? '<table class="ldp-table"><tbody>' + unitRows + '</tbody></table>'
            : '<div style="padding:14px 18px;font-size:12.5px;color:var(--stone);">No room types yet.</div>')
      + '</div>';
    }).join('');
  } catch (err) {
    console.error('Failed to load host properties:', err);
    el.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Unable to load — check your connection</div>';
  }
}
window.loadAndRenderHostProperties = loadAndRenderHostProperties;

// Fetches the caller's own provider_services catalog (if they've registered
// one -- registering is optional and separate from having a host account,
// see openAddFacilityModal() in app.js) and renders every item regardless
// of review status, same "owner sees everything, public sees only live"
// split as loadAndRenderHostProperties() above.
export async function loadAndRenderHostFacilities() {
  const el = document.getElementById('host-facilities-full');
  if (!el) return;
  el.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try {
    const token = localStorage.getItem('omari_token');
    const res = await fetch('/api/services/market/providers/me', { headers: { Authorization: 'Bearer ' + token } });
    if (res.status === 404) {
      el.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);font-size:13px;">No facilities registered yet. Use "Add a Facility" to list your first one — a meeting room, event space, or other bookable extra.</div>';
      return;
    }
    if (!res.ok) { el.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Unable to load — check your connection</div>'; return; }
    const provider = await res.json();
    const items = provider.items || [];

    if (!items.length) {
      el.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);font-size:13px;">Registered as <b>' + escapeHtml(provider.name) + '</b> — no facilities added yet. Use "Add a Facility" to list your first one.</div>';
      return;
    }

    const rows = items.map(function(it) {
      const status = it.status === 'live' ? 'Active' : it.status === 'pending' ? 'Pending Review' : it.status;
      const rateLabel = 'KES ' + Number(it.price).toLocaleString() + '/' + it.rate_unit;
      return '<tr><td>' + escapeHtml(it.name) + (it.capacity ? ' <span style="color:var(--stone);font-size:11.5px;">(' + it.capacity + ' people)</span>' : '') + '</td>'
        + '<td>' + rateLabel + '</td>'
        + '<td><span class="ldp-pill ' + (it.status === 'live' ? 'high' : 'mid') + '"><span class="ldp-dot2"></span>' + status + '</span></td>'
      + '</tr>';
    }).join('');

    el.innerHTML = '<div style="background:var(--sur);border:1px solid var(--bdr);border-radius:var(--rl);overflow:hidden;">'
      + '<div style="padding:14px 18px;background:var(--sur2);font-weight:700;color:var(--dark);">🤝 ' + escapeHtml(provider.name) + '</div>'
      + '<table class="ldp-table"><tbody>' + rows + '</tbody></table>'
    + '</div>';
  } catch (err) {
    console.error('Failed to load host facilities:', err);
    el.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Unable to load — check your connection</div>';
  }
}
window.loadAndRenderHostFacilities = loadAndRenderHostFacilities;
