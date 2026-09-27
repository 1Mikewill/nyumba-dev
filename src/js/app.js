/* global google */
import { renderUserDashboardPage } from './pages/user-dashboard.js';
import { renderAgentDashboardPage } from './pages/agent-dashboard.js';
import { renderProviderDashboardPage, loadProviderDashboardData, pdLoadBalance } from './pages/provider-dashboard.js';
import { renderLandlordDashboardPage } from './pages/landlord-dashboard.js';
import { renderAdminDashboardPage } from './pages/admin-dashboard.js';
import { renderHomePage } from './pages/home.js';
import { renderStaysPage } from './pages/stays.js';
import { renderServicesPage } from './pages/services.js';
import { slugifyCounty, unslugifyCounty, pageToPath, pathToRoute, PAGE_META, updatePageMeta, ROLE_DASHBOARD_PAGES, applyListPropertyRoleGate } from './routing.js';
import { escapeHtml, safeAssetUrl, safeInteger, escapeInlineHandlerValue } from './rendering.js';
import { getAIReply as buildAIReply } from './ai-assistant.js';
import { subscriptionBanner, topbarFor } from './landlord-portal.js';

// Kenyan phone normalization -- turns 0712 345 678 / +254712345678 / bare
// 712345678 into the 2547XXXXXXXX shape wa.me/sms:/tel: links need. Mirrors
// server/phone.js (same logic, separate file since this runs in the browser,
// that in Node) -- previously copy-pasted inline at 6 call sites in this
// file, two of which had drifted to skip the 0->254 swap and were producing
// broken WhatsApp links for anyone who typed a local-format number.
function normalizeKenyanPhone(phone){
  if(!phone) return null;
  var digits = String(phone).replace(/\D/g,'');
  if(digits.indexOf('0') === 0) digits = '254' + digits.slice(1);
  else if(digits.length === 9 && /^[17]/.test(digits)) digits = '254' + digits;
  return digits;
}

// Holds the raw token from a password-reset email link (?reset_token=...)
// for the duration of the reset-password page visit only.
let RESET_TOKEN = null;

// A reset link lands on a fresh browser tab with no app state, so the token
// has to be read straight off the URL before anything else runs.
(function captureResetTokenFromUrl(){
  const params = new URLSearchParams(window.location.search);
  const token = params.get('reset_token');
  if (!token) return;
  RESET_TOKEN = token;
  window.history.replaceState({}, '', window.location.pathname);
  const openResetPage = () => SP('reset-password');
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', openResetPage);
  else openResetPage();
})();

// Clicking a real push notification (server/notify.js) opens the app at
// `?notif=<link>` -- a query param rather than a raw path, since some of
// notify.js's link values (e.g. 'my-dashboard') are virtual targets
// navigateNotifLink() resolves specially, not real page ids the general
// path-router (bootstrapRouteFromUrl below) would find a DOM element for.
// Needs a signed-in session first for a role-gated target like a dashboard,
// so this waits on restoreSession() the same way bootstrapRouteFromUrl does.
(function captureNotifLinkFromUrl(){
  const params = new URLSearchParams(window.location.search);
  const link = params.get('notif');
  if (!link) return;
  window.history.replaceState({}, '', window.location.pathname);
  const openNotifTarget = async () => {
    if (typeof restoreSession === 'function') await restoreSession();
    navigateNotifLink(link);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', openNotifTarget);
  else setTimeout(openNotifTarget, 0); // same defer-past-module-init reasoning as bootstrapRouteFromUrl below
})();

// Active county filter for the Properties (Buy/Rent) page -- read by setTgl()
// when building both the URL and the real /api/listings query.
let PROPERTY_COUNTY_FILTER = null;

// Services landing-grid category filter, read by loadBookProviders() --
// declared here (not down near its other Services-page code) because
// renderAll() calls loadBookProviders() during initial page load, well
// before execution would otherwise reach the later declaration.
let SVC_BOOK_FILTERS = { skill: '' };

// A deep link (e.g. /for-sale/kiambu) lands on a fresh tab with no app state,
// so the path has to be parsed and dispatched before anything else runs --
// same reasoning, same boot-time pattern, as the reset-token handling above.
(function bootstrapRouteFromUrl(){
  const route = pathToRoute(window.location.pathname);
  if (route.id === 'home') return; // already the default state, nothing to do
  const dispatch = async () => {
    // SP()'s role-dashboard access check reads window.currentUser, which
    // restoreSession() only populates after an async /api/auth/me round trip.
    // Its own DOMContentLoaded listener is registered later in this file, so
    // without this, a legitimately logged-in admin hard-refreshing
    // /admin-dashboard would get bounced to sign-in purely from a timing
    // race, not because they actually lack access. ROLE_DASHBOARD_PAGES is a
    // `var` defined later in the file but already assigned by the time this
    // async callback actually runs (same reasoning as the comment below).
    if (typeof ROLE_DASHBOARD_PAGES !== 'undefined' && ROLE_DASHBOARD_PAGES[route.id]) {
      await restoreSession(); // hoisted function declaration -- always safely callable here
    }
    if (route.id === 'properties') {
      PROPERTY_COUNTY_FILTER = route.county;
      SP('properties');
      setTgl(route.mode || 'buy');
    } else if (document.getElementById(route.id)) {
      SP(route.id);
    }
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', dispatch);
  else setTimeout(dispatch, 0); // defer -- module scripts run before later const/let declarations in this same file are initialized
})();

window.addEventListener('popstate', function(){
  const route = pathToRoute(window.location.pathname);
  if (route.id === 'properties') {
    PROPERTY_COUNTY_FILTER = route.county;
    SP('properties');
    setTgl(route.mode || 'buy');
  } else {
    SP(route.id);
  }
});

// ══════════════════════════════════════════════════════════════
// SESSION RESTORATION — restore user from localStorage on page load
// ══════════════════════════════════════════════════════════════
async function restoreSession(attempt){
  attempt = attempt || 0;
  updateNavAuthButton(); // set the correct default immediately, before the async check below resolves
  const token = localStorage.getItem('omari_token');
  if(!token) return;
  try {
    const res = await fetch('/api/auth/me', {
      headers: { 'Authorization': 'Bearer ' + token }
    });
    if(res.ok) {
      const user = await res.json();
      window.currentUser = user;
      updateProfileDisplay();
    } else if(res.status === 401 || res.status === 403) {
      // The two responses that genuinely mean "log out" -- requireAuth
      // returns 401 for a missing/expired/revoked token, and 403
      // specifically (only) for a suspended account. Neither is transient.
      localStorage.removeItem('omari_token');
      window.currentUser = null;
      updateNavAuthButton();
    } else if(attempt < 2) {
      // Anything else (a burst rate limit, a momentary 5xx) is a transient
      // server-side hiccup, not evidence the session is actually invalid --
      // previously this branch logged the user out regardless, which also
      // meant a single failed request permanently stuck every role-dependent
      // check on the page (e.g. List a Property's role gate) in the wrong
      // state for the rest of that page view, with no way to recover short of
      // a manual refresh. Retry a couple of times before giving up.
      await new Promise(r => setTimeout(r, 1000));
      return restoreSession(attempt + 1);
    }
  } catch(err) {
    if(attempt < 2){
      await new Promise(r => setTimeout(r, 1000));
      return restoreSession(attempt + 1);
    }
    console.error('Session restore failed:', err);
  }
}

// Call on page load. Also kept as a shared, awaitable promise -- any check
// that needs the REAL role rather than whatever's known at the instant it
// runs (e.g. List a Property's role gate, below) can await this instead of
// racing it, regardless of which of the two paths below actually fired.
let sessionRestorePromise;
if(document.readyState === 'loading') {
  sessionRestorePromise = new Promise(resolve => {
    document.addEventListener('DOMContentLoaded', () => resolve(restoreSession()));
  });
} else {
  sessionRestorePromise = restoreSession();
}

// The footer's visibility is toggled inside SP() on every navigation, but
// nothing calls SP() on the very first load -- so on a fresh visit the
// footer (and everything in it, including the county directory) stays at
// its hardcoded display:none forever unless the user clicks a nav link first.
function syncFooterVisibility(){
  var ft = document.getElementById('ft');
  if(ft) ft.style.display = document.getElementById('home')?.classList.contains('act') ? 'block' : 'none';
}
if(document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', syncFooterVisibility);
} else {
  syncFooterVisibility();
}

// The footer email used to rely on Cloudflare's email-obfuscation feature
// (a data-cfemail attribute Cloudflare's edge decodes via an injected
// script) -- that only works when a site is actually proxied through
// Cloudflare. This deployment is served directly from Render, so the
// decoder script never loads and every visitor saw the literal broken
// text "[email protected]" instead of a working address. Reconstructing
// the address from reversed halves client-side works regardless of
// hosting/CDN, at the same lightweight anti-scraping cost (a plain-text
// fetch of the page never sees the real address either way).
function renderFooterEmail(){
  var localPart = 'ofni'.split('').reverse().join('');
  var domain = 'ek.oc.mroftalpiramo'.split('').reverse().join('');
  var email = localPart + '@' + domain;
  var el = document.getElementById('footer-email-link');
  if (el) { el.href = 'mailto:' + email; el.textContent = email; }
}
if(document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', renderFooterEmail);
} else {
  renderFooterEmail();
}

/*

// ── Neighbourhood data (keyed by property ID) ────────────────
var NBDATA={
  buy1: {area:'Karen',      avgPsm:'178,000', chg:'+6.2%',trend:'up', yields:'5.4%', schools:'3 within 2km', commute:'35 min to CBD'},
  buy2: {area:'Westlands',  avgPsm:'208,000', chg:'-2.4%',trend:'dn', yields:'5.1%', schools:'5 within 1km', commute:'15 min to CBD'},
  buy3: {area:'Thika Rd',   avgPsm:'93,000',  chg:'+5.1%',trend:'up', yields:'6.2%', schools:'4 within 2km', commute:'45 min to CBD'},
  buy4: {area:'Kilimani',   avgPsm:'131,000', chg:'-1.8%',trend:'dn', yields:'5.8%', schools:'6 within 1km', commute:'20 min to CBD'},
  buy5: {area:'Nyali',      avgPsm:'162,000', chg:'+4.3%',trend:'up', yields:'6.8%', schools:'3 within 2km', commute:'25 min to Msa CBD'},
  buy6: {area:'Limuru',     avgPsm:'114,000', chg:'+3.9%',trend:'up', yields:'5.6%', schools:'2 within 3km', commute:'55 min to CBD'},
  buy7: {area:'Ruaraka',    avgPsm:'81,000',  chg:'+4.7%',trend:'up', yields:'6.4%', schools:'3 within 2km', commute:'30 min to CBD'},
  rent1:{area:'South B',    avgPsm:'45K/mo',  chg:'+2.1%',trend:'up', yields:'N/A',  schools:'4 within 1km', commute:'25 min to CBD'},
  rent2:{area:'Parklands',  avgPsm:'120K/mo', chg:'+1.4%',trend:'up', yields:'N/A',  schools:'7 within 1km', commute:'10 min to CBD'},
  rent3:{area:'Nyali',      avgPsm:'280K/mo', chg:'+3.8%',trend:'up', yields:'N/A',  schools:'3 within 2km', commute:'25 min to Msa'},
  rent5:{area:'Kisumu',     avgPsm:'65K/mo',  chg:'+2.9%',trend:'up', yields:'N/A',  schools:'5 within 2km', commute:'20 min to CBD'},
  stay1:{area:'Diani',      avgPsm:'18K/night',chg:'+8.2%',trend:'up',yields:'12.4%',schools:'Coastal area', commute:'45 min to Ukunda'},
  stay2:{area:'Amboseli',   avgPsm:'14K/night',chg:'+6.1%',trend:'up',yields:'11.2%',schools:'Safari area',  commute:'60 min to Namanga'},
  land1:{area:'Ruaka',      avgPsm:'8M/plot',  chg:'+7.8%',trend:'up',yields:'Land appreciation',schools:'3 within 2km',commute:'30 min to CBD'},
  land4:{area:'Ngong Rd',   avgPsm:'12M/acre', chg:'+5.6%',trend:'up',yields:'Land appreciation',schools:'5 within 1km',commute:'20 min to CBD'},
};

var SIM_MAP={
  buy1:['buy5','buy6'],buy2:['buy4','buy7'],buy3:['buy6','buy2'],
  buy4:['buy2','buy7'],buy5:['buy1','buy3'],buy6:['buy1','buy3'],buy7:['buy4','buy2'],
  rent1:['rent4','rent2'],rent2:['rent3','rent6'],rent3:['rent2','buy5'],
  rent4:['rent1','buy7'],rent5:['rent1','rent4'],rent6:['rent2','rent3'],
  stay1:['stay4','stay2'],stay2:['stay3','stay1'],stay3:['stay2','stay5'],
  stay4:['stay1','stay2'],stay5:['stay3','stay2'],
  land1:['land4','land2'],land2:['land5','land1'],land3:['land6','land2'],
  land4:['land1','land2'],land5:['land2','land6'],land6:['land3','land5']
};
 global google */

const PROPS={
  buy1:{n:'5-Bed Garden Villa with Pool',l:'Karen, Nairobi',p:'KES 85,000,000',s:'',bdg:'For Sale',bc:'bbs',ic:'iv',beds:5,baths:4,sz:'480 m²',psm:'178K/m²',ag:'agt-ak',t:'buy',raw:85000000,feat:['Swimming Pool','Servant Quarters','Double Garage','Borehole','Solar Panels','Walled Garden','Smart Security','CCTV']},
  buy2:{n:'Modern 3-Bed Apartment',l:'Westlands, Nairobi',p:'KES 25,000,000',s:'',bdg:'For Sale',bc:'bbs',ic:'imn',beds:3,baths:2,sz:'120 m²',psm:'208K/m²',ag:'agt-jm',t:'buy',raw:25000000,feat:['Gym','Rooftop Terrace','Covered Parking','24/7 Security','Fibre Internet','Generator','Concierge','Lift']},
  buy3:{n:'4-Bed Townhouse',l:'Thika Road, Kiambu',p:'KES 18,500,000',s:'',bdg:'For Sale',bc:'bbs',ic:'itw',beds:4,baths:3,sz:'200 m²',psm:'93K/m²',ag:'agt-cn',t:'buy',raw:18500000,feat:['Enclosed Compound','2 Parking Bays','Generator','CCTV','Fibre Ready','Garden','Guest Toilet','BQ']},
  buy4:{n:'2-Bed Studio Apartment',l:'Kilimani, Nairobi',p:'KES 9,800,000',s:'',bdg:'For Sale',bc:'bbs',ic:'ia',beds:2,baths:2,sz:'75 m²',psm:'131K/m²',ag:'agt-fw',t:'buy',raw:9800000,feat:['City Views','Balcony','Parking','Pool Access','Gym','24/7 Security','Lift','Concierge']},
  buy5:{n:'Coastal 3-Bed Villa',l:'Nyali, Mombasa',p:'KES 42,000,000',s:'',bdg:'For Sale',bc:'bbs',ic:'ib',beds:3,baths:3,sz:'260 m²',psm:'162K/m²',ag:'agt-ak',t:'buy',raw:42000000,feat:['Ocean Views','Private Garden','2 Parking','Solar Power','Borehole','Staff Quarters','CCTV','Sea Access']},
  buy6:{n:'Hillside 4-Bed Home',l:'Limuru, Kiambu',p:'KES 32,000,000',s:'',bdg:'For Sale',bc:'bbs',ic:'im',beds:4,baths:3,sz:'280 m²',psm:'114K/m²',ag:'agt-jm',t:'buy',raw:32000000,feat:['Mountain Views','Large Garden','Fireplace','3 Parking','Borehole','Solar Panels','Study','Playroom']},
  buy7:{n:'Off-plan 2-Bed Apartment',l:'Ruaraka, Nairobi',p:'KES 6,500,000',s:'',bdg:'Off-plan',bc:'bbx',ic:'ia',beds:2,baths:2,sz:'80 m²',psm:'81K/m²',ag:'agt-jm',t:'buy',raw:6500000,feat:['New Build 2027','Flexible Payment Plan','Gym','Rooftop Pool','24/7 Security','Fibre Ready','Lift','Parking']},
  rent1:{n:'2-Bed Apartment',l:'South B, Nairobi',p:'KES 45,000',s:'/mo',bdg:'For Rent',bc:'bbr',ic:'ia',beds:2,baths:1,sz:'85 m²',ag:'agt-cn',t:'rent',raw:45000,feat:['Parking','Watchman','Water Included','Near Amenities','Public Transport','CCTV','Play Area','Clean Compound']},
  rent2:{n:'3-Bed Executive Apartment',l:'Parklands, Nairobi',p:'KES 120,000',s:'/mo',bdg:'For Rent',bc:'bbr',ic:'imn',beds:3,baths:2,sz:'160 m²',ag:'agt-ak',t:'rent',raw:120000,feat:['Pool','Gym','2 Parking','24/7 Security','Fibre Internet','Lift','Concierge','Generator']},
  rent3:{n:'4-Bed Beachfront Villa',l:'Nyali, Mombasa',p:'KES 280,000',s:'/mo',bdg:'For Rent',bc:'bbr',ic:'ims',beds:4,baths:3,sz:'310 m²',ag:'agt-fw',t:'rent',raw:280000,feat:['Ocean Views','Private Pool','Garden','Staff Quarters','Solar','2 Parking','CCTV','Sea Access']},
  rent4:{n:'Studio — Kileleshwa',l:'Kileleshwa, Nairobi',p:'KES 28,000',s:'/mo',bdg:'For Rent',bc:'bbr',ic:'ia',beds:1,baths:1,sz:'42 m²',ag:'agt-jm',t:'rent',raw:28000,feat:['Furnished','Parking','Security','Near CBD','Balcony','Water Incl.','Electricity Incl.','Fibre Ready']},
  rent5:{n:'3-Bed Villa',l:'Kisumu',p:'KES 65,000',s:'/mo',bdg:'For Rent',bc:'bbr',ic:'ik',beds:3,baths:2,sz:'180 m²',ag:'agt-ro',t:'rent',raw:65000,feat:['Lake Views','Garden','Parking','Security','Water','Fibre Ready','BQ','Quiet Compound']},
  rent6:{n:'4-Bed Home — Karen',l:'Karen, Nairobi',p:'KES 220,000',s:'/mo',bdg:'For Rent',bc:'bbr',ic:'iv',beds:4,baths:3,sz:'350 m²',ag:'agt-ak',t:'rent',raw:220000,feat:['Garden','Swimming Pool','2 Parking','Generator','CCTV','Fibre Internet','Staff Quarters','Quiet Area']},
  stay1:{n:'Luxury Beachfront Villa',l:'Diani Beach, Kwale',p:'KES 18,000',s:'/night',bdg:'BnB & Stays',bc:'bby',ic:'id',beds:4,baths:3,sz:'8 guests',nightly:18000,cleanFee:2500,rating:'4.9 (47 reviews)',ag:'agt-fw',t:'stay',feat:['Private Beach','Pool','Chef on Request','Airport Pickup','Snorkelling Gear','Housekeeping','BBQ','Outdoor Shower']},
  stay2:{n:'Safari Lodge — Kilimanjaro View',l:'Amboseli, Kajiado',p:'KES 14,000',s:'/night',bdg:'BnB & Stays',bc:'bby',ic:'iab',beds:3,baths:2,sz:'6 guests',nightly:14000,cleanFee:2000,rating:'4.8 (32 reviews)',ag:'agt-cn',t:'stay',feat:['Wildlife Drives','Pool','Bush Breakfast','Nature Walks','Sundowners','Game Drives','Telescope','Stargazing']},
  stay3:{n:'Mt. Kenya Forest Retreat',l:'Nanyuki, Laikipia',p:'KES 9,500',s:'/night',bdg:'BnB & Stays',bc:'bby',ic:'inn',beds:2,baths:2,sz:'4 guests',nightly:9500,cleanFee:1500,rating:'4.7 (28 reviews)',ag:'agt-jm',t:'stay',feat:['Forest Walks','Fireplace','Mountain Views','Trekking','Bird Watching','Organic Garden','Sauna','Stargazing']},
  stay4:{n:'Mombasa Old Town Riad',l:'Old Town, Mombasa',p:'KES 7,500',s:'/night',bdg:'BnB & Stays',bc:'bby',ic:'ims',beds:2,baths:1,sz:'4 guests',nightly:7500,cleanFee:1000,rating:'4.6 (19 reviews)',ag:'agt-fw',t:'stay',feat:['Rooftop Terrace','A/C','Historic Views','Daily Breakfast','City Tours','Near Fort Jesus','Cultural Experience','Secure Parking']},
  stay5:{n:'Naivasha Lake House',l:'Naivasha, Nakuru',p:'KES 11,000',s:'/night',bdg:'BnB & Stays',bc:'bby',ic:'ims',beds:3,baths:2,sz:'6 guests',nightly:11000,cleanFee:1800,rating:'4.7 (22 reviews)',ag:'agt-dk',t:'stay',feat:['Lake Views','Kayaks & Canoes','Fishing Gear','Bonfire Area','BBQ','Generator','Solar Water Heater','Private Jetty']},
  // Monthly Stays tab (MEDIUM_STAYS below) reuses these PROPS entries for its
  // Tour/Share buttons -- openVirtualTour2()/openShareModal() both key off
  // PROPS[id], so a mock listing needs an entry here to use either, same as
  // every other mock card in the app. Same ids and figures as MEDIUM_STAYS.
  ms1:{n:'Furnished 2-Bed — Kilimani',l:'Kilimani, Nairobi',p:'KES 4,500',s:'/night',bdg:'BnB & Stays',bc:'bby',ic:'id',beds:2,baths:2,sz:'4 guests',nightly:4500,cleanFee:0,rating:'4.8 (14 reviews)',ag:'agt-fw',t:'stay',feat:['50Mbps WiFi','Ergonomic workspace','Smart TV','Backup power','Secure parking']},
  ms2:{n:'Corporate Suite — Westlands',l:'Westlands, Nairobi',p:'KES 6,500',s:'/night',bdg:'BnB & Stays',bc:'bby',ic:'iab',beds:1,baths:1,sz:'2 guests',nightly:6500,cleanFee:0,rating:'4.9 (21 reviews)',ag:'agt-fw',t:'stay',feat:['80Mbps fibre','KRA receipts','Conference room access','Gym','Concierge']},
  ms3:{n:'3-Bed Family Home — Karen',l:'Karen, Nairobi',p:'KES 8,500',s:'/night',bdg:'BnB & Stays',bc:'bby',ic:'inn',beds:3,baths:2,sz:'6 guests',nightly:8500,cleanFee:0,rating:'4.9 (9 reviews)',ag:'agt-fw',t:'stay',feat:['Garden','Swimming pool','Staff quarters','Safe neighbourhood',"Near int'l schools"]},
  ms4:{n:'Studio — Kileleshwa',l:'Kileleshwa, Nairobi',p:'KES 3,200',s:'/night',bdg:'BnB & Stays',bc:'bby',ic:'ims',beds:1,baths:1,sz:'2 guests',nightly:3200,cleanFee:0,rating:'4.6 (11 reviews)',ag:'agt-fw',t:'stay',feat:['40Mbps WiFi','Furnished','Near CBD','Balcony','Secure compound']},
  land1:{n:'Prime Residential Plot',l:'Ruaka, Kiambu',p:'KES 8,000,000',s:'',bdg:'Land',bc:'bbl',ic:'il',beds:null,baths:null,sz:'1/8 Acre',ag:'agt-jm',t:'land',raw:8000000,zoning:'Residential',feat:['Ready Title Deed','All-Weather Road','Electricity','Water Access','Serene Area','Near Schools','Build Ready','Fenced']},
  land2:{n:'2-Acre Agricultural Land',l:'Juja, Kiambu',p:'KES 4,500,000',s:'',bdg:'Land',bc:'bbl',ic:'ip',beds:null,baths:null,sz:'2 Acres',ag:'agt-cn',t:'land',raw:4500000,zoning:'Agricultural',feat:['Ready Title','Borehole','Fertile Soil','River Access','Farm Road','Near Highway','Electricity Nearby','Horticulture']},
  land3:{n:'Beachside Commercial Plot',l:'Malindi, Kilifi',p:'KES 22,000,000',s:'',bdg:'Land',bc:'bbl',ic:'id',beds:null,baths:null,sz:'0.5 Acres',ag:'agt-fw',t:'land',raw:22000000,zoning:'Commercial',feat:['Ocean Frontage','Ready Title','Commercial Zone','Tourism Zone','High ROI','Road Frontage','Electricity','High Demand']},
  land4:{n:'1-Acre Residential Plot',l:'Ngong Road, Nairobi',p:'KES 12,000,000',s:'',bdg:'Land',bc:'bbl',ic:'il',beds:null,baths:null,sz:'1 Acre',ag:'agt-ak',t:'land',raw:12000000,zoning:'Residential',feat:['Ready Title','Tarmac Road','Electricity','Water','Gated Estate','Near Mall','Build Ready','Drainage']},
  land5:{n:'5-Acre Farm — Nakuru',l:'Nakuru County',p:'KES 3,200,000',s:'',bdg:'Land',bc:'bbl',ic:'ip',beds:null,baths:null,sz:'5 Acres',ag:'agt-dk',t:'land',raw:3200000,zoning:'Agricultural',feat:['Ready Title','Fertile Land','River Access','Farm Buildings','Electricity','Water Borehole','Near Nakuru Town','Ideal for Dairy']},
  land6:{n:'Commercial Plot — CBD',l:'Kisumu CBD',p:'KES 18,500,000',s:'',bdg:'Land',bc:'bbl',ic:'ik',beds:null,baths:null,sz:'0.25 Acres',ag:'agt-ro',t:'land',raw:18500000,zoning:'Commercial',feat:['CBD Location','Ready Title','High Footfall','Road Frontage','Ideal for Retail','Electricity','Water','Drainage']}
};

const AGENTS={
  'agt-ak':{i:'AK',n:'Amina Kamau',tx:'Senior Property Consultant',loc:'Nairobi',avc:'a1',cov:'ac1',sales:48,r:'4.9',exp:'8 yrs',tags:['Karen','Westlands','Luxury'],phone:'+254 711 234 567'},
  'agt-jm':{i:'JM',n:'James Mutua',tx:'Investment Specialist',loc:'Nairobi',avc:'a2',cov:'ac4',sales:61,r:'4.8',exp:'11 yrs',tags:['Kilimani','Kiambu','Off-plan'],phone:'+254 722 345 678'},
  'agt-cn':{i:'CN',n:"Charles Ndung'u",tx:'Residential Sales Agent',loc:'Nairobi',avc:'a3',cov:'ac2',sales:35,r:'4.7',exp:'5 yrs',tags:['Thika Rd','Ruiru','Land'],phone:'+254 733 456 789'},
  'agt-fw':{i:'FW',n:'Fatuma Wanjiku',tx:'Coastal Property Expert',loc:'Mombasa',avc:'a4',cov:'ac5',sales:42,r:'4.9',exp:'9 yrs',tags:['Nyali','Diani','Villas'],phone:'+254 744 567 890'},
  'agt-ro':{i:'RO',n:'Ruth Ochieng',tx:'Commercial Specialist',loc:'Kisumu',avbg:'#6A4C93',cov:'ac3',sales:27,r:'4.6',exp:'6 yrs',tags:['Kisumu','Commercial'],phone:'+254 755 678 901'},
  'agt-dk':{i:'DK',n:'David Kiplagat',tx:'Land & Agricultural Consultant',loc:'Nakuru',avbg:'#E76F51',cov:'ac6',sales:53,r:'4.8',exp:'12 yrs',tags:['Nakuru','Eldoret','Farmland'],phone:'+254 766 789 012'}
};

// SVCS (mock category array) and PROVS (mock provider array powering the
// old "Contact Provider" fake tel-call toast) were retired as part of the
// P0 fake-payment fix -- see loadBookProviders()/renderProviders() and
// contactProvider(), which use the real /api/services/market/providers
// data everywhere a mock used to stand in for it.

let wishlist=new Set(), _mpType='', _stayId=null, _rentId=null;
let _activeBooking=null, _cancelBookingId=null;

function avH(ag,sz){sz=sz||26;if(ag.avbg)return`<div style="width:${sz}px;height:${sz}px;border-radius:50%;background:${ag.avbg};display:flex;align-items:center;justify-content:center;font-size:${Math.round(sz*.38)}px;font-weight:700;color:#fff;">${ag.i}</div>`;return`<div class="av ${ag.avc}" style="width:${sz}px;height:${sz}px;font-size:${Math.round(sz*.38)}px;">${ag.i}</div>`;}
function fmt(n){return'KES '+Math.round(n).toLocaleString();}
function fmtM(n){return n>=1e6?(n/1e6).toFixed(1)+'M':n>=1e3?(n/1e3).toFixed(0)+'K':n.toLocaleString();}

const VERIFIED_IDS=new Set(['buy1','buy2','buy5','stay1','stay2','land1','land4','rent2','rent3']);
// Verification tier: gold=fully verified (title+agent), blue=agent verified, green=owner listed
const VERIF_TIER={'buy1':'pro','buy2':'pro','buy5':'pro','stay1':'pro','stay2':'gov',
  'land1':'pro','land4':'gov','rent2':'pro','rent3':'own'};

function getVerifBadge(id){
  var tier=VERIF_TIER[id];
  if(!tier) return '';
  if(tier==='pro') return '<div class="vbdg-pro">🏅 Premium Verified</div>';
  if(tier==='gov') return '<div class="vbdg-gov">🔵 Agency Verified</div>';
  if(tier==='own') return '<div class="vbdg-own">✓ Owner Listed</div>';
  return '';
}
// Helper: get data-pid from closest card ancestor
function getPid(el){
  var c=el.closest('[data-pid]');
  return c?c.dataset.pid:'';
}

function pCard(id){
  var p=PROPS[id]; if(!p) return '';
  var ag=AGENTS[p.ag]; if(!ag) return '';
  var sv=wishlist.has(id);
  var cta=p.t==='stay'?'Book':p.t==='rent'?'Enquire':p.t==='land'?'Enquire':'View';
  var actMap={stay:'OS_stay',rent:'ORent',land:'OLand',buy:'OBuy'};
  var actFn=actMap[p.t]||'OProp';
  var foot=p.rating
    ? '<span style="font-size:11px;color:#2A9D8F;font-weight:600;">⭐ '+p.rating+'</span>'
    : '<div class="pag">'+avH(ag,26)+'<div class="agn">'+ag.n+'</div></div>';
  var verBdg=getVerifBadge(id);
  var srcBdg=p.bc==='bbx'
    ? '<span class="listing-src" style="background:#FDF5E6;color:#633806;margin-bottom:5px;">🏗️ Off-plan</span>'
    : '<span class="listing-src src-agent" style="margin-bottom:5px;">👤 Agent</span>';
  var specs='';
  if(p.beds)  specs+='<span class="psp">🛏 '+p.beds+'</span>';
  if(p.baths) specs+='<span class="psp">🚿 '+p.baths+'</span>';
  specs+='<span class="psp">📐 '+p.sz+'</span>';
  if(p.psm)   specs+='<span class="psp">'+p.psm+'</span>';
  return '<div class="pc" data-pid="'+id+'">'
    +'<div class="pi '+p.ic+'" style="position:relative;">'
      +'<div class="plbl">'+p.l.split(',')[0]+'</div>'
      +'<div class="pbdg '+p.bc+'">'+p.bdg+'</div>'
      +'<div class="pfv" id="fv-'+id+'" onclick="event.stopPropagation();tFav(getPid(this))">'+(sv?'♥':'♡')+'</div>'
    +'</div>'
    +'<div class="pb">'
      +verBdg+srcBdg
      +'<div class="pn">'+p.n+'</div>'
      +'<div class="plc">📍 '+p.l+'</div>'
      +'<div class="pp">'+p.p+(p.s?'<span>'+p.s+'</span>':'')+'</div>'
      +'<div class="ps">'+specs+'</div>'
      +'<div class="pf">'
        +foot
        +'<div style="display:flex;gap:5px;align-items:center;">'
          +'<button class="wa-btn" onclick="event.stopPropagation();waChat(getPid(this))" >WhatsApp</button>'
          +'<button class="pcta" onclick="'+actFn+'(getPid(this))">'+cta+'</button>'
        +'</div>'
      +'</div>'
      +'<div style="display:flex;gap:6px;padding:6px 14px 12px;margin-top:-4px;">'
        +'<button class="btn bg" style="flex:1;justify-content:center;font-size:11px;padding:5px 0;" onclick="event.stopPropagation();openVirtualTour2(getPid(this))">🏠 Tour</button>'
        +'<button class="btn bg" style="flex:1;justify-content:center;font-size:11px;padding:5px 0;" onclick="event.stopPropagation();openShareModal(getPid(this))">📤 Share</button>'
      +'</div>'
    +'</div>'
  +'</div>';
}

function rg(ids,el){const e=document.getElementById(el);if(e){e.innerHTML=ids.map(pCard).join('');if(typeof applyCurrencyToPrices==='function')applyCurrencyToPrices();}}

function renderAll(){
  renderHomePage();
  renderServicesPage();
  if(typeof PROPS==='undefined'||typeof AGENTS==='undefined')return;
  loadListingsGrid('g-home', 'buy', null, {limit:3}, 'listings');
  loadListingsGrid('g-home-stays', 'stay', null, {limit:3}, 'stays');
  // g-props/g-stays/g-land are intentionally NOT boot-populated here --
  // they're loaded on demand the moment their page is actually shown, by
  // setTgl() (Properties) and the SP() page-show hooks (Land, Stays).
  loadBookProviders(); renderAgents();
  renderHomeAgents(); renderWish(); renderRecentlyViewed();
  renderDecor(); renderRequests(); renderMsgThreads();
  loadPlatformStats();
}

// WI-22. Fills the homepage hero tiles, the browse-by-category counts and the
// About page's "By the numbers" cards from GET /api/platform/stats.
//
// All of these were previously hardcoded marketing figures that no code
// produced -- "3,200+ Properties Listed", "820+ Verified agents", per-category
// counts of 1,240/980/340/640 -- sitting under headings that presented them as
// measured ("The data speaks for itself").
//
// On failure the placeholders stay as "—" rather than falling back to a
// number. A dash reads as "not loaded"; a wrong number reads as fact, and the
// whole point of this work item is that a user cannot tell the difference.
//
// Targets are marked with data-platform-stat="<key>" rather than ids, because
// the same figures appear in more than one place (the About *page* in
// index.html and the About *modal* built by openAbout()) and ids have to be
// unique. The last response is cached so a lazily-created modal can be filled
// the moment it's built, without refetching.
let PLATFORM_STATS = null;

function applyPlatformStats(){
  if(!PLATFORM_STATS) return;
  var byType = PLATFORM_STATS.listings_by_type || {};
  var values = {
    listings_total:   PLATFORM_STATS.listings_total,
    verified_agents:  PLATFORM_STATS.verified_agents,
    counties_covered: PLATFORM_STATS.counties_covered,
    buy:  byType.buy,
    rent: byType.rent,
    stay: byType.stay,
    land: byType.land,
  };
  document.querySelectorAll('[data-platform-stat]').forEach(function(el){
    var v = values[el.dataset.platformStat];
    if (v != null) el.textContent = Number(v).toLocaleString();
  });
}

async function loadPlatformStats(){
  try {
    var res = await fetch('/api/platform/stats');
    if(!res.ok) return;
    PLATFORM_STATS = await res.json();
    applyPlatformStats();
  } catch(err){
    console.error('Failed to load platform stats:', err);
  }
}

// renderSvcs()/renderProvs() (mock SVCS/PROVS arrays, fake "Contact
// Provider" toast, fake M-Pesa PIN modal) retired -- the "Book a Service"
// tab now renders real providers via loadBookProviders() below, using the
// same /api/services/market/providers data and the same real
// bookProvider()/startStkPayment() flow the "Providers" tab already used.

function renderAgentCard(agent, compact){
  const rawName = agent.name || agent.n || 'Agent';
  const name = escapeHtml(rawName);
  const title = escapeHtml(agent.title || agent.tx || agent.agency_name || 'Real Estate Agent');
  const location = escapeHtml(agent.location || agent.loc || 'Kenya');
  // WI-22: this used to fall back to '4.8' when an agent had no rating. The
  // agents.rating column defaults to 0, so `agent.rating || '4.8'` gave every
  // newly-verified real agent a fabricated 4.8-star score on their public
  // card. A real agent with no ratings yet now shows no star block at all --
  // "unrated" is a true and perfectly readable state, and inventing a flattering
  // score misleads the buyer who is choosing between agents on exactly that number.
  const ratingNum = Number(agent.rating != null ? agent.rating : agent.r);
  const rating = Number.isFinite(ratingNum) && ratingNum > 0 ? escapeHtml(String(ratingNum)) : null;
  const sales = agent.sales || agent.listings_count || '—';
  const experience = agent.years_experience || agent.exp || 'Verified';
  let specialties = Array.isArray(agent.specialties)
    ? agent.specialties
    : (typeof agent.specialties === 'string' ? (() => { try { return JSON.parse(agent.specialties); } catch { return []; } })() : []);
  specialties = specialties.map(escapeHtml);
  const initials = (rawName.split(' ').map(s => s[0]).join('').slice(0, 2) || 'AG').toUpperCase();
  const phone = agent.phone ? `📞 ${escapeHtml(agent.phone)}` : '';
  const compactButtons = compact
    ? `<div style="display:flex;gap:6px;padding:6px 14px 12px;margin-top:-4px;"><button class="btn bg" style="flex:1;justify-content:center;font-size:11px;padding:5px 0;" onclick="event.stopPropagation();openVirtualTour2('${name}')">🏠 Tour</button><button class="btn bg" style="flex:1;justify-content:center;font-size:11px;padding:5px 0;" onclick="event.stopPropagation();openShareModal('${name}')">📤 Share</button></div>`
    : '';
  return `<div class="agc"><div class="agcv" style="background:linear-gradient(135deg,#C8A84B,#0F0F0D);"></div><div class="agb"><div style="width:58px;height:58px;border-radius:50%;background:var(--dark);display:flex;align-items:center;justify-content:center;font-size:19px;font-weight:700;color:#fff;border:3px solid var(--sur);position:absolute;top:-29px;left:16px;">${initials}</div><div class="agi"><div class="agn2">${name}</div><div class="agt">${title} · ${location}</div><div class="agm"><div class="agmi"><strong>${sales}</strong> Sales</div>${rating ? `<div class="agmi"><strong>⭐ ${rating}</strong></div>` : `<div class="agmi" style="color:var(--stone);">Not yet rated</div>`}<div class="agmi"><strong>${experience}</strong></div></div>${specialties.length ? `<div class="agtgs">${specialties.slice(0,4).map(t=>`<span class="atg">${t}</span>`).join('')}</div>` : ''}${phone ? `<div style="font-size:12px;color:var(--stone);margin-top:8px;">${phone}</div>` : ''}<button class="btn bp" style="width:100%;justify-content:center;font-size:12px;padding:8px;margin-top:10px;" onclick="OAgent(${JSON.stringify(agent).replace(/\"/g,'&quot;')})">Contact Agent</button>${compactButtons}</div></div></div>`;
}

// Real verified agents from /api/agents, kept so the AI assistant can name
// actual agents instead of the six fictional ones in the AGENTS demo object.
let REAL_AGENTS_CACHE = [];

async function renderAgents(){
  const el = document.getElementById('g-agents');
  if(!el) return;
  try {
    const res = await fetch('/api/agents?limit=24');
    if(res.ok){
      const agents = await res.json();
      if(Array.isArray(agents) && agents.length){
        REAL_AGENTS_CACHE = agents;
        el.innerHTML = agents.map(agent => renderAgentCard(agent, false)).join('');
        return;
      }
    }
  } catch(err){ console.error('Failed to load verified agents:', err); }
  // No fake-agent fallback. This used to re-render the six fictional AGENTS
  // entries -- fabricated names, phone numbers, sales counts and ratings --
  // whenever /api/agents failed or came back empty. (It was already
  // unreachable: AGENTS is an object, so `!AGENTS.length` was always true and
  // the guard returned first. Removed rather than left as a trap for whoever
  // eventually turns AGENTS into an array.) An empty agent list is a real
  // state and says so.
  el.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:40px;color:var(--stone);">Unable to load agents right now — check your connection.</div>';
}

async function renderHomeAgents(){
  const el=document.getElementById('g-home-agents');
  if(!el) return;
  try {
    const res = await fetch('/api/agents?limit=3');
    if(res.ok){
      const agents = await res.json();
      if(Array.isArray(agents) && agents.length){
        if(!REAL_AGENTS_CACHE.length) REAL_AGENTS_CACHE = agents;
        el.innerHTML = agents.slice(0,3).map(agent => renderAgentCard(agent, true)).join('');
        return;
      }
    }
  } catch(err){ console.error('Failed to load home agents:', err); }
  // Same retired fake-agent fallback as renderAgents() above -- on the home
  // page the section simply stays empty rather than showing invented people.
  el.innerHTML = '';
}

async function renderWish(){
  var e=document.getElementById('g-wish'), em=document.getElementById('wl-emp');
  if(!e) return;
  var realRows = [];
  var token = localStorage.getItem('omari_token');
  if(token){
    try{
      var res = await fetch('/api/saved-properties', {headers:{Authorization:'Bearer '+token}});
      if(res.ok) realRows = await res.json();
    } catch(err){ console.error('Failed to load saved properties:', err); }
  }
  realRows.forEach(function(r){ REAL_PROPERTIES_CACHE[r.id]=r; });
  if(realRows.length===0 && wishlist.size===0){ e.innerHTML=''; if(em) em.style.display='block'; return; }
  if(em) em.style.display='none';
  e.innerHTML = realRows.map(realPropCard).join('') + [...wishlist].map(pCard).join('');
  if(typeof applyCurrencyToPrices==='function') applyCurrencyToPrices();
}

function tFav(id){const sv=wishlist.has(id);sv?wishlist.delete(id):wishlist.add(id);document.querySelectorAll(`#fv-${id}`).forEach(el=>{el.textContent=wishlist.has(id)?'♥':'♡';el.style.color=wishlist.has(id)?'#E63946':'';});T(sv?'Removed from saved properties':'Saved to your wishlist ♥');if(document.getElementById('wishlist').classList.contains('act'))renderWish();
  if(typeof updateAccSaved==="function") updateAccSaved();
}

function setTgl(m){
  document.getElementById('tg-buy').classList.toggle('on',m==='buy');
  document.getElementById('tg-rent').classList.toggle('on',m==='rent');
  var county = PROPERTY_COUNTY_FILTER;
  var titleBase = m==='buy' ? 'Buy' : 'Rent';
  document.getElementById('prop-title').innerHTML = county ? titleBase+' Properties in <span>'+county+'</span>' : titleBase+' <span>Properties</span>';
  document.getElementById('prop-sub').textContent = county
    ? (m==='buy' ? 'Properties for sale in '+county : 'Rentals in '+county)
    : (m==='buy' ? 'Residential & commercial properties across Kenya' : 'Monthly & long-term rentals across Kenya');
  var path = '/for-'+(m==='buy'?'sale':'rent')+(county?'/'+slugifyCounty(county):'');
  if(window.location.pathname!==path) window.history.pushState({id:'properties',mode:m,county:county}, '', path);
  updatePageMeta('properties', {mode:m, county:county});
  loadRealProperties(m, county);
}

// ── Real, county-filterable Properties grid (replaces the mock PROPS grid
// for this one page — Land/Stays/Home-featured/Wishlist are unchanged) ──
let REAL_PROPERTIES_CACHE = {};
let SAVED_LISTING_IDS = new Set();

function realPropCard(row){
  const id = safeInteger(row.id);
  if (id === null) return '';
  row = {
    ...row,
    id,
    title: escapeHtml(row.title),
    town: escapeHtml(row.town),
    area: escapeHtml(row.area),
    county: escapeHtml(row.county),
    size: escapeHtml(row.size),
    agent_name: escapeHtml(row.agent_name),
    cover_photo: safeAssetUrl(row.cover_photo),
  };
  var loc = (row.town||row.area||'') + (row.county ? ', '+row.county : '');
  var priceLabel = 'KES '+Number(row.price).toLocaleString()+(row.type==='rent'?'<span>/mo</span>':row.type==='stay'?'<span>/night</span>':'');
  var specs='';
  if(row.bedrooms)  specs+='<span class="psp">🛏 '+row.bedrooms+'</span>';
  if(row.bathrooms) specs+='<span class="psp">🚿 '+row.bathrooms+'</span>';
  if(row.size)      specs+='<span class="psp">📐 '+row.size+'</span>';
  var waDigits = normalizeKenyanPhone(row.agent_phone);
  var badgeText = row.type==='rent' ? 'For Rent' : row.type==='land' ? 'Land' : row.type==='stay' ? 'BnB & Stays' : 'For Sale';
  var badgeClass = row.type==='rent' ? 'bbr' : row.type==='land' ? 'bbl' : row.type==='stay' ? 'bby' : 'bbs';
  var realActMap = {stay:{label:'Book', fn:'OS_stay'}, rent:{label:'Enquire', fn:'ORent'}, buy:{label:'Schedule Viewing', fn:'OBuy'}, land:{label:'Enquire', fn:'ORealLand'}};
  var realAction = realActMap[row.type];
  var actionBtn = realAction ? '<button class="pcta" onclick="event.stopPropagation();'+realAction.fn+'('+row.id+')">'+realAction.label+'</button>' : '';
  return '<div class="pc" data-pid="'+row.id+'" onclick="showRealListingQuickView('+row.id+')">'
    +'<div class="pi" style="position:relative;background:var(--sur2);display:flex;align-items:center;justify-content:center;font-size:32px;overflow:hidden;">'
      +(row.cover_photo ? '<img src="'+row.cover_photo+'" style="width:100%;height:100%;object-fit:cover;" alt="">' : '🏠')
      +'<div class="plbl">'+(row.town||row.area||row.county||'')+'</div>'
      +'<div class="pbdg '+badgeClass+'">'+badgeText+'</div>'
      +'<div class="pfv" id="rfv-'+row.id+'" onclick="event.stopPropagation();toggleSavedListing('+row.id+')">'+(SAVED_LISTING_IDS.has(row.id)?'♥':'♡')+'</div>'
      +'<div class="pgal">'
        +'<div class="pgal-btn" onclick="event.stopPropagation();openRealPropertyGallery('+row.id+',0)" title="Photo Tour">🏠</div>'
        +'<div class="pgal-btn" onclick="event.stopPropagation();openShareModal('+row.id+')" title="Share">📤</div>'
      +'</div>'
    +'</div>'
    +'<div class="pb">'
      +'<span class="listing-src src-agent" style="margin-bottom:5px;">👤 Agent</span>'
      +'<div class="pn">'+row.title+(row.verification_tier === 'verified' ? ' <span style="background:#2A9D8F;color:#fff;border-radius:10px;padding:1px 8px;font-size:10.5px;">✓ VERIFIED</span>' : '')+'</div>'
      +'<div class="plc">📍 '+loc+'</div>'
      +'<div class="pp">'+priceLabel+'</div>'
      +'<div class="ps">'+specs+'</div>'
      +'<div class="pf">'
        +(row.agent_name ? '<div class="pag"><div class="agn">'+row.agent_name+'</div></div>' : '<span></span>')
        +'<div style="display:flex;gap:5px;align-items:center;">'
          +(waDigits ? '<a class="wa-btn" href="https://wa.me/'+waDigits+'" target="_blank" rel="noopener" onclick="event.stopPropagation()">WhatsApp</a>' : '')
          +actionBtn
          +'<button class="pcta" onclick="event.stopPropagation();showRealListingQuickView('+row.id+')">View</button>'
        +'</div>'
      +'</div>'
    +'</div>'
  +'</div>';
}

var _rvId = null;

function showRealListingQuickView(id){
  var row = REAL_PROPERTIES_CACHE[id];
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
  document.getElementById('rv-price').textContent = priceLabel;
  document.getElementById('rv-loc').textContent = '📍 '+(row.town||row.area||'')+(row.county?', '+row.county:'');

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

  document.getElementById('rv-desc').textContent = row.description || 'No description provided for this listing yet.';

  var agentEl = document.getElementById('rv-agent');
  var waDigits = normalizeKenyanPhone(row.agent_phone);
  if(row.agent_name){
    agentEl.innerHTML = '<div style="width:36px;height:36px;border-radius:50%;background:var(--dark);color:var(--gold);display:flex;align-items:center;justify-content:center;font-weight:700;font-size:13px;flex-shrink:0;">'+escapeHtml(row.agent_name).charAt(0).toUpperCase()+'</div>'
      +'<div style="flex:1;min-width:0;"><div style="font-weight:600;font-size:13px;">'+escapeHtml(row.agent_name)+(row.verification_tier==='verified'?' <span style="color:#2A9D8F;">✓</span>':'')+'</div><div style="font-size:11.5px;color:var(--stone);">Listing Agent</div></div>'
      +(waDigits ? '<a class="wa-btn" href="https://wa.me/'+waDigits+'" target="_blank" rel="noopener">WhatsApp</a>' : '');
  } else {
    agentEl.innerHTML = '';
  }

  var realActMap = {stay:{label:'📅 Book Now', fn:OS_stay}, rent:{label:'💬 Enquire', fn:ORent}, buy:{label:'📅 Schedule Viewing', fn:OBuy}, land:{label:'💬 Enquire', fn:ORealLand}};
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

// ── Real property photo gallery ("Tour") — the listing's actual uploaded
// photos in a lightbox, not the legacy mock tour's simulated rooms. Built on
// Swiper (loaded via CDN in index.html) for real touch drag, momentum, and
// pinch/double-tap zoom -- the old version was a single <img> swapped by
// hand, with no touch gesture support at all. ─────────────────────────────
var _rgMainSwiper = null;
var _rgThumbsSwiper = null;

function openRealPropertyGallery(id, startIdx){
  var row = REAL_PROPERTIES_CACHE[id];
  if(!row) return;
  var photos = (Array.isArray(row.photos) ? row.photos : []).map(safeAssetUrl).filter(Boolean);
  var cover = safeAssetUrl(row.cover_photo);
  if(cover && photos.indexOf(cover) === -1) photos.unshift(cover);
  if(!photos.length){ T('No photos have been uploaded for this listing yet'); return; }
  document.getElementById('rg-title').textContent = row.title;

  // Rebuilt fresh per open since the photo set differs per listing --
  // destroy any previous instance first so repeated opens never leak
  // listeners or leave stale slides behind.
  if(_rgMainSwiper){ _rgMainSwiper.destroy(true, true); _rgMainSwiper=null; }
  if(_rgThumbsSwiper){ _rgThumbsSwiper.destroy(true, true); _rgThumbsSwiper=null; }

  document.getElementById('rg-main-wrapper').innerHTML = photos.map(function(url){
    return '<div class="swiper-slide"><div class="swiper-zoom-container"><img src="'+url+'" alt=""></div></div>';
  }).join('');
  document.getElementById('rg-thumbs-wrapper').innerHTML = photos.map(function(url){
    return '<div class="swiper-slide"><img src="'+url+'" alt=""></div>';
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

// Inline onclick="" attributes execute in global scope and can't see a
// module-scoped var like _rvId directly (app.js is an ES module) -- these
// small wrappers close over it instead of exposing the variable itself.
function rvOpenGallery(){ if(_rvId != null) openRealPropertyGallery(_rvId, 0); }
function rvOpenShare(){ if(_rvId != null) openShareModal(_rvId); }

function trackRealListingView(id){
  var token = localStorage.getItem('omari_token');
  if(!token) return;
  fetch('/api/recently-viewed', {
    method:'POST',
    headers:{'Content-Type':'application/json', Authorization:'Bearer '+token},
    body: JSON.stringify({listing_id:id}),
  }).catch(function(err){ console.error('Failed to track view:', err); });
}

async function toggleSavedListing(id){
  if(!window.currentUser){ T('Sign in to save properties'); SP('signin'); return; }
  var wasSaved = SAVED_LISTING_IDS.has(id);
  if(wasSaved) SAVED_LISTING_IDS.delete(id); else SAVED_LISTING_IDS.add(id);
  refreshSavedHeartIcons();
  var token = localStorage.getItem('omari_token');
  try{
    var res = await fetch('/api/saved-properties'+(wasSaved?'/'+id:''), {
      method: wasSaved ? 'DELETE' : 'POST',
      headers: Object.assign({Authorization:'Bearer '+token}, wasSaved?{}:{'Content-Type':'application/json'}),
      body: wasSaved ? undefined : JSON.stringify({listing_id:id}),
    });
    if(!res.ok) throw new Error('save failed');
    T(wasSaved?'Removed from saved properties':'Saved to your wishlist ♥');
    if(document.getElementById('wishlist') && document.getElementById('wishlist').classList.contains('act')) renderWish();
  } catch(err){
    if(wasSaved) SAVED_LISTING_IDS.add(id); else SAVED_LISTING_IDS.delete(id);
    refreshSavedHeartIcons();
    T('Unable to update saved properties — check your connection');
  }
}
window.toggleSavedListing = toggleSavedListing;

async function loadSavedListingIdsCache(){
  var token = localStorage.getItem('omari_token');
  if(!token){ SAVED_LISTING_IDS = new Set(); return; }
  try{
    var res = await fetch('/api/saved-properties/ids', { headers:{Authorization:'Bearer '+token} });
    if(res.ok) SAVED_LISTING_IDS = new Set(await res.json());
  } catch(err){ console.error('Failed to load saved listing ids:', err); }
}

function refreshSavedHeartIcons(){
  document.querySelectorAll('[id^="rfv-"]').forEach(function(el){
    var id = Number(el.id.slice(4));
    var sv = SAVED_LISTING_IDS.has(id);
    el.textContent = sv?'♥':'♡';
    el.style.color  = sv?'#E63946':'';
  });
}

async function loadListingsGrid(gridId, mode, county, extra, emptyNoun){
  var grid = document.getElementById(gridId);
  if(!grid) return;
  grid.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try{
    var limit = (extra && extra.limit) ? extra.limit : 50;
    var qs = 'type='+encodeURIComponent(mode)+(county?'&county='+encodeURIComponent(county):'')+'&limit='+limit;
    if(extra){
      if(extra.min_price) qs += '&min_price='+encodeURIComponent(extra.min_price);
      if(extra.max_price) qs += '&max_price='+encodeURIComponent(extra.max_price);
      if(extra.beds)      qs += '&beds='+encodeURIComponent(extra.beds);
    }
    var res = await fetch('/api/listings?'+qs);
    var data = res.ok ? await res.json() : {data:[]};
    var rows = data.data || [];
    rows.forEach(function(r){ REAL_PROPERTIES_CACHE[r.id]=r; });
    grid.innerHTML = rows.length
      ? rows.map(realPropCard).join('')
      : '<div style="grid-column:1/-1;text-align:center;padding:40px;color:var(--stone);">No '+(emptyNoun||'listings')+' found'+(county?' in '+county:'')+' yet.</div>';
    if(typeof applyCurrencyToPrices==='function') applyCurrencyToPrices();
  } catch(err){
    console.error('Failed to load '+gridId+':', err);
    grid.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:40px;color:var(--stone);">Unable to load listings — check your connection.</div>';
  }
}

async function loadRealProperties(mode, county, extra){
  return loadListingsGrid('g-props', mode, county, extra, mode==='rent'?'rentals':'listings');
}
window.showRealListingQuickView = showRealListingQuickView;

function OM2(id){document.getElementById(id).classList.add('op');document.body.style.overflow='hidden';}
function CM(id){document.getElementById(id).classList.remove('op');document.body.style.overflow='';}
document.querySelectorAll('.mo').forEach(o=>o.addEventListener('click',e=>{if(e.target===o)CM(o.id);}));
document.addEventListener('keydown',e=>{if(e.key==='Escape')document.querySelectorAll('.mo.op').forEach(m=>CM(m.id));});

function OProp(id){
  const p=PROPS[id];if(!p)return;
  const ag=AGENTS[p.ag];
  document.getElementById('mp-t').textContent=p.n;
  document.getElementById('mp-img').className='mpi '+p.ic;
  document.getElementById('mp-price').textContent=p.p+(p.s||'');
  document.getElementById('mp-loc2').textContent='📍 '+p.l;
  document.getElementById('mp-bdg').textContent=p.bdg;
  document.getElementById('mp-bdg').className='pbdg '+p.bc;
  const specs=[p.beds&&{l:'Beds',v:p.beds},p.baths&&{l:'Baths',v:p.baths},{l:'Size',v:p.sz},p.psm&&{l:'Price/m²',v:p.psm},p.zoning&&{l:'Zoning',v:p.zoning},p.rating&&{l:'Rating',v:'⭐ '+p.rating}].filter(Boolean);
  document.getElementById('mp-specs').innerHTML=specs.map(s=>`<div class="msp"><div class="msl">${s.l}</div><div class="msv">${s.v}</div></div>`).join('');
  document.getElementById('mp-feats').innerHTML=(p.feat||[]).map(f=>`<div class="mf"><span style="color:var(--gold);font-weight:700;">✓</span> ${f}</div>`).join('');
  let calcHTML='';
  if(p.t==='buy'&&p.raw){calcHTML=`<div class="ms">Quick Mortgage Estimate</div><div class="calcbox" style="margin-bottom:0;"><div class="calcrow"><label>Down payment (%)</label><input type="number" value="20" min="10" max="80" id="qm-dp" oninput="qCalc('${id}')" style="width:100px;padding:6px 9px;border:1px solid var(--bdr);border-radius:7px;font-family:'DM Sans',sans-serif;font-size:13px;"></div></div><div style="display:flex;gap:10px;margin-top:8px;flex-wrap:wrap;"><div style="background:var(--dark);color:var(--cream);border-radius:8px;padding:8px 14px;font-size:12px;"><div style="color:var(--sl);font-size:10px;margin-bottom:2px;">EST. MONTHLY</div><div id="qm-m" style="font-weight:700;font-family:'Playfair Display',serif;font-size:15px;">—</div></div><div style="background:var(--dark);color:var(--cream);border-radius:8px;padding:8px 14px;font-size:12px;"><div style="color:var(--sl);font-size:10px;margin-bottom:2px;">LOAN AMOUNT</div><div id="qm-l" style="font-weight:700;font-family:'Playfair Display',serif;font-size:15px;">—</div></div><button class="btn bg" style="font-size:12px;align-self:center;" onclick="CM('m-prop');document.getElementById('mg-price').value=${p.raw};calcMortg();OM2('m-mortg')">Full calculator →</button></div>`;setTimeout(()=>qCalc(id),50);}
  if(p.t==='rent'&&p.raw){calcHTML=`<div class="ms">Rental Cost Summary</div><div style="display:flex;gap:8px;flex-wrap:wrap;"><div style="background:var(--dark);color:var(--cream);border-radius:8px;padding:8px 14px;font-size:12px;"><div style="color:var(--sl);font-size:10px;margin-bottom:2px;">MONTHLY RENT</div><div style="font-weight:700;font-family:'Playfair Display',serif;font-size:15px;">${p.p}</div></div><div style="background:var(--dark);color:var(--cream);border-radius:8px;padding:8px 14px;font-size:12px;"><div style="color:var(--sl);font-size:10px;margin-bottom:2px;">DEPOSIT (2 MO)</div><div style="font-weight:700;font-family:'Playfair Display',serif;font-size:15px;">${fmt(p.raw*2)}</div></div><div style="background:var(--dark);color:var(--cream);border-radius:8px;padding:8px 14px;font-size:12px;"><div style="color:var(--sl);font-size:10px;margin-bottom:2px;">ANNUAL COST</div><div style="font-weight:700;font-family:'Playfair Display',serif;font-size:15px;">${fmt(p.raw*12)}<div style=\"display:flex;gap:6px;padding:6px 14px 12px;margin-top:-4px;\"><button class=\"btn bg\" style=\"flex:1;justify-content:center;font-size:11px;padding:5px 0;\" onclick=\"event.stopPropagation();openVirtualTour2(\'${id}\')\">🏠 Tour</button><button class=\"btn bg\" style=\"flex:1;justify-content:center;font-size:11px;padding:5px 0;\" onclick=\"event.stopPropagation();openShareModal(\'${id}\')\">📤 Share</button></div></div></div></div>`;}
  if(p.t==='land'&&p.raw){const sd=p.zoning==='Commercial'?p.raw*.04:p.raw*.02;const lf=p.raw*.01;const ac=p.raw*.03;const tot=p.raw+sd+lf+ac;calcHTML=`<div class="ms">Transaction Cost Estimate</div><div style="display:flex;gap:8px;flex-wrap:wrap;"><div style="background:var(--dark);color:var(--cream);border-radius:8px;padding:8px 14px;font-size:12px;"><div style="color:var(--sl);font-size:10px;margin-bottom:2px;">STAMP DUTY</div><div style="font-weight:700;font-family:'Playfair Display',serif;font-size:15px;">${fmt(sd)}</div></div><div style="background:var(--dark);color:var(--cream);border-radius:8px;padding:8px 14px;font-size:12px;"><div style="color:var(--sl);font-size:10px;margin-bottom:2px;">LEGAL FEES</div><div style="font-weight:700;font-family:'Playfair Display',serif;font-size:15px;">${fmt(lf)}</div></div><div style="background:var(--dark);color:var(--cream);border-radius:8px;padding:8px 14px;font-size:12px;"><div style="color:var(--sl);font-size:10px;margin-bottom:2px;">TOTAL COST</div><div style="font-weight:700;font-family:'Playfair Display',serif;font-size:15px;">${fmt(tot)}<div style=\"display:flex;gap:6px;padding:6px 14px 12px;margin-top:-4px;\"><button class=\"btn bg\" style=\"flex:1;justify-content:center;font-size:11px;padding:5px 0;\" onclick=\"event.stopPropagation();openVirtualTour2(\'${id}\')\">🏠 Tour</button><button class=\"btn bg\" style=\"flex:1;justify-content:center;font-size:11px;padding:5px 0;\" onclick=\"event.stopPropagation();openShareModal(\'${id}\')\">📤 Share</button></div></div></div></div>`;}
  document.getElementById('mp-calc').innerHTML=calcHTML;
  document.getElementById('mp-agent').innerHTML=`<div style="display:flex;align-items:center;gap:11px;">${avH(ag,42)}<div><div style="font-weight:600;font-size:14px;">${ag.n}</div><div style="font-size:11px;color:var(--stone);">${ag.tx} · ${ag.loc}</div><div style="font-size:11px;color:var(--stone);">⭐ ${ag.r} · ${ag.sales} sales · ${ag.phone}<div style=\"display:flex;gap:6px;padding:6px 14px 12px;margin-top:-4px;\"><button class=\"btn bg\" style=\"flex:1;justify-content:center;font-size:11px;padding:5px 0;\" onclick=\"event.stopPropagation();openVirtualTour2(\'${id}\')\">🏠 Tour</button><button class=\"btn bg\" style=\"flex:1;justify-content:center;font-size:11px;padding:5px 0;\" onclick=\"event.stopPropagation();openShareModal(\'${id}\')\">📤 Share</button></div></div></div></div>`;
  const lbl=p.t==='stay'?'Book Stay':p.t==='rent'?'Send Enquiry':p.t==='land'?'Send Enquiry':'Schedule Viewing';
  const act=p.t==='stay'?`CM('m-prop');OS_stay('${id}')`:p.t==='rent'?`CM('m-prop');ORent('${id}')`:p.t==='land'?`CM('m-prop');OLand('${id}')`:p.t==='buy'?`CM('m-prop');OBuy('${id}')`:'';;
  document.getElementById('mp-foot').innerHTML=`<button class="btn bp" style="flex:1;justify-content:center;" onclick="${act}">${lbl}</button><button class="btn bg" onclick="CM('m-prop');OAgent('${p.ag}')">Contact Agent</button><button class="btn bg" onclick="tFav('${id}');this.textContent=wishlist.has('${id}')?'♥ Saved':'♡ Save';">${wishlist.has(id)?'♥ Saved':'♡ Save'}</button>`;

  // ── Neighbourhood data ──────────────────────────────────────────────
  var nb=(typeof NBDATA!=='undefined')?NBDATA[id]:null;
  if(nb){
    var calc=document.getElementById('mp-calc');
    if(calc){
      var dir=nb.trend==='up'?'↑':'↓';
      var ncls=nb.trend==='up'?'tup':'tdn';
      calc.innerHTML+='<div class="ms" style="margin-top:14px;">Neighbourhood — '+nb.area+'</div>'
        +'<div class="nbcard">'
          +'<div class="nbrow"><span>Avg price/m²</span><span>'+nb.avgPsm+'</span></div>'
          +'<div class="nbrow"><span>YoY change</span><span class="'+ncls+'">'+dir+' '+nb.chg+'</span></div>'
          +'<div class="nbrow"><span>Rental yield</span><span>'+nb.yields+'</span></div>'
          +'<div class="nbrow"><span>Schools nearby</span><span>'+nb.schools+'</span></div>'
          +'<div class="nbrow"><span>Commute estimate</span><span>'+nb.commute+'</span></div>'
        +'</div>';
    }
  }
  // ── Similar + Share + VT row (appended to modal once) ───────────────
  var mpFoot=document.getElementById('mp-foot');
  if(mpFoot&&!mpFoot.parentElement.querySelector('[data-opext]')){
    var simMap=(typeof SIM_MAP!=='undefined')?SIM_MAP[id]:null;
    if(simMap&&simMap.length){
      var simDiv=document.createElement('div');
      simDiv.setAttribute('data-opext','1');
      simDiv.style.cssText='width:100%;padding:0 24px 10px;';
      simDiv.innerHTML='<div class="ms" style="margin-bottom:10px;">Similar Properties</div>'
        +'<div style="display:flex;gap:9px;overflow-x:auto;padding-bottom:4px;">'
        +simMap.map(function(sid){
          var sp=PROPS[sid];if(!sp)return'';
          return '<div style="flex:0 0 155px;background:var(--sur2);border-radius:var(--r);overflow:hidden;border:1px solid var(--bdr);cursor:pointer;" onclick="CM(\'m-prop\');OProp(\''+sid+'\')">'
            +'<div class="pi '+sp.ic+'" style="height:78px;"></div>'
            +'<div style="padding:8px;"><div style="font-size:12px;font-weight:600;color:var(--dark);line-height:1.3;margin-bottom:1px;">'+sp.n+'</div>'
            +'<div style="font-size:11px;color:var(--stone);">'+sp.p+(sp.s||'')+'</div></div></div>';
        }).join('')+'</div>';
      mpFoot.parentElement.insertBefore(simDiv,mpFoot);
    }
    var actRow=document.createElement('div');
    actRow.setAttribute('data-opext','1');
    actRow.style.cssText='display:flex;gap:7px;flex-wrap:wrap;width:100%;padding:0 24px 14px;';
        var vtBtn=document.createElement('button');
    vtBtn.className='btn bg';
    vtBtn.style.cssText='font-size:11.5px;padding:7px 12px;';
    vtBtn.textContent='🏠 Virtual Tour';
    vtBtn.dataset.pid=id;
    vtBtn.onclick=function(){CM('m-prop');openVirtualTour2(this.dataset.pid);};
    var shBtn=document.createElement('button');
    shBtn.className='btn bgo';
    shBtn.style.cssText='font-size:11.5px;padding:7px 12px;';
    shBtn.textContent='📤 Share';
    shBtn.dataset.pid=id;
    shBtn.onclick=function(){CM('m-prop');openShareModal(this.dataset.pid);};
    actRow.appendChild(vtBtn);
    actRow.appendChild(shBtn);
    mpFoot.parentElement.insertBefore(actRow,mpFoot);
  }
  // ── Track + open ────────────────────────────────────────────────────
  if(typeof trackView==='function') trackView(id);
  OM2('m-prop');
}

function qCalc(id){
  const p=PROPS[id];if(!p||!p.raw)return;
  const dp=parseFloat(document.getElementById('qm-dp')?.value||20)/100;
  const loan=p.raw*(1-dp);
  const r=0.13/12,n=20*12;
  const m=loan*r*Math.pow(1+r,n)/(Math.pow(1+r,n)-1);
  const me=document.getElementById('qm-m'),le=document.getElementById('qm-l');
  if(me)me.textContent=fmt(m)+'/mo';
  if(le)le.textContent=fmt(loan);
}

function OBuy(id){
  const row=REAL_PROPERTIES_CACHE[id];if(!row)return;
  if(!window.currentUser){ T('Please sign in to schedule a viewing'); SP('signin'); return; }
  _activeBooking={type:'buy',listingId:id};
  document.getElementById('bkb-nm').textContent=row.title;
  document.getElementById('bkb-lc').textContent='📍 '+(row.town||row.area||'')+', '+row.county+' · KES '+Number(row.price).toLocaleString();
  document.getElementById('bkb-date').value=new Date().toISOString().split('T')[0];
  document.getElementById('bkb-time').selectedIndex=0;
  document.getElementById('bkb-ph').value='';
  document.getElementById('bkb-notes').value='';
  OM2('m-book-buy');
}

async function startBuyBooking(){
  if(!window.currentUser){ T('Please sign in to schedule a viewing'); SP('signin'); return; }
  var b=_activeBooking; if(!b||b.type!=='buy') return;
  var date=(document.getElementById('bkb-date')||{}).value;
  var time=(document.getElementById('bkb-time')||{}).value;
  var phone=(document.getElementById('bkb-ph')||{}).value.trim();
  var notes=(document.getElementById('bkb-notes')||{}).value.trim();
  if(!date||!phone){ T('Please fill in a preferred date and phone number'); return; }
  var btn=document.getElementById('bkb-submit-btn');
  if(btn){ btn.disabled=true; btn.textContent='Submitting…'; }
  try{
    var res=await fetch('/api/bookings',{
      method:'POST', headers:{'Content-Type':'application/json', Authorization:'Bearer '+localStorage.getItem('omari_token')},
      body: JSON.stringify({ listing_id:b.listingId, type:'buy', check_in:date,
        notes:'Preferred time: '+time+' · Phone: '+phone+(notes?'\n'+notes:'') }),
    });
    var data=await res.json();
    if(!res.ok){ T(data.error||'Unable to schedule viewing'); return; }
    CM('m-book-buy');
    T('Viewing requested! An agent will confirm shortly ✓');
    if(typeof renderBookings==='function') renderBookings();
  } catch(err){ console.error('Failed to schedule viewing:',err); T('Unable to submit — check your connection'); }
  finally{ if(btn){ btn.disabled=false; btn.textContent='Request Viewing'; } }
}
window.startBuyBooking=startBuyBooking;

// Real Land Enquiry -- P1 report Finding B. The Land page (SP('land')) has
// fetched real listings into #g-land via loadListingsGrid()/realPropCard()
// for a while, but realActMap had no 'land' entry so no action button ever
// rendered, and the legacy OLand(id) below (kept as-is, still used by the
// older PROPS-mock call sites -- property-detail modal, similar-properties,
// map markers) reads from the mock PROPS object, not REAL_PROPERTIES_CACHE,
// so it can't be reused here. Mirrors OBuy/ORent exactly: real listing,
// real _activeBooking, real POST /api/bookings, real CRM lead (see
// server/routes/bookings.js, extended to fire on type:'land' too).
function ORealLand(id){
  const row=REAL_PROPERTIES_CACHE[id];if(!row)return;
  if(!window.currentUser){ T('Please sign in to enquire'); SP('signin'); return; }
  _activeBooking={type:'land',listingId:id};
  document.getElementById('la-t').textContent='Land Enquiry';
  document.getElementById('la-nm').textContent=row.title;
  document.getElementById('la-lc').textContent='📍 '+(row.town||row.area||'')+', '+row.county+(row.size?' · '+escapeHtml(row.size):'');
  document.getElementById('la-name').value=(window.currentUser&&window.currentUser.name)||'';
  document.getElementById('la-ph').value=(window.currentUser&&window.currentUser.phone)||'';
  document.getElementById('la-purpose').selectedIndex=0;
  document.getElementById('la-budget').selectedIndex=0;
  document.getElementById('la-msg').value='';
  const price=Number(row.price)||0;
  if(price){
    const sd=row.zoning==='Commercial'?price*.04:price*.02;
    const lf=price*.01, ac=price*.03;
    document.getElementById('la-pv').textContent='KES '+price.toLocaleString();
    document.getElementById('la-sd').textContent=fmt(sd)+(row.zoning==='Commercial'?' (4% commercial)':' (2% residential)');
    document.getElementById('la-lf').textContent=fmt(lf);
    document.getElementById('la-ac').textContent=fmt(ac);
    document.getElementById('la-tot').textContent=fmt(price+sd+lf+ac);
  }
  OM2('m-land');
}
window.ORealLand=ORealLand;

async function submitLandEnquiry(){
  if(!window.currentUser){ T('Please sign in to enquire'); SP('signin'); return; }
  var b=_activeBooking; if(!b||b.type!=='land') return;
  var name=(document.getElementById('la-name')||{}).value.trim();
  var phone=(document.getElementById('la-ph')||{}).value.trim();
  var purpose=(document.getElementById('la-purpose')||{}).value;
  var budget=(document.getElementById('la-budget')||{}).value;
  var message=(document.getElementById('la-msg')||{}).value.trim();
  if(!name||!phone){ T('Please enter your name and phone number'); return; }
  var btn=document.getElementById('la-submit-btn');
  if(btn){ btn.disabled=true; btn.textContent='Sending…'; }
  try{
    var res=await fetch('/api/bookings',{
      method:'POST', headers:{'Content-Type':'application/json', Authorization:'Bearer '+localStorage.getItem('omari_token')},
      body: JSON.stringify({ listing_id:b.listingId, type:'land',
        notes:'Purpose: '+purpose+' · Budget: '+budget+(message?'\n'+message:'') }),
    });
    var data=await res.json();
    if(!res.ok){ T(data.error||'Unable to send enquiry'); return; }
    CM('m-land');
    T('Enquiry sent! Agent will contact you within 24 hrs ✓');
    if(typeof renderBookings==='function') renderBookings();
  } catch(err){ console.error('Failed to send land enquiry:',err); T('Unable to submit — check your connection'); }
  finally{ if(btn){ btn.disabled=false; btn.textContent='Send Enquiry'; } }
}
window.submitLandEnquiry=submitLandEnquiry;

function ORent(id){
  const row=REAL_PROPERTIES_CACHE[id];if(!row)return;
  if(!window.currentUser){ T('Please sign in to enquire'); SP('signin'); return; }
  _activeBooking={type:'rent',listingId:id};
  document.getElementById('bkr-nm').textContent=row.title;
  document.getElementById('bkr-lc').textContent='📍 '+(row.town||row.area||'')+', '+row.county+' · KES '+Number(row.price).toLocaleString()+'/mo';
  document.getElementById('bkr-movein').value=new Date().toISOString().split('T')[0];
  document.getElementById('bkr-dur').selectedIndex=1;
  document.getElementById('bkr-ph').value='';
  calcBookRent();
  OM2('m-book-rent');
}

function calcBookRent(){
  var b=_activeBooking; if(!b||b.type!=='rent') return;
  var row=REAL_PROPERTIES_CACHE[b.listingId]; if(!row) return;
  var rent=Number(row.price);
  // Mirrors the server's own re-derivation in POST /api/bookings exactly
  // (which is what actually gets charged) -- this is a live preview, not the
  // source of truth: a landlord's own deposit_amount, or a 2x-rent estimate
  // for a listing that hasn't set one; the agency fee only applies when the
  // listing's owner is a real agent, never a self-listing landlord.
  var dep = row.deposit_amount!=null ? Number(row.deposit_amount) : rent*2;
  var hasAgent = row.agent_role === 'agent';
  var af = hasAgent ? rent : 0;
  var due = dep + af;
  document.getElementById('bkr-l1').textContent='Monthly rent';
  document.getElementById('bkr-l1v').textContent='KES '+rent.toLocaleString();
  document.getElementById('bkr-dep-label').textContent = row.deposit_amount!=null ? 'Deposit' : 'Deposit (est. 2 months)';
  document.getElementById('bkr-dep').textContent='KES '+dep.toLocaleString();
  document.getElementById('bkr-af-row').style.display = hasAgent ? '' : 'none';
  document.getElementById('bkr-af').textContent='KES '+af.toLocaleString();
  document.getElementById('bkr-note').textContent = 'Full lease total is billed monthly after move-in — only the deposit'+(hasAgent?' and agency fee are':' is')+' due now.';
  document.getElementById('bkr-tot').textContent='KES '+due.toLocaleString();
  document.getElementById('bkr-tot').dataset.amt=due;
}
window.calcBookRent=calcBookRent;

async function startRentBooking(){
  if(!window.currentUser){ T('Please sign in to enquire'); SP('signin'); return; }
  var b=_activeBooking; if(!b||b.type!=='rent') return;
  var moveIn=(document.getElementById('bkr-movein')||{}).value;
  var phone=(document.getElementById('bkr-ph')||{}).value.trim();
  var total=Number((document.getElementById('bkr-tot')||{}).dataset.amt||0);
  if(!phone){ T('Please enter your M-Pesa phone number'); return; }
  if(!total){ T('Unable to compute deposit amount'); return; }
  var row=REAL_PROPERTIES_CACHE[b.listingId];
  var btn=document.getElementById('bkr-submit-btn');
  if(btn){ btn.disabled=true; btn.textContent='Creating booking…'; }
  try{
    var bres=await fetch('/api/bookings',{
      method:'POST', headers:{'Content-Type':'application/json', Authorization:'Bearer '+localStorage.getItem('omari_token')},
      body: JSON.stringify({ listing_id:b.listingId, type:'rent', check_in:moveIn, total_amount:total }),
    });
    var bdata=await bres.json();
    if(!bres.ok){ T(bdata.error||'Unable to create booking'); return; }
    b.bookingId=bdata.id;
    CM('m-book-rent');
    startStkPayment(bdata.id, phone, total, (row?row.title+' Deposit':'Rental Deposit'));
  } catch(err){ console.error('Failed to create booking:',err); T('Unable to submit — check your connection'); }
  finally{ if(btn){ btn.disabled=false; btn.textContent='Pay with M-Pesa'; } }
}
window.startRentBooking=startRentBooking;

function OLand(id){
  const p=PROPS[id];if(!p)return;
  document.getElementById('la-t').textContent='Land Enquiry';
  document.getElementById('la-nm').textContent=p.n;
  document.getElementById('la-lc').textContent='📍 '+p.l+' · '+p.p+' · '+p.sz;
  document.getElementById('la-pv').textContent=p.p;
  if(p.raw){
    const sd=p.zoning==='Commercial'?p.raw*.04:p.raw*.02;
    const lf=p.raw*.01,ac=p.raw*.03;
    document.getElementById('la-sd').textContent=fmt(sd)+(p.zoning==='Commercial'?' (4% commercial)':' (2% residential)');
    document.getElementById('la-lf').textContent=fmt(lf);
    document.getElementById('la-ac').textContent=fmt(ac);
    document.getElementById('la-tot').textContent=fmt(p.raw+sd+lf+ac);
  }
  OM2('m-land');
}

function OS_stay(id){
  const row=REAL_PROPERTIES_CACHE[id];if(!row)return;
  if(!window.currentUser){ T('Please sign in to book'); SP('signin'); return; }
  _activeBooking={type:'stay',listingId:id};
  document.getElementById('bks-nm').textContent=row.title;
  document.getElementById('bks-lc').textContent='📍 '+(row.town||row.area||'')+', '+row.county;
  const td=new Date(),td2=new Date(td);td2.setDate(td2.getDate()+3);
  document.getElementById('bks-in').value=td.toISOString().split('T')[0];
  document.getElementById('bks-out').value=td2.toISOString().split('T')[0];
  document.getElementById('bks-guests').value=2;
  document.getElementById('bks-ph').value='';
  calcBookStay();
  OM2('m-book-stay');
}

function calcBookStay(){
  var b=_activeBooking; if(!b||b.type!=='stay') return;
  var row=REAL_PROPERTIES_CACHE[b.listingId]; if(!row) return;
  var i=document.getElementById('bks-in'), o=document.getElementById('bks-out');
  if(!i.value||!o.value) return;
  var nights=Math.max(1,Math.round((new Date(o.value)-new Date(i.value))/86400000));
  var nl=Number(row.nightly_rate||row.price), cl=Number(row.cleaning_fee||0);
  var sf=Math.round((nl*nights+cl)*.08), tot=nl*nights+cl+sf;
  document.getElementById('bks-l1').textContent='KES '+nl.toLocaleString()+' × '+nights+' night'+(nights>1?'s':'');
  document.getElementById('bks-l1v').textContent='KES '+(nl*nights).toLocaleString();
  document.getElementById('bks-cl').textContent='KES '+cl.toLocaleString();
  document.getElementById('bks-sf').textContent='KES '+sf.toLocaleString();
  document.getElementById('bks-tot').textContent='KES '+tot.toLocaleString();
  document.getElementById('bks-tot').dataset.amt=tot;
}
window.calcBookStay=calcBookStay;

async function startStayBooking(){
  if(!window.currentUser){ T('Please sign in to book'); SP('signin'); return; }
  var b=_activeBooking; if(!b||b.type!=='stay') return;
  var checkIn=(document.getElementById('bks-in')||{}).value;
  var checkOut=(document.getElementById('bks-out')||{}).value;
  var guests=parseInt((document.getElementById('bks-guests')||{}).value,10)||1;
  var phone=(document.getElementById('bks-ph')||{}).value.trim();
  var total=Number((document.getElementById('bks-tot')||{}).dataset.amt||0);
  if(!phone){ T('Please enter your M-Pesa phone number'); return; }
  if(!total){ T('Please select valid check-in/check-out dates'); return; }
  var row=REAL_PROPERTIES_CACHE[b.listingId];
  var btn=document.getElementById('bks-submit-btn');
  if(btn){ btn.disabled=true; btn.textContent='Creating booking…'; }
  try{
    var bres=await fetch('/api/bookings',{
      method:'POST', headers:{'Content-Type':'application/json', Authorization:'Bearer '+localStorage.getItem('omari_token')},
      body: JSON.stringify({ listing_id:b.listingId, type:'stay', check_in:checkIn, check_out:checkOut, guests:guests, total_amount:total }),
    });
    var bdata=await bres.json();
    if(!bres.ok){ T(bdata.error||'Unable to create booking'); return; }
    b.bookingId=bdata.id;
    CM('m-book-stay');
    startStkPayment(bdata.id, phone, total, (row?row.title:'Stay booking'));
  } catch(err){ console.error('Failed to create booking:',err); T('Unable to submit — check your connection'); }
  finally{ if(btn){ btn.disabled=false; btn.textContent='Pay with M-Pesa'; } }
}
window.startStayBooking=startStayBooking;

// ── Real M-Pesa STK push + polling (no in-browser PIN -- Safaricom prompts the user's own phone) ──
// Generalized beyond stay bookings (source_table/source_id + a custom
// success message/callback) so the exact same modal + polling UX backs
// rent collection and any other STK-collectible source, instead of forking
// a near-duplicate flow per payment type.
var _stkPollHandle=null, _stkElapsedHandle=null, _stkCurrentCheckoutId=null, _stkCurrentBookingId=null;
var _stkCurrentSource=null, _stkOnSuccess=null, _stkSuccessMessage=null;

function stkShowState(state){
  ['stk-sending','stk-waiting','stk-result'].forEach(function(id){
    var el=document.getElementById(id); if(el) el.style.display = id===state ? 'block' : 'none';
  });
}

async function startStkPayment(bookingIdOrOpts, phone, amount, description){
  var opts = (bookingIdOrOpts && typeof bookingIdOrOpts === 'object')
    ? bookingIdOrOpts
    : { bookingId: bookingIdOrOpts, phone: phone, amount: amount, description: description };

  _stkCurrentBookingId = opts.bookingId || null;
  _stkCurrentSource = opts.sourceTable ? { source_table: opts.sourceTable, source_id: opts.sourceId } : null;
  _stkOnSuccess = opts.onSuccess || null;
  _stkSuccessMessage = opts.successMessage || 'Payment confirmed! Your booking is confirmed.';

  document.getElementById('stk-phone-1').textContent = opts.phone || 'the number on file';
  document.getElementById('stk-phone-2').textContent = opts.phone || 'the number on file';
  document.getElementById('stk-amount').textContent = 'KES '+Number(opts.amount).toLocaleString();
  document.getElementById('stk-desc').textContent = opts.description;
  stkShowState('stk-sending');
  OM2('m-stk');
  try{
    var body = opts.sourceTable
      ? { phone: opts.phone, description: opts.description, source_table: opts.sourceTable, source_id: opts.sourceId }
      : { phone: opts.phone, amount: opts.amount, description: opts.description, booking_id: opts.bookingId };
    var res=await fetch('/api/mpesa/stk',{
      method:'POST', headers:{'Content-Type':'application/json', Authorization:'Bearer '+localStorage.getItem('omari_token')},
      body: JSON.stringify(body),
    });
    var data=await res.json();
    if(!res.ok || !data.success){
      stkFinish(false, data.error||'Unable to send payment request');
      return;
    }
    _stkCurrentCheckoutId=data.checkout_request_id;
    stkShowState('stk-waiting');
    stkStartElapsedCounter();
    pollStkStatus(data.checkout_request_id, opts.bookingId);
  } catch(err){
    console.error('STK push failed:',err);
    stkFinish(false, 'Unable to reach M-Pesa — check your connection');
  }
}
window.startStkPayment=startStkPayment;

function stkStartElapsedCounter(){
  var start=Date.now();
  if(_stkElapsedHandle) clearInterval(_stkElapsedHandle);
  _stkElapsedHandle=setInterval(function(){
    var el=document.getElementById('stk-elapsed');
    if(el) el.textContent=Math.floor((Date.now()-start)/1000);
  }, 1000);
}

function stkFinish(success, message){
  if(_stkPollHandle){ clearTimeout(_stkPollHandle); _stkPollHandle=null; }
  if(_stkElapsedHandle){ clearInterval(_stkElapsedHandle); _stkElapsedHandle=null; }
  document.getElementById('stk-result-icon').textContent = success ? '✅' : (message==='timeout' ? '⏳' : '❌');
  document.getElementById('stk-result-msg').textContent = success
    ? (_stkSuccessMessage || 'Payment confirmed! Your booking is confirmed.')
    : (message==='timeout'
        ? "We couldn't confirm this payment yet. If you completed it on your phone, it may still be processing."
        : (message || 'Payment was not completed.'));
  var retryBtn=document.getElementById('stk-retry-btn');
  if(retryBtn) retryBtn.style.display = success ? 'none' : 'inline-flex';
  stkShowState('stk-result');
  if(success && !_stkCurrentSource && typeof renderBookings==='function') renderBookings();
  if(success && typeof _stkOnSuccess==='function') _stkOnSuccess();
}

function pollStkStatus(checkoutId, bookingId, attempt){
  attempt = attempt || 0;
  if(attempt >= 45){ stkFinish(false, 'timeout'); return; }
  _stkPollHandle = setTimeout(async function(){
    try{
      var res=await fetch('/api/mpesa/query',{
        method:'POST', headers:{'Content-Type':'application/json', Authorization:'Bearer '+localStorage.getItem('omari_token')},
        body: JSON.stringify({ checkout_request_id: checkoutId }),
      });
      if(!res.ok){
        // Safaricom's own query endpoint errors while genuinely still pending --
        // that's the expected/common case, just keep polling.
        pollStkStatus(checkoutId, bookingId, attempt+1);
        return;
      }
      var data=await res.json();
      var code=String(data.result_code);
      var desc=String(data.result_desc||'');
      if(code==='0'){ stkFinish(true); return; }
      // Safaricom can report "still processing" as a normal 200 response with a
      // non-zero result code, not only as a thrown/500 error -- either shape
      // means "keep polling," not a real failure.
      if(/process/i.test(desc)){ pollStkStatus(checkoutId, bookingId, attempt+1); return; }
      // Any other definitive result code (cancelled, timeout, insufficient funds, etc.) is terminal.
      stkFinish(false, desc || 'Payment was not completed.');
    } catch(err){
      pollStkStatus(checkoutId, bookingId, attempt+1);
    }
  }, 4000);
}

async function retryStkQuery(){
  if(!_stkCurrentCheckoutId) return;
  stkShowState('stk-waiting');
  stkStartElapsedCounter();
  pollStkStatus(_stkCurrentCheckoutId, _stkCurrentBookingId);
}
window.retryStkQuery=retryStkQuery;

// `onSuccess` is optional and exists so a caller outside the Bookings page can
// refresh its own view once the payment actually confirms. stkFinish() already
// re-renders the Bookings page itself on success, but the buyer dashboard's
// "Your Bookings" panel is a second live surface showing the same rows, and it
// would otherwise keep showing "Amount due" on a booking that just got paid.
async function resumeStkPayment(bookingId, onSuccess){
  if(!window.currentUser){ T('Please sign in'); SP('signin'); return; }
  try{
    var res=await fetch('/api/bookings',{headers:{Authorization:'Bearer '+localStorage.getItem('omari_token')}});
    var rows=await res.json();
    var row=rows.find(function(r){return r.id===bookingId;});
    if(!row){ T('Booking not found'); return; }
    var phone=prompt('Enter your M-Pesa phone number to complete payment:');
    if(!phone) return;
    // Object form of startStkPayment() -- identical request body to the
    // positional form it replaces (no source_table, so it still posts
    // booking_id/amount), just with somewhere to hang onSuccess.
    startStkPayment({
      bookingId: bookingId,
      phone: phone.trim(),
      amount: row.total_amount,
      description: row.listing_title||'Booking payment',
      onSuccess: typeof onSuccess==='function' ? onSuccess : null,
    });
  } catch(err){ T('Unable to resume payment — check your connection'); }
}
window.resumeStkPayment=resumeStkPayment;

// OS()/adjH()/calcSvc() (the fake category quick-book modal, #m-svc) and
// goMpesa()/pf()/doPayComplete() (the fake M-Pesa PIN pad, #m-mpesa) were
// deleted as the P0 fix -- see CLAUDE.md / omari-ops-dashboard-roadmap.md
// zone "payments". Every "Book Now" in the app now goes through the real
// bookProvider() -> submitServiceRequest() -> payForServiceRequest() ->
// startStkPayment() chain, which already existed and already had full
// backend support (server/routes/mpesa.js AMOUNT_SOURCES).

function OAgent(agent){
  const ag = typeof agent === 'string' ? AGENTS[agent] : agent;
  if(!ag) return;
  const rawName = ag.name || ag.n || 'Agent';
  const name = escapeHtml(rawName);
  const title = escapeHtml(ag.title || ag.tx || ag.agency_name || 'Real Estate Agent');
  const location = escapeHtml(ag.location || ag.loc || '');
  const rating = ag.rating || ag.r || '—';
  const sales = ag.sales || ag.listings_count || '—';
  const experience = ag.years_experience || ag.exp || 'Verified';
  const phone = escapeHtml(ag.phone || '');
  const initials = (rawName.split(' ').map(s => s[0]).join('').slice(0, 2) || 'AG').toUpperCase();
  document.getElementById('ag-t').textContent='Contact '+rawName;
  document.getElementById('ag-inf').innerHTML=`<div style="width:48px;height:48px;border-radius:50%;background:var(--dark);display:flex;align-items:center;justify-content:center;font-size:18px;font-weight:700;color:#fff;">${initials}</div><div><div style="font-weight:600;font-size:15px;">${name}</div><div style="font-size:12px;color:var(--stone);">${title}${location ? ' · '+location : ''}</div><div style="font-size:11px;color:var(--stone);margin-top:1px;">⭐ ${rating} · ${sales} sales · ${experience}${phone ? ' · '+phone : ''}</div></div>`;
  OM2('m-agent');
}

// Real contact channels for a service provider -- tel:/sms:/mailto:/wa.me
// links that hand off to the phone's own apps, same wa.me phone-normalization
// (strip non-digits, local 0-prefix -> 254) already proven on real listing
// cards (realPropCard) and the public requests feed.
function contactProvider(p){
  const rawName = p.name || 'Provider';
  const name = escapeHtml(rawName);
  const skills = Array.isArray(p.skills) ? p.skills.map(escapeHtml).join(', ') : escapeHtml(p.skills || '');
  const location = escapeHtml(p.location || '');
  const initials = (rawName.split(' ').map(s => s[0]).join('').slice(0, 2) || 'PR').toUpperCase();
  document.getElementById('pc-t').textContent = 'Contact ' + rawName;
  document.getElementById('pc-inf').innerHTML = `<div style="width:48px;height:48px;border-radius:50%;background:#2A9D8F;display:flex;align-items:center;justify-content:center;font-size:18px;font-weight:700;color:#fff;">${initials}</div><div><div style="font-weight:600;font-size:15px;">${name}</div><div style="font-size:12px;color:var(--stone);">${skills}${location ? ' · '+location : ''}</div></div>`;

  const digits = normalizeKenyanPhone(p.phone);
  const msg = encodeURIComponent(`Hi ${rawName}, I found your profile on OMARI and I'd like to enquire about your services.`);
  const actions = [];
  if(digits){
    actions.push(`<a class="wa-btn" style="justify-content:center;text-decoration:none;" href="https://wa.me/${digits}?text=${msg}" target="_blank" rel="noopener">💬 WhatsApp</a>`);
    actions.push(`<a class="btn bg" style="justify-content:center;text-decoration:none;" href="tel:+${digits}">📞 Call · ${escapeHtml(p.phone)}</a>`);
    actions.push(`<a class="btn bg" style="justify-content:center;text-decoration:none;" href="sms:+${digits}?body=${msg}">💌 Send SMS</a>`);
  }
  if(p.email){
    actions.push(`<a class="btn bg" style="justify-content:center;text-decoration:none;" href="mailto:${encodeURIComponent(p.email)}?subject=${encodeURIComponent('Enquiry via OMARI')}&body=${msg}">✉️ Email · ${escapeHtml(p.email)}</a>`);
  }
  document.getElementById('pc-actions').innerHTML = actions.length ? actions.join('') : '<div style="color:var(--stone);font-size:13px;text-align:center;padding:12px;">No contact details available for this provider yet.</div>';
  OM2('m-provider-contact');
}
window.contactProvider = contactProvider;

function openRev(n,d){
  document.getElementById('rv-n').textContent=n;
  document.getElementById('rv-d').textContent=d;
  ['rv1','rv2','rv3','rv4'].forEach(id=>{const g=document.getElementById(id);if(!g)return;g.querySelectorAll('.star').forEach((s,i)=>{s.onclick=()=>g.querySelectorAll('.star').forEach((x,j)=>x.classList.toggle('on',j<=i));s.onmouseenter=()=>g.querySelectorAll('.star').forEach((x,j)=>x.style.color=j<=i?'var(--gold)':'#E0D5C1');s.onmouseleave=()=>g.querySelectorAll('.star').forEach(x=>x.style.color='');});});
  OM2('m-review');
}

function calcMortg(){
  const price=parseFloat(document.getElementById('mg-price')?.value||25000000);
  const dp=parseFloat(document.getElementById('mg-dp')?.value||20)/100;
  const yrs=parseInt(document.getElementById('mg-yrs')?.value||20);
  const rate=parseFloat(document.getElementById('mg-rate')?.value||13)/100/12;
  const n=yrs*12,loan=price*(1-dp);
  const m=loan*rate*Math.pow(1+rate,n)/(Math.pow(1+rate,n)-1);
  const totalPay=m*n,totalInt=totalPay-loan;
  document.getElementById('mg-monthly').textContent=fmt(m)+'/mo';
  document.getElementById('mg-loan').textContent=fmt(loan);
  document.getElementById('mg-int').textContent=fmt(totalInt);
  document.getElementById('mg-total').textContent=fmt(totalPay);
}

// ── URL routing ──────────────────────────────────────────────────────────
// Route metadata and policy (PAGE_META, updatePageMeta, ROLE_DASHBOARD_PAGES,
// applyListPropertyRoleGate) now live in ./routing.js alongside
// slugifyCounty/unslugifyCounty/pageToPath/pathToRoute -- routing.js is the
// single source of truth for "what page is this, what's it called, and who's
// allowed to see it." SP() itself (the orchestrator, below) stays here since
// it directly calls this file's own render functions (loadListingsGrid,
// restoreSession, renderWish, etc.) -- moving it too would need those
// extracted into their own modules first, or a circular import back into this
// file, so it's deferred to that follow-on pass rather than done half-safely
// here.

function SP(id,btn){
  var requiredRole = ROLE_DASHBOARD_PAGES[id];
  if(requiredRole){
    if(!window.currentUser){ T('Sign in to view this page'); return SP('signin'); }
    if(window.currentUser.role !== requiredRole){ T("You don't have access to that page"); return SP('home'); }
  }
  document.querySelectorAll('.page').forEach(function(p){p.classList.remove('act');});
  var el=document.getElementById(id);if(el)el.classList.add('act');
  // Pause/reset any page video that isn't the one being navigated to, so a
  // looping background video (e.g. the About page overview clip) doesn't
  // keep playing invisibly -- and burning CPU/battery -- after the user
  // navigates away. preload="none" on those videos means this is cheap:
  // there's nothing to pause until playback was actually started below.
  document.querySelectorAll('.page:not(.act) video').forEach(function(v){
    try{ v.pause(); v.currentTime=0; }catch(e){}
  });
  document.querySelectorAll('.nl').forEach(function(l){l.classList.remove('on');});
  if(btn)btn.classList.add('on');
  else{
    // Stays/Land were folded into the Properties dropdown -- their own
    // nl-stays/nl-land nav buttons no longer exist, so highlight that instead.
    var fallbackId=(id==='stays'||id==='land')?'properties':id;
    var nb=document.getElementById('nl-'+fallbackId);if(nb)nb.classList.add('on');
  }
  window.scrollTo({top:0,behavior:'smooth'});
  var ft=document.getElementById('ft');
  if(ft)ft.style.display=id==='home'?'block':'none';
  // Per-page render hooks — all in one place, no wrapper stacking
  if(id==='forgot-password') {
    var fpForm=document.getElementById('fp-form'), fpSent=document.getElementById('fp-sent'), fpEmail=document.getElementById('fp-email');
    if(fpForm) fpForm.style.display='';
    if(fpSent) fpSent.style.display='none';
    if(fpEmail) fpEmail.value='';
  }
  if(id==='reset-password' && !RESET_TOKEN) {
    T('This reset link is invalid — please request a new one');
    SP('forgot-password');
    return;
  }
  if(id==='about'){ var abtV=document.getElementById('abt-video'); if(abtV){ abtV.play().catch(function(){}); } }
  if(id==='wishlist')        renderWish();
  if(id==='alerts')          { renderAlerts(); refreshPushUI(); }
  if(id==='bookings')        renderBookings();
  if(id==='home')            renderRecentlyViewed();
  if(id==='land')            loadListingsGrid('g-land', 'land', null, null, 'land parcels');
  if(id==='decor')           { if(typeof renderDecor==='function') renderDecor(); }
  if(id==='messages')        { if(typeof renderMsgThreads==='function'){ renderMsgThreads(); openThread('t1', false); } }
  if(id==='requests')        { if(typeof renderRequests==='function') renderRequests(); }
  if(id==='user-dashboard')  { if(typeof renderUserDashboardPage==='function') renderUserDashboardPage(); }
  if(id==='agent-dashboard') {
    if(typeof renderAgentDashboardPage==='function') renderAgentDashboardPage();
    if(typeof renderAgentDashboard==='function') renderAgentDashboard();
    // #agent-portal is a fixed full-screen overlay (see main.css) hidden
    // unless .open is present -- the .page/.act toggle alone doesn't show it.
    var agentPortal = document.getElementById('agent-portal');
    if (agentPortal) agentPortal.classList.add('open');
    document.body.classList.add('agent-mode');
    lockBodyScroll();
    // Every visit to the agent dashboard should reflect current data (a lead
    // added from another device, a commission just approved), not whatever
    // was cached the first time this session's dashboard loaded -- same fix
    // as the Landlord Portal's openLandlordPortal(true). setCRMTab() already
    // does loadCRMData(true) plus the correct render call for whichever
    // panel is passed, so re-running it for the currently-visible panel (or
    // 'pipeline' as the default, first-load panel) covers every CRM tab.
    if (typeof setCRMTab === 'function') {
      var crmPanels = ['pipeline','leads','viewings','commission','earb','performance','market','listings'];
      var activePanel = crmPanels.find(function(p) {
        var el = document.getElementById('crm-panel-' + p);
        return el && el.style.display !== 'none';
      }) || 'pipeline';
      setCRMTab(activePanel);
    }
  }
  if(id==='landlord-dashboard') {
    if(typeof renderLandlordDashboardPage==='function') renderLandlordDashboardPage();
    if(typeof openLandlordPortal==='function') openLandlordPortal(true);
    // #landlord-portal is a fixed full-screen overlay (see main.css) hidden
    // unless .open is present -- the .page/.act toggle alone doesn't show it.
    var portal = document.getElementById('landlord-portal');
    if (portal) portal.classList.add('open');
    document.body.classList.add('landlord-mode');
    lockBodyScroll();
  }
  if(id==='admin-dashboard') {
    var adRoot = document.getElementById('admin-dashboard');
    var adAlreadyRendered = adRoot && adRoot.dataset.rendered === '1';
    if(typeof renderAdminDashboardPage==='function') renderAdminDashboardPage();
    // #admin-portal is a fixed full-screen overlay (see main.css) hidden
    // unless .open is present -- the .page/.act toggle alone doesn't show it.
    var adminPortal = document.getElementById('admin-portal');
    if (adminPortal) adminPortal.classList.add('open');
    document.body.classList.add('admin-mode');
    lockBodyScroll();
    // renderAdminDashboardPage() only loads real data on its very first call
    // this session (its own dataset.rendered guard) -- every later visit
    // needs an explicit refresh of whichever section is showing, same
    // fix shape as the Landlord Portal/Agent CRM force-reloads above. Clear
    // each "loaded once" section's own dataset.loaded flag too, so the next
    // click on any of them (not just the one currently visible) also
    // reloads instead of reusing a stale cache from before this visit.
    if (adAlreadyRendered && typeof window.adminSetSection === 'function') {
      var adOnceSections = ['listings','licences','verifications','providers','bookings','mpesa','ledger','audit','users'];
      var adAllSections = adOnceSections.concat('overview','commissions','payouts');
      var activeSection = adAllSections.find(function(s) {
        var el = document.getElementById('ad-section-' + s);
        return el && el.classList.contains('active');
      }) || 'overview';
      adOnceSections.forEach(function(s) {
        var el = document.getElementById('ad-section-' + s);
        if (el) delete el.dataset.loaded;
      });
      window.adminSetSection(activeSection);
    }
  }
  if(id==='provider-dashboard') {
    var pdRoot = document.getElementById('provider-dashboard');
    var pdAlreadyRendered = pdRoot && pdRoot.dataset.rendered === '1';
    if(typeof renderProviderDashboardPage==='function') renderProviderDashboardPage();
    // #provider-portal is a fixed full-screen overlay (see main.css) hidden
    // unless .open is present -- the .page/.act toggle alone doesn't show it.
    var providerPortal = document.getElementById('provider-portal');
    if (providerPortal) providerPortal.classList.add('open');
    document.body.classList.add('provider-mode');
    lockBodyScroll();
    // renderProviderDashboardPage() only loads real data on its very first
    // call this session -- every later visit needs an explicit reload, same
    // fix shape as the Landlord Portal/Agent CRM/Admin force-reloads above.
    if (pdAlreadyRendered) {
      if (typeof loadProviderDashboardData === 'function') loadProviderDashboardData();
      if (typeof pdLoadBalance === 'function') pdLoadBalance();
    }
  }
  if(id==='stays') {
    renderStaysPage();
    // Ensure browse tab is active by default
    setTimeout(function(){
      var bt = document.getElementById('stab-browse');
      if(bt && !bt.classList.contains('active')) { /* already set */ }
      // Init stays grid
      loadListingsGrid('g-stays', 'stay', null, null, 'stays');
    }, 50);
  }
  if(id==='services') {
    // Ensure book tab is active by default
    setTimeout(function(){
      var bt = document.getElementById('svtab-book');
      if(bt) { bt.style.background='var(--sur)'; bt.style.color='var(--dark)'; }
    }, 50);
  }
  if(id==='account'){
    var as=document.getElementById('acc-saved');
    if(as) as.textContent=wishlist.size;
    refreshPushUI();
  }
  if(id==='map-search'){
    (function tryResize(n){
      if(typeof google!=='undefined'&&google.maps&&omariMap){
        google.maps.event.trigger(omariMap,'resize');
        omariMap.setCenter({lat:-1.2921,lng:36.8219});
        omariMap.setZoom(12);
        if(!omariMarkers.length) renderAllMapMarkers();
        renderMapPanel(activeMapFilter);
      } else if(n>0){ setTimeout(function(){tryResize(n-1);},300); }
    }(10));
  }
  if(id==='list-property') {
    setTimeout(initPhotoUpload,50);
    applyListPropertyRoleGate();
    // A hard refresh or deep link lands here before restoreSession()'s async
    // /api/auth/me round trip resolves, so window.currentUser can still be
    // null on the check just above even for a legitimately allowed agent/
    // landlord/admin. Re-apply the same gate once the real session is known,
    // so it self-corrects instead of staying wrong for the rest of the visit.
    sessionRestorePromise.then(function(){
      if(document.getElementById('list-property')?.classList.contains('act')) applyListPropertyRoleGate();
    });
  }

  // Properties gets a more specific URL (mode + optional county) set by
  // setTgl() right after this call returns, so skip the generic push here
  // to avoid a meaningless intermediate history entry.
  if(id!=='properties'){
    var path=pageToPath(id);
    if(window.location.pathname!==path) window.history.pushState({id:id}, '', path);
    updatePageMeta(id);
  }
}

function updateNavAuthButton(){
  const loggedIn = !!window.currentUser;
  const label = loggedIn ? '👤 Account' : 'Login / Sign Up';
  const mobileLabel = loggedIn ? '👤 My Account' : '🔑 Login / Sign Up';
  const target = loggedIn ? 'account' : 'signin';

  const btn = document.getElementById('nav-account-btn');
  if(btn){ btn.textContent = label; btn.onclick = () => SP(target); }

  const mBtn = document.getElementById('nav-account-btn-mobile');
  if(mBtn){
    mBtn.textContent = mobileLabel;
    mBtn.onclick = () => { SP(target); mBtn.closest('#mm')?.classList.remove('op'); };
  }

  // These only make sense once signed in -- a guest has nothing saved, booked,
  // listed, or to be notified about yet.
  ['nl-wishlist', 'nav-bookings-btn', 'nav-list-btn', 'notif-btn', 'nav-agentcrm-btn'].forEach(function(id){
    const el = document.getElementById(id);
    if(el) el.style.display = loggedIn ? '' : 'none';
  });

  // Beyond "signed in or not", these three are role-specific actions, not
  // universal ones -- an admin (or a provider) has no personal bookings to
  // view, no CRM pipeline unless they're also an agent, and isn't the one who
  // lists properties. Previously any signed-in role saw all three regardless,
  // which is real, unnecessary noise on the one dashboard (Admin) that's
  // meant to be a focused back-office view.
  var role = window.currentUser && window.currentUser.role;
  var roleVisibility = {
    'nav-bookings-btn': ['buyer', 'agent', 'landlord'],
    'nav-agentcrm-btn': ['agent'],
    'nav-list-btn': ['agent', 'landlord', 'admin'],
  };
  Object.keys(roleVisibility).forEach(function(id){
    if (!loggedIn) return; // already hidden above
    var el = document.getElementById(id);
    if (el) el.style.display = roleVisibility[id].includes(role) ? '' : 'none';
  });
}

// Landlord Portal / Agent CRM data is fetched once per session and cached in
// these module-level globals (LDP_LOADED/CRM_LOADED guard re-fetching). They
// were never cleared on sign-out or re-login, so on a shared tab a new user
// (or the public AI chat widget, which needs no auth to open) could read the
// previous landlord/agent's real tenant names, rent status, and CRM leads
// straight out of stale memory. Reset on both edges of a session.
function resetSessionScopedCaches(){
  LDP_TENANTS = []; LDP_DOCS = []; LDP_RENT = []; LDP_MAINTENANCE = []; LDP_PROPERTIES = [];
  LDP_OVERVIEW = { total_properties: 0, occupied_units: 0, monthly_income: 0, outstanding: 0, income_trend: [] };
  LDP_MESSAGES = []; LDP_LOADED = false;
  CRM_LEADS = []; CRM_VIEWINGS = []; CRM_COMMISSIONS = []; CRM_LISTINGS = []; CRM_LOADED = false;
}

function handleSignOut(){
  localStorage.removeItem('omari_token');
  window.currentUser = null;
  SAVED_LISTING_IDS = new Set();
  resetSessionScopedCaches();
  refreshSavedHeartIcons();
  updateNavAuthButton();
  T('Signed out ✓');
  SP('signin');
}

function redirectToRoleDashboard(){
  const role = window.currentUser && window.currentUser.role;
  if(!role){ SP('home'); return; }
  if(role==='agent') SP('agent-dashboard');
  else if(role==='landlord') SP('landlord-dashboard');
  else if(role==='provider') SP('provider-dashboard');
  else if(role==='admin') SP('admin-dashboard');
  else SP('user-dashboard');
}

async function persistAuthSession(data, successMessage){
  if(!data?.token){ return false; }
  localStorage.setItem('omari_token', data.token);
  window.currentUser = data.user || null;
  resetSessionScopedCaches();
  await loadSavedListingIdsCache();
  refreshSavedHeartIcons();
  updateProfileDisplay();
  if(successMessage){ T(successMessage); }
  redirectToRoleDashboard();
  return true;
}

async function handleGoogleCredential(response){
  try {
    const res = await fetch('/api/auth/google', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ credential: response.credential }),
    });
    const data = await res.json();
    if(!res.ok){ T(data.error || 'Google sign-in failed'); return; }
    await persistAuthSession(data, 'Signed in with Google ✓');
  } catch(err){ console.error(err); T('Unable to sign in with Google — check your connection'); }
}

function initGoogleSignIn(retriesLeft){
  if (retriesLeft === undefined) retriesLeft = 50;
  const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID;
  if (!clientId) return; // not configured yet -- button container just stays empty
  if (!window.google?.accounts?.id) {
    if (retriesLeft <= 0) return;
    setTimeout(() => initGoogleSignIn(retriesLeft - 1), 100);
    return;
  }
  // Google's own gsi/client script can throw internally (observed in production
  // as an uncaught "gis is not defined" from inside their bundle, not ours --
  // reproducible even with the button request itself blocked, so it's a
  // third-party SDK/FedCM interaction, not something this app controls). Never
  // let a third-party script failure surface as an uncaught page error.
  try {
    window.google.accounts.id.initialize({ client_id: clientId, callback: handleGoogleCredential });
    const container = document.getElementById('google-signin-btn');
    if (container) {
      window.google.accounts.id.renderButton(container, { theme: 'outline', size: 'large', width: 320, text: 'continue_with' });
    }
  } catch (err) {
    console.error('Google Sign-In failed to initialize:', err);
  }
}
initGoogleSignIn();

// Safety net for a stuck Google Sign-In popup (observed in production: the
// popup opens to a blank accounts.google.com screen and never resolves,
// e.g. an unauthorized-origin misconfiguration on Google's side). This app
// has no handle on that popup -- it's a separate, cross-origin window Google
// opens itself, not something opened via a window.open() call we control, so
// it can't be inspected or closed directly. The achievable fix is a visible
// escape hatch on our own page: clicking the Google button blurs this
// window; if focus doesn't come back within a few seconds and the user still
// isn't signed in, assume the popup is stuck and surface the email/password
// fallback. A toast wouldn't be seen here since the user's attention is on
// the other window, so this uses a persistent on-page hint instead.
let _googlePopupStuckTimer = null;
function armGooglePopupStuckWatch(){
  clearTimeout(_googlePopupStuckTimer);
  _googlePopupStuckTimer = setTimeout(() => {
    if (!window.currentUser) {
      const hint = document.getElementById('google-signin-stuck-hint');
      if (hint) hint.style.display = 'block';
    }
  }, 8000);
}
window.addEventListener('blur', () => {
  const signinPage = document.getElementById('signin');
  if (signinPage && signinPage.classList.contains('act')) armGooglePopupStuckWatch();
});
window.addEventListener('focus', () => {
  clearTimeout(_googlePopupStuckTimer);
});

function updateProfileDisplay(){
  updateNavAuthButton();
  if(!window.currentUser) return;
  loadNotifications();
  const u = window.currentUser;
  const nameParts = (u.name || 'User').split(' ');
  const fname = nameParts[0] || 'User';
  const lname = nameParts.slice(1).join(' ') || '';
  const initials = (fname[0] + (lname[0] || fname[1] || '')).toUpperCase().slice(0,2);
  
  // Update profile card
  const profInit = document.getElementById('prof-initials');
  const profName = document.getElementById('prof-name');
  const profEmail = document.getElementById('prof-email');
  const profFname = document.getElementById('prof-fname');
  const profLname = document.getElementById('prof-lname');
  const profEmailInput = document.getElementById('prof-email-input');
  const profPhone = document.getElementById('prof-phone');
  const greeting = document.getElementById('user-name-greeting');
  
  if(profInit) profInit.textContent = initials;
  if(profName) profName.textContent = u.name || 'User';
  if(profEmail) profEmail.textContent = u.email || '';
  if(profFname) profFname.value = fname;
  if(profLname) profLname.value = lname;
  if(profEmailInput) profEmailInput.value = u.email || '';
  if(profPhone) profPhone.value = u.phone || '';
  if(greeting) greeting.textContent = fname;
  updateDashboardLabels();
}

function togglePasswordVisibility(inputId, btn){
  var input = document.getElementById(inputId);
  if(!input) return;
  var showing = input.type === 'text';
  input.type = showing ? 'password' : 'text';
  btn.textContent = showing ? '👁' : '🙈';
  btn.setAttribute('aria-label', showing ? 'Show password' : 'Hide password');
}

// Mirrors server/passwordStrength.js's rules exactly, for live, before-
// submit guidance only -- the server is still the one real, enforced gate
// (a client-side check is trivially bypassable and must never be trusted as
// the actual gate; this only helps a real user meet it on the first try).
var COMMON_WEAK_PASSWORDS = new Set(['password','password1','password123','12345678','123456789','1234567890','qwerty123','qwertyui','letmein1','welcome1','admin123','iloveyou1','sunshine1','princess1','football1','monkey123','dragon123','master123','abc123456','123123123','passw0rd','p@ssw0rd','trustno1','baseball1','superman1','starwars1','11111111','00000000','changeme1','default1']);

function checkPasswordStrengthClient(pw){
  pw = pw || '';
  var lengthOk = pw.length >= 8;
  var classes = [/[a-z]/,/[A-Z]/,/[0-9]/,/[^A-Za-z0-9]/].filter(function(re){ return re.test(pw); }).length;
  var classesOk = classes >= 3;
  var commonOk = !COMMON_WEAK_PASSWORDS.has(pw.toLowerCase());
  var score = (lengthOk?1:0) + (classesOk?1:0) + (commonOk?1:0);
  return { lengthOk:lengthOk, classesOk:classesOk, commonOk:commonOk, score:score, valid: lengthOk && classesOk && commonOk };
}

// Updates the small strength bar + guidance line under a password field as
// the user types -- wired via oninput on sign-up's and reset-password's new-
// password fields (not sign-in, which enters an existing password, and not
// a confirm-password field, which only needs to match).
function updatePasswordStrengthHint(inputId, hintId){
  var input = document.getElementById(inputId);
  var hint = document.getElementById(hintId);
  if(!input || !hint) return;
  var pw = input.value;
  if(!pw){ hint.innerHTML = ''; return; }
  var s = checkPasswordStrengthClient(pw);
  var labels = ['Weak','Weak','Fair','Strong'];
  var colors = ['#E63946','#E63946','#C8A84B','#2A9D8F'];
  var label = labels[s.score];
  var color = colors[s.score];
  var pct = (s.score / 3 * 100).toFixed(0);
  var missing = [];
  if(!s.lengthOk) missing.push('at least 8 characters');
  if(!s.classesOk) missing.push('a mix of upper/lowercase, numbers, and symbols');
  if(!s.commonOk) missing.push('not a commonly used password');
  hint.innerHTML =
    '<div style="height:4px;background:var(--sur2);border-radius:3px;overflow:hidden;margin-top:6px;">'
      + '<div style="height:100%;width:'+pct+'%;background:'+color+';transition:width .2s,background .2s;"></div>'
    + '</div>'
    + '<div style="font-size:11px;margin-top:4px;color:'+color+';font-weight:600;">'+escapeHtml(label)+(missing.length ? ' — needs ' + escapeHtml(missing.join(', ')) : '')+'</div>';
}

async function handleSignIn(){
  var email=document.getElementById('si-email')?.value.trim();
  var password=document.getElementById('si-password')?.value;
  var stuckHint=document.getElementById('google-signin-stuck-hint');
  if(stuckHint) stuckHint.style.display='none';
  if(!email||!password){ T('Enter both email and password'); return; }
  try {
    var res=await fetch('/api/auth/login',{ method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ email, password }) });
    var data=await res.json();
    if(!res.ok){ T(data.error||'Sign in failed'); return; }
    await persistAuthSession(data, 'Signed in successfully ✓');
  } catch(err){ console.error(err); T('Unable to sign in — check your connection'); }
}

async function handleForgotPassword(){
  const email = document.getElementById('fp-email')?.value.trim();
  if(!email){ T('Please enter your email'); return; }
  try {
    await fetch('/api/auth/forgot-password', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ email }),
    });
  } catch(err) {
    console.error('Forgot-password request failed:', err);
  }
  // Same confirmation regardless of outcome -- matches the backend, which
  // never reveals whether the email actually belongs to an account.
  const form = document.getElementById('fp-form');
  const sent = document.getElementById('fp-sent');
  if(form) form.style.display = 'none';
  if(sent) sent.style.display = '';
}

async function handleResetPassword(){
  const pw1 = document.getElementById('rp-password')?.value;
  const pw2 = document.getElementById('rp-password2')?.value;
  if(!pw1 || pw1.length < 8){ T('Password must be at least 8 characters'); return; }
  if(pw1 !== pw2){ T('Passwords do not match'); return; }
  if(!RESET_TOKEN){ T('This reset link is invalid — please request a new one'); return; }
  try {
    const res = await fetch('/api/auth/reset-password', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ token: RESET_TOKEN, password: pw1 }),
    });
    const data = await res.json();
    if(!res.ok){ T(data.error || 'Unable to reset password'); return; }
    RESET_TOKEN = null;
    T('Password reset — please sign in');
    SP('signin');
  } catch(err){ console.error(err); T('Unable to reset password — check your connection'); }
}

function toggleAgentFields(role){
  var agentEls=document.querySelectorAll('.agent-only');
  var providerEls=document.querySelectorAll('.provider-only');
  agentEls.forEach(function(e){ e.style.display = (role==='agent') ? 'block' : 'none'; });
  providerEls.forEach(function(e){ e.style.display = (role==='provider') ? 'block' : 'none'; });
}

async function handleSignUp(){
  var name=document.getElementById('su-name')?.value.trim();
  var email=document.getElementById('su-email')?.value.trim();
  var phone=document.getElementById('su-phone')?.value.trim();
  var role=document.getElementById('su-role')?.value || 'buyer';
  var license=document.getElementById('su-license')?.value.trim();
  var agency=document.getElementById('su-agency')?.value.trim();
  var skills=document.getElementById('su-skills')?.value.trim().split(',').map(function(s){ return s.trim(); }).filter(Boolean);
  var hourly_rate=parseFloat(document.getElementById('su-hourly-rate')?.value||0);
  var location=document.getElementById('su-location')?.value.trim();
  var password=document.getElementById('su-password')?.value;
  if(!name||!email||!password){ T('Name, email and password are required'); return; }
  try {
    var body={ name, email, phone, role, license_number:license, agency_name:agency, password };
    if(role==='provider'){
      body.skills=skills;
      body.hourly_rate=hourly_rate;
      body.location=location;
    }
    var res=await fetch('/api/auth/register',{ method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body) });
    var data=await res.json();
    if(!res.ok){ T(data.error||'Sign up failed'); return; }
    await persistAuthSession(data, 'Account created ✓');
  } catch(err){ console.error(err); T('Unable to create account — check your connection'); }
}

// ═══ PRICE HISTORY CHART (Chart.js) ═══
function openPriceHistory(propId){
  const p=PROPS[propId];if(!p||!p.raw)return;
  let modal=document.getElementById('m-history');
  if(!modal){
    modal=document.createElement('div');
    modal.id='m-history';
    modal.className='mo';
    modal.innerHTML=`<div class="md" style="max-width:560px;">
      <div class="mh"><div class="mt" id="ph-title">Price History</div><button class="mx" onclick="CM('m-history')">✕</button></div>
      <div class="mb">
        <div style="font-size:13px;color:var(--stone);margin-bottom:16px;" id="ph-sub"></div>
        <div style="position:relative;height:220px;margin-bottom:16px;"><canvas id="ph-chart"></canvas></div>
        <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px;margin-bottom:16px;" id="ph-stats"></div>
        <div style="background:var(--sur2);border-radius:var(--r);padding:12px 14px;border:1px solid var(--bdr);font-size:12px;color:var(--stone);">
          📊 Price data based on comparable sales in <span id="ph-area"></span>. Updated quarterly from OMARI Market Index.
        </div>
      </div>
    </div>`;
    modal.addEventListener('click',e=>{if(e.target===modal)CM('m-history');});
    document.body.appendChild(modal);
  }
  document.getElementById('ph-title').textContent='Price History — '+p.n;
  document.getElementById('ph-sub').textContent='Comparable sale prices in '+p.l.split(',')[0]+' over the past 5 years';
  document.getElementById('ph-area').textContent=p.l.split(',')[0];
  const base=p.raw;
  const history=[
    Math.round(base*0.72),Math.round(base*0.78),Math.round(base*0.85),
    Math.round(base*0.91),Math.round(base*0.96),base
  ];
  const pct=((base-history[0])/history[0]*100).toFixed(1);
  const annual=((base/history[0])**(1/5)-1)*100;
  document.getElementById('ph-stats').innerHTML=`
    <div style="background:var(--sur2);border-radius:var(--r);padding:11px 13px;border:1px solid var(--bdr);text-align:center;">
      <div style="font-size:10px;color:var(--stone);text-transform:uppercase;letter-spacing:.04em;margin-bottom:3px;">Current Price</div>
      <div style="font-size:14px;font-weight:700;color:var(--dark);font-family:'Playfair Display',serif;">${p.p}</div>
    </div>
    <div style="background:#E8F5EE;border-radius:var(--r);padding:11px 13px;border:1px solid rgba(27,94,32,.15);text-align:center;">
      <div style="font-size:10px;color:#1B5E20;text-transform:uppercase;letter-spacing:.04em;margin-bottom:3px;">5-Yr Growth</div>
      <div style="font-size:14px;font-weight:700;color:#1B5E20;font-family:'Playfair Display',serif;">+${pct}%</div>
    </div>
    <div style="background:var(--sur2);border-radius:var(--r);padding:11px 13px;border:1px solid var(--bdr);text-align:center;">
      <div style="font-size:10px;color:var(--stone);text-transform:uppercase;letter-spacing:.04em;margin-bottom:3px;">Annual Return</div>
      <div style="font-size:14px;font-weight:700;color:var(--dark);font-family:'Playfair Display',serif;">${annual.toFixed(1)}%</div>
    </div>`;
  // Destroy old chart if exists
  if(window._phChart)window._phChart.destroy();
  const script=document.createElement('script');
  script.src='https://cdnjs.cloudflare.com/ajax/libs/Chart.js/4.4.1/chart.umd.js';
  script.onload=function(){
    const ctx=document.getElementById('ph-chart').getContext('2d');
    window._phChart=new window.Chart(ctx,{
      type:'line',
      data:{
        labels:['2021','2022','2023','2024','2025','2026'],
        datasets:[{label:'Price (KES)',data:history,borderColor:'#0F0F0D',backgroundColor:'rgba(200,168,75,.12)',borderWidth:2,pointBackgroundColor:'#C8A84B',pointRadius:4,fill:true,tension:0.4}]
      },
      options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{display:false}},scales:{y:{ticks:{callback:v=>'KES '+(v>=1e6?(v/1e6).toFixed(1)+'M':v.toLocaleString()),font:{size:10}},grid:{color:'rgba(138,128,112,.1)'}},x:{grid:{display:false},ticks:{font:{size:10}}}}}
    });
  };
  if(!window.Chart)document.head.appendChild(script);
  else{
    const ctx=document.getElementById('ph-chart').getContext('2d');
    if(window._phChart)window._phChart.destroy();
    window._phChart=new window.Chart(ctx,{
      type:'line',
      data:{labels:['2021','2022','2023','2024','2025','2026'],datasets:[{label:'Price (KES)',data:history,borderColor:'#0F0F0D',backgroundColor:'rgba(200,168,75,.12)',borderWidth:2,pointBackgroundColor:'#C8A84B',pointRadius:4,fill:true,tension:0.4}]},
      options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{display:false}},scales:{y:{ticks:{callback:v=>'KES '+(v>=1e6?(v/1e6).toFixed(1)+'M':v.toLocaleString()),font:{size:10}},grid:{color:'rgba(138,128,112,.1)'}},x:{grid:{display:false},ticks:{font:{size:10}}}}}
    });
  }
  OM2('m-history');
}

// ═══ INSTANT WHATSAPP DEEP LINK ═══
function waChat(propId){
  var p=PROPS[propId]; if(!p) return;
  var ag=AGENTS[p.ag]; if(!ag) return;
  var msg=encodeURIComponent('Hello '+ag.n+', I am interested in "'+p.n+'" listed on OMARI. Could you share more details?');
  var phone=(ag.phone||'+254700123456').replace(/[^0-9]/g,'');
  if(phone.startsWith('0')) phone='254'+phone.slice(1);
  window.open('https://wa.me/'+phone+'?text='+msg,'_blank');
}

// ═══ CALLBACK REQUEST ═══
function requestCallback(agentKey){
  const ag=AGENTS[agentKey];if(!ag)return;
  T(`Callback requested from ${ag.n} — expect a call within 2 hours ✓`);
}

// ═══ UPDATE PROPERTY DETAIL MODAL FOOTER with new actions ═══
// (OProp consolidated)

// ═══ AI CHAT BUTTON (floating) ═══
const aiBtn=document.createElement('button');
// Positioned via the .ai-chat-fab class (main.css) rather than inline style
// so the max-width:700px override there can actually win on mobile -- an
// inline style here would beat that media query the same way index.html's
// old inline flex:1 beat the map-search mobile rule.
aiBtn.className='ai-chat-fab';
aiBtn.innerHTML='🤖';
aiBtn.title='AI Property Assistant';
aiBtn.onmouseenter=function(){this.style.transform='scale(1.1)';this.style.background='#2a2a26';};
aiBtn.onmouseleave=function(){this.style.transform='';this.style.background='var(--dark)';};
aiBtn.onclick=openAIChat;
document.body.appendChild(aiBtn);

// ═══ SIMILAR PROPERTIES in property detail modal ═══
// (OProp consolidated)

// ═══ CURRENCY SWITCHER (top-right nav dropdown, Diaspora) ═══
// KES is the canonical currency everywhere in PROPS/rendered markup; other
// currencies are display-only conversions derived from the original KES text,
// never a second source of truth.
let CURRENT_CURRENCY = localStorage.getItem('omari_currency') || 'KES';
const FX_RATES = { KES: 1, USD: 130, GBP: 165 }; // KES per unit (approx)

function applyCurrencyToPrices(){
  // .trend-price (Market Trends) uses abbreviated "178K/m²" notation rather
  // than comma-grouped digits -- left in KES rather than mis-converting it.
  var rate = FX_RATES[CURRENT_CURRENCY];
  var label = CURRENT_CURRENCY;
  document.querySelectorAll('.pp').forEach(function(el){
    if(el.dataset.origKes === undefined) el.dataset.origKes = el.innerHTML;
    if(CURRENT_CURRENCY === 'KES'){
      el.innerHTML = el.dataset.origKes;
    } else {
      el.innerHTML = el.dataset.origKes.replace(/KES ([\d,]+)/g, function(m, n){
        var kes = parseInt(n.replace(/,/g,''));
        return label + ' ' + Math.round(kes / rate).toLocaleString();
      });
    }
  });
}

function toggleCurrencyMenu(){
  document.getElementById('cur-menu')?.classList.toggle('open');
}

function setCurrency(cur){
  CURRENT_CURRENCY = cur;
  localStorage.setItem('omari_currency', cur);
  document.querySelectorAll('.cur-opt').forEach(function(o){ o.classList.toggle('on', o.dataset.cur === cur); });
  var label = document.getElementById('cur-label'); if(label) label.textContent = cur;
  document.getElementById('cur-menu')?.classList.remove('open');
  applyCurrencyToPrices();
  T(cur === 'KES' ? 'Showing prices in KES' : 'Showing prices in ' + cur + ' (approx.)');
}

// Close the currency dropdown on an outside click, same convention as modals.
document.addEventListener('click', function(e){
  var wrap = document.getElementById('cur-wrap');
  if(wrap && !wrap.contains(e.target)) document.getElementById('cur-menu')?.classList.remove('open');
});

// ── Nav "Properties" dropdown (Buy / Rent / Stays / Land) ──────────────────
function toggleNavPropertiesMenu(e){
  if(e) e.stopPropagation();
  document.getElementById('nav-properties-menu')?.classList.toggle('open');
}
function navGoProperties(mode){
  document.getElementById('nav-properties-menu')?.classList.remove('open');
  var trigger = document.getElementById('nl-properties');
  if(mode==='stays'){ SP('stays', trigger); }
  else if(mode==='land'){ SP('land', trigger); }
  else { SP('properties', trigger); setTgl(mode); }
}
document.addEventListener('click', function(e){
  var wrap = document.querySelector('.nl-dropdown');
  if(wrap && !wrap.contains(e.target)) document.getElementById('nav-properties-menu')?.classList.remove('open');
});
window.toggleNavPropertiesMenu = toggleNavPropertiesMenu;
window.navGoProperties = navGoProperties;

function initCurrencySwitcher(){
  document.querySelectorAll('.cur-opt').forEach(function(o){ o.classList.toggle('on', o.dataset.cur === CURRENT_CURRENCY); });
  var label = document.getElementById('cur-label'); if(label) label.textContent = CURRENT_CURRENCY;
  applyCurrencyToPrices();
}
if(document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initCurrencySwitcher);
} else {
  initCurrencySwitcher();
}

window.toggleCurrencyMenu = toggleCurrencyMenu;
window.setCurrency = setCurrency;
window.applyCurrencyToPrices = applyCurrencyToPrices;

// ═══ VIEWING CALENDAR ═══
function openViewingCalendar(propId){
  const p=PROPS[propId];if(!p)return;
  let modal=document.getElementById('m-cal');
  if(!modal){
    modal=document.createElement('div');
    modal.id='m-cal';
    modal.className='mo';
    modal.innerHTML=`<div class="md">
      <div class="mh"><div class="mt">Schedule a Viewing</div><button class="mx" onclick="CM('m-cal')">✕</button></div>
      <div class="mb">
        <div style="font-size:13px;font-weight:600;color:var(--dark);margin-bottom:16px;" id="cal-prop"></div>
        <div style="font-size:12px;font-weight:700;color:var(--stone);text-transform:uppercase;letter-spacing:.05em;margin-bottom:12px;">Select a date</div>
        <div id="cal-grid" style="display:grid;grid-template-columns:repeat(7,1fr);gap:5px;margin-bottom:16px;"></div>
        <div style="font-size:12px;font-weight:700;color:var(--stone);text-transform:uppercase;letter-spacing:.05em;margin-bottom:10px;">Available times on <span id="cal-sel-date">—</span></div>
        <div id="cal-slots" style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:18px;"></div>
        <div class="fg"><label class="fl">Your Name</label><input class="fi" placeholder="Full name"></div>
        <div class="fg"><label class="fl">Phone</label><input class="fi" placeholder="07xx xxx xxx"></div>
        <div class="fg"><label class="fl">Finance Method</label><select class="fs"><option>Cash</option><option>Bank Mortgage</option><option>SACCO</option><option>Developer Plan</option></select></div>
        <button class="btn bp" style="width:100%;justify-content:center;" id="cal-confirm-btn" disabled onclick="CM('m-cal');T('Viewing confirmed! Check your SMS for details ✓')">Confirm Viewing</button>
      </div>
    </div>`;
    modal.addEventListener('click',e=>{if(e.target===modal)CM('m-cal');});
    document.body.appendChild(modal);
  }
  document.getElementById('cal-prop').textContent='📍 '+p.n+' — '+p.l;
  // Build next 14 days
  const today=new Date();
  const days=['Su','Mo','Tu','We','Th','Fr','Sa'];
  const grid=document.getElementById('cal-grid');
  grid.innerHTML=days.map(d=>`<div style="text-align:center;font-size:11px;font-weight:700;color:var(--stone);padding-bottom:4px;">${d}</div>`).join('');
  // padding
  const firstDow=today.getDay();
  for(let i=0;i<firstDow;i++) grid.innerHTML+=`<div></div>`;
  for(let i=0;i<14;i++){
    const d=new Date(today);d.setDate(today.getDate()+i);
    const isWeekend=d.getDay()===0||d.getDay()===6;
    const label=d.getDate();
    const month=d.toLocaleString('default',{month:'short'});
    grid.innerHTML+=`<div class="cal-day" onclick="selectDay(this)" data-date="${d.toDateString()}" style="text-align:center;padding:8px 4px;border-radius:8px;cursor:pointer;border:1px solid var(--bdr);background:${isWeekend?'var(--sur2)':'var(--sur)'};font-size:13px;font-weight:500;color:${isWeekend?'var(--stone)':'var(--dark)'};transition:all .15s;" onmouseenter="if(!this.classList.contains('cal-sel'))this.style.background='var(--sur2)'" onmouseleave="if(!this.classList.contains('cal-sel'))this.style.background='${isWeekend?'var(--sur2)':'var(--sur)'}'" ><div>${label}</div><div style="font-size:9px;color:var(--stone);">${month}</div></div>`
  }
  // selectDay defined above
    el.classList.add('cal-sel');el.style.background='var(--dark)';el.style.color='var(--cream)';el.style.outline='none';
    document.getElementById('cal-sel-date').textContent=dateStr;
    const slots=['9:00 AM','10:30 AM','12:00 PM','2:00 PM','3:30 PM','5:00 PM'];
    document.getElementById('cal-slots').innerHTML=slots.map(s=>`<button onclick="selectSlot(this)" style="padding:7px 14px;border-radius:8px;border:1px solid var(--bdr);background:var(--sur);font-family:'DM Sans',sans-serif;font-size:12.5px;cursor:pointer;transition:all .15s;" onmouseenter="this.style.background='var(--sur2)'" onmouseleave="if(!this.classList.contains('slot-sel'))this.style.background='var(--sur)'">${s}</button>`).join('');

  OM2('m-cal');
}

// (OBuy calendar merged into base OBuy)
// The old "HOME PAGE QUICK ACCESS ROW" here duplicated 4 of its 6 buttons
// (Map Search, Property Alerts, Market Trends, List a Property) against the
// "Browse by category" grid one scroll-tick below it. Its two genuinely
// unique destinations (Real Estate Blog, AI Property Assistant) were folded
// into that grid instead of keeping a second, mostly-redundant row.

// ═══ FOOTER UPDATE ═══
document.querySelectorAll('.fln').forEach(l=>{
  const txt=l.textContent.trim();
  if(txt==='List a Property') l.onclick=()=>SP('list-property');
  if(txt==='Blog') l.onclick=()=>SP('blog');
  if(txt==='About OMARI') l.onclick=()=>T('About page coming soon!');
  if(txt==='Careers') l.onclick=()=>T('Careers page coming soon!');
});



// ══════════════════════════════════════════════════
// COMPARE
// ══════════════════════════════════════════════════
function openCompare(){
  var ids=[...wishlist].slice(0,3);
  if(ids.length<2){T('Save at least 2 properties with ♡ first');return;}
  var fields=[{k:'p',l:'Price'},{k:'beds',l:'Beds'},{k:'baths',l:'Baths'},{k:'sz',l:'Size'},{k:'psm',l:'Price/m²'}];
  var html='<div style="display:grid;grid-template-columns:repeat('+ids.length+',1fr);gap:12px;">';
  ids.forEach(function(id){
    var p=PROPS[id];if(!p)return;
    html+='<div style="background:var(--sur2);border-radius:var(--r);overflow:hidden;border:1px solid var(--bdr);">';
    html+='<div class="pi '+p.ic+'" style="height:110px;position:relative;"><div class="pbdg '+p.bc+'" style="position:absolute;top:8px;right:8px;">'+p.bdg+'</div></div>';
    html+='<div style="padding:11px;"><div style="font-weight:600;font-size:13px;color:var(--dark);margin-bottom:5px;line-height:1.3;">'+p.n+'</div>';
    html+='<div style="font-size:11px;color:var(--stone);margin-bottom:9px;">📍 '+p.l+'</div>';
    fields.forEach(function(f){
      html+='<div style="display:flex;justify-content:space-between;font-size:12px;padding:4px 0;border-bottom:0.5px solid var(--bdr);"><span style="color:var(--stone);">'+f.l+'</span><span style="font-weight:600;color:var(--dark);">'+(p[f.k]||'—')+'</span></div>';
    });
    html+='<button class="btn bp" style="width:100%;justify-content:center;font-size:12px;padding:8px;margin-top:9px;" onclick="CM(\'m-compare\');OProp(\''+id+'\')">View Details</button></div></div>';
  });
  html+='</div>';
  document.getElementById('compare-content').innerHTML=html;
  OM2('m-compare');
}

// ══════════════════════════════════════════════════
// ACCOUNT SAVED COUNT
// ══════════════════════════════════════════════════
function updateAccSaved(){
  var e=document.getElementById('acc-saved');
  if(e) e.textContent=wishlist.size;
}
// (tFav updateAccSaved merged)

// Wire compare into properties toolbar
(function(){
  var tb=document.querySelector('#properties .sec > div[style*="display:flex"]');
  if(tb&&!tb.querySelector('[data-cmp]')){
    var b=document.createElement('button');
    b.className='btn bg';b.style.fontSize='12px';
    b.setAttribute('data-cmp','1');b.innerHTML='⚖️ Compare Saved';
    b.onclick=openCompare;tb.appendChild(b);
  }
})();

// ══════════════════════════════════════════════════
// SOCIAL SHARE SYSTEM
// ══════════════════════════════════════════════════
var APP_URL='https://omari.co.ke';
var _sharePropId=null, _shareTab='short', _shareIsReal=false;

var AD_COPY={
  short:function(p,ag){
    return '🏠 *'+p.n+'*\n📍 '+p.l+'\n💰 '+p.p+(p.s||'')+'\n'+(p.beds?'🛏 '+p.beds+' Beds   ':'')+( p.baths?'🚿 '+p.baths+' Baths   ':'')+'📐 '+p.sz+'\n\n👤 '+ag.n+' · '+(ag.phone||'+254 797 330 662')+'\n🔗 '+APP_URL+'/listing\n\n_OMARI — Kenya\'s Trusted Real Estate Platform_';
  },
  full:function(p,ag){
    var feats=(p.feat||[]).slice(0,5).map(function(f){return '• '+f;}).join('\n');
    return '🏠 *PROPERTY FOR '+(p.t==='rent'?'RENT':p.t==='stay'?'BNB & STAY':'SALE')+' — '+p.l.toUpperCase()+'*\n\n*'+p.n+'*\n📍 '+p.l+'\n💰 *'+p.p+(p.s||'')+'*\n\n'+(p.beds?'🛏 '+p.beds+' Bedrooms\n':'')+(p.baths?'🚿 '+p.baths+' Bathrooms\n':'')+'📐 Size: '+p.sz+'\n\n✨ *Key Features:*\n'+feats+'\n\n✅ Verified Listing\n\n👤 *Agent:* '+ag.n+'\n📞 '+(ag.phone||'+254 797 330 662')+'\n\n🔗 Full details: '+APP_URL+'/listing\n📲 Book viewing: '+APP_URL+'\n\n_OMARI · omari.co.ke · M-Pesa Accepted_';
  },
  diaspora:function(p,ag){
    var usd=p.raw?'(approx. USD '+Math.round(p.raw/130).toLocaleString()+')':'';
    return '🇰🇪 *Investing in Kenya from Abroad?*\n\n*'+p.n+'*\n📍 '+p.l+'\n💰 '+p.p+(p.s||'')+' '+usd+'\n\n🏠 '+(p.beds?p.beds+' Bed · ':'')+( p.baths?p.baths+' Bath · ':'')+p.sz+'\n\n✅ Verified listing · Title deed confirmed\n📹 Virtual tour available — explore remotely\n📅 Live video call with agent available\n💳 USD/GBP/SWIFT payments accepted\n📜 Legal escrow & conveyancing support\n\n👤 *Agent:* '+ag.n+'\n📞 '+(ag.phone||'+254 797 330 662')+'\n\n🔗 '+APP_URL+'/listing\n\n_OMARI — Trusted by the Kenyan Diaspora_';
  }
};

// Real-listing equivalent of AD_COPY -- same three tabs, real fields. Unlike
// the mock version, "Verified" claims are only made when verification_tier
// actually says so, not unconditionally.
var REAL_AD_COPY={
  short:function(row){
    var priceLabel='KES '+Number(row.price).toLocaleString()+(row.type==='rent'?'/mo':row.type==='stay'?'/night':'');
    var specs=(row.bedrooms?'🛏 '+row.bedrooms+' Beds   ':'')+(row.bathrooms?'🚿 '+row.bathrooms+' Baths   ':'')+(row.size?'📐 '+row.size:'');
    return '🏠 *'+row.title+'*\n📍 '+(row.town||row.area||'')+', '+row.county+'\n💰 '+priceLabel+'\n'+specs+'\n\n👤 '+(row.agent_name||'OMARI Agent')+' · '+(row.agent_phone||'')+'\n🔗 '+APP_URL+'\n\n_OMARI — Kenya\'s Trusted Real Estate Platform_';
  },
  full:function(row){
    var priceLabel='KES '+Number(row.price).toLocaleString()+(row.type==='rent'?'/mo':row.type==='stay'?'/night':'');
    var typeLabel=row.type==='rent'?'RENT':row.type==='stay'?'BNB & STAY':'SALE';
    var feats=Array.isArray(row.features)?row.features:[];
    var body=feats.length ? feats.slice(0,6).map(function(f){return '✓ '+f;}).join('\n') : (row.description||'');
    return '🏠 *PROPERTY FOR '+typeLabel+' — '+((row.town||row.area||'')+', '+row.county).toUpperCase()+'*\n\n*'+row.title+'*\n📍 '+(row.town||row.area||'')+', '+row.county+'\n💰 *'+priceLabel+'*\n\n'+(row.bedrooms?'🛏 '+row.bedrooms+' Bedrooms\n':'')+(row.bathrooms?'🚿 '+row.bathrooms+' Bathrooms\n':'')+(row.size?'📐 Size: '+row.size+'\n':'')+'\n✨ *Details:*\n'+body+'\n\n'+(row.verification_tier==='verified'?'✅ Verified Listing\n\n':'')+'👤 *Agent:* '+(row.agent_name||'OMARI Agent')+'\n📞 '+(row.agent_phone||'')+'\n\n🔗 '+APP_URL+'\n\n_OMARI · omari.co.ke · M-Pesa Accepted_';
  },
  diaspora:function(row){
    var priceLabel='KES '+Number(row.price).toLocaleString()+(row.type==='rent'?'/mo':row.type==='stay'?'/night':'');
    return '🇰🇪 *Investing in Kenya from Abroad?*\n\n*'+row.title+'*\n📍 '+(row.town||row.area||'')+', '+row.county+'\n💰 '+priceLabel+'\n\n🏠 '+(row.bedrooms?row.bedrooms+' Bed · ':'')+(row.bathrooms?row.bathrooms+' Bath · ':'')+(row.size||'')+'\n\n'+(row.verification_tier==='verified'?'✅ Verified listing · Ownership document confirmed\n':'')+'📅 Live video call with agent available\n💳 USD/GBP/SWIFT payments accepted\n\n👤 *Agent:* '+(row.agent_name||'OMARI Agent')+'\n📞 '+(row.agent_phone||'')+'\n\n🔗 '+APP_URL+'\n\n_OMARI — Trusted by the Kenyan Diaspora_';
  }
};

function openShareModal(propId){
  var real=REAL_PROPERTIES_CACHE[propId];
  if(real){
    _shareIsReal=true; _sharePropId=propId; _shareTab='short';
    var img=document.getElementById('sh-img');
    img.className='scp-img';
    img.style.backgroundImage=real.cover_photo?'url(\''+safeAssetUrl(real.cover_photo)+'\')':'';
    img.style.backgroundSize='cover'; img.style.backgroundPosition='center';
    document.getElementById('sh-badge').textContent=real.type==='rent'?'For Rent':real.type==='land'?'Land':real.type==='stay'?'BnB & Stays':'For Sale';
    document.getElementById('sh-price').textContent='KES '+Number(real.price).toLocaleString()+(real.type==='rent'?'/mo':real.type==='stay'?'/night':'');
    document.getElementById('sh-name').textContent=real.title;
    document.getElementById('sh-loc').textContent='📍 '+(real.town||real.area||'')+(real.county?', '+real.county:'');
    var rspecs=[real.bedrooms&&('🛏 '+real.bedrooms),real.bathrooms&&('🚿 '+real.bathrooms),real.size&&('📐 '+real.size)].filter(Boolean);
    document.getElementById('sh-specs').textContent=rspecs.join('  ');
    var rav=document.getElementById('sh-ag-av');
    rav.textContent=real.agent_name?real.agent_name.charAt(0).toUpperCase():'A';
    rav.className='sab-av'; rav.style.background='';
    document.getElementById('sh-ag-name').textContent=real.agent_name||'OMARI Agent';
    document.getElementById('sh-ag-info').textContent=(real.verification_tier==='verified'?'✓ OMARI Verified · ':'')+(real.agent_phone||'');
    document.querySelectorAll('.stab').forEach(function(t){t.classList.remove('on');});
    var rfirstTab=document.querySelector('.stab');if(rfirstTab)rfirstTab.classList.add('on');
    updateShareCopy();
    OM2('m-share');
    return;
  }
  _shareIsReal=false;
  var p=PROPS[propId];if(!p)return;
  var ag=AGENTS[p.ag];if(!ag)return;
  _sharePropId=propId; _shareTab='short';
  // Preview card
  document.getElementById('sh-img').className='scp-img '+p.ic;
  document.getElementById('sh-badge').textContent=p.bdg;
  document.getElementById('sh-price').textContent=p.p+(p.s||'');
  document.getElementById('sh-name').textContent=p.n;
  document.getElementById('sh-loc').textContent='📍 '+p.l;
  var specs=[p.beds&&('🛏 '+p.beds),p.baths&&('🚿 '+p.baths),'📐 '+p.sz].filter(Boolean);
  document.getElementById('sh-specs').textContent=specs.join('  ');
  // Agent banner
  var av=document.getElementById('sh-ag-av');
  av.textContent=ag.i; av.className='sab-av '+(ag.avbg?'':ag.avc);
  if(ag.avbg)av.style.background=ag.avbg; else av.style.background='';
  document.getElementById('sh-ag-name').textContent=ag.n+' · '+ag.tx;
  document.getElementById('sh-ag-info').textContent='OMARI Verified Agent · '+(ag.phone||'+254 797 330 662');
  // Reset tabs
  document.querySelectorAll('.stab').forEach(function(t){t.classList.remove('on');});
  var firstTab=document.querySelector('.stab');if(firstTab)firstTab.classList.add('on');
  updateShareCopy();
  OM2('m-share');
}

function setShareTab(el,tab){
  _shareTab=tab;
  document.querySelectorAll('.stab').forEach(function(t){t.classList.remove('on');});
  el.classList.add('on');
  updateShareCopy();
}

function updateShareCopy(){
  if(_shareIsReal){
    var real=REAL_PROPERTIES_CACHE[_sharePropId];if(!real)return;
    var rfn=REAL_AD_COPY[_shareTab]||REAL_AD_COPY.short;
    var rel=document.getElementById('sh-copy');
    if(rel)rel.value=rfn(real);
    return;
  }
  var p=PROPS[_sharePropId];if(!p)return;
  var ag=AGENTS[p.ag];
  var fn=AD_COPY[_shareTab]||AD_COPY.short;
  var el=document.getElementById('sh-copy');
  if(el)el.value=fn(p,ag);
}

function copyShareText(){
  var ta=document.getElementById('sh-copy');if(!ta)return;
  if(navigator.clipboard){navigator.clipboard.writeText(ta.value).then(function(){T('Ad copy copied to clipboard ✓');});}
  else{ta.select();document.execCommand('copy');T('Copied ✓');}
}

function copyPropertyLink(){
  var link=APP_URL+'/listing/'+_sharePropId;
  if(navigator.clipboard){navigator.clipboard.writeText(link).then(function(){T('Link copied ✓');});}
  else{T('Copy: '+link);}
  CM('m-share');
}

function shareToWhatsApp(){
  updateShareCopy();
  var text=document.getElementById('sh-copy').value;
  window.open('https://wa.me/?text='+encodeURIComponent(text),'_blank');
  T('Opening WhatsApp…');
}
function shareToFacebook(){
  var link=encodeURIComponent(APP_URL+'/listing/'+_sharePropId);
  window.open('https://www.facebook.com/sharer/sharer.php?u='+link,'_blank','width=600,height=500');
  T('Opening Facebook share…');
}
function shareToInstagram(){
  updateShareCopy();
  var text=document.getElementById('sh-copy').value;
  if(navigator.clipboard){
    navigator.clipboard.writeText(text).then(function(){T('Caption copied — open Instagram and paste ✓');});
  } else { T('Copy the ad text above and paste into Instagram'); }
  CM('m-share');
}
function shareToX(){
  var tweet;
  if(_shareIsReal){
    var real=REAL_PROPERTIES_CACHE[_sharePropId];if(!real)return;
    tweet='🏠 '+real.title+' — '+(real.town||real.area||'')+', '+real.county+'\n💰 KES '+Number(real.price).toLocaleString()+(real.type==='rent'?'/mo':real.type==='stay'?'/night':'')+'\n'+(real.bedrooms?'🛏 '+real.bedrooms+' ':'')+(real.bathrooms?'🚿 '+real.bathrooms+' ':'')+(real.size||'')+'\n\nListed on OMARI '+APP_URL+' #KenyaRealEstate #NairobiHomes #KenyaProperty';
  } else {
    var p=PROPS[_sharePropId];if(!p)return;
    tweet='🏠 '+p.n+' — '+p.l+'\n💰 '+p.p+(p.s||'')+'\n'+(p.beds?'🛏 '+p.beds+' ':('' ))+(p.baths?'🚿 '+p.baths+' ':'')+p.sz+'\n\nListed on OMARI '+APP_URL+' #KenyaRealEstate #NairobiHomes #KenyaProperty';
  }
  window.open('https://twitter.com/intent/tweet?text='+encodeURIComponent(tweet),'_blank','width=600,height=400');
  T('Opening X (Twitter)…');
}
function shareToSMS(){
  var sms;
  if(_shareIsReal){
    var real=REAL_PROPERTIES_CACHE[_sharePropId];if(!real)return;
    sms=real.title+' - '+(real.town||real.area||'')+', '+real.county+' - KES '+Number(real.price).toLocaleString()+(real.type==='rent'?'/mo':real.type==='stay'?'/night':'')+'. Contact '+(real.agent_name||'OMARI')+': '+(real.agent_phone||'')+'. OMARI: '+APP_URL;
    window.location.href='sms:?body='+encodeURIComponent(sms);
    T('Opening SMS…');
    return;
  }
  var p=PROPS[_sharePropId];if(!p)return;
  var ag=AGENTS[p.ag];
  sms=p.n+' - '+p.l+' - '+p.p+(p.s||'')+'. Contact '+ag.n+': '+(ag.phone||'+254 797 330 662')+'. OMARI: '+APP_URL;
  window.location.href='sms:?body='+encodeURIComponent(sms);
  T('Opening SMS…');
}
// ══════════════════════════════════════════════════
// VIRTUAL TOUR v2 — FULL ROOM NAVIGATION
// ══════════════════════════════════════════════════
var VT_ROOMS={
  default:[
    {name:'Living Room',    sub:'Main living & entertainment area',   gradient:['#1a2a3a','#2c4a6a'],icon:'🛋️',hotspots:[{t:'40%',l:'65%',label:'Dining Area'},{t:'70%',l:'25%',label:'Hallway'}]},
    {name:'Master Bedroom', sub:'Spacious master en-suite',           gradient:['#2d1b4e','#5a3880'],icon:'🛏️',hotspots:[{t:'45%',l:'20%',label:'En-suite Bath'},{t:'30%',l:'70%',label:'Walk-in Closet'}]},
    {name:'Kitchen',        sub:'Modern fitted kitchen',              gradient:['#1a2e1a','#2d5a2d'],icon:'🍳',hotspots:[{t:'55%',l:'75%',label:'Dining Area'},{t:'35%',l:'15%',label:'Utility Room'}]},
    {name:'Bathroom',       sub:'En-suite with tub & shower',         gradient:['#1a2a3a','#1a4a6a'],icon:'🚿',hotspots:[{t:'60%',l:'80%',label:'Master Bedroom'}]},
    {name:'Dining Area',    sub:'Open-plan dining & kitchen flow',    gradient:['#2a1a10','#5a3820'],icon:'🍽️',hotspots:[{t:'40%',l:'25%',label:'Living Room'},{t:'50%',l:'75%',label:'Kitchen'}]},
    {name:'Exterior',       sub:'Front of property & driveway',       gradient:['#0a2a0a','#1a4a1a'],icon:'🏡',hotspots:[{t:'50%',l:'60%',label:'Entrance'},{t:'65%',l:'30%',label:'Garden'}]},
    {name:'Garden / Yard',  sub:'Landscaped outdoor space',           gradient:['#1a3a0a','#2a5a10'],icon:'🌿',hotspots:[{t:'35%',l:'50%',label:'Pool Area'}]},
    {name:'Parking / Garage',sub:'Covered parking area',             gradient:['#2a2a2a','#4a4a4a'],icon:'🚗',hotspots:[{t:'45%',l:'70%',label:'Exterior'}]}
  ],
  stay:[
    {name:'Main Living Area',sub:'Open-plan lounge & entertainment',  gradient:['#1a2a3a','#2c4a6a'],icon:'🛋️',hotspots:[{t:'40%',l:'70%',label:'Terrace'}]},
    {name:'Bedroom 1',       sub:'Master bedroom with garden view',   gradient:['#2d1b4e','#5a3880'],icon:'🛏️',hotspots:[{t:'55%',l:'25%',label:'En-suite'}]},
    {name:'Bedroom 2',       sub:'Second bedroom — twin beds',        gradient:['#1B4332','#40916C'],icon:'🛏️',hotspots:[{t:'40%',l:'65%',label:'Hallway'}]},
    {name:'Kitchen',         sub:'Fully equipped modern kitchen',     gradient:['#1a2e1a','#2d5a2d'],icon:'🍳',hotspots:[{t:'45%',l:'75%',label:'Dining'}]},
    {name:'Private Terrace', sub:'Outdoor terrace with scenic views', gradient:['#0a2a0a','#1a4a1a'],icon:'🌅',hotspots:[{t:'50%',l:'30%',label:'Pool Area'}]},
    {name:'Pool Area',       sub:'Private pool & sun deck',           gradient:['#005578','#0088bb'],icon:'🏊',hotspots:[{t:'35%',l:'70%',label:'Garden'}]}
  ],
  land:[
    {name:'Entrance / Gate', sub:'Property entrance and access road', gradient:['#5c3018','#8b4a28'],icon:'🚪',hotspots:[{t:'50%',l:'60%',label:'Front View'}]},
    {name:'Front View',      sub:'View from the front of the plot',   gradient:['#3a2a10','#6a4a20'],icon:'📍',hotspots:[{t:'45%',l:'30%',label:'Side View'}]},
    {name:'Side View',       sub:'Side boundary and surroundings',    gradient:['#2a3a10','#4a5a20'],icon:'📐',hotspots:[{t:'40%',l:'65%',label:'Rear View'}]},
    {name:'Rear View',       sub:'Back of the plot boundary',         gradient:['#1a3010','#3a5020'],icon:'🌿',hotspots:[{t:'50%',l:'40%',label:'Entrance'}]},
    {name:'Aerial View',     sub:'Drone view of full plot size',      gradient:['#103040','#205060'],icon:'🛩️',hotspots:[]}
  ]
};

var _vt2Id=null,_vt2Cur=0,_vt2Rooms=[],_vtDragX=0,_vtDragging=false;

function openVirtualTour2(propId){
  var p=PROPS[propId];if(!p)return;
  _vt2Id=propId; _vt2Cur=0;
  _vt2Rooms=VT_ROOMS[p.t==='stay'?'stay':p.t==='land'?'land':'default'];
  document.getElementById('vt2-title').textContent='Virtual Tour — '+p.n;
  document.getElementById('vt2-sub').textContent='📍 '+p.l+'  ·  '+_vt2Rooms.length+' rooms/views';
  document.getElementById('vt2-book-btn').onclick=function(){CM('m-vtour2');if(p.t==='buy')OBuy(propId);else if(p.t==='rent')ORent(propId);else if(p.t==='stay')OS_stay(propId);else OLand(propId);};
  document.getElementById('vt2-share-btn').onclick=function(){CM('m-vtour2');openShareModal(propId);};
  document.getElementById('vt2-enquire-btn').onclick=function(){CM('m-vtour2');OAgent(p.ag);};
  document.getElementById('vt2-videocall-btn').onclick=function(){T('Video call request sent — agent will WhatsApp you to confirm ✓');};
  renderVT2(0);
  OM2('m-vtour2');
}

function renderVT2(idx){
  _vt2Cur=(idx+_vt2Rooms.length)%_vt2Rooms.length;
  var room=_vt2Rooms[_vt2Cur];
  var scene=document.getElementById('vt2-scene');
  if(!scene)return;
  scene.style.background='linear-gradient(135deg,'+room.gradient[0]+' 0%,'+room.gradient[1]+' 100%)';
  var content=document.getElementById('vt2-content');
  if(content)content.innerHTML='<div style="font-size:54px;margin-bottom:12px;">'+room.icon+'</div><div style="color:rgba(255,255,255,.35);font-size:12px;letter-spacing:.08em;text-transform:uppercase;">Drag to look around</div>';
  var lbl=document.getElementById('vt2-room-label');if(lbl)lbl.textContent=room.name;
  var sub=document.getElementById('vt2-room-sub');if(sub)sub.textContent=room.sub;
  // Hotspots
  var hc=document.getElementById('vt2-hotspots');
  if(hc)hc.innerHTML=room.hotspots.map(function(h,i){
    return '<div class="vt-hotspot" style="top:'+h.t+';left:'+h.l+';" onclick="vtHotspot2('+i+',event)" title="Go to: '+h.label+'"><span style="font-size:11px;color:#fff;font-weight:700;">↗</span></div>';
  }).join('');
  window._vt2Hotspots=room.hotspots;
  // Progress dots
  var dots=document.getElementById('vt2-dots');
  if(dots)dots.innerHTML=_vt2Rooms.map(function(_,i){
    return '<div class="vt-dot '+(i===_vt2Cur?'on':'')+'" onclick="renderVT2('+i+')"></div>';
  }).join('');
  // Thumbnail rail
  var thumbColors=['iv','imn','ia','id','itw','im','iab','inn'];
  var tr=document.getElementById('vt2-thumbrail');
  if(tr)tr.innerHTML=_vt2Rooms.map(function(r,i){
    return '<div class="vt-thumb '+(i===_vt2Cur?'on':'')+' pi '+thumbColors[i%thumbColors.length]+'" style="min-height:unset;" onclick="renderVT2('+i+')"><div class="vt-thumb-label">'+r.name.split(' ')[0]+'</div></div>';
  }).join('');
}

function vt2Nav(dir){renderVT2(_vt2Cur+dir);}
function vtHotspot2(idx,e){
  if(e)e.stopPropagation();
  var label=(window._vt2Hotspots[idx]||{}).label||'';
  T('Moving to '+label+'…');
  renderVT2(_vt2Cur+1);
}
function vtDragStart(e){_vtDragging=true;_vtDragX=e.clientX;}
function vtDragMove(e){
  if(!_vtDragging)return;
  var dx=e.clientX-_vtDragX;
  if(Math.abs(dx)>70){vt2Nav(dx>0?-1:1);_vtDragX=e.clientX;}
}
function vtDragEnd(){_vtDragging=false;}
function vtTouchStart(e){_vtDragX=e.touches[0].clientX;}
function vtTouchMove(e){
  var dx=e.touches[0].clientX-_vtDragX;
  if(Math.abs(dx)>55){vt2Nav(dx>0?-1:1);_vtDragX=e.touches[0].clientX;}
}

// ══════════════════════════════════════════════════
// PCARD PATCH — share + VT on every card
// (Must run BEFORE renderAll)
// ══════════════════════════════════════════════════
// (pCard merged)

// ══════════════════════════════════════════════════
// AGENT DASHBOARD — listings, leads, share panel
// ══════════════════════════════════════════════════
function renderAgentDashboard(){
  var myListings=['buy1','buy2','buy5','rent2','stay1'];
  var ll=document.getElementById('agent-listings');
  if(ll){
    ll.innerHTML=myListings.map(function(id){
      var p=PROPS[id];if(!p)return'';
      return '<div style="background:var(--sur);border-radius:var(--r);border:1px solid var(--bdr);padding:12px 14px;margin-bottom:9px;display:flex;gap:12px;align-items:center;">'
        +'<div class="pi '+p.ic+'" style="width:64px;height:48px;border-radius:7px;flex-shrink:0;min-height:unset;"></div>'
        +'<div style="flex:1;min-width:0;">'
          +'<div style="font-size:13px;font-weight:600;color:var(--dark);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">'+p.n+'</div>'
          +'<div style="font-size:11px;color:var(--stone);">'+p.l+' · '+p.p+(p.s||'')+'</div>'
          +'<div style="display:flex;gap:7px;margin-top:5px;align-items:center;">'
            +'<span class="vbdg" style="margin-bottom:0;">✓ Live</span>'
            +'<span style="font-size:10px;color:var(--stone);">👁 '+Math.floor(Math.random()*200+50)+' views</span>'
          +'</div>'
        +'</div>'
        +'<div style="display:flex;flex-direction:column;gap:5px;flex-shrink:0;">'
          +'<button class="btn bg" style="font-size:11px;padding:5px 10px;" onclick="OProp(\''+id+'\')">View</button>'
          +'<button class="btn bg" style="font-size:11px;padding:5px 10px;" onclick="openVirtualTour2(\''+id+'\')">🏠 Tour</button>'
          +'<button class="btn bg" style="font-size:11px;padding:5px 10px;" onclick="openShareModal(\''+id+'\')">📤 Share</button>'
        +'</div>'
      +'</div>';
    }).join('');
  }
  var leads=[
    {name:'Grace Wanjiru', prop:'5-Bed Garden Villa',  type:'Viewing Request',  time:'2 hrs ago',  phone:'+254 712 345 111'},
    {name:'David Otieno',  prop:'3-Bed Exec Apt',      type:'WhatsApp Enquiry', time:'4 hrs ago',  phone:'+254 722 456 222'},
    {name:'Aisha Mohamed', prop:'Luxury Beach Villa',  type:'Virtual Tour',     time:'Yesterday',  phone:'+254 733 567 333'},
    {name:'James Kariuki', prop:'5-Bed Garden Villa',  type:'Price Enquiry',    time:'Yesterday',  phone:'+254 744 678 444'},
    {name:'Wanjiku Njeri', prop:'3-Bed Exec Apt',      type:'Callback Request', time:'2 days ago', phone:'+254 755 789 555'}
  ];
  var lc=document.getElementById('agent-leads');
  if(lc){
    lc.innerHTML=leads.map(function(l){
      return '<div style="background:var(--sur);border-radius:var(--r);border:1px solid var(--bdr);padding:11px 13px;margin-bottom:8px;display:flex;align-items:center;gap:10px;">'
        +'<div style="width:36px;height:36px;border-radius:50%;background:var(--dark);display:flex;align-items:center;justify-content:center;color:var(--gold);font-size:12px;font-weight:700;flex-shrink:0;">'+l.name.split(' ').map(function(w){return w[0];}).join('')+'</div>'
        +'<div style="flex:1;min-width:0;">'
          +'<div style="font-size:13px;font-weight:600;color:var(--dark);">'+l.name+'</div>'
          +'<div style="font-size:11px;color:var(--stone);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">'+l.type+' · '+l.prop+'</div>'
          +'<div style="font-size:10px;color:var(--stone);margin-top:1px;">'+l.time+'</div>'
        +'</div>'
        +'<div style="display:flex;flex-direction:column;gap:4px;flex-shrink:0;">'
          +'<button class="wa-btn" style="font-size:11px;padding:4px 9px;" onclick="T(\'Opening WhatsApp with '+l.name+'…\')">WhatsApp</button>'
          +'<button class="btn bg" style="font-size:11px;padding:4px 9px;" onclick="T(\'Calling '+l.phone+'…\')">Call</button>'
        +'</div>'
      +'</div>';
    }).join('');
  }
}



// ══════════════════════════════════════════════════
// SP PATCH — wire agent-dashboard + mobile menu
// ══════════════════════════════════════════════════
// (SP consolidated)

// ══════════════════════════════════════════════════
// OProp PATCH — add Share + VT to property modal
// ══════════════════════════════════════════════════
// (OProp consolidated)

// ══════════════════════════════════════════════════
// FINAL INIT — after ALL patches are applied
// ══════════════════════════════════════════════════

// ══════════════════════════════════════════════════
// INTERIOR DECOR MARKETPLACE DATA + RENDER
// ══════════════════════════════════════════════════
// skill: the real /api/services/market/providers skill value this decor
// category maps onto (see #prov-skill-filter). '' means no clean 1:1 skill
// exists for that category (Renovation, Smart Home) -- shows all providers
// rather than guessing wrong, same reasoning as SVC_CATEGORY_SKILL above.
var DECOR_SERVICES=[
  {icon:'🎨',col:'sp2',n:'Full Interior Design',desc:'Complete space planning, material selection, and project management for your home or office.',provs:'Studio Nia Kenya',price:'From KES 45,000',r:'4.9',pct:'28+',skill:'interior_design'},
  {icon:'🛋️',col:'sam',n:'Furniture & Fitout',desc:'Custom furniture sourcing, wardrobes, fitted kitchens and bespoke joinery.',provs:'Nairobi Woodcraft',price:'From KES 25,000',r:'4.8',pct:'42+',skill:'carpentry'},
  {icon:'🖼️',col:'sb',n:'Design Consultation',desc:'2-hour expert session covering colour palettes, layout, and materials for any room.',provs:'Décor Experts Kenya',price:'From KES 8,000',r:'4.9',pct:'65+',skill:'interior_design'},
  {icon:'🏗️',col:'srd',n:'Renovation & Remodelling',desc:'Kitchen and bathroom renovations, room conversions, and structural alterations.',provs:'BuildRight Kenya',price:'From KES 60,000',r:'4.7',pct:'19+',skill:''},
  {icon:'🌱',col:'sg2',n:'Outdoor & Landscaping',desc:'Garden design, patios, outdoor kitchens, pergolas and water features.',provs:'GreenScape Nairobi',price:'From KES 30,000',r:'4.8',pct:'35+',skill:'landscaping'},
  {icon:'💡',col:'stl',n:'Smart Home Setup',desc:'Automated lighting, climate control, security systems and home entertainment integration.',provs:'SmartHome Kenya',price:'From KES 55,000',r:'4.7',pct:'22+',skill:''},
];

function renderDecor(){
  var el=document.getElementById('g-decor');if(!el)return;
  el.innerHTML=DECOR_SERVICES.map(function(s){
    return '<div class="sc"><div class="sic '+s.col+'">'+s.icon+'</div>'
      +'<div class="sn">'+s.n+'</div>'
      +'<div class="sds">'+s.desc+'</div>'
      +'<div class="spv">👤 '+s.provs+'</div>'
      +'<div class="spr">'+s.price+'</div>'
      +'<div class="srt">⭐ '+s.r+' · '+s.pct+' designers</div>'
      +'<button class="sbt" onclick="openDecorBooking('+JSON.stringify(s.skill)+')">Book Consultation</button></div>';
  }).join('');
}

// Second surface of the same P0 fake-payment issue (this used to call the
// now-deleted OS(), same fake #m-mpesa PIN pad). Routes into the real
// provider marketplace instead -- same booking + STK payment path the
// Services page uses, pre-filtered to the closest matching real skill.
function openDecorBooking(skill){
  SP('services');
  setSvcTab('providers');
  var sel=document.getElementById('prov-skill-filter');
  if(sel) sel.value=skill||'';
  filterProvidersBySkill(skill||'');
}
window.openDecorBooking=openDecorBooking;

// ══════════════════════════════════════════════════
// MESSAGING SYSTEM
// ══════════════════════════════════════════════════
var MSG_THREADS=[
  {id:'t1',name:'Amina Kamau',role:'Property Agent',av:'AK',avc:'a1',prop:'5-Bed Garden Villa',last:'I can arrange a viewing this Saturday at 10am',time:'2h',unread:2},
  {id:'t2',name:'James Mutua',role:'Investment Specialist',av:'JM',avc:'a2',prop:'3-Bed Apartment',last:'The price is negotiable — owner is motivated',time:'5h',unread:0},
  {id:'t3',name:'CleanPro Kenya',role:'Service Provider',av:'CP',avc:'a3',prop:'Cleaning Service',last:'Service confirmed for Friday 9am. Please ensure access.',time:'1d',unread:1},
  {id:'t4',name:'Fatuma Wanjiku',role:'Coastal Property Expert',av:'FW',avc:'a4',prop:'Diani Beach Villa',last:'Virtual tour recording sent to your email',time:'2d',unread:0},
];

var MSG_CONVO={
  t1:[
    {from:'agent',text:'Hello! Thank you for enquiring about the 5-Bed Garden Villa in Karen.',time:'Yesterday 2:30pm'},
    {from:'me',   text:'Hi Amina, yes I\'m very interested. Is the price negotiable?',time:'Yesterday 3:15pm'},
    {from:'agent',text:'The owner is open to offers above KES 80M. I can arrange a viewing.',time:'Yesterday 4:00pm'},
    {from:'me',   text:'That sounds great. What days work best?',time:'Yesterday 4:45pm'},
    {from:'agent',text:'I can arrange a viewing this Saturday at 10am. Does that work for you?',time:'2 hours ago'},
  ]
};

var _activeMsgThread='t1';

function renderMsgThreads(){
  var el=document.getElementById('msg-threads');if(!el)return;
  el.innerHTML=MSG_THREADS.map(function(t){
    var active=t.id===_activeMsgThread;
    return '<div onclick="openThread(\'' + t.id + '\')" style="padding:13px 16px;border-bottom:1px solid var(--bdr);cursor:pointer;display:flex;gap:10px;align-items:center;background:'+(active?'var(--sur2)':'var(--sur)')+';">'
      +'<div class="av '+t.avc+'" style="width:38px;height:38px;font-size:13px;flex-shrink:0;">'+t.av+'</div>'
      +'<div style="flex:1;min-width:0;">'
        +'<div style="display:flex;justify-content:space-between;margin-bottom:2px;">'
          +'<span style="font-weight:600;font-size:13px;color:var(--dark);">'+t.name+'</span>'
          +(t.unread>0?'<span style="background:var(--dark);color:var(--cream);font-size:10px;font-weight:700;padding:1px 7px;border-radius:20px;">'+t.unread+'</span>':'<span style="font-size:11px;color:var(--stone);">'+t.time+'</span>')
        +'</div>'
        +'<div style="font-size:11.5px;color:var(--stone);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">'+t.last+'</div>'
      +'</div>'
    +'</div>';
  }).join('');
}

// Below 700px (see main.css), the thread list and the active conversation
// take turns filling the whole width instead of splitting it -- opening a
// thread switches to the conversation pane, and ← Back returns to the list.
// A no-op above that breakpoint, where both panes already show together.
function closeMobileThread(){
  var body=document.getElementById('msg-body');
  if(body) body.classList.remove('conversation-active');
}

function openThread(id, userInitiated){
  _activeMsgThread=id;
  // Only a real tap on a thread should switch mobile to the conversation
  // view -- the initial page-load call that pre-populates the default
  // conversation for desktop's side-by-side layout must leave a mobile
  // visitor looking at the thread list first, not drop them straight into
  // a chat with no thread list in sight.
  if(userInitiated!==false){
    var body=document.getElementById('msg-body');
    if(body) body.classList.add('conversation-active');
  }
  renderMsgThreads();
  var t=MSG_THREADS.find(function(x){return x.id===id;})||MSG_THREADS[0];
  var msgs=MSG_CONVO[id]||MSG_CONVO.t1;
  var chat=document.getElementById('msg-chat');if(!chat)return;
  chat.innerHTML=msgs.map(function(m){
    var isMe=m.from==='me';
    return '<div style="display:flex;'+(isMe?'justify-content:flex-end':'justify-content:flex-start')+';margin-bottom:10px;">'
      +'<div style="max-width:72%;background:'+(isMe?'var(--dark)':'var(--sur2)')+';color:'+(isMe?'var(--cream)':'var(--dark)')+';border-radius:12px;padding:10px 14px;font-size:13px;line-height:1.5;">'
        +'<div>'+m.text+'</div>'
        +'<div style="font-size:10px;color:'+(isMe?'rgba(255,255,255,.5)':'var(--stone)')+';margin-top:4px;text-align:'+(isMe?'right':'left')+';">'+m.time+'</div>'
      +'</div></div>';
  }).join('');
  chat.scrollTop=chat.scrollHeight;
}

function sendMsg(){
  var inp=document.getElementById('msg-input');if(!inp||!inp.value.trim())return;
  var text=inp.value.trim(); inp.value='';
  var convo=MSG_CONVO[_activeMsgThread]=MSG_CONVO[_activeMsgThread]||[];
  convo.push({from:'me',text:text,time:'Just now'});
  openThread(_activeMsgThread);
  // Simulate reply
  setTimeout(function(){
    convo.push({from:'agent',text:'Thanks for your message! I\'ll get back to you shortly.',time:'Just now'});
    openThread(_activeMsgThread);
  }, 1200);
}

// ══════════════════════════════════════════════════
// PROPERTY REQUESTS
// ══════════════════════════════════════════════════
var REQUEST_TYPE_MAP = {'Buy':'buy','Rent':'rent','Land':'land','Commercial':'commercial'};

function timeAgo(dateStr){
  var mins = Math.floor((Date.now() - new Date(dateStr).getTime()) / 60000);
  if(mins < 1) return 'Posted just now';
  if(mins < 60) return 'Posted '+mins+'m ago';
  var hours = Math.floor(mins/60);
  if(hours < 24) return 'Posted '+hours+'h ago';
  return 'Posted '+Math.floor(hours/24)+'d ago';
}

function requestSummary(row){
  if(!row.min_bedrooms && !row.property_type && !row.location) return 'Any property request';
  var lead = (row.min_bedrooms ? row.min_bedrooms+'-bed ' : '') + (row.property_type || 'property');
  return row.location ? lead+', '+row.location : lead;
}

function requestBudgetLabel(row){
  var suffix = row.req_type==='rent' ? '/mo' : '';
  if(row.budget_min && row.budget_max) return 'KES '+fmtM(Number(row.budget_min))+'–'+fmtM(Number(row.budget_max))+suffix;
  if(row.budget_min) return 'KES '+fmtM(Number(row.budget_min))+'+'+suffix;
  if(row.budget_max) return 'Under KES '+fmtM(Number(row.budget_max))+suffix;
  return 'Any budget';
}

async function submitRequest(){
  if(!window.currentUser){ T('Please sign in to submit a request'); SP('signin'); return; }
  var typeEl = document.querySelector('input[name="req-type"]:checked');
  var reqType = REQUEST_TYPE_MAP[typeEl ? typeEl.parentElement.textContent.trim() : 'Buy'] || 'buy';
  var ptypeVal = (document.getElementById('rq-ptype')||{}).value;
  var propertyType = ptypeVal==='Any' ? null : ptypeVal;
  var bedsVal = (document.getElementById('rq-beds')||{}).value;
  var minBedrooms = (!bedsVal||bedsVal==='Any') ? null : (parseInt(bedsVal,10) || null);
  var budgetMin = parseFloat((document.getElementById('rq-budget-min')||{}).value) || null;
  var budgetMax = parseFloat((document.getElementById('rq-budget-max')||{}).value) || null;
  var location = (document.getElementById('rq-location')||{}).value.trim() || null;
  var features = (document.getElementById('rq-features')||{}).value.trim() || null;
  var contactName = (document.getElementById('rq-name')||{}).value.trim();
  var contactPhone = (document.getElementById('rq-phone')||{}).value.trim();
  var notes = (document.getElementById('rq-notes')||{}).value.trim() || null;

  if(!contactName || !contactPhone){ T('Please fill in your name and phone'); return; }

  var btn = document.getElementById('rq-submit-btn');
  if(btn){ btn.disabled = true; btn.textContent = 'Submitting…'; }
  try{
    var res = await fetch('/api/requests', {
      method:'POST',
      headers:{'Content-Type':'application/json', Authorization:'Bearer '+localStorage.getItem('omari_token')},
      body: JSON.stringify({ req_type:reqType, property_type:propertyType, min_bedrooms:minBedrooms,
        budget_min:budgetMin, budget_max:budgetMax, location:location, features:features,
        contact_name:contactName, contact_phone:contactPhone, notes:notes }),
    });
    var data = await res.json();
    if(!res.ok){ T(data.error || 'Failed to submit request'); return; }
    T('Request submitted! Matching agents will contact you within 24 hours ✓');
    ['rq-budget-min','rq-budget-max','rq-location','rq-features','rq-name','rq-phone','rq-notes'].forEach(function(id){
      var el = document.getElementById(id); if(el) el.value = '';
    });
    var ptypeEl = document.getElementById('rq-ptype'); if(ptypeEl) ptypeEl.selectedIndex = 0;
    var bedsEl = document.getElementById('rq-beds'); if(bedsEl) bedsEl.selectedIndex = 0;
    renderRequests();
  } catch(err){ console.error('Failed to submit request:', err); T('Unable to submit — check your connection'); }
  finally{ if(btn){ btn.disabled = false; btn.textContent = 'Submit Request to Agents'; } }
}
window.submitRequest = submitRequest;

async function renderRequests(){
  var el=document.getElementById('g-requests');if(!el)return;
  var rows = [];
  try{
    var res = await fetch('/api/requests');
    if(res.ok) rows = await res.json();
  } catch(err){ console.error('Failed to load requests:', err); }
  if(rows.length===0){
    el.innerHTML = '<div style="background:var(--sur2);border-radius:var(--r);padding:16px;border:1px solid var(--bdr);font-size:13px;color:var(--stone);">No open requests right now — be the first to submit one.</div>';
    return;
  }
  el.innerHTML=rows.map(function(r){
    var waDigits = normalizeKenyanPhone(r.contact_phone);
    var waBtn = waDigits
      ? '<a class="wa-btn" style="font-size:11.5px;padding:5px 11px;" href="https://wa.me/'+waDigits+'" target="_blank" rel="noopener">WhatsApp</a>'
      : '';
    return '<div style="background:var(--sur);border-radius:var(--r);border:1px solid var(--bdr);padding:14px 16px;margin-bottom:10px;">'
      +'<div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:8px;">'
        +'<div style="font-weight:600;font-size:13px;color:var(--dark);">'+requestSummary(r)+'</div>'
        +'<span style="font-size:10px;padding:2px 8px;border-radius:20px;background:var(--sur2);color:var(--stone);border:1px solid var(--bdr);">'+r.req_type.toUpperCase()+'</span>'
      +'</div>'
      +'<div style="font-size:12px;color:var(--stone);margin-bottom:3px;">💰 Budget: '+requestBudgetLabel(r)+'</div>'
      +'<div style="font-size:11.5px;color:var(--stone);margin-bottom:10px;">'+timeAgo(r.created_at)+' · By: '+r.contact_name+'</div>'
      +'<div style="display:flex;gap:7px;">'+waBtn+'</div>'
    +'</div>';
  }).join('');
}
window.renderRequests = renderRequests;

var BOOKING_STATUS_PILL = {pending:'spp', confirmed:'spc', completed:'spk', cancelled:'spx'};
var BOOKING_STATUS_LABEL = {pending:'Pending', confirmed:'Confirmed', completed:'Completed', cancelled:'Cancelled'};

function bookingFields(row){
  var loc = (row.listing_town||row.listing_county||'');
  if(row.type==='stay'){
    return [
      ['Property', row.listing_title||'Listing'],
      ['Check-in', row.check_in ? new Date(row.check_in).toLocaleDateString('en-KE',{day:'numeric',month:'short',year:'numeric'}) : '—'],
      ['Check-out', row.check_out ? new Date(row.check_out).toLocaleDateString('en-KE',{day:'numeric',month:'short',year:'numeric'}) : '—'],
      [row.payment_status==='paid'?'Total Paid':'Total Due', row.total_amount ? 'KES '+Number(row.total_amount).toLocaleString() : '—'],
    ];
  }
  if(row.type==='rent'){
    return [
      ['Property', row.listing_title||'Listing'],
      ['Move-in', row.check_in ? new Date(row.check_in).toLocaleDateString('en-KE',{day:'numeric',month:'short',year:'numeric'}) : '—'],
      ['Payment Status', row.payment_status==='paid'?'Paid':'Unpaid'],
      [row.payment_status==='paid'?'Deposit Paid':'Deposit Due', row.total_amount ? 'KES '+Number(row.total_amount).toLocaleString() : '—'],
    ];
  }
  // buy
  return [
    ['Property', row.listing_title||'Listing'],
    ['Type', 'Viewing Scheduled'],
    ['Date', row.check_in ? new Date(row.check_in).toLocaleDateString('en-KE',{day:'numeric',month:'short',year:'numeric'}) : '—'],
    ['Notes', row.notes ? row.notes.split('\n')[0] : '—'],
  ];
}

function bookingActions(row){
  var btns='';
  if((row.type==='stay'||row.type==='rent') && row.payment_status!=='paid' && row.status!=='cancelled'){
    btns += '<button class="btn bp" onclick="resumeStkPayment('+row.id+')">Pay via M-Pesa</button>';
  }
  if(row.status!=='cancelled' && row.status!=='completed'){
    var label=(row.listing_title||'this booking').replace(/'/g,"\\'");
    btns += '<button class="btn bda" onclick="openCancelModal('+row.id+',\''+label+'\')">Cancel</button>';
  }
  return btns;
}

function openCancelModal(id, label){
  _cancelBookingId=id;
  var el=document.getElementById('cx-n'); if(el) el.textContent=label;
  OM2('m-cancel');
}
window.openCancelModal=openCancelModal;

async function renderBookings(){
  var list=document.getElementById('bk-list'), emp=document.getElementById('bk-emp');
  if(!list) return;
  var token=localStorage.getItem('omari_token');
  if(!token){
    list.innerHTML='';
    if(emp){ emp.style.display='block'; emp.querySelector('div:nth-child(2)').textContent='Sign in to view your bookings'; }
    return;
  }
  var rows=[];
  try{
    var res=await fetch('/api/bookings',{headers:{Authorization:'Bearer '+token}});
    if(res.ok) rows=await res.json();
  } catch(err){ console.error('Failed to load bookings:',err); }
  if(rows.length===0){
    list.innerHTML='';
    if(emp) emp.style.display='block';
    return;
  }
  if(emp) emp.style.display='none';
  list.innerHTML=rows.map(function(row){
    var pill=BOOKING_STATUS_PILL[row.status]||'spp';
    var label=BOOKING_STATUS_LABEL[row.status]||row.status;
    var fields=bookingFields(row);
    return '<div class="bkc">'
      +'<div class="bkt"><div class="bkid">'+row.reference+'</div><div class="sp '+pill+'">'+label+'</div></div>'
      +'<div class="bkg">'+fields.map(function(f){return '<div><div class="bkl">'+f[0]+'</div><div class="bkv">'+f[1]+'</div></div>';}).join('')+'</div>'
      +'<div class="bka">'+bookingActions(row)+'</div>'
    +'</div>';
  }).join('');
}
window.renderBookings=renderBookings;

async function confirmCancelBooking(){
  var id=_cancelBookingId; if(!id) return;
  try{
    var res=await fetch('/api/bookings/'+id+'/cancel',{method:'PATCH',headers:{Authorization:'Bearer '+localStorage.getItem('omari_token')}});
    var data=await res.json();
    CM('m-cancel');
    if(!res.ok){ T(data.error||'Unable to cancel booking'); return; }
    T('Booking cancelled');
    renderBookings();
  } catch(err){ CM('m-cancel'); T('Unable to cancel — check your connection'); }
}
window.confirmCancelBooking=confirmCancelBooking;

// ── Wire new pages into renderAll and SP ─────────────────────────
// (SP consolidated)



// ══════════════════════════════════════════════════════════════
// GOOGLE MAPS INTEGRATION — Full property map with live markers
// ══════════════════════════════════════════════════════════════

// Real GPS coordinates for all properties
var PROP_COORDS = {
  buy1:  {lat:-1.3192, lng:36.7073, city:'Karen'},
  buy2:  {lat:-1.2636, lng:36.8080, city:'Westlands'},
  buy3:  {lat:-1.2200, lng:36.8900, city:'Thika Rd'},
  buy4:  {lat:-1.2889, lng:36.7873, city:'Kilimani'},
  buy5:  {lat:-4.0435, lng:39.6682, city:'Nyali'},
  buy6:  {lat:-1.1167, lng:36.6500, city:'Limuru'},
  buy7:  {lat:-1.2600, lng:36.8650, city:'Ruaraka'},
  rent1: {lat:-1.3050, lng:36.8200, city:'South B'},
  rent2: {lat:-1.2607, lng:36.8219, city:'Parklands'},
  rent3: {lat:-4.0435, lng:39.6682, city:'Nyali'},
  rent4: {lat:-1.2833, lng:36.7900, city:'Kileleshwa'},
  rent5: {lat:-0.1022, lng:34.7617, city:'Kisumu'},
  rent6: {lat:-1.3192, lng:36.7073, city:'Karen'},
  stay1: {lat:-4.3167, lng:39.5667, city:'Diani'},
  stay2: {lat:-2.6527, lng:37.2536, city:'Amboseli'},
  stay3: {lat:-0.0177, lng:37.0725, city:'Nanyuki'},
  stay4: {lat:-4.0547, lng:39.6636, city:'Old Town Msa'},
  stay5: {lat:-0.7167, lng:36.4333, city:'Naivasha'},
  land1: {lat:-1.2050, lng:36.8200, city:'Ruaka'},
  land2: {lat:-1.1050, lng:37.0150, city:'Juja'},
  land3: {lat:-3.2175, lng:40.1169, city:'Malindi'},
  land4: {lat:-1.3100, lng:36.7700, city:'Ngong Rd'},
  land5: {lat:-0.3031, lng:36.0800, city:'Nakuru'},
  land6: {lat:-0.1022, lng:34.7617, city:'Kisumu'}
};

// Marker color per type
var MARKER_COLORS = {
  buy:  '#0F0F0D',
  rent: '#2A9D8F',
  land: '#7B5030',
  stay: '#5A3888'
};

var omariMap = null;
var omariMarkers = [];
var omariInfoWindow = null;
var radiusCircle = null;
var activeMapFilter = 'all';
var placesService = null;
var autocomplete = null;

function initOmariMap() {
  // Center on Nairobi
  var nairobCenter = {lat: -1.2921, lng: 36.8219};

  omariMap = new google.maps.Map(document.getElementById('gmap'), {
    center: nairobCenter,
    zoom: 12,
    mapTypeId: 'roadmap',
    styles: [
      {featureType:'all',elementType:'geometry.fill',stylers:[{color:'#f5f0e8'}]},
      {featureType:'water',elementType:'geometry',stylers:[{color:'#aad4e8'}]},
      {featureType:'road',elementType:'geometry',stylers:[{color:'#ffffff'}]},
      {featureType:'road.arterial',elementType:'geometry',stylers:[{color:'#eedcc8'}]},
      {featureType:'road.highway',elementType:'geometry',stylers:[{color:'#C8A84B'},{lightness:60}]},
      {featureType:'poi.park',elementType:'geometry.fill',stylers:[{color:'#d4e8c8'}]},
      {featureType:'landscape.natural',elementType:'geometry.fill',stylers:[{color:'#eae4d8'}]},
      {featureType:'administrative',elementType:'labels.text.fill',stylers:[{color:'#8A8070'}]},
      {featureType:'road',elementType:'labels.text.fill',stylers:[{color:'#6a6258'}]},
      {featureType:'poi',elementType:'labels',stylers:[{visibility:'simplified'}]}
    ],
    fullscreenControl: true,
    streetViewControl: true,
    mapTypeControl: false,
    zoomControlOptions: {position: google.maps.ControlPosition.RIGHT_CENTER}
  });

  omariInfoWindow = new google.maps.InfoWindow({maxWidth: 260});

  // Set up Places Autocomplete on the search input
  var searchInput = document.getElementById('map-search-input');
  if (searchInput && google.maps.places) {
    autocomplete = new google.maps.places.Autocomplete(searchInput, {
      componentRestrictions: {country: 'ke'},
      fields: ['geometry','name','formatted_address']
    });
    autocomplete.addListener('place_changed', function() {
      var place = autocomplete.getPlace();
      if (place.geometry) {
        omariMap.panTo(place.geometry.location);
        omariMap.setZoom(14);
        updateRadiusCircle(place.geometry.location);
        filterAndRenderMarkers(activeMapFilter);
      }
    });
    placesService = new google.maps.places.PlacesService(omariMap);
  }

  // Click map to clear info window
  omariMap.addListener('click', function() {
    omariInfoWindow.close();
    document.querySelectorAll('.map-panel-card').forEach(function(c) {
      c.classList.remove('active');
    });
  });

  // Initial render
  renderAllMapMarkers();
  renderMapPanel('all');

  // Hide loading overlay once map tiles are ready
  omariMap.addListener('tilesloaded', function() {
    var overlay = document.getElementById('map-loading');
    if (overlay) overlay.style.display = 'none';
  });

  // Update status during load
  var statusEl = document.getElementById('map-load-status');
  if (statusEl) statusEl.textContent = 'Placing property markers…';
}

function makeSVGMarker(type, price, verified) {
  var color = MARKER_COLORS[type] || '#0F0F0D';
  var label = price;
  var vmark = verified ? '✓' : '';
  var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="44" viewBox="0 0 90 44">'
    + '<rect x="0" y="0" width="90" height="32" rx="16" fill="' + color + '"/>'
    + '<polygon points="38,32 45,44 52,32" fill="' + color + '"/>'
    + '<text x="45" y="21" text-anchor="middle" fill="#F5F0E8" font-family="DM Sans,sans-serif" font-size="12" font-weight="700">'
    + (vmark ? '✓ ' : '') + label + '</text>'
    + '</svg>';
  return 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(svg);
}

function formatMarkerPrice(p) {
  if (!p.raw) return p.p.replace('KES ','').replace(',000,000','M').replace(',000','K');
  if (p.raw >= 1000000) return (p.raw/1000000).toFixed(p.raw%1000000===0?0:1) + 'M';
  if (p.raw >= 1000) return Math.round(p.raw/1000) + 'K';
  return String(p.raw);
}

function renderAllMapMarkers() {
  // Clear old markers
  omariMarkers.forEach(function(m) { m.setMap(null); });
  omariMarkers = [];

  Object.keys(PROPS).forEach(function(id) {
    var p = PROPS[id];
    var coords = PROP_COORDS[id];
    if (!coords) return;

    var isVerified = ['buy1','buy2','buy5','stay1','stay2','land1','land4','rent2','rent3'].indexOf(id) >= 0;
    var priceLabel = formatMarkerPrice(p) + (p.s ? p.s.replace('/','').replace('mo','') : '');
    var iconUrl = makeSVGMarker(p.t, priceLabel, isVerified);

    var marker = new google.maps.Marker({
      position: {lat: coords.lat, lng: coords.lng},
      map: omariMap,
      icon: {url: iconUrl, scaledSize: new google.maps.Size(90, 44), anchor: new google.maps.Point(45, 44)},
      title: p.n,
      propId: id,
      propType: p.t,
      zIndex: isVerified ? 10 : 5
    });

    // Hover: raise z-index
    marker.addListener('mouseover', function() { this.setZIndex(99); });
    marker.addListener('mouseout', function() { this.setZIndex(isVerified ? 10 : 5); });

    // Click: show info window + highlight side panel
    marker.addListener('click', function() {
      showMapInfoWindow(marker, id);
    });

    omariMarkers.push(marker);
  });
}

function showMapInfoWindow(marker, id) {
  var p = PROPS[id];
  if (!p) return;
  var ag = AGENTS[p.ag];
  var isVerified = ['buy1','buy2','buy5','stay1','stay2','land1','land4','rent2','rent3'].indexOf(id) >= 0;

  var specs = [
    p.beds ? '🛏 ' + p.beds : '',
    p.baths ? '🚿 ' + p.baths : '',
    '📐 ' + p.sz
  ].filter(Boolean).join('  ');

  var cta = p.t==='stay' ? 'Book Stay' : p.t==='rent' ? 'Enquire' : p.t==='land' ? 'Enquire' : 'View';
  var act = p.t==='stay' ? "OS_stay('" + id + "')" : p.t==='rent' ? "ORent('" + id + "')" : p.t==='land' ? "OLand('" + id + "')" : "OBuy('" + id + "')";

  var content = '<div class="map-iw">'
    + '<div class="map-iw-img ' + p.ic + '"></div>'
    + (isVerified ? '<div style="display:inline-flex;align-items:center;gap:4px;background:#E8F5EE;color:#1B5E20;font-size:10px;font-weight:700;padding:2px 8px;border-radius:20px;margin-bottom:6px;">✓ Verified</div>' : '')
    + '<div class="map-iw-price">' + p.p + (p.s||'') + '</div>'
    + '<div class="map-iw-name">' + p.n + '</div>'
    + '<div class="map-iw-loc">📍 ' + p.l + '</div>'
    + '<div class="map-iw-specs">' + specs + '</div>'
    + '<div class="map-iw-btns">'
    + '<button class="map-iw-btn map-iw-primary" onclick="omariInfoWindow.close();' + act + '">' + cta + '</button>'
    + '<button class="map-iw-btn map-iw-secondary" onclick="omariInfoWindow.close();openVirtualTour2(\'' + id + '\')">🏠 Tour</button>'
    + '<button class="map-iw-btn map-iw-secondary" onclick="omariInfoWindow.close();openShareModal(\'' + id + '\')">📤</button>'
    + '</div>'
    + '<div style="margin-top:8px;font-size:11px;color:#8A8070;">Agent: ' + ag.n + ' · ' + (ag.phone||'+254 797 330 662') + '</div>'
    + '</div>';

  omariInfoWindow.setContent(content);
  omariInfoWindow.open(omariMap, marker);

  // Highlight in side panel
  document.querySelectorAll('.map-panel-card').forEach(function(c) { c.classList.remove('active'); });
  var card = document.getElementById('mpc-' + id);
  if (card) { card.classList.add('active'); card.scrollIntoView({behavior:'smooth', block:'nearest'}); }

  // Pan map to marker
  omariMap.panTo(marker.getPosition());
}

function filterAndRenderMarkers(type) {
  activeMapFilter = type;
  var visible = 0;
  omariMarkers.forEach(function(m) {
    var show = type === 'all' || m.propType === type;
    m.setVisible(show);
    if (show) visible++;
  });
  var el = document.getElementById('map-count');
  if (el) el.textContent = visible + ' listing' + (visible===1?'':'s') + (type!=='all'?' ('+type+')':'');
  renderMapPanel(type);
}

// Mobile-only map/list toggle -- see the .map-view-toggle buttons and the
// max-width:700px rules in main.css that give each pane full width and hide
// whichever one isn't active. A no-op above that breakpoint, where both
// panes already show side by side and the toggle buttons are hidden.
function mapViewToggle(which) {
  var body = document.getElementById('map-search-body');
  if (!body) return;
  body.classList.toggle('list-active', which === 'list');
  var mapBtn = document.getElementById('map-view-btn-map');
  var listBtn = document.getElementById('map-view-btn-list');
  if (mapBtn) mapBtn.className = 'btn ' + (which === 'map' ? 'bp' : 'bg');
  if (listBtn) listBtn.className = 'btn ' + (which === 'list' ? 'bp' : 'bg');
}

function mapFilter(type, btn) {
  activeMapFilter = type;
  document.querySelectorAll('#map-search .tw .tg').forEach(function(b) { b.classList.remove('on'); });
  if (btn) btn.classList.add('on');
  filterAndRenderMarkers(type);
}

function renderMapPanel(type) {
  var panel = document.getElementById('map-list');
  var title = document.getElementById('map-panel-title');
  if (!panel) return;

  var ids = Object.keys(PROPS).filter(function(id) {
    return PROP_COORDS[id] && (type === 'all' || PROPS[id].t === type);
  });

  if (title) title.textContent = ids.length + ' listing' + (ids.length===1?'':'s') + (type!=='all' ? ' · ' + type : '');

  panel.innerHTML = ids.map(function(id) {
    var p = PROPS[id];
    var act = "mapPanelAction('" + id + "','" + p.t + "')";
    return '<div class="map-panel-card" id="mpc-' + id + '" onclick="panToProperty(\'' + id + '\')">'
      + '<div class="pi ' + p.ic + '" style="width:72px;height:56px;flex-shrink:0;min-height:unset;"></div>'
      + '<div style="padding:8px 10px 8px 0;flex:1;min-width:0;">'
        + '<div style="font-size:12.5px;font-weight:600;color:var(--dark);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + p.n + '</div>'
        + '<div style="font-size:11px;color:var(--stone);margin-bottom:3px;">📍 ' + p.l + '</div>'
        + '<div style="font-size:13px;font-weight:700;color:var(--dark);">' + p.p + (p.s||'') + '</div>'
        + '<div style="display:flex;gap:5px;margin-top:5px;">'
          + '<button class="btn bp" style="font-size:10.5px;padding:4px 9px;" onclick="event.stopPropagation();' + act + '">' + (p.t==='stay'?'Book':p.t==='rent'?'Enquire':p.t==='land'?'Enquire':'View') + '</button>'
          + '<button class="btn bg" style="font-size:10.5px;padding:4px 9px;" onclick="event.stopPropagation();openVirtualTour2(\'' + id + '\')">🏠</button>'
          + '<button class="btn bg" style="font-size:10.5px;padding:4px 9px;" onclick="event.stopPropagation();openShareModal(\'' + id + '\')">📤</button>'
        + '</div>'
      + '</div>'
    + '</div>';
  }).join('');
}

// Map Search still renders from the legacy PROPS sample-data set (a
// documented scope boundary, not an oversight), but its primary action
// button called the same OBuy/ORent/OLand/OS_stay handlers the real listing
// grids use -- those now look the listing up in REAL_PROPERTIES_CACHE only,
// so a sample-data id (which is never in that cache) made the button
// silently do nothing. This at least tells the user why, instead of a dead
// click with no feedback at all.
function mapPanelAction(id, type) {
  if (!REAL_PROPERTIES_CACHE[id]) {
    T('This is a sample listing for map demonstration — search Buy/Rent/Stays for real, bookable properties');
    return;
  }
  if (type==='stay') OS_stay(id);
  else if (type==='rent') ORent(id);
  else if (type==='land') OLand(id);
  else OBuy(id);
}
window.mapPanelAction = mapPanelAction;

function panToProperty(id) {
  var coords = PROP_COORDS[id];
  if (!coords || !omariMap) return;
  omariMap.panTo({lat: coords.lat, lng: coords.lng});
  omariMap.setZoom(15);
  var marker = omariMarkers.find(function(m) { return m.propId === id; });
  if (marker) showMapInfoWindow(marker, id);
}

function mapSearchPlace() {
  var val = document.getElementById('map-search-input').value.trim();
  if (!val || !omariMap) return;

  // Use Geocoding to center on the typed location
  var geocoder = new google.maps.Geocoder();
  geocoder.geocode({address: val + ', Kenya', region: 'ke'}, function(results, status) {
    if (status === 'OK' && results[0]) {
      var loc = results[0].geometry.location;
      omariMap.panTo(loc);
      omariMap.setZoom(13);
      updateRadiusCircle(loc);
      filterAndRenderMarkers(activeMapFilter);
      T('Showing properties near ' + results[0].formatted_address);
    } else {
      T('Location not found — try a Nairobi neighbourhood or estate name');
    }
  });
}

function mapLocate() {
  T('Finding your location…');

  // Try GPS first
  function useCoords(lat, lng, label) {
    if (!omariMap) { T('Map is still loading — try again in a moment'); return; }
    var loc = {lat: lat, lng: lng};
    omariMap.panTo(loc);
    omariMap.setZoom(14);
    updateRadiusCircle(loc);

    // Drop a "you are here" marker
    if (window._youMarker) window._youMarker.setMap(null);
    window._youMarker = new google.maps.Marker({
      position: loc,
      map: omariMap,
      icon: {
        path: google.maps.SymbolPath.CIRCLE,
        scale: 10,
        fillColor: '#4285F4',
        fillOpacity: 1,
        strokeColor: '#fff',
        strokeWeight: 3
      },
      title: 'Your location',
      zIndex: 999
    });

    // Sort panel by proximity
    var sorted = Object.keys(PROP_COORDS).sort(function(a,b) {
      var da = Math.pow(PROP_COORDS[a].lat-lat,2)+Math.pow(PROP_COORDS[a].lng-lng,2);
      var db = Math.pow(PROP_COORDS[b].lat-lat,2)+Math.pow(PROP_COORDS[b].lng-lng,2);
      return da-db;
    });
    T('Showing listings nearest to ' + label);
    filterAndRenderMarkers(activeMapFilter);
  }

  function ipFallback() {
    // Use free IP geolocation as fallback — works without HTTPS or user permission
    fetch('https://ipapi.co/json/')
      .then(function(r){ return r.json(); })
      .then(function(d){
        if (d && d.latitude) {
          useCoords(d.latitude, d.longitude, d.city || 'your area');
        } else {
          // Final fallback: Nairobi CBD
          useCoords(-1.2921, 36.8219, 'Nairobi CBD (default)');
          T('Using Nairobi as default location');
        }
      })
      .catch(function(){
        useCoords(-1.2921, 36.8219, 'Nairobi CBD (default)');
        T('Using Nairobi as default location');
      });
  }

  if (!navigator.geolocation) {
    ipFallback(); return;
  }

  // Try GPS with 5s timeout
  navigator.geolocation.getCurrentPosition(
    function(pos) {
      useCoords(pos.coords.latitude, pos.coords.longitude, 'your GPS location');
    },
    function(err) {
      // PERMISSION_DENIED = 1, POSITION_UNAVAILABLE = 2, TIMEOUT = 3
      if (err.code === 1) {
        // User blocked GPS — try IP fallback silently
        T('GPS blocked — using approximate location…');
        ipFallback();
      } else {
        ipFallback();
      }
    },
    {timeout: 5000, maximumAge: 60000, enableHighAccuracy: false}
  );
}

function updateRadius() {
  var center = omariMap ? omariMap.getCenter() : null;
  if (center) updateRadiusCircle(center);
}

function updateRadiusCircle(center) {
  var radius = parseInt(document.getElementById('map-radius').value) || 2000;
  if (radiusCircle) radiusCircle.setMap(null);
  radiusCircle = new google.maps.Circle({
    map: omariMap,
    center: center,
    radius: radius,
    fillColor: '#C8A84B',
    fillOpacity: 0.07,
    strokeColor: '#C8A84B',
    strokeOpacity: 0.4,
    strokeWeight: 1.5
  });
}

// Wire SP to properly init/resize map when map-search page is opened
// (SP consolidated)

// Also init map if it loads while map-search is already the active page
// Google Maps' JS API invokes this as a global callback (?callback=initOmariMap)
// on window, not as a module-scoped identifier -- must be exposed explicitly.
window.initOmariMap = initOmariMap;

// Fallback: if Maps API fails to load, show a nice error
window.gm_authFailure = function() {
  var overlay = document.getElementById('map-loading');
  if (overlay) {
    overlay.style.background = '#fff0f0';
    overlay.innerHTML = '<div style="font-size:36px;margin-bottom:10px;">⚠️</div>'
      + '<div style="font-size:14px;font-weight:600;color:#7F0000;margin-bottom:6px;">Maps API Error</div>'
      + '<div style="font-size:12.5px;color:#8A8070;text-align:center;max-width:320px;line-height:1.6;margin-bottom:14px;">'
      + 'The Google Maps API key may need the <strong>Maps JavaScript API</strong> enabled in Google Cloud Console, '
      + 'or the referrer domain may not be whitelisted.</div>'
      + '<a href="https://console.cloud.google.com/apis/credentials" target="_blank" style="background:#0F0F0D;color:#F5F0E8;padding:9px 18px;border-radius:8px;font-size:13px;font-weight:600;text-decoration:none;">Open Google Cloud Console</a>';
  }
};

// If Maps API script fails to load at all (network error)
window.addEventListener('error', function(e) {
  if (e.target && e.target.src && e.target.src.includes('maps.googleapis.com')) {
    var statusEl = document.getElementById('map-load-status');
    if (statusEl) statusEl.textContent = 'Network error loading Maps — check your internet connection';
  }
}, true);

// ─── MAP DIAGNOSTICS ────────────────────────────────────────────────────────
function mapDiag() {
  var lines = [];
  lines.push('🗺️ OMARI MAP DIAGNOSTICS');
  lines.push('─────────────────────────');

  // Google Maps loaded?
  var mapsLoaded = typeof google !== 'undefined' && typeof google.maps !== 'undefined';
  lines.push((mapsLoaded ? '✅' : '❌') + ' Google Maps API: ' + (mapsLoaded ? 'Loaded' : 'NOT LOADED'));

  // Map object?
  lines.push((omariMap ? '✅' : '❌') + ' Map instance: ' + (omariMap ? 'Created' : 'NOT CREATED'));

  // Markers?
  lines.push('📍 Markers placed: ' + omariMarkers.length + ' / ' + Object.keys(PROP_COORDS).length);

  // HTTPS?
  var isHttps = location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  lines.push((isHttps ? '✅' : '⚠️') + ' Protocol: ' + location.protocol + ' (' + (isHttps ? 'OK for geolocation' : 'Geolocation requires HTTPS') + ')');

  // Geolocation API?
  lines.push((navigator.geolocation ? '✅' : '❌') + ' Geolocation API: ' + (navigator.geolocation ? 'Available' : 'Not available'));

  // Permissions
  if (navigator.permissions) {
    navigator.permissions.query({name:'geolocation'}).then(function(p) {
      lines.push('🔑 Geolocation permission: ' + p.state);
      showDiag(lines);
    }).catch(function() {
      lines.push('🔑 Geolocation permission: unknown');
      showDiag(lines);
    });
  } else {
    showDiag(lines);
  }

  // API key in page?
  var hasKey = document.querySelector('script[src*="maps.googleapis.com"]') !== null;
  lines.push((hasKey ? '✅' : '❌') + ' Maps script tag: ' + (hasKey ? 'Present' : 'Missing'));

  // Active filter
  lines.push('🔍 Active filter: ' + activeMapFilter);
  lines.push('📊 Props data: ' + Object.keys(PROPS).length + ' listings');
}

function showDiag(lines) {
  var msg = lines.join('\n');
  var existing = document.getElementById('diag-overlay');
  if (existing) existing.remove();
  var ov = document.createElement('div');
  ov.id = 'diag-overlay';
  ov.style.cssText = 'position:fixed;inset:0;background:rgba(15,15,13,.75);z-index:9999;display:flex;align-items:center;justify-content:center;padding:20px;';
  var box = document.createElement('div');
  box.style.cssText = 'background:#0F0F0D;color:#F5F0E8;border-radius:16px;padding:24px 28px;max-width:480px;width:100%;font-family:monospace;font-size:13px;line-height:1.8;white-space:pre-wrap;max-height:80vh;overflow-y:auto;position:relative;';
  box.textContent = msg;
  var closeBtn = document.createElement('button');
  closeBtn.textContent = '✕';
  closeBtn.style.cssText = 'position:absolute;top:14px;right:16px;background:rgba(255,255,255,.12);border:none;color:#fff;width:28px;height:28px;border-radius:50%;cursor:pointer;font-size:14px;';
  closeBtn.onclick = function() { ov.remove(); };
  box.insertBefore(closeBtn, box.firstChild);
  var hint = document.createElement('div');
  hint.style.cssText = 'color:rgba(255,255,255,.35);font-size:11px;margin-top:10px;';
  hint.textContent = 'Tap outside or ✕ to close';
  box.appendChild(hint);
  ov.appendChild(box);
  ov.addEventListener('click', function(e) { if (e.target === ov) ov.remove(); });
  document.body.appendChild(ov);
}

// ══════════════════════════════════════════════════════
// BLOG ARTICLE MODAL
// ══════════════════════════════════════════════════════
// WI-22: this held six articles, two of which were pure invented market
// research published under OMARI's own name:
//   b1 'Kenya property market grows 5.3% in 2025' -- sector growth, national
//      GDP, '73% of urban dwellers renting', and a 'Key data' line of per-area
//      YoY movements, none of it measured by anything.
//   b4 'Ruiru vs Kitengela vs Juja - best ROI' -- per-town appreciation and
//      rental-yield figures, invented the same way.
// Both are gone rather than refreshed: OMARI has no market-data source, and a
// new set of numbers would be the same defect with a later date on it.
//
// The four that remain are process guidance, which is genuinely useful and
// needs no invented statistic to stand up. Where they previously opened on a
// borrowed-sounding figure ('Over 4 million Kenyans abroad...', '73% of urban
// Kenyans renting') that figure is gone; where they quote money, the text now
// says plainly that OMARI does not track the number and points at whoever
// actually sets it. The buy-vs-rent example is explicitly labelled
// illustrative -- an illustration that says so is honest, a figure presented
// as measured fact is not.
//
// The `date` field is gone too. Nothing was published on those dates; they
// implied an editorial schedule that has never existed. openBlogArticle() no
// longer prints a byline for the same reason -- it used to stamp every
// article 'OMARI Research' regardless of which one it was.
var BLOG_ARTICLES = {
  b2:{cat:'Buying Guide',title:'Ardhi Sasa: how Kenya’s digital title deed system reduces fraud',read:'8 min read',body:'Ardhi Sasa is Kenya\'s digital land registry platform. It digitises land records and allows title deed searches, transfers, and verifications online.\n\nFor buyers:\n• Visit lands.go.ke and search the land reference number\n• Confirm the registered owner name matches the seller\n• Check for any encumbrances, cautions, or charges\n• Use a registered conveyancer for the actual transfer\n\nNot all counties are fully digitised yet, so an online check is necessary but not sufficient. Always verify AND do a physical site visit.'},
  b3:{cat:'Investment',title:'KMRC mortgages: how qualifying for a subsidised home loan works',read:'6 min read',body:'The Kenya Mortgage Refinancing Company (KMRC) refinances participating lenders so they can offer home loans below their standard commercial rates. You borrow from a participating bank, not from KMRC directly.\n\nHow qualifying works:\n• The affordable-housing tier is income-capped, so your monthly income decides which tier you fall into\n• The property normally has to sit within an approved scheme\n• You apply through a participating primary lender\n• Diaspora Kenyans can access KMRC-backed products through local banks with full KYC documentation\n\nThe rates, income caps and maximum loan sizes are set by KMRC and the lender, and they change. OMARI does not track them, so ask a participating bank for their current terms before you budget around any number.'},
  b5:{cat:'Buying Guide',title:'Renting vs buying in Kenya: how to think about it',read:'7 min read',body:'Whether renting or buying works out better in Kenya comes down to how long you will stay and how much deposit you have, far more than to any headline rate.\n\nA worked example — illustrative figures, not a quote: a KES 15M apartment renting at KES 70K/month. With a 20% deposit over 20 years, a mortgage priced around 13% would cost roughly KES 152K/month, more than double the rent. Early on, most of that payment is interest rather than equity.\n\nThe crossover comes several years in, once equity builds faster than the rent you would otherwise have paid.\n\n✅ Buying tends to win if you are staying 7+ years AND have 25%+ saved.\n❌ Renting tends to win if your horizon is shorter OR your deposit is under 20%.\n\nRun your own numbers with a real rate from your lender — the Mortgage Calculator on any listing does the arithmetic. Outside Nairobi, where prices are lower, the balance shifts noticeably.'},
  b6:{cat:'Investment',title:'Diaspora guide: buying property in Kenya remotely',read:'12 min read',body:'Buying from abroad is routine, but the order of operations matters.\n\nKey requirements:\n1. KRA PIN — get one online via iTax\n2. KYC documents — passport, proof of address, bank statements\n3. Power of Attorney — lets someone you trust sign on your behalf\n4. Forex transfer — USD/GBP to KES via banks or M-Pesa GlobalPay\n5. Conveyancer — you MUST use a locally registered advocate\n\n⚠️ Watch out for: title fraud (verify on Ardhi Sasa), off-plan delays (demand bank guarantees), and inflated pricing quoted to overseas buyers.\n\nOMARI offers virtual tours, agent video calls, and verified listings for buyers who cannot view in person.'}
};

function openBlogArticle(id) {
  var a = BLOG_ARTICLES[id]; if (!a) { SP('blog'); return; }
  var existing = document.getElementById('m-blog');
  if (!existing) {
    existing = document.createElement('div');
    existing.id = 'm-blog';
    existing.className = 'mo';
    existing.addEventListener('click', function(e) { if (e.target===existing) CM('m-blog'); });
    document.body.appendChild(existing);
  }
  var bodyHtml = a.body.split('\n').map(function(p) {
    return p.trim() ? '<p style="margin-bottom:12px;line-height:1.75;font-size:14px;color:var(--dark);">'+p+'</p>' : '';
  }).join('');
  existing.innerHTML = '<div class="md mdw" style="max-width:620px;">'
    +'<div class="mh"><div>'
      +'<div style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--gm);margin-bottom:4px;">'+a.cat+'</div>'
      +'<div class="mt" style="font-size:17px;line-height:1.35;">'+a.title+'</div>'
      // WI-22: this printed 'OMARI Research · <date> · <read>' on every article,
      // stamping a byline and a publication date onto all six regardless of
      // which one it was and regardless of the fact that nothing was published
      // on those dates. Reading time is a property of the text itself, so it
      // stays; the invented attribution does not.
      +'<div style="font-size:12px;color:var(--stone);margin-top:5px;">'+a.read+'</div>'
    +'</div><button class="mx" onclick="CM(\'m-blog\')">✕</button></div>'
    +'<div class="mb">'+bodyHtml
      +'<div style="border-top:1px solid var(--bdr);padding-top:16px;margin-top:8px;display:flex;gap:9px;">'
        +'<button class="btn bgo" onclick="openShareModal(\'buy1\')">📤 Share Article</button>'
        +'<button class="btn bg" onclick="SP(\'alerts\');CM(\'m-blog\')">🔔 Set Property Alert</button>'
        +'<button class="btn bg" onclick="CM(\'m-blog\')">← Back to Blog</button>'
      +'</div>'
    +'</div>'
  +'</div>';
  OM2('m-blog');
}


// ══════════════════════════════════════════════════════════════
// NOTIFICATION SYSTEM -- real, per-user data from GET /api/notifications,
// not the fixed mock array this replaced (which showed the same 6 fake
// items to every signed-in user regardless of role or actual activity).
// ══════════════════════════════════════════════════════════════
var NOTIFS = [];

var NOTIF_ICONS = {
  alert_match:                 {ic:'ni-alert', icon:'🔔'},
  message:                     {ic:'ni-msg',   icon:'💬'},
  booking_confirmed:           {ic:'ni-book',  icon:'📅'},
  listing_status:              {ic:'ni-match', icon:'🏠'},
  agent_licence_status:        {ic:'ni-match', icon:'🪪'},
  listing_verification_status: {ic:'ni-match', icon:'📄'},
  service_provider_verify:     {ic:'ni-match', icon:'✅'},
  commission_status:           {ic:'ni-match', icon:'💰'},
  payout_status:                {ic:'ni-match', icon:'💸'},
  rent_payment_received:        {ic:'ni-match', icon:'💰'},
  maintenance_request:          {ic:'ni-alert', icon:'🔧'},
};

function notifAuthHeaders(){
  var token=localStorage.getItem('omari_token');
  var headers={'Content-Type':'application/json'};
  if(token) headers.Authorization='Bearer '+token;
  return headers;
}

async function loadNotifications(){
  var token=localStorage.getItem('omari_token');
  if(!token){ NOTIFS=[]; updateNotifBadge(); return; }
  try {
    var res=await fetch('/api/notifications',{headers:notifAuthHeaders()});
    NOTIFS = res.ok ? await res.json() : [];
  } catch(err){ console.error('Failed to load notifications:', err); NOTIFS=[]; }
  updateNotifBadge();
}

// Every surface that shows the same real notification list -- the main site
// topbar panel and the Landlord Portal's own bell dropdown (WI-34), which
// deliberately reuses this exact data/render layer instead of standing up a
// second notification concept. Listed so a single renderNotifList()/
// updateNotifBadge() call (their existing call sites, unchanged) repaints
// whichever of these are actually mounted in the DOM right now.
var NOTIF_LIST_TARGETS = ['notif-list', 'ldp-notif-list'];
// Additional (dot, count) badge pairs beyond the main site topbar's own
// notif-badge/notif-count, which updateNotifBadge() below already handles
// directly. The Landlord Portal bell (WI-34) is the first of these.
var NOTIF_EXTRA_BADGE_TARGETS = [
  { dot: 'ldp-notif-dot', count: 'ldp-notif-count' },
];

function renderNotifList(){
  NOTIF_LIST_TARGETS.forEach(function(targetId){
    var el=document.getElementById(targetId);if(!el)return;
    if(!NOTIFS.length){
      el.innerHTML='<div style="text-align:center;padding:30px 16px;color:var(--stone);font-size:12.5px;">No notifications yet.</div>';
      return;
    }
    el.innerHTML=NOTIFS.map(function(n){
      var meta=NOTIF_ICONS[n.type]||{ic:'ni-alert',icon:'🔔'};
      return '<div class="notif-item'+(n.read?'':' unread')+'" onclick="handleNotif('+n.id+')">'
        +'<div class="notif-ic '+meta.ic+'">'+meta.icon+'</div>'
        +'<div class="notif-body"><div class="notif-txt">'+escapeHtml(n.text)+'</div><div class="notif-time">'+timeAgo(n.created_at)+'</div></div>'
        +(n.read?'':'<div class="notif-dot"></div>')
      +'</div>';
    }).join('');
  });
}

// 'my-dashboard' defers to the CURRENT user's own role, since some
// notifications (a listing decision, a payout status) apply to more than
// one role and only the client knows which of its own dashboards to open.
function navigateNotifLink(link){
  if(!link) return;
  if(link==='my-dashboard'){
    var role=window.currentUser&&window.currentUser.role;
    var roleDash={agent:'agent-dashboard',landlord:'landlord-dashboard',provider:'provider-dashboard',admin:'admin-dashboard'};
    SP(roleDash[role]||'user-dashboard');
    return;
  }
  SP(link);
}

function handleNotif(id){
  var n=NOTIFS.find(function(x){return x.id===id;});
  if(!n)return;
  n.read=true;
  updateNotifBadge();
  renderNotifList();
  closeNotifications();
  ldpCloseNotifications();
  fetch('/api/notifications/'+id+'/read',{method:'PATCH',headers:notifAuthHeaders()}).catch(function(){});
  navigateNotifLink(n.link);
}

function openNotifications(){
  var panel=document.getElementById('notif-panel');
  if(!panel)return;
  var isOpen=panel.classList.contains('open');
  if(isOpen){closeNotifications();return;}
  loadNotifications().then(renderNotifList);
  panel.classList.add('open');
  // Close on outside click
  setTimeout(function(){
    document.addEventListener('click',closeNotifOutside,{once:true});
  },0);
}

function closeNotifOutside(e){
  var panel=document.getElementById('notif-panel');
  var btn=document.getElementById('notif-btn');
  if(panel&&!panel.contains(e.target)&&(!btn||!btn.contains(e.target))){
    panel.classList.remove('open');
  }
}

function closeNotifications(){
  var panel=document.getElementById('notif-panel');
  if(panel)panel.classList.remove('open');
}

// Landlord Portal bell dropdown (WI-34) -- same NOTIFS/loadNotifications()/
// renderNotifList()/handleNotif() data layer as the main site's own bell
// above, just a second mounted panel (see NOTIF_LIST_TARGETS/
// NOTIF_EXTRA_BADGE_TARGETS) since #notif-panel itself sits behind the
// portal's full-screen overlay (z-index) and would never be visible while
// the portal is open.
function ldpToggleNotifications(e){
  if(e)e.stopPropagation();
  var panel=document.getElementById('ldp-notif-panel');
  if(!panel)return;
  if(panel.classList.contains('open')){ldpCloseNotifications();return;}
  loadNotifications().then(renderNotifList);
  panel.classList.add('open');
  setTimeout(function(){
    document.addEventListener('click',ldpCloseNotifOutside,{once:true});
  },0);
}

function ldpCloseNotifOutside(e){
  var panel=document.getElementById('ldp-notif-panel');
  var btn=document.getElementById('ldp-notif-btn');
  if(panel&&!panel.contains(e.target)&&(!btn||!btn.contains(e.target))){
    panel.classList.remove('open');
  }
}

function ldpCloseNotifications(){
  var panel=document.getElementById('ldp-notif-panel');
  if(panel)panel.classList.remove('open');
}
window.ldpToggleNotifications=ldpToggleNotifications;

function clearAllNotifs(){
  NOTIFS.forEach(function(n){n.read=true;});
  updateNotifBadge();
  renderNotifList();
  fetch('/api/notifications/read-all',{method:'PATCH',headers:notifAuthHeaders()}).catch(function(){});
}

function updateNotifBadge(){
  var count=NOTIFS.filter(function(n){return !n.read;}).length;
  var badge=document.getElementById('notif-badge');
  var countEl=document.getElementById('notif-count');
  if(badge){badge.textContent=count;badge.style.display=count?'flex':'none';}
  if(countEl){countEl.textContent=count;}
  NOTIF_EXTRA_BADGE_TARGETS.forEach(function(t){
    var dotEl=document.getElementById(t.dot);
    var cEl=document.getElementById(t.count);
    if(dotEl){dotEl.style.display=count?'block':'none';}
    if(cEl){cEl.textContent=count;}
  });
}

// ══════════════════════════════════════════════════════════════
// RECENTLY VIEWED SYSTEM
// ══════════════════════════════════════════════════════════════
var recentlyViewed=[];

function trackView(id){
  if(!id||!PROPS[id])return;
  recentlyViewed=recentlyViewed.filter(function(x){return x!==id;});
  recentlyViewed.unshift(id);
  if(recentlyViewed.length>8)recentlyViewed=recentlyViewed.slice(0,8);
  renderRecentlyViewed();
}

let REAL_RECENTLY_VIEWED_CACHE = [];
async function loadRealRecentlyViewed(){
  var token = localStorage.getItem('omari_token');
  if(!token){ REAL_RECENTLY_VIEWED_CACHE = []; return; }
  try{
    var res = await fetch('/api/recently-viewed?limit=8', {headers:{Authorization:'Bearer '+token}});
    if(res.ok) REAL_RECENTLY_VIEWED_CACHE = await res.json();
  } catch(err){ console.error('Failed to load recently viewed:', err); }
}

// Renders every Recently Viewed strip currently in the document, not just one.
// The home page and the buyer dashboard each render their own strip, and this
// used to find them with getElementById('rv-section'/'rv-strip') -- ids that
// BOTH pages emit. index.html keeps every page in the DOM at once and #home is
// rendered first (renderAll -> renderHomePage), so the lookup always resolved
// to home's copy and the dashboard's strip was never filled for anyone, while
// its own header stayed visible above the gap. Keyed off classes now, so each
// section owns the strip inside it.
//
// A section may also contain a [data-rv-empty] block: if it does, that block is
// shown in place of the strip when there's nothing to list (the buyer
// dashboard, where the panel has a visible header that would otherwise sit over
// nothing). A section without one is hidden wholesale when empty, which is what
// the home page still wants.
async function renderRecentlyViewed(){
  var sections=document.querySelectorAll('.rv-section');
  if(!sections.length)return;
  await loadRealRecentlyViewed();
  REAL_RECENTLY_VIEWED_CACHE.forEach(function(r){ REAL_PROPERTIES_CACHE[r.id]=r; });
  var slotsLeft = Math.max(0, 8 - REAL_RECENTLY_VIEWED_CACHE.length);
  var mockIds = recentlyViewed.slice(0, slotsLeft);
  var dashCount = document.getElementById('user-dashboard-rv-count');
  if(dashCount) dashCount.textContent = String(REAL_RECENTLY_VIEWED_CACHE.length + mockIds.length);
  var isEmpty = REAL_RECENTLY_VIEWED_CACHE.length===0 && mockIds.length===0;
  var realChips = REAL_RECENTLY_VIEWED_CACHE.map(function(r){
    var id = safeInteger(r.id);
    if(id === null) return '';
    r = { ...r, id: id, cover_photo: safeAssetUrl(r.cover_photo), title: escapeHtml(r.title) };
    return '<div class="rv-chip" onclick="showRealListingQuickView('+r.id+')">'
      +'<div class="rv-chip-img pi" style="min-height:unset;background:var(--sur2);display:flex;align-items:center;justify-content:center;overflow:hidden;">'
        +(r.cover_photo?'<img src="'+r.cover_photo+'" style="width:100%;height:100%;object-fit:cover;" alt="">':'🏠')
      +'</div>'
      +'<div style="min-width:0;"><div class="rv-chip-name">'+r.title+'</div><div class="rv-chip-price">KES '+Number(r.price).toLocaleString()+'</div></div>'
    +'</div>';
  }).join('');
  var mockChips = mockIds.map(function(id){
    var p=PROPS[id];if(!p)return'';
    return '<div class="rv-chip" onclick="OProp(\''+id+'\')">'
      +'<div class="rv-chip-img pi '+p.ic+'" style="min-height:unset;"></div>'
      +'<div style="min-width:0;"><div class="rv-chip-name">'+p.n+'</div><div class="rv-chip-price">'+p.p+(p.s||'')+'</div></div>'
    +'</div>';
  }).join('');
  sections.forEach(function(sec){
    var strip=sec.querySelector('.rv-strip');
    if(!strip)return;
    var emptyState=sec.querySelector('[data-rv-empty]');
    // Chrome/filter controls ("History", "Clear") that only make sense once
    // there's actually something listed.
    var filledOnly=sec.querySelectorAll('[data-rv-filled]');
    if(isEmpty){
      strip.innerHTML='';
      if(!emptyState){ sec.style.display='none'; return; }
      sec.style.display='block';
      strip.style.display='none';
      emptyState.style.display='';
      filledOnly.forEach(function(el){ el.style.display='none'; });
      return;
    }
    sec.style.display='block';
    strip.style.display='';
    if(emptyState) emptyState.style.display='none';
    filledOnly.forEach(function(el){ el.style.display=''; });
    strip.innerHTML = realChips + mockChips;
  });
}

function clearRecentlyViewed(){
  recentlyViewed=[];
  var token = localStorage.getItem('omari_token');
  if(token){
    fetch('/api/recently-viewed', {method:'DELETE', headers:{Authorization:'Bearer '+token}}).catch(function(err){ console.error('Failed to clear recently viewed:', err); });
  }
  REAL_RECENTLY_VIEWED_CACHE = [];
  renderRecentlyViewed();
  T('Recently viewed cleared');
}

// (trackView now called inside OProp directly)

// ══════════════════════════════════════════════════════════════
// SKELETON LOADING — show on page transition, hide after render
// ══════════════════════════════════════════════════════════════
function showSkeletons(gridId, count){
  var el=document.getElementById(gridId);
  if(!el)return;
  var skels='';
  for(var i=0;i<(count||3);i++){
    skels+='<div class="skel-card pc"><div class="skel skel-img"></div>'
      +'<div class="skel-body">'
        +'<div class="skel skel-line w80"></div>'
        +'<div class="skel skel-line w60"></div>'
        +'<div class="skel skel-line w40"></div>'
      +'</div></div>';
  }
  el.innerHTML=skels;
}

// ══════════════════════════════════════════════════════════════
// PHOTO UPLOAD — list-property page real drag & drop
// ══════════════════════════════════════════════════════════════
function initPhotoUpload(){
  var zone=document.getElementById('photo-drop-zone');
  var input=document.getElementById('photo-input');
  var preview=document.getElementById('photo-preview');
  if(!zone||!input)return;
  // This runs again on every visit to List a Property (SP() calls it via
  // setTimeout on every navigation), but zone/input are the same persistent
  // DOM elements every time in this single-page app -- without this guard,
  // each visit stacked another full set of listeners, so selecting one photo
  // after N visits queued N copies of it.
  if(zone.dataset.wired==='1')return;
  zone.dataset.wired='1';

  zone.addEventListener('click',function(){input.click();});
  zone.addEventListener('dragover',function(e){e.preventDefault();zone.style.borderColor='var(--gold)';});
  zone.addEventListener('dragleave',function(){zone.style.borderColor='var(--bdr)';});
  zone.addEventListener('drop',function(e){
    e.preventDefault();
    zone.style.borderColor='var(--bdr)';
    handlePhotoFiles(e.dataTransfer.files);
  });
  input.addEventListener('change',function(){handlePhotoFiles(this.files);});
}

var uploadedPhotos=[];
function handlePhotoFiles(files){
  var preview=document.getElementById('photo-preview');
  var count=document.getElementById('photo-count');
  if(!files||!files.length)return;
  var arr=Array.from(files).filter(function(f){return f.type.startsWith('image/');});
  if(uploadedPhotos.length+arr.length>20){T('Max 20 photos allowed');arr=arr.slice(0,20-uploadedPhotos.length);}
  arr.forEach(function(file){
    var url=URL.createObjectURL(file);
    // Keep the real File object too, not just a local preview URL -- that's
    // what actually gets uploaded once the listing is created.
    uploadedPhotos.push({url:url,name:file.name,size:Math.round(file.size/1024)+'KB',file:file});
  });
  renderPhotoPreview();
  T(arr.length+' photo'+(arr.length>1?'s':'')+' added ✓');
}

function renderPhotoPreview(){
  var preview=document.getElementById('photo-preview');
  var count=document.getElementById('photo-count');
  if(!preview)return;
  if(count)count.textContent=uploadedPhotos.length+'/20 photos';
  preview.innerHTML=uploadedPhotos.map(function(p,i){
    return '<div style="position:relative;width:80px;height:64px;border-radius:8px;overflow:hidden;flex-shrink:0;border:1px solid var(--bdr);">'
      +'<img src="'+p.url+'" style="width:100%;height:100%;object-fit:cover;">'
      +(i===0?'<div style="position:absolute;bottom:0;left:0;right:0;background:rgba(200,168,75,.9);color:#0F0F0D;font-size:8px;font-weight:700;text-align:center;padding:2px;">COVER</div>':'')
      +'<button onclick="removePhoto('+i+')" style="position:absolute;top:2px;right:2px;width:16px;height:16px;border-radius:50%;background:rgba(230,57,70,.9);color:#fff;border:none;font-size:9px;cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0;">✕</button>'
    +'</div>';
  }).join('');
}

function removePhoto(idx){
  uploadedPhotos.splice(idx,1);
  renderPhotoPreview();
}

// Wire photo upload after DOM ready
// (SP consolidated)

// "For Sale"/"For Rent"/etc are display labels on the form -- map them to the
// same 'buy'|'rent'|'stay'|'land' vocabulary the rest of the app already uses
// (HERO_MODE, setTgl, navGoProperties). Commercial doesn't cleanly fit that
// 4-way split (a real commercial listing could be either for sale or for
// rent) -- defaulting to 'buy' is a simplification, not a hidden distinction
// the form actually collects.
var LISTING_TYPE_MAP = {'For Sale':'buy','For Rent':'rent','BnB & Stay':'stay','Land / Plot':'land','Commercial':'buy'};

// Deposit only makes sense for a rental -- hidden for every other listing
// type rather than shown-but-ignored.
function toggleLpDepositField(){
  var typeLabel = (document.getElementById('lp-listing-type')||{}).value;
  var wrap = document.getElementById('lp-deposit-wrap');
  if (wrap) wrap.style.display = (typeLabel === 'For Rent') ? '' : 'none';
}
window.toggleLpDepositField = toggleLpDepositField;

async function submitListing(){
  if(!window.currentUser){ T('Please sign in to list a property'); SP('signin'); return; }
  var typeLabel = (document.getElementById('lp-listing-type')||{}).value;
  var type = LISTING_TYPE_MAP[typeLabel] || 'buy';
  var propertyType = (document.getElementById('lp-property-type')||{}).value;
  var title = (document.getElementById('lp-title')||{}).value.trim();
  var county = (document.getElementById('lp-county')||{}).value;
  var town = (document.getElementById('lp-town')||{}).value.trim();
  var price = parseFloat((document.getElementById('lp-price')||{}).value);
  var size = (document.getElementById('lp-size')||{}).value.trim();
  var bedsRaw = (document.getElementById('lp-beds')||{}).value;
  var bedrooms = bedsRaw==='Studio / Bedsit' ? 0 : (bedsRaw==='N/A (Land)' ? null : (parseInt(bedsRaw,10) || null));
  var bathsRaw = (document.getElementById('lp-baths')||{}).value;
  var bathrooms = bathsRaw==='N/A' ? null : (parseInt(bathsRaw,10) || null);
  var featuresRaw = (document.getElementById('lp-features')||{}).value.trim();
  var features = featuresRaw ? featuresRaw.split(',').map(function(f){return f.trim();}).filter(Boolean) : [];
  var description = (document.getElementById('lp-desc')||{}).value.trim();

  if(!title || !county || !town || !price){
    T('Please fill in title, county, town, and price');
    return;
  }

  var body = {
    title:title, type:type, property_type:propertyType, county:county, town:town,
    price:price, price_unit:'KES', bedrooms:bedrooms, bathrooms:bathrooms,
    size:size, description:description, features:features,
  };
  if(type==='stay') body.nightly_rate = price;
  if(type==='rent'){
    var depositRaw = (document.getElementById('lp-deposit')||{}).value;
    if(depositRaw) body.deposit_amount = parseFloat(depositRaw);
  }

  var btn = document.getElementById('lp-submit-btn');
  if(btn){ btn.disabled = true; btn.textContent = 'Submitting…'; }
  try{
    var res = await fetch('/api/listings', {
      method:'POST',
      headers:{'Content-Type':'application/json', Authorization:'Bearer '+localStorage.getItem('omari_token')},
      body: JSON.stringify(body),
    });
    var data = await res.json();
    if(!res.ok){ T(data.error || 'Failed to submit listing'); return; }

    var successMsg = 'Listing submitted for review — you\'ll be notified once it\'s approved ✓';
    if(uploadedPhotos.length){
      var photoForm = new FormData();
      uploadedPhotos.forEach(function(p){ photoForm.append('photos', p.file); });
      try{
        var photoRes = await fetch('/api/listings/'+data.id+'/photos', {
          method:'POST',
          headers:{Authorization:'Bearer '+localStorage.getItem('omari_token')},
          body: photoForm,
        });
        if(!photoRes.ok) successMsg = 'Listing submitted, but the photos didn\'t upload.';
      } catch(photoErr){
        console.error('Photo upload failed:', photoErr);
        successMsg = 'Listing submitted, but the photos didn\'t upload.';
      }
      uploadedPhotos = [];
      renderPhotoPreview();
    }
    T(successMsg);

    ['lp-title','lp-town','lp-price','lp-size','lp-features','lp-desc','lp-deposit'].forEach(function(id){
      var el = document.getElementById(id); if(el) el.value = '';
    });
  } catch(err){
    console.error('Failed to submit listing:', err);
    T('Unable to submit — check your connection');
  } finally {
    if(btn){ btn.disabled = false; btn.textContent = 'Submit Listing for Review'; }
  }
}
window.submitListing = submitListing;

// ══════════════════════════════════════════════════════════════
// PROPERTY SEARCH — live results overlay
// ══════════════════════════════════════════════════════════════
function initSearchOverlay(){
  var inp=document.getElementById('hs');
  if(!inp||inp.dataset.overlayInit)return;
  inp.dataset.overlayInit='1';

  var overlay=document.createElement('div');
  overlay.id='search-overlay';
  overlay.style.cssText='position:absolute;top:calc(100% + 6px);left:0;right:0;background:var(--sur);border:1px solid var(--bdr);border-radius:var(--r);box-shadow:var(--shm);z-index:200;max-height:320px;overflow-y:auto;display:none;';
  inp.parentElement.style.position='relative';
  inp.parentElement.appendChild(overlay);

  inp.addEventListener('input',function(){
    var q=this.value.trim().toLowerCase();
    if(q.length<2){overlay.style.display='none';return;}
    var results=Object.keys(PROPS).filter(function(id){
      var p=PROPS[id];
      return p.n.toLowerCase().includes(q)||p.l.toLowerCase().includes(q)||
             (p.bdg&&p.bdg.toLowerCase().includes(q));
    }).slice(0,6);
    if(!results.length){overlay.style.display='none';return;}
    overlay.innerHTML=results.map(function(id){
      var p=PROPS[id];
      return '<div onclick="overlay.style.display=\'none\';OProp(\''+id+'\')" style="display:flex;gap:10px;align-items:center;padding:10px 14px;cursor:pointer;border-bottom:1px solid var(--bdr);transition:background .15s;" onmouseenter="this.style.background=\'var(--sur2)\'" onmouseleave="this.style.background=\'\'">'
        +'<div class="pi '+p.ic+'" style="width:44px;height:36px;border-radius:7px;flex-shrink:0;min-height:unset;"></div>'
        +'<div style="flex:1;min-width:0;">'
          +'<div style="font-size:13px;font-weight:600;color:var(--dark);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">'+p.n+'</div>'
          +'<div style="font-size:11px;color:var(--stone);">📍 '+p.l+' · '+p.p+(p.s||'')+'</div>'
        +'</div>'
        +'<div class="pbdg '+p.bc+'" style="position:static;font-size:9px;">'+p.bdg+'</div>'
      +'</div>';
    }).join('')
    +'<div onclick="doSearch()" style="padding:10px 14px;text-align:center;font-size:12.5px;color:var(--gm);font-weight:600;cursor:pointer;" onmouseenter="this.style.background=\'var(--sur2)\'" onmouseleave="this.style.background=\'\'">See all results for "'+inp.value+'" →</div>';
    overlay.style.display='block';
  });

  document.addEventListener('click',function(e){
    if(!overlay.contains(e.target)&&e.target!==inp){overlay.style.display='none';}
  });
}

// ══════════════════════════════════════════════════════════════
// ABOUT & CAREERS MODAL (replaces "coming soon" toasts)
// ══════════════════════════════════════════════════════════════
function openAbout(){
  var existing=document.getElementById('m-about');
  if(!existing){
    existing=document.createElement('div');
    existing.id='m-about';
    existing.className='mo';
    existing.addEventListener('click',function(e){if(e.target===existing)CM('m-about');});
    existing.innerHTML='<div class="md" style="max-width:580px;">'
      +'<div class="mh"><div class="mt">About OMARI</div><button class="mx" onclick="CM(\'m-about\')">✕</button></div>'
      +'<div class="mb">'
        +'<div style="display:flex;align-items:center;gap:14px;margin-bottom:20px;">'
          +'<img src="/omari-globe.png" alt="OMARI" style="width:52px;height:52px;border-radius:12px;">'
          +'<div><div style="font-family:\'Playfair Display\',serif;font-size:20px;font-weight:700;">OMARI Platform Ltd</div>'
          +'<div style="font-size:13px;color:var(--stone);">Nairobi, Kenya · Est. 2024 · Reg. PVT-2024-KE-08812</div></div>'
        +'</div>'
        +'<p style="font-size:13.5px;color:var(--stone);line-height:1.8;margin-bottom:14px;">OMARI is Kenya\'s most trusted real estate platform — connecting buyers, renters, investors, and agents with verified properties across all 47 counties. Built by Kenyans, for Kenya.</p>'
        // WI-22: a second copy of the About page's fabricated stat cards lived
        // here (3,200+ / 820+ / 50K+), so the same invented figures appeared in
        // two places. Now fed by the same loadPlatformStats() call as the About
        // page, reusing its element ids -- and the monthly-visitors card is
        // gone, since no analytics source exists to replace it with.
        +'<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-bottom:18px;">'
          +'<div style="background:var(--sur2);border-radius:var(--r);padding:14px;text-align:center;border:1px solid var(--bdr);"><div data-platform-stat="listings_total" style="font-family:\'Playfair Display\',serif;font-size:22px;font-weight:700;color:var(--dark);">—</div><div style="font-size:11.5px;color:var(--stone);">Properties Listed</div></div>'
          +'<div style="background:var(--sur2);border-radius:var(--r);padding:14px;text-align:center;border:1px solid var(--bdr);"><div data-platform-stat="verified_agents" style="font-family:\'Playfair Display\',serif;font-size:22px;font-weight:700;color:var(--dark);">—</div><div style="font-size:11.5px;color:var(--stone);">Verified Agents</div></div>'
          +'<div style="background:var(--sur2);border-radius:var(--r);padding:14px;text-align:center;border:1px solid var(--bdr);"><div data-platform-stat="counties_covered" style="font-family:\'Playfair Display\',serif;font-size:22px;font-weight:700;color:var(--dark);">—</div><div style="font-size:11.5px;color:var(--stone);">Counties Covered</div></div>'
        +'</div>'
        +'<div style="font-size:13px;color:var(--stone);line-height:1.8;">'
          +'<strong style="color:var(--dark);">Our Mission:</strong> To make property transactions in Kenya transparent, secure, and accessible — from the diaspora to the village.<br><br>'
          +'<strong style="color:var(--dark);">Contact:</strong> info@omariplatform.co.ke · +254 797 330 662 · Westlands, Nairobi'
        +'</div>'
        +'<div style="display:flex;gap:8px;margin-top:18px;">'
          +'<button class="btn bp" style="flex:1;justify-content:center;" onclick="SP(\'list-property\');CM(\'m-about\')">List a Property</button>'
          +'<button class="btn bg" style="flex:1;justify-content:center;" onclick="SP(\'agents\');CM(\'m-about\')">Find an Agent</button>'
          +'<button class="btn bg" onclick="CM(\'m-about\')">Close</button>'
        +'</div>'
      +'</div>'
    +'</div>';
    document.body.appendChild(existing);
  }
  // This modal is built lazily, long after loadPlatformStats() ran at boot, so
  // its stat cards would otherwise sit at "—" forever. Re-apply the cached
  // response (and fetch it if boot's attempt failed or hasn't landed yet).
  if (PLATFORM_STATS) applyPlatformStats(); else loadPlatformStats();
  OM2('m-about');
}

// Footer social icons -- no real OMARI accounts exist on any of these
// platforms yet. Rather than link out to a fake/nonexistent external URL or
// a dead "#" link, each icon opens this one shared, real, on-brand modal.
// Swap this for a direct external link the moment a real account exists for
// that platform -- this is meant to be replaced piecemeal, not all at once.
function openSocialComingSoon(platform){
  var existing = document.getElementById('m-social-soon');
  if(!existing){
    existing = document.createElement('div');
    existing.id = 'm-social-soon';
    existing.className = 'mo';
    existing.addEventListener('click', function(e){ if(e.target===existing) CM('m-social-soon'); });
    document.body.appendChild(existing);
  }
  existing.innerHTML = '<div class="md" style="max-width:400px;">'
    +'<div class="mh"><div class="mt" id="social-soon-title">' + escapeHtml(platform) + '</div><button class="mx" onclick="CM(\'m-social-soon\')">✕</button></div>'
    +'<div class="mb" style="text-align:center;padding:8px 4px 4px;">'
      +'<div style="font-size:36px;margin-bottom:10px;">🚧</div>'
      +'<div style="font-family:\'Playfair Display\',serif;font-size:17px;font-weight:700;color:var(--dark);margin-bottom:8px;">Coming soon</div>'
      +'<p style="font-size:13px;color:var(--stone);line-height:1.7;margin-bottom:20px;">We\'re not on ' + escapeHtml(platform) + ' yet, but we\'re building a real presence there. Check back soon.</p>'
      +'<button class="btn bg" style="width:100%;justify-content:center;" onclick="CM(\'m-social-soon\')">Close</button>'
    +'</div>'
  +'</div>';
  OM2('m-social-soon');
}
window.openSocialComingSoon = openSocialComingSoon;

// Shared renderer for the two legal-document modals below: turns a plain-text
// block into real HTML, treating a line starting with "## " as a heading and
// "- " as a list item -- the same lightweight convention openBlogArticle()
// already uses for its own long-form modal content, extended with headings
// since a legal document needs real section structure, not just paragraphs.
function legalContentToHtml(text){
  var html = '';
  var inList = false;
  text.split('\n').forEach(function(line){
    line = line.trim();
    if(line.indexOf('## ')===0){
      if(inList){ html+='</ul>'; inList=false; }
      html += '<div style="font-family:\'Playfair Display\',serif;font-size:15.5px;font-weight:700;color:var(--dark);margin:22px 0 8px;">'+line.slice(3)+'</div>';
    } else if(line.indexOf('- ')===0){
      if(!inList){ html+='<ul style="margin:0 0 12px;padding-left:20px;">'; inList=true; }
      html += '<li style="font-size:13.5px;color:var(--stone);line-height:1.7;margin-bottom:4px;">'+line.slice(2)+'</li>';
    } else if(line){
      if(inList){ html+='</ul>'; inList=false; }
      html += '<p style="font-size:13.5px;color:var(--stone);line-height:1.75;margin:0 0 12px;">'+line+'</p>';
    }
  });
  if(inList) html+='</ul>';
  return html;
}

var LEGAL_DRAFT_NOTICE = '<div style="background:#FDF0ED;border:1px solid #F0C9C0;border-radius:var(--r);padding:12px 14px;margin-bottom:18px;font-size:12.5px;color:#9C3B2E;line-height:1.6;"><strong>Draft — not yet reviewed by counsel.</strong> This document was prepared to give the platform a real starting point instead of a placeholder, and describes OMARI\'s actual data handling and payment mechanics accurately as of the date below. It has not been reviewed by a lawyer and should not be treated as the operative legal document until it has.</div>';

function openPrivacyPolicy(){
  var existing = document.getElementById('m-privacy');
  if(!existing){
    existing = document.createElement('div');
    existing.id = 'm-privacy';
    existing.className = 'mo';
    existing.addEventListener('click', function(e){ if(e.target===existing) CM('m-privacy'); });
    document.body.appendChild(existing);
  }
  var body = [
    'Effective date: 29 August 2026 · OMARI Platform Ltd, Westlands, Nairobi (Reg. PVT-2024-KE-08812) is the data controller for the personal data described below.',
    '## 1. What We Collect',
    'Account details you provide directly: name, email, phone number, and password (stored as a bcrypt hash, never in plain text). Depending on your role, we also collect: an EARB licence number and issue/expiry dates (agents); property ownership documents such as a title deed or lease agreement (landlords and agents, for listing verification); skills, location, and hourly rate (service providers).',
    'Property and booking data: listings you create, viewings and stays you book, service jobs you request or fulfil, and rent records if you use the Landlord Portal.',
    'Payment data: M-Pesa phone number, transaction amounts, and Safaricom-issued receipt numbers for every payment made or received through OMARI. We never see or store your M-Pesa PIN — that is entered directly on your own phone via Safaricom\'s STK prompt.',
    'Usage data: pages visited, searches performed, and alerts you set, used to show you relevant listings and to operate saved-search notifications.',
    '## 2. How We Use It',
    '- To create and secure your account, and to show you the dashboard appropriate to your role.',
    '- To process payments: collecting rent, bookings, and service fees via M-Pesa, and paying out verified balances to agents, landlords, and service providers.',
    '- To verify listings, agent licences, and service provider profiles before they are shown publicly, so that a "Verified" badge means something real.',
    '- To send you transactional communications: booking confirmations, payment receipts, alert matches, and account-security notices.',
    '- To investigate fraud or abuse reports, including comparing listing prices and photos against other listings to catch copy-paste scam patterns.',
    '## 3. Legal Basis for Processing',
    'We process your data under the Data Protection Act, 2019 (Kenya) on the following bases: performance of a contract (creating your account, processing a booking or payment you requested), your consent (marketing communications, which you can withdraw at any time), and our legitimate interest in keeping the platform safe from fraud and abuse.',
    '## 4. Who We Share It With',
    'We share the minimum data necessary with the following processors, each bound by their own data protection obligations: Safaricom (M-Pesa collection and payouts), Cloudinary (photo and document storage), Google (sign-in via Google Identity Services, and Maps for location features), and our email provider (transactional email delivery). We do not sell personal data to third parties, ever.',
    '## 5. How Long We Keep It',
    'Account and transaction data is kept for as long as your account is active, and for a reasonable period afterward to meet our legal and tax record-keeping obligations. Verification documents (title deeds, licences) are retained only as long as needed to support the verification they were submitted for, and are deleted on request once no longer required for an active or disputed listing.',
    '## 6. Your Rights',
    'Under the Data Protection Act, 2019, you have the right to: access the personal data we hold about you; request correction of inaccurate data; request deletion of your data, subject to our legal retention obligations; object to processing based on legitimate interest; and lodge a complaint with the Office of the Data Protection Commissioner (ODPC) if you believe your rights have been violated. To exercise any of these rights, contact us using the details below.',
    '## 7. Security',
    'Passwords are hashed with bcrypt and never stored in plain text. Sessions use JWTs that are immediately revoked platform-wide on password reset or role change. Payment amounts are always verified server-side, never trusted from your device. Despite these measures, no system is perfectly secure, and we encourage you to use a strong, unique password.',
    '## 8. Children\'s Privacy',
    'OMARI is not directed at, and does not knowingly collect data from, anyone under 18. If you believe a minor has created an account, contact us and we will remove it.',
    '## 9. Changes to This Policy',
    'We will update the effective date above whenever this policy changes, and post the updated version here. Material changes will also be announced on the platform.',
    '## 10. Contact Us',
    'OMARI Platform Ltd · Westlands, Nairobi, Kenya · info@omariplatform.co.ke · +254 797 330 662',
  ].join('\n');
  existing.innerHTML = '<div class="md mdw" style="max-width:640px;">'
    +'<div class="mh"><div class="mt">Privacy Policy</div><button class="mx" onclick="CM(\'m-privacy\')">✕</button></div>'
    +'<div class="mb">'+LEGAL_DRAFT_NOTICE+legalContentToHtml(body)
      +'<div style="border-top:1px solid var(--bdr);padding-top:16px;margin-top:8px;"><button class="btn bg" onclick="CM(\'m-privacy\')">Close</button></div>'
    +'</div>'
  +'</div>';
  OM2('m-privacy');
}
window.openPrivacyPolicy = openPrivacyPolicy;

function openTermsOfService(){
  var existing = document.getElementById('m-terms');
  if(!existing){
    existing = document.createElement('div');
    existing.id = 'm-terms';
    existing.className = 'mo';
    existing.addEventListener('click', function(e){ if(e.target===existing) CM('m-terms'); });
    document.body.appendChild(existing);
  }
  var body = [
    'Effective date: 29 August 2026 · These Terms govern your use of the OMARI platform, operated by OMARI Platform Ltd, Westlands, Nairobi (Reg. PVT-2024-KE-08812). By creating an account or using OMARI, you agree to these Terms.',
    '## 1. Eligibility',
    'You must be at least 18 years old and able to form a binding contract under Kenyan law to create an OMARI account.',
    '## 2. Accounts and Roles',
    'OMARI offers five account types — buyer, agent, landlord, service provider, and admin — each with role-specific capabilities. You are responsible for keeping your password confidential and for all activity under your account. Agents must submit a real EARB licence for verification before receiving a Verified badge; service providers remain hidden from the public marketplace until an administrator verifies their profile.',
    '## 3. Listings and Verification',
    'Agents and landlords are solely responsible for the accuracy of the listings they create, including price, description, and legal status of the property. OMARI\'s listing verification (an automated price/duplicate-content check, plus human review of submitted ownership documents) is a fraud-reduction measure, not a guarantee of legal title, and does not make OMARI a party to any resulting sale or lease. Report suspected fraudulent listings to info@omariplatform.co.ke.',
    '## 4. Payments',
    'Bookings, rent, and service jobs are paid via M-Pesa directly through the platform. OMARI records every payment in a real, auditable ledger and takes a commission on stay bookings and, where configured, service jobs — never on rent payments, which are passed to the landlord in full. Landlords may separately subscribe to a recurring monthly premium for the rent-collection feature.',
    'Held funds (for example, a stay booking\'s payment) are released to the payee\'s available balance according to the type of transaction — at check-in for a stay, on job completion for a service job, or after a short holding window for rent — and can then be withdrawn to the recipient\'s own verified M-Pesa number. Withdrawals above a threshold set by OMARI require administrator approval before they are sent, as a fraud-prevention measure. Payout functionality may be unavailable at OMARI\'s discretion while it is being rolled out.',
    '## 5. Service Marketplace',
    'Service providers listed on OMARI are independent contractors, not OMARI employees or agents. A service booking made through OMARI forms a contract between you and the provider directly; OMARI facilitates the connection, the request/quote/payment flow, and holds the payment until the job is confirmed complete, but is not a party to the underlying service agreement and does not guarantee the quality of work performed.',
    '## 6. Prohibited Conduct',
    '- Listing a property you do not have the legal right to sell, rent, or advertise.',
    '- Submitting fraudulent verification documents or impersonating another person or business.',
    '- Attempting to circumvent OMARI\'s payment system to avoid applicable commissions.',
    '- Using the platform to harass, defraud, or discriminate against another user.',
    '- Attempting to interfere with, probe, or bypass the platform\'s security measures.',
    '## 7. Disclaimers and Limitation of Liability',
    'OMARI is provided "as is." To the maximum extent permitted by Kenyan law, OMARI is not liable for indirect, incidental, or consequential damages arising from your use of the platform, disputes between users, or the accuracy of listings or provider work. Nothing in these Terms limits liability that cannot be excluded under Kenyan law.',
    '## 8. Suspension and Termination',
    'OMARI may suspend or terminate an account that violates these Terms, engages in fraud, or poses a risk to other users, with or without notice depending on severity. You may close your account at any time by contacting us.',
    '## 9. Governing Law',
    'These Terms are governed by the laws of the Republic of Kenya. Any dispute arising from these Terms or your use of OMARI will be subject to the exclusive jurisdiction of the courts of Kenya.',
    '## 10. Changes to These Terms',
    'We will update the effective date above whenever these Terms change, and post the updated version here. Continued use of OMARI after a change constitutes acceptance of the updated Terms.',
    '## 11. Contact Us',
    'OMARI Platform Ltd · Westlands, Nairobi, Kenya · info@omariplatform.co.ke · +254 797 330 662',
  ].join('\n');
  existing.innerHTML = '<div class="md mdw" style="max-width:640px;">'
    +'<div class="mh"><div class="mt">Terms of Service</div><button class="mx" onclick="CM(\'m-terms\')">✕</button></div>'
    +'<div class="mb">'+LEGAL_DRAFT_NOTICE+legalContentToHtml(body)
      +'<div style="border-top:1px solid var(--bdr);padding-top:16px;margin-top:8px;"><button class="btn bg" onclick="CM(\'m-terms\')">Close</button></div>'
    +'</div>'
  +'</div>';
  OM2('m-terms');
}
window.openTermsOfService = openTermsOfService;

// ══════════════════════════════════════════════════════════════
// FINAL INIT — wire everything up
// ══════════════════════════════════════════════════════════════
// Update notification badge on load
updateNotifBadge();
// Init search overlay
setTimeout(initSearchOverlay, 300);
// Patch footer About/Careers links
document.querySelectorAll('.fln').forEach(function(l){
  var t=l.textContent.trim();
  if(t==='About OMARI'||t==='About')          l.onclick=function(){SP('about');};
  if(t==='Blog'||t==='Blog & Insights')       l.onclick=function(){SP('blog');};
  if(t==='+ List a Property'||t==='List a Property') l.onclick=function(){SP('list-property');};
  // 'Market Trends' handled here until WI-22 removed that page (fabricated
  // price index). No footer link carries that label any more either.
  if(t==='🗺️ Map Search')                    l.onclick=function(){SP('map-search');};
  if(t==='🔔 Property Alerts')                l.onclick=function(){SP('alerts');};
  if(t==='🎨 Interior Decor')               l.onclick=function(){SP('decor');};
});

// ══════════════════════════════════════════════════════════════
// LANDLORD PORTAL — Full JS
// ══════════════════════════════════════════════════════════════

// ── Data — loaded from /api/landlord/* and /api/listings/mine ────────────────
var LDP_TENANTS = [];
var LDP_DOCS = [];
var LDP_RENT = [];
var LDP_MAINTENANCE = [];
var LDP_PROPERTIES = [];
var LDP_OVERVIEW = { total_properties: 0, occupied_units: 0, monthly_income: 0, outstanding: 0, income_trend: [] };
var LDP_MESSAGES = []; // raw /api/messages rows
var LDP_ACTIVITY = []; // GET /api/landlord/activity rows -- feeds the Recent Activity card
var LDP_NOTIF_PREFS = null; // GET /api/landlord/notification-preferences
var LDP_INCOME_STATEMENT = null; // GET /api/landlord/income-statement?year=&property_id= -- fetched lazily on nav, not part of ldpLoadAll()
var LDP_LOADED = false;
var LDP_SEARCH_FILTER = ''; // lowercased topbar search query; '' means unfiltered

var _ldpActiveMsgThread = null;

async function ldpLoadAll(force) {
  if (LDP_LOADED && !force) return;
  try {
    const [overviewRes, tenantsRes, rentRes, maintRes, docsRes, propsRes, msgsRes, activityRes, prefsRes] = await Promise.all([
      fetch('/api/landlord/overview', { headers: crmAuthHeaders() }),
      fetch('/api/landlord/tenants', { headers: crmAuthHeaders() }),
      fetch('/api/landlord/rent', { headers: crmAuthHeaders() }),
      fetch('/api/maintenance', { headers: crmAuthHeaders() }),
      fetch('/api/landlord/documents', { headers: crmAuthHeaders() }),
      fetch('/api/listings/mine', { headers: crmAuthHeaders() }),
      fetch('/api/messages', { headers: crmAuthHeaders() }),
      fetch('/api/landlord/activity?limit=8', { headers: crmAuthHeaders() }),
      fetch('/api/landlord/notification-preferences', { headers: crmAuthHeaders() }),
    ]);
    LDP_OVERVIEW    = overviewRes.ok ? await overviewRes.json() : LDP_OVERVIEW;
    LDP_TENANTS     = tenantsRes.ok ? await tenantsRes.json() : [];
    LDP_RENT        = rentRes.ok ? await rentRes.json() : [];
    LDP_MAINTENANCE = maintRes.ok ? await maintRes.json() : [];
    LDP_DOCS        = docsRes.ok ? await docsRes.json() : [];
    LDP_PROPERTIES  = propsRes.ok ? await propsRes.json() : [];
    // Same reason as loadCRMData()'s identical line -- openShareModal()/
    // shareTo*() read a real listing from REAL_PROPERTIES_CACHE by id.
    LDP_PROPERTIES.forEach(function (p) { REAL_PROPERTIES_CACHE[p.id] = p; });
    LDP_MESSAGES    = msgsRes.ok ? await msgsRes.json() : [];
    LDP_ACTIVITY    = activityRes.ok ? (await activityRes.json()).data : [];
    LDP_NOTIF_PREFS = prefsRes.ok ? await prefsRes.json() : null;
    LDP_LOADED = true;
  } catch (err) {
    console.error('Failed to load landlord data:', err);
    ldpToast('Unable to load your portfolio — check your connection');
  }
}

// ── Open / Close ─────────────────────────────────────────────
// force=true bypasses ldpLoadAll()'s LDP_LOADED cache -- every real visit to
// the dashboard should reflect current data (e.g. a property just listed),
// not whatever was cached the first time this landlord's session loaded it.
async function openLandlordPortal(force) {
  await ldpLoadAll(force);
  ldpRenderOccChart();
  ldpRenderTenants();
  ldpRenderRentFull();
  ldpRenderMaintFull();
  ldpRenderAnalytics();
  ldpRenderDocs();
  ldpRenderProperties();
  ldpRenderMsgThreads();
  ldpRenderActivity();
  ldpUpdateSummaries();
  ldpPopulateSelects();
  ldpLoadBalance();
  ldpLoadSubscription();
}

function ldpUpdateSummaries() {
  var set = function(id, v) { var el = document.getElementById(id); if (el) el.textContent = v; };
  var o = LDP_OVERVIEW;

  set('ldp-badge-props', o.total_properties);
  set('ldp-badge-rent', LDP_RENT.filter(function(r) { return r.status !== 'paid'; }).length);
  set('ldp-badge-maint', LDP_MAINTENANCE.filter(function(m) { return m.status !== 'completed' && m.status !== 'done'; }).length);

  var name = (window.currentUser && window.currentUser.name) || 'Landlord';
  set('ldp-user-name', name);
  set('ldp-user-avatar', ldpTenantInitials(name));

  // WI-22: the portal opens straight onto #ldp-dashboard without going through
  // ldpNav(), so the topbar kept whatever the static markup said until the
  // landlord clicked a nav item. Paint it here from the real session instead.
  ldpApplyTopbar('ldp-dashboard');

  // Same defect, separate element: the Messages view's own header hardcoded
  // "Inbox · 2 unread" for everyone.
  var unread = ldpThreads().filter(function(t) { return t.unread; }).length;
  set('ldp-msgs-inbox-sub', 'Inbox · ' + unread + ' unread');

  set('ldp-stat-props', o.total_properties);
  set('ldp-stat-occupied', o.occupied_units + ' / ' + o.total_properties);
  set('ldp-stat-income', 'KES ' + o.monthly_income.toLocaleString());
  set('ldp-stat-outstanding', 'KES ' + o.outstanding.toLocaleString());

  var occPct = o.total_properties > 0 ? Math.round((o.occupied_units / o.total_properties) * 100) : 0;
  set('ldp-an-occupancy', occPct + '%');
  var ytd = (o.income_trend || []).filter(function(t) { return t.period.startsWith(String(new Date().getFullYear())); })
    .reduce(function(s, t) { return s + t.total; }, 0);
  set('ldp-an-ytd', 'KES ' + ytd.toLocaleString());

  set('ldp-tenants-sub', LDP_TENANTS.filter(function(t) { return t.status === 'active'; }).length + ' active tenant(s) across ' + o.total_properties + ' propert' + (o.total_properties === 1 ? 'y' : 'ies'));
  set('ldp-rent-sub', 'KES ' + o.monthly_income.toLocaleString() + ' collected this month · KES ' + o.outstanding.toLocaleString() + ' outstanding');
  set('ldp-maint-sub', LDP_MAINTENANCE.filter(function(m) { return m.status !== 'completed' && m.status !== 'done'; }).length + ' open request(s)');
  set('ldp-props-sub', o.total_properties + ' propert' + (o.total_properties === 1 ? 'y' : 'ies') + ' listed');
  set('ldp-props-summary-sub', o.total_properties + ' propert' + (o.total_properties === 1 ? 'y' : 'ies'));

  var pills = document.getElementById('ldp-rent-status-pills');
  if (pills) {
    var paid = LDP_RENT.filter(function(r) { return r.status === 'paid'; }).length;
    var pending = LDP_RENT.filter(function(r) { return r.status === 'pending'; }).length;
    var overdue = LDP_RENT.filter(function(r) { return r.status === 'overdue'; }).length;
    pills.innerHTML = '<span class="ldp-pill high" style="font-size:11px;">Paid: '+paid+'</span>'
      + '<span class="ldp-pill mid" style="font-size:11px;">Due: '+pending+'</span>'
      + '<span class="ldp-pill low" style="font-size:11px;">Overdue: '+overdue+'</span>';
  }

  var propsBody = document.getElementById('ldp-props-summary-body');
  if (propsBody) {
    propsBody.innerHTML = LDP_PROPERTIES.slice(0, 5).map(function(p) {
      var occupied = LDP_TENANTS.some(function(t) { return t.listing_id === p.id && t.status === 'active'; });
      return '<tr><td><div class="ldp-prop-name">'+p.title+'</div><div class="ldp-prop-loc">📍 '+(p.area||p.town)+'</div></td>'
        + '<td><span class="ldp-pill '+(occupied?'high':'low')+'"><span class="ldp-dot2"></span>'+(occupied?'Occupied':'Vacant')+'</span></td>'
        + '<td>KES '+Number(p.price).toLocaleString()+'</td>'
        + '<td><span class="ldp-pill '+(p.status==='live'?'high':'mid')+'">'+(p.status==='live'?'Active':'Pending')+'</span></td></tr>';
    }).join('') || '<tr><td colspan="4" style="text-align:center;color:#8B8880;padding:16px;">No properties yet</td></tr>';
  }

  var rentSummary = document.getElementById('ldp-rent-summary');
  if (rentSummary) {
    var top5 = LDP_RENT.slice(0, 5);
    rentSummary.innerHTML = top5.length ? top5.map(function(p) {
      var d = p.due_date ? new Date(p.due_date) : null;
      return '<div class="ldp-pay-item">'
        + '<div class="ldp-pay-date"><div class="ldp-pay-day">'+(d?String(d.getDate()).padStart(2,'0'):'—')+'</div><div class="ldp-pay-month">'+(d?d.toLocaleDateString('en-KE',{month:'short'}):'')+'</div></div>'
        + '<div class="ldp-pay-info"><div class="ldp-pay-tenant">'+p.tenant_name+'</div><div class="ldp-pay-prop">'+(p.unit_label||'')+'</div></div>'
        + '<span class="ldp-pay-status '+(p.status==='pending'?'due':p.status)+'">'+(p.status==='paid'?'Paid':p.status==='overdue'?'Overdue':'Due')+'</span>'
        + '<div class="ldp-pay-amt">'+Number(p.amount).toLocaleString()+'</div></div>';
    }).join('') : '<div style="text-align:center;padding:16px;color:#8B8880;font-size:12.5px;">No rent charges yet</div>';
  }

  var maintSummary = document.getElementById('ldp-maint-summary');
  if (maintSummary) {
    var mtop5 = LDP_MAINTENANCE.slice(0, 5);
    maintSummary.innerHTML = mtop5.length ? mtop5.map(function(item) {
      var badge = item.status === 'completed' || item.status === 'done' ? 'done' : item.status === 'new' ? 'new' : 'prog';
      return '<div class="ldp-maint-item"><div class="ldp-maint-bar '+(item.priority||'medium')+'"></div>'
        + '<div style="flex:1"><div class="ldp-maint-title">'+item.title+'</div><div class="ldp-maint-meta">'+ldpPropTitle(item.listing_id)+'</div></div>'
        + '<span class="ldp-maint-badge '+badge+'">'+(badge==='done'?'Done':badge==='new'?'New':'In Progress')+'</span></div>';
    }).join('') : '<div style="text-align:center;padding:16px;color:#8B8880;font-size:12.5px;">No maintenance requests</div>';
  }

  var nameInput = document.getElementById('ldp-set-name');
  var emailInput = document.getElementById('ldp-set-email');
  var phoneInput = document.getElementById('ldp-set-phone');
  if (nameInput && window.currentUser) {
    nameInput.value = window.currentUser.name || '';
    emailInput.value = window.currentUser.email || '';
    phoneInput.value = window.currentUser.phone || '';
  }

  if (LDP_NOTIF_PREFS) {
    Object.keys(LDP_NOTIF_PREFS).forEach(function(key) {
      var box = document.getElementById('ldp-pref-' + key);
      if (box) box.checked = !!LDP_NOTIF_PREFS[key];
    });
  }
}

function ldpPopulateSelects() {
  var listingSel = document.getElementById('ldp-nt-listing');
  if (listingSel) {
    listingSel.innerHTML = '<option value="">Select property…</option>'
      + LDP_PROPERTIES.map(function(p) { return '<option value="'+p.id+'">'+p.title+'</option>'; }).join('');
  }
  var tenantSel = document.getElementById('ldp-maint-tenant');
  if (tenantSel) {
    tenantSel.innerHTML = '<option value="">Select tenant…</option>'
      + LDP_TENANTS.map(function(t) { return '<option value="'+t.id+'" data-listing="'+t.listing_id+'">'+t.name+'</option>'; }).join('');
  }
  // Income Statement's property filter -- preserves whatever was already
  // selected across a re-populate (ldpPopulateSelects runs on every
  // ldpLoadAll(), not just the first), so switching properties doesn't get
  // silently reset back to "All properties" under the landlord.
  var isPropertySel = document.getElementById('ldp-is-property');
  if (isPropertySel) {
    var keepVal = isPropertySel.value;
    isPropertySel.innerHTML = '<option value="">All properties</option>'
      + LDP_PROPERTIES.map(function(p) { return '<option value="'+p.id+'">'+escapeHtml(p.title)+'</option>'; }).join('');
    isPropertySel.value = keepVal;
  }
}

// Robust scroll lock for anything that opens as a full-viewport overlay on
// mobile (the four dashboard portals, the public-site hamburger menu). The
// body.*-mode { overflow: hidden } rules already in main.css are NOT
// sufficient on their own on iOS Safari, which still allows touch-driven
// scroll on fixed-position children in many WebKit versions -- that's what
// let background content shift and peek in at the edges. This is the
// standard, reliable technique (the same one the body-scroll-lock library
// implements): pin the body at its current scroll offset via position:fixed
// so it genuinely cannot move, then restore the exact scroll position on
// unlock. Reference-counted so an overlay opening while another is already
// open (or double lock/unlock calls) never unlocks prematurely -- the
// overflow:hidden CSS rules stay in place too, as a harmless second layer.
let _scrollLockCount = 0;
let _scrollLockY = 0;
function lockBodyScroll() {
  if (_scrollLockCount === 0) {
    _scrollLockY = window.scrollY;
    document.body.style.position = 'fixed';
    document.body.style.top = `-${_scrollLockY}px`;
    document.body.style.width = '100%';
  }
  _scrollLockCount++;
}
function unlockBodyScroll() {
  _scrollLockCount = Math.max(0, _scrollLockCount - 1);
  if (_scrollLockCount === 0) {
    document.body.style.position = '';
    document.body.style.top = '';
    document.body.style.width = '';
    window.scrollTo(0, _scrollLockY);
  }
}

// The public-site hamburger menu (#mm) has no dedicated open/close function --
// its 19 nav links in index.html each toggle the .op class directly inline,
// and it had no scroll lock at all (unlike the portals above, which at least
// had the insufficient overflow:hidden one). Observing the class change here
// gets every one of those 19 handlers covered for free, with zero changes to
// any of them.
(function() {
  var mm = document.getElementById('mm');
  if (!mm) return;
  var wasOpen = false;
  new MutationObserver(function() {
    var isOpen = mm.classList.contains('op');
    if (isOpen && !wasOpen) lockBodyScroll();
    else if (!isOpen && wasOpen) unlockBodyScroll();
    wasOpen = isOpen;
  }).observe(mm, { attributes: true, attributeFilter: ['class'] });
})();

// Shared by both portals -- toggles whichever one is currently open, since
// the sidebar/backdrop/drawer CSS (.ldp-*) is generic, not portal-specific.
function togglePortalSidebar() {
  const portal = document.querySelector('#landlord-portal.open, #agent-portal.open, #provider-portal.open, #admin-portal.open');
  if (!portal) return;
  portal.querySelector('.ldp-sidebar')?.classList.toggle('mobile-open');
  portal.querySelector('.ldp-sidebar-backdrop')?.classList.toggle('mobile-open');
}
function closePortalSidebar() {
  document.querySelectorAll('.ldp-sidebar.mobile-open').forEach(el => el.classList.remove('mobile-open'));
  document.querySelectorAll('.ldp-sidebar-backdrop.mobile-open').forEach(el => el.classList.remove('mobile-open'));
}

// One accordion mechanism shared by all four sidebar portals (Landlord, Agent
// CRM, Provider, Admin) since they all already share the same .ldp-nav-label/
// .ldp-nav-item markup -- a group starts collapsed except the one holding the
// initially-active item (set directly in each portal's own template), and
// ldpNav()/pdNav()/setCRMTab()/adminSetSection() each expand a section's own
// group when it becomes active, however that happened (a direct click, or a
// jump from outside the sidebar), so the highlighted item is never left
// hidden inside a collapsed group.
function toggleNavGroup(labelEl) {
  const group = labelEl.closest('.ldp-nav-group');
  if (group) group.classList.toggle('collapsed');
}
window.toggleNavGroup = toggleNavGroup;

function closeLandlordPortal() {
  document.getElementById('landlord-portal')?.classList.remove('open');
  document.body.classList.remove('landlord-mode');
  unlockBodyScroll();
  closePortalSidebar();
  if (document.getElementById('landlord-dashboard')?.classList.contains('act')) {
    SP('home');
  }
}

// ── Navigation ────────────────────────────────────────────────

// Topbar title/subtitle for each portal view. Extracted from ldpNav() (WI-22)
// because the portal's *initial* view never went through ldpNav at all:
// openLandlordPortal() switches nothing, so whatever was in the static markup
// stayed on screen until the landlord happened to click a nav item. That markup
// read "Good morning, James · April 2026" -- someone else's first name and a
// hardcoded month -- so every landlord was greeted as James until they
// navigated. Now both the initial render (ldpUpdateSummaries) and every
// subsequent nav read from this one place, so they cannot disagree.
function ldpApplyTopbar(viewId) {
  var info = document.getElementById('ldp-topbar-info');
  var t = topbarFor(viewId, {
    userName: window.currentUser && window.currentUser.name,
    overview: LDP_OVERVIEW,
    tenants: LDP_TENANTS,
    maintenance: LDP_MAINTENANCE,
    unreadMessages: ldpThreads().filter(function(t) { return t.unread; }).length,
  });
  if (!info || !t) return;
  info.innerHTML = '<div class="ldp-topbar-title">'+escapeHtml(t.title)+'</div>'
    +'<div class="ldp-topbar-sub">'+escapeHtml(t.sub)+'</div>';
}

function ldpNav(navEl, viewId) {
  closePortalSidebar(); // tapping a nav item closes the mobile drawer
  // Update sidebar active state
  if (navEl) {
    document.querySelectorAll('.ldp-nav-item').forEach(function(n) { n.classList.remove('ldp-active'); });
    navEl.classList.add('ldp-active');
    var grp = navEl.closest('.ldp-nav-group'); if (grp) grp.classList.remove('collapsed');
  }
  // Switch view
  document.querySelectorAll('.ldp-view').forEach(function(v) { v.classList.remove('active'); });
  var target = document.getElementById(viewId);
  if (target) target.classList.add('active');
  // Update topbar title/subtitle (shared with the initial render -- see ldpApplyTopbar)
  ldpApplyTopbar(viewId);
  // Scroll to top
  var ca = document.getElementById('ldp-content-area');
  if (ca) ca.scrollTop = 0;
}

// ── Tabs ─────────────────────────────────────────────────────
function ldpTab(el) {
  el.closest('.ldp-tabs').querySelectorAll('.ldp-tab').forEach(function(t) { t.classList.remove('ldp-active'); });
  el.classList.add('ldp-active');
}

// ── Toast ─────────────────────────────────────────────────────
function ldpToast(msg) {
  // Reuse OMARI's T() toast
  if (typeof T === 'function') { T(msg); return; }
  var el = document.createElement('div');
  el.style.cssText = 'position:fixed;bottom:24px;right:24px;background:#252420;border:1px solid rgba(212,175,55,.3);color:#E8E5DF;padding:12px 18px;border-radius:8px;font-size:13px;z-index:99999;font-family:"DM Sans",sans-serif;box-shadow:0 8px 32px rgba(0,0,0,.5);';
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(function() { el.remove(); }, 2800);
}

// ── Search ────────────────────────────────────────────────────
function ldpPropertyMatchesFilter(p) {
  return (p.title||'').toLowerCase().includes(LDP_SEARCH_FILTER)
    || (p.area||'').toLowerCase().includes(LDP_SEARCH_FILTER)
    || (p.town||'').toLowerCase().includes(LDP_SEARCH_FILTER);
}
function ldpTenantMatchesFilter(t) {
  return (t.name||'').toLowerCase().includes(LDP_SEARCH_FILTER)
    || (t.unit_label||'').toLowerCase().includes(LDP_SEARCH_FILTER);
}
// Searches both properties and tenants (matching the topbar's own "Search
// properties, tenants…" placeholder -- the old version only ever checked
// tenants, silently ignoring the half of its own promise). Actually filters
// the relevant tab's rendered rows rather than just toasting a claim about
// results the user never sees.
function ldpSearch(q) {
  LDP_SEARCH_FILTER = (q || '').trim().toLowerCase();
  if (!LDP_SEARCH_FILTER) { ldpRenderProperties(); ldpRenderTenants(); return; }
  var propMatches = LDP_PROPERTIES.filter(ldpPropertyMatchesFilter);
  var tenantMatches = LDP_TENANTS.filter(ldpTenantMatchesFilter);
  if (propMatches.length) {
    ldpNav(null, 'ldp-properties');
    ldpRenderProperties();
    ldpToast(propMatches.length + ' propert' + (propMatches.length === 1 ? 'y' : 'ies') + ' match "' + q + '"');
  } else if (tenantMatches.length) {
    ldpNav(null, 'ldp-tenants');
    ldpRenderTenants();
    ldpToast(tenantMatches.length + ' tenant' + (tenantMatches.length === 1 ? '' : 's') + ' match "' + q + '"');
  } else {
    ldpToast('No results for "' + q + '" — try a tenant name or property');
  }
}

// ── Render: Recent Activity ────────────────────────────────────
// Real feed from GET /api/landlord/activity (server/routes/landlord.js),
// written to by logLandlordActivity() from the rent/maintenance/tenant write
// paths -- replaces the old static "Activity feed coming soon" card.
var LDP_ACTIVITY_ICONS = {
  rent_charged: '💳', rent_paid: '💰',
  maintenance_created: '🔧', maintenance_status_change: '✅',
  tenant_added: '👤', tenant_updated: '✏️', tenant_ended: '🚪',
};
var LDP_ACTIVITY_LABELS = {
  rent_charged: function(p) { return 'Generated ' + (p.created || 0) + ' rent charge(s) for ' + (p.period || ''); },
  rent_paid: function(p) {
    var t = LDP_TENANTS.find(function(x) { return x.id === p.tenant_id; });
    return 'Rent marked paid' + (t ? ' — ' + t.name : '') + (p.amount ? ' (KES ' + Number(p.amount).toLocaleString() + ')' : '');
  },
  maintenance_created: function(p) { return 'New maintenance request: "' + (p.title || '') + '"'; },
  maintenance_status_change: function(p) {
    var done = p.to === 'completed' || p.to === 'done';
    return 'Maintenance "' + (p.title || '') + '" ' + (done ? 'marked done' : 'status changed to ' + (p.to || ''));
  },
  tenant_added: function(p) { return 'Added tenant ' + (p.name || ''); },
  tenant_updated: function(p) { return 'Updated tenant ' + (p.name || ''); },
  tenant_ended: function(p) { return 'Ended tenancy for ' + (p.name || ''); },
};
function ldpRenderActivity() {
  var el = document.getElementById('ldp-activity-feed'); if (!el) return;
  if (!LDP_ACTIVITY.length) {
    el.innerHTML = '<div style="text-align:center;padding:20px;color:var(--stone);font-size:12.5px;">No activity yet — actions on rent, maintenance, and tenants will show up here.</div>';
    return;
  }
  el.innerHTML = LDP_ACTIVITY.map(function(a) {
    var icon = LDP_ACTIVITY_ICONS[a.type] || '•';
    var labelFn = LDP_ACTIVITY_LABELS[a.type];
    var text = labelFn ? labelFn(a.payload || {}) : a.type;
    return '<div class="ldp-maint-item"><div style="width:26px;text-align:center;flex-shrink:0;">' + icon + '</div>'
      + '<div style="flex:1;min-width:0;"><div class="ldp-maint-title">' + escapeHtml(text) + '</div>'
      + '<div class="ldp-maint-meta">' + timeAgo(a.created_at) + '</div></div></div>';
  }).join('');
}

// Re-fetches just the activity feed and repaints it -- called after any
// mutating landlord action that doesn't already go through a full
// ldpLoadAll(true), so Recent Activity reflects what the landlord just did
// without a second full-portal reload.
async function ldpRefreshActivity() {
  try {
    const res = await fetch('/api/landlord/activity?limit=8', { headers: crmAuthHeaders() });
    if (res.ok) LDP_ACTIVITY = (await res.json()).data;
  } catch (err) { console.error('Failed to refresh activity feed:', err); }
  ldpRenderActivity();
}

// ── Render: Occupancy ──────────────────────────────────────────
// No historical occupancy is tracked, so this shows the current
// snapshot rather than fabricating an 8-month trend.
function ldpRenderOccChart() {
  var el = document.getElementById('ldp-occ-chart'); if (!el) return;
  var occupied = LDP_OVERVIEW.occupied_units || 0;
  var total    = LDP_OVERVIEW.total_properties || 0;
  var pct      = total > 0 ? Math.round((occupied / Math.max(total, 1)) * 100) : 0;
  el.innerHTML = '<div style="text-align:center;padding:12px 0;">'
    + '<div style="font-family:\'Playfair Display\',serif;font-size:32px;font-weight:700;color:var(--gold);">' + pct + '%</div>'
    + '<div style="font-size:12px;color:#8B8880;margin-top:4px;">' + occupied + ' active tenant' + (occupied === 1 ? '' : 's') + ' across ' + total + ' propert' + (total === 1 ? 'y' : 'ies') + '</div>'
  + '</div>';
}

// ── Render: Tenants ──────────────────────────────────────────
function ldpPropTitle(listingId) {
  var p = LDP_PROPERTIES.find(function(x) { return x.id === listingId; });
  return p ? p.title : 'Unknown property';
}
function ldpTenantInitials(name) {
  return (name || '?').split(' ').map(function(w) { return w[0]; }).join('').slice(0, 2).toUpperCase();
}
function ldpTenantRentStatus(tenantId) {
  var rows = LDP_RENT.filter(function(r) { return r.tenant_id === tenantId; })
    .sort(function(a, b) { return (b.period || '').localeCompare(a.period || ''); });
  return rows[0] || null;
}
function ldpRenderTenants() {
  var el = document.getElementById('ldp-tenant-grid'); if (!el) return;
  var list = LDP_SEARCH_FILTER ? LDP_TENANTS.filter(ldpTenantMatchesFilter) : LDP_TENANTS;
  if (!LDP_TENANTS.length) {
    el.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:40px;color:#8B8880;font-size:13px;">No tenants yet. Add your first tenant to a property.</div>';
    return;
  }
  if (!list.length) {
    el.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:40px;color:#8B8880;font-size:13px;">No tenants match "'+LDP_SEARCH_FILTER+'".</div>';
    return;
  }
  var statusColor = { paid: '#27AE60', pending: '#E67E22', overdue: '#C0392B' };
  var statusLabel = { paid: 'Paid', pending: 'Pending', overdue: 'Overdue' };
  el.innerHTML = list.map(function(t) {
    var rent = ldpTenantRentStatus(t.id);
    var rs = rent ? rent.status : null;
    var waDigits = normalizeKenyanPhone(t.phone);
    return '<div class="ldp-tenant-card">'
      +'<div class="ldp-tenant-av" style="background:#C8A84B">'+ldpTenantInitials(t.name)+'</div>'
      +'<div style="flex:1;min-width:0;">'
        +'<div class="ldp-tenant-name">'+t.name+'</div>'
        +'<div class="ldp-tenant-unit">'+ldpPropTitle(t.listing_id)+(t.unit_label ? ' · '+t.unit_label : '')+'</div>'
        +'<div class="ldp-tenant-row">Rent: <span>KES '+Number(t.monthly_rent).toLocaleString()+'</span></div>'
        +'<div class="ldp-tenant-row" style="margin-top:2px;">Lease: <span>'+(t.lease_start || '—')+' – '+(t.lease_end || 'ongoing')+'</span></div>'
        +'<div style="display:flex;gap:6px;margin-top:7px;flex-wrap:wrap;">'
          +(rs ? '<span style="font-size:10.5px;font-weight:600;padding:2px 9px;border-radius:20px;background:'+statusColor[rs]+'1F;color:'+statusColor[rs]+'">'+statusLabel[rs]+'</span>' : '<span style="font-size:10.5px;color:#8B8880;">No charge this period</span>')
          +(waDigits ? '<button class="ldp-wa-btn" onclick="event.stopPropagation();window.open(\'https://wa.me/'+waDigits+'\',\'_blank\')">WhatsApp</button>' : '')
        +'</div>'
      +'</div>'
    +'</div>';
  }).join('');
}

async function ldpSubmitTenant() {
  var listing_id = document.getElementById('ldp-nt-listing')?.value;
  var name = document.getElementById('ldp-nt-name')?.value.trim();
  var phone = document.getElementById('ldp-nt-phone')?.value.trim();
  var unit_label = document.getElementById('ldp-nt-unit')?.value.trim();
  var monthly_rent = Number(document.getElementById('ldp-nt-rent')?.value);
  var lease_start = document.getElementById('ldp-nt-lease-start')?.value || null;
  if (!listing_id || !name || !phone || !monthly_rent) { ldpToast('Property, name, phone and rent are required'); return; }
  try {
    const res = await fetch('/api/landlord/tenants', {
      method: 'POST', headers: crmAuthHeaders(),
      body: JSON.stringify({ listing_id, name, phone, unit_label, monthly_rent, lease_start }),
    });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Failed to add tenant'); return; }
    ldpToast('Tenant added ✓');
    document.getElementById('ldp-tenant-form').style.display = 'none';
    await ldpLoadAll(true);
    ldpRenderTenants();
    ldpUpdateSummaries();
    ldpPopulateSelects();
  } catch (err) { console.error(err); ldpToast('Unable to add tenant — check your connection'); }
}

async function ldpSubmitMaintenance() {
  var tenantSel = document.getElementById('ldp-maint-tenant');
  var tenant_id = tenantSel?.value;
  var listing_id = tenantSel?.selectedOptions[0]?.dataset.listing;
  var title = document.getElementById('ldp-maint-title')?.value.trim();
  var priority = document.getElementById('ldp-maint-priority')?.value;
  if (!title) { ldpToast('Issue title is required'); return; }
  try {
    const res = await fetch('/api/maintenance', {
      method: 'POST', headers: crmAuthHeaders(),
      body: JSON.stringify({ listing_id: listing_id || undefined, tenant_id: tenant_id || undefined, title, priority }),
    });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Failed to log request'); return; }
    ldpToast('Maintenance request logged ✓');
    document.getElementById('ldp-maint-form').style.display = 'none';
    const maintRes = await fetch('/api/maintenance', { headers: crmAuthHeaders() });
    if (maintRes.ok) LDP_MAINTENANCE = await maintRes.json();
    ldpRenderMaintFull();
    ldpUpdateSummaries();
    ldpRefreshActivity();
  } catch (err) { console.error(err); ldpToast('Unable to log request — check your connection'); }
}

var LDP_NOTIF_PREF_KEYS = ['rent_payment_received', 'rent_overdue_alert', 'maintenance_request', 'new_tenant_message', 'lease_expiry'];

async function ldpSaveNotificationPreferences() {
  var updates = {};
  LDP_NOTIF_PREF_KEYS.forEach(function(key) {
    var box = document.getElementById('ldp-pref-' + key);
    if (box) updates[key] = box.checked;
  });
  try {
    const res = await fetch('/api/landlord/notification-preferences', {
      method: 'PUT', headers: crmAuthHeaders(), body: JSON.stringify(updates),
    });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Failed to save preferences'); return; }
    LDP_NOTIF_PREFS = data;
    ldpToast('Notification preferences saved ✓');
  } catch (err) { console.error(err); ldpToast('Unable to save — check your connection'); }
}

async function ldpSaveProfile() {
  var name = document.getElementById('ldp-set-name')?.value.trim();
  var phone = document.getElementById('ldp-set-phone')?.value.trim();
  try {
    const res = await fetch('/api/auth/me', {
      method: 'PUT', headers: crmAuthHeaders(), body: JSON.stringify({ name, phone }),
    });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Failed to save'); return; }
    window.currentUser = data;
    ldpUpdateSummaries();
    ldpToast('Profile saved ✓');
  } catch (err) { console.error(err); ldpToast('Unable to save — check your connection'); }
}

// ── Render: Full Rent Collection view ─────────────────────────
function ldpRenderRentFull() {
  var el = document.getElementById('ldp-rent-full'); if (!el) return;
  if (!LDP_RENT.length) {
    el.innerHTML = '<div style="text-align:center;padding:40px;color:#8B8880;font-size:13px;">No rent charges yet. Generate this month\'s rent from the button above.</div>';
    return;
  }
  el.innerHTML = LDP_RENT.map(function(p) {
    var d = p.due_date ? new Date(p.due_date) : null;
    var day = d ? String(d.getDate()).padStart(2, '0') : '—';
    var mon = d ? d.toLocaleDateString('en-KE', { month: 'short' }) : '';
    var displayStatus = p.status === 'pending' && d && d < new Date() ? 'overdue' : p.status;
    return '<div class="ldp-pay-item">'
      +'<div class="ldp-pay-date"><div class="ldp-pay-day">'+day+'</div><div class="ldp-pay-month">'+mon+'</div></div>'
      +'<div class="ldp-pay-info"><div class="ldp-pay-tenant">'+p.tenant_name+'</div><div class="ldp-pay-prop">'+(p.unit_label||'')+' · '+p.period+'</div></div>'
      +'<span class="ldp-pay-status '+(displayStatus==='pending'?'due':displayStatus)+'">'+(p.status==='paid'?'Paid':displayStatus==='overdue'?'Overdue':'Due')+'</span>'
      +(p.status!=='paid'?'<button class="ldp-remind-btn" style="margin-right:6px;" onclick="ldpCollectRentMpesa('+p.id+')">📲 Collect via M-Pesa</button>':'')
      +(p.status!=='paid'?'<button class="ldp-remind-btn" onclick="ldpMarkRentPaid('+p.id+')">✓ Mark Paid</button>':'')
      +'<div class="ldp-pay-amt">'+Number(p.amount).toLocaleString()+'</div>'
    +'</div>';
  }).join('');
}

async function ldpGenerateRent() {
  var period = new Date().toISOString().slice(0, 7);
  try {
    const res = await fetch('/api/landlord/rent/generate', {
      method: 'POST', headers: crmAuthHeaders(), body: JSON.stringify({ period }),
    });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Failed to generate rent'); return; }
    ldpToast(data.message);
    await ldpLoadAll(true);
    ldpRenderRentFull();
    ldpRenderTenants();
    ldpRenderOccChart();
  } catch (err) { console.error(err); ldpToast('Unable to generate rent — check your connection'); }
}

async function ldpMarkRentPaid(id) {
  try {
    const res = await fetch('/api/landlord/rent/'+id+'/paid', {
      method: 'PATCH', headers: crmAuthHeaders(), body: JSON.stringify({}),
    });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Failed to mark as paid'); return; }
    const row = LDP_RENT.find(function(r) { return r.id === id; });
    if (row) { row.status = 'paid'; row.paid_date = new Date().toISOString().split('T')[0]; }
    ldpRenderRentFull();
    ldpRenderTenants();
    ldpRefreshActivity();
    ldpToast('Marked as paid ✓');
  } catch (err) { console.error(err); ldpToast('Unable to update — check your connection'); }
}

// Fires a real STK push at the tenant's own phone on file (the server
// derives it from tenants.phone -- see /api/mpesa/stk -- so this never needs
// to ask the landlord for it). Reuses the same modal/polling UX as stay
// booking payments via startStkPayment's generalized source_table option.
function ldpCollectRentMpesa(id) {
  var row = LDP_RENT.find(function(r) { return r.id === id; });
  if (!row) return;
  startStkPayment({
    sourceTable: 'rent_payments', sourceId: id,
    phone: row.tenant_phone || null,
    amount: row.amount,
    description: 'Rent — ' + (row.unit_label || row.tenant_name || ''),
    successMessage: 'Payment confirmed! Rent has been recorded as paid.',
    onSuccess: async function() { await ldpLoadAll(true); ldpRenderRentFull(); ldpRenderTenants(); ldpUpdateSummaries(); },
  });
}
window.ldpCollectRentMpesa = ldpCollectRentMpesa;

// ── Balance / Withdraw (payment ledger) ───────────────────────
async function ldpLoadBalance() {
  try {
    const res = await fetch('/api/payouts/balance', { headers: crmAuthHeaders() });
    if (!res.ok) return;
    const bal = await res.json();
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = 'KES ' + Number(v).toLocaleString(); };
    set('ldp-balance-available', bal.available);
    set('ldp-balance-pending', bal.pending);
  } catch (err) { console.error('Failed to load balance:', err); }
}

async function ldpWithdraw() {
  const availEl = document.getElementById('ldp-balance-available');
  const amountStr = prompt('Withdraw how much? (KES)' + (availEl ? '\nAvailable: ' + availEl.textContent : ''));
  if (!amountStr) return;
  const amount = Number(amountStr);
  if (!Number.isFinite(amount) || amount <= 0) { ldpToast('Enter a valid amount'); return; }
  try {
    const res = await fetch('/api/payouts', { method: 'POST', headers: crmAuthHeaders(), body: JSON.stringify({ amount }) });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Unable to withdraw'); return; }
    ldpToast(data.status === 'pending_approval' ? 'Withdrawal submitted — awaiting admin approval ✓' : 'Withdrawal initiated ✓');
    ldpLoadBalance();
  } catch (err) { console.error(err); ldpToast('Unable to reach the server — check your connection'); }
}
window.ldpWithdraw = ldpWithdraw;

// ── Rent Collection Premium subscription ──────────────────────
// WI-22: the Landlord Portal dashboard had a hardcoded "Portfolio Manager ·
// Active Subscription · Renews May 1, 2026" banner that every landlord saw
// whether or not they had ever subscribed. The real state was already being
// fetched here, but only rendered into #ldp-subscription-body over in
// Settings, so the two views of the same fact disagreed. Both are now painted
// from this one response, so they cannot drift again.
function ldpRenderSubscriptionBanner(state, sub) {
  const el = document.getElementById('ldp-sub-banner');
  if (!el) return;
  const b = subscriptionBanner(state, sub);
  const muted = b.status === 'active' ? '' : ' style="background:var(--sur2);color:var(--stone);"';
  const gotoSettings = 'ldpNav(document.querySelector(\'.ldp-nav-item:last-child\'),\'ldp-settings\')';
  const button = b.action === 'manage'
    ? '<button class="ldp-btn-outline" onclick="' + gotoSettings + '">Manage →</button>'
    : b.action === 'plans'
      ? '<button class="ldp-btn-outline" onclick="' + gotoSettings + '">See plans →</button>'
      : '';
  el.style.display = '';
  el.innerHTML = '<div class="ldp-sub-badge"' + muted + '>' + escapeHtml(b.badge) + '</div>'
    + '<div style="flex:1">'
      + '<div style="font-size:13.5px;font-weight:600;color:var(--dark);">' + escapeHtml(b.title) + '</div>'
      + '<div style="font-size:12px;color:var(--stone);margin-top:2px;">' + escapeHtml(b.detail) + '</div>'
    + '</div>'
    + button;
}

async function ldpLoadSubscription() {
  const el = document.getElementById('ldp-subscription-body');
  try {
    const res = await fetch('/api/landlord/subscription', { headers: crmAuthHeaders() });
    if (!res.ok) {
      if (el) el.innerHTML = '<div style="color:var(--stone);font-size:13px;">Unable to load subscription status.</div>';
      ldpRenderSubscriptionBanner('error');
      return;
    }
    const sub = await res.json();
    ldpRenderSubscriptionBanner('ok', sub);
    if (!el) return;
    if (sub.active) {
      const next = sub.next_charge_at ? new Date(sub.next_charge_at).toLocaleDateString('en-KE', { year: 'numeric', month: 'short', day: 'numeric' }) : '—';
      el.innerHTML = '<div><span class="ldp-pill high">Active</span></div>'
        + '<div style="font-size:13px;color:var(--dark);">KES ' + Number(sub.amount).toLocaleString() + '/month · next charge ' + next + '</div>'
        + '<button class="ldp-btn-outline" style="margin-left:auto;" onclick="ldpCancelSubscription()">Cancel</button>';
    } else {
      el.innerHTML = '<div style="font-size:13px;color:var(--stone);flex:1;min-width:220px;">Not subscribed. Subscribing unlocks nothing extra today — rent collection already works — this is OMARI\'s recurring fee for the feature.</div>'
        + '<button class="ldp-btn-gold" onclick="ldpSubscribeToPremium()">Subscribe</button>';
    }
  } catch (err) {
    console.error('Failed to load subscription:', err);
    if (el) el.innerHTML = '<div style="color:var(--stone);font-size:13px;">Unable to reach the server — check your connection.</div>';
    ldpRenderSubscriptionBanner('error');
  }
}

async function ldpSubscribeToPremium() {
  try {
    const res = await fetch('/api/landlord/subscription/subscribe', { method: 'POST', headers: crmAuthHeaders() });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Unable to subscribe'); return; }
    ldpToast('Subscribed ✓');
    ldpLoadSubscription();
  } catch (err) { console.error(err); ldpToast('Unable to reach the server — check your connection'); }
}
window.ldpSubscribeToPremium = ldpSubscribeToPremium;

async function ldpCancelSubscription() {
  if (!confirm('Cancel your Rent Collection Premium subscription?')) return;
  try {
    const res = await fetch('/api/landlord/subscription/cancel', { method: 'POST', headers: crmAuthHeaders() });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Unable to cancel'); return; }
    ldpToast('Subscription cancelled');
    ldpLoadSubscription();
  } catch (err) { console.error(err); ldpToast('Unable to reach the server — check your connection'); }
}
window.ldpCancelSubscription = ldpCancelSubscription;

// ── Render: Full Maintenance view ─────────────────────────────
function ldpRenderMaintFull() {
  var el = document.getElementById('ldp-maint-full'); if (!el) return;
  if (!LDP_MAINTENANCE.length) {
    el.innerHTML = '<div style="text-align:center;padding:40px;color:#8B8880;font-size:13px;">No maintenance requests yet.</div>';
    return;
  }
  var validPriority = ['urgent', 'high', 'medium', 'low'];
  el.innerHTML = LDP_MAINTENANCE.map(function(item) {
    var priority = validPriority.includes(item.priority) ? item.priority : 'medium';
    var badge = item.status === 'completed' || item.status === 'done' ? 'done' : item.status === 'new' ? 'new' : 'prog';
    var badgeLabel = badge === 'done' ? 'Done' : badge === 'new' ? 'New' : (item.status || 'In Progress');
    var when = item.created_at ? new Date(item.created_at).toLocaleDateString('en-KE', { month: 'short', day: 'numeric' }) : '';
    return '<div class="ldp-maint-item">'
      +'<div class="ldp-maint-bar '+priority+'"></div>'
      +'<div style="flex:1;">'
        +'<div class="ldp-maint-title">'+item.title+'</div>'
        +'<div class="ldp-maint-meta">'+ldpPropTitle(item.listing_id)+' · Submitted '+when+(item.assigned_to?' · Assigned to '+item.assigned_to:'')+'</div>'
        +(badge!=='done'?'<button class="ldp-remind-btn" style="background:var(--gold);color:#0F0E0A;border:none;" onclick="assignProviderForProblem(\''+item.title.replace(/'/g,"\\'")+'\')">🔧 Find Provider →</button>':'')
        +(badge!=='done'?'<button class="ldp-remind-btn" onclick="ldpMarkMaintDone('+item.id+')">✓ Mark Done</button>':'')
      +'</div>'
      +'<span class="ldp-maint-badge '+badge+'">'+badgeLabel+'</span>'
    +'</div>';
  }).join('');
}

async function ldpMarkMaintDone(id) {
  try {
    const res = await fetch('/api/maintenance/'+id, {
      method: 'PATCH', headers: crmAuthHeaders(), body: JSON.stringify({ status: 'completed' }),
    });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Failed to update'); return; }
    const row = LDP_MAINTENANCE.find(function(r) { return r.id === id; });
    if (row) row.status = 'completed';
    ldpRenderMaintFull();
    ldpRefreshActivity();
    ldpToast('Marked as done ✓');
  } catch (err) { console.error(err); ldpToast('Unable to update — check your connection'); }
}

// ── Render: Analytics ────────────────────────────────────────
function ldpRenderAnalytics() {
  var el = document.getElementById('ldp-income-chart-wrap'); if (!el) return;
  var trend = LDP_OVERVIEW.income_trend || [];
  if (!trend.length) {
    el.innerHTML = '<div style="text-align:center;padding:40px;color:#8B8880;font-size:13px;">No paid rent yet — income trend will appear once rent is collected.</div>';
    return;
  }
  var totals = trend.map(function(t) { return t.total; });
  var maxInc = Math.max.apply(null, totals, 1);
  var best   = trend.reduce(function(a, b) { return b.total > a.total ? b : a; });
  var avg    = totals.reduce(function(a, b) { return a + b; }, 0) / totals.length;
  var ytd    = trend.filter(function(t) { return t.period.startsWith(String(new Date().getFullYear())); })
    .reduce(function(s, t) { return s + t.total; }, 0);

  var chartHtml = '<div class="ldp-income-chart">'
    + trend.map(function(t, i) {
        var h = Math.round((t.total / maxInc) * 72);
        return '<div style="flex:1;display:flex;flex-direction:column;align-items:center;gap:4px;">'
          +'<div class="ldp-income-bar'+(i === trend.length - 1 ? ' this' : '')+'" style="height:'+h+'px;width:100%;" title="KES '+t.total.toLocaleString()+'"></div>'
          +'<div class="ldp-income-lbl">'+t.period+'</div>'
        +'</div>';
      }).join('')
  + '</div>';
  chartHtml += '<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-top:16px;">'
    + '<div style="background:#252420;border-radius:8px;padding:12px;border:1px solid rgba(255,255,255,.07);"><div style="font-size:10px;color:#8B8880;text-transform:uppercase;letter-spacing:.08em;margin-bottom:4px;">Best Period</div><div style="font-family:\'Playfair Display\',serif;font-size:18px;color:#FAFAF8;">'+best.period+'</div><div style="font-size:11px;color:#27AE60;">KES '+best.total.toLocaleString()+'</div></div>'
    + '<div style="background:#252420;border-radius:8px;padding:12px;border:1px solid rgba(255,255,255,.07);"><div style="font-size:10px;color:#8B8880;text-transform:uppercase;letter-spacing:.08em;margin-bottom:4px;">Period Avg</div><div style="font-family:\'Playfair Display\',serif;font-size:18px;color:#FAFAF8;">KES '+Math.round(avg).toLocaleString()+'</div></div>'
    + '<div style="background:#252420;border-radius:8px;padding:12px;border:1px solid rgba(255,255,255,.07);"><div style="font-size:10px;color:#8B8880;text-transform:uppercase;letter-spacing:.08em;margin-bottom:4px;">YTD Total</div><div style="font-family:\'Playfair Display\',serif;font-size:18px;color:#FAFAF8;">KES '+ytd.toLocaleString()+'</div></div>'
  + '</div>';
  el.innerHTML = chartHtml;
}

// ── Income Statement (WI-35) ───────────────────────────────────
// Lazily fetched (not part of ldpLoadAll()) since it's a per-year report, not
// dashboard-summary data every portal open needs -- loaded on first nav into
// the view and again whenever the year/property picker changes.
function ldpIncomeStatementQuery() {
  var yearSel = document.getElementById('ldp-is-year');
  var propSel = document.getElementById('ldp-is-property');
  var year = yearSel && yearSel.value ? yearSel.value : new Date().getFullYear();
  var propertyId = propSel ? propSel.value : '';
  return 'year=' + encodeURIComponent(year) + (propertyId ? '&property_id=' + encodeURIComponent(propertyId) : '');
}

async function ldpLoadIncomeStatement() {
  try {
    const res = await fetch('/api/landlord/income-statement?' + ldpIncomeStatementQuery(), { headers: crmAuthHeaders() });
    if (!res.ok) { ldpToast('Unable to load income statement'); return; }
    LDP_INCOME_STATEMENT = await res.json();
    ldpRenderIncomeStatement();
  } catch (err) { console.error(err); ldpToast('Unable to reach the server — check your connection'); }
}

function ldpRenderIncomeStatement() {
  var data = LDP_INCOME_STATEMENT;
  if (!data) return;
  var setTxt = function(id, v) { var el = document.getElementById(id); if (el) el.textContent = v; };
  var kes = function(n) { return 'KES ' + Number(n || 0).toLocaleString(); };

  setTxt('ldp-is-income', kes(data.summary.income));
  setTxt('ldp-is-expenses', kes(data.summary.expenses));
  setTxt('ldp-is-net', kes(data.summary.net));

  var subNote = document.getElementById('ldp-is-sub-note');
  if (subNote) {
    subNote.textContent = data.summary.subscription_expense > 0
      ? 'Includes ' + kes(data.summary.subscription_expense) + ' in OMARI subscription premium — a platform-wide cost billed once per landlord, not attributed to any single property below.'
      : '';
  }

  var monthlyBody = document.getElementById('ldp-is-monthly-body');
  if (monthlyBody) {
    var periods = Object.keys(data.monthly_breakdown).sort();
    monthlyBody.innerHTML = periods.map(function(period) {
      var m = data.monthly_breakdown[period];
      return '<tr><td>'+period+'</td><td>'+kes(m.income)+'</td><td>'+kes(m.maintenance_expense)+'</td>'
        +'<td>'+kes(m.subscription_expense)+'</td><td>'+kes(m.expenses)+'</td>'
        +'<td style="color:'+(m.net>=0?'#27AE60':'#E74C3C')+';">'+kes(m.net)+'</td></tr>';
    }).join('');
  }

  var propBody = document.getElementById('ldp-is-property-body');
  if (propBody) {
    propBody.innerHTML = data.per_property.length ? data.per_property.map(function(p) {
      return '<tr><td>'+escapeHtml(p.title)+'</td><td>'+kes(p.income)+'</td><td>'+kes(p.maintenance_expense)+'</td>'
        +'<td style="color:'+(p.net>=0?'#27AE60':'#E74C3C')+';">'+kes(p.net)+'</td></tr>';
    }).join('') : '<tr><td colspan="4" style="text-align:center;color:#8B8880;padding:16px;">No income or expenses recorded for this year yet</td></tr>';
  }
}

async function ldpExportIncomeStatementCsv() {
  var qs = ldpIncomeStatementQuery();
  try {
    const res = await fetch('/api/landlord/income-statement.csv?' + qs, { headers: crmAuthHeaders() });
    if (!res.ok) { ldpToast('Unable to export CSV'); return; }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const yearSel = document.getElementById('ldp-is-year');
    const year = yearSel && yearSel.value ? yearSel.value : new Date().getFullYear();
    const a = document.createElement('a');
    a.href = url; a.download = 'omari-income-statement-' + year + '.csv';
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
  } catch (err) { console.error(err); ldpToast('Unable to export — check your connection'); }
}

// ── Render: Documents ────────────────────────────────────────
var LDP_DOC_ICONS = { lease: '📄', id: '🪪', receipt: '🧾', compliance: '📋', other: '📁' };
function ldpFileSize(bytes) {
  if (!bytes) return '';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}
function ldpRenderDocs() {
  var el = document.getElementById('ldp-docs-list'); if (!el) return;
  var body = !LDP_DOCS.length
    ? '<div style="text-align:center;padding:40px;color:#8B8880;font-size:13px;">No documents uploaded yet.</div>'
    : LDP_DOCS.map(function(d) {
        var when = d.created_at ? new Date(d.created_at).toLocaleDateString('en-KE', { year: 'numeric', month: 'short', day: 'numeric' }) : '';
        return '<div class="ldp-doc-item">'
          +'<div class="ldp-doc-icon">'+(LDP_DOC_ICONS[d.category] || '📁')+'</div>'
          +'<div style="flex:1;cursor:pointer;" onclick="ldpDownloadDocument('+d.id+',\''+d.filename.replace(/'/g,"\\'")+'\')"><div class="ldp-doc-name">'+d.filename+'</div><div class="ldp-doc-meta">'+d.category+' · '+when+' · '+ldpFileSize(d.file_size)+'</div></div>'
          +'<div class="ldp-doc-dl" onclick="ldpDownloadDocument('+d.id+',\''+d.filename.replace(/'/g,"\\'")+'\')">↓ Download</div>'
          +'<button class="ldp-wa-btn" style="margin-left:8px;" onclick="ldpDeleteDocument('+d.id+')">✕</button>'
        +'</div>';
      }).join('');
  el.innerHTML = '<div class="ldp-card-hdr"><div class="ldp-card-title">All Documents</div>'
    +'<span class="ldp-card-act" onclick="document.getElementById(\'ldp-doc-file-input\').click()">＋ Upload</span></div>'
    +'<div class="ldp-card-body" style="padding-top:6px;padding-bottom:6px;">'+body+'</div>';
}

async function ldpDownloadDocument(id, filename) {
  try {
    const res = await fetch('/api/landlord/documents/'+id+'/file', { headers: crmAuthHeaders() });
    if (!res.ok) { ldpToast('Unable to download document'); return; }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
  } catch (err) { console.error(err); ldpToast('Unable to download — check your connection'); }
}

async function ldpUploadDocumentFile(file) {
  if (!file) return;
  const body = new FormData();
  body.append('file', file);
  body.append('category', 'other');
  try {
    const token = localStorage.getItem('omari_token');
    const res = await fetch('/api/landlord/documents', {
      method: 'POST',
      headers: token ? { Authorization: 'Bearer ' + token } : {},
      body,
    });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Upload failed'); return; }
    ldpToast('Document uploaded ✓');
    const docsRes = await fetch('/api/landlord/documents', { headers: crmAuthHeaders() });
    if (docsRes.ok) LDP_DOCS = await docsRes.json();
    ldpRenderDocs();
  } catch (err) { console.error(err); ldpToast('Unable to upload — check your connection'); }
}

// ── Listing ownership verification upload ─────────────────────
// The shared hidden file input isn't tied to a listing by itself, so the
// button that opens it records which listing this upload is for first.
var LDP_VERIFY_TARGET_LISTING_ID = null;
function ldpStartVerificationUpload(listingId) {
  LDP_VERIFY_TARGET_LISTING_ID = listingId;
  var input = document.getElementById('ldp-verify-file-input');
  if (input) input.click();
}

async function ldpUploadVerificationFile(file) {
  if (!file || !LDP_VERIFY_TARGET_LISTING_ID) return;
  var listingId = LDP_VERIFY_TARGET_LISTING_ID;
  const body = new FormData();
  body.append('document', file);
  body.append('document_type', 'title_deed');
  try {
    const token = localStorage.getItem('omari_token');
    const res = await fetch('/api/listings/'+listingId+'/verification', {
      method: 'POST',
      headers: token ? { Authorization: 'Bearer ' + token } : {},
      body,
    });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Upload failed'); return; }
    ldpToast('Verification document submitted ✓');
    await ldpLoadAll(true);
    ldpRenderProperties();
  } catch (err) { console.error(err); ldpToast('Unable to upload — check your connection'); }
}

async function ldpDeleteDocument(id) {
  try {
    const res = await fetch('/api/landlord/documents/'+id, { method: 'DELETE', headers: crmAuthHeaders() });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Delete failed'); return; }
    LDP_DOCS = LDP_DOCS.filter(function(d) { return d.id !== id; });
    ldpRenderDocs();
    ldpToast('Document deleted');
  } catch (err) { console.error(err); ldpToast('Unable to delete — check your connection'); }
}

// ── Render: Properties full view ─────────────────────────────
function ldpRenderProperties() {
  var el = document.getElementById('ldp-props-full'); if (!el) return;
  var list = LDP_SEARCH_FILTER ? LDP_PROPERTIES.filter(ldpPropertyMatchesFilter) : LDP_PROPERTIES;
  if (!LDP_PROPERTIES.length) {
    el.innerHTML = '<div style="text-align:center;padding:40px;color:#8B8880;font-size:13px;">No properties listed yet. Use "Add Property" to list your first one.</div>';
    return;
  }
  if (!list.length) {
    el.innerHTML = '<div style="text-align:center;padding:40px;color:#8B8880;font-size:13px;">No properties match "'+LDP_SEARCH_FILTER+'".</div>';
    return;
  }
  el.innerHTML = '<div style="overflow-x:auto;"><table class="ldp-table"><thead><tr>'
    +'<th>Property</th><th>Occupancy</th><th>Price</th><th>Status</th><th>Actions</th>'
  +'</tr></thead><tbody>'
  + list.map(function(p) {
      var occupied = LDP_TENANTS.some(function(t) { return t.listing_id === p.id && t.status === 'active'; });
      var st = p.status === 'live' ? 'Active' : p.status === 'pending' ? 'Pending Review' : p.status;
      var tier = p.verification_tier;
      var verifyCell = tier === 'verified'
        ? '<span class="ldp-pill high"><span class="ldp-dot2"></span>Verified</span>'
        : tier === 'pending'
        ? '<span class="ldp-pill mid"><span class="ldp-dot2"></span>Pending Review</span>'
        : tier === 'rejected'
        ? '<span class="ldp-pill low"><span class="ldp-dot2"></span>Rejected</span> <span class="ldp-card-act" onclick="ldpStartVerificationUpload('+p.id+')">Resubmit</span>'
        : '<span class="ldp-card-act" onclick="ldpStartVerificationUpload('+p.id+')">Submit for Verification</span>';
      return '<tr>'
        +'<td><div class="ldp-prop-name">'+p.title+'</div><div class="ldp-prop-loc">📍 '+(p.area || p.town)+', '+p.county+'</div></td>'
        +'<td><span class="ldp-pill '+(occupied ? 'high' : 'low')+'"><span class="ldp-dot2"></span>'+(occupied ? 'Occupied' : 'Vacant')+'</span></td>'
        +'<td>KES '+Number(p.price).toLocaleString()+'</td>'
        +'<td><span class="ldp-pill '+(p.status==='live'?'high':'mid')+'">'+st+'</span></td>'
        +'<td>'+verifyCell+' <span class="ldp-card-act" onclick="openShareModal('+p.id+')">📢 Share</span></td>'
      +'</tr>';
    }).join('')
  +'</tbody></table></div>';
}

// ── Render: Message threads ───────────────────────────────────
// /api/messages is generic (sender/recipient ids, no names) -- group into
// threads by counterpart id client-side, same approach as the buyer-facing
// messages page.
function ldpThreads() {
  var myId = window.currentUser && window.currentUser.id;
  var byContact = {};
  LDP_MESSAGES.forEach(function(m) {
    var contactId = m.sender_id === myId ? m.recipient_id : m.sender_id;
    if (!byContact[contactId]) byContact[contactId] = [];
    byContact[contactId].push(m);
  });
  return Object.keys(byContact).map(function(cid) {
    var msgs = byContact[cid].sort(function(a, b) { return new Date(a.created_at) - new Date(b.created_at); });
    var last = msgs[msgs.length - 1];
    var unread = msgs.some(function(m) { return !m.read && m.recipient_id === myId; });
    return { contactId: Number(cid), msgs: msgs, last: last, unread: unread };
  }).sort(function(a, b) { return new Date(b.last.created_at) - new Date(a.last.created_at); });
}
function ldpRenderMsgThreads() {
  var el = document.getElementById('ldp-msg-threads'); if (!el) return;
  var threads = ldpThreads();
  if (!threads.length) {
    el.innerHTML = '<div style="padding:24px;text-align:center;color:#8B8880;font-size:13px;">No messages yet.</div>';
    return;
  }
  el.innerHTML = threads.map(function(t) {
    var time = new Date(t.last.created_at).toLocaleDateString('en-KE', { month: 'short', day: 'numeric' });
    var active = t.contactId === _ldpActiveMsgThread;
    return '<div onclick="ldpOpenThread('+t.contactId+')" style="padding:12px 14px;border-bottom:1px solid var(--bdr);cursor:pointer;display:flex;gap:9px;align-items:center;background:'+(active?'var(--sur2)':'var(--sur)')+';">'
      +'<div style="width:34px;height:34px;border-radius:50%;background:#C8A84B;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:12px;color:#0F0E0A;flex-shrink:0;">#'+t.contactId+'</div>'
      +'<div style="flex:1;min-width:0;">'
        +'<div style="display:flex;justify-content:space-between;margin-bottom:2px;">'
          +'<span style="font-size:12.5px;font-weight:'+(t.unread?'600':'400')+';color:var(--dark);">Contact #'+t.contactId+'</span>'
          +(t.unread?'<span style="width:7px;height:7px;border-radius:50%;background:var(--gold);flex-shrink:0;margin-top:5px;"></span>':'<span style="font-size:10px;color:var(--stone);">'+time+'</span>')
        +'</div>'
        +'<div style="font-size:11.5px;color:var(--stone);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">'+escapeHtml(t.last.body)+'</div>'
      +'</div>'
    +'</div>';
  }).join('');
  // Only auto-select on the very first render -- ldpOpenThread() itself
  // calls back into this function to refresh the list's read/unread state,
  // and this call unconditionally re-opening a thread every time created an
  // infinite mutual-recursion loop (ldpOpenThread -> ldpRenderMsgThreads ->
  // ldpOpenThread -> ...) that crashed the tab the moment any thread was
  // opened -- a real, pre-existing bug this specific test finally surfaced.
  if (!_ldpActiveMsgThread) ldpOpenThread(threads[0].contactId, false);
}

// Below 700px (see main.css), the thread list and the active conversation
// take turns filling the whole width -- same fix as the main My Messages
// page. userInitiated defaults true (a real tap on a thread) so the
// unmodified onclick="ldpOpenThread(id)" calls above still switch to the
// conversation view; the initial auto-load call above passes false so a
// mobile visitor lands on the thread list first, not straight into a chat.
function ldpCloseMobileThread(){
  var grid = document.getElementById('ldp-msg-grid');
  if (grid) grid.classList.remove('conversation-active');
}

function ldpOpenThread(contactId, userInitiated) {
  _ldpActiveMsgThread = contactId;
  var myId = window.currentUser && window.currentUser.id;
  var thread = ldpThreads().find(function(t) { return t.contactId === contactId; });
  var body = document.getElementById('ldp-msg-body'); if (!body || !thread) return;
  if (userInitiated !== false) {
    var grid = document.getElementById('ldp-msg-grid');
    if (grid) grid.classList.add('conversation-active');
  }
  body.style.alignItems = 'flex-start';
  body.style.padding = '16px';
  body.innerHTML = thread.msgs.map(function(m) {
    var isMe = m.sender_id === myId;
    var time = new Date(m.created_at).toLocaleString('en-KE', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    return '<div style="display:flex;'+(isMe?'justify-content:flex-end':'justify-content:flex-start')+';margin-bottom:10px;">'
      +'<div style="max-width:75%;background:'+(isMe?'rgba(212,175,55,.14)':'#252420')+';border-radius:10px;padding:10px 13px;font-size:12.5px;line-height:1.55;color:'+(isMe?'var(--gold)':'#E8E5DF')+';">'
        +'<div>'+escapeHtml(m.body)+'</div>'
        +'<div style="font-size:10px;color:#8B8880;margin-top:4px;text-align:'+(isMe?'right':'left')+';">'+time+'</div>'
      +'</div>'
    +'</div>';
  }).join('');
  body.scrollTop = body.scrollHeight;

  // Mark unread messages from this contact as read
  thread.msgs.filter(function(m) { return !m.read && m.recipient_id === myId; }).forEach(function(m) {
    fetch('/api/messages/'+m.id+'/read', { method: 'PATCH', headers: crmAuthHeaders() }).catch(function() {});
    m.read = true;
  });
  ldpRenderMsgThreads();
}

async function ldpSendMsg() {
  var inp = document.getElementById('ldp-msg-input'); if (!inp || !inp.value.trim()) return;
  var text = inp.value.trim();
  if (!_ldpActiveMsgThread) return;
  try {
    const res = await fetch('/api/messages', {
      method: 'POST', headers: crmAuthHeaders(),
      body: JSON.stringify({ recipient_id: _ldpActiveMsgThread, body: text }),
    });
    const data = await res.json();
    if (!res.ok) { ldpToast(data.error || 'Failed to send'); return; }
    inp.value = '';
    LDP_MESSAGES.push({
      id: data.id, sender_id: window.currentUser.id, recipient_id: _ldpActiveMsgThread,
      body: text, read: true, created_at: new Date().toISOString(),
    });
    ldpOpenThread(_ldpActiveMsgThread);
  } catch (err) { console.error(err); ldpToast('Unable to send — check your connection'); }
}

function openDashboardForUser(){
  if(window.currentUser && window.currentUser.role){
    if(window.currentUser.role==='landlord') return SP('landlord-dashboard');
    if(window.currentUser.role==='agent') return SP('agent-dashboard');
    if(window.currentUser.role==='provider') return SP('provider-dashboard');
    if(window.currentUser.role==='admin') return SP('admin-dashboard');
    return SP('user-dashboard');
  }
  return SP('account');
}

function getDashboardLabel(){
  var role = window.currentUser && window.currentUser.role;
  if(role==='agent')    return 'Agent Dashboard';
  if(role==='provider') return 'Provider Dashboard';
  if(role==='landlord') return 'Landlord Dashboard';
  return 'Buyer Dashboard';
}

function updateDashboardLabels(){
  var label = getDashboardLabel();
  var pl = document.querySelector('.mnl[data-ldp-account]');
  if(pl) pl.innerHTML = '\u{1F3E2} ' + label;
  var ll = document.querySelector('#mm [data-ldp]');
  if(ll) ll.innerHTML = '\u{1F3E2} ' + label;
  var cn = document.querySelector('[data-ldp-cat] .cn');
  if(cn) cn.textContent = label;
  var bt = document.querySelector('.db-title');
  if(bt) bt.textContent = label;
}
window.updateDashboardLabels = updateDashboardLabels;
window.getDashboardLabel = getDashboardLabel;
// wishlist/recentlyViewed are reassigned (not just mutated) elsewhere in this
// module, so a one-time window.wishlist=wishlist snapshot would go stale --
// expose live getters instead.
window.getWishlistSize = function() { return wishlist.size; };
window.getRecentlyViewedCount = function() { return recentlyViewed.length; };
window.getSavedListingsCount = function() { return SAVED_LISTING_IDS.size + wishlist.size; };

// ── Wire portal into OMARI navigation ────────────────────────
(function(){
  // 1. Add "Dashboard" to the agent dashboard page
  var agentDash = document.getElementById('agent-dashboard');
  if (agentDash) {
    var banner = document.createElement('div');
    banner.style.cssText = 'background:linear-gradient(135deg,#1A1917,#252420);border:1px solid rgba(212,175,55,.25);border-radius:var(--rl);padding:22px 26px;margin-bottom:28px;display:flex;align-items:center;gap:20px;';
    banner.innerHTML = '<div style="font-size:32px;">🏢</div>'
      +'<div style="flex:1;">'
        +'<div class="db-title" style="font-family:\'Playfair Display\',serif;font-size:18px;font-weight:700;color:#FAFAF8;margin-bottom:4px;">'+getDashboardLabel()+'</div>'
        +'<div style="font-size:13px;color:#8B8880;line-height:1.6;">Open the dashboard appropriate to your current account type and continue where you left off.</div>'
      +'</div>'
      +'<button onclick="openDashboardForUser()" style="background:var(--gold);color:#0F0E0A;border:none;border-radius:8px;padding:11px 22px;font-size:13.5px;font-weight:700;font-family:\'DM Sans\',sans-serif;cursor:pointer;white-space:nowrap;">Open Dashboard →</button>';
    var firstChild = agentDash.querySelector('.sec > div');
    if (firstChild) agentDash.querySelector('.sec').insertBefore(banner, firstChild);
  }

  // 2. Add portal button to account page sidebar
  var accSidebar = document.querySelector('#account .mnl');
  if (accSidebar && accSidebar.parentElement) {
    var portalLink = document.createElement('div');
    portalLink.className = 'mnl';
    portalLink.style.cssText = 'border-bottom:0.5px solid var(--bdr);padding:11px 16px;background:rgba(212,175,55,.06);color:var(--gm);font-weight:600;';
    portalLink.innerHTML = '🏢 Dashboard';
    portalLink.onclick = openDashboardForUser;
    accSidebar.parentElement.insertBefore(portalLink, accSidebar.parentElement.firstChild);
  }

  // 3. Add to mobile menu
  var mm = document.getElementById('mm');
  if (mm && !mm.querySelector('[data-ldp]')) {
    var ldpLink = document.createElement('div');
    ldpLink.className = 'mnl';
    ldpLink.setAttribute('data-ldp','1');
    ldpLink.innerHTML = '🏢 ' + getDashboardLabel();
    ldpLink.onclick = function(){ openDashboardForUser(); mm.classList.remove('op'); };
    mm.insertBefore(ldpLink, mm.children[1]);
  }

  // 4. Add to home page category grid
  var cg = document.querySelector('#home .cg');
  if (cg && !cg.querySelector('[data-ldp-cat]')) {
    var catCard = document.createElement('div');
    catCard.className = 'cc';
    catCard.setAttribute('data-ldp-cat','1');
    catCard.innerHTML = '<div class="ci">🏢</div><div class="cn">'+getDashboardLabel()+'</div><div class="cct">Open your dashboard</div>';
    catCard.onclick = openDashboardForUser;
    cg.appendChild(catCard);
  }
})();

// ══════════════════════════════════════════════════════════════
// UTILITY FUNCTIONS — required by 80+ onclick handlers in HTML
// ══════════════════════════════════════════════════════════════

// Toast notification (called 80+ times across the app)
function T(msg){
  var t=document.getElementById('toast');
  if(!t){
    t=document.createElement('div');
    t.id='toast';
    t.className='toast';
    document.body.appendChild(t);
  }
  t.textContent=msg;
  t.classList.add('show');
  clearTimeout(t._tid);
  t._tid=setTimeout(function(){t.classList.remove('show');},3200);
}

// Filter chip toggle (called 47+ times on every filter bar)
// Chips on #prop-filters mix location names in with property-type/status
// labels; only the ones that are real county names can be honestly wired to
// the real county= filter today -- the rest stay visual-only rather than
// pretend to filter something the backend doesn't support yet.
var PROP_FILTER_COUNTIES = ['Nairobi','Mombasa','Kisumu'];

function setF(el){
  var bar=el.closest('.fb');
  if(!bar) return;
  bar.querySelectorAll('.fc').forEach(function(c){c.classList.remove('on');});
  el.classList.add('on');
  if(bar.id==='prop-filters'){
    var label = el.textContent.trim();
    var mode = document.getElementById('tg-buy').classList.contains('on') ? 'buy' : 'rent';
    PROPERTY_COUNTY_FILTER = PROP_FILTER_COUNTIES.indexOf(label)!==-1 ? label : null;
    var path = '/for-'+(mode==='buy'?'sale':'rent')+(PROPERTY_COUNTY_FILTER?'/'+slugifyCounty(PROPERTY_COUNTY_FILTER):'');
    if(window.location.pathname!==path) window.history.pushState({id:'properties',mode:mode,county:PROPERTY_COUNTY_FILTER}, '', path);
    updatePageMeta('properties', {mode:mode, county:PROPERTY_COUNTY_FILTER});
    loadRealProperties(mode, PROPERTY_COUNTY_FILTER);
  }
}

// ── Browse by county directory (all 47 Kenya counties) ─────────────────────
const COUNTY_DIRECTORY = [
  { county:'Baringo', towns:['Kabarnet','Eldama Ravine'] },
  { county:'Bomet', towns:['Bomet Town','Sotik'] },
  { county:'Bungoma', towns:['Bungoma Town','Webuye'] },
  { county:'Busia', towns:['Busia Town','Malaba'] },
  { county:'Elgeyo-Marakwet', towns:['Iten','Kapsowar'] },
  { county:'Embu', towns:['Embu Town','Runyenjes'] },
  { county:'Garissa', towns:['Garissa Town','Dadaab'] },
  { county:'Homa Bay', towns:['Homa Bay Town','Mbita'] },
  { county:'Isiolo', towns:['Isiolo Town'] },
  { county:'Kajiado', towns:['Kitengela','Ongata Rongai','Ngong','Kajiado Town'] },
  { county:'Kakamega', towns:['Kakamega Town','Mumias'] },
  { county:'Kericho', towns:['Kericho Town','Litein'] },
  { county:'Kiambu', towns:['Thika','Ruiru','Kikuyu','Juja','Kiambu Town','Limuru'] },
  { county:'Kilifi', towns:['Kilifi Town','Malindi','Watamu','Mtwapa'] },
  { county:'Kirinyaga', towns:['Kerugoya','Kutus','Sagana'] },
  { county:'Kisii', towns:['Kisii Town','Ogembo'] },
  { county:'Kisumu', towns:['Kisumu Town','Ahero','Maseno'] },
  { county:'Kitui', towns:['Kitui Town','Mwingi'] },
  { county:'Kwale', towns:['Ukunda','Diani','Msambweni'] },
  { county:'Laikipia', towns:['Nanyuki','Rumuruti','Nyahururu'] },
  { county:'Lamu', towns:['Lamu Town','Mpeketoni','Witu'] },
  { county:'Machakos', towns:['Machakos Town','Athi River','Syokimau'] },
  { county:'Makueni', towns:['Wote','Emali'] },
  { county:'Mandera', towns:['Mandera Town'] },
  { county:'Marsabit', towns:['Marsabit Town','Moyale'] },
  { county:'Meru', towns:['Meru Town','Nkubu','Maua'] },
  { county:'Migori', towns:['Migori Town','Awendo','Rongo'] },
  { county:'Mombasa', towns:['Mombasa Island','Nyali','Bamburi','Likoni'] },
  { county:"Murang'a", towns:["Murang'a Town",'Kenol','Kangema'] },
  { county:'Nairobi', towns:['Westlands','Karen','Kilimani','Kileleshwa','Lang\'ata','Embakasi'] },
  { county:'Nakuru', towns:['Nakuru Town','Naivasha','Molo','Gilgil'] },
  { county:'Nandi', towns:['Kapsabet'] },
  { county:'Narok', towns:['Narok Town','Kilgoris'] },
  { county:'Nyamira', towns:['Nyamira Town','Keroka'] },
  { county:'Nyandarua', towns:['Ol Kalou'] },
  { county:'Nyeri', towns:['Nyeri Town','Karatina','Othaya'] },
  { county:'Samburu', towns:['Maralal'] },
  { county:'Siaya', towns:['Siaya Town','Bondo','Ugunja'] },
  { county:'Taita-Taveta', towns:['Voi','Taveta','Wundanyi'] },
  { county:'Tana River', towns:['Hola','Garsen'] },
  { county:'Tharaka-Nithi', towns:['Chuka','Marimanti'] },
  { county:'Trans-Nzoia', towns:['Kitale'] },
  { county:'Turkana', towns:['Lodwar'] },
  { county:'Uasin Gishu', towns:['Eldoret'] },
  { county:'Vihiga', towns:['Mbale','Vihiga Town'] },
  { county:'Wajir', towns:['Wajir Town'] },
  { county:'West Pokot', towns:['Kapenguria'] },
];

// Resolves a click from the county directory (a county heading or one of its
// towns) to the county that actually filters listings -- the backend filters
// by county, not town, so a town click browses its parent county's listings.
function browseLocation(name){
  var isCounty = COUNTY_DIRECTORY.some(function(c){ return c.county === name; });
  var county = name;
  if(!isCounty){
    var parent = COUNTY_DIRECTORY.find(function(c){ return c.towns.indexOf(name) !== -1; });
    county = parent ? parent.county : null;
  }
  PROPERTY_COUNTY_FILTER = county;
  SP('properties'); setTgl('buy');
  T(county ? 'Showing properties in '+(isCounty ? county : name+', '+county) : 'Showing all properties — couldn\'t match "'+name+'" to a county');
}

function toggleCountyDirectory(){
  var panel = document.getElementById('county-panel');
  var toggle = document.getElementById('county-toggle-el');
  var arrow = document.getElementById('county-arrow');
  if(!panel) return;
  var open = panel.style.display !== 'none';
  panel.style.display = open ? 'none' : 'block';
  if(toggle) toggle.classList.toggle('open', !open);
  if(arrow) arrow.textContent = open ? '⌄' : '⌃';
  if(!open && !panel.dataset.rendered){
    panel.dataset.rendered = '1';
    panel.innerHTML = COUNTY_DIRECTORY.map(function(c){
      return '<div class="cpcol">'
        + '<div class="cpcounty" onclick="browseLocation(\''+c.county.replace(/'/g,"\\'")+'\')">'+c.county+'</div>'
        + c.towns.map(function(t){ return '<div class="cptown" onclick="browseLocation(\''+t.replace(/'/g,"\\'")+'\')">'+t+'</div>'; }).join('')
        + '</div>';
    }).join('');
  }
}
window.browseLocation=browseLocation;
window.toggleCountyDirectory=toggleCountyDirectory;

// Hero search tabs (Buy / Rent / Stays / Land)
let HERO_MODE = 'buy';
function heroSetMode(el, mode){
  HERO_MODE = mode;
  document.querySelectorAll('.hstab').forEach(function(t){ t.classList.remove('on'); });
  if(el) el.classList.add('on');
}

// Hero search bar submit
function doSearch(){
  var q=(document.getElementById('hs')||{}).value||'';
  if(HERO_MODE==='stays'){ SP('stays'); }
  else if(HERO_MODE==='land'){ SP('land'); }
  else { SP('properties'); setTgl(HERO_MODE); }
  if(q.trim()) T('Showing results for "'+q.trim()+'"');
}

// Advanced filters panel toggle
function toggleAdv(){
  var w=document.getElementById('adv-wrap');
  if(w) w.style.display=(w.style.display==='none'||w.style.display==='')?'block':'none';
}

// Apply advanced filters
function applyAdv(){
  var mode = document.getElementById('tg-buy').classList.contains('on') ? 'buy' : 'rent';
  var loc = (document.getElementById('adv-loc')||{}).value;
  if(loc) PROPERTY_COUNTY_FILTER = loc;
  var minp = (document.getElementById('adv-minp')||{}).value;
  var maxp = (document.getElementById('adv-maxp')||{}).value;
  var bedsSel = (document.getElementById('adv-beds')||{}).value;
  var beds = (bedsSel && bedsSel!=='Any') ? bedsSel.replace('+','') : null;
  var path = '/for-'+(mode==='buy'?'sale':'rent')+(PROPERTY_COUNTY_FILTER?'/'+slugifyCounty(PROPERTY_COUNTY_FILTER):'');
  if(window.location.pathname!==path) window.history.pushState({id:'properties',mode:mode,county:PROPERTY_COUNTY_FILTER}, '', path);
  updatePageMeta('properties', {mode:mode, county:PROPERTY_COUNTY_FILTER});
  T('Filters applied ✓');
  var w=document.getElementById('adv-wrap');
  if(w) w.style.display='none';
  loadRealProperties(mode, PROPERTY_COUNTY_FILTER, {min_price:minp, max_price:maxp, beds:beds});
}

// Clear advanced filters
function clearAdv(){
  ['adv-minp','adv-maxp','adv-avail'].forEach(function(id){
    var e=document.getElementById(id);if(e)e.value='';
  });
  ['adv-type','adv-beds','adv-loc','adv-src','adv-am','adv-near'].forEach(function(id){
    var e=document.getElementById(id);if(e)e.selectedIndex=0;
  });
  T('Filters cleared');
  PROPERTY_COUNTY_FILTER = null;
  var mode = document.getElementById('tg-buy').classList.contains('on') ? 'buy' : 'rent';
  var path = '/for-'+(mode==='buy'?'sale':'rent');
  if(window.location.pathname!==path) window.history.pushState({id:'properties',mode:mode,county:null}, '', path);
  updatePageMeta('properties', {mode:mode, county:null});
  loadRealProperties(mode, null);
}

var ALERT_TX_MAP = {'Buy':'buy','Rent':'rent','BnB & Stay':'stay','Land':'land'};
var ALERT_TX_LABELS = {'buy':'Buy','rent':'Rent','stay':'BnB & Stay','land':'Land'};
var ALERT_NOTIFY_LABELS = {email:'Email', sms:'SMS', whatsapp:'WhatsApp', push:'Push'};

function alertDescription(row){
  var tx = ALERT_TX_LABELS[row.transaction_type] || row.transaction_type || 'Any';
  var priceRange;
  if(row.min_price && row.max_price) priceRange = 'KES '+Number(row.min_price).toLocaleString()+'–'+Number(row.max_price).toLocaleString();
  else if(row.min_price) priceRange = 'KES '+Number(row.min_price).toLocaleString()+'+';
  else if(row.max_price) priceRange = 'Under KES '+Number(row.max_price).toLocaleString();
  else priceRange = 'Any price';
  var beds = row.min_bedrooms ? row.min_bedrooms+'+ beds' : 'Any beds';
  var notify;
  try{ notify = (Array.isArray(row.notify_via) ? row.notify_via : JSON.parse(row.notify_via||'["email"]')).map(function(n){return ALERT_NOTIFY_LABELS[n]||n;}).join(' + '); }
  catch(e){ notify = 'Email'; }
  return tx+' · '+priceRange+' · '+beds+' · '+notify;
}

function alertIcon(row){
  if((row.property_type||'').indexOf('Land')!==-1 || row.transaction_type==='land') return '📐';
  if(row.transaction_type==='rent') return '🔑';
  return '🏠';
}

async function renderAlerts(){
  var list = document.getElementById('al-list');
  var countEl = document.getElementById('al-count');
  if(!list) return;
  var token = localStorage.getItem('omari_token');
  if(!token){
    list.innerHTML = '<div style="background:var(--sur2);border-radius:var(--r);padding:16px;border:1px solid var(--bdr);font-size:13px;color:var(--stone);">Sign in to view your alerts.</div>';
    if(countEl) countEl.textContent = '0';
    return;
  }
  var rows = [];
  try{
    var res = await fetch('/api/alerts', {headers:{Authorization:'Bearer '+token}});
    if(res.ok) rows = await res.json();
  } catch(err){ console.error('Failed to load alerts:', err); }
  if(countEl) countEl.textContent = String(rows.length);
  if(rows.length===0){
    list.innerHTML = '<div style="background:var(--sur2);border-radius:var(--r);padding:16px;border:1px solid var(--bdr);font-size:13px;color:var(--stone);">You don\'t have any alerts yet — create one on the left to get notified the moment a matching property is listed.</div>';
    return;
  }
  list.innerHTML = rows.map(function(row){
    return '<div class="alert-card">'
      +'<div class="alert-ic">'+alertIcon(row)+'</div>'
      +'<div class="alert-body">'
        +'<div class="alert-nm">'+row.name+(row.paused?' (Paused)':'')+'</div>'
        +'<div class="alert-desc">'+alertDescription(row)+'</div>'
      +'</div>'
      +'<div class="alert-act">'
        +'<button class="btn bg" style="font-size:11px;padding:5px 9px;" onclick="pauseAlert('+row.id+')">'+(row.paused?'Resume':'Pause')+'</button>'
        +'<button class="btn bda" style="font-size:11px;padding:5px 9px;" onclick="deleteAlert('+row.id+')">✕</button>'
      +'</div>'
    +'</div>';
  }).join('');
}
window.renderAlerts = renderAlerts;

async function pauseAlert(id){
  try{
    var res = await fetch('/api/alerts/'+id+'/pause', {method:'PATCH', headers:{Authorization:'Bearer '+localStorage.getItem('omari_token')}});
    var data = await res.json();
    if(!res.ok){ T(data.error||'Unable to update alert'); return; }
    T(data.paused ? 'Alert paused' : 'Alert resumed ✓');
    renderAlerts();
  } catch(err){ T('Unable to update alert — check your connection'); }
}
window.pauseAlert = pauseAlert;

async function deleteAlert(id){
  try{
    var res = await fetch('/api/alerts/'+id, {method:'DELETE', headers:{Authorization:'Bearer '+localStorage.getItem('omari_token')}});
    if(!res.ok) throw new Error('delete failed');
    T('Alert deleted');
    renderAlerts();
  } catch(err){ T('Unable to delete alert — check your connection'); }
}
window.deleteAlert = deleteAlert;

async function saveAlert(){
  if(!window.currentUser){ T('Please sign in to create an alert'); SP('signin'); return; }
  var nm=(document.getElementById('al-name')||{}).value||'';
  nm=nm.trim()||'My Alert';
  var typeVal=(document.getElementById('al-type')||{}).value;
  var propertyType = typeVal==='Any Type' ? null : typeVal;
  var txVal=(document.getElementById('al-tx')||{}).value;
  var transactionType = ALERT_TX_MAP[txVal] || 'buy';
  var minPrice = parseFloat((document.getElementById('al-minp')||{}).value) || null;
  var maxPrice = parseFloat((document.getElementById('al-maxp')||{}).value) || null;
  var bedsVal=(document.getElementById('al-beds')||{}).value;
  var minBedrooms = (!bedsVal||bedsVal==='Any') ? null : parseInt(bedsVal,10) || null;
  var locVal=(document.getElementById('al-loc')||{}).value;
  var location = locVal==='All Kenya' ? null : locVal;
  // SMS/WhatsApp were never actually wired to real delivery, so the alert is
  // always saved as email-only rather than showing channel choices that
  // don't do anything (see notifyMatchingAlerts in server/routes/admin/listings.js).
  // Push is real now too (see togglePushNotifications() below), but it's an
  // account-level browser subscription, not a per-alert choice, so it isn't
  // one of the values stored here.
  var notifyVia = ['email'];

  var btn = document.getElementById('al-save-btn');
  if(btn){ btn.disabled = true; btn.textContent = 'Saving…'; }
  try{
    var res = await fetch('/api/alerts', {
      method:'POST', headers:{'Content-Type':'application/json', Authorization:'Bearer '+localStorage.getItem('omari_token')},
      body: JSON.stringify({ name:nm, transaction_type:transactionType, property_type:propertyType, min_price:minPrice, max_price:maxPrice, min_bedrooms:minBedrooms, location:location, notify_via:notifyVia }),
    });
    var data = await res.json();
    if(!res.ok){ T(data.error || 'Unable to create alert'); return; }
    T('Alert "'+nm+'" saved ✓');
    var nameEl = document.getElementById('al-name'); if(nameEl) nameEl.value='';
    var typeEl = document.getElementById('al-type'); if(typeEl) typeEl.selectedIndex=0;
    var txEl = document.getElementById('al-tx'); if(txEl) txEl.selectedIndex=0;
    var minpEl = document.getElementById('al-minp'); if(minpEl) minpEl.value='';
    var maxpEl = document.getElementById('al-maxp'); if(maxpEl) maxpEl.value='';
    var bedsEl = document.getElementById('al-beds'); if(bedsEl) bedsEl.selectedIndex=0;
    var locEl = document.getElementById('al-loc'); if(locEl) locEl.selectedIndex=0;
    renderAlerts();
  } catch(err){ console.error('Failed to create alert:', err); T('Unable to create alert — check your connection'); }
  finally{ if(btn){ btn.disabled = false; btn.textContent = '🔔 Save Alert'; } }
}

// ── Real browser push notifications ─────────────────────────────────────
// One account-level subscription (not per-alert, not per-notification-type)
// covers every event server/notify.js already creates an in-app
// notification for -- alert matches, messages, bookings, and the rest.
// Every page with a push control shares these same functions/element
// classes (currently the Account page and the Alerts page), so enabling it
// from either place updates both.

// The Push API needs the VAPID public key as a raw Uint8Array, not the
// base64url string the server hands back -- this is the standard, widely-
// used conversion for it (base64url alphabet: '-'/'_' instead of '+'/'/').
function urlBase64ToUint8Array(base64String) {
  var padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  var base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  var rawData = atob(base64);
  var outputArray = new Uint8Array(rawData.length);
  for (var i = 0; i < rawData.length; i++) outputArray[i] = rawData.charCodeAt(i);
  return outputArray;
}

async function refreshPushUI() {
  var texts = document.querySelectorAll('.push-status-text');
  var btns = document.querySelectorAll('.push-toggle-btn');
  if (!texts.length && !btns.length) return;

  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    texts.forEach(function(el){ el.textContent = '🔕 Push notifications aren\'t supported in this browser'; });
    btns.forEach(function(el){ el.style.display = 'none'; });
    return;
  }
  try {
    var reg = await navigator.serviceWorker.getRegistration('/sw.js');
    var sub = reg ? await reg.pushManager.getSubscription() : null;
    var enabled = !!sub;
    texts.forEach(function(el){ el.textContent = enabled ? '🔔 Push notifications are on' : '🔕 Push notifications are off'; });
    btns.forEach(function(el){ el.textContent = enabled ? 'Disable' : 'Enable'; el.disabled = false; });
  } catch (err) {
    console.error('Failed to read push subscription state:', err);
  }
}

async function togglePushNotifications() {
  if (!window.currentUser) { T('Please sign in to enable push notifications'); SP('signin'); return; }
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    T('Push notifications aren\'t supported in this browser');
    return;
  }
  var btns = document.querySelectorAll('.push-toggle-btn');
  btns.forEach(function(el){ el.disabled = true; });

  try {
    var reg = await navigator.serviceWorker.register('/sw.js');
    var existing = await reg.pushManager.getSubscription();

    if (existing) {
      await fetch('/api/push/unsubscribe', {
        method: 'POST', headers: {'Content-Type':'application/json', Authorization:'Bearer '+localStorage.getItem('omari_token')},
        body: JSON.stringify({ endpoint: existing.endpoint }),
      });
      await existing.unsubscribe();
      T('Push notifications disabled');
    } else {
      var permission = await Notification.requestPermission();
      if (permission !== 'granted') { T('Notification permission was not granted'); return; }

      var keyRes = await fetch('/api/push/vapid-public-key');
      var keyData = await keyRes.json();
      if (!keyRes.ok || !keyData.publicKey) { T(keyData.error || 'Push notifications are not available right now'); return; }

      var sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(keyData.publicKey),
      });
      var subJson = sub.toJSON();
      var res = await fetch('/api/push/subscribe', {
        method: 'POST', headers: {'Content-Type':'application/json', Authorization:'Bearer '+localStorage.getItem('omari_token')},
        body: JSON.stringify({ endpoint: subJson.endpoint, keys: subJson.keys }),
      });
      if (!res.ok) { var data = await res.json(); T(data.error || 'Unable to enable push notifications'); await sub.unsubscribe(); return; }
      T('Push notifications enabled ✓');
    }
  } catch (err) {
    console.error('Failed to toggle push notifications:', err);
    T('Unable to update push notifications — check your connection');
  } finally {
    await refreshPushUI();
  }
}
window.togglePushNotifications = togglePushNotifications;

// Viewing calendar day/slot selection
function selectDay(el){
  if(!el) return;
  var grid=el.closest('[id]');
  if(grid) grid.querySelectorAll('.cal-day').forEach(function(d){d.classList.remove('on');});
  el.classList.add('on');
}
function selectSlot(el){
  if(!el) return;
  var grid=el.closest('[id]');
  if(grid) grid.querySelectorAll('.cal-slot').forEach(function(d){d.classList.remove('on');});
  el.classList.add('on');
}

// AI Chat assistant
function openAIChat(){
  var existing=document.getElementById('m-ai');
  if(!existing){
    existing=document.createElement('div');
    existing.id='m-ai';
    existing.className='mo';
    existing.addEventListener('click',function(e){if(e.target===existing)CM('m-ai');});
    existing.innerHTML='<div class="md" style="max-width:500px;height:580px;display:flex;flex-direction:column;">'
      +'<div class="mh" style="flex-shrink:0;"><div>'
          +'<div class="mt">OMARI AI Assistant</div>'
          +'<div style="font-size:12px;color:var(--stone);margin-top:2px;">Properties · Tenants · Maintenance · Services · CRM · Market</div>'
        +'</div>'
        +'<button class="mx" onclick="CM(\'m-ai\')">✕</button>'
      +'</div>'
      +'<div id="ai-msgs" style="flex:1;overflow-y:auto;padding:16px 20px;display:flex;flex-direction:column;gap:11px;">'
        +'<div style="align-self:flex-start;background:var(--sur2);border-radius:10px;padding:11px 14px;font-size:13.5px;color:var(--dark);max-width:85%;line-height:1.6;">'
          +'👋 Hi! I\'m your OMARI assistant. Ask me about:<br>'
          +'• Stays, land and listings on the platform<br>'
          +'• Verified agents and how to reach them<br>'
          +'• Home service providers<br>'
          +'• Buying from abroad<br>'
          +'<span style="color:var(--stone);font-size:12.5px;">I answer from real listings — if I don\'t have something loaded, I\'ll say so rather than guess.</span>'
        +'</div>'
      +'</div>'
      +'<div style="padding:12px 16px;border-top:1px solid var(--bdr);display:flex;gap:8px;flex-shrink:0;">'
        +'<input id="ai-input" class="fi" placeholder="Ask about properties, tenants, services, CRM…" style="flex:1;font-size:13px;" '
          +'onkeydown="if(event.key===\'Enter\')sendAIMsg()">'
        +'<button class="btn bp" style="padding:9px 16px;font-size:13px;" onclick="sendAIMsg()">Send</button>'
      +'</div>'
    +'</div>';
    document.body.appendChild(existing);
  }
  OM2('m-ai');
  setTimeout(function(){
    var inp=document.getElementById('ai-input');
    if(inp)inp.focus();
  },150);
}

// getAIReply() used to live here: a second, older keyword matcher that
// answered with its own invented price ranges and market percentages. It was
// already dead code -- sendAIMsg() calls getAIReplyFull() directly and
// window.getAIReply was overwritten with it further down -- so it was
// unreachable, untested, and a standing invitation to fix the wrong copy.
// Reply generation now lives in one place: src/js/ai-assistant.js.

// Landlord Portal entry — called from home grid tile
function openLandlordPortalFromHome(){
  openDashboardForUser();
}

// Expose all button handlers to global scope for inline onclick attributes
window.handleSignIn=handleSignIn;
window.togglePasswordVisibility=togglePasswordVisibility;
window.updatePasswordStrengthHint=updatePasswordStrengthHint;
window.handleSignUp=handleSignUp;
window.handleForgotPassword=handleForgotPassword;
window.handleResetPassword=handleResetPassword;
window.handleSignOut=handleSignOut;
window.toggleAgentFields=toggleAgentFields;
window.openDashboardForUser=openDashboardForUser;
window.applyAdv=applyAdv;
window.clearAdv=clearAdv;
window.saveAlert=saveAlert;
window.SP=SP;
window.OProp=OProp;
window.OBuy=OBuy;
window.ORent=ORent;
window.OLand=OLand;
window.OS_stay=OS_stay;
window.OAgent=OAgent;
window.T=T;
window.setF=setF;
window.doSearch=doSearch;
window.heroSetMode=heroSetMode;
window.toggleAdv=toggleAdv;
window.selectDay=selectDay;
window.selectSlot=selectSlot;
window.openAIChat=openAIChat;
window.openShareModal=openShareModal;
window.openVirtualTour2=openVirtualTour2;
window.openRealPropertyGallery=openRealPropertyGallery;
window.rvOpenGallery=rvOpenGallery;
window.rvOpenShare=rvOpenShare;
window.openLandlordPortal=openLandlordPortal;
window.openThread=openThread;
window.closeMobileThread=closeMobileThread;
window.sendMsg=sendMsg;
window.ldpNav=ldpNav;
window.ldpTab=ldpTab;
window.ldpToast=ldpToast;
window.ldpSearch=ldpSearch;
window.ldpOpenThread=ldpOpenThread;
window.ldpCloseMobileThread=ldpCloseMobileThread;
window.ldpSendMsg=ldpSendMsg;
window.ldpGenerateRent=ldpGenerateRent;
window.ldpMarkRentPaid=ldpMarkRentPaid;
window.ldpMarkMaintDone=ldpMarkMaintDone;
window.ldpDownloadDocument=ldpDownloadDocument;
window.ldpUploadDocumentFile=ldpUploadDocumentFile;
window.ldpStartVerificationUpload=ldpStartVerificationUpload;
window.ldpUploadVerificationFile=ldpUploadVerificationFile;
window.ldpDeleteDocument=ldpDeleteDocument;
window.ldpSubmitTenant=ldpSubmitTenant;
window.ldpSubmitMaintenance=ldpSubmitMaintenance;
window.ldpSaveProfile=ldpSaveProfile;
window.ldpSaveNotificationPreferences=ldpSaveNotificationPreferences;
window.ldpRefreshActivity=ldpRefreshActivity;
window.ldpLoadIncomeStatement=ldpLoadIncomeStatement;
window.ldpExportIncomeStatementCsv=ldpExportIncomeStatementCsv;
window.tFav=tFav;
window.waChat=waChat;
window.requestCallback=requestCallback;
window.openViewingCalendar=openViewingCalendar;
window.openCompare=openCompare;
window.openBlogArticle=openBlogArticle;
window.openPriceHistory=openPriceHistory;
window.qCalc=qCalc;
window.calcMortg=calcMortg;
window.openRev=openRev;
window.CM=CM;
window.OM2=OM2;
window.rg=rg;
window.renderAll=renderAll;
window.renderHomeAgents=renderHomeAgents;
window.renderMsgThreads=renderMsgThreads;
window.renderDecor=renderDecor;
window.renderRequests=renderRequests;
window.renderAgentDashboard=renderAgentDashboard;
window.renderKanban=renderKanban;
window.renderWish=renderWish;
window.setTgl=setTgl;
window.getPid=getPid;
window.pCard=pCard;
window.avH=avH;
window.fmt=fmt;
window.fmtM=fmtM;
window.getVerifBadge=getVerifBadge;
window.removePhoto=removePhoto;
window.handlePhotoFiles=handlePhotoFiles;
window.initPhotoUpload=initPhotoUpload;
window.mapLocate=mapLocate;
window.mapDiag=mapDiag;
window.updateRadius=updateRadius;
window.filterStays=filterStays;
window.setStaysTab=setStaysTab;
window.openDestination=openDestination;
window.renderMediumStays=renderMediumStays;
window.filterProviders=filterProviders;
window.filterProvidersBySkill=filterProvidersBySkill;
window.filterTopPros=filterTopPros;
window.filterSvcs=filterSvcs;
window.bookProvider=bookProvider;
window.openJoinAsProvider=openJoinAsProvider;
window.openEmergencyBooking=openEmergencyBooking;
window.submitEARBLicence=submitEARBLicence;
window.runCMAReport=runCMAReport;
window.setShareTab=setShareTab;
window.updateShareCopy=updateShareCopy;
window.copyShareText=copyShareText;
window.copyPropertyLink=copyPropertyLink;
window.shareToWhatsApp=shareToWhatsApp;
window.shareToFacebook=shareToFacebook;
window.shareToInstagram=shareToInstagram;
window.shareToX=shareToX;
window.shareToSMS=shareToSMS;
window.vtHotspot2=vtHotspot2;
window.vt2Nav=vt2Nav;
window.renderVT2=renderVT2;
window.vtDragStart=vtDragStart;
window.vtDragMove=vtDragMove;
window.vtDragEnd=vtDragEnd;
window.vtTouchStart=vtTouchStart;
window.vtTouchMove=vtTouchMove;
window.sendAIMsg=sendAIMsg;
window.trackView=trackView;
window.renderRecentlyViewed=renderRecentlyViewed;
window.clearRecentlyViewed=clearRecentlyViewed;
window.showSkeletons=showSkeletons;
window.updateAccSaved=updateAccSaved;
window.setNotif=function(msg) { T(msg || 'Notification set'); };
window.closeNotif=function() { closeNotifications(); };
window.renderNotifs=function() { renderNotifList(); };
window.initSearchOverlay=initSearchOverlay;
window.renderMapPanel=renderMapPanel;
window.filterAndRenderMarkers=filterAndRenderMarkers;
window.showMapInfoWindow=showMapInfoWindow;
window.mapSearch=function() { mapSearchPlace(); };

renderAll();
calcMortg();
updateAccSaved();
loadSavedListingIdsCache().then(refreshSavedHeartIcons);
// ═══════════════════════════════════════════════════════════════════════════
// AGENT CRM — Lead Pipeline, Viewings, Commissions, EARB, Performance
// ═══════════════════════════════════════════════════════════════════════════

// ── CRM state ──────────────────────────────────────────────────────────────
const CRM_STAGES = [
  { id: 'new_inquiry',   label: 'New Inquiry',    color: '#6B7280' },
  { id: 'qualified',     label: 'Qualified',      color: '#2563EB' },
  { id: 'viewing_booked',label: 'Viewing Booked', color: '#7C3AED' },
  { id: 'viewed',        label: 'Viewed',         color: '#D97706' },
  { id: 'offer_made',    label: 'Offer Made',     color: '#DC2626' },
  { id: 'closed',        label: 'Closed ✓',       color: '#059669' },
  { id: 'lost',          label: 'Lost',           color: '#9CA3AF' },
];

const NEXT_ACTION = {
  new_inquiry:    '📞 Call within 1 hour to qualify',
  qualified:      '📅 Schedule a property viewing',
  viewing_booked: '📱 Send reminder 24h before viewing',
  viewed:         '💬 Follow up — send 3 similar listings',
  offer_made:     '📄 Prepare offer letter via DocuSeal',
  closed:         '🎉 Record commission & request referral',
  lost:           '📝 Log reason — add to nurture list',
};

// CRM data — loaded from /api/crm/*
let CRM_LEADS = [];
let CRM_VIEWINGS = [];
let CRM_COMMISSIONS = [];
let CRM_LISTINGS = [];
let CRM_LOADED = false;

function crmAuthHeaders() {
  const token = localStorage.getItem('omari_token');
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  return headers;
}

async function loadCRMData(force) {
  if (CRM_LOADED && !force) return;
  try {
    const [leadsRes, viewingsRes, commRes, listingsRes] = await Promise.all([
      fetch('/api/crm/leads', { headers: crmAuthHeaders() }),
      fetch('/api/crm/viewings', { headers: crmAuthHeaders() }),
      fetch('/api/crm/commissions', { headers: crmAuthHeaders() }),
      fetch('/api/listings/mine', { headers: crmAuthHeaders() }),
    ]);
    CRM_LEADS = leadsRes.ok ? await leadsRes.json() : [];
    CRM_VIEWINGS = viewingsRes.ok ? await viewingsRes.json() : [];
    const commData = commRes.ok ? await commRes.json() : { commissions: [] };
    CRM_COMMISSIONS = commData.commissions || [];
    CRM_LISTINGS = listingsRes.ok ? await listingsRes.json() : [];
    // Feeds openShareModal()/shareTo*() -- they all read a real listing from
    // REAL_PROPERTIES_CACHE by id. Without this, sharing one of the agent's
    // own listings from "My Listings" would have nothing real to find.
    CRM_LISTINGS.forEach(function (l) { REAL_PROPERTIES_CACHE[l.id] = l; });
    CRM_LOADED = true;
  } catch (err) {
    console.error('Failed to load CRM data:', err);
    T('Unable to load CRM data — check your connection');
  }
}

// ── Tab switcher ────────────────────────────────────────────────────────────
async function setCRMTab(tab, navEl) {
  closePortalSidebar(); // tapping a nav item closes the mobile drawer
  // navEl is omitted on programmatic calls (e.g. the initial default tab) --
  // in that case leave whatever's currently marked active alone, matching ldpNav().
  if (navEl) {
    document.querySelectorAll('#agent-portal .ldp-nav-item').forEach(t => t.classList.remove('ldp-active'));
    navEl.classList.add('ldp-active');
    const grp = navEl.closest('.ldp-nav-group'); if (grp) grp.classList.remove('collapsed');
  }
  ['pipeline','leads','viewings','commission','earb','performance','market','listings'].forEach(p => {
    const el = document.getElementById('crm-panel-' + p);
    if (el) el.style.display = p === tab ? '' : 'none';
  });
  // force:true -- every real tab switch should reflect current data (a newly
  // recorded commission, a lead added from another device), not whatever was
  // cached the first time this session's dashboard loaded (same fix as the
  // Landlord Portal's openLandlordPortal()).
  await loadCRMData(true);
  agpUpdateBadges();
  if (tab === 'pipeline')    renderKanban();
  if (tab === 'leads')       renderLeadsList(CRM_LEADS);
  if (tab === 'viewings')    renderViewings();
  if (tab === 'commission')  { renderCommissions(); commLoadBalance(); }
  if (tab === 'performance') renderPerformance();
  if (tab === 'earb')        loadEARBStatus();
  if (tab === 'listings')    renderMyListings();
}

// Status pill colors mirror the ones already used for booking/verification
// statuses elsewhere in the CRM -- gold for pending review, green for live,
// red for rejected, matching the platform's own moderation vocabulary
// (server/routes/admin/listings.js: pending/live/rejected).
var LISTING_STATUS_STYLE = {
  pending:  { bg: '#FFF3CD', color: '#7A5B00', label: 'Pending Review' },
  live:     { bg: '#E3F5EE', color: '#1D7A5F', label: 'Live' },
  rejected: { bg: '#FBE3E3', color: '#A32020', label: 'Rejected' },
};

function renderMyListings() {
  var list = document.getElementById('agp-listings-list');
  if (!list) return;
  if (!CRM_LISTINGS.length) {
    list.innerHTML = '<div style="background:var(--sur2);border-radius:var(--r);padding:16px;border:1px solid var(--bdr);font-size:13px;color:var(--stone);">You haven\'t listed any properties yet.</div>';
    return;
  }
  list.innerHTML = CRM_LISTINGS.map(function (row) {
    var st = LISTING_STATUS_STYLE[row.status] || { bg: 'var(--sur2)', color: 'var(--stone)', label: row.status };
    var priceLabel = 'KES ' + Number(row.price).toLocaleString() + (row.type === 'rent' ? '/mo' : row.type === 'stay' ? '/night' : '');
    var cover = row.cover_photo ? '<img src="' + row.cover_photo + '" style="width:64px;height:52px;object-fit:cover;border-radius:8px;flex-shrink:0;">' : '<div style="width:64px;height:52px;border-radius:8px;background:var(--sur2);display:flex;align-items:center;justify-content:center;font-size:20px;flex-shrink:0;">🏠</div>';
    return '<div style="display:flex;align-items:center;gap:14px;background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:12px 14px;margin-bottom:10px;">'
      + cover
      + '<div style="flex:1;min-width:0;">'
        + '<div style="font-size:13.5px;font-weight:700;color:var(--dark);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + escapeHtml(row.title) + '</div>'
        + '<div style="font-size:12px;color:var(--stone);margin-top:2px;">' + escapeHtml(row.town || row.area || '') + (row.county ? ', ' + escapeHtml(row.county) : '') + ' · ' + priceLabel + '</div>'
      + '</div>'
      + '<div style="font-size:11px;font-weight:700;padding:4px 10px;border-radius:20px;background:' + st.bg + ';color:' + st.color + ';white-space:nowrap;">' + st.label + '</div>'
      + '<button class="btn bg" style="font-size:11px;padding:6px 10px;flex-shrink:0;" onclick="openShareModal(' + row.id + ')" title="Share this listing">📢 Share</button>'
    + '</div>';
  }).join('');
}

function agpUpdateBadges() {
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  set('agp-badge-leads', CRM_LEADS.filter(l => l.stage === 'new_inquiry').length);
  set('agp-badge-viewings', CRM_VIEWINGS.filter(v => v.status === 'pending').length);
  const name = (window.currentUser && window.currentUser.name) || 'Agent';
  set('agp-user-name', name);
  set('agp-user-avatar', ldpTenantInitials(name));
}

function agpSearchLeads(q) {
  if (!q.trim()) return;
  setCRMTab('leads', document.getElementById('agp-nav-leads'));
  const leadSearchInput = document.getElementById('lead-search');
  if (leadSearchInput) leadSearchInput.value = q;
  filterLeads(q);
}

function closeAgentPortal() {
  document.getElementById('agent-portal')?.classList.remove('open');
  document.body.classList.remove('agent-mode');
  unlockBodyScroll();
  closePortalSidebar();
  if (document.getElementById('agent-dashboard')?.classList.contains('act')) {
    SP('home');
  }
}

function closeProviderPortal() {
  document.getElementById('provider-portal')?.classList.remove('open');
  document.body.classList.remove('provider-mode');
  unlockBodyScroll();
  closePortalSidebar();
  if (document.getElementById('provider-dashboard')?.classList.contains('act')) {
    SP('home');
  }
}
window.closeProviderPortal = closeProviderPortal;

function closeAdminPortal() {
  document.getElementById('admin-portal')?.classList.remove('open');
  document.body.classList.remove('admin-mode');
  unlockBodyScroll();
  closePortalSidebar();
  if (document.getElementById('admin-dashboard')?.classList.contains('act')) {
    SP('home');
  }
}
window.closeAdminPortal = closeAdminPortal;

// ── KANBAN PIPELINE ─────────────────────────────────────────────────────────
function renderKanban() {
  const board = document.getElementById('kanban-board');
  if (!board) return;
  board.innerHTML = CRM_STAGES.map(stage => {
    const leads = CRM_LEADS.filter(l => l.stage === stage.id);
    const cards = leads.map(l => `
      <div style="background:var(--bg);border:1px solid var(--bdr);border-radius:10px;padding:10px;margin-bottom:8px;cursor:pointer;" onclick="openLeadDetail(${l.id})">
        <div style="font-size:12.5px;font-weight:600;color:var(--dark);margin-bottom:3px;">${escapeHtml(l.name)}</div>
        <div style="font-size:11px;color:var(--stone);margin-bottom:6px;">${escapeHtml(l.phone)} · ${escapeHtml(l.source)}</div>
        ${l.preferred_location ? `<div style="font-size:11px;color:var(--stone);">📍 ${escapeHtml(l.preferred_location)}</div>` : ''}
        ${l.budget_max ? `<div style="font-size:11px;color:var(--stone);">💰 Up to ${fmtM(l.budget_max)}</div>` : ''}
        <div style="display:flex;gap:5px;margin-top:8px;flex-wrap:wrap;">
          ${stage.id !== 'closed' && stage.id !== 'lost' ? `<button onclick="event.stopPropagation();moveLeadForward(${l.id})" style="flex:1;padding:4px 6px;font-size:10px;background:${stage.color};color:#fff;border:none;border-radius:5px;cursor:pointer;">→ Next</button>` : ''}
          <button onclick="event.stopPropagation();waLeadChat(${l.id})" style="flex:1;padding:4px 6px;font-size:10px;background:#25D366;color:#fff;border:none;border-radius:5px;cursor:pointer;">📱 WA</button>
        </div>
      </div>`).join('');
    return `
      <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:12px;min-height:200px;">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">
          <div style="font-size:11px;font-weight:700;color:${stage.color};text-transform:uppercase;letter-spacing:.05em;">${stage.label}</div>
          <div style="background:${stage.color};color:#fff;border-radius:10px;padding:1px 7px;font-size:10px;font-weight:700;">${leads.length}</div>
        </div>
        <div style="font-size:10px;color:var(--stone);margin-bottom:10px;padding:6px;background:var(--sur2);border-radius:6px;line-height:1.4;">${NEXT_ACTION[stage.id] || ''}</div>
        ${cards || '<div style="font-size:11px;color:var(--stone);text-align:center;padding:20px 0;">No leads</div>'}
      </div>`;
  }).join('');
}

async function moveLeadForward(leadId) {
  const lead = CRM_LEADS.find(l => l.id === leadId);
  if (!lead) return;
  const stages = CRM_STAGES.map(s => s.id);
  const idx = stages.indexOf(lead.stage);
  if (idx < stages.length - 2) { // don't auto-advance past 'offer_made'
    const newStage = stages[idx + 1];
    try {
      const res = await fetch(`/api/crm/leads/${leadId}/stage`, {
        method: 'PATCH', headers: crmAuthHeaders(), body: JSON.stringify({ stage: newStage }),
      });
      const data = await res.json();
      if (!res.ok) { T(data.error || 'Failed to update lead'); return; }
      lead.stage = newStage;
      renderKanban();
      T(`${lead.name} moved to ${CRM_STAGES[idx+1].label}`);
    } catch (err) { console.error(err); T('Unable to update lead — check your connection'); }
  }
}

function waLeadChat(leadId) {
  const lead = CRM_LEADS.find(l => l.id === leadId);
  if (!lead) return;
  const phone = normalizeKenyanPhone(lead.phone);
  if (!phone) { T('No valid phone number on file for this lead'); return; }
  const msg = encodeURIComponent(`Hi ${lead.name.split(' ')[0]}, following up on your property inquiry from OMARI. Do you have time for a quick call?`);
  window.open(`https://wa.me/${phone}?text=${msg}`, '_blank');
}

// ── LEADS LIST ──────────────────────────────────────────────────────────────
function renderLeadsList(leads) {
  const el = document.getElementById('leads-list');
  if (!el) return;
  if (!leads.length) {
    el.innerHTML = `<div style="text-align:center;padding:40px;"><div style="font-size:36px;margin-bottom:10px;">👥</div><div style="font-weight:600;margin-bottom:6px;">No leads yet</div><button class="btn bp" onclick="openAddLeadModal()">Add First Lead</button></div>`;
    return;
  }
  el.innerHTML = leads.map(l => {
    const stage = CRM_STAGES.find(s => s.id === l.stage) || CRM_STAGES[0];
    return `
    <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:14px;margin-bottom:10px;display:flex;align-items:center;gap:14px;flex-wrap:wrap;">
      <div style="width:38px;height:38px;border-radius:50%;background:${stage.color};display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:700;color:#fff;flex-shrink:0;">${escapeHtml((l.name || '?').charAt(0))}</div>
      <div style="flex:1;min-width:160px;">
        <div style="font-size:13px;font-weight:600;margin-bottom:2px;">${escapeHtml(l.name)}</div>
        <div style="font-size:12px;color:var(--stone);">${escapeHtml(l.phone)} · <span style="color:${stage.color};font-weight:600;">${escapeHtml(stage.label)}</span></div>
        <div style="font-size:11.5px;color:var(--stone);margin-top:3px;">${escapeHtml(l.preferred_location || '—')} · ${escapeHtml(l.property_type || 'Any')} · Budget: ${l.budget_max ? 'KES '+fmtM(l.budget_max) : '—'}</div>
      </div>
      <div style="font-size:11px;color:var(--stone);text-align:right;min-width:70px;">${escapeHtml(l.source)}<br>${escapeHtml(l.created_at || '')}</div>
      <div style="display:flex;gap:6px;">
        <button onclick="waLeadChat(${l.id})" style="padding:6px 10px;font-size:11px;background:#25D366;color:#fff;border:none;border-radius:7px;cursor:pointer;">📱 WA</button>
        <button onclick="openLeadDetail(${l.id})" style="padding:6px 10px;font-size:11px;background:var(--sur2);color:var(--dark);border:1px solid var(--bdr);border-radius:7px;cursor:pointer;">View →</button>
      </div>
    </div>`;
  }).join('');
}

function filterLeads(q) {
  const filtered = CRM_LEADS.filter(l =>
    l.name.toLowerCase().includes(q.toLowerCase()) || l.phone.includes(q));
  renderLeadsList(filtered);
}
function filterLeadsByStage(stage) {
  renderLeadsList(stage ? CRM_LEADS.filter(l => l.stage === stage) : CRM_LEADS);
}
function filterLeadsBySource(src) {
  renderLeadsList(src ? CRM_LEADS.filter(l => l.source === src) : CRM_LEADS);
}

function openLeadDetail(leadId) {
  const lead = CRM_LEADS.find(l => l.id === leadId);
  if (!lead) return;
  const stage = CRM_STAGES.find(s => s.id === lead.stage);
  T(`${lead.name} — ${stage?.label}. ${NEXT_ACTION[lead.stage] || ''}`);
}

function openAddLeadModal() { OM2('m-add-lead'); }

async function submitNewLead() {
  const name  = document.getElementById('nl-name')?.value.trim();
  const phone = document.getElementById('nl-phone')?.value.trim();
  if (!name || !phone) { T('Name and phone are required'); return; }
  const payload = {
    name, phone,
    email:              document.getElementById('nl-email')?.value.trim(),
    source:             document.getElementById('nl-source')?.value,
    property_type:      document.getElementById('nl-ptype')?.value,
    preferred_location: document.getElementById('nl-location')?.value.trim(),
    budget_min:         Number(document.getElementById('nl-bmin')?.value) || null,
    budget_max:         Number(document.getElementById('nl-bmax')?.value) || null,
    notes:              document.getElementById('nl-notes')?.value.trim(),
  };
  try {
    const res = await fetch('/api/crm/leads', { method: 'POST', headers: crmAuthHeaders(), body: JSON.stringify(payload) });
    const data = await res.json();
    if (!res.ok) { T(data.error || 'Failed to add lead'); return; }
    CRM_LEADS.unshift({ id: data.id, stage: 'new_inquiry', created_at: new Date().toISOString(), ...payload });
    CM('m-add-lead');
    T(`Lead added: ${name} ✓`);
    // Refresh visible tab
    if (document.getElementById('crm-panel-pipeline')?.style.display !== 'none') renderKanban();
    if (document.getElementById('crm-panel-leads')?.style.display !== 'none')    renderLeadsList(CRM_LEADS);
  } catch (err) { console.error(err); T('Unable to add lead — check your connection'); }
}

// ── VIEWINGS ────────────────────────────────────────────────────────────────
function renderViewings() {
  const el = document.getElementById('viewings-list');
  if (!el) return;
  const leadSelect = document.getElementById('view-lead-id');
  if (leadSelect) {
    leadSelect.innerHTML = '<option value="">Select lead…</option>' +
      CRM_LEADS.filter(l => !['closed','lost'].includes(l.stage))
        .map(l => `<option value="${l.id}">${l.name} — ${l.stage.replace('_',' ')}</option>`).join('');
  }
  el.innerHTML = CRM_VIEWINGS.map(v => {
    const lead = CRM_LEADS.find(l => l.id === v.lead_id);
    const dt   = new Date(v.scheduled_at);
    const statusColor = { confirmed: '#2A9D8F', pending: '#C8A84B', completed: '#6B7280', ghosted: '#E63946' };
    return `
    <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:14px;margin-bottom:10px;">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:8px;">
        <div>
          <div style="font-size:13px;font-weight:600;">${lead?.name || 'Unknown Lead'}</div>
          <div style="font-size:12px;color:var(--stone);">Listing #${v.listing_id} · ${dt.toLocaleDateString('en-KE',{weekday:'short',month:'short',day:'numeric'})} at ${dt.toLocaleTimeString('en-KE',{hour:'2-digit',minute:'2-digit'})}</div>
        </div>
        <div style="display:flex;align-items:center;gap:8px;">
          <span style="font-size:11px;color:${statusColor[v.status] || '#666'};font-weight:600;text-transform:uppercase;">${v.status}</span>
          ${v.deposit_paid ? '<span style="font-size:11px;background:#E8F5E9;color:#2A9D8F;padding:2px 8px;border-radius:10px;">✓ KES 500 deposit</span>' : '<span style="font-size:11px;background:#FFF3CD;color:#633806;padding:2px 8px;border-radius:10px;">⏳ No deposit</span>'}
        </div>
      </div>
      <div style="margin-top:10px;display:flex;gap:6px;flex-wrap:wrap;">
        <button onclick="markViewingStatus(${v.id},'completed')" style="font-size:11px;padding:5px 10px;background:#2A9D8F;color:#fff;border:none;border-radius:6px;cursor:pointer;">✓ Completed</button>
        <button onclick="markViewingStatus(${v.id},'ghosted')" style="font-size:11px;padding:5px 10px;background:#E63946;color:#fff;border:none;border-radius:6px;cursor:pointer;">👻 No-show</button>
        <button onclick="waLeadChat(${v.lead_id})" style="font-size:11px;padding:5px 10px;background:#25D366;color:#fff;border:none;border-radius:6px;cursor:pointer;">📱 Remind</button>
      </div>
    </div>`;
  }).join('') || '<div style="color:var(--stone);font-size:13px;padding:20px 0;">No viewings scheduled</div>';

  // Stats
  const scheduled  = CRM_VIEWINGS.length;
  const completed  = CRM_VIEWINGS.filter(v => v.status === 'completed').length;
  const ghosted    = CRM_VIEWINGS.filter(v => v.status === 'ghosted').length;
  const ghostRate  = scheduled > 0 ? Math.round((ghosted/scheduled)*100) : 0;
  const ss = document.getElementById('v-stat-scheduled'); if(ss) ss.textContent = scheduled;
  const sc = document.getElementById('v-stat-completed'); if(sc) sc.textContent = completed;
  const sg = document.getElementById('v-stat-ghost');     if(sg) sg.textContent = ghostRate + '%';
}

async function scheduleViewing() {
  const leadId   = Number(document.getElementById('view-lead-id')?.value);
  const listingId= document.getElementById('view-listing-id')?.value.trim();
  const datetime = document.getElementById('view-datetime')?.value;
  if (!leadId || !listingId || !datetime) { T('Please fill all viewing fields'); return; }
  try {
    const res = await fetch('/api/crm/viewings', {
      method: 'POST', headers: crmAuthHeaders(),
      body: JSON.stringify({ lead_id: leadId, listing_id: listingId, scheduled_at: datetime }),
    });
    const data = await res.json();
    if (!res.ok) { T(data.error || 'Failed to schedule viewing'); return; }
    CRM_VIEWINGS.push({ id: data.id, lead_id: leadId, listing_id: listingId, scheduled_at: datetime, status: 'pending', deposit_paid: false, deposit_amount: 500 });
    const lead = CRM_LEADS.find(l => l.id === leadId);
    if (lead) lead.stage = 'viewing_booked';
    renderViewings();
    T('Viewing scheduled! WhatsApp reminder will be sent 24h before ✓');
  } catch (err) { console.error(err); T('Unable to schedule viewing — check your connection'); }
}

async function markViewingStatus(viewingId, status) {
  const v = CRM_VIEWINGS.find(x => x.id === viewingId);
  if (!v) return;
  try {
    const res = await fetch(`/api/crm/viewings/${viewingId}`, {
      method: 'PATCH', headers: crmAuthHeaders(), body: JSON.stringify({ status }),
    });
    const data = await res.json();
    if (!res.ok) { T(data.error || 'Failed to update viewing'); return; }
    v.status = status;
    if (status === 'completed') {
      const lead = CRM_LEADS.find(l => l.id === v.lead_id);
      if (lead) lead.stage = 'viewed';
    }
    renderViewings();
    T(status === 'completed' ? 'Viewing marked complete — lead moved to Viewed ✓' : 'Marked as no-show — deposit forfeited');
  } catch (err) { console.error(err); T('Unable to update viewing — check your connection'); }
}

// ── COMMISSIONS ──────────────────────────────────────────────────────────────
function calcCommissionPreview() {
  const price = Number(document.getElementById('comm-price')?.value) || 0;
  const rate  = Number(document.getElementById('comm-rate')?.value) / 100 || 0;
  const comm  = Math.round(price * rate);
  const el = document.getElementById('comm-preview');
  if (el) el.textContent = 'KES ' + comm.toLocaleString();
}

function renderCommissions() {
  // Stats
  const paid    = CRM_COMMISSIONS.filter(c => c.status === 'verified');
  const pending = CRM_COMMISSIONS.filter(c => c.status === 'pending');
  const now     = new Date();
  const thisMonthPaid = paid.filter(c => {
    const d = new Date(c.paid_date || '');
    return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
  });
  const thisYearPaid = paid.filter(c => new Date(c.paid_date || '').getFullYear() === now.getFullYear());
  // commission_amount comes back from the API as a string (Postgres DECIMAL
  // columns are returned as strings, not numbers, by the pg driver) -- Number()
  // it before summing, or "+" silently concatenates instead of adding once
  // more than one row is involved.
  const monthTotal   = thisMonthPaid.reduce((s,c) => s + Number(c.commission_amount), 0);
  const pendingTotal = pending.reduce((s,c) => s + Number(c.commission_amount), 0);
  const ytdTotal     = thisYearPaid.reduce((s,c) => s + Number(c.commission_amount), 0);

  const cm = document.getElementById('comm-month');    if(cm) cm.textContent = 'KES ' + fmtM(monthTotal);
  const cp = document.getElementById('comm-pending');  if(cp) cp.textContent = 'KES ' + fmtM(pendingTotal);
  const cy = document.getElementById('comm-ytd');      if(cy) cy.textContent = 'KES ' + fmtM(ytdTotal);
  const cpipe = document.getElementById('comm-pipeline'); if(cpipe) cpipe.textContent = 'KES ' + fmtM(pendingTotal);

  const el = document.getElementById('commissions-list');
  if (!el) return;
  el.innerHTML = CRM_COMMISSIONS.map(c => {
    const statusColor = { verified: '#2A9D8F', pending: '#C8A84B', rejected: '#E63946' };
    return `
    <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:14px;margin-bottom:10px;">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:8px;">
        <div>
          <div style="font-size:13px;font-weight:600;">${c.deal_type === 'sale' ? '🏠' : c.deal_type === 'rental' ? '🔑' : '🏨'} ${c.deal_type.charAt(0).toUpperCase()+c.deal_type.slice(1)} Deal</div>
          <div style="font-size:12px;color:var(--stone);">Property: KES ${Number(c.property_price).toLocaleString()} · Rate: ${(c.commission_rate*100).toFixed(1)}%</div>
          ${c.status === 'rejected' && c.rejection_reason ? `<div style="font-size:11px;color:#E63946;margin-top:4px;">Reason: ${escapeHtml(c.rejection_reason)}</div>` : ''}
        </div>
        <div style="text-align:right;">
          <div style="font-size:15px;font-weight:700;font-family:'Playfair Display',serif;color:var(--dark);">KES ${Number(c.commission_amount).toLocaleString()}</div>
          <span style="font-size:11px;color:${statusColor[c.status]};font-weight:600;text-transform:uppercase;">${c.status === 'pending' ? 'Awaiting admin verification' : c.status}</span>
        </div>
      </div>
    </div>`;
  }).join('');
}

async function recordCommission() {
  const price = Number(document.getElementById('comm-price')?.value);
  const rate  = Number(document.getElementById('comm-rate')?.value) / 100;
  const type  = document.getElementById('comm-deal-type')?.value;
  const expected_date = document.getElementById('comm-date')?.value || null;
  if (!price || !rate) { T('Please enter property price and commission rate'); return; }
  try {
    const res = await fetch('/api/crm/commissions', {
      method: 'POST', headers: crmAuthHeaders(),
      body: JSON.stringify({ deal_type: type, property_price: price, commission_rate: rate, expected_date }),
    });
    const data = await res.json();
    if (!res.ok) { T(data.error || 'Failed to record commission'); return; }
    CRM_COMMISSIONS.unshift({ id: data.id, deal_type: type, property_price: price, commission_rate: rate, commission_amount: data.commission_amount, status: 'pending', expected_date });
    renderCommissions();
    T('Commission deal recorded ✓');
  } catch (err) { console.error(err); T('Unable to record commission — check your connection'); }
}

// Commissions are marked paid by real admin verification now (see
// PATCH /api/admin/commissions/:id/verify), not agent self-report -- the old
// markCommPaid() sent an empty-body PATCH an agent could fire on their own
// deal with nothing actually checked. What an agent CAN do themselves is
// withdraw whatever the ledger has already verified as their own available
// balance, via the real payout flow below.
async function commLoadBalance() {
  try {
    const res = await fetch('/api/payouts/balance', { headers: crmAuthHeaders() });
    if (!res.ok) return;
    const bal = await res.json();
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = 'KES ' + Number(v).toLocaleString(); };
    set('comm-balance-available', bal.available);
    set('comm-balance-pending', bal.pending);
  } catch (err) { console.error('Failed to load commission balance:', err); }
}

async function commWithdraw() {
  const availEl = document.getElementById('comm-balance-available');
  const amountStr = prompt('Withdraw how much? (KES)' + (availEl ? '\nAvailable: ' + availEl.textContent : ''));
  if (!amountStr) return;
  const amount = Number(amountStr);
  if (!Number.isFinite(amount) || amount <= 0) { T('Enter a valid amount'); return; }
  try {
    const res = await fetch('/api/payouts', { method: 'POST', headers: crmAuthHeaders(), body: JSON.stringify({ amount }) });
    const data = await res.json();
    if (!res.ok) { T(data.error || 'Unable to withdraw'); return; }
    T(data.status === 'pending_approval' ? 'Withdrawal submitted — awaiting admin approval ✓' : 'Withdrawal initiated ✓');
    commLoadBalance();
  } catch (err) { console.error(err); T('Unable to reach the server — check your connection'); }
}
window.commWithdraw = commWithdraw;

// ── PERFORMANCE ──────────────────────────────────────────────────────────────
function renderPerformance() {
  const total    = CRM_LEADS.length;
  const thisMonth= CRM_LEADS.filter(l => l.created_at >= new Date().toISOString().slice(0,7)).length;
  const closed   = CRM_LEADS.filter(l => l.stage === 'closed').length;
  const conv     = total > 0 ? ((closed/total)*100).toFixed(1) : '0.0';
  const commEarned = CRM_COMMISSIONS.filter(c=>c.status==='verified').reduce((s,c)=>s+Number(c.commission_amount),0);

  const set = (id,v) => { const el=document.getElementById(id); if(el) el.textContent=v; };
  set('perf-total-leads', total);
  set('perf-month-leads', thisMonth);
  set('perf-viewings',    CRM_VIEWINGS.length);
  set('perf-closed',      closed);
  set('perf-conversion',  conv + '%');
  set('perf-commission',  'KES ' + fmtM(commEarned));

  // Lead sources bar chart
  const sources = {};
  CRM_LEADS.forEach(l => { sources[l.source] = (sources[l.source]||0)+1; });
  const max = Math.max(...Object.values(sources), 1);
  const srcEl = document.getElementById('perf-sources-chart');
  if (srcEl) {
    const srcLabels = { whatsapp:'📱 WhatsApp', referral:'👥 Referral', listing:'🏠 Listing', social:'📢 Social', direct:'🤝 Direct' };
    srcEl.innerHTML = Object.entries(sources).map(([src,cnt]) => `
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:10px;">
        <div style="font-size:12px;width:95px;flex-shrink:0;color:var(--stone);">${srcLabels[src]||src}</div>
        <div style="flex:1;background:var(--sur2);border-radius:4px;height:18px;overflow:hidden;">
          <div style="height:100%;width:${(cnt/max*100).toFixed(0)}%;background:linear-gradient(90deg,#2A9D8F,#C8A84B);border-radius:4px;display:flex;align-items:center;padding:0 6px;">
            <span style="font-size:10px;color:#fff;font-weight:700;">${cnt}</span>
          </div>
        </div>
      </div>`).join('') || '<div style="color:var(--stone);font-size:13px;">No lead data yet</div>';
  }
}

// ── EARB ─────────────────────────────────────────────────────────────────────
async function submitEARBLicence() {
  const num    = document.getElementById('earb-number')?.value.trim();
  const issue  = document.getElementById('earb-issue')?.value;
  const expiry = document.getElementById('earb-expiry')?.value;
  if (!num) { T('Please enter your EARB licence number'); return; }
  try {
    const res = await fetch('/api/crm/licence', {
      method: 'POST', headers: crmAuthHeaders(),
      body: JSON.stringify({ earb_number: num, issue_date: issue || null, expiry_date: expiry || null }),
    });
    const data = await res.json();
    if (!res.ok) { T(data.error || 'Failed to submit licence'); return; }
    T('EARB licence submitted for verification ✓');
    await loadEARBStatus();
  } catch (err) {
    console.error('Failed to submit EARB licence:', err);
    T('Unable to submit — check your connection');
  }
}

async function loadEARBStatus() {
  try {
    const res = await fetch('/api/crm/licence', { headers: crmAuthHeaders() });
    renderEARBStatus(res.ok ? await res.json() : { status: 'not_registered' });
  } catch (err) {
    console.error('Failed to load licence status:', err);
    renderEARBStatus({ status: 'not_registered' });
  }
}

const EARB_STATUS_UI = {
  not_registered: { icon: '⏳', color: '#8A8070', bg: 'var(--sur2)', label: 'Not yet verified',     sub: () => 'Submit your EARB number to get the verified badge' },
  pending:        { icon: '⏳', color: '#2A9D8F', bg: '#E8F5E9',     label: 'Verification submitted', sub: l => `Licence: ${l.earb_number} · We'll confirm within 48 hrs` },
  verified:       { icon: '✓',  color: '#2A9D8F', bg: '#E8F5E9',     label: 'EARB Verified',          sub: l => `Licence: ${l.earb_number}` },
  rejected:       { icon: '✕',  color: '#E63946', bg: '#FCEBEC',     label: 'Verification rejected',  sub: l => l.rejection_reason || 'Please review your details and resubmit' },
  expired:        { icon: '⚠',  color: '#E63946', bg: '#FCEBEC',     label: 'Licence expired',        sub: () => 'Please resubmit with updated dates' },
};

function renderEARBStatus(licence) {
  const el = document.getElementById('earb-status-display');
  if (el) {
    const s = EARB_STATUS_UI[licence.status] || EARB_STATUS_UI.not_registered;
    el.innerHTML = `<div style="display:flex;align-items:center;gap:10px;padding:12px;background:${s.bg};border-radius:8px;border:1px solid ${s.color};">
      <div style="font-size:24px;">${s.icon}</div>
      <div><div style="font-size:13px;font-weight:600;color:${s.color};">${s.label}</div>
      <div style="font-size:12px;color:var(--stone);">${s.sub(licence)}</div></div></div>`;
  }
  const numEl = document.getElementById('earb-number');
  const issueEl = document.getElementById('earb-issue');
  const expiryEl = document.getElementById('earb-expiry');
  if (numEl && !numEl.value && licence.earb_number) numEl.value = licence.earb_number;
  if (issueEl && !issueEl.value && licence.issue_date) issueEl.value = licence.issue_date.slice(0, 10);
  if (expiryEl && !expiryEl.value && licence.expiry_date) expiryEl.value = licence.expiry_date.slice(0, 10);
  renderEARBCountdown(licence.expiry_date);
}

function renderEARBCountdown(expiry) {
  const el2 = document.getElementById('earb-renewal-countdown');
  if (!el2) return;
  if (!expiry) {
    el2.innerHTML = '<div style="font-size:12.5px;color:var(--stone);">Enter your expiry date above to see your renewal countdown and receive automatic alerts.</div>';
    return;
  }
  const days = Math.round((new Date(expiry) - new Date()) / 86400000);
  const color = days < 30 ? '#E63946' : days < 90 ? '#C8A84B' : '#2A9D8F';
  el2.innerHTML = `<div style="text-align:center;padding:16px;background:${color}1A;border-radius:8px;border:1px solid ${color};">
    <div style="font-size:28px;font-weight:700;color:${color};font-family:'Playfair Display',serif;">${days}</div>
    <div style="font-size:12px;color:${color};">days until renewal</div>
    <div style="font-size:11px;color:var(--stone);margin-top:6px;">Expires: ${new Date(expiry).toLocaleDateString('en-KE',{year:'numeric',month:'long',day:'numeric'})}</div>
    ${days < 90 ? `<div style="font-size:11px;color:${color};margin-top:8px;font-weight:600;">${days < 30 ? 'Urgent: ' : ''}Start renewal process now</div>` : ''}
  </div>`;
}

// ── CMA (Market Intelligence) ─────────────────────────────────────────────
function runCMAReport() {
  const location = document.getElementById('cma-location')?.value;
  if (!location) { T('Please select a location'); return; }

  // Mock market data
  const data = {
    'Kilimani':    { avg_psm: 131000, avg_rent: 95000, trend: '+3.2%', listings: 47, type: 'Apartment' },
    'Westlands':   { avg_psm: 208000, avg_rent: 140000, trend: '-1.4%', listings: 62, type: 'Apartment' },
    'Karen':       { avg_psm: 178000, avg_rent: 180000, trend: '+5.6%', listings: 23, type: 'Villa' },
    'Kileleshwa':  { avg_psm: 115000, avg_rent: 65000, trend: '+2.8%', listings: 35, type: 'Apartment' },
    'Parklands':   { avg_psm: 145000, avg_rent: 110000, trend: '+1.9%', listings: 28, type: 'Apartment' },
    'Ruiru':       { avg_psm: 65000,  avg_rent: 35000, trend: '+7.1%', listings: 54, type: 'House' },
    'Ruaka':       { avg_psm: 88000,  avg_rent: 48000, trend: '+6.3%', listings: 19, type: 'Apartment' },
    'Diani':       { avg_psm: 162000, avg_rent: 0, trend: '+8.2%', listings: 31, type: 'Villa/Stay' },
    'Nyali':       { avg_psm: 162000, avg_rent: 85000, trend: '+4.3%', listings: 18, type: 'Villa' },
    'Nakuru':      { avg_psm: 72000,  avg_rent: 28000, trend: '+3.8%', listings: 22, type: 'House' },
  };
  const d = data[location] || { avg_psm: 90000, avg_rent: 45000, trend: '+2.0%', listings: 10, type: 'Mixed' };
  const trendColor = d.trend.startsWith('+') ? '#2A9D8F' : '#E63946';
  const el = document.getElementById('cma-result');
  if (el) {
    el.style.display = '';
    el.innerHTML = `
      <div style="background:var(--sur2);border-radius:10px;padding:14px;">
        <div style="font-weight:700;font-size:13px;margin-bottom:12px;">📊 CMA Report — ${location}</div>
        <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px;margin-bottom:10px;">
          <div style="text-align:center;background:var(--sur);border-radius:8px;padding:10px;">
            <div style="font-size:11px;color:var(--stone);margin-bottom:4px;">Avg. Price/m²</div>
            <div style="font-weight:700;font-size:14px;">KES ${Number(d.avg_psm).toLocaleString()}</div>
          </div>
          <div style="text-align:center;background:var(--sur);border-radius:8px;padding:10px;">
            <div style="font-size:11px;color:var(--stone);margin-bottom:4px;">Avg. Monthly Rent</div>
            <div style="font-weight:700;font-size:14px;">${d.avg_rent ? 'KES '+Number(d.avg_rent).toLocaleString() : 'N/A'}</div>
          </div>
          <div style="text-align:center;background:var(--sur);border-radius:8px;padding:10px;">
            <div style="font-size:11px;color:var(--stone);margin-bottom:4px;">12-Month Trend</div>
            <div style="font-weight:700;font-size:14px;color:${trendColor};">${d.trend}</div>
          </div>
        </div>
        <div style="font-size:12px;color:var(--stone);">${d.listings} active listings · Dominant type: ${d.type} · Data: OMARI Market Index Q2 2026</div>
        <button onclick="T('CMA report downloaded as PDF — share with your client')" style="margin-top:12px;padding:7px 14px;font-size:12px;background:var(--dark);color:var(--cream);border:none;border-radius:7px;cursor:pointer;font-weight:600;">📄 Download PDF Report →</button>
      </div>`;
  }
  const compsEl = document.getElementById('cma-comparables');
  if (compsEl) {
    const sample = Object.entries(PROPS).filter(([k,p]) =>
      p.l.toLowerCase().includes(location.toLowerCase())
    ).slice(0,3);
    if (sample.length) {
      compsEl.innerHTML = sample.map(([k,p]) => `
        <div style="display:flex;justify-content:space-between;align-items:center;padding:10px;border-bottom:1px solid var(--bdr);font-size:12.5px;">
          <div><div style="font-weight:600;">${p.n}</div><div style="color:var(--stone);">${p.l}</div></div>
          <div style="text-align:right;"><div style="font-weight:700;">${p.p}</div><div style="color:var(--stone);">${p.sz||'—'}</div></div>
        </div>`).join('');
    } else {
      compsEl.innerHTML = `<div style="font-size:12.5px;color:var(--stone);padding:10px 0;">No comparable listings found in ${location} — check the Properties tab.</div>`;
    }
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// OMARI STAYS — Tabs, Destinations, Dynamic Pricing, KRA, Corporate
// ═══════════════════════════════════════════════════════════════════════════

const DESTINATIONS = [
  { id:'diani',    name:'Diani Beach',   county:'Kwale',   icon:'🏖️', avg_nightly:15000, activities:['Snorkelling','Kite surfing','Dolphin tours','Forest walks'], peak_months:['Dec','Jan','Jul','Aug'], drive:'5-6 hrs from Nairobi / fly to Ukunda' },
  { id:'watamu',   name:'Watamu',        county:'Kilifi',  icon:'🐢', avg_nightly:9500,  activities:['Deep sea fishing','Turtle watching','Snorkelling','Cycling'], peak_months:['Dec','Jan','Feb','Aug'], drive:'4.5 hrs from Nairobi' },
  { id:'lamu',     name:'Lamu Island',   county:'Lamu',    icon:'⛵', avg_nightly:12000, activities:['Dhow sailing','Old Town walks','Beach hopping'], peak_months:['Dec','Jan','Jun','Jul'], drive:'Fly from Wilson Airport ~1 hr' },
  { id:'nanyuki',  name:'Nanyuki',       county:'Laikipia',icon:'🦁', avg_nightly:9500,  activities:['Game drives','Horse riding','Mt. Kenya trekking'], peak_months:['Jul','Aug','Jan','Feb'], drive:'3 hrs from Nairobi on A2' },
  { id:'naivasha', name:'Naivasha',      county:'Nakuru',  icon:'🦛', avg_nightly:11000, activities:['Boat rides','Cycling in Hells Gate','Hippo spotting'], peak_months:['All year — peak Dec & Aug'], drive:'1.5 hrs from Nairobi on A104' },
  { id:'nakuru',   name:'Nakuru',        county:'Nakuru',  icon:'🦩', avg_nightly:7000,  activities:['Nakuru NP game drives','Flamingo viewing','Elementaita walks'], peak_months:['Jun','Jul','Aug','Dec'], drive:'2 hrs from Nairobi on A104' },
  { id:'kisumu',   name:'Kisumu',        county:'Kisumu',  icon:'🌅', avg_nightly:6500,  activities:['Lake Victoria boat trips','Impala Sanctuary','Ndere Island'], peak_months:['Dec','Jan','Jun','Jul'], drive:'6 hrs or fly via Wilson' },
];

const MEDIUM_STAYS = [
  { id:'ms1', n:'Furnished 2-Bed — Kilimani', l:'Kilimani, Nairobi', nightly:4500, weekly:28000, monthly:95000, target:'digital_nomad', wifi:50, beds:2, baths:2, tier:'verified', feat:['50Mbps WiFi','Ergonomic workspace','Smart TV','Backup power','Secure parking'] },
  { id:'ms2', n:'Corporate Suite — Westlands', l:'Westlands, Nairobi', nightly:6500, weekly:40000, monthly:140000, target:'corporate', wifi:80, beds:1, baths:1, tier:'select', feat:['80Mbps fibre','KRA receipts','Conference room access','Gym','Concierge'] },
  { id:'ms3', n:'3-Bed Family Home — Karen', l:'Karen, Nairobi', nightly:8500, weekly:52000, monthly:185000, target:'diaspora', wifi:30, beds:3, baths:2, tier:'verified', feat:['Garden','Swimming pool','Staff quarters','Safe neighbourhood','Near int\'l schools'] },
  { id:'ms4', n:'Studio — Kileleshwa', l:'Kileleshwa, Nairobi', nightly:3200, weekly:20000, monthly:70000, target:'digital_nomad', wifi:40, beds:1, baths:1, tier:'listed', feat:['40Mbps WiFi','Furnished','Near CBD','Balcony','Secure compound'] },
];

function setStaysTab(tab) {
  document.querySelectorAll('.stays-tab').forEach(t => {
    t.style.background = 'transparent';
    t.style.color = 'var(--stone)';
  });
  const active = document.getElementById('stab-' + tab);
  if (active) { active.style.background = 'var(--sur)'; active.style.color = 'var(--dark)'; }
  ['browse','medium','destinations','corporate','host'].forEach(p => {
    const el = document.getElementById('stays-panel-' + p);
    if (el) el.style.display = p === tab ? '' : 'none';
  });
  if (tab === 'destinations') renderDestinations();
  if (tab === 'medium')       renderMediumStays();
  if (tab === 'corporate')    loadListingsGrid('g-corporate-stays', 'stay', null, null, 'corporate stays');
  if (tab === 'host')         loadHostDashboard();
}

function filterStays(el, cat) {
  document.querySelectorAll('.stays-page .fb .fc, #stays .fb .fc').forEach(f => f.classList.remove('on'));
  el.classList.add('on');
  // Visual only -- no DB field backs these mood categories against real
  // type='stay' listings, so unlike Buy/Rent this must NOT touch #g-stays.
}

function renderDestinations() {
  const el = document.getElementById('g-destinations');
  if (!el) return;
  el.innerHTML = DESTINATIONS.map(d => `
    <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;overflow:hidden;cursor:pointer;" onclick="openDestination('${d.id}')">
      <div style="background:linear-gradient(135deg,#1B4332,#2A9D8F);padding:20px 20px 14px;color:#fff;">
        <div style="font-size:32px;margin-bottom:6px;">${d.icon}</div>
        <div style="font-size:15px;font-weight:700;">${d.name}</div>
        <div style="font-size:12px;opacity:.85;">${d.county} County</div>
      </div>
      <div style="padding:14px;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
          <div style="font-size:12px;color:var(--stone);">From</div>
          <div style="font-weight:700;font-size:14px;">KES ${Number(d.avg_nightly).toLocaleString()}<span style="font-size:11px;color:var(--stone);font-weight:400;">/night</span></div>
        </div>
        <div style="font-size:11.5px;color:var(--stone);margin-bottom:8px;">🚗 ${d.drive}</div>
        <div style="display:flex;flex-wrap:wrap;gap:4px;margin-bottom:12px;">
          ${d.activities.slice(0,3).map(a=>`<span style="font-size:10.5px;background:var(--sur2);padding:3px 8px;border-radius:10px;color:var(--stone);">${a}</span>`).join('')}
        </div>
        <div style="font-size:11px;color:var(--stone);margin-bottom:10px;">📅 Peak: ${d.peak_months.join(', ')}</div>
        <button class="btn bp" style="width:100%;justify-content:center;font-size:12px;" onclick="event.stopPropagation();openDestination('${d.id}')">Browse Stays →</button>
      </div>
    </div>`).join('');
}

function openDestination(destId) {
  const d = DESTINATIONS.find(x => x.id === destId);
  if (!d) return;
  T(`Loading ${d.name} stays… ${d.icon}`);
}

function renderMediumStays(filter) {
  const el = document.getElementById('g-medium-stays');
  if (!el) return;
  const stays = filter && filter !== 'all' ? MEDIUM_STAYS.filter(s => s.target === filter) : MEDIUM_STAYS;
  const tierBadge = { verified:'🟡 Verified', select:'🟢 Select', listed:'🔵 Listed' };
  el.innerHTML = stays.map(s => `
    <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;overflow:hidden;">
      <div style="background:var(--sur2);height:120px;display:flex;align-items:center;justify-content:center;font-size:40px;position:relative;">🏠
        <div class="pgal">
          <div class="pgal-btn" onclick="event.stopPropagation();openVirtualTour2('${s.id}')" title="Photo Tour">🏠</div>
          <div class="pgal-btn" onclick="event.stopPropagation();openShareModal('${s.id}')" title="Share">📤</div>
        </div>
      </div>
      <div style="padding:14px;">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:6px;">
          <div>
            <div style="font-size:13px;font-weight:700;">${s.n}</div>
            <div style="font-size:12px;color:var(--stone);">📍 ${s.l}</div>
          </div>
          <div style="font-size:11px;color:#2A9D8F;">${tierBadge[s.tier]||''}</div>
        </div>
        <div style="display:flex;gap:4px;flex-wrap:wrap;margin-bottom:10px;">
          <span style="font-size:11px;background:var(--sur2);padding:3px 8px;border-radius:8px;">🛏 ${s.beds} bed</span>
          <span style="font-size:11px;background:var(--sur2);padding:3px 8px;border-radius:8px;">📶 ${s.wifi}Mbps</span>
          ${s.feat.slice(0,2).map(f=>`<span style="font-size:11px;background:var(--sur2);padding:3px 8px;border-radius:8px;">${f}</span>`).join('')}
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;margin-bottom:12px;">
          <div style="text-align:center;background:var(--sur2);border-radius:8px;padding:8px;">
            <div style="font-size:10px;color:var(--stone);">Nightly</div>
            <div style="font-size:12px;font-weight:700;">KES ${Number(s.nightly).toLocaleString()}</div>
          </div>
          <div style="text-align:center;background:var(--sur2);border-radius:8px;padding:8px;">
            <div style="font-size:10px;color:var(--stone);">Weekly</div>
            <div style="font-size:12px;font-weight:700;">KES ${Number(s.weekly).toLocaleString()}</div>
          </div>
          <div style="text-align:center;background:#E8F5E9;border-radius:8px;padding:8px;">
            <div style="font-size:10px;color:#1B4332;">Monthly</div>
            <div style="font-size:12px;font-weight:700;color:#1B4332;">KES ${Number(s.monthly).toLocaleString()}</div>
          </div>
        </div>
        <div style="font-size:11px;color:#2A9D8F;margin-bottom:10px;">✓ No cleaning fee on monthly stays</div>
        <div style="display:flex;gap:7px;">
          <button class="btn bg" style="flex:1;justify-content:center;font-size:12px;" onclick="T('WhatsApp enquiry sent to host!')">📱 WhatsApp</button>
          <button class="btn bp" style="flex:1;justify-content:center;font-size:12px;" onclick="openMpesaBooking('${s.id}')">Book → M-Pesa</button>
        </div>
      </div>
    </div>`).join('') || '<div style="color:var(--stone);font-size:13px;padding:20px 0;">No stays found for this guest type</div>';
}

function filterMediumStays(el, guest) {
  document.querySelectorAll('#stays-panel-medium .fb .fc').forEach(f => f.classList.remove('on'));
  el.classList.add('on');
  renderMediumStays(guest);
}

function openMpesaBooking(stayId) {
  _stayId = stayId; _mpType = 'stay';
  OM2('m-mpesa');
}

// Real host stats -- server/routes/stays_ext.js's GET /host-dashboard,
// /pricing-suggestion/:listing_id and /kra-report all already exist,
// auth-scoped to the requesting host's own listings/bookings; these three
// functions used to render fixed mock figures regardless of input. A host
// could genuinely have filed a fabricated KRA figure with Kenya Revenue
// Authority believing it reflected real income -- see the P1 report.
async function loadHostDashboard() {
  const set = (id,v) => { const el=document.getElementById(id); if(el) el.textContent=v; };
  // The Host tab is publicly reachable (not role-gated), but its stats are
  // real, per-host data -- an anonymous visitor has no token to fetch them
  // with, which is expected, not an error worth logging. Leave the "—"
  // placeholders already in the markup rather than firing a request that
  // can only ever come back 401 for this visitor.
  if (!localStorage.getItem('omari_token')) return;
  try {
    const res = await fetch('/api/stays/ext/host-dashboard', {
      headers: { Authorization: 'Bearer ' + localStorage.getItem('omari_token') },
    });
    const data = await res.json();
    if (!res.ok) { console.error('Failed to load host dashboard:', data.error); return; }
    const s = data.stats || {};
    set('hs-gross-month', 'KES ' + Number(s.gross_month || 0).toLocaleString());
    set('hs-net-month',   'KES ' + Number(s.net_month || 0).toLocaleString());
    set('hs-bookings',    String(s.bookings_month || 0));
    set('hs-occupancy',   Number(s.occupancy_pct || 0) + '%');
  } catch (err) {
    console.error('Failed to load host dashboard:', err);
  }
}

async function fetchPricingSuggestion() {
  const id = document.getElementById('dp-listing-id')?.value.trim();
  if (!id) { T('Enter a listing ID to check pricing'); return; }
  const set = (elId,v) => { const el=document.getElementById(elId); if(el) el.textContent=v; };
  try {
    const res = await fetch('/api/stays/ext/pricing-suggestion/' + encodeURIComponent(id), {
      headers: { Authorization: 'Bearer ' + localStorage.getItem('omari_token') },
    });
    const data = await res.json();
    if (!res.ok) { T(data.error || 'Unable to fetch pricing for that listing'); return; }
    const el = document.getElementById('dp-result');
    if (el) el.style.display = '';
    set('dp-your-rate',  'KES ' + Number(data.your_rate).toLocaleString());
    set('dp-market-avg', 'KES ' + Number(data.market_avg).toLocaleString());
    set('dp-suggested',  'KES ' + Number(data.suggested_rate).toLocaleString());
    const insEl = document.getElementById('dp-insight');
    if (insEl) insEl.innerHTML = data.insights?.below_market
      ? `⚠️ Your rate is <strong>${Math.abs(parseFloat(data.insights.pct_diff))}% below market</strong>. Raise to KES ${Number(data.suggested_rate).toLocaleString()} for an estimated KES ${Number(data.monthly_potential).toLocaleString()}/month at 42% occupancy.`
      : '✅ Your rate is competitive with the local market.';
  } catch (err) {
    console.error('Failed to fetch pricing suggestion:', err);
    T('Unable to reach the server — check your connection');
  }
}

async function generateKRAReport() {
  const year = document.getElementById('kra-year')?.value || new Date().getFullYear();
  const el = document.getElementById('kra-report-result');
  if (!el) return;
  el.style.display = '';
  el.innerHTML = '<div style="text-align:center;padding:20px;color:var(--stone);font-size:12.5px;">Loading…</div>';
  try {
    const res = await fetch('/api/stays/ext/kra-report?year=' + encodeURIComponent(year), {
      headers: { Authorization: 'Bearer ' + localStorage.getItem('omari_token') },
    });
    const data = await res.json();
    if (!res.ok) { el.style.display = 'none'; T(data.error || 'Unable to generate report'); return; }
    const s = data.summary;
    el.innerHTML = `
      <div style="background:var(--sur2);border-radius:10px;padding:14px;font-size:12.5px;">
        <div style="font-weight:700;margin-bottom:10px;font-size:13px;">📋 KRA Rental Income Summary — ${data.year}</div>
        <div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid var(--bdr);"><span style="color:var(--stone);">Gross Rental Income</span><strong>KES ${Number(s.gross_income).toLocaleString()}</strong></div>
        <div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid var(--bdr);"><span style="color:var(--stone);">OMARI Commission Deducted</span><strong style="color:#E63946;">- KES ${Number(s.platform_commission).toLocaleString()}</strong></div>
        <div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid var(--bdr);"><span style="color:var(--stone);">Net Income</span><strong style="color:#2A9D8F;">KES ${Number(s.net_income).toLocaleString()}</strong></div>
        <div style="display:flex;justify-content:space-between;padding:6px 0;"><span style="color:var(--stone);">Total Bookings</span><strong>${s.total_bookings}</strong></div>
        ${s.approaching_vat_threshold ? `<div style="font-size:11.5px;color:#E63946;font-weight:600;margin-top:8px;">⚠️ Approaching the KES ${Number(s.vat_threshold).toLocaleString()} VAT registration threshold.</div>` : ''}
        <div style="font-size:11.5px;color:var(--stone);margin-top:10px;padding-top:10px;border-top:1px solid var(--bdr);">${escapeHtml(data.kra_note)}</div>
        <button onclick="window.print()" style="margin-top:10px;width:100%;padding:9px;font-size:12px;background:var(--dark);color:var(--cream);border:none;border-radius:7px;cursor:pointer;font-weight:600;">🖨️ Print / Save as PDF</button>
      </div>`;
  } catch (err) {
    console.error('Failed to generate KRA report:', err);
    el.style.display = 'none';
    T('Unable to reach the server — check your connection');
  }
}

function copyDirectLink() {
  const link = 'omari.co.ke/stay/my-property-12';
  navigator.clipboard?.writeText(link).then(() => T('Direct booking link copied! Bookings through this link pay only 3% commission ✓'));
}
function shareDirectLinkWA() {
  window.open('https://wa.me/?text=Book+my+stay+directly+at+omari.co.ke/stay/my-property-12+%E2%80%94+M-Pesa+accepted%2C+instant+confirmation', '_blank');
}
function openListOnStays() { T('Opens the stays configuration panel — connect your listing ID to enable short/medium-term booking'); }
function openCorporateSignup() { T('Corporate account registration — our team will contact you within 24 hours with onboarding details'); }

// ═══════════════════════════════════════════════════════════════════════════
// SERVICES MARKETPLACE — Providers, Bookings, Emergency
// ═══════════════════════════════════════════════════════════════════════════

// PROV_FILTERS tracks the current search/skill/top-pro state so the three
// filter controls compose (e.g. "top pro" + a skill) instead of each one
// clobbering the others, then re-queries the real backend -- this directory
// used to filter a static MOCK_PROVIDERS array client-side; GET
// /api/services/market/providers already supports all of these server-side.
let PROV_FILTERS = { q: '', skill: '', top_pro: false };

function setSvcTab(tab) {
  // Reset on every tab switch, not just when a booking consumes it -- a
  // user who opens the Emergency tab then navigates away without finishing
  // that flow must not have the surge flag silently carry into an unrelated
  // later booking.
  _pendingEmergencyBooking = false;
  document.querySelectorAll('.svc-tab').forEach(t => {
    t.style.background = 'transparent';
    t.style.color = 'var(--stone)';
  });
  const active = document.getElementById('svtab-' + tab);
  if (active) { active.style.background = 'var(--sur)'; active.style.color = 'var(--dark)'; }
  ['book','providers','mybookings','emergency'].forEach(p => {
    const el = document.getElementById('svc-panel-' + p);
    if (el) el.style.display = p === tab ? '' : 'none';
  });
  if (tab === 'providers') loadProviders();
}

async function loadProviders() {
  const el = document.getElementById('g-provs');
  if (!el) return;
  el.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try {
    const qs = new URLSearchParams();
    if (PROV_FILTERS.q) qs.set('q', PROV_FILTERS.q);
    if (PROV_FILTERS.skill) qs.set('skill', PROV_FILTERS.skill);
    if (PROV_FILTERS.top_pro) qs.set('top_pro', 'true');
    const res = await fetch('/api/services/market/providers?' + qs.toString());
    const providers = res.ok ? await res.json() : [];
    renderProviders(providers, 'g-provs');
  } catch (err) {
    console.error('Failed to load providers:', err);
    el.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:40px;color:var(--stone);">Unable to load providers — check your connection.</div>';
  }
}

// Formerly the "Providers" tab's fake mock counterpart (SVCS/PROVS, the P0
// fake-payment flow) rendered the "Book a Service" tab's #g-svc grid.
// loadBookProviders() replaces that: it hits the same real endpoint as
// loadProviders() above and renders through the same renderProviders(),
// just into #g-svc, filtered by the category chips via SVC_BOOK_FILTERS
// (declared near the top of this file, before renderAll()'s first call).
// Best-effort mapping from the Book tab's category chips onto the real
// skill values the provider marketplace already filters on (see the
// #prov-skill-filter <select> on the Providers tab) -- 'all' and any
// category with no clean 1:1 skill match falls back to no filter (show
// everyone) rather than guessing a wrong category.
const SVC_CATEGORY_SKILL = {
  all: '', plumbing: 'plumbing', electrical: 'electrical', cleaning: 'cleaning',
  carpentry: 'carpentry', landscaping: 'landscaping', security: 'security_cctv',
};
async function loadBookProviders() {
  const el = document.getElementById('g-svc');
  if (!el) return;
  el.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try {
    const qs = new URLSearchParams();
    if (SVC_BOOK_FILTERS.skill) qs.set('skill', SVC_BOOK_FILTERS.skill);
    const res = await fetch('/api/services/market/providers?' + qs.toString());
    const providers = res.ok ? await res.json() : [];
    renderProviders(providers, 'g-svc');
  } catch (err) {
    console.error('Failed to load providers:', err);
    el.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:40px;color:var(--stone);">Unable to load providers — check your connection.</div>';
  }
}
window.loadBookProviders = loadBookProviders;

function renderProviders(providers, targetId) {
  const el = document.getElementById(targetId || 'g-provs');
  if (!el) return;
  if (!providers.length) {
    el.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:40px;color:var(--stone);">No providers match yet.</div>';
    return;
  }
  el.innerHTML = providers.map(raw => {
    const p = {
      ...raw,
      name: escapeHtml(raw.name),
      location: escapeHtml(raw.location || ''),
      skills: (Array.isArray(raw.skills) ? raw.skills : []).map(escapeHtml),
      bio: escapeHtml(raw.bio || ''),
    };
    return `
    <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:16px;">
      <div style="display:flex;align-items:center;gap:12px;margin-bottom:12px;">
        <div style="width:48px;height:48px;border-radius:50%;background:#2A9D8F;display:flex;align-items:center;justify-content:center;font-size:16px;font-weight:700;color:#fff;flex-shrink:0;">${p.name.split(' ').map(w=>w[0]).slice(0,2).join('')}</div>
        <div style="flex:1;">
          <div style="font-size:13.5px;font-weight:700;">${p.name}</div>
          <div style="font-size:12px;color:var(--stone);">${p.skills.join(', ')}${p.location ? ' · '+p.location : ''}</div>
          <div style="font-size:12px;">⭐ ${Number(p.rating||0).toFixed(1)} · ${p.jobs_completed||0} jobs</div>
        </div>
        ${p.top_pro ? '<div style="font-size:10px;background:#C8A84B;color:#fff;padding:3px 8px;border-radius:8px;font-weight:700;align-self:flex-start;">TOP PRO</div>' : ''}
      </div>
      ${p.bio ? `<div style="font-size:12px;color:var(--stone);margin-bottom:12px;line-height:1.5;">${p.bio}</div>` : ''}
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;font-size:12.5px;">
        <span style="color:var(--stone);">From KES ${Number(p.hourly_rate||0).toLocaleString()}/hr</span>
        <span style="color:${p.available?'#2A9D8F':'#E63946'};font-weight:600;">${p.available?'✓ Available':'Busy'}</span>
      </div>
      <div style="display:flex;gap:7px;">
        <button class="btn bg" style="flex:1;justify-content:center;font-size:12px;" onclick='contactProvider(${JSON.stringify(raw).replace(/'/g,"&#39;")})'>📱 Contact</button>
        <button class="btn bp" style="flex:1;justify-content:center;font-size:12px;" onclick='bookProvider(${JSON.stringify(raw).replace(/'/g,"&#39;")})'>Book Now</button>
      </div>
    </div>`;
  }).join('');
}

function filterProviders(q) {
  PROV_FILTERS.q = q;
  loadProviders();
}
function filterProvidersBySkill(skill) {
  PROV_FILTERS.skill = skill;
  loadProviders();
}
function filterTopPros(checked) {
  PROV_FILTERS.top_pro = checked;
  loadProviders();
}
function filterSvcs(el, cat) {
  document.querySelectorAll('#svc-panel-book .fb .fc').forEach(f => f.classList.remove('on'));
  el.classList.add('on');
  SVC_BOOK_FILTERS.skill = SVC_CATEGORY_SKILL[cat] || '';
  loadBookProviders();
}
// ── Real service request flow (creates an actual service_bookings row) ──
let _rqProvider = null;
let _rqBookingId = null;
let _rqQuotedAmount = null;
let _rqPickupCoords = null; // {lat,lng} once the customer picks a precise place -- see initServiceRequestAutocomplete/useCurrentLocationForRequest
let _rqAutocompleteInited = false;

function bookProvider(p) {
  if (!p) return;
  if (!window.currentUser) { T('Please sign in to request a service'); SP('signin'); return; }
  _rqProvider = p;
  _rqBookingId = null;
  _rqQuotedAmount = null;
  _rqPickupCoords = null;

  document.getElementById('svcrq-avatar').textContent = (p.name || '?').split(' ').map(w => w[0]).slice(0, 2).join('').toUpperCase();
  document.getElementById('svcrq-provider-name').textContent = p.name;
  document.getElementById('svcrq-provider-meta').textContent = (p.location ? p.location + ' · ' : '') + 'From KES ' + Number(p.hourly_rate || 0).toLocaleString() + '/hr';

  const skills = Array.isArray(p.skills) ? p.skills : [];
  const catSel = document.getElementById('svcrq-category');
  catSel.innerHTML = skills.length
    ? skills.map(s => `<option value="${escapeHtml(s)}">${escapeHtml(String(s).charAt(0).toUpperCase() + String(s).slice(1))}</option>`).join('')
    : '<option value="other">Other</option>';

  document.getElementById('svcrq-description').value = '';
  document.getElementById('svcrq-location').value = '';
  document.getElementById('svcrq-datetime').value = '';
  document.getElementById('svcrq-hours').value = 2;
  // Pre-check the emergency surge box only when this Book Now came from the
  // real Emergency-tab dispatch (openEmergencyBooking); consumed once so an
  // unrelated normal booking right after doesn't inherit it by accident.
  document.getElementById('svcrq-emergency').checked = _pendingEmergencyBooking;
  _pendingEmergencyBooking = false;
  document.getElementById('svcrq-form').style.display = '';
  document.getElementById('svcrq-result').style.display = 'none';
  OM2('m-request-service');
  initServiceRequestAutocomplete();

  // If the customer picks a precise place (autocomplete or the location
  // button) and then manually retypes over it without picking a new
  // suggestion, the stale coordinates must not silently ride along with
  // whatever text is now showing -- setting .value programmatically (as both
  // of those do) never fires 'input', only a real keystroke does, so this
  // only clears on a genuine manual edit.
  const locInput = document.getElementById('svcrq-location');
  if (locInput && !locInput.dataset.rqClearBound) {
    locInput.addEventListener('input', function () { _rqPickupCoords = null; });
    locInput.dataset.rqClearBound = '1';
  }
}
window.bookProvider = bookProvider;

// A pure enhancement over the plain text field -- if Places isn't loaded yet
// (script still downloading, or no VITE_GOOGLE_MAPS_KEY configured at all),
// the field just stays a normal text input, exactly as it always has been.
// Attached once and left on the input permanently rather than re-created on
// every bookProvider() call.
function initServiceRequestAutocomplete() {
  if (_rqAutocompleteInited) return;
  if (typeof google === 'undefined' || !google.maps || !google.maps.places) return;
  const input = document.getElementById('svcrq-location');
  if (!input) return;
  const autocomplete = new google.maps.places.Autocomplete(input, {
    componentRestrictions: { country: 'ke' },
    fields: ['geometry', 'formatted_address'],
  });
  autocomplete.addListener('place_changed', function () {
    const place = autocomplete.getPlace();
    if (place && place.geometry && place.geometry.location) {
      _rqPickupCoords = { lat: place.geometry.location.lat(), lng: place.geometry.location.lng() };
    }
  });
  _rqAutocompleteInited = true;
}

// Typing manually and picking nothing from the dropdown still works exactly
// as before (just no precise pin captured) -- this button is the explicit,
// opt-in shortcut for "I'm requesting this for right where I'm standing",
// never assumed automatically, so it can't mis-place a booking made on
// someone else's behalf or for a different address entirely.
function useCurrentLocationForRequest() {
  if (!navigator.geolocation) { T('Your browser does not support location access'); return; }
  const btn = document.getElementById('svcrq-use-location-btn');
  if (btn) { btn.disabled = true; btn.textContent = '📍 Locating…'; }
  navigator.geolocation.getCurrentPosition(function (pos) {
    _rqPickupCoords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
    const input = document.getElementById('svcrq-location');
    if (typeof google !== 'undefined' && google.maps && google.maps.Geocoder) {
      new google.maps.Geocoder().geocode({ location: _rqPickupCoords }, function (results, status) {
        if (input) input.value = (status === 'OK' && results[0]) ? results[0].formatted_address : (pos.coords.latitude.toFixed(5) + ', ' + pos.coords.longitude.toFixed(5));
        if (btn) { btn.disabled = false; btn.textContent = '📍 Use my current location'; }
      });
    } else {
      if (input) input.value = pos.coords.latitude.toFixed(5) + ', ' + pos.coords.longitude.toFixed(5);
      if (btn) { btn.disabled = false; btn.textContent = '📍 Use my current location'; }
    }
  }, function () {
    T('Unable to get your location — check your browser\'s location permission');
    if (btn) { btn.disabled = false; btn.textContent = '📍 Use my current location'; }
  }, { enableHighAccuracy: true, timeout: 10000 });
}
window.useCurrentLocationForRequest = useCurrentLocationForRequest;

async function submitServiceRequest() {
  const service_category = document.getElementById('svcrq-category')?.value;
  const description = document.getElementById('svcrq-description')?.value.trim();
  const location = document.getElementById('svcrq-location')?.value.trim();
  const scheduled_at = document.getElementById('svcrq-datetime')?.value;
  const estimated_hours = Number(document.getElementById('svcrq-hours')?.value) || 2;
  const emergency = document.getElementById('svcrq-emergency')?.checked || false;
  if (!location || !scheduled_at) { T('Location and date/time are required'); return; }

  const btn = document.getElementById('svcrq-submit-btn');
  if (btn) { btn.disabled = true; btn.textContent = 'Sending…'; }
  try {
    const res = await fetch('/api/services/market/bookings', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + localStorage.getItem('omari_token') },
      body: JSON.stringify({
        provider_id: _rqProvider.id, service_category, description, location, scheduled_at, estimated_hours, emergency,
        pickup_lat: _rqPickupCoords ? _rqPickupCoords.lat : null, pickup_lng: _rqPickupCoords ? _rqPickupCoords.lng : null,
      }),
    });
    const data = await res.json();
    if (!res.ok) { T(data.error || 'Unable to send request'); return; }
    _rqBookingId = data.id;
    _rqQuotedAmount = data.quoted_amount;

    document.getElementById('svcrq-form').style.display = 'none';
    document.getElementById('svcrq-result').style.display = '';
    document.getElementById('svcrq-result-title').textContent = 'Request sent ✓';
    const payBlock = document.getElementById('svcrq-pay-block');
    if (_rqQuotedAmount) {
      document.getElementById('svcrq-result-msg').textContent = `${_rqProvider.name} has been notified. Quoted: KES ${Number(_rqQuotedAmount).toLocaleString()}.`;
      document.getElementById('svcrq-pay-amount').textContent = 'KES ' + Number(_rqQuotedAmount).toLocaleString();
      document.getElementById('svcrq-pay-phone').value = (window.currentUser && window.currentUser.phone) || '';
      payBlock.style.display = '';
    } else {
      document.getElementById('svcrq-result-msg').textContent = `${_rqProvider.name} will confirm a quote shortly. You'll be able to pay once it's set.`;
      payBlock.style.display = 'none';
    }
  } catch (err) {
    console.error(err);
    T('Unable to reach the server — check your connection');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Send Request'; }
  }
}
window.submitServiceRequest = submitServiceRequest;

function payForServiceRequest() {
  const phone = document.getElementById('svcrq-pay-phone')?.value.trim();
  if (!phone) { T('Enter the phone number to charge'); return; }
  if (!_rqBookingId || !_rqQuotedAmount) return;
  CM('m-request-service');
  startStkPayment({
    sourceTable: 'service_bookings', sourceId: _rqBookingId, phone, amount: _rqQuotedAmount,
    description: (_rqProvider && _rqProvider.name) ? 'Service — ' + _rqProvider.name : 'Service payment',
    successMessage: 'Payment confirmed! Your service booking is paid.',
    onSuccess: function() { if (typeof loadMyServiceBookings === 'function') loadMyServiceBookings(); },
  });
}
window.payForServiceRequest = payForServiceRequest;
function openJoinAsProvider() {
  T('Provider registration — complete your profile and our team will vet your qualifications within 48 hours');
}

// Real emergency dispatch -- previously just a toast claiming a provider was
// on the way while nothing happened (see the P1 report). The real booking
// route (POST /api/services/market/bookings) already applies the genuine
// 50% emergency surge when emergency:true is sent (services_market.js), and
// bookProvider()/submitServiceRequest() already are the real request flow --
// this just routes the Emergency tab's four category buttons into that real
// flow instead of a fake success message. Auto-picking the single nearest
// available provider doesn't exist yet (a real matching step, not just
// wiring); until it does, this shows the customer the same real, filtered
// provider list the Providers tab already has and lets them pick, with the
// emergency surge pre-checked for whichever one they choose.
const EMERGENCY_CATEGORY_SKILL = { plumbing: 'plumbing', electrical: 'electrical', security: 'security_cctv', pest: 'pest_control' };
let _pendingEmergencyBooking = false;
function openEmergencyBooking(category) {
  const labels = { plumbing:'Emergency Plumbing', electrical:'Emergency Electrical', security:'Security Issue', pest:'Pest Emergency' };
  const skill = EMERGENCY_CATEGORY_SKILL[category] || '';
  if (!window.currentUser) { T('Please sign in to request emergency service'); SP('signin'); return; }
  _pendingEmergencyBooking = true;
  T(`Showing available ${labels[category] || category} providers now — pick one to send an emergency request (50% surge applies).`);
  setSvcTab('providers');
  PROV_FILTERS.skill = skill;
  const sel = document.getElementById('prov-skill-filter');
  if (sel) sel.value = skill;
  loadProviders();
}

// Init on first load — render pipeline if agent dashboard is visible
(function initCRM() {
  // Pre-populate lead select in viewings
  // Done lazily when tab opens
})();

// ══════════════════════════════════════════════════════════════
// FIX 1: MISSING WINDOW EXPORTS — all functions used in HTML
// ══════════════════════════════════════════════════════════════
window.setCRMTab            = setCRMTab;
window.setSvcTab            = setSvcTab;
window.filterMediumStays    = filterMediumStays;
window.mapFilter            = mapFilter;
window.mapViewToggle        = mapViewToggle;
window.mapSearchPlace       = mapSearchPlace;
window.closeLandlordPortal  = closeLandlordPortal;
window.togglePortalSidebar  = togglePortalSidebar;
window.closeAgentPortal     = closeAgentPortal;
window.agpSearchLeads       = agpSearchLeads;
window.openLandlordPortalFromHome = openLandlordPortalFromHome;
window.scheduleViewing      = scheduleViewing;
window.recordCommission     = recordCommission;
window.markViewingStatus    = markViewingStatus;
window.filterLeads          = filterLeads;
window.filterLeadsByStage   = filterLeadsByStage;
window.filterLeadsBySource  = filterLeadsBySource;
window.openLeadDetail       = openLeadDetail;
window.openAddLeadModal     = openAddLeadModal;
window.submitNewLead        = submitNewLead;
window.calcCommissionPreview= calcCommissionPreview;
window.openNotifications    = openNotifications;
window.clearAllNotifs       = clearAllNotifs;
window.handleNotif          = handleNotif;
window.openAbout            = openAbout;
window.renderDestinations   = renderDestinations;
window.fetchPricingSuggestion = fetchPricingSuggestion;
window.generateKRAReport    = generateKRAReport;
window.copyDirectLink       = copyDirectLink;
window.shareDirectLinkWA    = shareDirectLinkWA;
window.loadHostDashboard    = loadHostDashboard;
window.renderKanban         = renderKanban;
window.renderLeadsList      = renderLeadsList;
window.renderViewings       = renderViewings;
window.renderCommissions    = renderCommissions;
window.renderPerformance    = renderPerformance;
window.moveLeadForward      = moveLeadForward;
window.waLeadChat           = waLeadChat;
window.panToProperty        = panToProperty;
window.openMpesaBooking     = openMpesaBooking;
window.filterMediumStays    = filterMediumStays;
window.openListOnStays      = openListOnStays;
window.openCorporateSignup  = openCorporateSignup;

// ══════════════════════════════════════════════════════════════
// FIX 3: LANDLORD PORTAL — "Assign Plumber/Electrician" should
//         navigate to the Services page and highlight the right provider
// ══════════════════════════════════════════════════════════════

// Map maintenance problem keywords → service skill
var PROBLEM_SERVICE_MAP = {
  'leaking pipe':       'plumbing',
  'pipe':               'plumbing',
  'water':              'plumbing',
  'bathroom':           'plumbing',
  'plumbing':           'plumbing',
  'electrical':         'electrical',
  'electric':           'electrical',
  'power':              'electrical',
  'wiring':             'electrical',
  'cctv':               'electrical',
  'socket':             'electrical',
  'window':             'carpentry',
  'door':               'carpentry',
  'furniture':          'carpentry',
  'carpentry':          'carpentry',
  'garden':             'landscaping',
  'gate':               'landscaping',
  'lawn':               'landscaping',
  'security':           'security',
  'alarm':              'security',
  'cleaning':           'cleaning',
  'clean':              'cleaning',
  'fumigation':         'cleaning',
  'pest':               'cleaning',
  'paint':              'carpentry',
  'pool':               'cleaning',
};

var SERVICE_SKILL_NAMES = {
  'plumbing':    'Plumbing',
  'electrical':  'Electrical',
  'carpentry':   'Carpentry & Joinery',
  'landscaping': 'Landscaping',
  'security':    'Security',
  'cleaning':    'Cleaning',
};

/**
 * Interprets a problem description and navigates to the matching
 * service provider on the Services page.
 * @param {string} problemText  - description of the issue
 */
function assignProviderForProblem(problemText) {
  var lower = (problemText || '').toLowerCase();
  var detectedSkill = null;

  // Try keyword match
  var keys = Object.keys(PROBLEM_SERVICE_MAP);
  for (var i = 0; i < keys.length; i++) {
    if (lower.indexOf(keys[i]) !== -1) {
      detectedSkill = PROBLEM_SERVICE_MAP[keys[i]];
      break;
    }
  }

  if (!detectedSkill) {
    // Generic fallback — just go to services
    closeLandlordPortal();
    SP('services');
    setSvcTab('providers');
    T('Service providers loaded — select the right specialist');
    return;
  }

  var skillLabel = SERVICE_SKILL_NAMES[detectedSkill] || detectedSkill;

  // Close portal and navigate to services → providers tab, pre-filtered
  closeLandlordPortal();
  SP('services');
  setTimeout(function () {
    setSvcTab('providers');
    // Filter providers list to matching skill
    filterProvidersBySkill(detectedSkill);
    // Also highlight / toast
    T('🔧 Showing ' + skillLabel + ' providers for your maintenance issue');

    // Scroll the first matching provider into view
    setTimeout(function () {
      var provCards = document.querySelectorAll('#g-provs > div');
      if (provCards.length) {
        provCards[0].style.outline = '2px solid var(--gold)';
        provCards[0].scrollIntoView({ behavior: 'smooth', block: 'center' });
        setTimeout(function () { provCards[0].style.outline = ''; }, 3000);
      }
    }, 200);
  }, 200);
}

// Expose to global scope
window.assignProviderForProblem = assignProviderForProblem;

// ldpRenderMaintFull already renders real /api/maintenance data with the
// smart "Find Provider" routing folded in (see its definition above) --
// this used to be a second function that overwrote it with fake data on a
// setTimeout race. Kept as an alias so the two "Fixed"-suffix call sites
// below still resolve.
function ldpRenderMaintFullFixed() { ldpRenderMaintFull(); }
window.ldpRenderMaintFull = ldpRenderMaintFullFixed;


// ══════════════════════════════════════════════════════════════
// FIX 4: AI ASSISTANT — Answer about ALL app data, not just properties
// ══════════════════════════════════════════════════════════════

// The assistant's reply text is generated by src/js/ai-assistant.js, which is
// pure and unit-tested (tests/ai-assistant.test.js). This function is just the
// bridge: it collects whatever real data this session actually holds, plus the
// signed-in role, and hands both over.
//
// It used to be ~190 lines of keyword branches that answered Stays/Agents/Land
// out of the hardcoded PROPS/AGENTS demo objects -- naming fictional properties
// at fictional prices to real users -- and quoted market percentages OMARI has
// never measured. It also had no role check of its own, despite being reachable
// from the public homepage chat tile, so the landlord and CRM branches answered
// for anyone who found the right keyword. Both problems are fixed in the module.

// Real listings this session has actually loaded, by type. REAL_PROPERTIES_CACHE
// is filled by loadListingsGrid()/renderWish()/loadCRMData() as the user browses,
// so this is genuine inventory -- never the PROPS demo set. When it is empty the
// module says so honestly instead of substituting samples.
function realListingsOfType(type) {
  return Object.keys(REAL_PROPERTIES_CACHE)
    .map(function (k) { return REAL_PROPERTIES_CACHE[k]; })
    .filter(function (r) { return r && r.type === type; });
}

function getAIReplyFull(q) {
  return buildAIReply(q, {
    role: (window.currentUser && window.currentUser.role) || null,
    landlord: {
      tenants:     LDP_TENANTS,
      rent:        LDP_RENT,
      maintenance: LDP_MAINTENANCE,
      properties:  LDP_PROPERTIES,
      overview:    LDP_OVERVIEW,
      propTitle:   ldpPropTitle,
    },
    crm: {
      leads:       CRM_LEADS,
      stages:      CRM_STAGES,
      viewings:    CRM_VIEWINGS,
      commissions: CRM_COMMISSIONS,
    },
    listings: {
      stays: realListingsOfType('stay'),
      land:  realListingsOfType('land'),
    },
    agents: REAL_AGENTS_CACHE,
  });
}

window.getAIReply = getAIReplyFull;

function sendAIMsg() {
  var inp = document.getElementById('ai-input');
  if (!inp || !inp.value.trim()) return;
  var msg = inp.value.trim();
  inp.value = '';
  var box = document.getElementById('ai-msgs');
  if (!box) return;

  var userDiv = document.createElement('div');
  userDiv.style.cssText = 'align-self:flex-end;background:var(--dark);color:var(--cream);border-radius:10px;padding:10px 14px;font-size:13.5px;max-width:85%;line-height:1.6;';
  userDiv.textContent = msg;
  box.appendChild(userDiv);
  box.scrollTop = box.scrollHeight;

  var typing = document.createElement('div');
  typing.style.cssText = 'align-self:flex-start;background:var(--sur2);border-radius:10px;padding:10px 14px;font-size:13px;color:var(--stone);';
  typing.textContent = 'OMARI AI is thinking…';
  box.appendChild(typing);
  box.scrollTop = box.scrollHeight;

  setTimeout(function () {
    typing.remove();
    var reply = getAIReplyFull(msg);
    var aiDiv = document.createElement('div');
    aiDiv.style.cssText = 'align-self:flex-start;background:var(--sur2);border-radius:10px;padding:11px 14px;font-size:13.5px;color:var(--dark);max-width:88%;line-height:1.6;';
    aiDiv.innerHTML = reply;
    box.appendChild(aiDiv);
    box.scrollTop = box.scrollHeight;
  }, 900);
}
window.sendAIMsg = sendAIMsg;

// ══════════════════════════════════════════════════════════════
// "My Bookings" tab in Services — real service_bookings data via
// GET /api/services/market/bookings, with real actions (Pay Now, Cancel,
// Review) wired to the same routes the provider dashboard and the STK
// modal already use. Replaces an older client-only mock array that only
// ever recorded the separate category quick-book flow's fake payments.
// ══════════════════════════════════════════════════════════════
function svcBookingStatusBadge(status) {
  var colors = { pending: '#C8A84B', confirmed: '#2563EB', in_progress: '#2563EB', completed: '#2A9D8F', cancelled: '#8B8880' };
  var labels = { pending: 'Pending', confirmed: 'Confirmed', in_progress: 'In Progress', completed: 'Completed', cancelled: 'Cancelled' };
  return '<span style="font-size:11px;background:' + colors[status] + '1F;color:' + colors[status] + ';padding:3px 10px;border-radius:10px;font-weight:600;">' + (labels[status] || status) + '</span>';
}

async function loadMyServiceBookings() {
  var el = document.getElementById('svc-panel-mybookings');
  if (!el) return;
  el.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Loading…</div>';
  try {
    var res = await fetch('/api/services/market/bookings', { headers: { Authorization: 'Bearer ' + localStorage.getItem('omari_token') } });
    var rows = res.ok ? await res.json() : [];
    renderMyServiceBookings(rows);
  } catch (err) {
    console.error('Failed to load service bookings:', err);
    el.innerHTML = '<div style="text-align:center;padding:40px;color:var(--stone);">Unable to load your bookings — check your connection.</div>';
  }
}

function renderMyServiceBookings(rows) {
  var el = document.getElementById('svc-panel-mybookings');
  if (!el) return;
  if (!rows.length) {
    el.innerHTML = '<div style="text-align:center;padding:40px 20px;">'
      + '<div style="font-size:48px;margin-bottom:12px;">📋</div>'
      + '<div style="font-size:14px;font-weight:600;color:var(--dark);margin-bottom:6px;">No bookings yet</div>'
      + '<div style="font-size:13px;color:var(--stone);margin-bottom:18px;">Book a service to see it here</div>'
      + '<button class="btn bp" onclick="setSvcTab(\'providers\')">Browse Providers</button>'
      + '</div>';
    return;
  }
  el.innerHTML = rows.map(function(b) {
    var dt = b.scheduled_at ? new Date(b.scheduled_at) : null;
    var when = dt ? dt.toLocaleDateString('en-KE', { weekday: 'short', month: 'short', day: 'numeric' }) + ' ' + dt.toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit' }) : 'Unscheduled';
    var amount = b.final_amount || b.quoted_amount;
    var canPay = ['pending', 'confirmed', 'in_progress'].includes(b.status) && b.payment_status !== 'paid' && Number(b.quoted_amount) > 0;
    var canCancel = ['pending', 'confirmed'].includes(b.status);
    var canReview = b.status === 'completed' && !b.rating;
    var canTrack = ['confirmed', 'in_progress'].includes(b.status);
    return '<div style="background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:14px;margin-bottom:10px;">'
      + '<div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;">'
        + '<div><div style="font-size:13px;font-weight:600;">' + escapeHtml((b.service_category||'').charAt(0).toUpperCase() + (b.service_category||'').slice(1)) + (b.description ? ' — ' + escapeHtml(b.description) : '') + '</div>'
        + '<div style="font-size:12px;color:var(--stone);margin-top:2px;">' + escapeHtml(b.location || '') + ' · ' + when + '</div></div>'
        + '<div style="text-align:right;">' + svcBookingStatusBadge(b.status) + '<div style="font-size:13px;font-weight:700;margin-top:4px;">' + (amount ? 'KES ' + Number(amount).toLocaleString() : 'Awaiting quote') + '</div>'
        + (b.payment_status === 'paid' ? '<div style="font-size:10.5px;color:#2A9D8F;font-weight:600;">✓ Paid</div>' : '') + '</div>'
      + '</div>'
      + (canPay || canCancel || canReview || canTrack ? '<div style="display:flex;gap:7px;margin-top:10px;flex-wrap:wrap;">'
        + (canTrack ? '<button class="btn bp" style="font-size:11.5px;" onclick="openTracking(' + b.id + ')">📍 Track Provider</button>' : '')
        + (canPay ? '<button class="btn bp" style="font-size:11.5px;" onclick="paySvcBooking(' + b.id + ',' + b.quoted_amount + ',\'' + escapeHtml(b.service_category||'') + '\')">Pay Now</button>' : '')
        + (canCancel ? '<button class="btn bg" style="font-size:11.5px;" onclick="cancelSvcBooking(' + b.id + ')">Cancel</button>' : '')
        + (canReview ? '<button class="btn bg" style="font-size:11.5px;" onclick="reviewSvcBooking(' + b.id + ')">Leave a Review</button>' : '')
      + '</div>' : '')
    + '</div>';
  }).join('');
}

function paySvcBooking(id, quotedAmount, category) {
  var phone = prompt('Phone number to charge (M-Pesa):', (window.currentUser && window.currentUser.phone) || '');
  if (!phone) return;
  startStkPayment({
    sourceTable: 'service_bookings', sourceId: id, phone: phone.trim(), amount: quotedAmount,
    description: 'Service — ' + category, successMessage: 'Payment confirmed! Your service booking is paid.',
    onSuccess: loadMyServiceBookings,
  });
}
window.paySvcBooking = paySvcBooking;

async function cancelSvcBooking(id) {
  if (!confirm('Cancel this service request?')) return;
  try {
    var res = await fetch('/api/services/market/bookings/' + id + '/status', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + localStorage.getItem('omari_token') },
      body: JSON.stringify({ status: 'cancelled' }),
    });
    var data = await res.json();
    if (!res.ok) { T(data.error || 'Unable to cancel'); return; }
    T('Booking cancelled');
    loadMyServiceBookings();
  } catch (err) { console.error(err); T('Unable to reach the server — check your connection'); }
}
window.cancelSvcBooking = cancelSvcBooking;

async function reviewSvcBooking(id) {
  var rating = Number(prompt('Rate this provider 1-5 stars:', '5'));
  if (!rating || rating < 1 || rating > 5) { T('Enter a rating from 1 to 5'); return; }
  var review = prompt('Leave a short review (optional):', '') || '';
  try {
    var res = await fetch('/api/services/market/bookings/' + id + '/review', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + localStorage.getItem('omari_token') },
      body: JSON.stringify({ rating, review }),
    });
    var data = await res.json();
    if (!res.ok) { T(data.error || 'Unable to submit review'); return; }
    T('Review submitted! Thank you ⭐');
    loadMyServiceBookings();
  } catch (err) { console.error(err); T('Unable to reach the server — check your connection'); }
}
window.reviewSvcBooking = reviewSvcBooking;

// ── Live Provider Tracking Map ──────────────────────────────────────────────
// Uber-style: a real socket.io channel streams the assigned provider's GPS
// position while a job is confirmed/in_progress, rendered as a moving marker
// with a real driving route + ETA. Separate from the big Nairobi listings map
// (#gmap/omariMap) elsewhere in this file.
var _trackMap = null, _trackProviderMarker = null, _trackPickupMarker = null,
    _trackDirRenderer = null, _trackDirService = null, _lastRouteAt = 0,
    _trackingBookingId = null, _liveSocket = null;

function initTrackMap(booking) {
  var el = document.getElementById('track-map');
  if (!el || typeof google === 'undefined' || !google.maps) {
    if (el) el.innerHTML = '<div style="display:flex;align-items:center;justify-content:center;height:100%;color:var(--stone);font-size:13px;">Map unavailable</div>';
    return;
  }
  _trackMap = new google.maps.Map(el, { center: { lat: -1.2921, lng: 36.8219 }, zoom: 13, disableDefaultUI: true, zoomControl: true });
  _trackDirService = new google.maps.DirectionsService();
  _trackDirRenderer = new google.maps.DirectionsRenderer({
    map: _trackMap, suppressMarkers: true,
    polylineOptions: { strokeColor: '#C8A84B', strokeWeight: 4 },
  });

  // Prefer the real pin captured at request time (Places Autocomplete or
  // "Use my current location" -- see submitServiceRequest) over geocoding;
  // only a booking made before that existed, or where the customer skipped
  // both options, falls back to geocoding the free-text location here, which
  // only ever resolves to a vague neighborhood centroid, not the actual job site.
  if (booking.pickup_lat && booking.pickup_lng) {
    var pos = { lat: Number(booking.pickup_lat), lng: Number(booking.pickup_lng) };
    _trackPickupMarker = new google.maps.Marker({ position: pos, map: _trackMap, label: { text: '🏠', fontSize: '18px' }, title: 'Job location' });
    _trackMap.setCenter(pos);
    if (booking.provider && booking.provider.current_lat && booking.provider.current_lng) {
      updateProviderMarker(booking.provider.current_lat, booking.provider.current_lng);
    }
  } else if (booking.location && google.maps.Geocoder) {
    new google.maps.Geocoder().geocode({ address: booking.location + ', Kenya' }, function(results, status) {
      if (status === 'OK' && results[0]) {
        var pos = results[0].geometry.location;
        _trackPickupMarker = new google.maps.Marker({ position: pos, map: _trackMap, label: { text: '🏠', fontSize: '18px' }, title: 'Job location' });
        _trackMap.setCenter(pos);
        if (booking.provider && booking.provider.current_lat && booking.provider.current_lng) {
          updateProviderMarker(booking.provider.current_lat, booking.provider.current_lng);
        }
      }
    });
  }
  if (booking.provider && booking.provider.current_lat && booking.provider.current_lng) {
    updateProviderMarker(booking.provider.current_lat, booking.provider.current_lng);
  }
}

function updateProviderMarker(lat, lng) {
  if (!_trackMap) return;
  var pos = { lat: Number(lat), lng: Number(lng) };
  if (!_trackProviderMarker) {
    _trackProviderMarker = new google.maps.Marker({ position: pos, map: _trackMap, label: { text: '🔧', fontSize: '16px' }, title: 'Your provider' });
  } else {
    _trackProviderMarker.setPosition(pos);
  }
  _trackMap.panTo(pos);

  // Redraw the route + ETA at most every 20s to keep Directions API calls sane.
  var now = Date.now();
  if (_trackPickupMarker && _trackDirService && (now - _lastRouteAt > 20000)) {
    _lastRouteAt = now;
    _trackDirService.route({
      origin: pos, destination: _trackPickupMarker.getPosition(), travelMode: google.maps.TravelMode.DRIVING,
    }, function(result, status) {
      if (status === 'OK') {
        _trackDirRenderer.setDirections(result);
        var etaEl = document.getElementById('tpc-eta');
        if (etaEl && result.routes[0] && result.routes[0].legs[0]) {
          etaEl.innerHTML = '<strong>' + result.routes[0].legs[0].duration.text + '</strong>ETA';
        }
      }
    });
  }
}

function getLiveSocket() {
  if (_liveSocket) return _liveSocket;
  var token = localStorage.getItem('omari_token');
  if (!token || typeof io === 'undefined') return null;
  _liveSocket = io({ auth: { token: token } });
  _liveSocket.on('booking:status', function(data) {
    if (_trackingBookingId === data.bookingId) applyTrackStatus(data);
  });
  _liveSocket.on('provider:location', function(data) {
    if (_trackingBookingId === data.bookingId) updateProviderMarker(data.lat, data.lng);
  });
  // Ops board real-time refresh (see routes/ops.js / sockets/index.js
  // 'ops' room). A full re-render is cheap here -- the board is a handful
  // of admin-only work items, not a high-volume feed -- so there's no need
  // for the kind of targeted DOM patching the map/tracking code above does.
  _liveSocket.on('workitem:update', function(){ if (opsPageActive()) renderOps(); });
  _liveSocket.on('workitem:event',  function(){ if (opsPageActive()) renderOps(); });
  return _liveSocket;
}
window.getLiveSocket = getLiveSocket;

function opsPageActive() {
  // Ops Board is now an in-place admin-portal section (#ad-section-ops), not
  // its own top-level .page -- active only means something while the portal
  // itself is open, otherwise a stale .active class from a previous visit
  // would report "active" even with the whole dashboard closed.
  var el = document.getElementById('ad-section-ops');
  return !!(document.body.classList.contains('admin-mode') && el && el.classList.contains('active'));
}

// Opens the tracking modal for a booking: joins its socket room, fetches its
// current state for the map's starting position, then live socket events
// (booking:status / provider:location) take over from there.
async function openTracking(bookingId) {
  _trackingBookingId = bookingId;
  OM2('m-track');
  document.getElementById('track-status').innerHTML = trackStatusLabel('pending');
  document.getElementById('track-provider-card').style.display = 'none';

  var sock = getLiveSocket();
  if (sock) sock.emit('booking:join', bookingId);

  try {
    var res = await fetch('/api/services/market/bookings/' + bookingId, { headers: { Authorization: 'Bearer ' + localStorage.getItem('omari_token') } });
    var b = await res.json();
    if (res.ok) {
      applyTrackStatus({ bookingId: bookingId, status: b.status, provider: b.provider });
      initTrackMap(b);
    }
  } catch (err) { console.error('Failed to load booking for tracking:', err); }
}
window.openTracking = openTracking;

function closeTracking() {
  var sock = getLiveSocket();
  if (sock && _trackingBookingId) sock.emit('booking:leave', _trackingBookingId);
  _trackingBookingId = null;
  CM('m-track');
}
window.closeTracking = closeTracking;

function trackStatusLabel(status) {
  return ({
    pending: 'Waiting for a provider to accept…',
    confirmed: 'Provider assigned — on the way',
    in_progress: 'Job in progress',
    completed: 'Job completed ✓',
    cancelled: 'Booking cancelled',
  })[status] || status;
}

function applyTrackStatus(data) {
  var el = document.getElementById('track-status');
  if (el) {
    var live = ['confirmed', 'in_progress'].indexOf(data.status) !== -1;
    el.innerHTML = (live ? '<span class="live-dot"></span>' : '') + trackStatusLabel(data.status);
  }
  if (data.provider) {
    var card = document.getElementById('track-provider-card');
    var initials = (data.provider.name || '?').split(' ').map(function(w) { return w[0]; }).join('').slice(0, 2).toUpperCase();
    card.innerHTML = '<div class="tpc-av">' + escapeHtml(initials) + '</div>'
      + '<div><div class="tpc-name">' + escapeHtml(data.provider.name || '') + '</div><div class="tpc-meta">⭐ ' + (data.provider.rating ? Number(data.provider.rating).toFixed(1) : '—') + ' · ' + escapeHtml(data.provider.phone || '') + '</div></div>'
      + '<div class="tpc-eta" id="tpc-eta"><strong>—</strong>ETA</div>';
    card.style.display = 'flex';
    if (data.provider.current_lat && data.provider.current_lng) updateProviderMarker(data.provider.current_lat, data.provider.current_lng);
  }
}

// Provider side -- feeds the socket from real GPS. Called by
// provider-dashboard.js when a job moves to/away from confirmed/in_progress.
var _watchId = null, _lastLocEmitAt = 0;

function startProviderLocationSharing(bookingId) {
  if (!navigator.geolocation) return;
  stopProviderLocationSharing();
  _watchId = navigator.geolocation.watchPosition(function(pos) {
    var now = Date.now();
    if (now - _lastLocEmitAt < 5000) return; // throttle to ~1 update / 5s
    _lastLocEmitAt = now;
    var sock = getLiveSocket();
    if (sock) sock.emit('location:update', { bookingId: bookingId, lat: pos.coords.latitude, lng: pos.coords.longitude });
  }, function() { /* location denied -- job can still be run manually */ }, { enableHighAccuracy: true, maximumAge: 5000 });
}
window.startProviderLocationSharing = startProviderLocationSharing;

function stopProviderLocationSharing() {
  if (_watchId !== null && navigator.geolocation) { navigator.geolocation.clearWatch(_watchId); _watchId = null; }
}
window.stopProviderLocationSharing = stopProviderLocationSharing;

// Render My Bookings when its tab is switched to.
var _origSetSvcTab = setSvcTab;
function setSvcTabFixed(tab) {
  _origSetSvcTab(tab);
  if (tab === 'mybookings') loadMyServiceBookings();
}
window.setSvcTab = setSvcTabFixed;

// ══════════════════════════════════════════════════════════════
// FIX 7: Patch openLandlordPortal to always re-render maintenance
//         using the fixed version
// ══════════════════════════════════════════════════════════════
// openLandlordPortal already renders real data including the smart
// maintenance routing -- this alias just keeps the later window.openLandlordPortal
// assignment (which used to add a delayed fake-data override) a no-op passthrough.
window.openLandlordPortal = openLandlordPortal;

console.log('[OmariKE] All fixes applied: buttons, AI agent, smart provider routing, My Bookings tab.');

// ══════════════════════════════════════════════════════════════
// OPS BOARD — internal project/task tracker for OMARI itself.
// See omari-ops-dashboard-roadmap.md. This is step 3 (flat dashboard): a
// plain kanban-by-status view per zone, backed by /api/ops/*. Step 4
// (real-time) is wired above, inside getLiveSocket().
// ══════════════════════════════════════════════════════════════
var OPS_STATUSES = [
  { id: 'backlog', label: 'Backlog' },
  { id: 'in_progress', label: 'In progress' },
  { id: 'blocked', label: 'Blocked' },
  { id: 'done', label: 'Done' },
];
var _opsZones = null;
var _opsFilterZone = null;
var _opsJoined = false;
var _opsView = 'board'; // 'board' | 'map'
var _opsLastItems = [];
var _opsLastZones = [];

function opsEsc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function(c) {
    return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
  });
}

async function opsLoadZones() {
  if (_opsZones) return _opsZones;
  try {
    var res = await fetch('/api/ops/zones', { headers: { Authorization: 'Bearer ' + localStorage.getItem('omari_token') } });
    if (res.ok) _opsZones = await res.json();
  } catch (err) { console.error('Failed to load ops zones:', err); }
  return _opsZones || [];
}

async function renderOps() {
  var board = document.getElementById('ops-board');
  if (!board) return;
  var token = localStorage.getItem('omari_token');
  if (!token) { board.innerHTML = '<div class="ops-empty">Sign in as an admin to view the ops board.</div>'; return; }

  // Join the shared 'ops' broadcast room once per session so later
  // workitem:update/workitem:event pushes (see getLiveSocket() above)
  // trigger a re-render without polling.
  var sock = getLiveSocket();
  if (sock && !_opsJoined) { sock.emit('ops:join'); _opsJoined = true; }

  var zones = await opsLoadZones();
  opsRenderFormZoneOptions(zones);
  opsRenderFilters(zones);

  var items = [];
  try {
    var url = '/api/ops/work-items' + (_opsFilterZone ? ('?zone=' + encodeURIComponent(_opsFilterZone)) : '');
    var res = await fetch(url, { headers: { Authorization: 'Bearer ' + token } });
    if (res.status === 403) { board.innerHTML = '<div class="ops-empty">Admins only.</div>'; return; }
    if (res.ok) items = await res.json();
  } catch (err) { console.error('Failed to load work items:', err); }

  board.innerHTML = OPS_STATUSES.map(function(col) {
    var colItems = items.filter(function(it) { return it.status === col.id; });
    var cards = colItems.length ? colItems.map(opsCardHtml).join('') : '<div class="ops-empty">Nothing here</div>';
    return '<div class="ops-col">'
      + '<div class="ops-col-head"><span>' + col.label + '</span><span class="ops-col-count">' + colItems.length + '</span></div>'
      + cards
      + '</div>';
  }).join('');

  // Cache the last fetch so switching to the Map view (or a live socket
  // re-render while already on it) doesn't need a second round trip.
  _opsLastItems = items;
  _opsLastZones = zones;
  opsSyncViewUI();
  if (_opsView === 'map') renderOpsMap(items, zones);
}
window.renderOps = renderOps;

// ── Ops isometric map view ──────────────────────────────────────────────
function opsSyncViewUI() {
  var boardTab = document.getElementById('ops-tab-board');
  var mapTab = document.getElementById('ops-tab-map');
  var boardEl = document.getElementById('ops-board');
  var mapEl = document.getElementById('ops-map');
  if (boardTab) boardTab.classList.toggle('act', _opsView === 'board');
  if (mapTab) mapTab.classList.toggle('act', _opsView === 'map');
  if (boardEl) boardEl.style.display = _opsView === 'board' ? '' : 'none';
  if (mapEl) mapEl.style.display = _opsView === 'map' ? '' : 'none';
}

function opsSetView(view) {
  _opsView = view;
  opsSyncViewUI();
  opsCloseBotPopover();
  if (view === 'map') renderOpsMap(_opsLastItems, _opsLastZones);
}
window.opsSetView = opsSetView;

function opsStatusEmoji(status) {
  return { backlog: '💤', in_progress: '🚶', blocked: '⛔', done: '✅' }[status] || '•';
}

// Renders each zone as an isometric floor tile (2D projection, no 3D
// transforms) and each work item as a small "bot" standing on its zone's
// tile -- an in_progress item bounces via the ops-bot-in_progress CSS
// animation, echoing the "walking sprite = active work" idea from the
// reference video without a rendering engine.
// Renders into #ops-iso-stage as a plain, responsive grid of zone cards
// (.ops-zone-grid/.ops-zone-card, styled in main.css) -- not a true
// isometric projection. An absolutely-positioned diamond-grid version
// (OPS_ZONE_GRID's coordinate math) was built first but its CSS was never
// finished, so every tile/bot silently rendered with no position or shape
// at all. This targets the classes that already have real, shipped styling
// instead: each card's top accent goes gold/red when it holds an
// in-progress/blocked item (see .has-active/.has-blocked in main.css), and
// its bots are the same status chips the board view uses, laid out with
// flexbox rather than computed pixel coordinates.
function renderOpsMap(items, zones) {
  var stage = document.getElementById('ops-iso-stage');
  if (!stage) return;
  stage.classList.add('ops-zone-grid');
  if (!zones || !zones.length) { stage.innerHTML = ''; return; }

  var bySlug = {};
  (items || []).forEach(function(it) {
    var z = zones.find(function(zz) { return zz.id === it.zone_id; });
    if (!z) return;
    (bySlug[z.slug] = bySlug[z.slug] || []).push(it);
  });

  var html = '';
  zones.forEach(function(z) {
    var zoneItems = bySlug[z.slug] || [];
    var hasActive = zoneItems.some(function(it) { return it.status === 'in_progress'; });
    var hasBlocked = zoneItems.some(function(it) { return it.status === 'blocked'; });
    var cardClass = 'ops-zone-card'
      + (hasBlocked ? ' has-blocked' : hasActive ? ' has-active' : '')
      + (z.slug === 'platform' ? ' is-platform' : '');
    html += '<div class="' + cardClass + '">'
      + '<div class="ops-zone-card-accent"></div>'
      + '<div class="ops-zone-card-name">' + opsEsc(z.name) + '</div>'
      + '<div class="ops-zone-card-sub">' + zoneItems.length + ' item' + (zoneItems.length === 1 ? '' : 's') + '</div>'
      + '<div class="ops-zone-bots">';
    if (zoneItems.length) {
      zoneItems.forEach(function(it) {
        html += '<div class="ops-bot ops-bot-' + it.status + '" '
          + 'title="' + opsEsc(it.title) + '" onclick="opsShowBotPopover(' + it.id + ', event)">'
          + opsStatusEmoji(it.status)
          + '</div>';
      });
    } else {
      html += '<div class="ops-zone-empty">Nothing here</div>';
    }
    html += '</div></div>';
  });
  stage.innerHTML = html;
}

function opsShowBotPopover(id, evt) {
  if (evt) evt.stopPropagation();
  var pop = document.getElementById('ops-bot-popover');
  var mapWrap = document.getElementById('ops-map');
  if (!pop || !mapWrap) return;
  var it = _opsLastItems.find(function(x) { return x.id === id; });
  if (!it) return;
  var opts = OPS_STATUSES.map(function(s) {
    return '<option value="' + s.id + '"' + (s.id === it.status ? ' selected' : '') + '>' + s.label + '</option>';
  }).join('');
  pop.innerHTML = '<span class="ops-bot-popover-close" onclick="opsCloseBotPopover()">✕</span>'
    + '<div class="ops-bot-popover-title">' + opsEsc(it.title) + '</div>'
    + '<div class="ops-bot-popover-meta">' + opsEsc(it.zone_name || '') + ' · ' + opsEsc(it.kind) + (it.owner ? ' · ' + opsEsc(it.owner) : '') + '</div>'
    + '<select onchange="opsUpdateStatus(' + it.id + ', this.value); opsCloseBotPopover();">' + opts + '</select>';

  var mapRect = mapWrap.getBoundingClientRect();
  var target = evt && evt.currentTarget ? evt.currentTarget.getBoundingClientRect() : null;
  var left = target ? (target.left - mapRect.left + mapWrap.scrollLeft + 40) : 40;
  var top = target ? (target.top - mapRect.top + mapWrap.scrollTop - 10) : 40;
  pop.style.left = left + 'px';
  pop.style.top = top + 'px';
  pop.style.display = 'block';
}
window.opsShowBotPopover = opsShowBotPopover;

function opsCloseBotPopover() {
  var pop = document.getElementById('ops-bot-popover');
  if (pop) pop.style.display = 'none';
}
window.opsCloseBotPopover = opsCloseBotPopover;

function opsCardHtml(it) {
  var opts = OPS_STATUSES.map(function(s) {
    return '<option value="' + s.id + '"' + (s.id === it.status ? ' selected' : '') + '>' + s.label + '</option>';
  }).join('');
  return '<div class="ops-card">'
    + '<div class="ops-card-zone">' + opsEsc(it.zone_name) + '</div>'
    + '<div class="ops-card-title">' + opsEsc(it.title) + '</div>'
    + '<div class="ops-card-meta">'
      + '<span class="ops-card-kind">' + opsEsc(it.kind) + '</span>'
      + '<span>' + (it.owner ? opsEsc(it.owner) : '—') + '</span>'
    + '</div>'
    + '<select onchange="opsUpdateStatus(' + it.id + ', this.value)">' + opts + '</select>'
  + '</div>';
}

function opsRenderFormZoneOptions(zones) {
  var sel = document.getElementById('ops-f-zone');
  if (!sel || sel.dataset.filled === '1') return;
  sel.innerHTML = zones.map(function(z) { return '<option value="' + z.slug + '">' + opsEsc(z.name) + '</option>'; }).join('');
  sel.dataset.filled = '1';
}

function opsRenderFilters(zones) {
  var wrap = document.getElementById('ops-filters');
  if (!wrap) return;
  var chips = ['<span class="ops-filter-chip' + (!_opsFilterZone ? ' act' : '') + '" onclick="opsSetFilter(null)">All zones</span>']
    .concat(zones.map(function(z) {
      return '<span class="ops-filter-chip' + (_opsFilterZone === z.slug ? ' act' : '') + '" onclick="opsSetFilter(\'' + z.slug + '\')">' + opsEsc(z.name) + '</span>';
    }));
  wrap.innerHTML = chips.join('');
}

function opsSetFilter(slug) { _opsFilterZone = slug; renderOps(); }
window.opsSetFilter = opsSetFilter;

function opsToggleForm() {
  var f = document.getElementById('ops-form');
  if (f) f.style.display = (f.style.display === 'none' || !f.style.display) ? 'flex' : 'none';
}
window.opsToggleForm = opsToggleForm;

async function opsCreateItem() {
  var title = document.getElementById('ops-f-title').value.trim();
  var zone = document.getElementById('ops-f-zone').value;
  var kind = document.getElementById('ops-f-kind').value;
  var owner = document.getElementById('ops-f-owner').value.trim();
  if (!title || !zone) { T('Title and zone are required'); return; }
  try {
    var res = await fetch('/api/ops/work-items', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + localStorage.getItem('omari_token') },
      body: JSON.stringify({ title: title, zone: zone, kind: kind, owner: owner || undefined }),
    });
    var data = await res.json();
    if (!res.ok) { T(data.error || 'Unable to create work item'); return; }
    document.getElementById('ops-f-title').value = '';
    document.getElementById('ops-f-owner').value = '';
    opsToggleForm();
    renderOps();
  } catch (err) { T('Unable to create work item — check your connection'); }
}
window.opsCreateItem = opsCreateItem;

async function opsUpdateStatus(id, status) {
  try {
    var res = await fetch('/api/ops/work-items/' + id, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + localStorage.getItem('omari_token') },
      body: JSON.stringify({ status: status }),
    });
    var data = await res.json();
    if (!res.ok) { T(data.error || 'Unable to update status'); return; }
    renderOps();
  } catch (err) { T('Unable to update status — check your connection'); }
}
window.opsUpdateStatus = opsUpdateStatus;
