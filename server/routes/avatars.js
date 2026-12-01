// ── Profile photos ───────────────────────────────────────────────────────────
// Agents and service providers can add a profile photo from the moment they sign
// up (the signup form uploads one straight after registering), not only once
// verified. The public only ever sees it where it sees the profile itself, and
// the agent and provider listings already show verified profiles only -- so an
// unverified account's photo appears publicly the day the account is verified.
// A photo goes live as soon as it passes the automatic checks below. Any signed-in
// user can report a photo, and an admin can remove it (see admin/avatars.js).
//
// Automatic checks at upload:
//  - a real JPG, PNG or WebP, checked by its first bytes (not the file name)
//  - at most 5 MB
//  - Cloudinary's AI moderation (AWS Rekognition) must approve it
// The stored copy is cropped to a square when Cloudinary processes it. That
// re-encodes the image, which drops metadata such as GPS location from the copy
// we serve. Check this on the first real upload.

import { Router } from 'express';
import multer from 'multer';
import { createHash } from 'crypto';
import { v2 as cloudinary } from 'cloudinary';
import { db } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { reportError } from '../errors.js';

const router = Router();

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

const MAX_BYTES = 5 * 1024 * 1024;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES } });

// Identifies JPG, PNG and WebP from the bytes at the start of the file.
export function sniffImageType(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length > 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'webp';
  return null;
}

// Agents and service providers, verified or not. Other roles (buyers,
// landlords, hosts, admins) cannot add a profile photo.
export async function canUploadPhoto(user) {
  return user.role === 'agent' || user.role === 'provider';
}

function uploadPhoto(buffer) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream({
      folder: 'omari/avatars',
      resource_type: 'image',
      moderation: 'aws_rek',
      transformation: [{ width: 400, height: 400, crop: 'fill', gravity: 'auto' }],
    }, (err, result) => (err ? reject(err) : resolve(result)));
    stream.end(buffer);
  });
}

async function destroyPhoto(publicId) {
  if (!publicId) return;
  await cloudinary.uploader.destroy(publicId).catch(() => {});
}

// POST /api/avatars — upload or replace your profile photo (form field: photo)
router.post('/', requireAuth, (req, res, next) => {
  upload.single('photo')(req, res, (err) => {
    if (err) return res.status(400).json({ error: 'Photo must be a JPG, PNG or WebP under 5 MB.' });
    next();
  });
}, async (req, res) => {
  try {
    const me = await db('users').where({ id: req.user.id }).first();
    if (!me) return res.status(401).json({ error: 'Not signed in' });
    if (me.avatar_blocked) return res.status(403).json({ error: 'Photo uploads are turned off for this account. Contact support.' });
    if (!(await canUploadPhoto(me))) return res.status(403).json({ error: 'Only agents and service providers can add a profile photo.' });
    if (!req.file) return res.status(400).json({ error: 'Choose a JPG, PNG or WebP photo.' });
    if (!sniffImageType(req.file.buffer)) return res.status(400).json({ error: 'That file is not a JPG, PNG or WebP image.' });

    const fileHash = createHash('sha256').update(req.file.buffer).digest('hex');
    const result = await uploadPhoto(req.file.buffer);
    // Only an explicit approval goes live. Anything else is treated as rejected.
    if (result.moderation?.[0]?.status !== 'approved') {
      await destroyPhoto(result.public_id);
      return res.status(422).json({ error: 'This photo was not accepted. Use a clear headshot of yourself.' });
    }

    await destroyPhoto(me.avatar_public_id);
    await db('users').where({ id: me.id }).update({
      avatar_url: result.secure_url,
      avatar_public_id: result.public_id,
      updated_at: new Date(),
    });
    await db('avatar_events').insert({ user_id: me.id, actor_id: me.id, action: 'uploaded', file_hash: fileHash, public_id: result.public_id });
    res.json({ avatar_url: result.secure_url });
  } catch (err) {
    reportError(err, { route: 'POST /api/avatars', userId: req.user?.id });
    res.status(500).json({ error: 'Could not upload the photo. Try again.' });
  }
});

// DELETE /api/avatars — remove your own profile photo
router.delete('/', requireAuth, async (req, res) => {
  try {
    const me = await db('users').where({ id: req.user.id }).first();
    if (!me?.avatar_url) return res.status(404).json({ error: 'You have no profile photo to remove.' });
    await destroyPhoto(me.avatar_public_id);
    await db('users').where({ id: me.id }).update({ avatar_url: null, avatar_public_id: null, updated_at: new Date() });
    await db('avatar_events').insert({ user_id: me.id, actor_id: me.id, action: 'removed_by_owner', public_id: me.avatar_public_id });
    res.json({ removed: true });
  } catch (err) {
    reportError(err, { route: 'DELETE /api/avatars', userId: req.user?.id });
    res.status(500).json({ error: 'Could not remove the photo. Try again.' });
  }
});

// POST /api/avatars/:userId/report — flag a photo for admin review
router.post('/:userId/report', requireAuth, async (req, res) => {
  try {
    const ownerId = Number(req.params.userId);
    if (!Number.isInteger(ownerId)) return res.status(400).json({ error: 'Invalid user' });
    if (ownerId === req.user.id) return res.status(400).json({ error: 'You cannot report your own photo.' });
    const owner = await db('users').where({ id: ownerId }).first('id', 'avatar_url');
    if (!owner?.avatar_url) return res.status(404).json({ error: 'There is no photo to report.' });

    const open = await db('avatar_reports').where({ owner_user_id: ownerId, reporter_id: req.user.id, status: 'open' }).first();
    if (open) return res.json({ message: 'Thanks. This photo is already in the review queue.' });

    const reason = String(req.body?.reason || '').trim().slice(0, 200) || null;
    await db('avatar_reports').insert({ owner_user_id: ownerId, reporter_id: req.user.id, reason, status: 'open' });
    res.status(201).json({ message: 'Thanks. We will review this photo.' });
  } catch (err) {
    reportError(err, { route: 'POST /api/avatars/:userId/report', userId: req.user?.id });
    res.status(500).json({ error: 'Could not send the report. Try again.' });
  }
});

export default router;
