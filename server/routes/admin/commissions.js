import { Router } from 'express';
import { db } from '../../db.js';
import { postLedgerTransaction } from '../../ledger.js';
import { notifyUser } from '../../notify.js';
import { computeListSummary, logAdminAction } from './helpers.js';
import { reportError } from '../../errors.js';
import { hideContacts } from '../../mask.js';
import { emitAdminDecision } from './realtime.js';
import { isCompanyAgent } from '../../companyAgents.js';

const router = Router();

// GET /api/admin/commissions?status=pending — commission verification queue.
// Verifying is the only thing that ever moves real money here (an immediate
// ledger credit to the agent, per HOLD_POLICY) -- replacing the old agent
// self-service PATCH /api/crm/commissions/:id/paid, which required nothing
// to actually be checked before an agent marked their own deal paid.
const COMMISSION_STATUSES = ['pending', 'verified', 'rejected'];
// 'tracked' is an independent agent's own record (server/companyAgents.js):
// listable here for oversight, but never verifiable, because OMARI doesn't
// pay that commission.
const LISTABLE_STATUSES = [...COMMISSION_STATUSES, 'tracked'];

router.get('/commissions', async (req, res) => {
  try {
    const status = LISTABLE_STATUSES.includes(req.query.status) ? req.query.status : 'pending';
    const { limit = 50, offset = 0 } = req.query;
    let query = db('commissions as c').join('users as u', 'c.agent_id', 'u.id').where('c.status', status);
    const total = await query.clone().count('c.id as count').first();
    const rows = await query.clone()
      .orderBy('c.created_at', 'asc').limit(Math.min(Number(limit) || 50, 100)).offset(Number(offset) || 0)
      .select('c.*', 'u.name as agent_name', 'u.email as agent_email', 'u.phone as agent_phone', 'u.role as agent_role');
    // Whether this is an Agora Prasis Group agent OMARI pays commission to.
    for (const r of rows) r.company_agent = isCompanyAgent({ role: r.agent_role, email: r.agent_email });
    const summary = await computeListSummary(db('commissions'), {
      breakdowns: [{ column: 'status', label: 'status' }],
      revenue: { column: 'commission_amount', apply: q => q.where('status', 'verified') },
      dateColumn: 'created_at',
    });
    res.json({ total: Number(total.count), data: hideContacts(req.user, rows), summary });
  } catch (err) { reportError(err, { route: 'GET /api/admin/commissions', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// PATCH /api/admin/commissions/:id/status — verify or reject a self-reported
// commission deal. A verified commission is terminal here: unwinding a
// posted ledger credit needs a real reversal, not a plain status flip (the
// unique(source_table,source_id,type) constraint would otherwise silently
// no-op a later re-verification attempt without ever re-crediting the
// agent), so that path isn't exposed as a simple PATCH like the
// licence/verification queues allow.
router.patch('/commissions/:id/status', async (req, res) => {
  try {
    const { status, rejection_reason } = req.body;
    if (!COMMISSION_STATUSES.includes(status)) {
      return res.status(400).json({ error: `status must be one of: ${COMMISSION_STATUSES.join(', ')}` });
    }
    const commission = await db('commissions').where({ id: req.params.id }).first();
    if (!commission) return res.status(404).json({ error: 'Commission not found' });
    if (commission.status === 'verified') {
      return res.status(409).json({ error: 'A verified commission cannot be changed here' });
    }
    if (commission.status === 'tracked') {
      return res.status(409).json({ error: "This is an independent agent's own record. OMARI doesn't pay that commission." });
    }

    if (status === 'verified') {
      // Only Agora Prasis Group agents are paid commission through OMARI.
      // Checked against the account as it is now, so an agent whose email
      // moved off the company domain since recording the deal isn't paid.
      const agent = await db('users').where({ id: commission.agent_id }).first('id', 'role', 'email');
      if (!isCompanyAgent(agent)) {
        return res.status(409).json({ error: 'Only Agora Prasis Group agents are paid commission through OMARI. Reject this one so the agent knows to collect it from their client.' });
      }
      // sendPush is deferred out of the transaction on purpose -- see the block
      // comment in server/notify.js. Sending it inline asked the pool for a
      // second connection while this one was still held, which deadlocked the
      // whole API under concurrent approvals.
      let sendPush;
      await db.transaction(async trx => {
        await trx('commissions').where({ id: commission.id }).update({
          status: 'verified', paid_date: new Date(), rejection_reason: null, updated_at: new Date(),
        });
        // Counterparty is 'platform', not 'mpesa_suspense' -- unlike a booking
        // or service job, there's no real M-Pesa collection backing this
        // credit (the underlying sale may have closed entirely off-platform).
        // The platform account absorbing the debit is what makes this a real,
        // auditable liability the business owes the agent, not phantom money.
        await postLedgerTransaction(trx, {
          type: 'commission', sourceTable: 'commissions', sourceId: commission.id,
          amount: commission.commission_amount, commissionRate: commission.commission_rate,
          entries: [
            { ownerType: 'platform', ownerId: null, direction: 'debit', amount: commission.commission_amount },
            { ownerType: 'user', ownerId: commission.agent_id, direction: 'credit', amount: commission.commission_amount },
          ],
        });
        await logAdminAction(trx, req.user.id, 'commission.verify', 'commission', commission.id, { amount: commission.commission_amount });
        sendPush = await notifyUser(trx, {
          userId: commission.agent_id, type: 'commission_status', link: 'agent-dashboard',
          text: `Your ${commission.deal_type} commission was verified and credited to your balance.`,
        });
      });
      await sendPush?.();
      if (commission.status !== 'verified') {
        emitAdminDecision(commission.agent_id, 'commission', commission.id, 'verified');
      }
      return res.json({ message: "Commission verified and credited to the agent's balance" });
    }

    // 'pending' or 'rejected' -- neither ever touches the ledger.
    await db('commissions').where({ id: commission.id }).update({
      status, rejection_reason: status === 'rejected' ? (rejection_reason || null) : null, updated_at: new Date(),
    });
    await logAdminAction(db, req.user.id, 'commission.status', 'commission', commission.id, { from: commission.status, to: status, rejection_reason: rejection_reason || null });
    if (status === 'rejected') {
      await notifyUser(db, {
        userId: commission.agent_id, type: 'commission_status', link: 'agent-dashboard',
        text: `Your ${commission.deal_type} commission submission was rejected — check it for details.`,
      });
    }
    if (commission.status !== status) emitAdminDecision(commission.agent_id, 'commission', commission.id, status);
    res.json({ message: `Commission marked ${status}` });
  } catch (err) { reportError(err, { route: 'PATCH /api/admin/commissions/:id/status', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

export default router;
