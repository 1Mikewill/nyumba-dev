import { Router } from 'express';
import { db } from '../../db.js';
import { reverseLedgerTransaction } from '../../ledger.js';
import { notifyUser } from '../../notify.js';
import { initiateB2C } from '../../mpesaB2C.js';
import { computeListSummary, logAdminAction } from './helpers.js';

const router = Router();

// GET /api/admin/payouts?status=pending_approval — same list/paginate idiom
// as the other oversight lists in this file (see /mpesa-transactions-style
// routes above).
router.get('/payouts', async (req, res) => {
  try {
    const { status, limit = 50, offset = 0 } = req.query;
    let query = db('payout_requests as p').join('users as u', 'p.requested_by', 'u.id');
    if (status) query = query.where('p.status', status);
    const total = await query.clone().count('p.id as count').first();
    const rows = await query.clone()
      .orderBy('p.created_at', 'desc').limit(Math.min(Number(limit) || 50, 100)).offset(Number(offset) || 0)
      .select('p.*', 'u.name as requester_name', 'u.email as requester_email');
    const summary = await computeListSummary(query, {
      breakdowns: [{ column: 'p.status', label: 'status' }],
      revenue: { column: 'p.amount', apply: q => q.where('p.status', 'completed') },
      dateColumn: 'p.created_at',
    });
    res.json({ total: Number(total.count), data: rows, summary });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// PATCH /api/admin/payouts/:id/approve — fires the real B2C request. The
// ledger debit already happened at request time (see POST /api/payouts), so
// this only ever moves money that's already reserved -- approval can never
// itself create a double-spend.
router.patch('/payouts/:id/approve', async (req, res) => {
  try {
    const payout = await db('payout_requests').where({ id: req.params.id }).first();
    if (!payout) return res.status(404).json({ error: 'Payout request not found' });
    if (payout.status !== 'pending_approval') return res.status(409).json({ error: `Cannot approve a payout in status '${payout.status}'` });

    await db('payout_requests').where({ id: payout.id }).update({ status: 'processing', approved_by: req.user.id, approved_at: new Date() });
    try {
      const result = await initiateB2C({ amount: payout.amount, phone: payout.destination_phone, remarks: 'OMARI payout', occasionRef: `PAYOUT-${payout.id}` });
      await db('payout_requests').where({ id: payout.id }).update({
        mpesa_conversation_id: result.ConversationID, mpesa_originator_conversation_id: result.OriginatorConversationID,
      });
    } catch (err) {
      await reverseLedgerTransaction(db, payout.ledger_transaction_id, { createdBy: req.user.id, notes: 'B2C initiation failed after approval' });
      await db('payout_requests').where({ id: payout.id }).update({ status: 'failed', failure_reason: err.message });
      await logAdminAction(db, req.user.id, 'payout.approve_failed', 'payout_request', payout.id, { error: err.message });
      await notifyUser(db, {
        userId: payout.requested_by, type: 'payout_status', link: 'my-dashboard',
        text: `Your KES ${Number(payout.amount).toLocaleString()} payout failed to send and the funds were released back to your balance.`,
      });
      return res.status(502).json({ error: 'Approved, but B2C initiation failed -- funds released back to the requester', details: err.message });
    }
    await logAdminAction(db, req.user.id, 'payout.approve', 'payout_request', payout.id, { amount: payout.amount });
    await notifyUser(db, {
      userId: payout.requested_by, type: 'payout_status', link: 'my-dashboard',
      text: `Your KES ${Number(payout.amount).toLocaleString()} payout was approved and is on its way.`,
    });
    res.json({ message: 'Payout approved and initiated' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// PATCH /api/admin/payouts/:id/reject — releases the reserved funds back to
// the requester's available balance via a ledger reversal, same as a failed
// B2C attempt would.
router.patch('/payouts/:id/reject', async (req, res) => {
  try {
    const payout = await db('payout_requests').where({ id: req.params.id }).first();
    if (!payout) return res.status(404).json({ error: 'Payout request not found' });
    if (payout.status !== 'pending_approval') return res.status(409).json({ error: `Cannot reject a payout in status '${payout.status}'` });

    const reason = req.body?.reason || 'Rejected by admin';
    await db('payout_requests').where({ id: payout.id }).update({ status: 'rejected', failure_reason: reason });
    await reverseLedgerTransaction(db, payout.ledger_transaction_id, { createdBy: req.user.id, notes: reason });
    await logAdminAction(db, req.user.id, 'payout.reject', 'payout_request', payout.id, { reason });
    await notifyUser(db, {
      userId: payout.requested_by, type: 'payout_status', link: 'my-dashboard',
      text: `Your KES ${Number(payout.amount).toLocaleString()} payout was rejected and the funds were released back to your balance.`,
    });
    res.json({ message: 'Payout rejected and funds released' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

export default router;
