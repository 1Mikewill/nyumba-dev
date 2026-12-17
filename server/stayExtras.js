// Seasonal deals and video links on stay listings: which deals price a stay,
// what a public listing shows, and the checks on what a host can save.
import {
  dealNightlyRate, nairobiDateString, MIN_DEAL_PERCENT, MAX_DEAL_PERCENT,
} from '../shared/stay-pricing.js';
import { isYmd, addDays } from '../shared/plans.js';
import { ymdOf } from './billing.js';
import { parseVideoLinkFor, STAY_VIDEO_HOSTS } from './videoLinks.js';

// A public listing shows a deal that is running today or starts within
// this many days, so a holiday deal can be advertised before the holiday.
export const DEAL_ADVERTISE_DAYS = 60;
export const MAX_DEAL_DAYS = 366;
export const MAX_LISTING_VIDEOS = 6;

function dealRow(d) {
  return {
    id: d.id, name: d.name, listing_id: d.listing_id ?? null,
    starts_on: ymdOf(d.starts_on), ends_on: ymdOf(d.ends_on),
    discount_type: d.discount_type,
    percent_off: d.percent_off != null ? Number(d.percent_off) : null,
    deal_price: d.deal_price != null ? Number(d.deal_price) : null,
  };
}

// Every deal that applies to `listing` on any night from `fromYmd` to
// `toYmd` (inclusive): its own deals and its host's all-stays deals.
export async function dealsForListing(conn, listing, fromYmd, toYmd) {
  if (!listing?.agent_id) return [];
  const rows = await conn('stay_deals')
    .where(function () {
      this.where('listing_id', listing.id)
        .orWhere(function () { this.whereNull('listing_id').andWhere('host_id', listing.agent_id); });
    })
    .where('ends_on', '>=', fromYmd)
    .where('starts_on', '<=', toYmd)
    .orderBy('starts_on', 'asc');
  return rows.map(dealRow);
}

function baseRateOf(listing) {
  return Number(listing.nightly_rate || listing.price) || 0;
}

// The one deal a listing advertises: the cheapest one running today, or
// else the soonest one starting within DEAL_ADVERTISE_DAYS.
export function advertisedDeal(deals, baseRate, today) {
  const withRates = deals
    .map(d => ({ ...d, deal_rate: dealNightlyRate(d, baseRate) }))
    .filter(d => d.deal_rate < baseRate);
  const current = withRates.filter(d => d.starts_on <= today && d.ends_on >= today)
    .sort((a, b) => a.deal_rate - b.deal_rate)[0];
  if (current) return { ...current, active_now: true, base_rate: baseRate };
  const upcoming = withRates.filter(d => d.starts_on > today)
    .sort((a, b) => (a.starts_on < b.starts_on ? -1 : a.starts_on > b.starts_on ? 1 : a.deal_rate - b.deal_rate))[0];
  return upcoming ? { ...upcoming, active_now: false, base_rate: baseRate } : null;
}

// Adds `deal` (or null) and `videos` to each stay row of a public listing
// response, in two queries for the whole page rather than two per listing.
// The public shape of one facility: what a guest needs to see it and its
// pictures. photos keeps the cover first, so the first thumbnail a guest
// sees is the one the host chose.
export function publicFacility(f) {
  let photos = f.photos;
  if (typeof photos === 'string') { try { photos = JSON.parse(photos); } catch { photos = []; } }
  photos = (Array.isArray(photos) ? photos : []).filter(u => typeof u === 'string' && u);
  const cover = f.cover_photo || photos[0] || null;
  if (cover) photos = [cover, ...photos.filter(u => u !== cover)];
  return { id: f.id, name: f.name, description: f.description || '', price: Number(f.price), rate_unit: f.rate_unit, cover_photo: cover, photos };
}

export async function attachStayExtras(conn, rows) {
  const stays = (rows || []).filter(r => r && r.type === 'stay');
  if (!stays.length) return rows;
  const today = nairobiDateString();
  const until = addDays(today, DEAL_ADVERTISE_DAYS);
  const ids = stays.map(r => r.id);
  const hostIds = [...new Set(stays.map(r => r.agent_id).filter(Boolean))];
  // A host's facilities (Spa, Pool, Go-Karting...) are offered on every
  // stay of the property they were added to, or on the one stay they were
  // added to directly -- the same scoping the booking modal's add-on list
  // uses (GET /api/facilities/for-listing/:id). Live ones only.
  const propertyIds = [...new Set(stays.map(r => r.property_id).filter(Boolean))];
  const [deals, videos, facilities] = await Promise.all([
    conn('stay_deals')
      .where(function () {
        this.whereIn('listing_id', ids)
          .orWhere(function () { this.whereNull('listing_id').whereIn('host_id', hostIds.length ? hostIds : [0]); });
      })
      .where('ends_on', '>=', today)
      .where('starts_on', '<=', until),
    // Only live videos (not hidden by a report or a failed check), and only
    // on ownership-verified listings (server/videoTrust.js).
    conn('listing_videos').whereIn('listing_id', ids).where('status', 'live').orderBy('created_at', 'asc'),
    conn('listing_facilities')
      .where({ status: 'live' })
      .where(function () {
        this.whereIn('listing_id', ids).orWhereIn('property_id', propertyIds.length ? propertyIds : [0]);
      })
      .orderBy('id', 'asc')
      .select('id', 'listing_id', 'property_id', 'name', 'description', 'price', 'rate_unit', 'photos', 'cover_photo'),
  ]);
  for (const row of stays) {
    const own = deals.filter(d => d.listing_id === row.id || (d.listing_id == null && d.host_id === row.agent_id)).map(dealRow);
    row.deal = advertisedDeal(own, baseRateOf(row), today);
    // Re-checked on the way out, so a link saved before the stricter
    // per-platform rules (server/videoLinks.js, 2026-12-17) stops showing.
    // Shown only on ownership-verified listings (server/videoTrust.js).
    row.videos = videos.filter(v => v.listing_id === row.id && row.verified === true)
      .map(v => ({ v, link: parseVideoLinkFor(STAY_VIDEO_HOSTS, v.url) }))
      .filter(({ link }) => link)
      .map(({ v, link }) => ({ id: v.id, url: link.url, platform: link.platform, caption: v.caption || '' }));
    row.facilities = facilities
      .filter(f => (row.property_id ? f.property_id === row.property_id : f.listing_id === row.id))
      .map(publicFacility);
  }
  return rows;
}

// Checks a deal a host wants to save against `listing` (null for an
// all-stays deal). Returns { deal } ready to insert, or { error }.
export function validateDeal(body, listing, today = nairobiDateString()) {
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  if (!name || name.length > 60) return { error: 'Give the deal a name of up to 60 characters, like "Christmas Special"' };
  const startsOn = body?.starts_on;
  const endsOn = body?.ends_on;
  if (!isYmd(startsOn) || !isYmd(endsOn)) return { error: 'Pick the first and last nights of the deal' };
  if (endsOn < startsOn) return { error: 'The deal has to end on or after the day it starts' };
  if (endsOn < today) return { error: 'That deal would already be over' };
  if (addDays(startsOn, MAX_DEAL_DAYS - 1) < endsOn) return { error: 'A deal can run for up to a year' };
  const type = body?.discount_type;
  if (type === 'percent') {
    const pct = Number(body?.percent_off);
    if (!Number.isInteger(pct) || pct < MIN_DEAL_PERCENT || pct > MAX_DEAL_PERCENT) {
      return { error: `The discount has to be a whole percentage from ${MIN_DEAL_PERCENT}% to ${MAX_DEAL_PERCENT}%` };
    }
    return { deal: { name, starts_on: startsOn, ends_on: endsOn, discount_type: 'percent', percent_off: pct, deal_price: null } };
  }
  if (type === 'price') {
    if (!listing) return { error: 'A deal price is for one listing; use a percentage to cover all your stays' };
    const price = Math.round(Number(body?.deal_price));
    const base = baseRateOf(listing);
    if (!Number.isFinite(price) || price <= 0) return { error: 'Enter the deal price per night in KES' };
    if (price >= base) return { error: `The deal price has to be below the normal KES ${base.toLocaleString('en-KE')} a night` };
    return { deal: { name, starts_on: startsOn, ends_on: endsOn, discount_type: 'price', percent_off: null, deal_price: price } };
  }
  return { error: 'Choose a percentage off or a new nightly price' };
}
