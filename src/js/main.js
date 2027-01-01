/**
 * main.js — Vite entry point
 * Boots app.js. Google Maps is loaded lazily, on demand, by whichever
 * feature actually needs it -- see maps-loader.js's own header comment for
 * why this moved out of here (it used to load unconditionally on every
 * page, real cost for real visitors and for CI alike).
 */
import './app.js';
import { startTikTokPixel, openAdCookieChoice } from './tiktok-pixel.js';

window.openAdCookieChoice = openAdCookieChoice; // footer link in index.html
startTikTokPixel();
