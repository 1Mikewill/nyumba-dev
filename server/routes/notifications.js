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
    const rows = await db('notifications')
      .where({ user_id: req.user.id })
      .orderBy('created_at', 'desc')
      .limit(30);
    res.json(rows);
  } catch (err) { reportError(err, { route: 'GET /api/notifications', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// PATCH /api/notifications/:id/read — ownership-scoped so one user can never
// mark another's notification read by guessing an id.
router.patch('/:id/read', async (req, res) => {
  try {
    await db('notifications').where({ id: req.params.id, user_id: req.user.id }).update({ read: true });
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
