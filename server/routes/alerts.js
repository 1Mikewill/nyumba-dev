import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

router.get('/', requireAuth, async (req, res) => {
  try {
    const rows = await db('alerts').where({ user_id: req.user.id, active: true });
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/', requireAuth, async (req, res) => {
  try {
    const { name, transaction_type, property_type, min_price, max_price, min_bedrooms, location, notify_via } = req.body;
    if (!name || !transaction_type) return res.status(400).json({ error: 'name and transaction_type required' });
    const [{ id }] = await db('alerts').insert({
      user_id: req.user.id, name, transaction_type, property_type,
      min_price, max_price, min_bedrooms, location,
      notify_via: JSON.stringify(notify_via || ['email']), active: true,
    }).returning('id');
    res.status(201).json({ id, name, message: 'Alert created' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.delete('/:id', requireAuth, async (req, res) => {
  try {
    await db('alerts').where({ id: req.params.id, user_id: req.user.id }).update({ active: false });
    res.json({ message: 'Alert deleted' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.patch('/:id/pause', requireAuth, async (req, res) => {
  try {
    const alert = await db('alerts').where({ id: req.params.id, user_id: req.user.id, active: true }).first();
    if (!alert) return res.status(404).json({ error: 'Alert not found' });
    const paused = !alert.paused;
    await db('alerts').where({ id: req.params.id, user_id: req.user.id }).update({ paused });
    res.json({ id: alert.id, paused, message: paused ? 'Alert paused' : 'Alert resumed' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

export default router;
