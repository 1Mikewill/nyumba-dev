// Pure HTML rendering helpers. Use these whenever a value can originate from
// an API, user input, or stored data before placing it in an HTML string.

const HTML_ESCAPES = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => HTML_ESCAPES[character]);
}

// Listing image URLs may be absolute (Cloudinary) or site-relative. Reject
// data/javascript/protocol-relative values before they enter an HTML attribute.
export function safeAssetUrl(value) {
  if (typeof value !== 'string') return '';
  const url = value.trim();
  if (/^https?:\/\//i.test(url) || /^\/(?!\/)/.test(url)) return url;
  return '';
}

// A resized copy of one of our Cloudinary uploads, asked for at delivery time
// (e.g. 'c_fill,w_240,h_240,q_auto,f_auto') instead of downloading the full
// stored photo. Anything that isn't a plain Cloudinary upload URL -- including
// one that already carries a transformation -- comes back unchanged (after the
// same safety check as safeAssetUrl), so it's safe to call on any photo URL.
export function cloudinarySized(url, transform) {
  const safe = safeAssetUrl(url);
  const match = safe.match(/^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/)(.+)$/);
  if (!match) return safe;
  const first = match[2].split('/')[0];
  if (first.split(',').every(part => /^[a-z]{1,3}_[^/]*$/.test(part))) return safe;
  return match[1] + transform + '/' + match[2];
}

export function safeInteger(value) {
  const numeric = Number(value);
  return Number.isSafeInteger(numeric) && numeric >= 0 ? numeric : null;
}

// For the legacy inline handlers that have not yet been migrated to
// addEventListener, serialize the value as JavaScript and then HTML-escape the
// attribute payload. This prevents a value from breaking out of the handler.
export function escapeInlineHandlerValue(value) {
  return escapeHtml(JSON.stringify(value));
}

// Avatar contents: the profile photo when there is one, otherwise the person's
// initials. The URL goes through safeAssetUrl (http(s) or same-origin only) and
// is escaped, so a stored value can't inject markup.
export function avatarHtml(name, url, sizeStyle = 'width:100%;height:100%;') {
  const src = safeAssetUrl(url);
  if (src) return `<img src="${escapeHtml(src)}" alt="" style="${sizeStyle}object-fit:cover;border-radius:50%;display:block;">`;
  return escapeHtml(initialsOf(name));
}

function initialsOf(name) {
  return (String(name || '').trim().split(/\s+/).map(w => w[0]).join('').slice(0, 2) || 'U').toUpperCase();
}

// The same photo-or-initials choice for the tall photo tile on the agent and
// provider cards (.pro-tile in main.css): the photo fills the tile edge to
// edge instead of being cropped to a circle.
export function photoTileHtml(name, url) {
  const src = safeAssetUrl(url);
  if (src) return `<img src="${escapeHtml(src)}" alt="" loading="lazy" decoding="async">`;
  return escapeHtml(initialsOf(name));
}
