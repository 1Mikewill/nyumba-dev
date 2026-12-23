// Writes a page's title, description, link preview tags and structured data
// into the app's HTML, plus sitemap.xml and robots.txt. What each address
// says is decided in server/site-render.js and shared/site-pages.js.

import { agentSalesText } from '../shared/agent-links.js';
import { sharePhotoUrls, sizedPhotoUrl, listingCheckLine, previewStampTransform, isVerifiedListing } from '../shared/share-photos.js';

// Link preview tags for one shared listing (/listing/<id> or a stay's
// /stay/<slug>-<id> direct booking link). WhatsApp, Facebook and X read these
// to draw the preview card, so a pasted link shows the listing's own photos
// (the same ones the share modal sends, shared/share-photos.js), sized to the
// 1200x630 these apps crop to.
export function listingMeta(row, pathname) {
  const kes = n => 'KES ' + Math.round(Number(n) || 0).toLocaleString('en-KE');
  const unit = row.type === 'rent' ? '/mo' : row.type === 'stay' ? '/night' : '';
  const kind = row.type === 'rent' ? 'For rent' : row.type === 'stay' ? 'Stay' : row.type === 'land' ? 'Land for sale' : 'For sale';
  const place = [row.town || row.area, row.county].filter(Boolean).join(', ');
  const specs = [
    row.bedrooms ? `${row.bedrooms} bed` : '',
    row.bathrooms ? `${row.bathrooms} bath` : '',
    row.size || '',
  ].filter(Boolean).join(' · ');
  const summary = String(row.description || '').replace(/\s+/g, ' ').trim();
  // The listing number and where to check it always fit: the summary is cut
  // to leave room for them (shared/share-photos.js listingCheckLine).
  const check = row.id != null ? listingCheckLine(row) : '';
  const head = [`${kind} in ${place || 'Kenya'} · ${kes(row.price)}${unit}`, specs, summary].filter(Boolean).join('. ');
  const room = 280 - (check ? check.length + 2 : 0);
  const desc = check ? `${head.slice(0, Math.max(0, room)).replace(/[.\s]+$/, '')}. ${check}` : head.slice(0, 280);
  const stamp = previewStampTransform(row);
  return {
    title: row.id != null
      ? `${row.title} - OMARI #${row.id}${isVerifiedListing(row) ? ' · Verified' : ''}`
      : `${row.title} - OMARI`,
    desc,
    url: pathname,
    type: 'listing',
    images: sharePhotoUrls(row, 2).map(u => sizedPhotoUrl(u, 'c_fill,w_1200,h_630,q_auto,f_jpg' + (stamp ? '/' + stamp : ''))),
  };
}

// Link preview tags for a shared agent card (/agent/<id>).
export function agentMeta(agent, pathname) {
  const place = agent.location || 'Kenya';
  const n = Number(agent.review_count) || 0;
  const facts = [
    `Verified agent in ${place}`,
    n > 0 ? `Rated ${agent.rating} out of 5 by ${n} client${n === 1 ? '' : 's'}` : '',
    Number(agent.total_sales) > 0 ? agentSalesText(agent.total_sales) : '',
  ].filter(Boolean);
  return {
    title: `${agent.name}, agent - OMARI`,
    desc: `${facts.join('. ')}. See their card and message them on OMARI.`,
    url: pathname,
    images: agent.avatar_url ? [agent.avatar_url] : [],
  };
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function escapeJsonForScriptTag(json) {
  // Prevent a literal "</script" inside JSON-LD data from prematurely closing
  // the script tag it's embedded in.
  return json.replace(/</g, '\\u003c');
}

// Injects <title>/description + OG/Twitter tags + JSON-LD into a cached copy
// of index.html's raw markup. Pure string function -- no I/O -- so it's easy
// to unit test and reuse for every request without re-reading the file.
export function injectMeta(html, meta, siteOrigin, body = '') {
  const fullUrl = siteOrigin + meta.url;
  const safeTitle = escapeHtml(meta.title);
  // A listing's preview card and its search result want different titles.
  const safePageTitle = escapeHtml(meta.pageTitle || meta.title);
  const safeDesc = escapeHtml(meta.desc);

  // Replacements are functions so that $&, $' or $` in a listing's own words
  // stay as typed instead of pasting parts of the page into the tag.
  let out = html
    .replace(/<title>.*?<\/title>/, () => `<title>${safePageTitle}</title>`)
    .replace(
      /<meta name="description" id="meta-description" content="[^"]*">/,
      () => `<meta name="description" id="meta-description" content="${safeDesc}">`
    );

  // Images may be relative (/uploads/...) in local setups; preview apps need
  // absolute URLs, so those are made absolute against this site.
  const images = (meta.images || []).map(u => (/^https?:\/\//i.test(u) ? u : siteOrigin + u));
  const jsonLd = meta.jsonLd || {
    '@context': 'https://schema.org',
    '@type': meta.type === 'listing' ? 'WebPage' : 'CollectionPage',
    name: meta.title,
    description: meta.desc,
    url: fullUrl,
    ...(images.length ? { image: images } : {}),
  };

  const extraTags = [
    `<meta property="og:title" content="${safeTitle}">`,
    `<meta property="og:description" content="${safeDesc}">`,
    `<meta property="og:url" content="${escapeHtml(fullUrl)}">`,
    `<meta property="og:type" content="${meta.ogType || 'website'}">`,
    `<meta property="og:site_name" content="OMARI Platform">`,
    `<meta property="og:locale" content="en_KE">`,
    ...images.map(u => `<meta property="og:image" content="${escapeHtml(u)}">`),
    `<meta name="twitter:card" content="${images.length ? 'summary_large_image' : 'summary'}">`,
    `<meta name="twitter:title" content="${safeTitle}">`,
    `<meta name="twitter:description" content="${safeDesc}">`,
    ...(images.length ? [`<meta name="twitter:image" content="${escapeHtml(images[0])}">`] : []),
    // A page kept out of search has no preferred address to name.
    meta.robots ? `<meta name="robots" content="${meta.robots}">` : `<link rel="canonical" href="${escapeHtml(fullUrl)}">`,
    `<script type="application/ld+json">${escapeJsonForScriptTag(JSON.stringify(jsonLd))}</script>`,
  ].join('\n  ');

  out = out.replace('</head>', () => `  ${extraTags}\n</head>`);
  if (body) out = out.replace('<div id="prerender"></div>', () => `<div id="prerender"><main>${body}</main></div>`);
  return out;
}

// entries: [{ loc, lastmod }] from sitemapEntries() (server/site-render.js).
export function buildSitemapXml(siteOrigin, entries) {
  const body = entries.map(({ loc, lastmod }) => {
    const date = lastmod && !Number.isNaN(new Date(lastmod).getTime()) ? `<lastmod>${new Date(lastmod).toISOString().slice(0, 10)}</lastmod>` : '';
    return `  <url><loc>${escapeHtml(siteOrigin + loc)}</loc>${date}</url>`;
  }).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}

// Everyone is welcome, search engines and AI assistants alike (Googlebot,
// Bingbot, OAI-SearchBot, PerplexityBot and the rest all follow this group).
// Private pages are kept out with a noindex tag instead of a block here: a
// blocked page can still be listed, just without a description.
export function buildRobotsTxt(siteOrigin) {
  return `User-agent: *\nAllow: /\nSitemap: ${siteOrigin}/sitemap.xml\n`;
}
