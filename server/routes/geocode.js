import { Router } from 'express';
import { db } from '../db.js';
import { reportError } from '../errors.js';

const router = Router();

// Lowercased, trimmed, collapsed whitespace -- so "Karen, Nairobi" and
// "karen,  nairobi " hit the same cache row instead of two.
function normalizeQuery(q) {
  return q.trim().toLowerCase().replace(/\s+/g, ' ');
}

// A query matching nothing specific (a typo, a made-up name) doesn't come
// back from LocationIQ as a clean "no results" -- it silently falls back to
// matching the country itself ("Kenya", address: {country, country_code}
// only, no city/suburb/state at all). Treated as not-found too, or it would
// plant a pin somewhere generic in the country instead of honestly failing.
function hasRealPlace(match) {
  const keys = Object.keys(match?.address || {});
  return keys.some(k => k !== 'country' && k !== 'country_code');
}

// Turns a free-text place into {lat, lng}, cache-first. Exported so
// POST /api/listings can geocode a new listing's location at creation time
// without a self-referential HTTP round trip to this same server.
export async function geocodePlace(raw) {
  raw = (raw || '').toString().trim();
  if (!raw) return null;
  const key = normalizeQuery(raw);

  const cached = await db('geocode_cache').where({ query: key }).first();
  if (cached) return { lat: Number(cached.lat), lng: Number(cached.lng), cached: true };

  if (!process.env.LOCATIONIQ_API_KEY) return null;

  const url = 'https://us1.locationiq.com/v1/search'
    + '?key=' + encodeURIComponent(process.env.LOCATIONIQ_API_KEY)
    + '&q=' + encodeURIComponent(raw + ', Kenya')
    + '&format=json&countrycodes=ke&limit=1&addressdetails=1';
  const liqRes = await fetch(url);
  if (!liqRes.ok) {
    // LocationIQ returns 404 for "no match" -- an honest empty result,
    // not a server error.
    if (liqRes.status === 404) return null;
    const body = await liqRes.text().catch(() => '');
    throw new Error(`LocationIQ request failed: ${liqRes.status} ${body}`);
  }
  const results = await liqRes.json();
  const match = Array.isArray(results) ? results[0] : null;
  if (!match || !hasRealPlace(match)) return null;

  const lat = Number(match.lat);
  const lng = Number(match.lon);

  // A concurrent request for the same query could race this insert -- the
  // unique(query) constraint is the real guard; losing the race here just
  // means the other request's row wins, which is fine, same answer.
  try {
    await db('geocode_cache').insert({ query: key, lat, lng });
  } catch (e) {
    // Duplicate key from that race -- the row already exists, nothing to do.
  }

  return { lat, lng, cached: false };
}

// GET /api/geocode?q=<free text> -- turns a place name into coordinates.
// Backs Map Search's "search area or landmark" box. Public, no auth, same
// as the rest of Map Search.
router.get('/', async (req, res) => {
  try {
    const raw = (req.query.q || '').toString().trim();
    if (!raw) return res.status(400).json({ error: 'q is required' });

    if (!process.env.LOCATIONIQ_API_KEY) {
      // Safe default, same principle as PAYOUTS_ENABLED/PUSH_ENABLED
      // elsewhere in this app -- but a place already in cache from before
      // the key was removed should still resolve.
      const key = normalizeQuery(raw);
      const cached = await db('geocode_cache').where({ query: key }).first();
      if (cached) return res.json({ lat: Number(cached.lat), lng: Number(cached.lng), cached: true });
      return res.status(503).json({ error: 'Geocoding is not configured yet' });
    }

    const geo = await geocodePlace(raw);
    if (!geo) return res.status(404).json({ error: 'Location not found' });
    res.json(geo);
  } catch (err) {
    reportError(err, { route: 'GET /api/geocode' });
    res.status(500).json({ error: err.message });
  }
});

// GET /api/geocode/autocomplete?q=<partial text> -- live-typing place
// suggestions for the same search box, powered by LocationIQ's own
// Autocomplete endpoint (a separate permission on the API token from plain
// Forward Geocoding above -- see .env.example). Never cached: at
// keystroke-level cardinality a persistent cache would mostly hold
// never-repeated partial strings, so it isn't worth the table.
router.get('/autocomplete', async (req, res) => {
  try {
    const raw = (req.query.q || '').toString().trim();
    if (raw.length < 3 || !process.env.LOCATIONIQ_API_KEY) {
      return res.json({ suggestions: [] });
    }
    const url = 'https://us1.locationiq.com/v1/autocomplete'
      + '?key=' + encodeURIComponent(process.env.LOCATIONIQ_API_KEY)
      + '&q=' + encodeURIComponent(raw)
      + '&countrycodes=ke&limit=5&dedupe=1';
    const liqRes = await fetch(url);
    if (!liqRes.ok) return res.json({ suggestions: [] });
    const results = await liqRes.json();
    const suggestions = (Array.isArray(results) ? results : [])
      .filter(hasRealPlace)
      .map(m => ({ display_name: m.display_name, lat: Number(m.lat), lon: Number(m.lon) }));
    res.json({ suggestions });
  } catch (err) {
    reportError(err, { route: 'GET /api/geocode/autocomplete' });
    res.status(500).json({ error: err.message });
  }
});

export default router;
