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
  return {id:pathname.replace(/^\/|\/$/g,'') || 'home'};
}
