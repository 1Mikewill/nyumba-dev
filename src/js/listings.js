// ── Real-listings grid loading, quick-view modal, and photo gallery ─────
// Extracted from src/js/app.js. Second of the Phase 4 app.js splits called
// for in docs/IMPLEMENTATION_PLAN.md ("Split app.js into authentication,
// listings, booking/payment, dashboards, marketplace, landlord, routing,
// and UI utility modules"). Same shape as booking-payment.js (the first
// split, WI-19): real state, real fetch calls, real DOM updates live here;
// app.js imports what it still needs and re-exposes anything an inline
// onclick="" attribute in index.html (or a template string built in app.js
// itself) calls by name, since those always run against the global scope.
//
// Covers: fetching a real-listings grid for a given type/county
// (loadListingsGrid/loadRealProperties -- used by the Buy/Rent Properties
// page, the Land page, the Stays page, the corporate-stays tab, and the
// home page's featured strips), the "quick view" modal for a single real
// listing (showRealListingQuickView), and its real photo gallery/"Tour"
// (openRealPropertyGallery + the rvOpenGallery/rvOpenShare wrappers index.html's
// modal markup calls directly), plus the small recently-viewed ping that
// firing the quick view triggers (trackRealListingView).
//
// Several close relatives stay behind in app.js on purpose -- not because
// they're unrelated, but because moving them would have meant editing a
// test (or would have moved state that other, unrelated app.js features
// already depend on), which this extraction was told not to do:
//
//  - REAL_PROPERTIES_CACHE stays owned by app.js even though the functions
//    that populate it (loadListingsGrid() et al.) live here now. It's
//    genuinely cross-cutting, not listings-specific: app.js's renderWish(),
//    share modal, recently-viewed strip, AI-assistant bridge, CRM lead
//    list, landlord dashboard property list, and map-search fallback all
//    read or write it too. Reached here via ui-primitives.js's
//    getPropertyCache() rather than an ES import, to avoid a circular import
//    between this file and app.js -- see ui-primitives.js's header comment
//    for the full reasoning on why a named wrapper there is the safe,
//    canonical crossing point (the same pattern navigate() established for
//    window.SP). Safe as a live reference specifically because
//    REAL_PROPERTIES_CACHE is never reassigned, only mutated in place
//    (REAL_PROPERTIES_CACHE[id]=row): the object every module sees is
//    always the same one.
//  - realPropCard() -- the function that actually renders each grid card,
//    called from loadListingsGrid() below via ui-primitives.js's
//    renderPropertyCard() -- stays in app.js because
//    tests/no-unwired-backend-fakes.test.js regex-matches app.js's own raw
//    source text for the literal `land:{label:'Enquire', fn:'ORealLand'}`
//    entry inside it. That's a function-body substring, not just a
//    signature, so (unlike startStkPayment's pass-through in
//    booking-payment.js) there's no faithful thin wrapper that would
//    satisfy it -- the real function has to still live there.
//  - SAVED_LISTING_IDS and the toggleSavedListing()/loadSavedListingIdsCache()/
//    refreshSavedHeartIcons() trio that manage it also stay in app.js: they're
//    touched by handleSignOut()/persistAuthSession() (session lifecycle) and
//    by getSavedListingsCount() alongside the legacy mock `wishlist` Set --
//    auth/session-scoped state a "listings" module has no natural claim to.
//    realPropCard()'s heart icon still reads this Set directly since it never
//    left app.js, so no crossing was needed for it at all.
//  - openShareModal()/openVirtualTour2() stay in app.js -- both are general-
//    purpose (used for the legacy mock PROPS grid, articles, agents, CRM,
//    and map markers too, not just real listings), not listings-specific.
//    rvOpenShare() below still calls the real one via ui-primitives.js's
//    openShare().
//  - ORealLand()/submitLandEnquiry() (booking-payment.js's own "close
//    relative" family) already stayed in app.js during the WI-19 extraction
//    for the same test-regex reason as realPropCard() above.
//    showRealListingQuickView() below reaches it via ui-primitives.js's
//    openLandEnquiry(), the same canonical-wrapper pattern as every other
//    app.js crossing in this file.
//
// OM2/CM (generic modal open/close), T (toast), normalizeKenyanPhone (Kenyan
// phone formatting for wa.me links), and the five app.js-crossing wrappers
// above (getPropertyCache/renderPropertyCard/applyCurrency/openLandEnquiry/
// openShare) all come from ui-primitives.js rather than a direct window.X
// reference scattered through this file -- see that file's header comment
// for why every app.js crossing point gets a named wrapper there instead.
// normalizeKenyanPhone specifically was moved into ui-primitives.js as part
// of this extraction: it used to live in app.js, but by the time of this
// split it was needed by both app.js's realPropCard() (which stays there)
// and this file's showRealListingQuickView() -- exactly the shared-pure-
// helper case ui-primitives.js exists for.
//
// OS_stay/ORent/OBuy (the booking-modal openers for stay/rent/buy listings)
// are imported from booking-payment.js -- a sibling leaf module, not app.js,
// so importing them here creates no cycle (booking-payment.js imports
// nothing from this file).

import {
  OM2, CM, T, normalizeKenyanPhone,
  getPropertyCache, renderPropertyCard, renderBuildingCard, applyCurrency, openLandEnquiry, openShare,
} from './ui-primitives.js';
import { escapeHtml, safeAssetUrl, safeInteger, avatarHtml } from './rendering.js';
import { listingWhatsAppText } from '../../shared/lead-sources.js';
import { OS_stay, ORent, OBuy } from './booking-payment.js';
import { dealDisplay, videoPlatformLabel } from './stay-deals.js';
import { videoTrustNote, reportVideoButton } from './video-trust.js';
import { facilityListHtml } from './facility-photos.js';
import { stayTierBadgeHtml } from '../../shared/stay-tiers.js';
import { hasTour } from '../../shared/property-tour.js';

// ── Quick-view modal for a single real listing ───────────────────────────
// Set here, read by rvOpenGallery()/rvOpenShare() below -- inline onclick=""
// attributes in index.html's #m-real-view modal markup execute in global
// scope and can't see a module-scoped var directly, so those two small
// wrappers close over it instead of exposing the variable itself.
var _rvId = null;

export function showRealListingQuickView(id){
  var row = getPropertyCache()[id];
  if(!row) return;
  _rvId = id;
  trackRealListingView(id);

  document.getElementById('rv-title').textContent = row.title;

  var photos = Array.isArray(row.photos) ? row.photos.filter(Boolean) : [];
  var coverUrl = safeAssetUrl(row.cover_photo) || (photos[0] ? safeAssetUrl(photos[0]) : '');
  var mainImg = document.getElementById('rv-main-img');
  var noPhoto = document.getElementById('rv-no-photo');
  var photoCount = document.getElementById('rv-photo-count');
  if(coverUrl){ mainImg.src=coverUrl; mainImg.style.display='block'; noPhoto.style.display='none'; }
  else { mainImg.style.display='none'; noPhoto.style.display='flex'; }
  if(photos.length > 1){ photoCount.style.display='block'; photoCount.textContent='📷 '+photos.length; }
  else photoCount.style.display='none';

  var priceLabel = 'KES '+Number(row.price).toLocaleString()+(row.type==='rent'?'/mo':row.type==='stay'?'/night':'');
  var priceEl = document.getElementById('rv-price');
  // A running seasonal deal shows the old price struck through, the same as
  // on the listing card; an upcoming one is announced in the note below.
  var deal = dealDisplay(row);
  if(deal && deal.now){
    priceEl.innerHTML = '<s class="pp-was">KES '+deal.base.toLocaleString()+'</s> KES '+deal.rate.toLocaleString()+'/night';
  } else {
    priceEl.textContent = priceLabel;
  }
  var dealEl = document.getElementById('rv-deal');
  if(dealEl){
    dealEl.style.display = deal ? '' : 'none';
    dealEl.textContent = deal ? '🏷️ '+deal.note : '';
  }
  // The host's videos open on the platform itself (YouTube, TikTok,
  // Instagram, Facebook) -- never an embedded player. Only https links the
  // server already checked are stored, and each is still passed through
  // safeAssetUrl() before it reaches an href.
  var videosEl = document.getElementById('rv-videos');
  if(videosEl){
    var videos = row.type==='stay' && Array.isArray(row.videos) ? row.videos : [];
    var links = videos.map(function(v){
      var href = safeAssetUrl(v.url);
      if(!href || !/^https:\/\//i.test(href)) return '';
      return '<div data-video-row style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;"><a class="rv-video" href="'+escapeHtml(href)+'" target="_blank" rel="noopener noreferrer nofollow ugc">▶ Watch on '+escapeHtml(videoPlatformLabel(v.platform))+(v.caption ? ' · '+escapeHtml(v.caption) : '')+'</a>'+reportVideoButton('listing', v.id)+'</div>';
    }).filter(Boolean);
    videosEl.style.display = links.length ? '' : 'none';
    videosEl.innerHTML = links.join('') + (links.length ? '<div style="font-size:11px;color:var(--stone);margin-top:4px;">'+escapeHtml(videoTrustNote('host'))+'</div>' : '');
  }
  // The host's facilities (Spa, Pool, Go-Karting...), each with its price,
  // so a guest knows what they can add before starting a booking.
  var facEl = document.getElementById('rv-facilities');
  if(facEl){
    var facs = row.type==='stay' && Array.isArray(row.facilities) ? row.facilities : [];
    facEl.style.display = facs.length ? '' : 'none';
    facEl.innerHTML = facilityListHtml(facs);
  }
  document.getElementById('rv-loc').textContent = '📍 '+(row.town||row.area||'')+(row.county?', '+row.county:'');
  // A stay's OMARI badge (shared/stay-tiers.js), fixed text only.
  var tierBadge = stayTierBadgeHtml(row);
  if(tierBadge) document.getElementById('rv-loc').insertAdjacentHTML('beforeend', ' '+tierBadge);

  var badgeText = row.type==='rent'?'For Rent':row.type==='land'?'Land':row.type==='stay'?'BnB & Stays':'For Sale';
  var badgeClass = row.type==='rent'?'bbr':row.type==='land'?'bbl':row.type==='stay'?'bby':'bbs';
  var badgeEl = document.getElementById('rv-badge');
  badgeEl.textContent = badgeText;
  badgeEl.className = 'pbdg '+badgeClass;

  var specs=[];
  if(row.bedrooms)  specs.push('<span>🛏 '+row.bedrooms+' Beds</span>');
  if(row.bathrooms) specs.push('<span>🚿 '+row.bathrooms+' Baths</span>');
  if(row.size)       specs.push('<span>📐 '+escapeHtml(row.size)+'</span>');
  document.getElementById('rv-specs').innerHTML = specs.join('');

  var tourBtn = document.getElementById('rv-tour-btn');
  tourBtn.style.display = hasTour(row) ? '' : 'none';
  tourBtn.onclick = function(){ window.openPropertyTour(row.id); };

  document.getElementById('rv-desc').textContent = row.description || 'No description provided for this listing yet.';

  var agentEl = document.getElementById('rv-agent');
  var waDigits = normalizeKenyanPhone(row.agent_phone);
  var agentId = safeInteger(row.agent_id);
  if(row.agent_name){
    agentEl.innerHTML = '<div style="width:36px;height:36px;border-radius:50%;background:var(--dark);color:var(--gold);display:flex;align-items:center;justify-content:center;font-weight:700;font-size:13px;flex-shrink:0;overflow:hidden;">'+avatarHtml(row.agent_name, row.agent_avatar_url)+'</div>'
      +'<div style="flex:1;min-width:0;"><div style="font-weight:600;font-size:13px;">'+escapeHtml(row.agent_name)+(row.verification_tier==='verified'?' <span style="color:var(--d-green,#2A9D8F);">✓</span>':'')+'</div><div style="font-size:11.5px;color:var(--stone);">'+(row.type === 'stay' ? 'Stay Host' : 'Listing Agent')+'</div></div>'
      +(agentId !== null ? '<button class="btn bg" onclick="CM(\'m-real-view\');startListingConversation('+safeInteger(row.id)+')">'+(row.type === 'stay' ? 'Message Host' : 'Message')+'</button>' : '')
      +(waDigits ? '<a class="wa-btn" href="https://wa.me/'+waDigits+'?text='+encodeURIComponent(listingWhatsAppText(row))+'" target="_blank" rel="noopener">WhatsApp</a>' : '');
  } else {
    agentEl.innerHTML = '';
  }

  // ORealLand stays defined in app.js (see this file's header comment), so
  // it's reached via ui-primitives.js's openLandEnquiry() here -- the same
  // canonical crossing pattern as getPropertyCache() above, and safe for the
  // same reason: it's only ever called lazily from inside this function body
  // (never at this module's own top-level evaluation), by which point app.js
  // has always already run and assigned window.ORealLand.
  var realActMap = {stay:{label:'📅 Book Now', fn:OS_stay}, rent:{label:'💬 Enquire', fn:ORent}, buy:{label:'💬 Enquire', fn:OBuy}, land:{label:'💬 Enquire', fn:openLandEnquiry}};
  var act = realActMap[row.type];
  var actionBtn = document.getElementById('rv-action-btn');
  if(act){
    actionBtn.style.display='flex'; actionBtn.textContent=act.label;
    actionBtn.onclick=function(){ CM('m-real-view'); act.fn(id); };
  } else {
    actionBtn.style.display='none';
  }

  OM2('m-real-view');
}

// Same merge as app.js's cacheListingRows(): a row never wipes extras
// (facilities, videos, deal) the fuller copy already had.
function cacheRows(rows){
  if(typeof window.cacheListingRows === 'function'){ window.cacheListingRows(rows); return; }
  var cache = getPropertyCache();
  rows.forEach(function(r){ cache[r.id] = Object.assign({}, cache[r.id], r); });
}

function trackRealListingView(id){
  var token = localStorage.getItem('omari_token');
  countListingView(id, token);
  if(!token) return;
  fetch('/api/recently-viewed', {
    method:'POST',
    headers:{'Content-Type':'application/json', Authorization:'Bearer '+token},
    body: JSON.stringify({listing_id:id}),
  }).catch(function(err){ console.error('Failed to track view:', err); });
}

// One view per listing per browser session for the listing owner's view
// count (POST /api/listings/:id/view), so reopening the same listing doesn't
// inflate it. The token, when there is one, lets the server skip the
// owner's own views. sessionStorage can throw (private modes, blocked
// storage); the view is then just counted without the de-duplication.
export function shouldCountListingView(id, store){
  var key = 'omari_viewed_listings';
  try{
    var seen = JSON.parse(store.getItem(key) || '[]');
    if(!Array.isArray(seen)) seen = [];
    if(seen.indexOf(String(id)) !== -1) return false;
    seen.push(String(id));
    store.setItem(key, JSON.stringify(seen.slice(-200)));
  }catch(err){ /* count it anyway */ }
  return true;
}

function countListingView(id, token){
  var store = null;
  try{ store = window.sessionStorage; }catch(err){ store = null; }
  if(store && !shouldCountListingView(id, store)) return;
  var headers = token ? { Authorization:'Bearer '+token } : {};
  fetch('/api/listings/'+encodeURIComponent(id)+'/view', { method:'POST', headers:headers })
    .catch(function(err){ console.error('Failed to count listing view:', err); });
}

// ── Real property photo gallery ("Tour") — the listing's actual uploaded
// photos in a lightbox, not the legacy mock tour's simulated rooms. Built on
// Swiper (loaded via CDN in index.html, referenced here as the bare global
// it registers itself as -- same as app.js did before this extraction) for
// real touch drag, momentum, and pinch/double-tap zoom -- the old version
// was a single <img> swapped by hand, with no touch gesture support at all.
var _rgMainSwiper = null;
var _rgThumbsSwiper = null;

export function openRealPropertyGallery(id, startIdx){
  var row = getPropertyCache()[id];
  if(!row) return;
  var photos = (Array.isArray(row.photos) ? row.photos : []).map(safeAssetUrl).filter(Boolean);
  var cover = safeAssetUrl(row.cover_photo);
  if(cover && photos.indexOf(cover) === -1) photos.unshift(cover);
  if(!photos.length){ T('No photos have been uploaded for this listing yet'); return; }
  openPhotoGallery(row.title, photos, startIdx);
}

// The same lightbox for any set of photos (a listing's, or a facility's from
// src/js/facility-photos.js). photos must already be safe URLs.
export function openPhotoGallery(title, photos, startIdx){
  if(!Array.isArray(photos) || !photos.length) return;
  document.getElementById('rg-title').textContent = title || '';

  // Rebuilt fresh per open since the photo set differs per listing --
  // destroy any previous instance first so repeated opens never leak
  // listeners or leave stale slides behind.
  if(_rgMainSwiper){ _rgMainSwiper.destroy(true, true); _rgMainSwiper=null; }
  if(_rgThumbsSwiper){ _rgThumbsSwiper.destroy(true, true); _rgThumbsSwiper=null; }

  document.getElementById('rg-main-wrapper').innerHTML = photos.map(function(url){
    return '<div class="swiper-slide"><div class="swiper-zoom-container"><img src="'+escapeHtml(url)+'" alt=""></div></div>';
  }).join('');
  document.getElementById('rg-thumbs-wrapper').innerHTML = photos.map(function(url){
    return '<div class="swiper-slide"><img src="'+escapeHtml(url)+'" alt=""></div>';
  }).join('');

  // The modal is display:none until OM2() adds .op -- Swiper must init
  // *after* that, or it measures a zero-size hidden container and every
  // slide renders broken until something forces a relayout.
  OM2('m-real-gallery');

  if(typeof Swiper==='undefined'){
    // Swiper failed to load (offline, CDN blocked) -- the first photo is
    // already the first slide in plain markup, so the modal still shows
    // something rather than being blank.
    return;
  }

  _rgThumbsSwiper = new Swiper('.rg-thumbs-swiper', {
    slidesPerView: 'auto', spaceBetween: 6, freeMode: true, watchSlidesProgress: true,
  });
  _rgMainSwiper = new Swiper('.rg-main-swiper', {
    zoom: true, navigation: { nextEl: '.rg-nav.swiper-button-next', prevEl: '.rg-nav.swiper-button-prev' },
    thumbs: { swiper: _rgThumbsSwiper }, initialSlide: startIdx || 0,
    // onlyInViewport:false -- Swiper's default keyboard control only
    // responds when the element is scroll-visible in the page, which this
    // app's fixed-position modal overlay doesn't reliably satisfy.
    keyboard: { enabled: true, onlyInViewport: false },
  });
  var counterEl = document.getElementById('rg-counter');
  var updateCounter = function(){ counterEl.textContent = (_rgMainSwiper.activeIndex+1)+' / '+photos.length; };
  _rgMainSwiper.on('slideChange', updateCounter);
  updateCounter();
}

// index.html's #m-real-view modal markup calls these two directly via
// onclick="" (see this file's header comment on _rvId for why they close
// over it instead of exposing the variable itself).
export function rvOpenGallery(){ if(_rvId != null) openRealPropertyGallery(_rvId, 0); }
export function rvOpenShare(){ if(_rvId != null) openShare(_rvId); }

// Opens a listing from a shared link (/listing/<id> or /stay/<slug>-<id>,
// see routing.js). A visitor arriving cold has nothing cached, so the row is
// fetched from the public detail endpoint, which carries the same agent and
// building fields as the search results. goTo(row) moves to the page the
// listing belongs on first, so closing the quick view leaves them somewhere
// useful. Returns false when the listing is gone or no longer live.
export async function openSharedListing(id, goTo){
  var row = getPropertyCache()[id];
  if(!row){
    try{
      var res = await fetch('/api/listings/'+encodeURIComponent(id));
      if(!res.ok) throw new Error('Listing '+res.status);
      row = await res.json();
      getPropertyCache()[row.id] = row;
    }catch(err){
      T('This listing is no longer available.');
      return false;
    }
  }
  if(typeof goTo === 'function') goTo(row);
  showRealListingQuickView(row.id);
  return true;
}

// ── Real, county-filterable Properties grid loader ───────────────────────
// Generic fetch-and-render used by every real-listings grid in the app (Buy/
// Rent Properties page, Land page, Stays page, corporate-stays tab, and the
// home page's featured/stays strips) -- one shared implementation instead of
// a near-duplicate per page.
// Clusters fetched listing rows that share a property_id under one entry,
// preserving first-appearance order -- a standalone row (property_id null)
// stays its own entry and renders through renderPropertyCard() exactly as
// before buildings existed. building_title/building_cover_photo come from
// GET /api/listings' own left join onto properties, so no extra fetch is
// needed just to show the grouped card.
function partitionRowsByBuilding(rows){
  var groups = [];
  var indexByBuildingId = {};
  rows.forEach(function(r){
    if(!r.property_id){ groups.push({ kind:'standalone', row:r }); return; }
    if(indexByBuildingId[r.property_id] === undefined){
      indexByBuildingId[r.property_id] = groups.length;
      groups.push({
        kind:'building', propertyId:r.property_id,
        title:r.building_title, coverPhoto:r.building_cover_photo, units:[r],
      });
    } else {
      groups[indexByBuildingId[r.property_id]].units.push(r);
    }
  });
  return groups;
}

export async function loadListingsGrid(gridId, mode, county, extra, emptyNoun){
  var grid = document.getElementById(gridId);
  if(!grid) return;
  grid.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try{
    var limit = (extra && extra.limit) ? extra.limit : 50;
    var qs = (mode ? 'type='+encodeURIComponent(mode)+'&' : '')+(county?'county='+encodeURIComponent(county)+'&':'')+'limit='+limit;
    if(extra){
      if(extra.min_price) qs += '&min_price='+encodeURIComponent(extra.min_price);
      if(extra.max_price) qs += '&max_price='+encodeURIComponent(extra.max_price);
      if(extra.beds)      qs += '&beds='+encodeURIComponent(extra.beds);
      if(extra.zoning)    qs += '&zoning='+encodeURIComponent(extra.zoning);
      if(extra.property_type) qs += '&property_type='+encodeURIComponent(extra.property_type);
      if(extra.verified)  qs += '&verified=true';
      if(extra.off_plan)  qs += '&off_plan=true';
      if(extra.stay_vibe) qs += '&stay_vibe='+encodeURIComponent(extra.stay_vibe);
      if(extra.destination) qs += '&destination='+encodeURIComponent(extra.destination);
      if(extra.featured)  qs += '&featured=true';
      if(extra.place)     qs += '&place='+encodeURIComponent(extra.place);
    }
    var res = await fetch('/api/listings?'+qs);
    // A server error goes to the catch below ("Unable to load"), not "No listings found".
    if(!res.ok) throw new Error('Listings request failed ('+res.status+')');
    var data = await res.json();
    var rows = data.data || [];
    cacheRows(rows);
    var groups = partitionRowsByBuilding(rows);
    grid.innerHTML = groups.length
      ? groups.map(function(g){ return g.kind==='standalone' ? renderPropertyCard(g.row) : renderBuildingCard(g); }).join('')
      : '<div style="grid-column:1/-1;text-align:center;padding:40px;color:var(--stone);">No '+(emptyNoun||'listings')+' found'+(county || (extra && extra.place) ? ' in '+escapeHtml(county || extra.place) : '')+' yet.</div>';
    // applyCurrencyToPrices is an app.js-owned display helper, reached via
    // ui-primitives.js's applyCurrency() -- see that file's header comment
    // for why every app.js crossing point in this file goes through a named
    // wrapper there rather than a raw window.X reference.
    applyCurrency();
  } catch(err){
    console.error('Failed to load '+gridId+':', err);
    grid.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:40px;color:var(--stone);">Unable to load listings — check your connection.</div>';
  }
}

// The home page's "Featured listings" strip: whatever OMARI has featured,
// any type (sale, rental, stay, land, commercial). Until something is
// featured, the newest live listings of any type fill it instead of an
// empty "No listings" box.
// Rows as cards, cached so the buttons on them work, with a building's unit
// types folded into one card. Used by the homepage's search results.
export function renderListingRows(rows){
  cacheRows(rows);
  return partitionRowsByBuilding(rows).map(function(g){ return g.kind==='standalone' ? renderPropertyCard(g.row) : renderBuildingCard(g); }).join('');
}

// Skipped once the visitor has searched (home-search.js sets data-mode), so a
// slow answer here never replaces their results.
export async function loadHomeFeatured(){
  var grid = document.getElementById('g-home');
  if(!grid || grid.dataset.mode==='results') return;
  try{
    var res = await fetch('/api/listings?featured=true&limit=6');
    if(!res.ok) throw new Error('Featured listings request failed ('+res.status+')');
    var data = await res.json();
    if(grid.dataset.mode==='results') return;
    var featured = (data.data || []).length > 0;
    var sub = document.getElementById('g-home-sub');
    if(sub) sub.textContent = featured ? 'Handpicked by OMARI: homes for sale and rent, stays, land and commercial space' : 'The newest homes, stays, land and commercial space on OMARI';
    if(featured){
      grid.innerHTML = renderListingRows(data.data);
      applyCurrency();
      return;
    }
  } catch(err){
    console.error('Failed to load featured listings:', err);
  }
  return loadListingsGrid('g-home', null, null, {limit:6}, 'listings');
}

export async function loadRealProperties(mode, county, extra){
  return loadListingsGrid('g-props', mode, county, extra, mode==='rent'?'rentals':'listings');
}

// Monthly Stays tab -- replaces a hardcoded MEDIUM_STAYS mock array (found
// while fixing the tab's action buttons to match Browse Stays: investigating
// why they differed led straight to this being mock data, not a button gap).
// Hits GET /api/stays/ext/listings (category='medium', the stays extension
// table's own real backend, already tested, just never called from the UI)
// instead of GET /api/listings, since that's the only endpoint carrying
// weekly_rate/monthly_rate/target_guest -- real listings render through the
// same renderPropertyCard()/renderBuildingCard() as every other grid, so
// Tour/Share/View/Book/WhatsApp are the real ones, not hand-wired per tab.
export async function loadMediumStaysGrid(guest){
  var grid = document.getElementById('g-medium-stays');
  if(!grid) return;
  grid.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try{
    // 'medium' is 7-30 nights and 'long' is 31-90: this tab's own heading
    // promises 7-90 day stays, so it lists both, and a stay listed as
    // Extended on the Add a Stay form shows up here too.
    var qs = 'category=medium,long&limit=50';
    if(guest && guest!=='all') qs += '&target_guest='+encodeURIComponent(guest);
    var res = await fetch('/api/stays/ext/listings?'+qs);
    if(!res.ok) throw new Error('Stays request failed ('+res.status+')');
    var data = await res.json();
    var rows = data.data || [];
    cacheRows(rows);
    var groups = partitionRowsByBuilding(rows);
    grid.innerHTML = groups.length
      ? groups.map(function(g){ return g.kind==='standalone' ? renderPropertyCard(g.row) : renderBuildingCard(g); }).join('')
      // Guest-type chips (Digital Nomad/Corporate/Diaspora/NGO) filter on
      // target_guest, which the Add a Stay form's "Best Suited For" now
      // sets (WI-37) -- an empty state here just means nothing approved has
      // that tag yet.
      : '<div style="grid-column:1/-1;text-align:center;padding:40px;color:var(--stone);">No medium-term stays found'+(guest && guest!=='all' ? ' for this guest type yet' : ' yet')+'.</div>';
    applyCurrency();
  } catch(err){
    console.error('Failed to load medium-term stays:', err);
    grid.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:40px;color:var(--stone);">Unable to load listings — check your connection.</div>';
  }
}
