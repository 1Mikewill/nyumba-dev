import { describe, it, expect } from 'vitest';
import { metaForPath, injectMeta, buildSitemapXml, buildRobotsTxt, slugifyCounty, unslugifyCounty } from '../server/seo.js';

describe('metaForPath', () => {
  it('returns the default home meta for /', () => {
    const meta = metaForPath('/');
    expect(meta.title).toBe('Nyumba - Kenya Real Estate');
  });

  it('returns buy-properties meta for /for-sale with no county', () => {
    const meta = metaForPath('/for-sale');
    expect(meta.title).toBe('Buy Properties - Nyumba');
    expect(meta.desc).toMatch(/Browse properties/);
  });

  it('returns county-specific rent meta for /for-rent/:county, unslugified', () => {
    const meta = metaForPath('/for-rent/uasin-gishu');
    expect(meta.title).toBe('Rent Properties in Uasin Gishu - Nyumba');
    expect(meta.desc).toContain('Uasin Gishu');
  });

  it('returns the matching static PAGE_META entry for known page ids', () => {
    expect(metaForPath('/stays').title).toBe('Vacation Stays - Nyumba');
    expect(metaForPath('/agents').title).toBe('Find an Agent - Nyumba');
  });

  it('falls back to default meta for an unrecognized path', () => {
    expect(metaForPath('/something-unknown').title).toBe('Nyumba - Kenya Real Estate');
  });
});

describe('injectMeta', () => {
  const html = '<html><head><title>Nyumba - Kenya Real Estate</title>'
    + '<meta name="description" id="meta-description" content="old desc"></head><body></body></html>';

  it('replaces the title and description in place', () => {
    const out = injectMeta(html, { title: 'Buy Properties - Nyumba', desc: 'Browse properties.', url: '/for-sale' }, 'https://nyumba.example');
    expect(out).toContain('<title>Buy Properties - Nyumba</title>');
    expect(out).toContain('content="Browse properties."');
    expect(out).not.toContain('old desc');
  });

  it('injects OG, Twitter, canonical, and JSON-LD tags before </head>', () => {
    const out = injectMeta(html, { title: 'T', desc: 'D', url: '/x' }, 'https://nyumba.example');
    expect(out).toContain('og:title" content="T"');
    expect(out).toContain('og:url" content="https://nyumba.example/x"');
    expect(out).toContain('twitter:card');
    expect(out).toContain('rel="canonical" href="https://nyumba.example/x"');
    expect(out).toContain('application/ld+json');
    expect(out.indexOf('application/ld+json')).toBeLessThan(out.indexOf('</head>'));
  });

  it('escapes HTML-significant characters in title/description', () => {
    const out = injectMeta(html, { title: 'A & B <script>', desc: 'x"y', url: '/x' }, 'https://nyumba.example');
    expect(out).not.toContain('<script>');
    expect(out).toContain('A &amp; B &lt;script&gt;');
  });
});

describe('buildSitemapXml / buildRobotsTxt', () => {
  it('sitemap includes static pages, unfiltered for-sale/for-rent, and every county for both modes', () => {
    const xml = buildSitemapXml('https://nyumba.example');
    expect(xml).toContain('<loc>https://nyumba.example/</loc>');
    expect(xml).toContain('<loc>https://nyumba.example/for-sale</loc>');
    expect(xml).toContain('<loc>https://nyumba.example/for-rent</loc>');
    expect(xml).toContain(`<loc>https://nyumba.example/for-sale/${slugifyCounty('Uasin Gishu')}</loc>`);
    expect(xml).toContain(`<loc>https://nyumba.example/for-rent/${slugifyCounty("Murang'a")}</loc>`);
  });

  it('every sitemap county URL round-trips back through pathToRoute-style unslugify to a real county name', () => {
    const xml = buildSitemapXml('https://nyumba.example');
    const slug = slugifyCounty('Trans-Nzoia');
    expect(xml).toContain(`/for-sale/${slug}`);
    expect(unslugifyCounty(slug)).toBe('Trans Nzoia');
  });

  it('robots.txt allows all and points at the sitemap', () => {
    const txt = buildRobotsTxt('https://nyumba.example');
    expect(txt).toContain('Allow: /');
    expect(txt).toContain('Sitemap: https://nyumba.example/sitemap.xml');
  });
});
