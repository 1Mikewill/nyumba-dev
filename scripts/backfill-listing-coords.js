#!/usr/bin/env node
// One-time (and re-runnable) backfill: geocodes every live-or-not listing
// still missing lat/lng -- every listing created before POST /api/listings
// started geocoding at creation time (Map Search Phase 2), plus any later
// one where that best-effort call failed (LocationIQ down, an area name it
// didn't recognize). Safe to run again any time; it only ever touches rows
// where lat or lng is still null.
//
// Deliberately does NOT `import { db } from '../server/db.js'` -- this
// project's standing rule (see CLAUDE.md) is that one-off scripts never
// import that module, since only tests/setup.js's DATABASE_URL swap makes
// it point at the test database, and a standalone `node` run never goes
// through that swap. This opens its own plain `pg` connection straight from
// DATABASE_URL and prints which database it landed on before touching
// anything, so it's always run deliberately against a real, known target.
//
// Usage: node scripts/backfill-listing-coords.js

import pg from 'pg';
import 'dotenv/config';

class BackfillError extends Error {}

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) throw new BackfillError('DATABASE_URL is not set in this shell/environment.');
const LOCATIONIQ_API_KEY = process.env.LOCATIONIQ_API_KEY;
if (!LOCATIONIQ_API_KEY) throw new BackfillError('LOCATIONIQ_API_KEY is not set -- nothing to geocode with (see .env.example).');

function normalizeQuery(q) {
  return q.trim().toLowerCase().replace(/\s+/g, ' ');
}

function hasRealPlace(match) {
  const keys = Object.keys(match?.address || {});
  return keys.some(k => k !== 'country' && k !== 'country_code');
}

async function geocode(raw) {
  const url = 'https://us1.locationiq.com/v1/search'
    + '?key=' + encodeURIComponent(LOCATIONIQ_API_KEY)
    + '&q=' + encodeURIComponent(raw + ', Kenya')
    + '&format=json&countrycodes=ke&limit=1&addressdetails=1';
  const res = await fetch(url);
  if (!res.ok) return null;
  const results = await res.json();
  const match = Array.isArray(results) ? results[0] : null;
  if (!match || !hasRealPlace(match)) return null;
  return { lat: Number(match.lat), lng: Number(match.lon) };
}

async function main() {
  const client = new pg.Client({ connectionString: DATABASE_URL });
  await client.connect();

  const { rows: [{ current_database }] } = await client.query('SELECT current_database()');
  console.log(`[backfill-listing-coords] connected to database: ${current_database}`);

  const { rows } = await client.query(
    `SELECT id, area, town, county FROM listings WHERE lat IS NULL OR lng IS NULL ORDER BY id`
  );
  console.log(`[backfill-listing-coords] ${rows.length} listing(s) missing coordinates.`);

  // Reuses the geocode_cache table's own table too, in the same database --
  // so a place already looked up by a real request shares the answer, and
  // this run's own repeats (several listings, one town) only call
  // LocationIQ once per distinct place.
  const seen = new Map();
  let geocoded = 0, notFound = 0;
  for (const row of rows) {
    const place = [row.area, row.town, row.county].filter(Boolean).join(', ');
    const key = normalizeQuery(place);

    let geo = seen.get(key);
    if (geo === undefined) {
      const cachedRow = await client.query('SELECT lat, lng FROM geocode_cache WHERE query = $1', [key]);
      if (cachedRow.rows.length) {
        geo = { lat: Number(cachedRow.rows[0].lat), lng: Number(cachedRow.rows[0].lng) };
      } else {
        geo = await geocode(place);
        if (geo) {
          try { await client.query('INSERT INTO geocode_cache (query, lat, lng) VALUES ($1, $2, $3)', [key, geo.lat, geo.lng]); }
          catch (e) { /* another process cached it first -- fine */ }
        }
        await new Promise(r => setTimeout(r, 200)); // polite pacing against the free-tier rate limit
      }
      seen.set(key, geo);
    }

    if (geo) {
      await client.query('UPDATE listings SET lat = $1, lng = $2 WHERE id = $3', [geo.lat, geo.lng, row.id]);
      console.log(`[backfill-listing-coords] #${row.id} (${place}) -> ${geo.lat}, ${geo.lng}`);
      geocoded++;
    } else {
      console.log(`[backfill-listing-coords] #${row.id} (${place}) -> not found, left null`);
      notFound++;
    }
  }

  console.log(`[backfill-listing-coords] done: ${geocoded} geocoded, ${notFound} not found.`);
  await client.end();
}

main().catch((err) => {
  console.error(err instanceof BackfillError ? `[backfill-listing-coords] ${err.message}` : `[backfill-listing-coords] unexpected error: ${err.message}`);
  process.exitCode = 1;
});
