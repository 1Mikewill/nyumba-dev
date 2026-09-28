import { Router } from 'express';
import { db } from '../../db.js';
import { computeListSummary } from './helpers.js';
import { reportError } from '../../errors.js';

const router = Router();

// GET /api/admin/audit-log?admin_id=&action=&target_type=&limit=&offset= —
// read-only, same as the bookings/M-Pesa oversight above. No mutation route
// exists for this table, by design -- an editable audit log isn't one.
router.get('/audit-log', async (req, res) => {
  try {
    const { admin_id, action, target_type, limit = 50, offset = 0 } = req.query;
    let query = db('admin_audit_log as a').leftJoin('users as u', 'a.admin_id', 'u.id');
    if (admin_id) query = query.where('a.admin_id', admin_id);
    if (action) query = query.where('a.action', action);
    if (target_type) query = query.where('a.target_type', target_type);
    const total = await query.clone().count('a.id as count').first();
    const rows = await query.clone()
      .orderBy('a.created_at', 'desc').limit(Math.min(Number(limit) || 50, 100)).offset(Number(offset) || 0)
      .select('a.*', 'u.name as admin_name', 'u.email as admin_email');
    const summary = await computeListSummary(query, {
      breakdowns: [{ column: 'a.action', label: 'action' }], dateColumn: 'a.created_at',
    });
    res.json({ total: Number(total.count), data: rows, summary });
  } catch (err) { reportError(err, { route: 'GET /api/admin/audit-log', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

export default router;
