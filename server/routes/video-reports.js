import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { reportError } from '../errors.js';
import { tableFor, videoOwner } from '../videoTrust.js';

const router = Router();

// POST /api/video-reports { kind: 'listing'|'portfolio', video_id, reason }
// Anyone signed in can report a stay's or a provider's linked video. A
// report hides it at once (server/videoTrust.js); an admin restores or
// removes it. One open report per person per video; owners can't report
// their own.
router.post('/', requireAuth, async (req, res) => {
  try {
    const kind = String(req.body?.kind || '');
    const table = tableFor(kind);
    const videoId = Number(req.body?.video_id);
    if (!table || !Number.isInteger(videoId) || videoId <= 0) return res.status(400).json({ error: 'Which video are you reporting?' });
    const reason = String(req.body?.reason || '').trim().slice(0, 300) || null;
    const owner = await videoOwner(db, kind, videoId);
    if (!owner || !['live', 'reported'].includes(owner.status)) return res.status(404).json({ error: 'Video not found' });
    if (owner.owner_id === req.user.id) return res.status(400).json({ error: 'Remove your own video from your dashboard instead.' });
    const open = await db('video_reports').where({ kind, video_id: videoId, reporter_id: req.user.id, status: 'open' }).first();
    if (!open) await db('video_reports').insert({ kind, video_id: videoId, reporter_id: req.user.id, reason, status: 'open' });
    await db(table).where({ id: videoId, status: 'live' }).update({ status: 'reported' });
    res.status(201).json({ message: 'Thanks. We\u2019ve hidden this video while OMARI checks it.' });
  } catch (err) {
    reportError(err, { route: 'POST /api/video-reports', userId: req.user.id });
    res.status(500).json({ error: err.message });
  }
});

export default router;
