// "Find a provider near me": the rules the server and the app share.
//
// Positions are rounded to two decimals (about 1 km) before they are stored
// or searched with. That is close enough to rank fundis by distance, and it
// means a provider's exact home is never saved, so it can't be worked out by
// searching from several places and comparing the distances.

export const RADIUS_CHOICES = [5, 10, 20, 30, 50];
export const DEFAULT_RADIUS_KM = 10;
// How far to look when nobody covers the customer's spot.
export const WIDEN_KM = 50;

// A little past Kenya's borders on every side.
const BOUNDS = { south: -5.2, north: 5.6, west: 33.5, east: 42.1 };

const number = v => (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '') ? Number(v) : NaN);

// {lat, lng} rounded to about 1 km, or null when it isn't a place in Kenya.
export function parsePoint(lat, lng) {
  const la = number(lat), ln = number(lng);
  if (!(la >= BOUNDS.south && la <= BOUNDS.north && ln >= BOUNDS.west && ln <= BOUNDS.east)) return null;
  return { lat: Math.round(la * 100) / 100, lng: Math.round(ln * 100) / 100 };
}

export function distanceText(km) {
  if (km === null || km === undefined || !Number.isFinite(Number(km))) return '';
  return Number(km) < 2 ? 'Less than 2 km away' : `About ${Math.round(Number(km))} km away`;
}
