import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { reportError } from '../errors.js';

const router = Router();

// GET /api/requests — public feed, no auth (page explicitly labels this "(Public)")
router.get('/', async (req, res) => {
  try {
    const rows = await db('requests').where({ status: 'open' })
      .orderBy('created_at', 'desc').limit(50);
    res.json(rows);
  } catch (err) { reportError(err, { route: 'GET /api/requests', userId: req.user?.id }); res.status(500).json({ error: err.message }); }
});

// POST /api/requests
router.post('/', requireAuth, async (req, res) => {
  try {
    const { req_type, property_type, min_bedrooms, budget_min, budget_max,
            location, features, contact_name, contact_phone, notes } = req.body;
    if (!req_type || !contact_name || !contact_phone) {
      return res.status(400).json({ error: 'req_type, contact_name and contact_phone required' });
    }
    const [{ id }] = await db('requests').insert({
      user_id: req.user.id, req_type, property_type, min_bedrooms,
      budget_min, budget_max, location, features, contact_name, contact_phone, notes,
      status: 'open',
    }).returning('id');
    res.status(201).json({ id, message: 'Request submitted' });
  } catch (err) { reportError(err, { route: 'POST /api/requests', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

export default router;
