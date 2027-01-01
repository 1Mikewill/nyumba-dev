// Home Services public page — header/trust bar, the four service tabs
// (Book, Providers, My Bookings, Emergency), category chips, and the
// "how it works" strip. Extracted verbatim from index.html's static
// #services markup.
//
// Unlike stays, this renders once at BOOT (called from renderAll(), see
// app.js), not lazily on first visit: renderAll() unconditionally calls
// loadBookProviders() to populate #g-svc (the Book tab's default grid),
// and that call has always run at boot regardless of which page is
// active, so #g-svc must already exist by the time it fires. The
// Providers tab's own grid (#g-provs) stays genuinely lazy, loadProviders()
// only runs when the user actually clicks that tab (setSvcTab('providers')),
// which is unaffected by this extraction since it already worked that way.

import { skillsByCategory } from '../service-skills.js';
import { EMERGENCY_SURCHARGE_RATE } from '../../../shared/service-pricing.js';

// Providers tab's location filter -- matches sp.location exactly (GET
// /api/services/market/providers already supports this param; it just had
// no UI control anywhere). Kept as a plain list here rather than a shared
// module, same as every other county dropdown in this codebase (ab-county,
// adv-loc, su-agent-county) -- none of them share one either.
const COUNTY_NAMES = [
  'Baringo','Bomet','Bungoma','Busia','Elgeyo-Marakwet','Embu','Garissa','Homa Bay','Isiolo',
  'Kajiado','Kakamega','Kericho','Kiambu','Kilifi','Kirinyaga','Kisii','Kisumu','Kitui','Kwale',
  'Laikipia','Lamu','Machakos','Makueni','Mandera','Marsabit','Meru','Migori','Mombasa',
  "Murang'a",'Nairobi','Nakuru','Nandi','Narok','Nyamira','Nyandarua','Nyeri','Samburu','Siaya',
  'Taita-Taveta','Tana River','Tharaka-Nithi','Trans-Nzoia','Turkana','Uasin Gishu','Vihiga',
  'Wajir','West Pokot',
];

// Providers tab's skill dropdown, grouped into <optgroup>s -- this used to
// be a hand-typed flat list of the same 27 values service-skills.js now
// owns, which meant two independently-maintained copies that could already
// have drifted apart. Pure markup grouping: the <select>'s value/onchange
// behavior (filterProvidersBySkill) is unchanged.
function provSkillOptionsHtml() {
  return '<option value="">All skills</option>'
    + skillsByCategory().map(g => '<optgroup label="' + g.category + '">'
      + g.skills.map(s => `<option value="${s.value}">${s.label}</option>`).join('')
      + '</optgroup>').join('');
}

export function renderServicesPage() {
  const root = document.getElementById('services');
  if (!root) return;

  root.innerHTML = `
<div class="sec">

  <!-- Header -->
  <div style="display:flex;align-items:flex-start;justify-content:space-between;flex-wrap:wrap;gap:12px;margin-bottom:8px;">
    <div>
      <h1 class="st" id="services-title" style="margin-bottom:4px;">Home services and fundis in Kenya</h1>
      <div class="ssub">Vetted fundis, cleaners &amp; specialists - book via app or WhatsApp, pay via M-Pesa</div>
    </div>
    <button class="btn bgo" style="font-size:12px;" onclick="openJoinAsProvider()">Join as Provider →</button>
  </div>
  <button type="button" class="btn bgo near-open" onclick="openNearMe()">📍 Find a service provider near me</button>

  <!-- Trust bar -->
  <div style="display:flex;gap:16px;flex-wrap:wrap;margin-bottom:24px;">
    <div style="display:flex;align-items:center;gap:7px;font-size:12.5px;color:var(--stone);">
      <span style="color:var(--d-green,#2A9D8F);font-size:16px;">✓</span> Background-checked providers
    </div>
    <div style="display:flex;align-items:center;gap:7px;font-size:12.5px;color:var(--stone);">
      <span style="color:var(--d-green,#2A9D8F);font-size:16px;">✓</span> Fixed-range pricing upfront
    </div>
    <div style="display:flex;align-items:center;gap:7px;font-size:12.5px;color:var(--stone);">
      <span style="color:var(--d-green,#2A9D8F);font-size:16px;">✓</span> M-Pesa cashless payments
    </div>
    <div style="display:flex;align-items:center;gap:7px;font-size:12.5px;color:var(--stone);">
      <span style="color:var(--d-green,#2A9D8F);font-size:16px;">✓</span> Rated after every job
    </div>
  </div>

  <!-- Tabs -->
  <div class="hscroll-fade" style="display:flex;gap:4px;background:var(--sur2);border-radius:10px;padding:4px;margin-bottom:24px;overflow-x:auto;">
    <button class="svc-tab active" id="svtab-book" onclick="setSvcTab('book')" style="flex:0 0 auto;min-width:100px;padding:8px 14px;border:none;background:var(--sur);border-radius:7px;font-size:12.5px;font-weight:600;cursor:pointer;color:var(--text);white-space:nowrap;">🔍 Book a Service</button>
    <button class="svc-tab" id="svtab-providers" onclick="setSvcTab('providers')" style="flex:0 0 auto;min-width:100px;padding:8px 14px;border:none;background:transparent;border-radius:7px;font-size:12.5px;font-weight:600;cursor:pointer;color:var(--stone);white-space:nowrap;">👷 Providers</button>
    <button class="svc-tab" id="svtab-mybookings" onclick="setSvcTab('mybookings')" style="flex:0 0 auto;min-width:120px;padding:8px 14px;border:none;background:transparent;border-radius:7px;font-size:12.5px;font-weight:600;cursor:pointer;color:var(--stone);white-space:nowrap;">📋 My Bookings</button>
    <button class="svc-tab" id="svtab-emergency" onclick="setSvcTab('emergency')" style="flex:0 0 auto;min-width:110px;padding:8px 14px;border:none;background:transparent;border-radius:7px;font-size:12.5px;font-weight:600;cursor:pointer;color:var(--stone);white-space:nowrap;">🚨 Emergency</button>
  </div>

  <!-- BOOK TAB -->
  <div id="svc-panel-book">
    <div style="font-size:12px;font-weight:700;color:var(--stone);text-transform:uppercase;letter-spacing:.06em;margin-bottom:14px;">Service Categories</div>
    <div class="fb" id="svc-cat-chips" style="margin-bottom:10px;">
      <div class="fc on" onclick="selectSvcCategory(this,null)">All Services</div>
      ${skillsByCategory().map(g => `<div class="fc" onclick="selectSvcCategory(this,'${g.category}')">${g.skills[0].icon} ${g.category}</div>`).join('')}
    </div>
    <div class="fb" id="svc-skill-chips" style="margin-bottom:20px;display:none;"></div>
    <div class="sg" id="g-svc"></div>

    <!-- How it works -->
    <div style="margin-top:36px;background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:24px;">
      <div style="font-size:14px;font-weight:700;margin-bottom:18px;">How it works</div>
      <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:16px;">
        <div style="text-align:center;">
          <div style="font-size:28px;margin-bottom:8px;">📋</div>
          <div style="font-weight:600;font-size:12.5px;margin-bottom:4px;">1. Book</div>
          <div style="font-size:11.5px;color:var(--stone);">Submit request via app or WhatsApp</div>
        </div>
        <div style="text-align:center;">
          <div style="font-size:28px;margin-bottom:8px;">👷</div>
          <div style="font-weight:600;font-size:12.5px;margin-bottom:4px;">2. Matched</div>
          <div style="font-size:11.5px;color:var(--stone);">We assign the best nearby provider</div>
        </div>
        <div style="text-align:center;">
          <div style="font-size:28px;margin-bottom:8px;">🔧</div>
          <div style="font-weight:600;font-size:12.5px;margin-bottom:4px;">3. Job done</div>
          <div style="font-size:11.5px;color:var(--stone);">Provider arrives and completes the job</div>
        </div>
        <div style="text-align:center;">
          <div style="font-size:28px;margin-bottom:8px;">📱</div>
          <div style="font-weight:600;font-size:12.5px;margin-bottom:4px;">4. Pay &amp; Rate</div>
          <div style="font-size:11.5px;color:var(--stone);">Pay via M-Pesa, rate the provider</div>
        </div>
      </div>
    </div>
  </div>

  <!-- PROVIDERS TAB -->
  <div id="svc-panel-providers" style="display:none;">
    <div style="display:flex;gap:10px;margin-bottom:18px;flex-wrap:wrap;">
      <input class="fi" id="prov-search" placeholder="Search providers…" style="flex:1;min-width:180px;font-size:13px;" oninput="filterProviders(this.value)">
      <select class="fi" id="prov-skill-filter" style="font-size:13px;" onchange="filterProvidersBySkill(this.value)">
        ${provSkillOptionsHtml()}
      </select>
      <select class="fi" id="prov-location-filter" style="font-size:13px;" onchange="filterProvidersByLocation(this.value)">
        <option value="">Any Location</option>
        ${COUNTY_NAMES.map(c => `<option>${c}</option>`).join('')}
      </select>
      <label style="display:flex;align-items:center;gap:6px;font-size:12.5px;cursor:pointer;">
        <input type="checkbox" id="top-pro-only" onchange="filterTopPros(this.checked)"> Top Pro only
      </label>
    </div>
    <div class="near-bar" id="prov-near-bar" role="status" hidden></div>
    <div id="g-provs" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:16px;"></div>
  </div>

  <!-- MY BOOKINGS TAB -->
  <div id="svc-panel-mybookings" style="display:none;">
    <div id="my-svc-bookings">
      <div style="text-align:center;padding:48px 20px;">
        <div style="font-size:40px;margin-bottom:12px;">📋</div>
        <div style="font-size:15px;font-weight:600;margin-bottom:6px;">No bookings yet</div>
        <div style="font-size:13px;color:var(--stone);margin-bottom:18px;">Book a service to get started</div>
        <button class="btn bp" onclick="setSvcTab('book')">Browse Services</button>
      </div>
    </div>
  </div>

  <!-- EMERGENCY TAB -->
  <div id="svc-panel-emergency" style="display:none;">
    <div style="background:linear-gradient(135deg,var(--f-red,#E63946),#c1121f);color:#fff;border-radius:14px;padding:20px;margin-bottom:24px;">
      <div style="font-size:16px;font-weight:700;margin-bottom:4px;">🚨 Emergency Service</div>
      <div style="font-size:13px;opacity:.9;">Same-day or within 2 hours. ${Math.round(EMERGENCY_SURCHARGE_RATE * 100)}% extra applies. Available 24/7.</div>
    </div>
    <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:14px;margin-bottom:28px;">
      <button class="btn" style="background:var(--f-red,#E63946);color:#fff;border:none;padding:20px;border-radius:12px;font-size:14px;font-weight:700;cursor:pointer;flex-direction:column;align-items:center;gap:8px;" onclick="openEmergencyBooking('plumbing')">
        🔧<br><span style="font-size:12px;">Emergency Plumbing</span>
      </button>
      <button class="btn" style="background:var(--f-red,#E63946);color:#fff;border:none;padding:20px;border-radius:12px;font-size:14px;font-weight:700;cursor:pointer;flex-direction:column;align-items:center;gap:8px;" onclick="openEmergencyBooking('electrical')">
        ⚡<br><span style="font-size:12px;">Emergency Electrical</span>
      </button>
      <button class="btn" style="background:var(--f-red,#E63946);color:#fff;border:none;padding:20px;border-radius:12px;font-size:14px;font-weight:700;cursor:pointer;flex-direction:column;align-items:center;gap:8px;" onclick="openEmergencyBooking('security')">
        🔒<br><span style="font-size:12px;">Security Issue</span>
      </button>
      <button class="btn" style="background:var(--f-red,#E63946);color:#fff;border:none;padding:20px;border-radius:12px;font-size:14px;font-weight:700;cursor:pointer;flex-direction:column;align-items:center;gap:8px;" onclick="openEmergencyBooking('pest')">
        🐛<br><span style="font-size:12px;">Pest Emergency</span>
      </button>
    </div>
    <!-- Real staffed WhatsApp emergency line not set up yet -- removed the
         fake button (it pointed at an all-zeros placeholder number nobody
         owns) rather than leave a hotline that looks staffed but isn't.
         Tapping a
         category above now shows real available providers for that skill,
         pre-filtered and pre-flagged emergency, through the same request
         flow as a normal booking. -->
    <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:16px;">
      <div style="font-size:13px;font-weight:600;margin-bottom:6px;">📱 Fastest way to get help</div>
      <div style="font-size:12.5px;color:var(--stone);">Tap a category above to see real available providers now. For a life-threatening emergency, contact the relevant Kenyan emergency services directly.</div>
    </div>
  </div>

</div>
`;
}
