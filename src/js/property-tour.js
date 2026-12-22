// Property tours: the visitor's viewer and the lister's photo form.
//
// A tour is the lister's own photos in walking order, from the gate inwards
// (shared/property-tour.js). It is optional: a listing without one keeps its
// normal photos and shows no tour button. Each photo saves as it is chosen,
// so a dropped connection never loses the ones before it.
import { OM2, CM, T, crmAuthHeaders, getPropertyCache, apiErrorText, showLoadError } from './ui-primitives.js';
import { escapeHtml, safeAssetUrl, cloudinarySized } from './rendering.js';
import { tourStopsFor, tourPhotos, hasTour, MAX_EXTRA_STOPS, EXTRA_LABEL_MAX } from '../../shared/property-tour.js';

const sized = (url, transform) => escapeHtml(safeAssetUrl(cloudinarySized(url, transform)));
const EXAMPLES = {
  gate: 'gate', living: 'sitting', dining: 'dining', bathroom: 'bathroom', bedroom: 'bedroom',
  road: 'road', entrance: 'gate', front: 'plot', back: 'plot',
};

function modal(id, label) {
  let el = document.getElementById(id);
  if (el) return el;
  el = document.createElement('div');
  el.className = 'mo';
  el.id = id;
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', label);
  el.addEventListener('click', e => { if (e.target === el) CM(id); });
  document.body.appendChild(el);
  return el;
}

document.addEventListener('keydown', e => {
  const viewer = document.getElementById('m-tour');
  if (viewer && viewer.classList.contains('op')) {
    if (e.key === 'Escape') CM('m-tour');
    if (e.key === 'ArrowRight') step(1);
    if (e.key === 'ArrowLeft') step(-1);
    return;
  }
  const form = document.getElementById('m-tour-edit');
  if (e.key === 'Escape' && form && form.classList.contains('op')) CM('m-tour-edit');
});

// ── Viewer ───────────────────────────────────────────────────────────────
let view = null; // { title, photos, at }

export function openPropertyTour(id) {
  const row = getPropertyCache()[id];
  const photos = tourPhotos(row).filter(p => safeAssetUrl(p.url));
  if (!photos.length) return;
  view = { title: row.title, photos, at: 0 };
  const el = modal('m-tour', 'Property tour');
  el.classList.add('tour-mo');
  drawViewer();
  OM2('m-tour');
}
window.openPropertyTour = openPropertyTour;

function step(by) {
  if (!view) return;
  view.at = Math.max(0, Math.min(view.photos.length - 1, view.at + by));
  drawViewer();
}

function drawViewer() {
  const el = document.getElementById('m-tour');
  const { photos, at } = view;
  const photo = photos[at];
  const next = photos[at + 1];
  el.innerHTML = `<div class="tour">
    <header><button type="button" class="tour-x" data-tour="close" aria-label="Close tour">✕</button><div><strong>${escapeHtml(view.title)}</strong><span>Property tour</span></div></header>
    <div class="tour-photo"><img src="${sized(photo.url, 'c_limit,w_1400,q_auto,f_auto')}" alt="${escapeHtml(photo.label)}"></div>
    <div class="tour-foot">
      <div class="tour-name"><strong aria-live="polite">${escapeHtml(photo.label)}</strong><span>${at + 1} of ${photos.length}</span></div>
      <div class="tour-stops">${photos.map((p, i) => `<button type="button" data-stop="${i}" aria-pressed="${i === at}"${i === at ? ' class="on"' : ''}>${escapeHtml(p.label)}</button>`).join('')}</div>
      <div class="tour-go"><button type="button" data-tour="back"${at ? '' : ' disabled'}>Back</button><button type="button" class="next" data-tour="next">${next ? 'Next: ' + escapeHtml(next.label) : 'Finish'}</button></div>
    </div></div>`;
  const on = el.querySelector('.tour-stops .on');
  if (on) on.scrollIntoView({ block: 'nearest', inline: 'center' });
  el.querySelector('.tour').onclick = e => {
    const stop = e.target.closest('[data-stop]');
    if (stop) { view.at = Number(stop.dataset.stop); drawViewer(); return; }
    const go = e.target.closest('[data-tour]');
    if (!go) return;
    if (go.dataset.tour === 'close' || (go.dataset.tour === 'next' && !next)) CM('m-tour');
    else step(go.dataset.tour === 'back' ? -1 : 1);
  };
  // Swiping the photo moves between stops too.
  const pic = el.querySelector('.tour-photo');
  let x = null;
  pic.ontouchstart = e => { x = e.touches.length === 1 ? e.touches[0].clientX : null; };
  pic.ontouchend = e => {
    if (x === null) return;
    const dx = e.changedTouches[0].clientX - x;
    if (Math.abs(dx) > 50) step(dx < 0 ? 1 : -1);
  };
  if (next) new Image().src = safeAssetUrl(cloudinarySized(next.url, 'c_limit,w_1400,q_auto,f_auto'));
}

// The button on a listing's photo. Empty when the lister added no tour.
export function tourButtonHtml(row) {
  return hasTour(row)
    ? `<button type="button" class="ptour" onclick="event.stopPropagation();openPropertyTour(${Number(row.id)})"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21h18M6 21V4l9-1.500V21M15 5h3v16M12 12v1"/></svg>Property tour</button>`
    : '';
}

// ── Lister's form ────────────────────────────────────────────────────────
let edit = null; // { row, extras, busy }

export async function openTourEditor(id) {
  hideTourPrompt();
  const el = modal('m-tour-edit', 'Property tour photos');
  el.innerHTML = '<div class="md" style="max-width:520px;"><div class="mb" id="tour-edit-load" style="padding:40px 20px;text-align:center;">Loading…</div></div>';
  OM2('m-tour-edit');
  try {
    const res = await fetch('/api/listings/mine', { headers: crmAuthHeaders() });
    if (!res.ok) throw new Error('Listings request failed (' + res.status + ')');
    const row = (await res.json()).find(l => Number(l.id) === Number(id));
    if (!row) throw new Error('Listing not found');
    const used = tourPhotos(row).map(p => Number((/^extra-(\d+)$/.exec(p.stop) || [])[1]) || 0);
    edit = { row, extras: Math.max(0, ...used), names: {}, busy: null };
    drawEditor();
  } catch (err) {
    console.error('Failed to open the tour form:', err);
    showLoadError('tour-edit-load', 'this listing', () => openTourEditor(id));
  }
}
window.openTourEditor = openTourEditor;

function drawEditor() {
  const { row, extras } = edit;
  const land = row.type === 'land';
  const photos = tourPhotos(row);
  const stops = tourStopsFor(row.type).concat(Array.from({ length: extras }, (_, i) => ({
    key: `extra-${i + 1}`, extra: true, tip: land ? 'Another side, the view or a landmark.' : 'The kitchen, balcony, another bedroom or the view.',
  })));
  document.getElementById('m-tour-edit').innerHTML = `<div class="md" style="max-width:520px;">
    <div class="mh"><div class="mt">Property tour photos <span class="tour-opt">Optional</span></div><button class="mx" type="button" data-act="close" aria-label="Close">✕</button></div>
    <div class="mb tour-edit">
      <p><strong>${escapeHtml(row.title)}</strong><br>Add one photo for each stop, in the order a visitor walks in. Skip any you don’t have.</p>
      <div role="status" class="tour-count">${photos.length} of ${stops.length} photos added</div>
      ${stops.map((s, i) => {
        const has = photos.find(p => p.stop === s.key);
        const name = s.extra ? (has ? has.label : edit.names[s.key] || '') : s.label;
        const busy = edit.busy === s.key;
        const title = s.extra ? (name || (land ? 'Another view' : 'Another room')) : s.label;
        return `<div class="tour-row">
          <img src="${has ? sized(has.url, 'c_fill,w_240,h_210,q_auto,f_auto') : `/tour/${EXAMPLES[s.key] || (land ? 'road' : 'room')}.svg`}" alt="${has ? 'Your photo: ' + escapeHtml(title) : 'Example of the angle for this photo'}">
          <div>
            ${s.extra && !has
              ? `<input class="fi" data-name="${s.key}" maxlength="${EXTRA_LABEL_MAX}" aria-label="Name of stop ${i + 1}" placeholder="${land ? 'Name this view' : 'Name this room, e.g. Kitchen'}" value="${escapeHtml(name)}">`
              : `<strong>${i + 1}. ${escapeHtml(title)}</strong>`}
            <span>${s.tip}</span>
            <div class="tour-row-btns">
              <label class="btn ${has ? 'bg' : 'bp'}">${busy ? 'Saving…' : has ? 'Change' : 'Add photo'}<input type="file" accept="image/jpeg,image/png,image/webp" data-file="${s.key}" aria-label="Choose photo for ${escapeHtml(title)}"${edit.busy ? ' disabled' : ''}></label>
              ${has ? `<button type="button" class="btn bg" data-drop="${s.key}" aria-label="Remove photo of ${escapeHtml(title)}"${edit.busy ? ' disabled' : ''}>Remove</button>` : ''}
            </div>
          </div></div>`;
      }).join('')}
      ${extras < MAX_EXTRA_STOPS ? `<button type="button" class="btn bg tour-more" data-act="more">${land ? '+ Add another view' : '+ Add another room'}</button>` : ''}
      <div class="tour-end">
        <button type="button" class="btn bg" data-act="preview"${photos.length ? '' : ' disabled'}>Preview tour</button>
        <button type="button" class="btn bp" data-act="close">${photos.length ? 'Done' : 'Skip for now'}</button>
      </div>
    </div></div>`;
  const el = document.querySelector('#m-tour-edit .md');
  el.onclick = e => {
    const drop = e.target.closest('[data-drop]');
    if (drop) { removePhoto(drop.dataset.drop); return; }
    const act = e.target.closest('[data-act]');
    if (!act) return;
    if (act.dataset.act === 'close') CM('m-tour-edit');
    if (act.dataset.act === 'more') { edit.extras += 1; redraw(); }
    if (act.dataset.act === 'preview') { getPropertyCache()[row.id] = { ...getPropertyCache()[row.id], ...row }; openPropertyTour(row.id); }
  };
  el.oninput = e => { if (e.target.dataset.name) edit.names[e.target.dataset.name] = e.target.value; };
  el.onchange = e => { if (e.target.dataset.file && e.target.files[0]) savePhoto(e.target.dataset.file, e.target.files[0]); };
}

// Redraws without losing the lister's place in a long form.
function redraw() {
  const before = document.querySelector('#m-tour-edit .md');
  const top = before ? before.scrollTop : 0;
  drawEditor();
  document.querySelector('#m-tour-edit .md').scrollTop = top;
}

async function send(stop, options, failed) {
  const { row } = edit;
  edit.busy = stop;
  redraw();
  try {
    const token = localStorage.getItem('omari_token');
    const res = await fetch(`/api/listings/${row.id}/tour/${stop}`, { ...options, headers: { Authorization: 'Bearer ' + token } });
    if (!res.ok) { T(await apiErrorText(res, failed)); return false; }
    row.tour_photos = (await res.json()).tour_photos;
    const cached = getPropertyCache()[row.id];
    if (cached) cached.tour_photos = row.tour_photos;
    return true;
  } catch (err) {
    console.error('Tour photo request failed:', err);
    T('The connection dropped. Your other photos are saved. Try this one again.');
    return false;
  } finally {
    if (edit && edit.row === row) { edit.busy = null; redraw(); }
  }
}

async function savePhoto(stop, file) {
  if (file.size > 10 * 1024 * 1024) { T('That photo is over 10 MB. Choose a smaller one.'); return; }
  const body = new FormData();
  body.append('label', edit.names[stop] || '');
  body.append('photo', file);
  if (await send(stop, { method: 'POST', body }, 'Could not save this photo. Please try again.')) T('Tour photo saved ✓');
}

async function removePhoto(stop) {
  if (await send(stop, { method: 'DELETE' }, 'Could not remove this photo. Please try again.')) T('Tour photo removed');
}

// ── Reaching the form ────────────────────────────────────────────────────
// Offered at the foot of the screen after a listing is submitted. It never
// blocks the page and goes away by itself.
let promptTimer = null;
export function offerTour(listingId) {
  hideTourPrompt();
  const bar = document.createElement('div');
  bar.id = 'tour-prompt';
  bar.className = 'tour-prompt';
  bar.setAttribute('role', 'status');
  bar.innerHTML = '<div><strong>Add a property tour?</strong><span>Optional photos from the gate inwards.</span></div><button type="button" class="btn bp">Add photos</button><button type="button" class="btn bg">Not now</button>';
  const [add, later] = bar.querySelectorAll('button');
  add.onclick = () => openTourEditor(listingId);
  later.onclick = hideTourPrompt;
  document.body.appendChild(bar);
  promptTimer = setTimeout(hideTourPrompt, 30000);
}

export function hideTourPrompt() {
  clearTimeout(promptTimer);
  const bar = document.getElementById('tour-prompt');
  if (bar) bar.remove();
}

// "Property tours" on the Account page: pick which listing to work on.
export async function openTourPicker() {
  const el = modal('m-tour-pick', 'Choose a listing');
  el.innerHTML = '<div class="md" style="max-width:480px;"><div class="mh"><div class="mt">Property tours</div><button class="mx" type="button" onclick="CM(\'m-tour-pick\')" aria-label="Close">✕</button></div><div class="mb" id="tour-pick">Loading…</div></div>';
  OM2('m-tour-pick');
  try {
    const res = await fetch('/api/listings/mine', { headers: crmAuthHeaders() });
    if (!res.ok) throw new Error('Listings request failed (' + res.status + ')');
    const rows = (await res.json()).filter(l => l.status !== 'archived');
    document.getElementById('tour-pick').innerHTML = rows.length
      ? rows.map(l => {
        const n = tourPhotos(l).length;
        return `<button type="button" class="acct-row" onclick="CM('m-tour-pick');openTourEditor(${Number(l.id)})"><span><strong>${escapeHtml(l.title)}</strong><small>${n ? n + (n === 1 ? ' tour photo' : ' tour photos') : 'No tour yet'}</small></span><i aria-hidden="true">›</i></button>`;
      }).join('')
      : 'Add a listing first. Then you can give it a tour.';
  } catch (err) {
    console.error('Failed to load listings for tours:', err);
    showLoadError('tour-pick', 'your listings', openTourPicker);
  }
}
window.openTourPicker = openTourPicker;
