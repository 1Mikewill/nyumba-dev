// Keeping linked videos honest (owner request 2026-12-17). OMARI never hosts
// these videos: stay hosts and service providers link their own videos on
// TikTok, YouTube, Instagram or Facebook (server/videoLinks.js). What OMARI
// can't see is what the video shows, or whether it still exists, so:
//
//   * Stay videos show publicly only on ownership-verified listings
//     (server/stayExtras.js); provider portfolios were already public only
//     for verified providers.
//   * Anyone signed in can report a video. A report hides it at once, and
//     it stays hidden until an admin restores it or removes it for good.
//   * Every linked video is re-checked weekly against the platform's public
//     oEmbed lookup. A video the platform says is gone is hidden ('dead');
//     one whose posting account changed since the first check is hidden and
//     raised to admins as a report.
//   * Adding a video needs the owner to confirm it is theirs and that
//     everyone in it agreed to be shown (VIDEO_CONSENT_TEXT).
import { notifyUser } from './notify.js';
import { reportError } from './errors.js';

export const VIDEO_KINDS = { listing: 'listing_videos', portfolio: 'provider_portfolio' };
export const VIDEO_CONSENT_TEXT = 'This is my own video, and everyone in it agreed to be shown.';
export const VIDEO_CHECK_INTERVAL_DAYS = 7;
// Two "not found" answers in a row before a link counts as dead, so one bad
// reply from a platform doesn't hide a real video.
export const VIDEO_DEAD_AFTER_FAILURES = 2;
const CHECK_BATCH = 25;
const CHECK_TIMEOUT_MS = 8000;

export function consentGiven(body) {
  return body?.consent === true || body?.consent === 'true';
}

export function tableFor(kind) {
  return VIDEO_KINDS[kind] || null;
}

// The user who owns a video, and where to send them about it.
export async function videoOwner(conn, kind, videoId) {
  if (kind === 'listing') {
    const row = await conn('listing_videos as v').join('listings as l', 'l.id', 'v.listing_id')
      .where('v.id', videoId).first('v.id', 'v.url', 'v.status', 'l.agent_id as owner_id', 'l.title');
    return row ? { ...row, link: 'my-dashboard', label: `your video on "${row.title}"` } : null;
  }
  if (kind === 'portfolio') {
    const row = await conn('provider_portfolio as p').join('service_providers as sp', 'sp.id', 'p.provider_id')
      .where('p.id', videoId).where('p.kind', 'video_link').first('p.id', 'p.url', 'p.status', 'sp.user_id as owner_id');
    return row ? { ...row, link: 'my-dashboard', label: 'a video in your portfolio' } : null;
  }
  return null;
}

// ── The weekly check ────────────────────────────────────────────────────────
// Public oEmbed lookups. YouTube and TikTok need no key. Instagram and
// Facebook only answer with a Meta app token (META_OEMBED_TOKEN, an
// "app_id|app_secret" app access token); without one those links are left
// unchecked rather than wrongly hidden.
export function oembedUrlFor(platform, url) {
  const u = encodeURIComponent(url);
  if (platform === 'youtube') return `https://www.youtube.com/oembed?format=json&url=${u}`;
  if (platform === 'tiktok') return `https://www.tiktok.com/oembed?url=${u}`;
  const token = process.env.META_OEMBED_TOKEN;
  if (!token) return null;
  const t = encodeURIComponent(token);
  if (platform === 'instagram') return `https://graph.facebook.com/v19.0/instagram_oembed?url=${u}&access_token=${t}`;
  if (platform === 'facebook') return `https://graph.facebook.com/v19.0/oembed_video?url=${u}&access_token=${t}`;
  return null;
}

// { state: 'ok', author } | { state: 'gone' } | { state: 'unknown' }.
// 'gone' only for an answer that means the video isn't there (404, 401 and
// 403 for a removed or private post, 400 for a link the platform no longer
// recognises); network errors, timeouts and server errors are 'unknown'.
export async function lookupVideo(platform, url, fetchImpl = fetch) {
  const endpoint = oembedUrlFor(platform, url);
  if (!endpoint) return { state: 'unknown' };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), CHECK_TIMEOUT_MS);
  try {
    const res = await fetchImpl(endpoint, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
    if ([400, 401, 403, 404].includes(res.status)) return { state: 'gone' };
    if (!res.ok) return { state: 'unknown' };
    const data = await res.json().catch(() => ({}));
    const author = String(data.author_name || data.author_unique_id || '').trim().slice(0, 150) || null;
    return { state: 'ok', author };
  } catch {
    return { state: 'unknown' };
  } finally {
    clearTimeout(timer);
  }
}

// Checks one video row and applies the result. Returns what happened.
export async function checkVideo(conn, kind, row, fetchImpl = fetch) {
  const table = tableFor(kind);
  const result = await lookupVideo(row.platform, row.url, fetchImpl);
  const now = new Date();
  if (result.state === 'unknown') {
    await conn(table).where({ id: row.id }).update({ checked_at: now });
    return 'unknown';
  }
  if (result.state === 'gone') {
    const failures = Number(row.check_failures || 0) + 1;
    const dead = failures >= VIDEO_DEAD_AFTER_FAILURES;
    await conn(table).where({ id: row.id }).update({ checked_at: now, check_failures: failures, ...(dead ? { status: 'dead' } : {}) });
    if (dead) {
      const owner = await videoOwner(conn, kind, row.id);
      if (owner) {
        await notifyUser(conn, {
          userId: owner.owner_id, type: 'video_link_dead', link: owner.link,
          text: `We hid ${owner.label} because ${row.platform === 'youtube' ? 'YouTube' : row.platform === 'tiktok' ? 'TikTok' : row.platform === 'instagram' ? 'Instagram' : 'Facebook'} says it's no longer available. Add it again if it's back.`,
        });
      }
      return 'dead';
    }
    return 'gone_once';
  }
  // Found. The first author seen is remembered; a different one later means
  // the link now shows someone else's post, so it's hidden for an admin.
  if (row.author_name && result.author && result.author !== row.author_name) {
    await conn(table).where({ id: row.id }).update({ checked_at: now, check_failures: 0, status: 'reported' });
    await conn('video_reports').insert({
      kind, video_id: row.id, reporter_id: null, status: 'open',
      reason: `Posted by "${result.author}" now; it was "${row.author_name}" when first checked.`,
    });
    return 'author_changed';
  }
  await conn(table).where({ id: row.id }).update({
    checked_at: now, check_failures: 0, ...(row.author_name || !result.author ? {} : { author_name: result.author }),
  });
  return 'ok';
}

// One batch of live videos not checked in the last week, oldest first.
// Runs hourly from server/index.js, so every link is checked about weekly
// without a burst of requests to the platforms.
export async function checkVideoLinks(conn, { fetchImpl = fetch, now = new Date() } = {}) {
  const cutoff = new Date(now.getTime() - VIDEO_CHECK_INTERVAL_DAYS * 24 * 3600 * 1000);
  const due = q => q.where('status', 'live')
    .where(function () { this.whereNull('checked_at').orWhere('checked_at', '<', cutoff); })
    .orderByRaw('checked_at asc nulls first').limit(CHECK_BATCH);
  const listing = await due(conn('listing_videos').select('id', 'url', 'platform', 'author_name', 'check_failures'));
  const portfolio = await due(conn('provider_portfolio').where({ kind: 'video_link' }).select('id', 'url', 'platform', 'author_name', 'check_failures'));
  const counts = {};
  for (const [kind, rows] of [['listing', listing], ['portfolio', portfolio]]) {
    for (const row of rows) {
      try {
        const outcome = await checkVideo(conn, kind, row, fetchImpl);
        counts[outcome] = (counts[outcome] || 0) + 1;
      } catch (err) {
        reportError(err, { job: 'checkVideoLinks', kind, videoId: row.id });
      }
    }
  }
  return counts;
}
