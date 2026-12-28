// "Find a service provider near me": pick the service, then share a location
// or type an estate. Results show on the Services page, Providers tab
// (showProvidersNear in services-marketplace.js).
//
// There is deliberately no guess from the internet connection or default city
// when a location isn't shared: phone networks often place people in Nairobi,
// and a customer in Kisumu would be shown the wrong fundis.
import { OM2, CM } from './ui-primitives.js';
import { skillsByCategory } from './service-skills.js';
import { parsePoint } from '../../shared/near-me.js';
import { showProvidersNear, nearSearchSkill } from './services-marketplace.js';

const $ = id => document.getElementById(id);
let search = 0; // the latest search; an answer to an older one is ignored

function build() {
  if ($('m-near-me')) return;
  const el = document.createElement('div');
  el.className = 'mo';
  el.id = 'm-near-me';
  el.innerHTML = `<div class="md" role="dialog" aria-modal="true" aria-labelledby="near-title">
    <div class="mh"><div class="mt" id="near-title">Find a provider near you</div><button class="mx" aria-label="Close" onclick="closeNearMe()">✕</button></div>
    <div class="mb">
      <div class="fg"><label class="fl" for="near-skill">What do you need?</label><select class="fs" id="near-skill"><option value="">Choose a service…</option>${skillsByCategory().map(g => `<optgroup label="${g.category}">${g.skills.map(s => `<option value="${s.value}">${s.icon} ${s.label}</option>`).join('')}</optgroup>`).join('')}</select></div>
      <button type="button" class="btn bgo near-wide" id="near-gps" onclick="nearMeUsePosition()">📍 Use my current location</button>
      <div class="near-or">or</div>
      <form class="fg" onsubmit="nearMeSearchPlace();return false;"><label class="fl" for="near-place">Estate or town</label>
        <div class="near-row"><input class="fi" id="near-place" maxlength="80" placeholder="e.g. Kilimani" autocomplete="off" enterkeyhint="search"><button class="btn bg" id="near-go">Search</button></div>
      </form>
      <div class="near-note" id="near-note" role="alert"></div>
    </div></div>`;
  document.body.appendChild(el);
}

function note(text) { $('near-note').textContent = text; }

function busy(on) {
  $('near-gps').disabled = on;
  $('near-go').disabled = on;
  $('near-gps').textContent = on ? 'Searching…' : '📍 Use my current location';
}

export function openNearMe() {
  build();
  search += 1;
  busy(false);
  note('');
  const skill = nearSearchSkill();
  if (skill) $('near-skill').value = skill;
  OM2('m-near-me');
}

export function closeNearMe() { search += 1; CM('m-near-me'); }

function chosenSkill() {
  const skill = $('near-skill').value;
  if (!skill) { note('Choose the service you need first.'); $('near-skill').focus(); }
  return skill;
}

function show(point, label, skill) {
  closeNearMe();
  showProvidersNear({ ...point, label }, skill);
}

export function nearMeUsePosition() {
  const skill = chosenSkill();
  if (!skill) return;
  if (!navigator.geolocation) { note('This browser can’t share your location. Type your estate or town instead.'); return; }
  const mine = search += 1;
  note(''); busy(true);
  navigator.geolocation.getCurrentPosition(pos => {
    if (mine !== search) return;
    busy(false);
    const point = parsePoint(pos.coords.latitude, pos.coords.longitude);
    if (!point) { note('Your phone says you’re outside Kenya. Type the estate or town where you need the job done.'); return; }
    show(point, 'you', skill);
  }, () => {
    if (mine !== search) return;
    busy(false);
    note('We couldn’t get your location. Type your estate or town instead.');
    $('near-place').focus();
  }, { timeout: 15000, maximumAge: 300000 });
}

export async function nearMeSearchPlace() {
  const skill = chosenSkill();
  if (!skill) return;
  const place = $('near-place').value.trim();
  if (!place) { note('Type an estate or town.'); $('near-place').focus(); return; }
  const mine = search += 1;
  note(''); busy(true);
  let found = null, status = 0;
  try {
    const res = await fetch('/api/geocode?q=' + encodeURIComponent(place));
    status = res.status;
    if (res.ok) found = await res.json();
  } catch { /* no connection: reported below */ }
  if (mine !== search) return;
  busy(false);
  const point = found && parsePoint(found.lat, found.lng);
  if (point) show(point, place, skill);
  else note(found || status === 404
    ? `We couldn’t find “${place}”. Try a bigger estate or town nearby.`
    : 'Place search isn’t working right now. Try your current location instead.');
}

Object.assign(window, { openNearMe, closeNearMe, nearMeUsePosition, nearMeSearchPlace });
