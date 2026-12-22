// Real photos on the homepage cards.
//
// The "Browse by category" cards (Buy, Rent, BnB & Stays, Land & Plots) show
// and rotate photos from live listings of that type, and the "Our Home
// Services" cards show real photos of verified providers in that category
// (their profile photos and the photos on their live catalog items). Both
// come from one public request, GET /api/platform/card-photos
// (server/routes/platform.js).
//
// A progressive enhancement over the static markup in pages/home.js: both
// the category cards and the service cards already render with a stock
// photo (pages/home.js's own cc-photo/cc-photo-img markup), and each card
// independently upgrades to real, rotating photos the moment its own
// category/type actually has one -- a service category with no verified
// provider photos yet just keeps its stock photo, same as a listing type
// with no live photos yet.
// 2026-12-21 (owner's request): the photos are fetched as soon as the
// homepage renders, and a card's stock photo (held in data-stock-src) is
// only shown when that card has no real photos, or the request is slow or
// fails. So once someone lists, their photo replaces the stock one straight
// away, with no stock photo flashing first. Rotation pauses while the cards
// are off-screen or the tab is hidden, and under prefers-reduced-motion each
// card shows one random photo without rotating.

import { SKILL_OPTIONS } from './service-skills.js';
import { safeAssetUrl } from './rendering.js';

export const ROTATE_MS = 6000;
const STAGGER_MS = 1500;

// Uploads are stored as full-size originals (listings.js uploads with no
// transformation), far more than a 120px-tall card needs. Cloudinary resizes
// at delivery time, so this asks for a 600x300 crop (2x the widest card)
// with automatic quality and format. Non-Cloudinary URLs, and Cloudinary URLs
// that already carry a transformation, pass through unchanged. If the
// resized URL ever fails to load (say, strict transformations get switched
// on for the account), the card falls back to the original URL.
const CARD_TRANSFORM = 'c_fill,g_auto,w_600,h_300,q_auto,f_auto';
const CLOUDINARY_UPLOAD = /^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/)(.+)$/;
const TRANSFORM_SEGMENT = /^[a-z]{1,3}_[^/]*$/; // c_fill,w_600 ... ; a version looks like v1712345678

export function cardImageUrl(url) {
  const safe = safeAssetUrl(url);
  if (!safe) return '';
  const match = safe.match(CLOUDINARY_UPLOAD);
  if (!match) return safe;
  const firstSegment = match[2].split('/')[0];
  if (firstSegment.split(',').every(part => TRANSFORM_SEGMENT.test(part))) return safe;
  return match[1] + CARD_TRANSFORM + '/' + match[2];
}

// Provider skills are stored as option values ('plumbing') when picked from
// the profile modal, but as typed text ('Plumbing') when entered at signup,
// so match either, case-insensitively, against the shared skill list.
const SKILL_CATEGORY = new Map();
for (const s of SKILL_OPTIONS) {
  SKILL_CATEGORY.set(s.value.toLowerCase(), s.category);
  SKILL_CATEGORY.set(s.label.toLowerCase(), s.category);
}

// { 'Repairs & Installations': [url, ...], ... } -- each category's photos
// from every provider with at least one skill in it, without duplicates.
export function providerPhotosByCategory(providers) {
  const out = {};
  for (const provider of Array.isArray(providers) ? providers : []) {
    if (!provider) continue;
    const photos = (Array.isArray(provider.photos) ? provider.photos : []).map(safeAssetUrl).filter(Boolean);
    if (!photos.length) continue;
    const categories = new Set();
    for (const skill of Array.isArray(provider.skills) ? provider.skills : []) {
      const category = typeof skill === 'string' && SKILL_CATEGORY.get(skill.trim().toLowerCase());
      if (category) categories.add(category);
    }
    for (const category of categories) {
      const list = out[category] || (out[category] = []);
      for (const url of photos) if (!list.includes(url)) list.push(url);
    }
  }
  return out;
}

// A shuffled copy (Fisher-Yates), leaving the input untouched.
export function shuffled(list, random = Math.random) {
  const copy = list.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

// ── DOM ──────────────────────────────────────────────────────────────────

let state = null;

function teardown() {
  if (!state) return;
  state.timers.forEach(clearTimeout);
  if (state.observer) state.observer.disconnect();
  state = null;
}

function schedule(s, fn, ms) {
  const id = setTimeout(() => { s.timers.delete(id); fn(); }, ms);
  s.timers.add(id);
}

// Rotation only does work while a grid is on-screen and the tab is visible;
// otherwise each tick just reschedules itself.
function isActive(s) {
  return s.visible.size > 0 && document.visibilityState !== 'hidden';
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(url);
    img.onerror = () => reject(new Error('image failed to load'));
    img.src = url;
  });
}

async function firstLoadable(urls) {
  for (const url of [...new Set(urls.filter(Boolean))]) {
    try { return await loadImage(url); } catch (e) { /* try the next candidate */ }
  }
  return null;
}

function newLayer() {
  const img = document.createElement('img');
  img.className = 'cc-photo-img';
  img.alt = '';
  img.decoding = 'async';
  return img;
}

// Wraps a category card's stock photo in a frame with a second layer to
// crossfade into. The stock photo stays visible underneath until a real one
// has loaded.
function prepareCategoryCard(card) {
  const stock = card.querySelector('.cc-photo-img');
  if (!stock) return null;
  const frame = document.createElement('div');
  frame.className = 'cc-photo-frame';
  stock.replaceWith(frame);
  stock.classList.add('on');
  const next = newLayer();
  frame.append(stock, next);
  return { frame, layers: [stock, next] };
}

function startCardRotation(s, { frame, layers, pool, offset, reduceMotion }) {
  const queue = shuffled(pool);
  const broken = new Set();
  let next = 0;
  let front = layers.findIndex(layer => layer.classList.contains('on'));

  async function advance() {
    for (let attempts = 0; attempts < queue.length; attempts++) {
      const original = queue[next];
      next = (next + 1) % queue.length;
      if (broken.has(original) || original === frame.dataset.photo) continue;
      const url = await firstLoadable([cardImageUrl(original), original]);
      if (state !== s) return;
      if (!url) { broken.add(original); continue; }
      const back = layers[front === 0 ? 1 : 0];
      back.src = url;
      back.classList.add('on');
      if (front >= 0) layers[front].classList.remove('on');
      front = front === 0 ? 1 : 0;
      frame.dataset.photo = original;
      return;
    }
  }

  const rotates = () => !reduceMotion && queue.filter(url => !broken.has(url)).length > 1;

  function tick() {
    if (state !== s) return;
    const step = isActive(s) ? advance() : Promise.resolve();
    step.then(() => {
      if (state === s && rotates()) schedule(s, tick, ROTATE_MS);
    });
  }

  advance().then(() => {
    if (state === s && rotates()) schedule(s, tick, ROTATE_MS + offset);
  });
}

// Shows a card's held-back stock photo, if it has one and nothing else is
// showing yet.
export function showStockPhoto(card) {
  const img = card.querySelector('.cc-photo-img[data-stock-src]:not([src])');
  if (img && img.dataset.stockSrc && !card.querySelector('.cc-photo-frame')) img.src = img.dataset.stockSrc;
}

const STOCK_FALLBACK_MS = 3000;

async function applyPhotos(s, categoryCards, serviceCards, reduceMotion) {
  const allCards = [...categoryCards, ...serviceCards];
  // A slow request shouldn't leave the cards blank: show stock photos after
  // a moment, and still crossfade to the real ones when they arrive.
  schedule(s, () => allCards.forEach(showStockPhoto), STOCK_FALLBACK_MS);
  let data;
  try {
    const res = await fetch('/api/platform/card-photos');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    data = await res.json();
  } catch (e) {
    if (state === s) allCards.forEach(showStockPhoto); // the stock photos stay
    return;
  }
  if (state !== s || !data) return;

  const listings = data.listings || {};
  categoryCards.forEach((card, i) => {
    const pool = listingPhotoPool(listings, card.dataset.cardPhotos);
    if (!pool.length) { showStockPhoto(card); return; }
    const prepared = prepareCategoryCard(card);
    if (prepared) startCardRotation(s, { ...prepared, pool, offset: i * STAGGER_MS, reduceMotion });
  });

  const byCategory = providerPhotosByCategory(data.providers);
  serviceCards.forEach((card, i) => {
    const pool = byCategory[card.dataset.serviceCategory] || [];
    if (!pool.length) { showStockPhoto(card); return; } // this category's stock photo stays
    const prepared = prepareCategoryCard(card);
    if (prepared) startCardRotation(s, { ...prepared, pool, offset: (i % 4) * STAGGER_MS + STAGGER_MS / 2, reduceMotion });
  });
}

// One card type's photos, safe URLs only, without duplicates. 'any' takes
// every live listing's photos (no card uses it at the moment: Map Search,
// Property Requests and List a Property have their own pictures).
export function listingPhotoPool(listings, key) {
  const lists = key === 'any' ? Object.values(listings || {}) : [(listings || {})[key]];
  const seen = new Set();
  return lists.flatMap(list => (Array.isArray(list) ? list : []))
    .map(safeAssetUrl).filter(url => url && !seen.has(url) && seen.add(url));
}

export function initHomeCardPhotos() {
  teardown();
  const categoryCards = [...document.querySelectorAll('#home [data-card-photos]')];
  const serviceCards = [...document.querySelectorAll('#home [data-service-category]')];
  if (!categoryCards.length && !serviceCards.length) return;

  const s = state = { timers: new Set(), observer: null, visible: new Set(), started: false };
  const reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const start = () => {
    if (s.started) return;
    s.started = true;
    applyPhotos(s, categoryCards, serviceCards, reduceMotion);
  };

  const grids = [...new Set([...categoryCards, ...serviceCards].map(card => card.parentElement).filter(Boolean))];
  if (typeof IntersectionObserver === 'function') {
    s.observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) s.visible.add(entry.target); else s.visible.delete(entry.target);
      }
      if (s.visible.size) start();
    }, { rootMargin: '200px 0px' });
    grids.forEach(grid => s.observer.observe(grid));
  } else {
    grids.forEach(grid => s.visible.add(grid));
  }
  // When the homepage is the page showing, fetch straight away rather than
  // on scroll, so the real photos are ready by the time the cards are seen.
  // (The homepage's markup also exists behind other pages; there it waits.)
  if (window.location.pathname === '/' || typeof IntersectionObserver !== 'function') start();
}
