// Public homepage — hero, category grid, trust strip, home services teaser,
// featured/stays/agents strips (populated separately by renderAll()'s
// loadListingsGrid/renderHomeAgents calls into #g-home/#g-home-stays/
// #g-home-agents below), market snapshot, blog preview, diaspora banner,
// extra-features fan, and closing CTA. Extracted verbatim from index.html's
// static #home markup so home follows the same shape as every dashboard
// page: an empty shell in index.html, populated by its own render function.
//
// Must run before the #g-home/#g-home-stays/#g-home-agents grids are
// populated (renderAll() calls this first, see app.js) since those grid
// containers only exist once this has injected the markup below.

export function renderHomePage() {
  const root = document.getElementById('home');
  if (!root) return;

  root.innerHTML = `
  <div class="hero">
    <div class="hbg">KE</div>
    <div class="hi">
      <div class="htag">🇰🇪 Kenya's Premier Real Estate Platform</div>
      <h1>Find your <em>perfect</em><br>home in Kenya</h1>
      <p class="hsub">From Nairobi's vibrant estates to Mombasa's coastal villas - buy, rent, stay or invest across Kenya with confidence.</p>
      <div class="hbtns">
        <button class="btn bgo" onclick="SP('properties');setTgl('buy')">Browse Properties →</button>
        <button class="btn hg" onclick="SP('stays')">BnB & Stays</button>
        <button class="btn hg" onclick="SP('agents')">Find an Agent</button>
        <button class="btn bgo" onclick="openDashboardForUser()">My Dashboard</button>
      </div>
      <div class="hsc">
        <div class="hstabs">
          <div class="hstab on" onclick="heroSetMode(this,'buy')">🏠 Buy</div>
          <div class="hstab" onclick="heroSetMode(this,'rent')">🔑 Rent</div>
          <div class="hstab" onclick="heroSetMode(this,'stays')">🌴 Stays</div>
          <div class="hstab" onclick="heroSetMode(this,'land')">📐 Land</div>
        </div>
        <div class="sbar">
          <svg width="15" height="15" fill="none" stroke="#8A8070" stroke-width="2" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg>
          <input type="text" placeholder="Search by location, property type…" id="hs">
          <div class="sdv"></div>
          <select class="ssel"><option>All Types</option><option>Apartment</option><option>Villa</option><option>Land</option><option>Townhouse</option></select>
          <div class="sdv"></div>
          <select class="ssel" id="hs-price"><option>Any Price</option><option>Under 5M</option><option>5M–20M</option><option>20M–50M</option><option>50M+</option></select>
          <button class="btn bp" style="white-space:nowrap;font-size:12.5px;" onclick="doSearch()">Search</button>
        </div>
      </div>
      <div class="hsts">
        <div><div class="hsv" data-platform-stat="listings_total">—</div><div class="hsl">Properties Listed</div></div>
        <div><div class="hsv">Verified</div><div class="hsl">Agents</div></div>
        <div><div class="hsv" data-platform-stat="counties_covered">—</div><div class="hsl">Counties Covered</div></div>
        <div><div class="hsv">M-Pesa</div><div class="hsl">Payments Accepted</div></div>
      </div>
    </div>
  </div>
  <div class="sec">
    <div class="shdr"><div><div class="st">Browse by <span>category</span></div><div class="ssub">Everything you need in one platform</div></div></div>
    <div class="cg">
      <div class="cc" onclick="SP('properties');setTgl('buy')"><div class="ci">🏠</div><div class="cn">Buy Property</div><div class="cct"><span data-platform-stat="buy">—</span> listings</div></div>
      <div class="cc" onclick="SP('properties');setTgl('rent')"><div class="ci">🔑</div><div class="cn">Rent Property</div><div class="cct"><span data-platform-stat="rent">—</span> listings</div></div>
      <div class="cc" onclick="SP('stays')"><div class="ci">🌴</div><div class="cn">BnB &amp; Stays</div><div class="cct"><span data-platform-stat="stay">—</span> listings</div></div>
      <div class="cc" onclick="SP('land')"><div class="ci">📐</div><div class="cn">Land &amp; Plots</div><div class="cct"><span data-platform-stat="land">—</span> listings</div></div>
      <div class="cc" onclick="SP('map-search')"><div class="ci">🗺️</div><div class="cn">Map Search</div><div class="cct">Search by location</div></div>
      <div class="cc" onclick="SP('alerts')"><div class="ci">🔔</div><div class="cn">Property Alerts</div><div class="cct">Get notified first</div></div>
      <div class="cc" onclick="SP('market')"><div class="ci">📊</div><div class="cn">Market Trends</div><div class="cct">Q1 2026 index</div></div>
      <div class="cc" onclick="SP('list-property')"><div class="ci">➕</div><div class="cn">List a Property</div><div class="cct">From KES 3,500/mo</div></div>
      <div class="cc" onclick="openBlogArticle('b6')"><div class="ci">📰</div><div class="cn">Real Estate Blog</div><div class="cct">Guides &amp; market news</div></div>
      <div class="cc" onclick="openAIChat()"><div class="ci">🤖</div><div class="cn">AI Property Assistant</div><div class="cct">Ask a question, get matched</div></div>
    </div>

    <!-- TRUST STRIP -->
    <div style="background:var(--sur);border-radius:var(--rl);padding:22px 28px;border:1px solid var(--bdr);margin-bottom:48px;display:flex;gap:32px;align-items:center;flex-wrap:wrap;">
      <div style="display:flex;align-items:center;gap:10px;flex:1;min-width:160px;">
        <div style="font-size:26px;">✅</div>
        <div><div style="font-weight:600;font-size:13.5px;color:var(--dark);">Verified Listings</div><div style="font-size:12px;color:var(--stone);">Title deed checked</div></div>
      </div>
      <div style="display:flex;align-items:center;gap:10px;flex:1;min-width:160px;">
        <div style="font-size:26px;">📱</div>
        <div><div style="font-weight:600;font-size:13.5px;color:var(--dark);">M-Pesa Payments</div><div style="font-size:12px;color:var(--stone);">Secure &amp; instant</div></div>
      </div>
      <div style="display:flex;align-items:center;gap:10px;flex:1;min-width:160px;">
        <div style="font-size:26px;">👤</div>
        <div><div style="font-weight:600;font-size:13.5px;color:var(--dark);">Verified Agents</div><div style="font-size:12px;color:var(--stone);">Licensed &amp; rated</div></div>
      </div>
      <div style="display:flex;align-items:center;gap:10px;flex:1;min-width:160px;">
        <div style="font-size:26px;">🔔</div>
        <div><div style="font-weight:600;font-size:13.5px;color:var(--dark);">Instant Alerts</div><div style="font-size:12px;color:var(--stone);">SMS, Email, WhatsApp</div></div>
      </div>
      <div style="display:flex;align-items:center;gap:10px;flex:1;min-width:160px;">
        <div style="font-size:26px;">🌍</div>
        <div><div style="font-weight:600;font-size:13.5px;color:var(--dark);">Diaspora Friendly</div><div style="font-size:12px;color:var(--stone);">USD/GBP pricing</div></div>
      </div>
    </div>

    <div class="shdr" style="margin-top:38px; margin-bottom:16px;"><div><div class="st">Our <span>Home Services</span></div><div class="ssub">Trusted service providers for every property need.</div></div><button class="btn bg" onclick="SP('services')">Browse services →</button></div>
    <div class="cg">
      <div class="cc" onclick="SP('services')"><div class="ci">🚰</div><div class="cn">Plumbing</div><div class="cct">Repairs, installs, leak fixes</div></div>
      <div class="cc" onclick="SP('services')"><div class="ci">💡</div><div class="cn">Electrical</div><div class="cct">Wiring, light installs and safety checks</div></div>
      <div class="cc" onclick="SP('services')"><div class="ci">🧹</div><div class="cn">Cleaning</div><div class="cct">Move-in/out, deep and regular cleans</div></div>
      <div class="cc" onclick="SP('services')"><div class="ci">🌿</div><div class="cn">Landscaping</div><div class="cct">Gardens, gates and outdoor maintenance</div></div>
    </div>

    <!-- Recently Viewed strip (populated by JS) -->
    <div id="rv-section" class="rv-section" style="display:none;margin-bottom:32px;">
      <div class="shdr" style="margin-bottom:14px;"><div><div class="st" style="font-size:22px;">Recently <span>Viewed</span></div></div><button class="btn bg" style="font-size:12px;" onclick="clearRecentlyViewed()">Clear</button></div>
      <div class="rv-strip" id="rv-strip"></div>
    </div>
    <div class="shdr"><div><div class="st">Featured <span>listings</span></div><div class="ssub">Handpicked properties this week</div></div><button class="btn bg" onclick="SP('properties');setTgl('buy')">View all →</button></div>
    <div class="pg" id="g-home"></div>
    <div class="shdr" style="margin-top:48px;"><div><div class="st">BnB &amp; <span>Stays</span></div><div class="ssub">Short-term rentals - book by the night</div></div><button class="btn bg" onclick="SP('stays')">View all →</button></div>
    <div class="pg" id="g-home-stays"></div>
    <div class="shdr" style="margin-top:48px;"><div><div class="st">Top <span>Agents</span></div><div class="ssub">Verified professionals across Kenya</div></div><button class="btn bg" onclick="SP('agents')">All agents →</button></div>
    <div class="agd" id="g-home-agents"></div>

    <!-- MARKET SNAPSHOT on home -->
    <div class="shdr" style="margin-top:48px;"><div><div class="st">Market <span>Snapshot</span></div><div class="ssub">Q1 2026 - Kenya property price trends</div></div><button class="btn bg" onclick="SP('market')">Full report →</button></div>
    <div class="trend-grid">
      <div class="trend-card" style="cursor:pointer;" onclick="SP('market')"><div class="trend-area">Karen, Nairobi</div><div class="trend-price">KES 178K/m²</div><div class="trend-chg tup">↑ 6.2% YoY</div><div class="trend-type">Residential · High demand</div></div>
      <div class="trend-card" style="cursor:pointer;" onclick="SP('market')"><div class="trend-area">Westlands, Nairobi</div><div class="trend-price">KES 208K/m²</div><div class="trend-chg tdn">↓ 2.4% YoY</div><div class="trend-type">Apartment · Supply correction</div></div>
      <div class="trend-card" style="cursor:pointer;" onclick="SP('market')"><div class="trend-area">Ruiru / Thika Rd</div><div class="trend-price">KES 93K/m²</div><div class="trend-chg tup">↑ 5.1% YoY</div><div class="trend-type">Satellite town · Rising fast</div></div>
    </div>

    <!-- BLOG PREVIEW on home -->
    <div class="shdr" style="margin-top:48px;"><div><div class="st">Latest <span>Insights</span></div><div class="ssub">Expert guides and market analysis</div></div><button class="btn bg" onclick="openBlogArticle('b1')">All articles →</button></div>
    <div class="blog-grid">
      <div class="blog-card" onclick="openBlogArticle('b2')"><div class="blog-img bi1">🏘️</div><div class="blog-body"><div class="blog-cat">Market News</div><div class="blog-title">Kenya property grows 5.3% in 2025 - satellite towns lead</div><div class="blog-meta">OMARI Research · Apr 2026</div></div></div>
      <div class="blog-card" onclick="openBlogArticle('b3')"><div class="blog-img bi2">📋</div><div class="blog-body"><div class="blog-cat">Buying Guide</div><div class="blog-title">Ardhi Sasa: how Kenya's digital title deed reduces fraud</div><div class="blog-meta">Legal Team · Mar 2026</div></div></div>
      <div class="blog-card" onclick="openBlogArticle('b4')"><div class="blog-img bi3">🌍</div><div class="blog-body"><div class="blog-cat">Investment</div><div class="blog-title">Diaspora guide: buying property in Kenya remotely</div><div class="blog-meta">Diaspora Desk · Jan 2026</div></div></div>
    </div>

    <!-- DIASPORA BANNER on home -->
    <div class="diaspora-banner diaspora-banner--split" style="margin-top:48px;">
      <div class="diaspora-top">
        <div class="diaspora-flags">🇬🇧🇺🇸🇦🇪🇨🇦</div>
        <div class="diaspora-body" style="flex:1;">
          <h3>Investing from the diaspora?</h3>
          <p>Over 4 million Kenyans abroad trust OMARI for remote property investment. Virtual viewings, USD/GBP pricing, SWIFT payments, and digital title deed verification - all in one place.</p>
        </div>
        <div style="flex-shrink:0;"><button class="btn bgo" onclick="SP('market')">Learn More →</button></div>
      </div>
      <div class="diaspora-mini-fan">
        <div class="diaspora-mini-card dmf-1">
          <div class="diaspora-mini-icon"><i></i><i></i><i></i><i></i></div>
          <div class="diaspora-mini-title">Virtual Viewings</div>
          <div class="diaspora-mini-body">Tour any listing remotely before you commit to a trip home.</div>
        </div>
        <div class="diaspora-mini-card dmf-2">
          <div class="diaspora-mini-icon"><i></i><i></i><i></i><i></i></div>
          <div class="diaspora-mini-title">USD/GBP Pricing</div>
          <div class="diaspora-mini-body">See listing prices in the currency you actually earn in.</div>
        </div>
        <div class="diaspora-mini-card dmf-3">
          <div class="diaspora-mini-icon"><i></i><i></i><i></i><i></i></div>
          <div class="diaspora-mini-title">Title Deed Checks</div>
          <div class="diaspora-mini-body">Every property is verified before it's ever listed.</div>
        </div>
        <div class="diaspora-mini-card dmf-4">
          <div class="diaspora-mini-icon"><i></i><i></i><i></i><i></i></div>
          <div class="diaspora-mini-title">Legal Escrow</div>
          <div class="diaspora-mini-body">SWIFT-friendly funds held safely until the deal closes.</div>
        </div>
      </div>
    </div>

    <!-- EXTRA FEATURES FAN -->
    <div class="xf-wrap">
      <div class="xf-head">
        <div class="xf-eyebrow">For Property Seekers &amp; Owners</div>
        <div class="xf-title">Everything Else You Need to <span>Succeed</span></div>
      </div>
      <div class="xf-fan">
        <div class="xf-card xf-c1">
          <div class="xf-icon"><i></i><i></i><i></i><i></i></div>
          <div class="xf-card-title">New Listing Categories</div>
          <div class="xf-card-body">We're expanding! List rentals, sales, land and short-stay properties, all from one dashboard.</div>
        </div>
        <div class="xf-card xf-c2">
          <div class="xf-icon"><i></i><i></i><i></i><i></i></div>
          <div class="xf-card-title">Early Payouts &amp; Exports</div>
          <div class="xf-card-body">Keep your cash flow moving. Access early rent payouts and export detailed financial statements on demand.</div>
        </div>
        <div class="xf-card xf-c3">
          <div class="xf-icon"><i></i><i></i><i></i><i></i></div>
          <div class="xf-card-title">Multi-Currency Payments</div>
          <div class="xf-card-body">Host diaspora buyers and accept offers in the currency that works best for your listing.</div>
        </div>
        <div class="xf-card xf-c4">
          <div class="xf-icon"><i></i><i></i><i></i><i></i></div>
          <div class="xf-card-title">Powerful Promotions</div>
          <div class="xf-card-body">Boost visibility with featured placements and shareable referral campaigns that drive real inquiries.</div>
        </div>
        <div class="xf-card xf-c5">
          <div class="xf-icon"><i></i><i></i><i></i><i></i></div>
          <div class="xf-card-title">Verified &amp; Secure</div>
          <div class="xf-card-body">Every listing's title deed is checked before it goes live, keeping buyers, sellers and agents protected.</div>
        </div>
      </div>
    </div>

    <!-- CTA BANNER -->
    <div style="background:var(--sur);border-radius:var(--rl);padding:32px 28px;border:1px solid var(--bdr);margin-top:48px;text-align:center;">
      <div style="font-family:'Playfair Display',serif;font-size:26px;font-weight:700;color:var(--dark);margin-bottom:8px;">Have a property to sell or rent?</div>
      <div style="font-size:14px;color:var(--stone);margin-bottom:20px;">Reach 50,000+ monthly visitors. Verified listing live within 24 hours.</div>
      <div style="display:flex;gap:12px;justify-content:center;flex-wrap:wrap;">
        <button class="btn bgo" onclick="SP('list-property')" style="font-size:14px;padding:11px 24px;">List a Property →</button>
        <button class="btn bg" onclick="SP('agents')" style="font-size:14px;padding:11px 24px;">Find an Agent</button>
      </div>
    </div>
  </div>
`;
}
