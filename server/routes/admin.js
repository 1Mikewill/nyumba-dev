import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

const router = Router();

router.use(requireAuth, requireRole('admin'));

const VALID_STATUSES = ['pending', 'live', 'rejected'];

// GET /api/admin/listings?status=pending — moderation queue
router.get('/listings', async (req, res) => {
  try {
    const status = VALID_STATUSES.includes(req.query.status) ? req.query.status : 'pending';
    const rows = await db('listings as l')
      .join('users as u', 'l.agent_id', 'u.id')
      .where('l.status', status)
      .orderBy('l.created_at', 'asc')
      .select('l.*', 'u.name as agent_name', 'u.email as agent_email', 'u.phone as agent_phone');
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// PATCH /api/admin/listings/:id/status — approve or reject
router.patch('/listings/:id/status', async (req, res) => {
  try {
    const { status } = req.body;
    if (!VALID_STATUSES.includes(status)) {
      return res.status(400).json({ error: `status must be one of: ${VALID_STATUSES.join(', ')}` });
    }
    const listing = await db('listings').where({ id: req.params.id }).first();
    if (!listing) return res.status(404).json({ error: 'Listing not found' });
    await db('listings').where({ id: req.params.id }).update({ status, updated_at: new Date() });
    res.json({ message: `Listing marked ${status}` });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

export default router;
