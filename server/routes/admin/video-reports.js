import { Router } from 'express';
import { db } from '../../db.js';
import { reportError } from '../../errors.js';
import { notifyUser } from '../../notify.js';
import { logAdminAction } from './helpers.js';
import { tableFor, videoOwner } from '../../videoTrust.js';

const router = Router();

// GET /api/admin/video-reports — videos hidden by a report (a person's, or
// the weekly check finding the posting account changed), one row per video.
router.get('/video-reports', async (req, res) => {
  try {
    const reports = await db('video_reports as r').leftJoin('users as u', 'u.id', 'r.reporter_id')
      .where('r.status', 'open').orderBy('r.created_at', 'desc')
      .select('r.id', 'r.kind', 'r.video_id', 'r.reason', 'r.created_at', 'u.name as reporter_name');
    const byVideo = new Map();
    for (const r of reports) {
      const key = `${r.kind}:${r.video_id}`;
      if (!byVideo.has(key)) byVideo.set(key, { kind: r.kind, video_id: r.video_id, reports: [] });
      byVideo.get(key).reports.push({ reason: r.reason, reporter: r.reporter_name || 'Weekly check', at: r.created_at });
    }
    const rows = [];
    for (const item of byVideo.values()) {
      const table = tableFor(item.kind);
      const video = await db(table).where({ id: item.video_id }).first('id', 'url', 'platform', 'caption', 'author_name', 'status');
      const owner = await videoOwner(db, item.kind, item.video_id);
      const ownerUser = owner ? await db('users').where({ id: owner.owner_id }).first('id', 'name', 'email') : null;
      if (video) rows.push({ ...item, ...video, owner: ownerUser, where: owner?.title || (item.kind === 'portfolio' ? 'Provider portfolio' : '') });
    }
    res.json(rows);
  } catch (err) {
    reportError(err, { route: 'GET /api/admin/video-reports', userId: req.user?.id });
    res.status(500).json({ error: err.message });
  }
});

// POST /api/admin/video-reports/:kind/:videoId/:action — 'restore' shows the
// video again and dismisses its reports; 'remove' hides it for good, upholds
// them and tells the owner.
router.post('/video-reports/:kind/:videoId/:action', async (req, res) => {
  try {
    const { kind, action } = req.params;
    const table = tableFor(kind);
    const videoId = Number(req.params.videoId);
    if (!table || !Number.isInteger(videoId) || !['restore', 'remove'].includes(action)) return res.status(400).json({ error: 'Unknown video or action' });
    const owner = await videoOwner(db, kind, videoId);
    if (!owner) return res.status(404).json({ error: 'Video not found' });
    const status = action === 'restore' ? 'live' : 'removed';
    await db.transaction(async trx => {
      await trx(table).where({ id: videoId }).update({ status, ...(action === 'restore' ? { check_failures: 0 } : {}) });
      await trx('video_reports').where({ kind, video_id: videoId, status: 'open' })
        .update({ status: action === 'restore' ? 'dismissed' : 'upheld', resolved_at: new Date(), resolved_by: req.user.id, updated_at: new Date() });
      await logAdminAction(trx, req.user.id, `video_report.${action}`, kind === 'listing' ? 'listing_video' : 'provider_portfolio', videoId, { url: owner.url });
    });
    if (action === 'remove') {
      await notifyUser(db, { userId: owner.owner_id, type: 'video_link_removed', link: owner.link, text: `OMARI removed ${owner.label} after a report. Contact us if you think this is a mistake.` });
    }
    res.json({ status });
  } catch (err) {
    reportError(err, { route: 'POST /api/admin/video-reports/:kind/:videoId/:action', userId: req.user?.id });
    res.status(500).json({ error: err.message });
  }
});

export default router;
