import { publicPlaces } from '../site-render.js';
import { Router } from 'express';
import { db } from '../db.js';
import { reportError } from '../errors.js';
import { getFreeUntil } from '../billing.js';
import { nairobiDateString } from '../../shared/stay-pricing.js';

const router = Router();

// GET /api/platform/stats — real, public platform counts.
//
// WI-22. The About page and the homepage used to display invented numbers
// ("3,200+ properties listed", "820+ verified agents", per-category counts of
// 1,240/980/340/640) under headings like "By the numbers — the data speaks for
// itself". None of them came from anywhere; they were typed into the markup.
//
// This returns only what the database can actually answer. Deliberately NOT
// here, because OMARI does not measure it and inventing a fresher number would
// be the same bug with new digits:
//   * monthly visitors / traffic  -- there is no analytics or pageview table
//   * market price index, YoY movement, per-area KES/m²
//     -- no market-data source exists (server/routes/admin/listings.js:87-93
//        already refuses to invent a benchmark for the same reason)
// The pages that used to show those now omit them rather than display a
// placeholder.
//
// Public and unauthenticated, like /api/services/market/stats, which this
// mirrors. Only aggregate counts of already-public live listings are exposed --
// no per-user, per-agent or revenue data.
router.get('/stats', async (req, res) => {
  try {
    const [byType, agents, counties] = await Promise.all([
      // Only 'live' listings -- 'pending' ones are not visible to the public,
      // so counting them would overstate what a visitor can actually browse.
      db('listings').where({ status: 'live' }).select('type').count('* as count').groupBy('type'),
      db('agents').where({ verified: true }).count('id as count').first(),
      db('listings').where({ status: 'live' }).countDistinct('county as count').first(),
    ]);

    const listings_by_type = byType.reduce((acc, r) => {
      acc[r.type] = Number(r.count) || 0;
      return acc;
    }, {});

    res.json({
      listings_total: Object.values(listings_by_type).reduce((a, b) => a + b, 0),
      listings_by_type: {
        buy:  listings_by_type.buy  || 0,
        rent: listings_by_type.rent || 0,
        stay: listings_by_type.stay || 0,
        land: listings_by_type.land || 0,
      },
      verified_agents:   Number(agents && agents.count) || 0,
      counties_covered:  Number(counties && counties.count) || 0,
    });
  } catch (err) { reportError(err, { route: 'GET /api/platform/stats', userId: req.user?.id }); res.status(500).json({ error: err.message }); }
});

// GET /api/platform/card-photos — real photos for the homepage's "Browse by
// category" and "Our Home Services" cards (src/js/home-card-photos.js).
//
// Those cards used to show one stock photo per listing type and an emoji per
// service category. This returns photos of what is actually on the platform:
//   listings:  per listing type, up to CARD_PHOTOS_PER_TYPE photos from
//              random LIVE listings of that type -- every listing's cover
//              first, then their other photos, so the pool spans as many
//              different listings as it can before repeating one.
//   providers: each verified, available service provider's own profile photo
//              plus the photos on their LIVE catalog items, with their
//              skills. The client groups these into the six homepage service
//              categories using src/js/service-skills.js, the single source
//              of truth for that mapping, so it isn't duplicated here.
//
// Same visibility as the public pages these photos already appear on: GET
// /api/listings shows live listings only, and GET
// /api/services/market/providers shows verified, available providers only.
// Pending or rejected listings and items, unverified, unavailable or
// suspended providers, and profile photos an admin removed (removal nulls
// avatar_url) never appear here.
const CARD_PHOTO_TYPES = ['buy', 'rent', 'stay', 'land'];
const CARD_PHOTOS_PER_TYPE = 8;
const CARD_PROVIDERS_MAX = 60;
const CARD_PHOTOS_PER_PROVIDER = 4;

function asArray(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') {
    try { const parsed = JSON.parse(value); return Array.isArray(parsed) ? parsed : []; } catch { return []; }
  }
  return [];
}

// Same rule as the client's safeAssetUrl (src/js/rendering.js): an absolute
// http(s) URL or a same-origin path, nothing else.
function safePhotoUrl(value) {
  if (typeof value !== 'string') return null;
  const url = value.trim();
  return /^https?:\/\//i.test(url) || /^\/(?!\/)/.test(url) ? url : null;
}

// Takes every source's first photo, then every source's second, and so on,
// skipping unsafe URLs and duplicates, until `max` photos are collected.
function interleavePhotos(sources, max) {
  const out = [];
  const seen = new Set();
  for (let i = 0; out.length < max; i++) {
    let anyLeft = false;
    for (const list of sources) {
      if (i >= list.length) continue;
      anyLeft = true;
      const url = safePhotoUrl(list[i]);
      if (url && !seen.has(url)) {
        seen.add(url);
        out.push(url);
        if (out.length >= max) break;
      }
    }
    if (!anyLeft) break;
  }
  return out;
}

function photosOf(row) {
  return [row.cover_photo, ...asArray(row.photos)].filter(Boolean);
}

// GET /api/platform/places -- places and trades with something listed, for the
// "Browse by place" links under each public page (src/js/page-guide.js).
router.get('/places', async (_req, res) => {
  try {
    res.json(await publicPlaces(db));
  } catch (err) {
    reportError(err, { route: 'GET /api/platform/places' });
    res.status(500).json({ error: 'Could not load places' });
  }
});

router.get('/card-photos', async (req, res) => {
  try {
    const listingRows = await Promise.all(CARD_PHOTO_TYPES.map(type =>
      db('listings')
        .where({ status: 'live', type })
        .where(function () {
          this.whereRaw("coalesce(cover_photo, '') <> ''")
            .orWhereRaw("coalesce(photos::text, '[]') NOT IN ('[]', 'null')");
        })
        .select('cover_photo', 'photos')
        .orderByRaw('random()')
        .limit(CARD_PHOTOS_PER_TYPE)));

    const listings = {};
    CARD_PHOTO_TYPES.forEach((type, i) => {
      listings[type] = interleavePhotos(listingRows[i].map(photosOf), CARD_PHOTOS_PER_TYPE);
    });

    const providerRows = await db('service_providers as sp')
      .leftJoin('users as u', 'sp.user_id', 'u.id')
      .where({ 'sp.verified': true, 'sp.available': true })
      .where(function () { this.whereNull('u.suspended').orWhere('u.suspended', false); })
      .select('sp.id', 'sp.skills', 'u.avatar_url', 'u.avatar_blocked')
      .orderByRaw('random()')
      .limit(CARD_PROVIDERS_MAX);

    const providerIds = providerRows.map(p => p.id);
    const itemRows = providerIds.length
      ? await db('provider_services')
        .whereIn('provider_id', providerIds)
        .where({ status: 'live' })
        .select('provider_id', 'cover_photo', 'photos')
      : [];
    const itemPhotosByProvider = new Map();
    for (const item of itemRows) {
      const list = itemPhotosByProvider.get(item.provider_id) || [];
      list.push(...photosOf(item));
      itemPhotosByProvider.set(item.provider_id, list);
    }

    const providers = providerRows
      .map(p => ({
        skills: asArray(p.skills).filter(s => typeof s === 'string' && s.trim()),
        photos: interleavePhotos([
          p.avatar_url && !p.avatar_blocked ? [p.avatar_url] : [],
          itemPhotosByProvider.get(p.id) || [],
        ], CARD_PHOTOS_PER_PROVIDER),
      }))
      .filter(p => p.skills.length && p.photos.length);

    // Short-lived: the homepage requests this on every visit, and a minute of
    // staleness is harmless -- but kept short so a photo an admin removes
    // stops being offered quickly.
    res.set('Cache-Control', 'public, max-age=60');
    res.json({ listings, providers });
  } catch (err) { reportError(err, { route: 'GET /api/platform/card-photos', userId: req.user?.id }); res.status(500).json({ error: err.message }); }
});

// GET /api/platform/free-period — public. The launch free period's last day
// (inclusive) and whether it's still running, so any page can tell people
// when OMARI starts charging. null when there is no free period.
router.get('/free-period', async (_req, res) => {
  try {
    const freeUntil = await getFreeUntil(db);
    const today = nairobiDateString();
    res.json({ free_until: freeUntil, active: !!freeUntil && today <= freeUntil, today });
  } catch (err) { reportError(err, { route: 'GET /api/platform/free-period' }); res.status(500).json({ error: err.message }); }
});

export default router;
