// ── Profile photo reports (admin) ───────────────────────────────────────────
// Photos go live without approval, so this is where reported photos are dealt
// with. An admin removes a photo, which also resolves its open reports, or
// dismisses the reports and leaves the photo up. Each removal adds a strike.
// At STRIKES_BEFORE_BLOCK removals the account can no longer upload photos.

import { Router } from 'express';
import { v2 as cloudinary } from 'cloudinary';
import { db } from '../../db.js';
import { logAdminAction } from './helpers.js';
import { reportError } from '../../errors.js';

const router = Router();
const STRIKES_BEFORE_BLOCK = 2;

// GET /api/admin/avatar-reports — users with open reports, most recent first
router.get('/avatar-reports', async (req, res) => {
  try {
    const owners = await db('avatar_reports as r')
      .join('users as u', 'u.id', 'r.owner_user_id')
      .where('r.status', 'open')
      .groupBy('u.id', 'u.name', 'u.role', 'u.avatar_url', 'u.avatar_removed_count', 'u.avatar_blocked')
      .select('u.id as user_id', 'u.name', 'u.role', 'u.avatar_url', 'u.avatar_removed_count', 'u.avatar_blocked')
      .count('r.id as open_reports')
      .max('r.created_at as last_report_at')
      .orderBy('last_report_at', 'desc');

    const reasons = await db('avatar_reports')
      .where({ status: 'open' })
      .whereNotNull('reason')
      .select('owner_user_id', 'reason', 'created_at')
      .orderBy('created_at', 'desc');

    const byOwner = new Map();
    for (const r of reasons) {
      if (!byOwner.has(r.owner_user_id)) byOwner.set(r.owner_user_id, []);
      byOwner.get(r.owner_user_id).push(r.reason);
    }
    res.json(owners.map(o => ({ ...o, reasons: byOwner.get(o.user_id) || [] })));
  } catch (err) {
    reportError(err, { route: 'GET /api/admin/avatar-reports', userId: req.user?.id });
    res.status(500).json({ error: err.message });
  }
});

// POST /api/admin/avatar-reports/:userId/remove — take the photo down and add a strike
router.post('/avatar-reports/:userId/remove', async (req, res) => {
  try {
    const userId = Number(req.params.userId);
    const owner = await db('users').where({ id: userId }).first();
    if (!owner?.avatar_url) return res.status(404).json({ error: 'There is no photo to remove.' });

    await cloudinary.uploader.destroy(owner.avatar_public_id).catch(() => {});
    const strikes = (owner.avatar_removed_count || 0) + 1;
    const blocked = !!owner.avatar_blocked || strikes >= STRIKES_BEFORE_BLOCK;

    await db.transaction(async trx => {
      await trx('users').where({ id: userId }).update({
        avatar_url: null,
        avatar_public_id: null,
        avatar_removed_count: strikes,
        avatar_blocked: blocked,
        updated_at: new Date(),
      });
      await trx('avatar_reports').where({ owner_user_id: userId, status: 'open' })
        .update({ status: 'upheld', resolved_at: new Date() });
      await trx('avatar_events').insert({ user_id: userId, actor_id: req.user.id, action: 'removed_by_admin', public_id: owner.avatar_public_id });
      await logAdminAction(trx, req.user.id, 'avatar.removed', 'user', userId, { strikes, upload_blocked: blocked });
    });

    res.json({ removed: true, strikes, upload_blocked: blocked });
  } catch (err) {
    reportError(err, { route: 'POST /api/admin/avatar-reports/:userId/remove', userId: req.user?.id });
    res.status(500).json({ error: err.message });
  }
});

// POST /api/admin/avatar-reports/:userId/dismiss — reports were unfounded; the photo stays
router.post('/avatar-reports/:userId/dismiss', async (req, res) => {
  try {
    const userId = Number(req.params.userId);
    const updated = await db.transaction(async trx => {
      const count = await trx('avatar_reports').where({ owner_user_id: userId, status: 'open' })
        .update({ status: 'dismissed', resolved_at: new Date() });
      await logAdminAction(trx, req.user.id, 'avatar.report_dismissed', 'user', userId, { reports: count });
      return count;
    });
    res.json({ dismissed: updated });
  } catch (err) {
    reportError(err, { route: 'POST /api/admin/avatar-reports/:userId/dismiss', userId: req.user?.id });
    res.status(500).json({ error: err.message });
  }
});

export default router;
