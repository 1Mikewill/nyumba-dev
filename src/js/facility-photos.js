// Facility photos (Spa, Pool, Go-Karting...): one place that turns a
// facility's uploaded photos into a thumbnail and opens them full size.
// Used by the stay quick view, the building view, the booking form's
// add-ons and the host's own Facilities list, so all four show the same
// picture and open the same gallery.
import { escapeHtml, safeAssetUrl } from './rendering.js';
import { T } from './ui-primitives.js';

export const FACILITY_UNIT_LABEL = { per_booking:'per booking', per_night:'per night', per_guest:'per guest', per_session:'per session' };

// What each rendered thumbnail opens, keyed by facility id. Filled as
// thumbnails render, so an onclick only has to carry the id.
const SEEN = new Map();

// The facility's photos with the cover first, unsafe or repeated URLs dropped.
export function facilityPhotoUrls(f){
  if(!f) return [];
  var all = [f.cover_photo].concat(Array.isArray(f.photos) ? f.photos : []);
  var out = [];
  all.forEach(function(u){
    var safe = safeAssetUrl(u);
    if(safe && out.indexOf(safe) === -1) out.push(safe);
  });
  return out;
}

// A square thumbnail button, or '' when the facility has no photos. Inside a
// <label> (the booking add-ons) it opens the photos without ticking the box.
export function facilityThumbHtml(f, size){
  var id = Number(f && f.id);
  var photos = facilityPhotoUrls(f);
  if(!Number.isInteger(id) || !photos.length) return '';
  SEEN.set(id, { name: String(f.name || 'Facility'), photos: photos });
  var px = Number(size) || 48;
  var count = photos.length > 1 ? '<span class="fac-thumb-n">'+photos.length+'</span>' : '';
  return '<button type="button" class="fac-thumb" style="width:'+px+'px;height:'+px+'px;"'
    +' onclick="event.preventDefault();event.stopPropagation();openFacilityPhotos('+id+')"'
    +' aria-label="See photos of '+escapeHtml(f.name)+'" title="See photos">'
    +'<img src="'+escapeHtml(photos[0])+'" alt="" loading="lazy">'+count
    +'</button>';
}

// The priced facility list shown in a stay's quick view and a building's view.
export function facilityListHtml(facs){
  if(!Array.isArray(facs) || !facs.length) return '';
  return '<div class="rv-fac-title">✨ Facilities you can add</div>'+facs.map(function(f){
    return '<div class="rv-fac">'
      +facilityThumbHtml(f, 48)
      +'<span>'+escapeHtml(f.name)+(f.description ? '<small>'+escapeHtml(f.description)+'</small>' : '')+'</span>'
      +'<b>KES '+Number(f.price).toLocaleString()+' '+escapeHtml(FACILITY_UNIT_LABEL[f.rate_unit] || String(f.rate_unit || ''))+'</b>'
    +'</div>';
  }).join('');
}

export function openFacilityPhotos(id){
  var entry = SEEN.get(Number(id));
  if(!entry || !entry.photos.length){ T('This facility has no photos yet'); return; }
  if(typeof window.openPhotoGallery !== 'function'){ window.open(entry.photos[0], '_blank', 'noopener'); return; }
  window.openPhotoGallery(entry.name, entry.photos, 0);
}
if (typeof window !== 'undefined') window.openFacilityPhotos = openFacilityPhotos;
