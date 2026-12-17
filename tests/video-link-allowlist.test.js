import { describe, it, expect } from 'vitest';
import { parseVideoLinkFor, STAY_VIDEO_HOSTS, PORTFOLIO_VIDEO_HOSTS } from '../server/videoLinks.js';

// 2026-12-17: only the address shapes each platform uses for one video are
// accepted. Before, any path on an allowed site passed, including the
// platforms' own redirect pages, which send a visitor to any website.
const stay = raw => parseVideoLinkFor(STAY_VIDEO_HOSTS, raw);
const portfolio = raw => parseVideoLinkFor(PORTFOLIO_VIDEO_HOSTS, raw);

describe('video links: redirect pages and non-video pages are refused', () => {
  it.each([
    'https://www.facebook.com/l.php?u=https%3A%2F%2Fmpesa-refund.example',
    'https://l.facebook.com/l.php?u=https%3A%2F%2Fevil.example',
    'https://www.youtube.com/redirect?q=https://evil.example',
    'https://www.instagram.com/accounts/login/?next=/reel/x',
    'https://www.tiktok.com/link/v2?aid=1&lang=en&scene=bio_url&target=https://evil.example',
    'https://www.facebook.com/login.php',
    'https://www.youtube.com/watch',
    'https://www.youtube.com/watch?v=abc"onmouseover',
    'https://www.facebook.com/omari',
    'https://www.tiktok.com/@omari',
  ])('refuses %s', raw => {
    expect(stay(raw)).toBeNull();
  });
});

describe('video links: real video addresses still work, minus tracking', () => {
  it.each([
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&utm_source=wa&si=abc', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'],
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42'],
    ['https://m.youtube.com/shorts/abc123?feature=share', 'https://m.youtube.com/shorts/abc123'],
    ['https://youtu.be/dQw4w9WgXcQ?si=track', 'https://youtu.be/dQw4w9WgXcQ'],
    ['https://www.tiktok.com/@wekesa/video/7301234567890?is_from_webapp=1&u=evil', 'https://www.tiktok.com/@wekesa/video/7301234567890'],
    ['https://vm.tiktok.com/ZMabc123/', 'https://vm.tiktok.com/ZMabc123/'],
    ['https://www.instagram.com/reel/Cx1abc/?igsh=xyz', 'https://www.instagram.com/reel/Cx1abc/'],
    ['https://www.instagram.com/omari.stays/p/Cx1abc/', 'https://www.instagram.com/omari.stays/p/Cx1abc/'],
    ['https://www.facebook.com/omari/videos/123', 'https://www.facebook.com/omari/videos/123'],
    ['https://www.facebook.com/watch/?v=1234&ref=sharing', 'https://www.facebook.com/watch/?v=1234'],
    ['https://web.facebook.com/reel/987', 'https://web.facebook.com/reel/987'],
    ['https://www.facebook.com/share/v/1AbCdE/', 'https://www.facebook.com/share/v/1AbCdE/'],
    ['fb.watch/abc123', 'https://fb.watch/abc123'],
  ])('accepts %s', (raw, expected) => {
    expect(stay(raw)?.url).toBe(expected);
  });

  it('keeps Facebook to stay listings, as before', () => {
    expect(portfolio('https://www.facebook.com/omari/videos/123')).toBeNull();
    expect(portfolio('https://www.instagram.com/reel/Cx1abc/')?.platform).toBe('instagram');
  });
});

describe('links saved before the stricter rules', () => {
  it('stop showing on the listing and the provider portfolio', async () => {
    const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
    const { attachStayExtras } = await import('../server/stayExtras.js');
    await ensureTestSchema(); await truncateAll();
    const { makeAuthedUser } = await import('./helpers/auth.js');
    const host = await makeAuthedUser({ role: 'host' });
    const [{ id }] = await db('listings').insert({
      slug: `old-links-${Date.now()}`, title: 'Old links', type: 'stay', county: 'Nairobi', town: 'Kilimani',
      price: 5000, nightly_rate: 5000, agent_id: host.user.id, status: 'live', verified: true,
    }).returning('id');
    await db('listing_videos').insert([
      { listing_id: id, url: 'https://www.facebook.com/l.php?u=https%3A%2F%2Fevil.example', platform: 'facebook' },
      { listing_id: id, url: 'https://youtu.be/dQw4w9WgXcQ', platform: 'youtube' },
    ]);
    const [row] = await attachStayExtras(db, [await db('listings').where({ id }).first()]);
    expect(row.videos.map(v => v.url)).toEqual(['https://youtu.be/dQw4w9WgXcQ']);
  });
});
