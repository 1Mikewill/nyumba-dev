// ── Generic, app-wide UI primitives (modal open/close, toast) ───────────
// Pulled out of app.js during the booking/payment extraction specifically
// to remove a circular import: app.js imports booking logic from
// booking-payment.js, and booking-payment.js needed these three back from
// app.js -- a real (if currently latent) fragility, since ES module
// circular imports only stay safe as long as neither side touches the
// other's bindings at module top level, an invariant nothing enforces.
// This mirrors the same fix the admin-dashboard split already uses for the
// identical problem: admin-*.js modules import their shared primitives
// from admin-ui.js, never from pages/admin-dashboard.js itself, so there's
// no cycle to be careful around in the first place. This file has zero
// imports from app.js or booking-payment.js, and must stay that way.
export function OM2(id){document.getElementById(id).classList.add('op');document.body.style.overflow='hidden';}
export function CM(id){document.getElementById(id).classList.remove('op');document.body.style.overflow='';}

// Toast notification (called 80+ times across the app).
export function T(msg){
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

// The page router (app.js's SP) stays in app.js -- it's called from 100+
// places already and dispatches into dozens of render*Page functions across
// every feature module, so it isn't the kind of small, stateless thing that
// belongs in this file the way OM2/CM/T are. But every future leaf module
// (this one included) will need to trigger navigation, and reaching back
// into app.js to import SP directly would recreate the exact circular
// import this file exists to avoid. window.SP (already exposed for
// index.html's inline onclick="" handlers) is the safe way to reach it --
// this wrapper exists so every leaf module calls navigate() as one
// canonical, grep-able crossing point instead of scattering raw
// window.SP(...) calls through each one. If SP itself is ever restructured
// (e.g. a proper registry pattern), this is the one place that would need
// to change, not every module that calls it.
export function navigate(id, btn){ return window.SP(id, btn); }
