// ── Lazy Google Maps JS API loader ──────────────────────────────────────
// Used by two independent features that each embed a real google.maps.Map:
// Map Search (app.js's initOmariMap) and the Services tracking modal
// (services-marketplace.js's initTrackMap). Both call ensureGoogleMapsLoaded()
// before touching `google` at all, and both get the same cached promise, so
// the script tag is only ever injected once no matter which feature a
// visitor reaches first, or whether they reach both in one session.
//
// This used to be unconditional -- main.js injected the script at app boot,
// on every single page, whether or not that visit ever touched a map. Real
// cost for real visitors (a page that never shows a map still downloaded,
// parsed, and ran Maps JS), and for CI: once a real VITE_GOOGLE_MAPS_KEY
// was added as a repo secret, every one of this suite's ~70 tests paid that
// same network+parse+execute cost on every page load regardless of whether
// the test ever used a map, and that was enough added load on CI's shared
// runner to tip an unrelated, already-timing-sensitive test over. Loading
// only when something actually needs it fixes both at once.
let mapsLoadPromise = null;

export function ensureGoogleMapsLoaded() {
  if (mapsLoadPromise) return mapsLoadPromise;

  if (typeof google !== 'undefined' && google.maps) {
    mapsLoadPromise = Promise.resolve();
    return mapsLoadPromise;
  }

  const KEY = import.meta.env.VITE_GOOGLE_MAPS_KEY;
  if (!KEY) {
    mapsLoadPromise = Promise.reject(new Error('VITE_GOOGLE_MAPS_KEY is not configured'));
    return mapsLoadPromise;
  }

  mapsLoadPromise = new Promise((resolve, reject) => {
    // Google's script invokes this by name once it's actually ready to use
    // (its own callback=... URL param, not a generic 'load' event) --
    // distinct from window.gm_authFailure (app.js), which Google calls
    // instead if the script loads but the key itself is rejected.
    window.__omariMapsReady = resolve;
    const s = document.createElement('script');
    s.src = `https://maps.googleapis.com/maps/api/js?key=${KEY}&libraries=places,geometry&callback=__omariMapsReady`;
    s.async = true;
    s.defer = true;
    s.onerror = () => reject(new Error('Failed to load the Google Maps script'));
    document.head.appendChild(s);
  });
  return mapsLoadPromise;
}
