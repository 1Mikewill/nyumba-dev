import { Router } from 'express';
import { db } from '../../db.js';
import { notifyUser } from '../../notify.js';
import { computeListSummary, logAdminAction } from './helpers.js';
import { reportError } from '../../errors.js';
import { emitAdminDecision } from './realtime.js';

const router = Router();

const LICENCE_STATUSES = ['pending', 'verified', 'rejected', 'expired'];

// GET /api/admin/agent-licences?status=pending — EARB verification queue
router.get('/agent-licences', async (req, res) => {
  try {
    const status = LICENCE_STATUSES.includes(req.query.status) ? req.query.status : 'pending';
    const { limit = 50, offset = 0 } = req.query;
    let query = db('agent_licences as al')
      .join('agents as a', 'al.agent_id', 'a.id')
      .join('users as u', 'a.user_id', 'u.id')
      .where('al.status', status);
    const total = await query.clone().count('al.id as count').first();
    const rows = await query.clone()
      .orderBy('al.created_at', 'asc').limit(Math.min(Number(limit) || 50, 100)).offset(Number(offset) || 0)
      .select('al.*', 'a.agency_name', 'u.name as agent_name', 'u.email as agent_email', 'u.phone as agent_phone');
    const summary = await computeListSummary(db('agent_licences'), {
      breakdowns: [{ column: 'status', label: 'status' }], dateColumn: 'created_at',
    });
    res.json({ total: Number(total.count), data: rows, summary });
  } catch (err) { reportError(err, { route: 'GET /api/admin/agent-licences', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// PATCH /api/admin/agent-licences/:id/earb-check — records that an admin has
// actually looked this agent up on EARB's own public directory
// (members.estateagentsboard.or.ke). Separate from approve/reject: checking
// the register and deciding the outcome are two different actions, and this
// one has no side effect on agents.verified by itself.
router.patch('/agent-licences/:id/earb-check', async (req, res) => {
  try {
    const licence = await db('agent_licences').where({ id: req.params.id }).first();
    if (!licence) return res.status(404).json({ error: 'Licence not found' });
    const checkedAt = new Date();
    await db('agent_licences').where({ id: req.params.id }).update({ earb_checked_at: checkedAt });
    await logAdminAction(db, req.user.id, 'agent_licence.earb_check', 'agent_licence', licence.id, { earb_number: licence.earb_number });
    res.json({ message: 'Marked as checked against the EARB directory', earb_checked_at: checkedAt });
  } catch (err) { reportError(err, { route: 'PATCH /api/admin/agent-licences/:id/earb-check', userId: req.user.id }); res.status(500).json({ error: err.message }); }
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
    // The whole point of earb_checked_at is that approval means someone
    // actually looked the agent up on EARB's real directory, not just that a
    // plausible-looking number was typed in -- enforced here, not only
    // hinted at in the UI, so a direct API call can't skip it either.
    if (status === 'verified' && !licence.earb_checked_at) {
      return res.status(409).json({ error: 'Check the EARB directory before approving this licence' });
    }

    // agents.verified must move in lockstep with agent_licences.status -- a crash
    // between the two writes would otherwise leave them inconsistent, so both
    // updates happen inside one transaction rather than as two separate awaits.
    // sendPush is deferred out of the transaction on purpose -- see the block
    // comment in server/notify.js. Sending it inline asked the pool for a
    // second connection while this one was still held, which deadlocked the
    // whole API under concurrent approvals.
    let sendPush;
    let agentUserId;
    await db.transaction(async trx => {
      await trx('agent_licences').where({ id: req.params.id }).update({
        status,
        rejection_reason: status === 'rejected' ? (rejection_reason || null) : null,
        updated_at: new Date(),
      });
      await trx('agents').where({ id: licence.agent_id }).update({ verified: status === 'verified' });
      await logAdminAction(trx, req.user.id, 'agent_licence.status', 'agent_licence', licence.id, { from: licence.status, to: status, rejection_reason: rejection_reason || null });
      const agent = await trx('agents').where({ id: licence.agent_id }).first();
      agentUserId = agent?.user_id;
      sendPush = await notifyUser(trx, {
        userId: agentUserId, type: 'agent_licence_status', link: 'agent-dashboard',
        text: `Your EARB licence submission was marked ${status}${status === 'rejected' ? ' — check it for details' : ''}.`,
      });
    });
    await sendPush?.();
    if (licence.status !== status) emitAdminDecision(agentUserId, 'agent_licence', licence.id, status);
    res.json({ message: `Licence marked ${status}` });
  } catch (err) { reportError(err, { route: 'PATCH /api/admin/agent-licences/:id/status', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

export default router;
