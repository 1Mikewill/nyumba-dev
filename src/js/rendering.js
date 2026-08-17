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
