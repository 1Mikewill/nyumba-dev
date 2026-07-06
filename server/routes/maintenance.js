import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

router.get('/', requireAuth, async (req, res) => {
  try {
    const rows = await db('maintenance')
      .where({ landlord_id: req.user.id })
      .orWhere({ tenant_id: req.user.id })
      .orderBy('created_at', 'desc');
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/', requireAuth, async (req, res) => {
  try {
    const { listing_id, landlord_id, title, description, priority } = req.body;
    if (!title) return res.status(400).json({ error: 'title required' });
    const [{ id }] = await db('maintenance').insert({
      listing_id, tenant_id: req.user.id, landlord_id,
      title, description, priority: priority || 'medium', status: 'new',
    }).returning('id');
    res.status(201).json({ id, message: 'Maintenance request logged' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.patch('/:id', requireAuth, async (req, res) => {
  try {
    const { status, assigned_to, cost } = req.body;
    await db('maintenance').where({ id: req.params.id }).update({ status, assigned_to, cost });
    res.json({ message: 'Updated' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

export default router;
