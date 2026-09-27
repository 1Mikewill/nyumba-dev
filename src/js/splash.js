// splash.js — WI-25: progressive 3D enhancement for the in-app splash.
//
// The splash's markup, base static image, and dismiss timer all live in
// index.html (see the inline <script> there) so the splash is guaranteed to
// clear within its ~700ms budget even if this module never loads, throws,
// or the CDN it pulls <model-viewer> from is unreachable. This file's only
// job is the enhancement: if the device supports WebGL, the user hasn't
// asked for reduced motion, and the compressed glb + <model-viewer> both
// load before the cap fires, crossfade the live model in on top of the
// static image that's already showing.
//
// Loaded unconditionally from main.js (tiny -- a few hundred bytes), but
// <model-viewer> itself (the actual ~90KB dependency) is only ever
// requested from here, and only when every check below passes -- that's
// the "must load lazily, not as a blocking script on every page load"
// requirement satisfied: this module is not a <script> tag in <head>, and
// even once running, most page loads (repeat visits this tab, deep links,
// reduced motion, no WebGL, slow connections) never fetch model-viewer at
// all.
//
// A measured A/B build comparison (this repo's own `vite preview`, a
// throttled ~1.6Mbps/150ms CDP network profile, real listing-card render
// time as the metric) showed that firing the model-viewer + glb fetch
// synchronously at splash-mount time measurably competed with the real
// page's own critical JS/CSS for the same constrained bandwidth -- slower
// by several hundred ms even though the fetch is same-origin-independent
// (a different CDN host doesn't avoid the shared throughput cap). Two
// changes below fix that: the fetch is deferred to requestIdleCallback
// (so it only starts once the browser isn't busy with higher-priority
// work) and skipped entirely on connections that self-report as slow or
// data-saving, rather than being started and then wasted when the 700ms
// cap discards it anyway.

(function () {
  if (document.documentElement.classList.contains('omari-no-splash')) return; // repeat visit this tab, or a non-home deep link -- index.html's own inline script already decided this, CSS is already hiding #splash

  const el = document.getElementById('splash');
  if (!el) return; // defensive -- shouldn't happen, #splash is static markup in index.html

  const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduceMotion) return; // static image stays as the whole splash, per requirements -- no 3D fetch at all

  let webglOk = false;
  try {
    const c = document.createElement('canvas');
    webglOk = !!(window.WebGLRenderingContext && (c.getContext('webgl') || c.getContext('experimental-webgl')));
  } catch (e) {
    webglOk = false;
  }
  if (!webglOk) return; // static image stays -- graceful fallback for unsupported devices

  const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  if (conn && (conn.saveData || /(^2g|slow-2g)/.test(conn.effectiveType || ''))) {
    return; // explicitly slow/metered connection -- don't spend its bandwidth on an optional enhancement
  }

  const whenIdle = window.requestIdleCallback
    ? (fn) => window.requestIdleCallback(fn, { timeout: 300 })
    : (fn) => setTimeout(fn, 0);

  whenIdle(() => {
    if (el.dataset.gone) return; // cap already fired before we even started -- don't bother fetching anything

    import(/* @vite-ignore */ 'https://cdn.jsdelivr.net/npm/@google/model-viewer@3.5.0/dist/model-viewer.min.js')
      .then(() => {
        if (el.dataset.gone) return; // the 700ms cap already fired while the CDN request was in flight

        const mv = document.createElement('model-viewer');
        mv.className = 'splash-mv';
        mv.setAttribute('src', '/omari-globe.glb');
        mv.setAttribute('camera-orbit', '100deg 75deg auto'); // opens facing Africa before auto-rotating away
        mv.setAttribute('auto-rotate', '');
        mv.setAttribute('rotation-per-second', '30deg');
        mv.setAttribute('disable-zoom', '');
        mv.setAttribute('interaction-prompt', 'none');
        mv.setAttribute('exposure', '1.1');
        mv.setAttribute('shadow-intensity', '0');
        mv.setAttribute('environment-image', 'neutral'); // bundled preset, no extra network round trip

        mv.addEventListener('load', () => {
          if (el.dataset.gone) return; // don't bother crossfading in something about to be removed
          mv.classList.add('splash-mv-in');
        });
        mv.addEventListener('error', () => {
          mv.remove(); // WebGL context failure / bad asset load -- static image underneath is untouched
        });

        el.appendChild(mv);
      })
      .catch(() => {
        // CDN unreachable, blocked, or model-viewer failed to register --
        // the static image already showing is the fallback, nothing to do.
      });
  });
})();
