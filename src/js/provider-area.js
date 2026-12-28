// "Where do you work from?" on the provider sign-up form and profile form:
// an estate or town, or the phone's position, plus how far they travel.
// Feeds customers' "near me" searches (near-me.js). Customers see a rounded
// distance, never the place itself.
import { T } from './ui-primitives.js';
import { escapeHtml } from './rendering.js';
import { RADIUS_CHOICES, DEFAULT_RADIUS_KM, parsePoint } from '../../shared/near-me.js';

const $ = id => document.getElementById(id);
const fresh = {}; // form -> {lat, lng} just taken from the phone, or null when removed

function setStatus(form, html) {
  const el = $(form + '-area-status');
  if (el) el.innerHTML = html;
}
const removeButton = form => ` <button type="button" class="area-remove" onclick="removeProviderArea('${form}')">Remove</button>`;

// Draws the fields into <div id="<form>-area-fields">, filled from a saved
// provider when there is one.
export function renderProviderArea(form, provider = {}) {
  const box = $(form + '-area-fields');
  if (!box) return;
  delete fresh[form];
  const radius = Number(provider.service_radius_km) || DEFAULT_RADIUS_KM;
  box.innerHTML = `
    <div class="fg"><label class="fl" for="${form}-area">Where do you work from?</label>
      <input class="fi" id="${form}-area" maxlength="80" placeholder="Estate or town, e.g. Kilimani" autocomplete="off" value="${escapeHtml(provider.base_area || '')}">
      <button type="button" class="btn bg area-gps" id="${form}-area-gps" onclick="useMyAreaPosition('${form}')">📍 Use my current location</button>
      <div class="area-status" id="${form}-area-status" role="status"></div>
    </div>
    <div class="fg"><label class="fl" for="${form}-radius">How far do you travel for a job?</label>
      <select class="fs" id="${form}-radius">${RADIUS_CHOICES.map(km => `<option value="${km}"${km === radius ? ' selected' : ''}>Up to ${km} km</option>`).join('')}</select>
      <div class="area-hint">Customers searching nearby see roughly how far away you are, never your address.</div>
    </div>`;
  if (provider.base_lat != null) setStatus(form, '✓ Nearby customers can find you.' + removeButton(form));
  else if (provider.base_area) setStatus(form, 'We couldn’t find this place on the map. Try a bigger estate or town nearby, or use your current location.');
}

export function readProviderArea(form) {
  if (!$(form + '-area')) return {};
  const out = { base_area: $(form + '-area').value.trim(), service_radius_km: Number($(form + '-radius').value) };
  if (fresh[form]) { out.base_lat = fresh[form].lat; out.base_lng = fresh[form].lng; }
  else if (fresh[form] === null) out.base_lat = null;
  return out;
}

export function useMyAreaPosition(form) {
  if (!navigator.geolocation) { T('This browser can’t share your location. Type your estate or town instead.'); return; }
  const btn = $(form + '-area-gps');
  btn.disabled = true; btn.textContent = '📍 Finding you…';
  const done = () => { btn.disabled = false; btn.textContent = '📍 Use my current location'; };
  navigator.geolocation.getCurrentPosition(pos => {
    done();
    const point = parsePoint(pos.coords.latitude, pos.coords.longitude);
    if (!point) { setStatus(form, 'Your phone says you’re outside Kenya. Type your estate or town instead.'); return; }
    fresh[form] = point;
    setStatus(form, '✓ Using your current location.' + removeButton(form));
  }, () => {
    done();
    setStatus(form, 'We couldn’t get your location. Allow it in your browser, or type your estate or town.');
  }, { timeout: 15000, maximumAge: 300000 });
}

export function removeProviderArea(form) {
  fresh[form] = null;
  $(form + '-area').value = '';
  setStatus(form, 'Removed. You won’t appear in nearby searches.');
}

window.useMyAreaPosition = useMyAreaPosition;
window.removeProviderArea = removeProviderArea;
