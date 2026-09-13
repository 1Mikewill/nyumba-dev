// OMARI Stays public page — header/commission banner, the five stays-tab
// panels (Browse, Monthly, Destinations, Corporate, Host), and every host
// tool (dynamic pricing, KRA tax report, direct booking link, verification
// tiers). Extracted verbatim from index.html's static #stays markup.
//
// Unlike home, stays is not the default active page, it's rendered lazily
// on first visit (SP()'s 'stays' hook in app.js calls this before its
// existing loadListingsGrid('g-stays', ...) timeout so #g-stays exists in
// time). Because the tab panels hold real interactive state (setStaysTab,
// filterStays, filterMediumStays, the dynamic-pricing/KRA-report results),
// this only renders once per page load and does nothing on repeat visits,
// same dataset.rendered guard already used by the admin/agent/provider
// dashboard pages, so navigating away and back doesn't wipe whatever tab
// or filter the user had selected.

export function renderStaysPage() {
  const root = document.getElementById('stays');
  if (!root) return;
  if (root.dataset.rendered === '1') return;

  root.innerHTML = `
<div class="sec">

  <!-- Header -->
  <div style="display:flex;align-items:flex-start;justify-content:space-between;flex-wrap:wrap;gap:12px;margin-bottom:8px;">
    <div>
      <div class="st" style="margin-bottom:4px;">OMARI <span>Stays</span></div>
      <div class="ssub">Kenya's local short-stay platform - lower fees, M-Pesa native, KRA compliant</div>
    </div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;">
      <button class="btn bg" style="font-size:12px;" onclick="SP('stays');setStaysTab('host')">🏠 List Your Property</button>
      <button class="btn bgo" style="font-size:12px;" onclick="SP('stays');setStaysTab('corporate')">🏢 Corporate Booking</button>
    </div>
  </div>

  <!-- Commission banner -->
  <div style="background:linear-gradient(135deg,#1B4332,#2A9D8F);color:#fff;border-radius:14px;padding:16px 20px;margin-bottom:24px;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;">
    <div>
      <div style="font-weight:700;font-size:15px;margin-bottom:3px;">Save up to KES 180,000/year vs Airbnb</div>
      <div style="font-size:12.5px;opacity:.85;">8–10% commission · Instant M-Pesa payouts · KRA-ready tax reports</div>
    </div>
    <div style="display:flex;gap:20px;flex-wrap:wrap;">
      <div style="text-align:center;"><div style="font-size:22px;font-weight:700;">8%</div><div style="font-size:10px;opacity:.8;text-transform:uppercase;">Commission</div></div>
      <div style="text-align:center;"><div style="font-size:22px;font-weight:700;">24h</div><div style="font-size:10px;opacity:.8;text-transform:uppercase;">M-Pesa Payout</div></div>
      <div style="text-align:center;"><div style="font-size:22px;font-weight:700;">KES</div><div style="font-size:10px;opacity:.8;text-transform:uppercase;">Native Currency</div></div>
    </div>
  </div>

  <!-- Tabs -->
  <div class="hscroll-fade stays-tab-row" style="display:flex;gap:4px;background:var(--sur2);border-radius:10px;padding:4px;margin-bottom:24px;overflow-x:auto;">
    <button class="stays-tab active" id="stab-browse" onclick="setStaysTab('browse')" style="flex:0 0 auto;min-width:90px;padding:8px 14px;border:none;background:var(--sur);border-radius:7px;font-size:12.5px;font-weight:600;cursor:pointer;color:var(--dark);transition:all .2s;white-space:nowrap;">🔍 Browse Stays</button>
    <button class="stays-tab" id="stab-medium" onclick="setStaysTab('medium')" style="flex:0 0 auto;min-width:110px;padding:8px 14px;border:none;background:transparent;border-radius:7px;font-size:12.5px;font-weight:600;cursor:pointer;color:var(--stone);transition:all .2s;white-space:nowrap;">📅 Monthly Stays</button>
    <button class="stays-tab" id="stab-destinations" onclick="setStaysTab('destinations')" style="flex:0 0 auto;min-width:120px;padding:8px 14px;border:none;background:transparent;border-radius:7px;font-size:12.5px;font-weight:600;cursor:pointer;color:var(--stone);transition:all .2s;white-space:nowrap;">🗺️ Destinations</button>
    <button class="stays-tab" id="stab-corporate" onclick="setStaysTab('corporate')" style="flex:0 0 auto;min-width:110px;padding:8px 14px;border:none;background:transparent;border-radius:7px;font-size:12.5px;font-weight:600;cursor:pointer;color:var(--stone);transition:all .2s;white-space:nowrap;">🏢 Corporate</button>
    <button class="stays-tab" id="stab-host" onclick="setStaysTab('host')" style="flex:0 0 auto;min-width:90px;padding:8px 14px;border:none;background:transparent;border-radius:7px;font-size:12.5px;font-weight:600;cursor:pointer;color:var(--stone);transition:all .2s;white-space:nowrap;">🏠 Host</button>
  </div>

  <!-- BROWSE TAB -->
  <div id="stays-panel-browse">
    <div class="fb" style="margin-bottom:20px;">
      <div class="fc on" onclick="filterStays(this,'all')">All Stays</div>
      <div class="fc" onclick="filterStays(this,'beachfront')">🏖 Beachfront</div>
      <div class="fc" onclick="filterStays(this,'safari')">🦁 Safari</div>
      <div class="fc" onclick="filterStays(this,'mountain')">⛰ Mountain</div>
      <div class="fc" onclick="filterStays(this,'city')">🏙 City</div>
      <div class="fc" onclick="filterStays(this,'lake')">🌊 Lakeside</div>
      <div class="fc" onclick="filterStays(this,'budget')">💚 Under 10K/night</div>
    </div>
    <div class="pg" id="g-stays"></div>
  </div>

  <!-- MONTHLY STAYS TAB -->
  <div id="stays-panel-medium" style="display:none;">
    <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:20px;margin-bottom:24px;">
      <div style="font-size:15px;font-weight:700;color:var(--dark);margin-bottom:6px;">📅 7–90 Day Stays - Fully Furnished, Bills Included</div>
      <div style="font-size:13px;color:var(--stone);line-height:1.6;">Perfect for digital nomads, expats, NGO/embassy staff, and diaspora Kenyans visiting for extended periods. No cleaning fees on monthly bookings. Airbnb handles 30-day stays awkwardly - we built this for you.</div>
    </div>
    <!-- Guest type filter -->
    <div class="fb" style="margin-bottom:20px;">
      <div class="fc on" onclick="filterMediumStays(this,'all')">All Guests</div>
      <div class="fc" onclick="filterMediumStays(this,'digital_nomad')">💻 Digital Nomad</div>
      <div class="fc" onclick="filterMediumStays(this,'corporate')">💼 Corporate</div>
      <div class="fc" onclick="filterMediumStays(this,'diaspora')">✈️ Diaspora</div>
      <div class="fc" onclick="filterMediumStays(this,'ngo_embassy')">🌍 NGO / Embassy</div>
    </div>
    <div id="g-medium-stays" class="pg"></div>
    <!-- Features callout -->
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:14px;margin-top:32px;">
      <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:18px;text-align:center;">
        <div style="font-size:28px;margin-bottom:8px;">📶</div>
        <div style="font-weight:700;font-size:13px;margin-bottom:4px;">WiFi Tested</div>
        <div style="font-size:12px;color:var(--stone);">Min 20Mbps verified for remote work</div>
      </div>
      <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:18px;text-align:center;">
        <div style="font-size:28px;margin-bottom:8px;">🧾</div>
        <div style="font-weight:700;font-size:13px;margin-bottom:4px;">KRA Invoices</div>
        <div style="font-size:12px;color:var(--stone);">VAT-compliant receipts for corporate tax</div>
      </div>
      <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:18px;text-align:center;">
        <div style="font-size:28px;margin-bottom:8px;">📱</div>
        <div style="font-weight:700;font-size:13px;margin-bottom:4px;">M-Pesa Native</div>
        <div style="font-size:12px;color:var(--stone);">STK push - book in 30 seconds</div>
      </div>
    </div>
  </div>

  <!-- DESTINATIONS TAB -->
  <div id="stays-panel-destinations" style="display:none;">
    <div style="font-size:13px;color:var(--stone);margin-bottom:20px;line-height:1.6;">Curated weekend getaways and extended escapes from Nairobi - coastal, upcountry, and lakeside. All destinations have verified listings with M-Pesa booking.</div>
    <div id="g-destinations" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:16px;"></div>
  </div>

  <!-- CORPORATE TAB -->
  <div id="stays-panel-corporate" style="display:none;">
    <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:24px;margin-bottom:24px;">
      <div style="font-size:16px;font-weight:700;margin-bottom:6px;">🏢 OMARI Corporate Portal</div>
      <div style="font-size:13px;color:var(--stone);line-height:1.7;margin-bottom:18px;">
        One portal for all your company's accommodation needs. Book for employees, get a single monthly invoice with <strong>KRA-compliant VAT receipts</strong> - formatted for Kenyan corporate tax compliance. Airbnb receipts won't cut it for KRA; ours do.
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:20px;">
        <div style="background:var(--sur2);border-radius:10px;padding:14px;">
          <div style="font-size:20px;margin-bottom:6px;">📋</div>
          <div style="font-weight:600;font-size:13px;margin-bottom:3px;">Single Invoice</div>
          <div style="font-size:12px;color:var(--stone);">All stays billed on one monthly invoice</div>
        </div>
        <div style="background:var(--sur2);border-radius:10px;padding:14px;">
          <div style="font-size:20px;margin-bottom:6px;">💰</div>
          <div style="font-weight:600;font-size:13px;margin-bottom:3px;">Volume Discounts</div>
          <div style="font-size:12px;color:var(--stone);">5% off 5+ nights, 10% off 10+ nights/month</div>
        </div>
        <div style="background:var(--sur2);border-radius:10px;padding:14px;">
          <div style="font-size:20px;margin-bottom:6px;">🏅</div>
          <div style="font-weight:600;font-size:13px;margin-bottom:3px;">Verified Properties</div>
          <div style="font-size:12px;color:var(--stone);">Only inspected, quality-assured stays</div>
        </div>
        <div style="background:var(--sur2);border-radius:10px;padding:14px;">
          <div style="font-size:20px;margin-bottom:6px;">🧾</div>
          <div style="font-weight:600;font-size:13px;margin-bottom:3px;">KRA VAT Receipts</div>
          <div style="font-size:12px;color:var(--stone);">Auto-generated, PIN-verified receipts</div>
        </div>
      </div>
      <div style="font-size:12px;color:var(--stone);margin-bottom:14px;">Target clients: UN agencies (Gigiri), NGOs, embassies, hospitals, universities. KES 5,000/month or free with minimum booking volume.</div>
      <button class="btn bp" style="width:100%;justify-content:center;" onclick="openCorporateSignup()">Register Corporate Account →</button>
    </div>
    <div style="font-size:12px;font-weight:700;color:var(--stone);text-transform:uppercase;letter-spacing:.06em;margin-bottom:14px;">Featured Corporate-Grade Stays</div>
    <div id="g-corporate-stays" class="pg"></div>
  </div>

  <!-- HOST TAB -->
  <div id="stays-panel-host" style="display:none;">
    <!-- Host stats (dynamic) -->
    <div id="host-stats-row" style="display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-bottom:24px;">
      <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:16px;text-align:center;">
        <div style="font-size:22px;font-weight:700;font-family:'Playfair Display',serif;color:var(--dark);" id="hs-gross-month">—</div>
        <div style="font-size:11px;color:var(--stone);margin-top:3px;">Gross This Month</div>
      </div>
      <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:16px;text-align:center;">
        <div style="font-size:22px;font-weight:700;font-family:'Playfair Display',serif;color:var(--dark);" id="hs-net-month">—</div>
        <div style="font-size:11px;color:var(--stone);margin-top:3px;">Net After Commission</div>
      </div>
      <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:16px;text-align:center;">
        <div style="font-size:22px;font-weight:700;font-family:'Playfair Display',serif;color:var(--dark);" id="hs-bookings">—</div>
        <div style="font-size:11px;color:var(--stone);margin-top:3px;">Bookings This Month</div>
      </div>
      <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:16px;text-align:center;">
        <div style="font-size:22px;font-weight:700;font-family:'Playfair Display',serif;color:var(--dark);" id="hs-occupancy">—</div>
        <div style="font-size:11px;color:var(--stone);margin-top:3px;">Occupancy Rate</div>
      </div>
    </div>

    <div style="display:grid;grid-template-columns:1.5fr 1fr;gap:20px;align-items:start;">
      <div>
        <!-- Dynamic pricing tool -->
        <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:20px;margin-bottom:16px;">
          <div style="font-weight:700;font-size:14px;margin-bottom:4px;">💹 Dynamic Pricing Suggestions</div>
          <div style="font-size:12.5px;color:var(--stone);margin-bottom:14px;">See how your rate compares to comparable properties nearby</div>
          <div style="display:flex;gap:8px;margin-bottom:12px;">
            <input class="fi" id="dp-listing-id" placeholder="Enter listing ID" style="flex:1;font-size:12.5px;">
            <button class="btn bg" style="font-size:12.5px;" onclick="fetchPricingSuggestion()">Check →</button>
          </div>
          <div id="dp-result" style="display:none;">
            <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:12px;">
              <div style="background:var(--sur2);border-radius:8px;padding:10px;text-align:center;">
                <div style="font-size:11px;color:var(--stone);margin-bottom:3px;">YOUR RATE</div>
                <div style="font-weight:700;color:var(--dark);" id="dp-your-rate">—</div>
              </div>
              <div style="background:var(--sur2);border-radius:8px;padding:10px;text-align:center;">
                <div style="font-size:11px;color:var(--stone);margin-bottom:3px;">MARKET AVG</div>
                <div style="font-weight:700;color:var(--dark);" id="dp-market-avg">—</div>
              </div>
              <div style="background:#E8F5E9;border-radius:8px;padding:10px;text-align:center;">
                <div style="font-size:11px;color:#1B4332;margin-bottom:3px;">SUGGESTED</div>
                <div style="font-weight:700;color:#1B4332;" id="dp-suggested">—</div>
              </div>
            </div>
            <div id="dp-insight" style="font-size:12.5px;color:var(--stone);"></div>
          </div>
        </div>

        <!-- Verification badges -->
        <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:20px;margin-bottom:16px;">
          <div style="font-weight:700;font-size:14px;margin-bottom:12px;">🏅 Property Verification Tiers</div>
          <div style="display:flex;flex-direction:column;gap:10px;">
            <div style="display:flex;align-items:center;gap:12px;padding:10px;background:var(--sur2);border-radius:8px;">
              <div style="font-size:18px;">🔵</div>
              <div>
                <div style="font-weight:600;font-size:13px;">OMARI Listed</div>
                <div style="font-size:11.5px;color:var(--stone);">Basic listing - no inspection required</div>
              </div>
            </div>
            <div style="display:flex;align-items:center;gap:12px;padding:10px;background:#FFF3CD;border-radius:8px;">
              <div style="font-size:18px;">🟡</div>
              <div>
                <div style="font-weight:600;font-size:13px;">OMARI Verified</div>
                <div style="font-size:11.5px;color:var(--stone);">Physical inspection - WiFi test, appliances, security check</div>
              </div>
            </div>
            <div style="display:flex;align-items:center;gap:12px;padding:10px;background:#E8F5E9;border-radius:8px;">
              <div style="font-size:18px;">🟢</div>
              <div>
                <div style="font-weight:600;font-size:13px;">OMARI Select</div>
                <div style="font-size:11.5px;color:var(--stone);">Top 10% rated - featured placement, premium search ranking</div>
              </div>
            </div>
          </div>
          <button class="btn bg" style="width:100%;justify-content:center;margin-top:14px;font-size:12.5px;" onclick="T('Verification request submitted! Our team will contact you within 48 hours.')">Request Property Inspection →</button>
        </div>
      </div>
      <div>
        <!-- KRA Tax Report -->
        <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:20px;margin-bottom:16px;">
          <div style="font-weight:700;font-size:14px;margin-bottom:4px;">🧾 KRA Tax Report</div>
          <div style="font-size:12.5px;color:var(--stone);margin-bottom:14px;">One-click annual rental income export, formatted for KRA self-assessment. VAT threshold alerts included.</div>
          <div style="display:flex;gap:8px;margin-bottom:12px;">
            <select class="fi" id="kra-year" style="flex:1;font-size:12.5px;">
              <option value="2025">2025</option>
              <option value="2024">2024</option>
            </select>
            <button class="btn bg" style="font-size:12.5px;" onclick="generateKRAReport()">Generate →</button>
          </div>
          <div id="kra-report-result" style="display:none;font-size:12.5px;line-height:1.7;"></div>
        </div>

        <!-- Direct booking link -->
        <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:20px;margin-bottom:16px;">
          <div style="font-weight:700;font-size:14px;margin-bottom:4px;">🔗 Your Direct Booking Link</div>
          <div style="font-size:12.5px;color:var(--stone);margin-bottom:12px;">Share on WhatsApp, Instagram, with repeat guests - pay only <strong>3% commission</strong> (vs 8–10% standard).</div>
          <div style="background:var(--sur2);border-radius:8px;padding:10px 14px;font-size:12px;font-family:monospace;color:var(--dark);margin-bottom:10px;word-break:break-all;" id="direct-link-display">omari.co.ke/stay/your-property</div>
          <div style="display:flex;gap:7px;">
            <button class="btn bg" style="flex:1;justify-content:center;font-size:11.5px;" onclick="copyDirectLink()">📋 Copy Link</button>
            <button class="btn bg" style="flex:1;justify-content:center;font-size:11.5px;" onclick="shareDirectLinkWA()">📱 WhatsApp</button>
          </div>
        </div>

        <!-- List property on stays -->
        <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:20px;">
          <div style="font-weight:700;font-size:14px;margin-bottom:4px;">+ List on OMARI Stays</div>
          <div style="font-size:12.5px;color:var(--stone);margin-bottom:14px;">Already have a listing? Enable it for short or medium-term stays in one click.</div>
          <button class="btn bp" style="width:100%;justify-content:center;font-size:13px;" onclick="openListOnStays()">Configure Stay Listing →</button>
        </div>
      </div>
    </div>
  </div>

</div>
`;

  root.dataset.rendered = '1';
}
