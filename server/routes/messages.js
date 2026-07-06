import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

// GET /api/messages — all threads for current user
router.get('/', requireAuth, async (req, res) => {
  try {
    const rows = await db('messages')
      .where({ recipient_id: req.user.id })
      .orWhere({ sender_id: req.user.id })
      .orderBy('created_at', 'desc');
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// POST /api/messages
router.post('/', requireAuth, async (req, res) => {
  try {
    const { recipient_id, listing_id, body } = req.body;
    if (!recipient_id || !body) return res.status(400).json({ error: 'recipient_id and body required' });
    const [{ id }] = await db('messages').insert({
      sender_id: req.user.id, recipient_id, listing_id, body
    }).returning('id');
    res.status(201).json({ id });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// PATCH /api/messages/:id/read
router.patch('/:id/read', requireAuth, async (req, res) => {
  try {
    await db('messages').where({ id: req.params.id, recipient_id: req.user.id }).update({ read: true });
    res.json({ message: 'Marked as read' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

export default router;
