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

const LICENCE_STATUSES = ['pending', 'verified', 'rejected', 'expired'];

// GET /api/admin/agent-licences?status=pending — EARB verification queue
router.get('/agent-licences', async (req, res) => {
  try {
    const status = LICENCE_STATUSES.includes(req.query.status) ? req.query.status : 'pending';
    const rows = await db('agent_licences as al')
      .join('agents as a', 'al.agent_id', 'a.id')
      .join('users as u', 'a.user_id', 'u.id')
      .where('al.status', status)
      .orderBy('al.created_at', 'asc')
      .select('al.*', 'a.agency_name', 'u.name as agent_name', 'u.email as agent_email', 'u.phone as agent_phone');
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// PATCH /api/admin/agent-licences/:id/status — approve or reject an EARB submission
router.patch('/agent-licences/:id/status', async (req, res) => {
  try {
    const { status, rejection_reason } = req.body;
    if (!LICENCE_STATUSES.includes(status)) {
      return res.status(400).json({ error: `status must be one of: ${LICENCE_STATUSES.join(', ')}` });
    }
    const licence = await db('agent_licences').where({ id: req.params.id }).first();
    if (!licence) return res.status(404).json({ error: 'Licence not found' });

    // agents.verified must move in lockstep with agent_licences.status -- a crash
    // between the two writes would otherwise leave them inconsistent, so both
    // updates happen inside one transaction rather than as two separate awaits.
    await db.transaction(async trx => {
      await trx('agent_licences').where({ id: req.params.id }).update({
        status,
        rejection_reason: status === 'rejected' ? (rejection_reason || null) : null,
        updated_at: new Date(),
      });
      await trx('agents').where({ id: licence.agent_id }).update({ verified: status === 'verified' });
    });
    res.json({ message: `Licence marked ${status}` });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

export default router;
