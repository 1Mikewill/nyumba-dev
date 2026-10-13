/**
 * main.js — Vite entry point
 * Boots app.js. Google Maps is loaded lazily, on demand, by whichever
 * feature actually needs it -- see maps-loader.js's own header comment for
 * why this moved out of here (it used to load unconditionally on every
 * page, real cost for real visitors and for CI alike).
 */
import './app.js';
import './splash.js'; // WI-25: in-app splash -- see there for why it's a separate, independent module
