// Links to videos on the big platforms, checked and normalised the same way
// wherever OMARI accepts them: https only, no login info or port, no
// #fragment, and never a link to the platform's own home page. Returns
// { url, platform } or null.

// The provider portfolio's platforms (server/routes/provider-portfolio.js).
export const PORTFOLIO_VIDEO_HOSTS = {
  'tiktok.com': 'tiktok', 'vm.tiktok.com': 'tiktok', 'vt.tiktok.com': 'tiktok',
  'youtube.com': 'youtube', 'youtu.be': 'youtube',
  'instagram.com': 'instagram',
};

// Stay hosts can also link Facebook, where many Kenyan stays advertise.
export const STAY_VIDEO_HOSTS = {
  ...PORTFOLIO_VIDEO_HOSTS,
  'facebook.com': 'facebook', 'web.facebook.com': 'facebook', 'fb.watch': 'facebook',
};

// The address shapes each platform actually uses for a single video or post.
// Anything else on an allowed site is refused (2026-12-17): before this, any
// path but the home page passed, which let through the platforms' own
// redirect pages (facebook.com/l.php?u=..., youtube.com/redirect?q=...) that
// forward visitors to any site, so a "Watch on Facebook" button could have
// led to a fake M-Pesa or login page.
const SEG = '[A-Za-z0-9_.-]+';
const VIDEO_PATHS = {
  'youtube.com': [/^\/watch\/?$/, new RegExp(`^/(shorts|live)/${SEG}/?$`)],
  'youtu.be': [new RegExp(`^/${SEG}/?$`)],
  'tiktok.com': [new RegExp(`^/@${SEG}/(video|photo)/\\d+/?$`), new RegExp(`^/t/${SEG}/?$`)],
  'vm.tiktok.com': [new RegExp(`^/${SEG}/?$`)],
  'vt.tiktok.com': [new RegExp(`^/${SEG}/?$`)],
  'instagram.com': [new RegExp(`^/(${SEG}/)?(reel|reels|p|tv)/${SEG}/?$`)],
  'facebook.com': [
    /^\/watch\/?$/,
    new RegExp(`^/reel/\\d+/?$`),
    new RegExp(`^/(${SEG}/)?videos/(${SEG}/)?\\d+/?$`),
    new RegExp(`^/share/(v|r)/${SEG}/?$`),
  ],
  'web.facebook.com': null, // same shapes as facebook.com
  'fb.watch': [new RegExp(`^/${SEG}/?$`)],
};

// Query parameters a video link needs: the video id on a /watch page, and
// a start time. Every other parameter (tracking, and the redirect targets
// above) is dropped from the stored link.
const KEEP_PARAMS = { 'youtube.com': ['v', 't'], 'youtu.be': ['t'], 'facebook.com': ['v'], 'web.facebook.com': ['v'] };

export function parseVideoLinkFor(hosts, raw) {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (!text || text.length > 600) return null;
  let url;
  try { url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`); } catch { return null; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase().replace(/^(www|m)\./, '');
  const platform = hosts[host];
  if (!platform) return null;
  if (url.pathname === '/' || url.pathname === '') return null; // a link to the site itself shows nothing of theirs
  const patterns = VIDEO_PATHS[host] === null ? VIDEO_PATHS['facebook.com'] : VIDEO_PATHS[host];
  if (!patterns || !patterns.some(re => re.test(url.pathname))) return null;
  const keep = KEEP_PARAMS[host] || [];
  for (const key of [...url.searchParams.keys()]) if (!keep.includes(key)) url.searchParams.delete(key);
  // A /watch page shows nothing without its video id.
  if (/^\/watch\/?$/.test(url.pathname) && !/^[A-Za-z0-9_-]+$/.test(url.searchParams.get('v') || '')) return null;
  url.protocol = 'https:';
  url.hash = '';
  return { url: url.toString(), platform };
}
