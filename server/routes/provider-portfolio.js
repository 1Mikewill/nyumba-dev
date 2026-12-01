// ── Provider work portfolio ─────────────────────────────────────────────────
// Photos of a provider's past jobs, and links to videos of their work on
// TikTok, YouTube or Instagram, shown from the provider's public card.
//
// Photos get the same automatic checks as profile photos (routes/avatars.js):
// a real JPG, PNG or WebP by its first bytes, at most 8 MB, and Cloudinary's
// AI moderation (AWS Rekognition) must approve it -- anything else is deleted
// again and reported back as not accepted. The stored copy is capped at
// 1600px, which re-encodes it and drops metadata such as GPS location.
//
// Videos are links, never uploads. Hosting video here would use up
// Cloudinary storage and bandwidth credits quickly and cost customers mobile
// data, and providers who film their work usually post it on those platforms
// already. Only links to TikTok, YouTube and Instagram are accepted; they are
// shown as links that open on the platform itself, with no embedded player.
//
// Visibility follows the provider's card: the public sees a portfolio only
// for a verified provider. The provider themselves, and admins, can always
// see and manage it.

import { Router } from 'express';
import multer from 'multer';
import { v2 as cloudinary } from 'cloudinary';
import { db } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { reportError } from '../errors.js';
import { sniffImageType } from './avatars.js';

const router = Router();

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

export const PORTFOLIO_MAX_PHOTOS = 12;
export const PORTFOLIO_MAX_VIDEOS = 6;
const MAX_PHOTO_BYTES = 8 * 1024 * 1024;
const MAX_PHOTOS_PER_UPLOAD = 6;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_PHOTO_BYTES, files: MAX_PHOTOS_PER_UPLOAD } });

// TikTok, YouTube and Instagram links only, normalised to https with any
// #fragment and login info removed. Returns { url, platform } or null.
const VIDEO_HOSTS = {
  'tiktok.com': 'tiktok', 'vm.tiktok.com': 'tiktok', 'vt.tiktok.com': 'tiktok',
  'youtube.com': 'youtube', 'youtu.be': 'youtube',
  'instagram.com': 'instagram',
};
export function parseVideoLink(raw) {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (!text || text.length > 600) return null;
  let url;
  try { url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`); } catch { return null; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase().replace(/^(www|m)\./, '');
  const platform = VIDEO_HOSTS[host];
  if (!platform) return null;
  if (url.pathname === '/' || url.pathname === '') return null; // a link to the site itself shows nothing of theirs
  if (platform === 'youtube' && host === 'youtube.com' && url.pathname === '/watch' && !url.searchParams.get('v')) return null;
  url.protocol = 'https:';
  url.hash = '';
  return { url: url.toString(), platform };
}

function shape(rows) {
  return {
    photos: rows.filter(r => r.kind === 'photo').map(r => ({ id: r.id, url: r.url, caption: r.caption || '' })),
    videos: rows.filter(r => r.kind === 'video_link').map(r => ({ id: r.id, url: r.url, platform: r.platform, caption: r.caption || '' })),
  };
}

async function portfolioRows(providerId) {
  return db('provider_portfolio').where({ provider_id: providerId }).orderBy('created_at', 'asc').orderBy('id', 'asc');
}

// The provider's own row, or null. Admins may manage anyone's portfolio.
async function managedProvider(req, providerId) {
  const provider = await db('service_providers').where({ id: providerId }).first();
  if (!provider) return { status: 404, error: 'Provider not found' };
  if (provider.user_id !== req.user.id && req.user.role !== 'admin') return { status: 403, error: 'Not your profile' };
  return { provider };
}

function idParam(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function uploadPhoto(buffer, providerId) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream({
      folder: `omari/portfolio/${providerId}`,
      resource_type: 'image',
      moderation: 'aws_rek',
      transformation: [{ width: 1600, height: 1600, crop: 'limit' }],
    }, (err, result) => (err ? reject(err) : resolve(result)));
    stream.end(buffer);
  });
}

async function destroyPhoto(publicId) {
  if (!publicId) return;
  await cloudinary.uploader.destroy(publicId).catch(() => {});
}

// GET /api/services/market/providers/me/portfolio — your own, for the dashboard.
router.get('/providers/me/portfolio', requireAuth, async (req, res) => {
  try {
    const provider = await db('service_providers').where({ user_id: req.user.id }).first();
    if (!provider) return res.status(404).json({ error: 'Not a provider' });
    res.json({ provider_id: provider.id, ...shape(await portfolioRows(provider.id)), max_photos: PORTFOLIO_MAX_PHOTOS, max_videos: PORTFOLIO_MAX_VIDEOS });
  } catch (err) { reportError(err, { route: 'GET /api/services/market/providers/me/portfolio', userId: req.user.id }); res.status(500).json({ error: 'Could not load your portfolio.' }); }
});

// GET /api/services/market/providers/:id/portfolio — public, verified providers only.
router.get('/providers/:id/portfolio', async (req, res) => {
  try {
    const id = idParam(req.params.id);
    if (!id) return res.status(404).json({ error: 'Provider not found' });
    const provider = await db('service_providers').where({ id, verified: true }).first();
    if (!provider) return res.status(404).json({ error: 'Provider not found' });
    res.json({ provider_id: provider.id, name: provider.name, ...shape(await portfolioRows(provider.id)) });
  } catch (err) { reportError(err, { route: 'GET /api/services/market/providers/:id/portfolio' }); res.status(500).json({ error: 'Could not load this portfolio.' }); }
});

// POST /api/services/market/providers/:id/portfolio/photos — form field: photos (up to 6 at a time)
router.post('/providers/:id/portfolio/photos', requireAuth, (req, res, next) => {
  upload.array('photos', MAX_PHOTOS_PER_UPLOAD)(req, res, (err) => {
    if (err) return res.status(400).json({ error: `Photos must be JPG, PNG or WebP, up to 8 MB each, ${MAX_PHOTOS_PER_UPLOAD} at a time.` });
    next();
  });
}, async (req, res) => {
  try {
    const id = idParam(req.params.id);
    if (!id) return res.status(404).json({ error: 'Provider not found' });
    const owned = await managedProvider(req, id);
    if (owned.error) return res.status(owned.status).json({ error: owned.error });
    const files = req.files || [];
    if (!files.length) return res.status(400).json({ error: 'Choose at least one photo.' });
    if (files.some(f => !sniffImageType(f.buffer))) return res.status(400).json({ error: 'Every file must be a JPG, PNG or WebP image.' });

    const [{ count }] = await db('provider_portfolio').where({ provider_id: id, kind: 'photo' }).count('* as count');
    const room = PORTFOLIO_MAX_PHOTOS - Number(count);
    if (files.length > room) {
      return res.status(400).json({ error: room > 0 ? `You can add ${room} more photo${room === 1 ? '' : 's'} (${PORTFOLIO_MAX_PHOTOS} at most).` : `You already have ${PORTFOLIO_MAX_PHOTOS} photos. Remove one to add another.` });
    }

    const caption = typeof req.body.caption === 'string' ? req.body.caption.trim().slice(0, 140) : '';
    let added = 0;
    let refused = 0;
    for (const file of files) {
      const result = await uploadPhoto(file.buffer, id);
      // Only an explicit approval is kept, same rule as profile photos.
      if (result.moderation?.[0]?.status !== 'approved') {
        await destroyPhoto(result.public_id);
        refused += 1;
        continue;
      }
      await db('provider_portfolio').insert({ provider_id: id, kind: 'photo', url: result.secure_url, public_id: result.public_id, caption: caption || null });
      added += 1;
    }
    const body = { added, refused, ...shape(await portfolioRows(id)) };
    if (!added) return res.status(422).json({ ...body, error: 'These photos were not accepted. Use clear photos of your own work.' });
    res.json(body);
  } catch (err) { reportError(err, { route: 'POST /api/services/market/providers/:id/portfolio/photos', userId: req.user.id }); res.status(500).json({ error: 'Could not upload the photos. Try again.' }); }
});

// POST /api/services/market/providers/:id/portfolio/videos — { url, caption }
router.post('/providers/:id/portfolio/videos', requireAuth, async (req, res) => {
  try {
    const id = idParam(req.params.id);
    if (!id) return res.status(404).json({ error: 'Provider not found' });
    const owned = await managedProvider(req, id);
    if (owned.error) return res.status(owned.status).json({ error: owned.error });
    const link = parseVideoLink(req.body?.url);
    if (!link) return res.status(400).json({ error: 'Paste a link to one of your videos on TikTok, YouTube or Instagram.' });

    const [{ count }] = await db('provider_portfolio').where({ provider_id: id, kind: 'video_link' }).count('* as count');
    if (Number(count) >= PORTFOLIO_MAX_VIDEOS) return res.status(400).json({ error: `You already have ${PORTFOLIO_MAX_VIDEOS} video links. Remove one to add another.` });
    const duplicate = await db('provider_portfolio').where({ provider_id: id, kind: 'video_link', url: link.url }).first();
    if (duplicate) return res.status(409).json({ error: 'That video is already in your portfolio.' });

    const caption = typeof req.body.caption === 'string' ? req.body.caption.trim().slice(0, 140) : '';
    await db('provider_portfolio').insert({ provider_id: id, kind: 'video_link', url: link.url, platform: link.platform, caption: caption || null });
    res.status(201).json(shape(await portfolioRows(id)));
  } catch (err) { reportError(err, { route: 'POST /api/services/market/providers/:id/portfolio/videos', userId: req.user.id }); res.status(500).json({ error: 'Could not add the link. Try again.' }); }
});

// DELETE /api/services/market/providers/:id/portfolio/:itemId
router.delete('/providers/:id/portfolio/:itemId', requireAuth, async (req, res) => {
  try {
    const id = idParam(req.params.id);
    const itemId = idParam(req.params.itemId);
    if (!id || !itemId) return res.status(404).json({ error: 'Not found' });
    const owned = await managedProvider(req, id);
    if (owned.error) return res.status(owned.status).json({ error: owned.error });
    const item = await db('provider_portfolio').where({ id: itemId, provider_id: id }).first();
    if (!item) return res.status(404).json({ error: 'Not found' });
    await db('provider_portfolio').where({ id: item.id }).del();
    if (item.kind === 'photo') await destroyPhoto(item.public_id);
    res.json(shape(await portfolioRows(id)));
  } catch (err) { reportError(err, { route: 'DELETE /api/services/market/providers/:id/portfolio/:itemId', userId: req.user.id }); res.status(500).json({ error: 'Could not remove it. Try again.' }); }
});

export default router;
