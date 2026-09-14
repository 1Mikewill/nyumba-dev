import { Router } from 'express';
import { db } from '../../db.js';
import { notifyUser } from '../../notify.js';
import { computeListSummary, logAdminAction } from './helpers.js';

const router = Router();

// GET /api/admin/service-providers?verified=&search=&limit=&offset= — verification queue.
// Unlike agent licences, providers have no separate submission/document table --
// POST /api/services/market/providers already leaves verified:false with no
// way to ever flip it, so this is a straight boolean toggle, not a status workflow.
router.get('/service-providers', async (req, res) => {
  try {
    const { search, verified, limit = 50, offset = 0 } = req.query;
    let query = db('service_providers as sp').join('users as u', 'sp.user_id', 'u.id');
    if (search) {
      const s = `%${search}%`;
      query = query.where(b => b.whereILike('sp.name', s).orWhereILike('u.email', s).orWhereILike('sp.location', s));
    }
    if (verified === 'true' || verified === 'false') query = query.where('sp.verified', verified === 'true');

    const total = await query.clone().count('sp.id as count').first();
    const rows = await query.clone()
      .orderBy('sp.created_at', 'asc').limit(Math.min(Number(limit) || 50, 100)).offset(Number(offset) || 0)
      .select('sp.*', 'u.email as user_email');
    const summary = await computeListSummary(query, {
      breakdowns: [{ column: 'sp.verified', label: 'verified' }],
      dateColumn: 'sp.created_at',
    });
    res.json({ total: Number(total.count), data: rows, summary });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// PATCH /api/admin/service-providers/:id/verify — body: { verified: boolean }
router.patch('/service-providers/:id/verify', async (req, res) => {
  try {
    const { verified } = req.body;
    if (typeof verified !== 'boolean') return res.status(400).json({ error: 'verified must be a boolean' });
    const provider = await db('service_providers').where({ id: req.params.id }).first();
    if (!provider) return res.status(404).json({ error: 'Service provider not found' });
    await db('service_providers').where({ id: req.params.id }).update({ verified });
    await logAdminAction(db, req.user.id, 'service_provider.verify', 'service_provider', provider.id, { from: provider.verified, to: verified });
    await notifyUser(db, {
      userId: provider.user_id, type: 'service_provider_verify', link: 'provider-dashboard',
      text: verified ? 'You are now a verified provider and visible in the marketplace.' : 'Your provider verification was revoked.',
    });
    res.json({ message: verified ? 'Provider verified' : 'Provider verification revoked' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

export default router;
