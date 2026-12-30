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
import { can } from '../owner.js';
import { requireAuth } from '../middleware/auth.js';
import { reportError } from '../errors.js';
import { sniffImageType } from './avatars.js';
import { parseVideoLinkFor, PORTFOLIO_VIDEO_HOSTS } from '../videoLinks.js';
import { consentGiven, VIDEO_CONSENT_TEXT } from '../videoTrust.js';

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
// #fragment and login info removed. Returns { url, platform } or null. The
// checking itself lives in server/videoLinks.js, shared with stay listings.
export function parseVideoLink(raw) {
  return parseVideoLinkFor(PORTFOLIO_VIDEO_HOSTS, raw);
}

// publicView leaves out videos hidden by a report or the weekly check
// (server/videoTrust.js); the provider's own view keeps them with their
// status, so they can see why one isn't showing.
function shape(rows, { publicView = false } = {}) {
  return {
    photos: rows.filter(r => r.kind === 'photo').map(r => ({ id: r.id, url: r.url, caption: r.caption || '' })),
    // Re-checked on the way out, so a link saved before the stricter
    // per-platform rules (server/videoLinks.js, 2026-12-17) stops showing.
    videos: rows.filter(r => r.kind === 'video_link' && (!publicView || (r.status || 'live') === 'live'))
      .map(r => ({ r, link: parseVideoLink(r.url) }))
      .filter(({ link }) => link)
      .map(({ r, link }) => ({
        id: r.id, url: link.url, platform: link.platform, caption: r.caption || '',
        ...(publicView ? {} : { status: r.status || 'live' }),
      })),
  };
}

async function portfolioRows(providerId) {
  return db('provider_portfolio').where({ provider_id: providerId }).orderBy('created_at', 'asc').orderBy('id', 'asc');
}

// The provider's own row, or null. Admins may manage anyone's portfolio.
async function managedProvider(req, providerId) {
  const provider = await db('service_providers').where({ id: providerId }).first();
  if (!provider) return { status: 404, error: 'Provider not found' };
  if (provider.user_id !== req.user.id && !can(req.user, 'services.manage')) return { status: 403, error: 'Not your profile' };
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
    res.json({ provider_id: provider.id, name: provider.name, ...shape(await portfolioRows(provider.id), { publicView: true }) });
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
    if (!consentGiven(req.body)) return res.status(400).json({ error: `Confirm: ${VIDEO_CONSENT_TEXT}` });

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
    // A reported or removed video stays, so deleting and re-adding the same
    // link can't put it back up before an admin has looked. Admins can.
    if (item.kind === 'video_link' && (item.status === 'reported' || item.status === 'removed') && !can(req.user, 'services.manage')) {
      return res.status(409).json({ error: item.status === 'reported' ? 'OMARI is checking this video after a report. You can remove it once that\u2019s done.' : 'OMARI removed this video after a report, so it stays off your portfolio.' });
    }
    await db('provider_portfolio').where({ id: item.id }).del();
    if (item.kind === 'photo') await destroyPhoto(item.public_id);
    res.json(shape(await portfolioRows(id)));
  } catch (err) { reportError(err, { route: 'DELETE /api/services/market/providers/:id/portfolio/:itemId', userId: req.user.id }); res.status(500).json({ error: 'Could not remove it. Try again.' }); }
});

export default router;
