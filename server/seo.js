// Server-side SEO: meta/OG/JSON-LD tag injection for list pages, plus
// sitemap.xml/robots.txt. Deliberately scoped to pages that already have
// real, crawlable URLs (home + the static PAGE_META pages + /for-sale and
// /for-rent, county-filtered or not) -- individual listing detail pages
// aren't a routable concept in the frontend yet (see docs/ROADMAP.md).
//
// The route-matching and title/description logic here is a hand-kept mirror
// of pathToRoute() (src/js/routing.js) and updatePageMeta()/PAGE_META
// (src/js/app.js) so a server-rendered crawler and a client-rendered browser
// never disagree about a given URL's title. If those change, update here too.

import { agentSalesText } from '../shared/agent-links.js';
import { KENYA_COUNTIES } from './data/counties.js';
import { sharePhotoUrls, sizedPhotoUrl, listingCheckLine, previewStampTransform, isVerifiedListing } from '../shared/share-photos.js';

export function slugifyCounty(name) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}
export function unslugifyCounty(slug) {
  return slug.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

const PAGE_META = {
  stays:    { title: 'BnB & Stays - OMARI',      desc: 'Short-term BnB and stay rentals across Kenya.' },
  land:     { title: 'Land & Plots - OMARI',     desc: 'Land and plots for sale across Kenya.' },
  agents:   { title: 'Find an Agent - OMARI',    desc: 'Verified real estate agents across Kenya.' },
  market:   { title: 'Market Trends - OMARI',    desc: 'Kenya property market trends and price data.' },
  services: { title: 'Home Services - OMARI',    desc: 'Trusted home service providers across Kenya.' },
};

const DEFAULT_META = {
  title: 'OMARI - Kenya Real Estate',
  desc: "One marketplace and agency to buy, rent, stay and invest in Kenyan property.",
};

// Matches the list-page URL shapes this pass covers. Anything else falls
// through to the default meta (same as the client's updatePageMeta fallback).
const PROPERTIES_RE = /^\/for-(sale|rent)(?:\/([a-z0-9-]+))?\/?$/;

export function metaForPath(pathname) {
  if (pathname === '/' || pathname === '') {
    return { ...DEFAULT_META, url: pathname };
  }
  const m = pathname.match(PROPERTIES_RE);
  if (m) {
    const mode = m[1] === 'rent' ? 'rent' : 'buy';
    const county = m[2] ? unslugifyCounty(m[2]) : null;
    const modeLabel = mode === 'rent' ? 'Rent' : 'Buy';
    const title = (county ? `${modeLabel} Properties in ${county}` : `${modeLabel} Properties`) + ' - OMARI';
    const desc = county
      ? `Properties to ${mode} in ${county}, Kenya.`
      : 'Browse properties for sale and rent across Kenya.';
    return { title, desc, url: pathname };
  }
  const id = pathname.replace(/^\/|\/$/g, '');
  if (PAGE_META[id]) return { ...PAGE_META[id], url: pathname };
  return { ...DEFAULT_META, url: pathname };
}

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
export function injectMeta(html, meta, siteOrigin) {
  const fullUrl = siteOrigin + meta.url;
  const safeTitle = escapeHtml(meta.title);
  const safeDesc = escapeHtml(meta.desc);

  // Replacements are functions so that $&, $' or $` in a listing's own words
  // stay as typed instead of pasting parts of the page into the tag.
  let out = html
    .replace(/<title>.*?<\/title>/, () => `<title>${safeTitle}</title>`)
    .replace(
      /<meta name="description" id="meta-description" content="[^"]*">/,
      () => `<meta name="description" id="meta-description" content="${safeDesc}">`
    );

  // Images may be relative (/uploads/...) in local setups; preview apps need
  // absolute URLs, so those are made absolute against this site.
  const images = (meta.images || []).map(u => (/^https?:\/\//i.test(u) ? u : siteOrigin + u));
  const jsonLd = {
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
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="OMARI">`,
    ...images.map(u => `<meta property="og:image" content="${escapeHtml(u)}">`),
    `<meta name="twitter:card" content="${images.length ? 'summary_large_image' : 'summary'}">`,
    `<meta name="twitter:title" content="${safeTitle}">`,
    `<meta name="twitter:description" content="${safeDesc}">`,
    ...(images.length ? [`<meta name="twitter:image" content="${escapeHtml(images[0])}">`] : []),
    `<link rel="canonical" href="${fullUrl}">`,
    `<script type="application/ld+json">${escapeJsonForScriptTag(JSON.stringify(jsonLd))}</script>`,
  ].join('\n  ');

  out = out.replace('</head>', () => `  ${extraTags}\n</head>`);
  return out;
}

const STATIC_PAGES = ['/', '/stays', '/land', '/agents', '/market', '/services'];

export function buildSitemapXml(siteOrigin) {
  const urls = [...STATIC_PAGES, '/for-sale', '/for-rent'];
  for (const county of KENYA_COUNTIES) {
    const slug = slugifyCounty(county);
    urls.push(`/for-sale/${slug}`, `/for-rent/${slug}`);
  }
  const body = urls
    .map(u => `  <url><loc>${escapeHtml(siteOrigin + u)}</loc></url>`)
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}

export function buildRobotsTxt(siteOrigin) {
  return `User-agent: *\nAllow: /\nSitemap: ${siteOrigin}/sitemap.xml\n`;
}
