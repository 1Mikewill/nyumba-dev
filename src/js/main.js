/**
 * main.js — Vite entry point
 * Loads Google Maps dynamically from .env, then boots app.js
 */
import './app.js';
import './splash.js'; // WI-25: in-app splash -- see there for why it's a separate, independent module

const KEY = import.meta.env.VITE_GOOGLE_MAPS_KEY;

if (KEY) {
  const s = document.createElement('script');
  s.src = `https://maps.googleapis.com/maps/api/js?key=${KEY}&libraries=places,geometry&callback=initOmariMap`;
  s.async = true;
  s.defer = true;
  s.onerror = () => { if (window.gm_authFailure) window.gm_authFailure(); };
  document.head.appendChild(s);
} else {
  window.initOmariMap = function () {
    const el = document.getElementById('gmap');
    if (el) el.innerHTML = '<div style="display:flex;align-items:center;justify-content:center;height:100%;flex-direction:column;gap:12px;padding:32px;text-align:center;"><div style="font-size:36px;">🗺️</div><div style="font-size:14px;font-weight:600;">Add VITE_GOOGLE_MAPS_KEY to .env and restart</div></div>';
    const ov = document.getElementById('map-loading');
    if (ov) ov.style.display = 'none';
  };
}
