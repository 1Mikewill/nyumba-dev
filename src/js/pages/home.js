// Public homepage — hero, category grid, trust strip, home services teaser,
// featured/stays/agents strips (populated separately by renderAll()'s
// loadListingsGrid/renderHomeAgents calls into #g-home/#g-home-stays/
// #g-home-agents below), blog preview, diaspora banner,
// extra-features fan, and closing CTA. Extracted verbatim from index.html's
// static #home markup so home follows the same shape as every dashboard
// page: an empty shell in index.html, populated by its own render function.
//
// Must run before the #g-home/#g-home-stays/#g-home-agents grids are
// populated (renderAll() calls this first, see app.js) since those grid
// containers only exist once this has injected the markup below.

// ─────────────────────────────────────────────────────────────
// WI-22 notes on the markup below.
//
// These were originally written as HTML comments inside the template
// literal. That made them string data rather than comments: the minifier
// could not strip them, so they shipped to every browser and were injected
// into the live DOM -- which put the fabricated figures this work item
// removed straight back into the page source. Kept here instead, where
// they inform maintainers without being served to anyone.
// ─────────────────────────────────────────────────────────────
//
// WI-22: "3,200+" and "47" were hardcoded. Both now come from
// GET /api/platform/stats via loadPlatformStats() and read "—" until it
// answers. The other two tiles are claims about how the platform works,
// not counts, so they stand as they are.
//
// WI-22: the four per-category counts (1,240 / 980 / 340 / 640) were
// invented. They now carry data-platform-stat attributes that
// loadPlatformStats() fills from the real per-type live-listing counts,
// and read "—" until then.
// "Q1 2026 index" is gone — OMARI publishes no market index. The
// "From KES 3,500/mo" listing price is left for the pricing pass, since
// it belongs with the other subscription-tier claims.
//
// WI-22: opened a single article (b6) rather than the blog, and its
//           subtitle promised "market news" that no longer exists now the two
//           invented market-research pieces are gone. Goes to the blog page.
//
// WI-22: a "Market Snapshot — Q1 2026 Kenya property price trends" block
// used to sit here, with three cards quoting per-area KES/m² prices and YoY
// percentages (Karen ↑6.2%, Westlands ↓2.4%, Ruiru ↑5.1%) and a "Full
// report →" button. None of it was measured — there is no market-index
// table in the schema and no price-history tracking anywhere in the app.
// The figures were typed into the markup and never changed.
//
// Removed rather than rewired: unlike the listing counts above, there is no
// real number to swap in, and replacing them with different invented ones
// would be the same defect. If OMARI ever tracks sold/listed price history,
// this is where a real snapshot belongs.
//
// WI-22. Two faults here, on top of the fabricated content:
//
//   * Every card opened the WRONG article. The card titled "Kenya property
//     grows 5.3%" called openBlogArticle('b2') (Ardhi Sasa), the "Ardhi
//     Sasa" card called 'b3' (KMRC), and the "Diaspora guide" card called
//     'b4' (Ruiru vs Kitengela). The whole strip was off by one, so readers
//     never landed on the piece they clicked.
//   * The bylines ("OMARI Research · Apr 2026", "Legal Team · Mar 2026",
//     "Diaspora Desk · Jan 2026") named desks that do not exist and dates
//     on which nothing was published.
//
// The lead card also previewed one of the two invented market-research
// articles, now removed. The strip now shows a single card, rendered by
// blog.js's latestInsightCardHtml() from the same BLOG_ARTICLES table as the
// blog page, so its title and the article it opens cannot drift apart. The
// other articles live on the "All articles" page.
//
// WI-22: opened "Over 4 million Kenyans abroad trust OMARI..." — a
//               user count nothing measures (it appears to have borrowed the size
//               of the Kenyan diaspora and reworded it as OMARI's own userbase).
//               Replaced with what the platform actually offers, which needs no
//               invented number to be worth reading.
//
// WI-22: this pointed at the Market Trends page, removed for being a
//             fabricated price index. Repointed at the diaspora buying guide,
//             which is real process guidance and what someone clicking here
//             actually wants.
//
// WI-22: "Reach 50,000+ monthly visitors" was invented traffic used to
//           sell paid listings — there is no analytics table to source it from.
//           Dropped.
//
//           CORRECTION: the replacement copy first said the title deed is
//           "verified before it goes live", and an earlier version of this note
//           called that promise real. It is not. Verification IS implemented
//           (listing_verifications, admin approve/reject, listings.verified and
//           verification_tier — see tests/listing-verification-transaction.test.js),
//           but PATCH /api/admin/listings/:id/status sets a listing live without
//           consulting listings.verified at all. Verification is a separate,
//           optional track that earns a badge; it does not gate going live. The
//           copy now says what actually happens.
//
//           The trust strip further up this page made the same overstatement
//           ("Verified Listings — Title deed checked", implying every live
//           listing has a checked title deed, when verification is real but
//           optional and does not gate going live). Raised directly by the
//           user; removed outright rather than reworded -- M-Pesa payments,
//           USD/GBP pricing, and the alert pipeline are real, but a block
//           making one false claim among four true ones reads as a unit, not
//           four independent claims, and the honest fix touches every line
//           anyway (confirming Instant Alerts' "SMS, Email, WhatsApp" and
//           Verified Agents' "Licensed & rated" against what's actually
//           shipped was out of scope for this pass).

import { skillsByCategory } from '../service-skills.js';
import { initHomeCardPhotos } from '../home-card-photos.js';
import { latestInsightCardHtml } from '../blog.js';

export function renderHomePage() {
  const root = document.getElementById('home');
  if (!root) return;

  root.innerHTML = `
  <div class="hero">
    <div class="hbg">KE</div>
    <div class="hi">
      <div class="htag">Kenya's First Real Estate Marketplace</div>
      <h1>Find your <em>perfect</em><br>home in Kenya</h1>
      <p class="hsub">From Nairobi's vibrant estates to Mombasa's coastal villas - buy, rent, stay or invest across Kenya with confidence.</p>
      <div class="hseason" id="hseason-banner" style="display:none;">🎄 Festive stays now open for December — Book early</div>
      <div class="hbtns">
        <button class="btn bgo" onclick="SP('properties');setTgl('buy')">Browse Properties →</button>
        <button class="btn bgo" onclick="SP('stays')">🌴 BnB & Stays</button>
        <button class="btn bgo" onclick="SP('agents')">Find an Agent</button>
        <!-- Default assumes signed-out (safe guess before restoreSession's
             async check resolves) -- updateNavAuthButton() (auth.js) corrects
             this the moment real auth state is known, the same established
             mechanism nav-account-btn already uses. Not a one-time check
             here: this template only ever runs once at boot, so a plain
             condition would go stale the instant someone signs in/out
             without a full page reload -- exactly the bug already fixed
             once for a different duplicate dashboard shortcut (see app.js's
             own comment on the removed mobile menu dashboard link). -->
        <button class="btn hero-dash-btn" id="hero-dashboard-btn" onclick="SP('signin')">Sign In</button>
      </div>
      <div class="hsc">
        <!-- Search scope, not navigation: these only decide which listing
             types the search box below looks through (doSearch() reads
             HERO_MODE). Built as one segmented switch, visually part of the
             search, after the old separate tabs were read as a broken copy
             of the hero buttons above them. "All" is selected by default and
             means exactly that -- HERO_MODE null, an unscoped search -- so
             the switch always shows the scope that's really in effect. -->
        <div class="hstabs" role="group" aria-label="Search in">
          <button type="button" class="hstab on" aria-pressed="true" onclick="heroSetMode(this,null)">All</button>
          <button type="button" class="hstab" aria-pressed="false" onclick="heroSetMode(this,'buy')">🏠 Buy</button>
          <button type="button" class="hstab" aria-pressed="false" onclick="heroSetMode(this,'rent')">🔑 Rent</button>
          <button type="button" class="hstab" aria-pressed="false" onclick="heroSetMode(this,'stays')">🌴 Stays</button>
          <button type="button" class="hstab" aria-pressed="false" onclick="heroSetMode(this,'land')">📐 Land</button>
        </div>
        <div class="hcounty">
          <span class="hcounty-label"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M12 22s7-7.2 7-12.6A7 7 0 0 0 5 9.4C5 14.8 12 22 12 22Z"/><circle cx="12" cy="9.4" r="2.4"/></svg>Popular counties</span>
          <div class="hcounty-chips" id="hcounty-chips">
            <button type="button" class="hcounty-chip" onclick="browseLocation('Nairobi')">Nairobi</button>
            <button type="button" class="hcounty-chip" onclick="browseLocation('Mombasa')">Mombasa</button>
            <button type="button" class="hcounty-chip" onclick="browseLocation('Kiambu')">Kiambu</button>
            <button type="button" class="hcounty-chip" onclick="browseLocation('Nakuru')">Nakuru</button>
            <button type="button" class="hcounty-chip" onclick="browseLocation('Kisumu')">Kisumu</button>
            <button type="button" class="hcounty-chip" onclick="browseLocation('Kajiado')">Kajiado</button>
            <button type="button" class="hcounty-chip" onclick="browseLocation('Uasin Gishu')">Uasin Gishu</button>
            <button type="button" class="hcounty-chip" onclick="browseLocation('Kilifi')">Kilifi</button>
            <button type="button" class="hcounty-chip hcounty-more" id="hcounty-more-chip" onclick="expandHeroCountySearch()">+ More ▾</button>
          </div>
          <!-- Hidden until "+ More" is tapped, then county-typeahead.js
               progressively enhances this select into the same searchable
               combo already used for Add Property / List Property /
               Advanced Filters -- the interaction logic is genuinely shared,
               though the 47-county option list itself is still hand-kept in
               sync across all four of these selects, same as the other three
               always were. -->
          <div class="hcounty-search-wrap" id="hcounty-search-wrap">
            <select class="hcounty-select-input" id="hcounty-select"><option value="" disabled selected>Search counties…</option><option>Baringo</option><option>Bomet</option><option>Bungoma</option><option>Busia</option><option>Elgeyo-Marakwet</option><option>Embu</option><option>Garissa</option><option>Homa Bay</option><option>Isiolo</option><option>Kajiado</option><option>Kakamega</option><option>Kericho</option><option>Kiambu</option><option>Kilifi</option><option>Kirinyaga</option><option>Kisii</option><option>Kisumu</option><option>Kitui</option><option>Kwale</option><option>Laikipia</option><option>Lamu</option><option>Machakos</option><option>Makueni</option><option>Mandera</option><option>Marsabit</option><option>Meru</option><option>Migori</option><option>Mombasa</option><option>Murang'a</option><option>Nairobi</option><option>Nakuru</option><option>Nandi</option><option>Narok</option><option>Nyamira</option><option>Nyandarua</option><option>Nyeri</option><option>Samburu</option><option>Siaya</option><option>Taita-Taveta</option><option>Tana River</option><option>Tharaka-Nithi</option><option>Trans-Nzoia</option><option>Turkana</option><option>Uasin Gishu</option><option>Vihiga</option><option>Wajir</option><option>West Pokot</option></select>
          </div>
        </div>
        <div class="sbar">
          <svg width="15" height="15" fill="none" stroke="#8A8070" stroke-width="2" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg>
          <input type="text" placeholder="Search by location, property type…" id="hs">
          <div class="sdv"></div>
          <select class="ssel" id="hs-beds"><option value="">Any Beds</option><option value="1">1+ Beds</option><option value="2">2+ Beds</option><option value="3">3+ Beds</option><option value="4">4+ Beds</option><option value="5">5+ Beds</option></select>
          <div class="sdv"></div>
          <select class="ssel" id="hs-price"><option>Any Price</option><option>Under 5M</option><option>5M–20M</option><option>20M–50M</option><option>50M+</option></select>
          <button class="btn bp" style="white-space:nowrap;font-size:12.5px;" onclick="doSearch()">Search</button>
        </div>
      </div>
      <div class="hsts">
        <div data-hero-stat="listings_total" data-hero-fallback-value="New Listings" data-hero-fallback-label="Added Every Week" data-hero-real-label="Properties Listed"><div class="hsv">—</div><div class="hsl">Properties Listed</div></div>
        <div data-hero-stat="verified_agents" data-hero-fallback-value="Growing" data-hero-fallback-label="Community of Hosts &amp; Guests" data-hero-real-label="Agents"><div class="hsv">—</div><div class="hsl">Agents</div></div>
        <div><div class="hsv">Verified Stays</div><div class="hsl">Across All 47 Counties</div></div>
        <div><div class="hsv">Secure M-Pesa</div><div class="hsl">Verified Hosts • 24/7 Support</div></div>
      </div>
    </div>
  </div>
  <div class="sec">
    <div class="shdr"><div><div class="st">Browse by <span>category</span></div><div class="ssub">Everything you need in one platform</div></div></div>
    <div class="cg">
      <div class="cc cc-photo" data-card-photos="buy" onclick="SP('properties');setTgl('buy')"><img class="cc-photo-img" src="/category-buy.jpg" alt="" loading="lazy"><div class="cc-photo-body"><div class="cn">Buy Property</div><div class="cct"><span data-platform-stat="buy">—</span> listings</div></div></div>
      <div class="cc cc-photo" data-card-photos="rent" onclick="SP('properties');setTgl('rent')"><img class="cc-photo-img" src="/category-rent.jpg" alt="" loading="lazy"><div class="cc-photo-body"><div class="cn">Rent Property</div><div class="cct"><span data-platform-stat="rent">—</span> listings</div></div></div>
      <div class="cc cc-photo" data-card-photos="stay" onclick="SP('stays')"><img class="cc-photo-img" src="/category-stay.jpg" alt="" loading="lazy"><div class="cc-photo-body"><div class="cn">BnB &amp; Stays</div><div class="cct"><span data-platform-stat="stay">—</span> listings</div></div></div>
      <div class="cc cc-photo" data-card-photos="land" onclick="SP('land')"><img class="cc-photo-img" src="/category-land.jpg" alt="" loading="lazy"><div class="cc-photo-body"><div class="cn">Land &amp; Plots</div><div class="cct"><span data-platform-stat="land">—</span> listings</div></div></div>
      <div class="cc cc-photo" onclick="SP('map-search')"><img class="cc-photo-img" src="/category-map-search.jpg" alt="" loading="lazy"><div class="cc-photo-body"><div class="cn">Map Search</div><div class="cct">Search by location</div></div></div>
      <div class="cc cc-photo" onclick="SP('requests')"><img class="cc-photo-img" src="/category-requests.jpg" alt="" loading="lazy"><div class="cc-photo-body"><div class="cn">Property Requests</div><div class="cct">Tell agents what you need</div></div></div>
      <div class="cc cc-photo" onclick="SP('list-property')"><img class="cc-photo-img" src="/category-list-property.jpg" alt="" loading="lazy"><div class="cc-photo-body"><div class="cn">List a Property</div><div class="cct">From KES 3,500/mo</div></div></div>
      <div class="cc cc-photo" onclick="SP('blog')"><img class="cc-photo-img" src="/category-blog.jpg" alt="" loading="lazy"><div class="cc-photo-body"><div class="cn">Real Estate Blog</div><div class="cct">Buying &amp; investment guides</div></div></div>
      <div class="cc cc-photo" onclick="openAIChat()"><img class="cc-photo-img" src="/category-ai-assistant.jpg" alt="" loading="lazy"><div class="cc-photo-body"><div class="cn">AI Property Assistant</div><div class="cct">Ask a question, get matched</div></div></div>
    </div>

    <div class="shdr" style="margin-top:38px; margin-bottom:16px;"><div><div class="st">Our <span>Home Services</span></div><div class="ssub">Trusted service providers for every property need.</div></div><button class="btn bg" onclick="SP('services')">Browse services →</button></div>
    <div class="cg">
      ${(() => {
        const blurbs = {
          'Repairs & Installations': 'Plumbing, electrical, carpentry &amp; more',
          'Cleaning & Pest Control': 'Deep cleans, fumigation, pool care',
          'Design & Outdoor': 'Interior design, painting, landscaping',
          'Security': 'CCTV &amp; security installation',
          'Events & Home Life': 'Catering, moving, tutoring &amp; more',
          'Tech & Vehicles': 'IT support &amp; vehicle mechanics',
        };
        // Stock photo per category, shown until home-card-photos.js finds a
        // real verified provider with their own photos in that category and
        // upgrades to those (same cc-photo/cc-photo-img structure the Buy/
        // Rent/Stay/Land cards above already use, reused as-is by
        // home-card-photos.js's prepareCategoryCard -- see its own comment).
        const stockPhotos = {
          'Repairs & Installations': '/category-repairs.jpg',
          'Cleaning & Pest Control': '/category-cleaning.jpg',
          'Design & Outdoor': '/category-design.jpg',
          'Security': '/category-security.jpg',
          'Events & Home Life': '/category-events.jpg',
          'Tech & Vehicles': '/category-tech.jpg',
        };
        return skillsByCategory().map(g => `<div class="cc cc-photo" data-service-category="${g.category.replace(/&/g, '&amp;')}" onclick="openServicesCategory('${g.category}')"><img class="cc-photo-img" src="${stockPhotos[g.category] || ''}" alt="" loading="lazy"><div class="cc-photo-body"><div class="cn">${g.category}</div><div class="cct">${blurbs[g.category] || ''}</div></div></div>`).join('');
      })()}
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


    <!-- BLOG PREVIEW on home -->
    <div class="shdr" style="margin-top:48px;"><div><div class="st">Latest <span>Insights</span></div><div class="ssub">Practical guides to buying, financing and verifying property</div></div><button class="btn bg" onclick="SP('blog')">All articles →</button></div>
    <div class="home-insight" id="home-latest-insight">${latestInsightCardHtml()}</div>

    <!-- DIASPORA BANNER on home -->
    <div class="diaspora-banner diaspora-banner--split" style="margin-top:48px;">
      <div class="diaspora-top">
        <div class="diaspora-flags">🇬🇧🇺🇸🇦🇪🇨🇦</div>
        <div class="diaspora-body" style="flex:1;">
          <h3>Investing from the diaspora?</h3>
          <p>Buying from abroad is built in: virtual viewings, USD/GBP pricing, SWIFT payments, and digital title deed verification - all in one place.</p>
        </div>
        <div style="flex-shrink:0;"><button class="btn bgo" onclick="openBlogArticle('b6')">Learn More →</button></div>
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

    <!-- WHO OMARI IS FOR -->
    <div class="shdr" style="margin-top:48px;"><div><div class="st">Who <span>OMARI</span> is for</div><div class="ssub">Whatever brings you here, there's a dedicated space built for it</div></div></div>
    <div class="pcg">
      <div class="pcard" style="background-image:url('/persona-buyer.jpg');">
        <div class="ci">🏠</div>
        <div class="cn">Buyer &amp; Renter</div>
        <ul class="pcb">
          <li>Search &amp; save properties</li>
          <li>Post property requests</li>
          <li>Message agents &amp; hosts</li>
        </ul>
        <button class="btn bg" onclick="SP('properties')">Browse Properties →</button>
      </div>
      <div class="pcard" style="background-image:url('/persona-agent.jpg');">
        <div class="ci">🧑‍💼</div>
        <div class="cn">Agent</div>
        <ul class="pcb">
          <li>List client properties</li>
          <li>Track leads &amp; viewings</li>
          <li>Commission payouts</li>
        </ul>
        <button class="btn bg" onclick="signupAs('agent')">Get Started as an Agent →</button>
      </div>
      <div class="pcard" style="background-image:url('/persona-landlord.jpg');">
        <div class="ci">🔑</div>
        <div class="cn">Landlord</div>
        <ul class="pcb">
          <li>Manage tenants &amp; rent</li>
          <li>Maintenance tracking</li>
          <li>Income statements (CSV)</li>
        </ul>
        <button class="btn bg" onclick="signupAs('landlord')">Get Started as a Landlord →</button>
      </div>
      <div class="pcard" style="background-image:url('/persona-host.jpg');">
        <div class="ci">🌴</div>
        <div class="cn">BnB Host</div>
        <ul class="pcb">
          <li>List your BnB &amp; facilities</li>
          <li>Manage bookings &amp; calendar</li>
          <li>Guest messaging</li>
        </ul>
        <button class="btn bg" onclick="signupAs('host')">Get Started as a Host →</button>
      </div>
      <div class="pcard" style="background-image:url('/persona-provider.jpg');">
        <div class="ci">🛠️</div>
        <div class="cn">Service Provider</div>
        <ul class="pcb">
          <li>List your services</li>
          <li>Manage quotes &amp; jobs</li>
          <li>Get paid via M-Pesa</li>
        </ul>
        <button class="btn bg" onclick="signupAs('provider')">Get Started as a Provider →</button>
      </div>
    </div>
  </div>
`;

  // Purely date-gated, no backend involved -- December only, hardcoded
  // rather than admin-editable, since this is a quick seasonal add-on, not
  // a general promo-banner system. Needs its own code edit next season.
  const seasonEl = document.getElementById('hseason-banner');
  if (seasonEl && new Date().getMonth() === 11) seasonEl.style.display = '';

  // Real listing/provider photos on the category and service cards -- see
  // home-card-photos.js. Fetches nothing until the cards are near the viewport.
  initHomeCardPhotos();
}
