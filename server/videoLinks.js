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
  if (platform === 'youtube' && host === 'youtube.com' && url.pathname === '/watch' && !url.searchParams.get('v')) return null;
  url.protocol = 'https:';
  url.hash = '';
  return { url: url.toString(), platform };
}
