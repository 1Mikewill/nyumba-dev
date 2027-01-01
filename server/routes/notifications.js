import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { reportError } from '../errors.js';

const router = Router();
router.use(requireAuth);

// GET /api/notifications — the caller's own, most recent first. No pagination
// yet -- a simple recent-N list matches what the nav-bar panel actually shows.
router.get('/', async (req, res) => {
  try {
    // Message notifications created before messages moved to the Messages
    // button's own unread count (routes/messages.js) are left out, so the
    // bell never shows them again.
    const rows = await db('notifications')
      .where({ user_id: req.user.id })
      .whereNot({ type: 'message' })
      .orderBy('created_at', 'desc')
      .limit(30);
    // Every unread one, including any older than the list goes back to.
    const [{ count }] = await db('notifications')
      .where({ user_id: req.user.id, read: false })
      .whereNot({ type: 'message' })
      .count();
    res.set('X-Unread-Count', String(count));
    res.json(rows);
  } catch (err) { reportError(err, { route: 'GET /api/notifications', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// PATCH /api/notifications/:id/read — ownership-scoped so one user can never
// mark another's notification read by guessing an id. Fetches first so a bad
// or foreign id gets a real 404 instead of a false 200 -- this used to
// update() unconditionally and report success regardless of whether any row
// actually matched (WI-16). Scoped to id+user_id only, not read:false, so
// re-marking an already-read notification (a harmless double-click) still
// succeeds rather than 404ing.
router.patch('/:id/read', async (req, res) => {
  try {
    const notif = await db('notifications').where({ id: req.params.id, user_id: req.user.id }).first();
    if (!notif) return res.status(404).json({ error: 'Notification not found' });
    await db('notifications').where({ id: notif.id }).update({ read: true });
    res.json({ message: 'Marked as read' });
  } catch (err) { reportError(err, { route: 'PATCH /api/notifications/:id/read', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

router.patch('/read-all', async (req, res) => {
  try {
    await db('notifications').where({ user_id: req.user.id, read: false }).update({ read: true });
    res.json({ message: 'All notifications marked as read' });
  } catch (err) { reportError(err, { route: 'PATCH /api/notifications/read-all', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

export default router;
