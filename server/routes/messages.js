import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { notifyUser } from '../notify.js';
import { shouldNotify } from '../notificationPreferences.js';
import { reportError } from '../errors.js';

const router = Router();

// GET /api/messages — all threads for current user
router.get('/', requireAuth, async (req, res) => {
  try {
    const rows = await db('messages')
      .where({ recipient_id: req.user.id })
      .orWhere({ sender_id: req.user.id })
      .orderBy('created_at', 'desc');
    res.json(rows);
  } catch (err) { reportError(err, { route: 'GET /api/messages', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// POST /api/messages
router.post('/', requireAuth, async (req, res) => {
  try {
    const { recipient_id, listing_id, body } = req.body;
    if (!recipient_id || !body) return res.status(400).json({ error: 'recipient_id and body required' });
    const [{ id }] = await db('messages').insert({
      sender_id: req.user.id, recipient_id, listing_id, body
    }).returning('id');
    const sender = await db('users').where({ id: req.user.id }).first();
    // Gated on the recipient's own "New tenant message" preference (Landlord
    // Portal > Settings) -- a recipient who has never set one (any non-landlord,
    // or a landlord who hasn't opened Settings) has never opted out, so this
    // stays true and behaves exactly as before.
    if (await shouldNotify(db, recipient_id, 'new_tenant_message')) {
      await notifyUser(db, {
        userId: recipient_id, type: 'message', link: 'messages',
        text: `${sender?.name || 'Someone'} sent you a message`,
      });
    }
    res.status(201).json({ id });
  } catch (err) { reportError(err, { route: 'POST /api/messages', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// PATCH /api/messages/:id/read -- fetches first so a bad or foreign id gets
// a real 404 instead of a false 200 (WI-16); scoped to id+recipient_id only,
// not read:false, so re-marking an already-read message still succeeds.
router.patch('/:id/read', requireAuth, async (req, res) => {
  try {
    const msg = await db('messages').where({ id: req.params.id, recipient_id: req.user.id }).first();
    if (!msg) return res.status(404).json({ error: 'Message not found' });
    await db('messages').where({ id: msg.id }).update({ read: true });
    res.json({ message: 'Marked as read' });
  } catch (err) { reportError(err, { route: 'PATCH /api/messages/:id/read', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

export default router;
