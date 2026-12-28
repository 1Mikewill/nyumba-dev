// Public homepage — hero with the search panel, listings, stays, more ways to
// search, home services, agents, latest insight, diaspora banner and role
// cards. An empty shell in index.html, populated here. The search panel and
// the listings row belong to home-search.js; the stays and agents rows are
// filled by renderAll() (app.js).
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
import { homeRolesVisible, savedSessionToken } from '../routing.js';
import { homeSearchMarkup, initHomeSearch } from '../home-search.js';

export function renderHomePage() {
  const root = document.getElementById('home');
  if (!root) return;

  root.innerHTML = `
  <div class="hero">
    <div class="hbg">KE</div>
    <div class="hi">
      <h1>Find your <em>perfect</em> <br>home in Kenya</h1>
      <p class="hsub">OMARI is one marketplace and agency to buy, rent, stay and invest in Kenyan property.</p>
      <div class="hseason" id="hseason-banner" style="display:none;">🎄 Festive stays now open for December — Book early</div>
      <div class="hbtns">
        <!-- Default assumes signed-out (safe guess before restoreSession's
             async check resolves) -- updateNavAuthButton() (auth.js) corrects
             this the moment real auth state is known, the same established
             mechanism nav-account-btn already uses. Not a one-time check
             here: this template only ever runs once at boot, so a plain
             condition would go stale the instant someone signs in/out
             without a full page reload. -->
        <button class="btn hero-dash-btn" id="hero-dashboard-btn" onclick="SP('signin')">Sign In</button>
        <button class="btn bgo" id="hero-stays-btn" onclick="SP('stays')">BnB &amp; Stays</button>
      </div>
${homeSearchMarkup()}
    </div>
  </div>
  <div class="sec home-sec">
    <section id="home-results" aria-labelledby="g-home-title">
      <div class="shdr"><div><h2 class="st" id="g-home-title">Featured <span>listings</span></h2><div class="ssub" id="g-home-sub">Handpicked by OMARI: homes for sale and rent, stays, land and commercial space</div></div><button class="btn bg" id="g-home-link">View all →</button></div>
      <div class="pg swipe" id="g-home"></div>
      <div class="swipe-nav" id="g-home-nav" hidden></div>
    </section>

    <section id="home-stays">
      <div class="shdr"><div><h2 class="st">BnB &amp; <span>Stays</span></h2><div class="ssub">Short-term rentals - book by the night</div></div><button class="btn bg" onclick="SP('stays')">View all →</button></div>
      <div class="pg swipe" id="g-home-stays"></div>
    </section>

    <!-- Recently Viewed strip (populated by JS) -->
    <div id="rv-section" class="rv-section" style="display:none;">
      <div class="shdr" style="margin-bottom:14px;"><div><div class="st" style="font-size:22px;">Recently <span>Viewed</span></div></div><button class="btn bg" style="font-size:12px;" onclick="clearRecentlyViewed()">Clear</button></div>
      <div class="rv-strip" id="rv-strip"></div>
    </div>

    <section>
      <div class="shdr"><h2 class="st">More ways to <span>search</span></h2></div>
      <div class="cg cg-two">
        <button type="button" class="cc cc-photo" onclick="SP('map-search')"><img class="cc-photo-img cc-photo-contain cc-photo-dark" src="/map-search-card.jpg" alt="OMARI Map Search showing listing prices across Kenya" loading="lazy"><span class="cc-photo-body"><span class="cn">Map Search</span><span class="cct">Search by location</span></span></button>
        <button type="button" class="cc cc-photo" onclick="SP('requests')"><img class="cc-photo-img cc-photo-contain cc-photo-dark" src="/property-requests-card.jpg" alt="OMARI Property Requests form" loading="lazy"><span class="cc-photo-body"><span class="cn">Property Requests</span><span class="cct">Tell agents what you need</span></span></button>
      </div>
    </section>

    <section>
    <div class="shdr"><div><h2 class="st">Our <span>Home Services</span></h2><div class="ssub">Trusted service providers for every property need.</div></div><button class="btn bg" onclick="SP('services')">Browse services →</button></div>
    <button type="button" class="btn bgo near-open" onclick="openNearMe()">📍 Find a service provider near me</button>
    <div class="cg swipe swipe-two" id="home-services">
      ${(() => {
        const blurbs = {
          'Repairs & Installations': 'Plumbing, electrical, carpentry &amp; more',
          'Cleaning & Pest Control': 'Deep cleans, fumigation, pool care',
          'Design & Outdoor': 'Interior design, painting, landscaping',
          'Security': 'CCTV &amp; security installation',
          'Events & Home Life': 'Catering, moving, tutoring &amp; more',
          'Tech & Vehicles': 'IT support &amp; vehicle mechanics',
        };
        // Stock photo per category, used only when home-card-photos.js finds
        // no verified provider with their own photos in that category (it's
        // held in data-stock-src so it never flashes before the real ones).
        // Same cc-photo/cc-photo-img structure as the Buy/Rent/Stay/Land
        // cards above, reused by home-card-photos.js's prepareCategoryCard.
        const stockPhotos = {
          'Repairs & Installations': '/category-repairs.jpg',
          'Cleaning & Pest Control': '/category-cleaning.jpg',
          'Design & Outdoor': '/category-design.jpg',
          'Security': '/category-security.jpg',
          'Events & Home Life': '/category-events.jpg',
          'Tech & Vehicles': '/category-tech.jpg',
        };
        return skillsByCategory().map(g => `<div class="cc cc-photo" data-service-category="${g.category.replace(/&/g, '&amp;')}" onclick="openServicesCategory('${g.category}')"><img class="cc-photo-img" data-stock-src="${stockPhotos[g.category] || ''}" alt="" loading="lazy"><div class="cc-photo-body"><div class="cn">${g.category}</div><div class="cct">${blurbs[g.category] || ''}</div></div></div>`).join('');
      })()}
    </div>
    </section>

    <section>
      <div class="shdr"><div><h2 class="st">Featured <span>Agents</span></h2><div class="ssub">EARB-licensed agents, verified by OMARI</div></div><button class="btn bg" onclick="SP('agents')">All agents →</button></div>
      <div class="agd swipe" id="g-home-agents"></div>
    </section>


    <!-- BLOG PREVIEW on home -->
    <section>
    <div class="shdr"><div><h2 class="st">Latest <span>Insights</span></h2><div class="ssub">Practical guides to buying, financing and verifying property</div></div><button class="btn bg" onclick="SP('blog')">All articles →</button></div>
    <div class="home-insight" id="home-latest-insight">${latestInsightCardHtml()}</div>
    </section>

    <!-- DIASPORA BANNER on home -->
    <div class="diaspora-banner diaspora-banner--split">
      <div class="diaspora-top">
        <div class="diaspora-flags">🇬🇧🇺🇸🇦🇪🇨🇦</div>
        <div class="diaspora-body" style="flex:1;">
          <h2>Investing from the diaspora?</h2>
          <p>See prices in US dollars or British pounds, message agents on OMARI, and read our guide to buying safely from abroad.</p>
        </div>
        <div style="flex-shrink:0;"><button class="btn bgo txt-min" onclick="openBlogArticle('b6')">Learn More →</button></div>
      </div>
    </div>

    <!-- WHO OMARI IS FOR: for visitors who haven't signed up yet. Hidden once
         someone is signed in (they already have their space), and toggled by
         updateNavAuthButton() (auth.js), which runs on every sign-in, sign-out
         and session restore, so it changes without a page reload. -->
    <section id="home-roles" aria-label="Who OMARI is for"${homeRolesVisible(window.currentUser, savedSessionToken()) ? '' : ' hidden'}>
    <div class="shdr"><div><h2 class="st">Who <span>OMARI</span> is for</h2><div class="ssub">Whatever brings you here, there's a dedicated space built for it</div></div></div>
    <div class="pcg swipe">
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
    </section>
  </div>
`;

  // Purely date-gated, no backend involved -- December only, hardcoded
  // rather than admin-editable, since this is a quick seasonal add-on, not
  // a general promo-banner system. Needs its own code edit next season.
  const seasonEl = document.getElementById('hseason-banner');
  if (seasonEl && new Date().getMonth() === 11) seasonEl.style.display = '';

  // Real provider photos on the service cards -- see
  // home-card-photos.js. Fetches nothing until the cards are near the viewport.
  initHomeCardPhotos();
  initHomeSearch();
}
