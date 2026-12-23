// What a crawler gets for each address: the right status code, title and
// description, structured data, and the page's real text and links.
//
// The app fills its pages with JavaScript. Google can run that, but many AI
// and social crawlers can't, and used to receive an empty page. So the server
// puts the same content (live listings, guides, the explanations in
// shared/site-pages.js) into #prerender, and the app removes it the moment it
// takes over. It must only ever hold what a visitor also sees.
import { SECTIONS, HOME, BRAND, PLACE_SECTIONS, parseSectionPath, sectionPath, sectionText, guideHtml, placesBySection, slugify, escapeText as esc } from '../shared/site-pages.js';
import { BLOG_ARTICLES, BLOG_ORDER, articlePath, articleIdFromPath, articleBodyToHtml } from '../shared/articles.js';
import { listingIdFromPath, sharePhotoUrls, sizedPhotoUrl, isVerifiedListing } from '../shared/share-photos.js';
import { agentIdFromPath, agentSalesText } from '../shared/agent-links.js';
import { SKILL_OPTIONS, normalizeSkill } from '../shared/service-skills.js';
import { SITE_URL } from '../shared/site.js';
import { findPublicListing } from './publicListing.js';
import { listingMeta, agentMeta } from './seo.js';

const LISTED = 24;
// Live, a new town can take five minutes to appear in links and the sitemap.
const CACHE_MS = process.env.NODE_ENV === 'production' ? 5 * 60 * 1000 : 0;

const kes = n => 'KES ' + Math.round(Number(n) || 0).toLocaleString('en-KE');
const UNIT = { rent: ' a month', stay: ' a night' };
const priceText = row => kes(row.price) + (UNIT[row.type] || '');
const placeText = row => [...new Set([row.town || row.area, row.county].filter(Boolean))].join(', ');
const SECTION_OF_TYPE = { stay: 'stays', rent: 'rent', buy: 'sale', land: 'land' };

// ── Database reads ──────────────────────────────────────────────────────
// The same visibility rule as GET /api/listings (server/publicListing.js).
function liveListings(db) {
  return db('listings as l').leftJoin('properties as pr', 'l.property_id', 'pr.id')
    .where('l.status', 'live')
    .where(q => { q.whereNull('l.property_id').orWhere('pr.status', 'live'); });
}

let placeCache = null;
export function clearPlacesCache() { placeCache = null; }

// Which places and trades have something to show, so links and the sitemap
// never point at an empty page.
export async function publicPlaces(db) {
  if (placeCache && Date.now() - placeCache.at < CACHE_MS) return placeCache.data;
  const counts = await liveListings(db).groupBy('l.type', 'l.county', 'l.town').select('l.type', 'l.county', 'l.town').count('* as n');
  const providers = await db('service_providers').where({ verified: true }).select('skills');
  const skills = new Set();
  for (const p of providers) {
    let list = p.skills;
    if (typeof list === 'string') { try { list = JSON.parse(list); } catch { list = []; } }
    if (Array.isArray(list)) list.forEach(s => skills.add(normalizeSkill(s)));
  }
  const data = { ...placesBySection(counts), skills: SKILL_OPTIONS.map(s => s.value).filter(v => skills.has(v)) };
  placeCache = { at: Date.now(), data };
  return data;
}

// ── HTML pieces ─────────────────────────────────────────────────────────
function listingItem(row) {
  const photo = sharePhotoUrls(row, 1)[0];
  const facts = [placeText(row), row.bedrooms ? `${row.bedrooms} bedroom${Number(row.bedrooms) === 1 ? '' : 's'}` : '', row.size].filter(Boolean).join(' · ');
  return `<li>${photo ? `<img src="${esc(sizedPhotoUrl(photo, 'c_fill,w_480,h_320,q_auto,f_auto'))}" alt="${esc(row.title)}" width="240" height="160" loading="lazy">` : ''}`
    + `<h2><a href="/listing/${row.id}">${esc(row.title)}</a></h2><p><strong>${priceText(row)}</strong></p><p>${esc(facts)}</p></li>`;
}

const cards = rows => (rows.length ? `<ul class="pr-cards">${rows.map(listingItem).join('')}</ul>` : '');
const crumbs = list => `<nav aria-label="Breadcrumb">${list.map(([href, name], i) => (i < list.length - 1 ? `<a href="${esc(href)}">${esc(name)}</a> › ` : `<span>${esc(name)}</span>`)).join('')}</nav>`;

// ── Structured data ─────────────────────────────────────────────────────
const ORG_ID = `${SITE_URL}/#organization`;
const ORGANIZATION = {
  '@type': 'Organization', '@id': ORG_ID, name: BRAND, alternateName: ['OMARI', 'omariplatform'], legalName: 'Agora Prasis Group Limited',
  url: `${SITE_URL}/`, logo: `${SITE_URL}/favicon-512.png`, description: SECTIONS.about.intro,
  areaServed: { '@type': 'Country', name: 'Kenya' },
  address: { '@type': 'PostalAddress', addressLocality: 'Nairobi', addressCountry: 'KE' },
  contactPoint: { '@type': 'ContactPoint', contactType: 'customer service', telephone: '+254181878304', areaServed: 'KE' },
  sameAs: ['https://www.instagram.com/omariplatform', 'https://www.facebook.com/profile.php?id=61594973908557', 'https://www.tiktok.com/@omariplatform'],
};
const breadcrumbLd = list => ({
  '@type': 'BreadcrumbList',
  itemListElement: list.map(([href, name], i) => ({ '@type': 'ListItem', position: i + 1, name, item: SITE_URL + href })),
});
const itemListLd = rows => ({
  '@type': 'ItemList', numberOfItems: rows.length,
  itemListElement: rows.map((r, i) => ({ '@type': 'ListItem', position: i + 1, url: `${SITE_URL}/listing/${r.id}`, name: r.title })),
});
const graph = (...nodes) => ({ '@context': 'https://schema.org', '@graph': nodes.filter(Boolean) });

// ── Pages ───────────────────────────────────────────────────────────────
async function homePage(db) {
  const rows = await liveListings(db).orderByRaw('l.featured DESC NULLS LAST, l.created_at DESC').limit(12).select('l.*');
  const places = await publicPlaces(db);
  const list = Object.values(SECTIONS).map(s => `<li><a href="${s.path}">${esc(s.nav)}</a>: ${esc(s.intro.replaceAll('{place}', 'Kenya').split('. ')[0].replace(/\.$/, ''))}.</li>`).join('');
  const top = PLACE_SECTIONS.flatMap(k => places[k].slice(0, 6).map(p => `<li><a href="${sectionPath(k, p.slug)}">${esc(sectionText(k, p.county ? { county: p.name } : { place: p.name }).h1)}</a></li>`)).join('');
  return {
    meta: { title: HOME.title, desc: HOME.desc, url: '/', jsonLd: graph(ORGANIZATION, { '@type': 'WebSite', '@id': `${SITE_URL}/#website`, url: `${SITE_URL}/`, name: BRAND, alternateName: ['OMARI', 'omariplatform.co.ke'], publisher: { '@id': ORG_ID }, inLanguage: 'en-KE' }) },
    body: `<h1>${esc(HOME.h1)}</h1><p>${esc(HOME.intro)}</p><ul class="pg-links">${list}</ul>${cards(rows)}${top ? `<h2>Popular places</h2><ul class="pg-links">${top}</ul>` : ''}`,
  };
}

async function sectionPage(db, route) {
  const { key, slug, county, place, skill } = route;
  const s = SECTIONS[key];
  const places = await publicPlaces(db);
  const at = { slug, county, place, skill };
  const t = sectionText(key, at);
  const url = sectionPath(key, slug);
  const trail = [['/', 'Home'], [s.path, s.nav]];
  if (slug) trail.push([url, county || place || skill.label]);

  let status = 200;
  let robots;
  let rows = [];
  let items = '';
  if (s.type) {
    const known = !slug || places[key].some(p => p.slug === slug);
    if (!known) {
      // A real county with nothing listed yet still opens, but stays out of
      // search results until it has something to show. Any other name isn't a
      // page.
      if (!county) return null;
      robots = 'noindex, follow';
    }
    let q = liveListings(db).where('l.type', s.type);
    if (county) q = q.where('l.county', county);
    if (place) q = q.whereRaw('lower(trim(l.town)) = ?', [place.toLowerCase()]);
    rows = await q.orderBy('l.created_at', 'desc').limit(LISTED).select('l.*');
    items = rows.length ? cards(rows) : `<p>No ${esc(s.plural)} listed${slug ? ` in ${esc(county || place)}` : ''} yet.</p>`;
  } else if (key === 'services') {
    if (skill && !places.skills.includes(skill.value)) robots = 'noindex, follow';
    const all = await db('service_providers').where({ verified: true }).orderBy('created_at', 'desc').limit(200).select('id', 'name', 'location', 'skills', 'bio');
    const has = p => { let l = p.skills; if (typeof l === 'string') { try { l = JSON.parse(l); } catch { l = []; } } return (Array.isArray(l) ? l : []).map(normalizeSkill); };
    const shown = all.filter(p => !skill || has(p).includes(skill.value)).slice(0, LISTED);
    items = shown.length ? `<ul class="pr-cards">${shown.map(p => `<li><h2>${esc(p.name)}</h2><p>${esc([p.location, has(p).map(v => SKILL_OPTIONS.find(o => o.value === v)?.label).filter(Boolean).join(', ')].filter(Boolean).join(' · '))}</p></li>`).join('')}</ul>` : '';
  } else if (key === 'agents') {
    const agents = await db('agents').join('users', 'agents.user_id', 'users.id').where('agents.verified', true).orderBy('agents.created_at', 'desc').limit(50)
      .select('agents.id', 'agents.location', 'agents.total_sales', 'users.name');
    items = agents.length ? `<ul class="pr-cards">${agents.map(a => `<li><h2><a href="/agent/${a.id}">${esc(a.name)}</a></h2><p>${esc(a.location || 'Kenya')} · ${esc(agentSalesText(a.total_sales))}</p></li>`).join('')}</ul>` : '';
  } else if (key === 'blog') {
    items = `<ul class="pr-cards">${BLOG_ORDER.map(id => { const a = BLOG_ARTICLES[id]; return `<li><h2><a href="${articlePath(id)}">${esc(a.title)}</a></h2><p>${esc(a.summary)}</p></li>`; }).join('')}</ul>`;
  }
  const images = rows.length ? sharePhotoUrls(rows[0], 1).map(u => sizedPhotoUrl(u, 'c_fill,w_1200,h_630,q_auto,f_jpg')) : [];
  return {
    status,
    meta: {
      title: t.title, desc: t.desc, url, robots, images,
      jsonLd: graph(
        { '@type': key === 'about' ? 'AboutPage' : 'CollectionPage', name: t.h1, description: t.desc, url: SITE_URL + url, ...(rows.length ? { mainEntity: itemListLd(rows) } : {}) },
        breadcrumbLd(trail),
        key === 'about' ? ORGANIZATION : null,
        key === 'rental' ? { '@type': 'Service', name: t.h1, description: t.desc, serviceType: 'Rental management system', url: SITE_URL + url, provider: { '@type': 'Organization', '@id': ORG_ID, name: BRAND }, areaServed: { '@type': 'Country', name: 'Kenya' } } : null,
      ),
    },
    body: `${crumbs(trail)}<h1>${esc(t.h1)}</h1>${items}${guideHtml(key, at, places)}`,
  };
}

async function listingPage(db, id) {
  const row = await findPublicListing(db, id);
  if (!row) return null;
  const key = SECTION_OF_TYPE[row.type] || 'sale';
  const s = SECTIONS[key];
  const url = `/listing/${row.id}`;
  const base = listingMeta(row, url);
  const where = placeText(row) || 'Kenya';
  const kind = { rent: 'for rent', stay: 'BnB stay', land: 'land for sale' }[row.type] || 'for sale';
  const photos = sharePhotoUrls(row, 12);
  const description = String(row.description || '').trim();
  const places = await publicPlaces(db);
  const near = places[key].filter(p => p.slug === slugify(row.town) || p.slug === slugify(row.county));
  const others = await liveListings(db).where({ 'l.type': row.type, 'l.county': row.county }).whereNot('l.id', row.id).orderBy('l.created_at', 'desc').limit(6).select('l.*');
  const facts = [['Price', priceText(row)], ['Location', where], ['Bedrooms', row.bedrooms], ['Bathrooms', row.bathrooms], ['Size', row.size], ['Land use', row.type === 'land' ? row.zoning : ''],
    ['Sleeps', row.type === 'stay' && row.max_guests ? `${row.max_guests} guests` : ''], ['Listed by', row.agent_name], ['Ownership', isVerifiedListing(row) ? 'Verified: OMARI reviewed an ownership document' : ''], ['Listing number', `#${row.id}`]].filter(([, v]) => v);
  const trail = [['/', 'Home'], [s.path, s.nav], [url, row.title]];
  const about = {
    '@type': row.type === 'land' ? 'Place' : row.type === 'stay' || /apartment/i.test(row.property_type || '') ? 'Accommodation' : 'House',
    name: row.title,
    address: { '@type': 'PostalAddress', ...(row.town || row.area ? { addressLocality: row.town || row.area } : {}), ...(row.county ? { addressRegion: row.county } : {}), addressCountry: 'KE' },
    ...(row.type !== 'land' && row.bedrooms ? { numberOfBedrooms: Number(row.bedrooms) } : {}),
    ...(row.type !== 'land' && row.bathrooms ? { numberOfBathroomsTotal: Number(row.bathrooms) } : {}),
  };
  return {
    status: 200,
    meta: {
      ...base,
      pageTitle: `${row.title}, ${where} (${kind}, ${kes(row.price)}${row.type === 'rent' ? '/month' : row.type === 'stay' ? '/night' : ''}) | ${BRAND}`,
      jsonLd: graph({
        '@type': 'RealEstateListing', name: row.title, description: description.slice(0, 500) || base.desc, url: SITE_URL + url,
        ...(row.created_at ? { datePosted: new Date(row.created_at).toISOString().slice(0, 10) } : {}),
        ...(photos.length ? { image: photos.map(u => (/^https?:/i.test(u) ? u : SITE_URL + u)) } : {}),
        offers: { '@type': 'Offer', price: Number(row.price) || 0, priceCurrency: 'KES', availability: 'https://schema.org/InStock', url: SITE_URL + url,
          ...(UNIT[row.type] ? { priceSpecification: { '@type': 'UnitPriceSpecification', price: Number(row.price) || 0, priceCurrency: 'KES', unitText: row.type === 'rent' ? 'MONTH' : 'NIGHT' } } : {}) },
        about,
      }, breadcrumbLd(trail)),
    },
    body: `${crumbs(trail)}<h1>${esc(row.title)}</h1>`
      + photos.slice(0, 4).map(u => `<img src="${esc(sizedPhotoUrl(u, 'c_fill,w_720,h_480,q_auto,f_auto'))}" alt="${esc(row.title)} in ${esc(where)}" width="360" height="240">`).join('')
      + `<dl class="pr-facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>`
      + (description ? `<h2>About this property</h2>${description.split(/\n+/).map(p => `<p>${esc(p)}</p>`).join('')}` : '')
      + (near.length ? `<ul class="pg-links">${near.map(p => `<li><a href="${sectionPath(key, p.slug)}">${esc(sectionText(key, p.county ? { county: p.name } : { place: p.name }).h1)}</a></li>`).join('')}</ul>` : '')
      + (others.length ? `<h2>More in ${esc(row.county)}</h2>${cards(others)}` : ''),
  };
}

function articlePage(id) {
  const a = BLOG_ARTICLES[id];
  const url = articlePath(id);
  const trail = [['/', 'Home'], ['/blog', SECTIONS.blog.nav], [url, a.title]];
  return {
    status: 200,
    meta: {
      title: `${a.title} | ${BRAND}`, desc: a.summary, url, ogType: 'article',
      // `checked` is when the facts were last verified, not a publication
      // date (shared/articles.js), so no date is claimed here.
      jsonLd: graph({ '@type': 'Article', headline: a.title, description: a.summary, url: SITE_URL + url, mainEntityOfPage: SITE_URL + url, inLanguage: 'en-KE', articleSection: a.cat, image: `${SITE_URL}/category-blog.jpg`,
        author: { '@type': 'Organization', '@id': ORG_ID, name: BRAND, url: `${SITE_URL}/` }, publisher: { '@type': 'Organization', '@id': ORG_ID, name: BRAND, logo: { '@type': 'ImageObject', url: ORGANIZATION.logo } } }, breadcrumbLd(trail)),
    },
    body: `${crumbs(trail)}<article><h1>${esc(a.title)}</h1><p>${esc(a.summary)}</p><p>Facts checked ${esc(a.checked)}</p>${articleBodyToHtml(a.body).replace(/<(\/?)h3/g, '<$1h2')}</article>`
      + `<h2>More guides</h2><ul class="pg-links">${BLOG_ORDER.filter(x => x !== id).map(x => `<li><a href="${articlePath(x)}">${esc(BLOG_ARTICLES[x].title)}</a></li>`).join('')}</ul>`,
  };
}

async function agentPage(db, id) {
  const agent = await db('agents').join('users', 'agents.user_id', 'users.id').where({ 'agents.id': id, 'agents.verified': true })
    .first('agents.id', 'agents.user_id', 'agents.location', 'agents.rating', 'agents.review_count', 'agents.total_sales', 'users.name', 'users.avatar_url');
  if (!agent) return null;
  const url = `/agent/${agent.id}`;
  const meta = agentMeta(agent, url);
  const rows = await liveListings(db).where('l.agent_id', agent.user_id).orderBy('l.created_at', 'desc').limit(LISTED).select('l.*');
  const trail = [['/', 'Home'], ['/agents', SECTIONS.agents.nav], [url, agent.name]];
  return {
    status: 200,
    meta: { ...meta, pageTitle: `${agent.name}, Real Estate Agent in ${agent.location || 'Kenya'} | ${BRAND}`,
      jsonLd: graph({ '@type': 'ProfilePage', url: SITE_URL + url, mainEntity: { '@type': 'Person', name: agent.name, jobTitle: 'Real estate agent' } }, breadcrumbLd(trail)) },
    body: `${crumbs(trail)}<h1>${esc(agent.name)}</h1><p>${esc(meta.desc)}</p>${rows.length ? `<h2>Listings by ${esc(agent.name)}</h2>${cards(rows)}` : ''}`,
  };
}

// The app's own page ids, read from its HTML so this list can't go stale.
export function appPageIds(html) {
  return new Set([...html.matchAll(/<div id="([a-z-]+)" class="page/g)].map(m => m[1]));
}

// The page for one address. `appPages` are the ids of the app's own pages, so
// a dashboard or the sign-in page loads normally but stays out of search.
export async function resolvePage(db, pathname, appPages) {
  if (pathname === '/') return { status: 200, ...(await homePage(db)) };
  const missing = {
    status: 404,
    meta: { title: `Page not found | ${BRAND}`, desc: HOME.desc, url: pathname, robots: 'noindex' },
    body: `<h1>Page not found</h1><p>This page doesn’t exist or the listing has been removed.</p><ul class="pg-links">${Object.values(SECTIONS).map(s => `<li><a href="${s.path}">${esc(s.nav)}</a></li>`).join('')}</ul>`,
  };
  const articleId = articleIdFromPath(pathname);
  if (articleId) return articlePage(articleId);
  const route = parseSectionPath(pathname);
  if (route) return (await sectionPage(db, route)) || missing;
  const listingId = listingIdFromPath(pathname);
  if (listingId) return (await listingPage(db, listingId)) || missing;
  const agentId = agentIdFromPath(pathname);
  if (agentId) return (await agentPage(db, agentId)) || missing;
  if (appPages.has(pathname.replace(/^\/|\/$/g, ''))) {
    return { status: 200, meta: { title: `${BRAND}`, desc: HOME.desc, url: pathname, robots: 'noindex' }, body: '' };
  }
  return missing;
}

// Every address worth finding: sections, places and trades with something to
// show, guides, live listings and verified agents.
export async function sitemapEntries(db) {
  const places = await publicPlaces(db);
  const out = [{ loc: '/' }, ...Object.values(SECTIONS).map(s => ({ loc: s.path })), { loc: '/privacy' }, { loc: '/terms' }];
  for (const key of PLACE_SECTIONS) places[key].forEach(p => out.push({ loc: sectionPath(key, p.slug) }));
  places.skills.forEach(v => out.push({ loc: sectionPath('services', slugify(v)) }));
  BLOG_ORDER.forEach(id => out.push({ loc: articlePath(id) }));
  const rows = await liveListings(db).orderBy('l.id', 'desc').limit(45000).select('l.id', 'l.updated_at');
  rows.forEach(r => out.push({ loc: `/listing/${r.id}`, lastmod: r.updated_at }));
  const agents = await db('agents').where({ verified: true }).orderBy('id').limit(4000).pluck('id');
  agents.forEach(id => out.push({ loc: `/agent/${id}` }));
  return out;
}
