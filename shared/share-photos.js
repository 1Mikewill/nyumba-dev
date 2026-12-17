// Which photos go out when someone shares a listing, and the link they share.
// Used by the share modal (src/js/share-photos.js, which attaches the photos
// themselves) and by the server's link preview tags (server/seo.js), so the
// photos a recipient sees in a WhatsApp preview are the same ones the sharer
// picked from.

import { SITE_URL } from './site.js';

// At least two photos go with every share when the listing has them; four
// keeps a WhatsApp message or Instagram post useful without a slow download
// on mobile data.
export const MAX_SHARE_PHOTOS = 4;

function safeUrl(value) {
  if (typeof value !== 'string') return '';
  const url = value.trim();
  return /^https?:\/\//i.test(url) || /^\/(?!\/)/.test(url) ? url : '';
}

// Cover first, then the gallery in order, without repeats. A unit with fewer
// than two photos of its own borrows its building's cover so a share still
// carries a second picture of the property.
export function sharePhotoUrls(row, max = MAX_SHARE_PHOTOS) {
  if (!row) return [];
  let photos = row.photos;
  if (typeof photos === 'string') {
    try { photos = JSON.parse(photos); } catch { photos = []; }
  }
  const out = [];
  const add = url => {
    const safe = safeUrl(url);
    if (safe && !out.includes(safe) && out.length < max) out.push(safe);
  };
  add(row.cover_photo);
  if (Array.isArray(photos)) photos.forEach(add);
  if (out.length < 2) add(row.building_cover_photo);
  return out;
}

// A resized delivery URL for one of our Cloudinary uploads (same rule as
// cloudinarySized() in src/js/rendering.js); anything else comes back as is.
export function sizedPhotoUrl(url, transform) {
  const safe = safeUrl(url);
  const match = safe.match(/^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/)(.+)$/);
  if (!match) return safe;
  const first = match[2].split('/')[0];
  if (first.split(',').every(part => /^[a-z]{1,3}_[^/]*$/.test(part))) return safe;
  return match[1] + transform + '/' + match[2];
}

// The link every share carries. /listing/<id> opens that listing straight
// away (src/js/router.js) and gets photo preview tags (server/seo.js).
export function listingShareUrl(id) {
  return `${SITE_URL}/listing/${encodeURIComponent(id)}`;
}

// /listing/123 and a stay's direct booking link /stay/<slug>-123 both name a
// listing by its id, which is always the last number in the path.
const LISTING_PATH_RE = /^\/(?:listing|stay)\/(?:[a-z0-9-]*-)?(\d{1,10})\/?$/i;
export function listingIdFromPath(pathname) {
  const m = String(pathname || '').match(LISTING_PATH_RE);
  return m ? Number(m[1]) : null;
}

// Copied listings are a common Kenyan rental scam: someone reposts OMARI's
// photos with their own number. So every share (2026-12-17) names the OMARI
// listing number, says "Verified on OMARI" only when ownership really was
// verified, and tells people where to check it and to pay only through OMARI.
export function isVerifiedListing(row) {
  return !!row && (row.verified === true || row.verification_tier === 'verified');
}

export function listingCheckLine(row) {
  if (!row || row.id == null) return 'Pay only through OMARI.';
  return `OMARI listing #${row.id}${isVerifiedListing(row) ? ' · Verified on OMARI' : ''}. `
    + `Check it at ${listingShareUrl(row.id)} and pay only through OMARI.`;
}

// A Cloudinary text stamp for the preview image WhatsApp and Facebook show
// ("OMARI #123 · Verified"), bottom left, so a screenshot or a re-shared
// preview still carries the listing number. '' when there is no id.
export function previewStampTransform(row) {
  if (!row || !Number.isInteger(Number(row.id)) || Number(row.id) <= 0) return '';
  const text = `OMARI #${Number(row.id)}${isVerifiedListing(row) ? ' · Verified' : ''}`;
  // Cloudinary reads l_text text URL-encoded, with commas and slashes
  // encoded twice; this text has neither, and # and · are encoded once.
  return `l_text:Arial_38_bold:${encodeURIComponent(text)},co_rgb:FFFFFF,b_rgb:0D0D0D,g_south_west,x_28,y_28`;
}
