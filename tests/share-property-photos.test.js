import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import {
  MAX_SHARE_PHOTOS, listingIdFromPath, listingShareUrl, sharePhotoUrls, sizedPhotoUrl,
} from '../shared/share-photos.js';
import { injectMeta, listingMeta } from '../server/seo.js';
import { pathToRoute } from '../src/js/routing.js';
import {
  downloadSharePhotos, preparePhotoFiles, resetPreparedPhotos, sharePhotoSources, sharePhotosNative,
} from '../src/js/share-photos.js';

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');
const { findPublicListing } = await import('../server/publicListing.js');

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

const CLOUD = 'https://res.cloudinary.com/omari/image/upload';
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

describe('which photos go out with a share', () => {
  it('sends the cover first, then the gallery, without repeats, up to four', () => {
    const row = {
      cover_photo: `${CLOUD}/v1/a.jpg`,
      photos: [`${CLOUD}/v1/a.jpg`, `${CLOUD}/v1/b.jpg`, `${CLOUD}/v1/c.jpg`, `${CLOUD}/v1/d.jpg`, `${CLOUD}/v1/e.jpg`],
    };
    expect(MAX_SHARE_PHOTOS).toBe(4);
    expect(sharePhotoUrls(row)).toEqual([`${CLOUD}/v1/a.jpg`, `${CLOUD}/v1/b.jpg`, `${CLOUD}/v1/c.jpg`, `${CLOUD}/v1/d.jpg`]);
  });

  it('gives a unit with one photo its building cover as the second picture', () => {
    expect(sharePhotoUrls({ cover_photo: '/u/unit.jpg', photos: [], building_cover_photo: '/u/building.jpg' }))
      .toEqual(['/u/unit.jpg', '/u/building.jpg']);
    // Two of its own already: the building cover isn't needed.
    expect(sharePhotoUrls({ photos: ['/u/1.jpg', '/u/2.jpg'], building_cover_photo: '/u/building.jpg' }))
      .toEqual(['/u/1.jpg', '/u/2.jpg']);
  });

  it('reads photos stored as JSON text and drops anything that isn\'t a web address', () => {
    expect(sharePhotoUrls({ photos: JSON.stringify(['/u/1.jpg', 'javascript:alert(1)', '//evil.example/x.jpg', '/u/2.jpg']) }))
      .toEqual(['/u/1.jpg', '/u/2.jpg']);
    expect(sharePhotoUrls({ photos: 'not json' })).toEqual([]);
    expect(sharePhotoUrls(null)).toEqual([]);
  });

  it('asks Cloudinary for a smaller copy, and leaves other photos alone', () => {
    expect(sizedPhotoUrl(`${CLOUD}/v1/a.jpg`, 'c_limit,w_1280')).toBe(`${CLOUD}/c_limit,w_1280/v1/a.jpg`);
    expect(sizedPhotoUrl(`${CLOUD}/c_fill,w_10/v1/a.jpg`, 'c_limit,w_1280')).toBe(`${CLOUD}/c_fill,w_10/v1/a.jpg`);
    expect(sizedPhotoUrl('/uploads/a.jpg', 'c_limit,w_1280')).toBe('/uploads/a.jpg');
    expect(sharePhotoSources({ cover_photo: `${CLOUD}/v1/a.jpg` })).toEqual([`${CLOUD}/c_limit,w_1280,q_auto,f_jpg/v1/a.jpg`]);
  });
});

describe('the link a share carries', () => {
  it('is the listing\'s own page on the real domain', () => {
    expect(listingShareUrl(42)).toBe('https://omariplatform.co.ke/listing/42');
  });

  it('opens from /listing/<id> and from a stay\'s /stay/<slug>-<id> booking link', () => {
    expect(listingIdFromPath('/listing/42')).toBe(42);
    expect(listingIdFromPath('/listing/42/')).toBe(42);
    expect(listingIdFromPath('/stay/cozy-studio-42')).toBe(42);
    expect(listingIdFromPath('/stay/unit-5-42')).toBe(42);
    expect(listingIdFromPath('/listing/abc')).toBeNull();
    expect(listingIdFromPath('/listings')).toBeNull();
    expect(listingIdFromPath('/stays')).toBeNull();
    expect(pathToRoute('/listing/42')).toEqual({ id: 'listing', listingId: 42 });
    expect(pathToRoute('/stay/beach-house-7')).toEqual({ id: 'listing', listingId: 7 });
    expect(pathToRoute('/stays')).toEqual({ id: 'stays' });
  });

  it('is what every real-listing ad, SMS, tweet, copied link and Facebook share uses', () => {
    const ui = read('src/js/ui-utility.js');
    const realCopy = ui.slice(ui.indexOf('var REAL_AD_COPY={'), ui.indexOf('export function openShareModal'));
    expect((realCopy.match(/listingShareUrl\(row\.id\)/g) || []).length).toBe(3);
    expect(realCopy).not.toMatch(/🔗 '\+APP_URL\+'\\n/);
    expect(ui).toContain("var link=currentShareLink();");
    expect(ui).toContain("encodeURIComponent(currentShareLink())");
    expect(ui).toContain("Photos & details: '+listingShareUrl(_sharePropId)");
  });
});

describe('link preview tags for a shared listing', () => {
  const row = {
    title: 'Garden Flat', type: 'rent', town: 'Kilimani', county: 'Nairobi', price: 85000,
    bedrooms: 2, bathrooms: 1, size: '90 m²', description: 'Quiet   flat\nnear Yaya.',
    cover_photo: `${CLOUD}/v1/a.jpg`, photos: [`${CLOUD}/v1/b.jpg`, `${CLOUD}/v1/c.jpg`],
  };

  it('carries the title, price and the first two photos at preview size', () => {
    const meta = listingMeta(row, '/listing/9');
    expect(meta.title).toBe('Garden Flat - OMARI');
    expect(meta.desc).toBe('For rent in Kilimani, Nairobi · KES 85,000/mo. 2 bed · 1 bath · 90 m². Quiet flat near Yaya.');
    expect(meta.images).toEqual([
      `${CLOUD}/c_fill,w_1200,h_630,q_auto,f_jpg/v1/a.jpg`,
      `${CLOUD}/c_fill,w_1200,h_630,q_auto,f_jpg/v1/b.jpg`,
    ]);
  });

  it('writes og:image tags and a large-image card, with relative photos made absolute', () => {
    const html = injectMeta('<html><head><title>x</title></head><body></body></html>',
      { ...listingMeta({ ...row, cover_photo: '/uploads/a.jpg', photos: [] }, '/listing/9') }, 'https://omariplatform.co.ke');
    expect(html).toContain('<meta property="og:image" content="https://omariplatform.co.ke/uploads/a.jpg">');
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image">');
    expect(html).toContain('<meta name="twitter:image" content="https://omariplatform.co.ke/uploads/a.jpg">');
    expect(html).toContain('<meta property="og:url" content="https://omariplatform.co.ke/listing/9">');
  });

  it('escapes a title that tries to break out of the tag', () => {
    const html = injectMeta('<html><head><title>x</title></head></html>',
      listingMeta({ ...row, title: '"><script>alert(1)</script>' }, '/listing/9'), 'https://omariplatform.co.ke');
    expect(html).not.toContain('<script>alert(1)</script>');
  });

  // String.replace() reads $&, $' and $` in a replacement string as "paste the
  // surrounding page here", which scrambled the page for such a listing.
  it('keeps $ sequences in a listing\'s own words as plain text', () => {
    const page = '<html><head><title>x</title>\n<meta name="description" id="meta-description" content="x">\n</head><body></body></html>';
    const text = 'Deposit $\' or $& or $` only';
    const html = injectMeta(page, listingMeta({ ...row, title: text, description: text }, '/listing/9'), 'https://omariplatform.co.ke');
    expect(html.split('<head>')).toHaveLength(2);
    expect(html).toContain('<title>Deposit $&#39; or $&amp; or $` only - OMARI</title>');
    expect(html).toMatch(/id="meta-description" content="[^"<>]*Deposit \$&#39; or \$&amp; or \$` only[^"<>]*">/);
  });

  it('pages without photos keep the plain summary card', () => {
    const html = injectMeta('<html><head><title>x</title></head></html>', { title: 'OMARI', desc: 'd', url: '/' }, 'https://omariplatform.co.ke');
    expect(html).toContain('<meta name="twitter:card" content="summary">');
    expect(html).not.toContain('og:image');
  });
});

describe('GET /api/listings/:id for a shared link', () => {
  it('returns the listing with its agent and building, so it can open on its own', async () => {
    const agent = await makeAuthedUser({ role: 'agent' });
    const [{ id }] = await db('listings').insert({
      title: 'Shared Flat', type: 'rent', county: 'Nairobi', town: 'Kilimani', price: 50000,
      agent_id: agent.user.id, status: 'live', photos: JSON.stringify(['/u/1.jpg', '/u/2.jpg']),
    }).returning('id');
    const res = await request(app).get(`/api/listings/${id}`);
    expect(res.status).toBe(200);
    expect(res.body.title).toBe('Shared Flat');
    expect(res.body.agent_name).toBe(agent.user.name);
    expect(res.body).toHaveProperty('agent_phone');
    expect(res.body).toHaveProperty('building_cover_photo');
    expect(sharePhotoUrls(res.body)).toEqual(['/u/1.jpg', '/u/2.jpg']);
  });

  it('still hides listings that aren\'t live, and ignores ids that aren\'t numbers', async () => {
    const agent = await makeAuthedUser({ role: 'agent' });
    const [{ id }] = await db('listings').insert({
      title: 'Pending', type: 'buy', county: 'Nairobi', town: 'Karen', price: 1, agent_id: agent.user.id, status: 'pending',
    }).returning('id');
    expect((await request(app).get(`/api/listings/${id}`)).status).toBe(404);
    expect((await request(app).get('/api/listings/abc')).status).toBe(404);
    expect(await findPublicListing(db, 'abc')).toBeNull();
    expect(await findPublicListing(db, id)).toBeNull();
  });
});

describe('sending the photos (src/js/share-photos.js)', () => {
  const listing = { id: 7, title: 'Flat', cover_photo: '/u/1.jpg', photos: ['/u/2.jpg', '/u/3.jpg'] };

  beforeEach(() => {
    resetPreparedPhotos();
    vi.stubGlobal('fetch', vi.fn(async url => (
      url === '/u/3.jpg'
        ? new Response('nope', { status: 404 })
        : new Response(new Blob(['img'], { type: 'image/jpeg' }), { status: 200, headers: { 'Content-Type': 'image/jpeg' } })
    )));
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('fetches each photo once and drops one that fails rather than the whole share', async () => {
    const files = await preparePhotoFiles(listing);
    expect(files.map(f => f.name)).toEqual(['omari-listing-7-1.jpg', 'omari-listing-7-2.jpg']);
    await preparePhotoFiles(listing);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('hands the photos and the ad text to the share sheet', async () => {
    const share = vi.fn(async () => {});
    vi.stubGlobal('navigator', { share, canShare: () => true });
    expect(await sharePhotosNative(listing, 'Ad text https://omariplatform.co.ke/listing/7')).toBe('shared');
    const data = share.mock.calls[0][0];
    expect(data.files).toHaveLength(2);
    expect(data.text).toContain('/listing/7');
    expect(data.title).toBe('Flat');
  });

  it('reports a cancelled share, a needed re-tap, and a device that can\'t share files', async () => {
    const abort = Object.assign(new Error('x'), { name: 'AbortError' });
    const notAllowed = Object.assign(new Error('x'), { name: 'NotAllowedError' });
    vi.stubGlobal('navigator', { share: vi.fn(async () => { throw abort; }), canShare: () => true });
    expect(await sharePhotosNative(listing, 't')).toBe('cancelled');
    vi.stubGlobal('navigator', { share: vi.fn(async () => { throw notAllowed; }), canShare: () => true });
    expect(await sharePhotosNative(listing, 't')).toBe('retry');
    vi.stubGlobal('navigator', { share: vi.fn(), canShare: () => false });
    expect(await sharePhotosNative(listing, 't')).toBe('unsupported');
    expect(await sharePhotosNative({ id: 8, title: 'No photos' }, 't')).toBe('no-photos');
  });

  it('can save the photos for attaching by hand', async () => {
    const clicks = [];
    vi.stubGlobal('document', {
      createElement: () => ({ click() { clicks.push(this.download); }, remove() {} }),
      body: { appendChild() {} },
    });
    vi.stubGlobal('URL', Object.assign(Object.create(URL), { createObjectURL: () => 'blob:x', revokeObjectURL() {} }));
    vi.useFakeTimers();
    // The downloads are only scheduled once the photos have been read, so wait
    // for that before running the clock.
    expect(await downloadSharePhotos(listing)).toBe(2);
    await vi.runAllTimersAsync();
    vi.useRealTimers();
    expect(clicks).toEqual(['omari-listing-7-1.jpg', 'omari-listing-7-2.jpg']);
  });
});

describe('the share modal shows what it will send', () => {
  it('has the photo strip, a share-with-photos button and Save Photos', () => {
    const html = read('index.html');
    expect(html).toContain('id="sh-photos"');
    expect(html).toContain('onclick="shareWithPhotos()"');
    expect(html).toContain('onclick="saveSharePhotos()"');
    expect(html).toContain('id="sh-wa-sub"');
  });
});
