import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { readFileSync } from 'fs';
import { app } from './helpers/app.js';
import { servePages } from '../server/index.js';
import { injectMeta, buildRobotsTxt } from '../server/seo.js';
import { clearPlacesCache } from '../server/site-render.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';
import { SECTIONS, HOME, sectionText, placesBySection } from '../shared/site-pages.js';
import { BLOG_ARTICLES, articlePath } from '../shared/articles.js';
import { landlordMonthlyPrice } from '../shared/plans.js';

// What a reader without JavaScript (most AI crawlers, link previews) gets for
// each public address: server/site-render.js written into the real index.html.

const html = readFileSync('index.html', 'utf8');
const site = express();
servePages(site, html);

const get = async path => {
  const res = await request(site).get(path);
  const pre = /<div id="prerender">([\s\S]*?)<\/main><\/div>/.exec(res.text);
  return {
    status: res.status, html: res.text, body: pre ? pre[1] : '',
    title: /<title>(.*?)<\/title>/.exec(res.text)[1],
    robots: (/<meta name="robots" content="([^"]*)"/.exec(res.text) || [])[1],
    canonical: (/<link rel="canonical" href="([^"]*)"/.exec(res.text) || [])[1],
    ld: JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(res.text)[1]),
  };
};

let owner; let n = 0;
const listing = async extra => (await db('listings').insert({
  slug: `seo-${n++}-${Date.now()}`, title: 'Lake View Cottage', type: 'stay', county: 'Nakuru', town: 'Naivasha', price: 6500,
  description: 'Two rooms by the lake.', agent_id: owner.user.id, status: 'live', ...extra,
}).returning('*'))[0];

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); clearPlacesCache(); owner = await makeAuthedUser({ role: 'host' }); });

describe('public pages carry their own text', () => {
  it('every section answers with a title, one heading, words and links to the others', async () => {
    const titles = new Set();
    for (const [key, s] of Object.entries(SECTIONS)) {
      const page = await get(s.path);
      expect(page.status, s.path).toBe(200);
      expect(page.robots, s.path).toBeUndefined();
      expect(page.canonical).toMatch(new RegExp(`${s.path}$`));
      expect(page.body.match(/<h1>/g), s.path).toHaveLength(1);
      expect(page.body.replace(/<[^>]+>/g, ' ').split(/\s+/).length, s.path).toBeGreaterThan(40);
      if (key !== 'stays') expect(page.body).toContain('href="/stays"');
      titles.add(page.title);
      expect(sectionText(key).desc.length, key).toBeLessThanOrEqual(165);
      expect(html, `${s.page} is a page in the app`).toContain(`<div id="${s.page}" class="page`);
    }
    expect(titles.size).toBe(Object.keys(SECTIONS).length);
    expect((await get('/rental-management')).title).toContain('Rental Management System');
    expect((await get('/stays')).title).toContain('BnBs');
  });

  it('the home page names the business and links every service', async () => {
    await listing();
    const page = await get('/');
    for (const s of Object.values(SECTIONS)) expect(page.body).toContain(`href="${s.path}"`);
    expect(page.body).toContain('Lake View Cottage');
    expect(page.ld['@graph'].map(x => x['@type'])).toEqual(['Organization', 'WebSite']);
    expect(HOME.desc.length).toBeLessThanOrEqual(165);
  });

  it('a town with listings has its own page; one without is not a page', async () => {
    await listing();
    await listing({ title: 'Karen Villa', type: 'buy', county: 'Nairobi', town: 'Karen' });
    const page = await get('/stays/naivasha');
    expect(page.title).toBe('BnBs &amp; Short Stays in Naivasha, Kenya | OMARI Platform');
    expect(page.body).toContain('KES 6,500 a night');
    expect(page.body).not.toContain('Karen Villa');
    expect(page.robots).toBeUndefined();
    expect((await get('/stays/karen')).status).toBe(404);
    expect((await get('/for-sale/atlantis')).status).toBe(404);
  });

  it('a county with nothing listed opens but stays out of search', async () => {
    await listing();
    expect((await get('/stays/nakuru')).robots).toBeUndefined();
    const empty = await get('/land/murang-a');
    expect(empty).toMatchObject({ status: 200, robots: 'noindex, follow', canonical: undefined });
    expect(empty.title).toContain("Murang&#39;a");
  });

  it('a trade page lists only that trade', async () => {
    await db('service_providers').insert([
      { name: 'Wash Plumbers', phone: '0700000001', skills: JSON.stringify(['plumbing']), verified: true, location: 'Nairobi' },
      { name: 'Bright Electric', phone: '0700000002', skills: JSON.stringify(['electrical']), verified: true },
      { name: 'Pending Pipes', phone: '0700000003', skills: JSON.stringify(['plumbing']), verified: false },
    ]);
    const page = await get('/services/plumbing');
    expect(page.body).toContain('Wash Plumbers');
    expect(page.body).not.toContain('Bright Electric');
    expect(page.html).not.toContain('Pending Pipes');
    expect(page.html).not.toContain('0700000001'); // no phone numbers handed to scrapers
    expect((await get('/services/tiling')).robots).toBe('noindex, follow');
    expect((await get('/services/hacking')).status).toBe(404);
  });
});

describe('listings, guides and agents', () => {
  it('a live listing shows its facts, price data and photos, at one address', async () => {
    const row = await listing({ bedrooms: 2, max_guests: 4 });
    const page = await get(`/listing/${row.id}`);
    expect(page.title).toBe('Lake View Cottage, Naivasha, Nakuru (BnB stay, KES 6,500/night) | OMARI Platform');
    expect(page.body).toContain('Two rooms by the lake.');
    expect(page.ld['@graph'][0]).toMatchObject({ '@type': 'RealEstateListing', offers: { price: 6500, priceCurrency: 'KES' } });
    expect((await get(`/stay/lake-view-${row.id}`)).canonical).toMatch(new RegExp(`/listing/${row.id}$`));
  });

  it('never shows a listing that is not live', async () => {
    for (const status of ['pending', 'archived', 'rejected', 'draft']) {
      const row = await listing({ title: `Secretflat ${status}`, status, town: 'Gilgil' });
      const page = await get(`/listing/${row.id}`);
      expect(page.status).toBe(404);
      expect(page.html).not.toContain("Secretflat");
    }
    clearPlacesCache();
    expect((await get('/stays')).html).not.toContain("Secretflat");
    expect((await get('/stays/gilgil')).status).toBe(404);
    expect((await request(app).get('/sitemap.xml')).text).not.toContain('/listing/');
  });

  it('treats what listers type as text, never as markup', async () => {
    const row = await listing({ title: '<img src=x onerror=alert(1)>', description: '</script><script>alert(2)</script> $& $\'' });
    for (const path of [`/listing/${row.id}`, '/stays', '/stays/naivasha', '/']) {
      const page = await get(path);
      expect(page.html).not.toContain('<img src=x');
      expect(page.html).not.toContain('<script>alert(2)');
    }
    expect((await get(`/listing/${row.id}`)).body).toContain('$&amp; $&#39;');
  });

  it('each guide has a page with its full text and sources', async () => {
    for (const [id, a] of Object.entries(BLOG_ARTICLES)) {
      const page = await get(articlePath(id));
      expect(page.status).toBe(200);
      expect(page.body).toContain('Sources');
      expect(page.body).toContain(`Facts checked ${a.checked}`);
      expect(page.ld['@graph'][0]['@type']).toBe('Article');
      expect(page.ld['@graph'][0].datePublished).toBeUndefined();
    }
    expect((await get('/blog/nope')).status).toBe(404);
  });

  it('a verified agent has a page; an unverified one does not', async () => {
    const a = await makeAuthedUser({ role: 'agent' });
    const [agent] = await db('agents').insert({ user_id: a.user.id, verified: true, location: 'Nairobi' }).returning('*');
    const page = await get(`/agent/${agent.id}`);
    expect(page.status).toBe(200);
    expect(JSON.stringify(page.ld)).not.toMatch(/aggregateRating|@example/);
    await db('agents').where({ id: agent.id }).update({ verified: false });
    expect((await get(`/agent/${agent.id}`)).status).toBe(404);
  });
});

describe('what stays out of search', () => {
  it('private pages load for people but are not indexed', async () => {
    for (const p of ['/landlord-dashboard', '/signin', '/messages', '/reset-password', '/my-account']) {
      expect(await get(p), p).toMatchObject({ status: 200, robots: 'noindex', canonical: undefined });
    }
  });
  it('made-up and removed addresses are not found', async () => {
    for (const p of ['/market', '/nonsense', '/listing/999999', '/agent/999999', '/about/x', '/stays/a/b']) expect((await get(p)).status, p).toBe(404);
  });
});

describe('sitemap, robots and places', () => {
  it('lists only addresses that answer and may be indexed', async () => {
    await listing();
    await listing({ title: 'Plot', type: 'land', county: 'Kajiado', town: 'Kitengela' });
    await listing({ title: 'Odd town', type: 'rent', county: 'Kiambu', town: 'Ruiru, near the bypass (2km)' });
    const xml = (await request(app).get('/sitemap.xml')).text;
    const paths = [...xml.matchAll(/<loc>https?:\/\/[^/]+([^<]*)<\/loc>/g)].map(m => m[1]);
    expect(paths).toEqual(expect.arrayContaining(['/', '/stays', '/rental-management', '/stays/nakuru', '/stays/naivasha', '/land/kitengela', '/for-rent/kiambu', '/blog/kmrc-home-loans']));
    expect(new Set(paths).size).toBe(paths.length);
    for (const p of paths.filter(x => x !== '/privacy' && x !== '/terms')) {
      const page = await get(p);
      expect(page.status, p).toBe(200);
      expect(page.robots, p).toBeUndefined();
    }
  });

  it('robots.txt lets search engines and AI assistants in', () => {
    expect(buildRobotsTxt('https://x.example')).toBe('User-agent: *\nAllow: /\nSitemap: https://x.example/sitemap.xml\n');
  });

  it('merges differently typed towns and serves places to the app', async () => {
    expect(placesBySection([{ type: 'stay', county: 'Nakuru', town: 'naivasha ', n: 1 }, { type: 'stay', county: 'Nakuru', town: 'Naivasha', n: 2 }]).stays)
      .toEqual([{ slug: 'naivasha', name: 'Naivasha', n: 3, county: false }, { slug: 'nakuru', name: 'Nakuru', n: 3, county: true }]);
    await listing();
    const res = await request(app).get('/api/platform/places');
    expect(res.body.stays.map(p => p.slug)).toEqual(['naivasha', 'nakuru']);
  });
});

describe('injectMeta', () => {
  it('escapes the title and description and replaces the old ones', () => {
    const out = injectMeta(html, { title: 'A & B <script>', desc: 'x"y', url: '/x' }, 'https://x.example');
    expect(out).toContain('<title>A &amp; B &lt;script&gt;</title>');
    expect(out).toContain('content="x&quot;y"');
    expect(out.match(/<title>/g)).toHaveLength(1);
  });
});

it('the rental page quotes the price landlords are really charged', () => {
  expect(SECTIONS.rental.faq[0][1]).toContain('KES 150 each');
  expect([landlordMonthlyPrice(1), landlordMonthlyPrice(20), landlordMonthlyPrice(50)]).toEqual([0, 2850, 5850]);
});
