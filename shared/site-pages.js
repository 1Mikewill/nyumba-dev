// Every public page people can find through a search engine: its address, its
// title and description, and the plain text that explains it. The server
// (server/site-render.js) sends this with the page so crawlers that don't run
// JavaScript can read it, and the app (src/js/page-guide.js) shows the same
// text to visitors, so the two never disagree.
//
// Rules for the words here: say what OMARI really does, in the words people
// search with. No "best", "biggest" or invented numbers.
import { KENYA_COUNTIES } from './counties.js';
import { SKILL_OPTIONS } from './service-skills.js';
import {
  LANDLORD_FREE_UNITS, LANDLORD_TRIAL_DAYS, LANDLORD_UNIT_PRICE_KES, LANDLORD_UNIT_PRICE_BREAK, LANDLORD_LARGE_UNIT_PRICE_KES,
} from './plans.js';

export const BRAND = 'OMARI Platform';

export function slugify(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}
export function unslugify(slug) {
  return String(slug || '').split('-').filter(Boolean).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}
const COUNTY_BY_SLUG = new Map(KENYA_COUNTIES.map(c => [slugify(c), c]));
export function countyFromSlug(slug) { return COUNTY_BY_SLUG.get(slug) || null; }

// `type` is the listing type a section shows. Sections with one also have a
// page per county and town: /stays/naivasha, /for-rent/kiambu.
export const SECTIONS = {
  stays: {
    path: '/stays', type: 'stay', page: 'stays', nav: 'BnBs & short stays', plural: 'stays',
    title: 'BnBs, Furnished Apartments & Short Stays in Kenya',
    titleIn: 'BnBs & Short Stays in {place}',
    h1: 'BnBs & short stays in {place}',
    desc: 'Find a BnB, furnished apartment or holiday home in {place}. Compare nightly prices, message the host and book on OMARI Platform.',
    intro: 'Book a BnB, a furnished apartment or a holiday home in {place} by the night, or for a longer stay. Every stay shows its nightly price in Kenya shillings, its photos and who hosts it.',
    faq: [
      ['How do I book a BnB on OMARI?', 'Open a stay, choose your dates and pay with M-Pesa, or message the host first if you have a question.'],
      ['Can I book for a week or a month?', 'Yes. Some hosts set weekly and monthly prices. Open the Monthly tab on the BnB & Stays page to see them.'],
      ['How do I list my BnB?', 'Create a host account, add your photos, nightly price and house details, and submit it. OMARI reviews every listing before it goes live.'],
    ],
  },
  rent: {
    path: '/for-rent', type: 'rent', page: 'properties', nav: 'Houses & apartments for rent', plural: 'rentals',
    title: 'Houses & Apartments for Rent in Kenya',
    titleIn: 'Houses & Apartments for Rent in {place}',
    h1: 'Houses & apartments for rent in {place}',
    desc: 'Houses, apartments and bedsitters for rent in {place}. See the monthly rent, bedrooms and photos, then message the agent or landlord on OMARI Platform.',
    intro: 'Rentals in {place}, from bedsitters to family houses, listed by agents and landlords. Each one shows its monthly rent in Kenya shillings, its bedrooms and its location.',
    faq: [
      ['How do I contact the landlord or agent?', 'Open the rental and send a message on OMARI, or use the WhatsApp button when the lister has added a number.'],
      ['Should I pay before viewing a house?', 'No. View the house first, and never send a deposit to someone you have not met or checked. Pay through OMARI where the listing offers it.'],
      ['What if I can’t find a house I like?', 'Post a property request with your area, budget and bedrooms, and agents with a matching house can reply to you.'],
    ],
  },
  sale: {
    path: '/for-sale', type: 'buy', page: 'properties', nav: 'Houses & apartments for sale', plural: 'homes for sale',
    title: 'Houses & Apartments for Sale in Kenya',
    titleIn: 'Houses & Apartments for Sale in {place}',
    h1: 'Houses & apartments for sale in {place}',
    desc: 'Houses, apartments, maisonettes and villas for sale in {place}. Compare prices and photos and message the agent on OMARI Platform.',
    intro: 'Homes for sale in {place}: apartments, maisonettes, bungalows, townhouses and villas. Each listing shows its price in Kenya shillings, its size and who is selling it.',
    faq: [
      ['What does the Verified badge mean?', 'OMARI’s team has reviewed an ownership document, such as a title deed or a lease, that the lister submitted. Run your own official search before you pay.'],
      ['How do I check a title deed in Kenya?', 'Run an official search on Ardhi Sasa where the registry is digitised, or have your advocate do it at the registry. Our Ardhi Sasa guide explains each step.'],
      ['Can I buy from abroad?', 'Yes. You can see prices in US dollars or British pounds and message agents from anywhere. Read our guide to buying property in Kenya from abroad first.'],
    ],
  },
  land: {
    path: '/land', type: 'land', page: 'land', nav: 'Land & plots for sale', plural: 'plots',
    title: 'Land & Plots for Sale in Kenya',
    titleIn: 'Land & Plots for Sale in {place}',
    h1: 'Land & plots for sale in {place}',
    desc: 'Residential, commercial and agricultural land for sale in {place}. Compare plot sizes, prices and land use on OMARI Platform.',
    intro: 'Land for sale in {place}, from 50 by 100 plots to farms. Each listing shows its price, its size and its land use: residential, commercial, agricultural, mixed-use or industrial.',
    faq: [
      ['What should I check before buying land?', 'Run an official title search, have a licensed surveyor confirm the beacons, visit the plot, and ask for the land rates clearance. Do all of this before you pay anything beyond a refundable deposit.'],
      ['How big is a 50 by 100 plot?', 'It is 5,000 square feet, about 0.115 of an acre. It is often sold as an eighth of an acre, which is slightly more (0.125).'],
      ['Can a foreigner buy land in Kenya?', 'Non-citizens can hold leasehold land of up to 99 years. They cannot be sold agricultural land without an exemption, so speak to an advocate first.'],
    ],
  },
  services: {
    path: '/services', page: 'services', nav: 'Home services & fundis', plural: 'service providers',
    title: 'Home Services in Kenya: Plumbers, Electricians, Cleaners & Fundis',
    h1: 'Home services and fundis in Kenya',
    desc: 'Find plumbers, electricians, cleaners, painters, movers and other home service providers in Kenya, approved by OMARI. Compare and book on OMARI Platform.',
    intro: 'Find a fundi or a home service provider: plumbing, electrical work, cleaning, painting, carpentry, pest control, moving, CCTV and more. OMARI approves providers before they appear here, and clients rate them after a job.',
    faq: [
      ['How do I book a service provider?', 'Choose the service you need, pick a provider and send a request with your location and what needs doing. You agree the price before work starts.'],
      ['How do I join as a service provider?', 'Create a provider account, add your skills, area and work photos, and submit your profile. It appears here once OMARI approves it.'],
    ],
  },
  agents: {
    path: '/agents', page: 'agents', nav: 'Real estate agents', plural: 'agents',
    title: 'Real Estate Agents in Kenya',
    h1: 'Real estate agents in Kenya',
    desc: 'Find a verified real estate agent in Kenya. See where they work and their client ratings, and message them on OMARI Platform.',
    intro: 'Agents who can help you buy, rent, sell or let property in Kenya. Every agent here has been verified by OMARI. Ratings come only from clients who have dealt with the agent on OMARI.',
    faq: [
      ['How do I check that an agent is licensed?', 'Ask for their practising certificate from the Estate Agents Registration Board (EARB) and confirm it with the Board. OMARI also verifies agents before listing them here.'],
    ],
  },
  rental: {
    path: '/rental-management', page: 'rental-management', nav: 'Rental management system', plural: '',
    title: 'Rental Management System for Kenyan Landlords',
    h1: 'Rental management system for Kenyan landlords',
    desc: `Track tenants, rent, repairs and income in one place. First unit free, then KES ${LANDLORD_UNIT_PRICE_KES} a unit each month. Built in Kenya by OMARI Platform.`,
    intro: 'OMARI’s rental management system keeps your units, tenants, rent, repairs and records in one place, on your phone or computer. It suits a landlord with one house as well as one with several buildings.',
    features: [
      ['Properties and units', 'Add each building and its unit types, and see which units are occupied or empty.'],
      ['Tenants', 'Keep each tenant’s contacts, unit and lease details together. Invite them to see the documents you share.'],
      ['Rent collection', 'See who has paid, who has paid part and who owes, month by month.'],
      ['Rent reminders', 'Remind one tenant or everyone who still owes, by email, in the app, or through WhatsApp and SMS from your phone. You can turn on automatic reminders.'],
      ['Repairs', 'Log a repair, book a service provider for it and follow the job. Its cost goes into your records.'],
      ['Income statement', 'See rent received and expenses for the year, for one property or all of them, and download it as a spreadsheet.'],
    ],
    faq: [
      ['How much does it cost?', `The first ${LANDLORD_FREE_UNITS === 1 ? 'unit is' : `${LANDLORD_FREE_UNITS} units are`} free. Units 2 to ${LANDLORD_UNIT_PRICE_BREAK} cost KES ${LANDLORD_UNIT_PRICE_KES} each a month, and every unit above ${LANDLORD_UNIT_PRICE_BREAK} costs KES ${LANDLORD_LARGE_UNIT_PRICE_KES}. New landlords get ${LANDLORD_TRIAL_DAYS} days free.`],
      ['Do my tenants need an account?', 'No. You can manage rent and send reminders without them joining. A tenant who accepts your invite can also see the documents you share with them.'],
      ['Can I list an empty unit?', 'Yes. You can submit a vacant unit to be listed for rent on OMARI, and it goes live once it has been reviewed.'],
    ],
  },
  blog: {
    path: '/blog', page: 'blog', nav: 'Property guides', plural: 'guides',
    title: 'Kenya Property Guides: Title Checks, Mortgages & Buying',
    h1: 'Kenya property guides',
    desc: 'Sourced guides to checking a title on Ardhi Sasa, KMRC home loans, renting or buying, and buying property in Kenya from abroad.',
    intro: 'Practical guides to buying, financing and checking property in Kenya. Each one lists its sources and says when its facts were last checked.',
    faq: [],
  },
  requests: {
    path: '/requests', page: 'requests', nav: 'Post a property request', plural: '',
    title: 'Post a Property Request',
    h1: 'Tell agents the property you need',
    desc: 'Describe the house, land or rental you want in Kenya, and agents with a match can reply to you on OMARI Platform.',
    intro: 'Can’t find the right property? Describe what you need, where and at what price, and agents with a match can reply to you.',
    faq: [],
  },
  map: {
    path: '/map-search', page: 'map-search', nav: 'Search property on a map', plural: '',
    title: 'Search Kenyan Property on a Map',
    h1: 'Search property on a map',
    desc: 'See homes, rentals, land and stays across Kenya on a map, with prices, on OMARI Platform.',
    intro: 'See homes, rentals, land and stays on a map with their prices, and open any of them for photos and details.',
    faq: [],
  },
  about: {
    path: '/about', page: 'about', nav: 'About OMARI', plural: '',
    title: 'About OMARI Platform',
    h1: 'About OMARI Platform',
    desc: 'OMARI is one marketplace and agency to buy, rent, stay and invest in Kenyan property, operated by Agora Prasis Group Limited in Nairobi.',
    intro: 'OMARI is one marketplace and agency to buy, rent, stay and invest in Kenyan property. It is operated by Agora Prasis Group Limited, a company registered in Kenya and based in Nairobi.',
    faq: [],
  },
};

export const HOME = {
  path: '/',
  title: `${BRAND}: BnBs, Houses for Rent & Sale, and Land in Kenya`,
  h1: 'Find your perfect home in Kenya',
  desc: 'Find BnBs, houses for rent and sale, land, home services and a rental management system in one place. OMARI is one marketplace and agency for Kenyan property.',
  intro: 'OMARI is one marketplace and agency to buy, rent, stay and invest in Kenyan property.',
};

export const PLACE_SECTIONS = ['stays', 'rent', 'sale', 'land'];

export function sectionForPage(page, mode) {
  if (page === 'properties') return mode === 'rent' ? 'rent' : 'sale';
  return Object.keys(SECTIONS).find(k => SECTIONS[k].page === page) || null;
}

// "/stays/naivasha" -> { key:'stays', slug:'naivasha', county:null, place:'Naivasha' }.
// `county` is set when the slug is one of the 47; any other slug is a town and
// comes back as `place`. Services take a skill instead: /services/plumbing.
export function parseSectionPath(pathname) {
  const m = /^(\/[a-z-]+)(?:\/([a-z0-9-]+))?\/?$/.exec(String(pathname || ''));
  if (!m) return null;
  const key = Object.keys(SECTIONS).find(k => SECTIONS[k].path === m[1]);
  if (!key) return null;
  if (!m[2]) return { key };
  if (key === 'services') {
    const skill = SKILL_OPTIONS.find(s => slugify(s.value) === m[2]);
    return skill ? { key, slug: m[2], skill } : null;
  }
  if (!PLACE_SECTIONS.includes(key)) return null;
  const county = countyFromSlug(m[2]);
  return { key, slug: m[2], county, place: county ? null : unslugify(m[2]) };
}

export function sectionPath(key, slug) {
  return SECTIONS[key].path + (slug ? '/' + slug : '');
}

// Heading, title and wording for a section, or for one place or skill in it.
export function sectionText(key, { county, place, skill } = {}) {
  const s = SECTIONS[key];
  if (skill) {
    const name = skill.label.replace(/ Services$/, '');
    return {
      h1: `${name} services in Kenya`,
      title: `${name} Services in Kenya | ${BRAND}`,
      desc: `Find ${name.toLowerCase()} providers in Kenya approved by OMARI. See their area, work and ratings, and book on ${BRAND}.`,
      intro: `Providers who offer ${name.toLowerCase()} in Kenya. OMARI approves each one before they appear here. Send a request with your location and agree the price before work starts.`,
    };
  }
  const where = county || place;
  const full = county ? `${county} County` : place;
  const fill = t => t.replaceAll('{place}', where ? (t === s.intro ? full : where) : 'Kenya');
  return {
    h1: fill(s.h1),
    title: `${where ? fill(s.titleIn || s.title) + ', Kenya' : s.title}${s.title.includes(BRAND) ? '' : ` | ${BRAND}`}`,
    desc: fill(s.desc),
    intro: fill(s.intro),
  };
}

// ── Places with live listings ───────────────────────────────────────────
// Turns [{ type, county, town, n }] counts into the places each section can
// link to. A town only counts when its name survives the trip through a web
// address ("Ongata Rongai" does, "Ruiru, near the bypass" doesn't).
export function placesBySection(counts) {
  const out = {};
  for (const key of PLACE_SECTIONS) {
    const found = new Map();
    const add = (slug, name, n, county) => {
      const had = found.get(slug);
      if (had) had.n += n; else found.set(slug, { slug, name, n, county });
    };
    for (const row of counts || []) {
      if (row.type !== SECTIONS[key].type) continue;
      const n = Number(row.n) || 0;
      const county = countyFromSlug(slugify(row.county));
      if (county) add(slugify(county), county, n, true);
      const town = String(row.town || '').replace(/\s+/g, ' ').trim();
      const slug = slugify(town);
      if (slug.length >= 3 && slug.length <= 30 && slug.replaceAll('-', ' ') === town.toLowerCase()
        && !/\d/.test(slug) && !COUNTY_BY_SLUG.has(slug)) add(slug, unslugify(slug), n, false);
    }
    out[key] = [...found.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
  }
  return out;
}

// ── The text block both sides show ──────────────────────────────────────
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export { esc as escapeText };

function links(title, items) {
  return items.length ? `<h2>${esc(title)}</h2><ul class="pg-links">${items.map(([href, label]) => `<li><a href="${esc(href)}">${esc(label)}</a></li>`).join('')}</ul>` : '';
}

export function guideHtml(key, at = {}, places = {}) {
  const s = SECTIONS[key];
  const t = sectionText(key, at);
  const near = (places[key] || []).filter(p => p.slug !== at.slug).slice(0, 24);
  const label = { stays: 'BnBs in ', rent: 'Rentals in ', sale: 'Homes for sale in ', land: 'Land in ' }[key];
  return `<p>${esc(t.intro)}</p>`
    + (s.features ? `<h2>What you can do</h2><dl class="pg-features">${s.features.map(([a, b]) => `<div><dt>${esc(a)}</dt><dd>${esc(b)}</dd></div>`).join('')}</dl>` : '')
    + (s.faq.length ? `<h2>Questions people ask</h2><dl class="pg-faq">${s.faq.map(([q, a]) => `<div><dt>${esc(q)}</dt><dd>${esc(a)}</dd></div>`).join('')}</dl>` : '')
    + (near.length ? links('Browse by place', near.map(p => [sectionPath(key, p.slug), label + p.name])) : '')
    + (key === 'services' ? links('Browse by service', SKILL_OPTIONS.filter(o => o !== at.skill && (places.skills || []).includes(o.value)).map(o => [sectionPath('services', slugify(o.value)), o.label])) : '')
    + links('More on OMARI', Object.keys(SECTIONS).filter(k => k !== key).map(k => [SECTIONS[k].path, SECTIONS[k].nav]));
}
