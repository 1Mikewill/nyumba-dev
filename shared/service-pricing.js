// Service marketplace rules shared by the server and the browser (owner's
// decisions, 2026-12-19):
//   - Clients pay providers directly. OMARI takes no commission and holds no
//     service money; providers pay a monthly subscription instead.
//   - An open request has no deposit and no visit fee. The provider sends a
//     cost range first; after seeing the job, the provider and the client
//     each enter the agreed amount, and the job is confirmed only when the
//     two match.
//   - An emergency costs 30% extra, on a listed price or an agreed amount.
//   - A provider with no reviews yet shows 5.0, labelled New.

export const EMERGENCY_SURCHARGE_RATE = 0.3;
export const EMERGENCY_SURCHARGE_LABEL = '30% emergency surcharge';
export const NEW_PROVIDER_RATING = 5.0;
export const MAX_SERVICE_AMOUNT_KES = 10000000;
export const REVIEW_MAX_LENGTH = 1000;
export const REVIEW_REPLY_MAX_LENGTH = 500;

// What the client pays: the amount, plus the surcharge for an emergency.
// Whole shillings, rounded up so the surcharge is never short.
export function withEmergency(amount, emergency) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return null;
  return emergency ? Math.ceil(n * (1 + EMERGENCY_SURCHARGE_RATE)) : Math.round(n);
}

// A whole number of shillings from 1 to the cap, or null.
export function parseKes(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(String(value).replace(/[,\s]/g, ''));
  if (!Number.isFinite(n) || n < 1 || n > MAX_SERVICE_AMOUNT_KES) return null;
  return Math.round(n);
}

// A provider's cost range before seeing the job: min <= max, both real.
export function checkRange(min, max) {
  const lo = parseKes(min);
  const hi = parseKes(max);
  if (lo === null || hi === null) return { error: 'Enter the lowest and highest likely cost in KES' };
  if (lo > hi) return { error: 'The lowest cost must not be more than the highest' };
  return { min: lo, max: hi };
}

export function formatKes(n) {
  return 'KES ' + Math.round(Number(n) || 0).toLocaleString('en-KE');
}

export function rangeText(min, max) {
  if (min == null || max == null) return '';
  return Number(min) === Number(max) ? formatKes(min) : `${formatKes(min)} to ${formatKes(max)}`;
}

// The rating a client sees: the real average once there are reviews,
// otherwise 5.0 marked as new.
export function publicRating(provider) {
  const count = Number(provider?.review_count) || 0;
  if (count > 0) return { rating: Math.round(Number(provider.rating) * 10) / 10, review_count: count, is_new: false };
  return { rating: NEW_PROVIDER_RATING, review_count: 0, is_new: true };
}

export function ratingText(provider) {
  const r = publicRating(provider);
  return r.is_new
    ? `⭐ ${r.rating.toFixed(1)} · New`
    : `⭐ ${r.rating.toFixed(1)} · ${r.review_count} review${r.review_count === 1 ? '' : 's'}`;
}

// Google Maps directions to the job: the client's exact pin when there is
// one (Kenya straddles the equator, so 0 is a real latitude), otherwise the
// typed address. Opens the Maps app on a phone.
export function directionsUrl(booking) {
  const lat = booking?.pickup_lat;
  const lng = booking?.pickup_lng;
  if (lat !== null && lat !== undefined && lng !== null && lng !== undefined
      && Number.isFinite(Number(lat)) && Number.isFinite(Number(lng))) {
    return `https://www.google.com/maps/dir/?api=1&destination=${Number(lat)},${Number(lng)}&travelmode=driving`;
  }
  const address = String(booking?.location || '').trim();
  if (!address) return null;
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address + ', Kenya')}&travelmode=driving`;
}

// Years of experience a provider enters: a whole number 0 to 60, or null.
export function parseYearsExperience(value) {
  if (value === null || value === undefined || value === '') return { value: null };
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > 60) return { error: 'Years of experience must be a whole number from 0 to 60' };
  return { value: n };
}

export function experienceText(years) {
  if (years === null || years === undefined || years === '') return '';
  const n = Number(years);
  if (!Number.isFinite(n)) return '';
  if (n < 1) return 'Under a year of experience';
  return `${n} year${n === 1 ? '' : 's'} of experience`;
}
