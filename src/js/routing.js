import { listingIdFromPath } from '../../shared/share-photos.js';
import { agentIdFromPath } from '../../shared/agent-links.js';

// ── URL routing helpers ─────────────────────────────────────────────────
// Pure functions (no DOM/window access) extracted from app.js so they can be
// unit-tested in isolation without importing the whole app.js side-effect
// bundle (DOM wiring, Google Sign-In init, etc.) into the test environment.

export function slugifyCounty(name){ return name.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,''); }
export function unslugifyCounty(slug){ return slug.split('-').map(function(w){ return w.charAt(0).toUpperCase()+w.slice(1); }).join(' '); }

export function pageToPath(id){
  if(id==='home') return '/';
  return '/'+id;
}

export function pathToRoute(pathname){
  if(pathname==='/'||pathname===''){ return {id:'home'}; }
  var m = pathname.match(/^\/for-(sale|rent)(?:\/([a-z0-9-]+))?\/?$/);
  if(m){ return {id:'properties', mode:(m[1]==='rent'?'rent':'buy'), county:m[2]?unslugifyCounty(m[2]):null}; }
  // A shared listing link (/listing/123) or a stay's direct booking link
  // (/stay/<slug>-123) opens that one listing.
  var listingId = listingIdFromPath(pathname);
  if(listingId){ return {id:'listing', listingId:listingId}; }
  // A shared agent card (/agent/12).
  var agentId = agentIdFromPath(pathname);
  if(agentId){ return {id:'agent', agentId:agentId}; }
  return {id:pathname.replace(/^\/|\/$/g,'') || 'home'};
}

// ── Route metadata & policy ─────────────────────────────────────────────
// Moved out of app.js so routing.js is the single place that answers "what
// page is this, what's its title/meta, and who's allowed to see it" --
// previously the router (SP(), still in app.js) lived in one file while its
// own policy tables lived in another.

export const PAGE_META = {
  'property-enquiries': {title:'My Enquiries - OMARI', desc:'View and reply to your property enquiries.'},
  stays:    {title:'BnB & Stays - OMARI',    desc:'Short-term BnB and stay rentals across Kenya.'},
  land:     {title:'Land & Plots - OMARI',      desc:'Land and plots for sale across Kenya.'},
  agents:   {title:'Find an Agent - OMARI',     desc:'Verified real estate agents across Kenya.'},
  // 'market' (Market Trends) removed in WI-22 -- the page was an entirely
  // fabricated price index with no data source behind it.
  services: {title:'Home Services - OMARI',     desc:'Trusted home service providers across Kenya.'},
};

export function updatePageMeta(id, ctx){
  var title, desc;
  if(id==='properties'){
    var modeLabel = (ctx && ctx.mode==='rent') ? 'Rent' : 'Buy';
    var county = ctx && ctx.county;
    title = (county ? modeLabel+' Properties in '+county : modeLabel+' Properties') + ' - OMARI';
    desc = county ? ('Properties to '+(ctx.mode==='rent'?'rent':'buy')+' in '+county+', Kenya.') : 'Browse properties for sale and rent across Kenya.';
  } else if(id==='home'){
    title = 'OMARI - Kenya Real Estate';
    desc = "One marketplace and agency to buy, rent, stay and invest in Kenyan property.";
  } else if(PAGE_META[id]){
    title = PAGE_META[id].title;
    desc = PAGE_META[id].desc;
  } else {
    title = 'OMARI - Kenya Real Estate';
    desc = "One marketplace and agency to buy, rent, stay and invest in Kenyan property.";
  }
  document.title = title;
  var metaDesc = document.getElementById('meta-description');
  if(metaDesc) metaDesc.setAttribute('content', desc);
}

// Every role dashboard previously rendered unconditionally regardless of who
// (or whether anyone) was signed in -- reachable directly via URL/back-button
// since bootstrapRouteFromUrl/popstate both dispatch through SP() too. The
// underlying data was always safe (every API route enforces its own
// auth/role check server-side), but the page shell itself would render and
// then show a confusing "unable to load" error instead of redirecting.
export var ROLE_DASHBOARD_PAGES = {
  'user-dashboard': 'buyer', 'agent-dashboard': 'agent',
  'landlord-dashboard': 'landlord', 'provider-dashboard': 'provider',
  'host-dashboard': 'host', 'admin-dashboard': 'admin',
};

// Shows the real form for an agent/landlord/admin, or the "you don't have
// permission" gate for everyone else. Extracted so it can be re-run once the
// real session is known, not just once at the moment the page is opened --
// see the sessionRestorePromise.then(...) call at its call site in app.js.
export function applyListPropertyRoleGate(){
  var lpRole = window.currentUser && window.currentUser.role;
  var lpCanList = lpRole==='agent' || lpRole==='landlord' || lpRole==='host' || lpRole==='admin';
  var lpGate = document.getElementById('lp-role-gate');
  var lpFormWrap = document.getElementById('lp-form-wrap');
  if(lpGate) lpGate.style.display = lpCanList ? 'none' : '';
  if(lpFormWrap) lpFormWrap.style.display = lpCanList ? 'grid' : 'none';
}

// The dashboard a signed-in user goes to, read from the same role map that
// guards those pages. A role with no dashboard of its own (buyers) gets the
// buyer dashboard.
export function dashboardPageForRole(role){
  return Object.keys(ROLE_DASHBOARD_PAGES).find(page => ROLE_DASHBOARD_PAGES[page] === role) || 'user-dashboard';
}

// Nav label per role, same role set as ROLE_DASHBOARD_PAGES. A role-adding
// audit of this codebase found FIVE independently hardcoded role->dashboard
// maps scattered across app.js and auth.js (the SP() gate, a notification-
// link resolver, openDashboardForUser(), getDashboardLabel(), and auth.js's
// redirectToRoleDashboard()) that all had to independently agree -- a role
// missing from any one of them meant a user correctly routed to the right
// page but shown the wrong nav label, or vice versa. Consolidated here as
// the one place both routing and labeling read from, so adding a role means
// editing ROLE_DASHBOARD_PAGES/ROLE_DASHBOARD_LABELS once, not five things
// at once and hoping none were missed.
export var ROLE_DASHBOARD_LABELS = {
  agent: 'Agent Dashboard', provider: 'Provider Dashboard',
  landlord: 'Landlord Dashboard', host: 'Host Dashboard', admin: 'Admin Dashboard',
};
export function dashboardLabelForRole(role){
  return ROLE_DASHBOARD_LABELS[role] || 'Buyer Dashboard';
}

// Account type per role, for messages that name the signed-in user's role.
// Same role set as ROLE_DASHBOARD_PAGES.
export var ROLE_ACCOUNT_NAMES = {
  buyer: 'Buyer', agent: 'Agent', landlord: 'Landlord',
  host: 'Host', provider: 'Service Provider', admin: 'Admin',
};

// What a marketing "Get Started as <role>" entry point (the homepage's
// "Who OMARI is for" cards) does for whoever clicks it:
//   - a guest goes to signup with that role preselected;
//   - someone already signed in with that role goes to their own dashboard;
//   - anyone signed in with a different role is told they don't have access
//     to that dashboard and stays where they are.
// The third case used to fall through to signup, which SP() bounces a
// signed-in user away from to their OWN dashboard -- so an agent clicking
// "Get Started as a Host" landed in the Agent CRM, which read as the button
// being broken rather than as "this isn't your role".
export function personaEntryAction(targetRole, currentUser){
  if(!currentUser) return { action: 'signup' };
  if(currentUser.role === targetRole) return { action: 'dashboard', page: dashboardPageForRole(targetRole) };
  var dashboard = ROLE_DASHBOARD_LABELS[targetRole] || 'that dashboard';
  var account = ROLE_ACCOUNT_NAMES[currentUser.role];
  return {
    action: 'deny',
    message: (account ? 'Your ' + account + ' account' : 'Your account') + " doesn't have access to the " + dashboard + '.',
  };
}

// The homepage's "Who OMARI is for" cards explain the platform to people who
// haven't signed up yet; someone with an account doesn't need them, and on a
// phone they take several screens. Hidden while signed in, and also while a
// saved session is still being restored (a token in storage, no user yet),
// so a returning user never sees them flash in and out. A restore that
// clears the token shows them again through its own updateNavAuthButton().
export function homeRolesVisible(user, hasToken){
  return !user && !hasToken;
}

// Whether a saved sign-in token is in this browser. Storage can throw (some
// private modes), which counts as no token.
export function savedSessionToken(){
  try { return !!localStorage.getItem('omari_token'); } catch (e) { return false; }
}
