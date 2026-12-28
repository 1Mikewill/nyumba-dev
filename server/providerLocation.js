// Where a service provider works from, and how far they travel. Private to the
// provider: customers only ever see a rounded distance.
import { geocodePlace } from './routes/geocode.js';
import { reportError } from './errors.js';
import { parsePoint, RADIUS_CHOICES } from '../shared/near-me.js';

const AREA_MAX = 80;
const LOOKUP_MS = 4000; // a slow map service must not hold up a sign-up

async function lookUp(place) {
  let timer;
  try {
    return await Promise.race([
      geocodePlace(place),
      new Promise(resolve => { timer = setTimeout(resolve, LOOKUP_MS, null); }),
    ]);
  } catch (err) {
    reportError(err, { route: 'provider base location lookup' });
    return null;
  } finally { clearTimeout(timer); }
}

// Reads base_area, base_lat, base_lng and service_radius_km from a request.
// Returns {update} (only the columns to change) or {error}. A place that can't
// be found is saved by name with no position, so the profile still saves and
// the dashboard asks for it again.
export async function readProviderBase(body, { county, existing } = {}) {
  const update = {};
  if (body.service_radius_km !== undefined && body.service_radius_km !== null && body.service_radius_km !== '') {
    const radius = Number(body.service_radius_km);
    if (!RADIUS_CHOICES.includes(radius)) return { error: `Travel distance must be one of: ${RADIUS_CHOICES.join(', ')} km` };
    update.service_radius_km = radius;
  }
  const area = typeof body.base_area === 'string' ? body.base_area.trim().slice(0, AREA_MAX) : undefined;
  const pinSent = body.base_lat !== undefined && body.base_lat !== null;
  if (pinSent) {
    const point = parsePoint(body.base_lat, body.base_lng);
    if (!point) return { error: 'That location is outside Kenya. Type your estate or town instead.' };
    return { update: { ...update, base_area: area || null, base_lat: point.lat, base_lng: point.lng } };
  }
  const cleared = body.base_lat === null;
  if (area === undefined && !cleared) return { update };
  // Saving the form again without touching the place keeps the saved position.
  if (!cleared && existing && existing.base_lat != null && (existing.base_area || '') === area) return { update };
  let point = null;
  if (area) {
    const wider = (county || '').trim();
    const found = await lookUp(wider && wider.toLowerCase() !== area.toLowerCase() ? `${area}, ${wider}` : area);
    point = found && parsePoint(found.lat, found.lng);
  }
  return { update: { ...update, base_area: area || null, base_lat: point?.lat ?? null, base_lng: point?.lng ?? null } };
}
