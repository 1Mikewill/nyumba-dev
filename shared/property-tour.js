// A property tour: the lister's own photos in the order a visitor walks in,
// from the gate to the bedroom (or from the access road, for land). It is
// always optional. Shared by the upload route (server/routes/listings.js),
// the lister's form and the visitor's viewer (src/js/property-tour.js), so
// all three agree on the stops and their order.

export const TOUR_STOPS = {
  home: [
    { key: 'gate', label: 'Gate or front door', short: 'Gate', tip: 'Stand outside and show the whole entrance.' },
    { key: 'living', label: 'Table room', short: 'Table room', tip: 'Stand in the doorway and face the seats.' },
    { key: 'dining', label: 'Dining room', short: 'Dining room', tip: 'Show the table and the way to the kitchen.' },
    { key: 'bathroom', label: 'Bathroom', short: 'Bathroom', tip: 'Stand at the door. Lights on, lid down.' },
    { key: 'bedroom', label: 'Bedroom', short: 'Bedroom', tip: 'Stand in the corner by the door.' },
  ],
  land: [
    { key: 'road', label: 'Access road', short: 'Access road', tip: 'Show the road that leads to the plot.' },
    { key: 'entrance', label: 'Gate or entrance', short: 'Entrance', tip: 'Show where a visitor enters.' },
    { key: 'front', label: 'Plot from the front', short: 'Front', tip: 'Get both front beacons in the frame.' },
    { key: 'back', label: 'Plot from the back', short: 'Back', tip: 'Look back toward the entrance.' },
  ],
};
export const MAX_EXTRA_STOPS = 10;
export const EXTRA_LABEL_MAX = 40;

export function tourStopsFor(type) {
  return TOUR_STOPS[type === 'land' ? 'land' : 'home'];
}

function extraNumber(key) {
  const m = /^extra-(\d{1,2})$/.exec(String(key || ''));
  const n = m ? Number(m[1]) : 0;
  return n >= 1 && n <= MAX_EXTRA_STOPS ? n : 0;
}

export function isTourStop(type, key) {
  return tourStopsFor(type).some(s => s.key === key) || extraNumber(key) > 0;
}

function position(type, key) {
  const i = tourStopsFor(type).findIndex(s => s.key === key);
  return i >= 0 ? i : 100 + extraNumber(key);
}

// The name a visitor sees. An extra stop uses the lister's own words.
export function tourStopLabel(type, key, given) {
  const stop = tourStopsFor(type).find(s => s.key === key);
  if (stop) return stop.short;
  const text = String(given || '').replace(/\s+/g, ' ').trim().slice(0, EXTRA_LABEL_MAX);
  return text || (type === 'land' ? 'Another view' : 'Another room');
}

// Stored tour photos, cleaned and in walking order. Stops that don't belong
// to this kind of listing are dropped.
export function tourPhotos(row) {
  if (!row) return [];
  let list = row.tour_photos;
  if (typeof list === 'string') { try { list = JSON.parse(list); } catch { list = []; } }
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  return list
    .filter(p => p && typeof p.url === 'string' && p.url && isTourStop(row.type, p.stop) && !seen.has(p.stop) && seen.add(p.stop))
    .map(p => ({ stop: p.stop, label: tourStopLabel(row.type, p.stop, p.label), url: p.url }))
    .sort((a, b) => position(row.type, a.stop) - position(row.type, b.stop));
}

export function hasTour(row) {
  return tourPhotos(row).length > 0;
}

export function withTourPhoto(row, { stop, label, url }) {
  const rest = tourPhotos(row).filter(p => p.stop !== stop);
  return tourPhotos({ type: row.type, tour_photos: [...rest, { stop, label, url }] });
}

export function withoutTourPhoto(row, stop) {
  return tourPhotos(row).filter(p => p.stop !== stop);
}
