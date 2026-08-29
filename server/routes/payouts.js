import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { postLedgerTransaction, reverseLedgerTransaction, getOrCreateAccount } from '../ledger.js';
import { initiateB2C } from '../mpesaB2C.js';
import { normalizeKenyanPhone } from '../phone.js';

const router = Router();

// The entire payout path ships behind this flag -- Safaricom B2C needs a
// real approved Initiator credential + certificate this repo doesn't have
// yet, so mocked-axios unit tests can prove this app's own logic but not the
// real integration. A manual sandbox/pilot run with real credentials gates
// flipping this, not green tests alone.
const PAYOUTS_ENABLED = process.env.PAYOUTS_ENABLED === 'true';
const APPROVAL_THRESHOLD = Number(process.env.LEDGER_PAYOUT_APPROVAL_THRESHOLD_KES || 10000);

function reference(prefix) {
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
}

// GET /api/payouts/balance — the caller's own ledger balance. Always
// readable regardless of PAYOUTS_ENABLED -- it's harmless, and a landlord/
// agent/provider should be able to see what they've earned even before
// withdrawals go live.
router.get('/balance', requireAuth, async (req, res) => {
  try {
    const account = await db('ledger_accounts').where({ owner_type: 'user', owner_id: req.user.id }).first();
    res.json({
      available: account ? Number(account.available_balance) : 0,
      pending: account ? Number(account.pending_balance) : 0,
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// POST /api/payouts — request a withdrawal of the caller's own available
// balance. Debit-first design: funds are reserved (row-locked, atomically)
// before Safaricom is ever called, closing the double-spend window a
// "call Safaricom first" design would leave open. destination_phone is
// always the caller's own verified phone on file -- never accepted from the
// request body, so a compromised session can't redirect a payout elsewhere.
router.post('/', requireAuth, async (req, res) => {
  try {
    if (!PAYOUTS_ENABLED) return res.status(503).json({ error: 'Payouts are not yet enabled' });
    const amount = Number(req.body.amount);
    if (!Number.isFinite(amount) || amount <= 0) return res.status(400).json({ error: 'amount must be a positive number' });

    const user = await db('users').where({ id: req.user.id }).first();
    if (!user?.phone) return res.status(400).json({ error: 'No verified phone on file' });
    const destinationPhone = normalizeKenyanPhone(user.phone);
    const requiresApproval = amount >= APPROVAL_THRESHOLD;

    let payoutId, transactionId;
    await db.transaction(async trx => {
      const account = await getOrCreateAccount(trx, 'user', req.user.id);
      if (Number(account.available_balance) < amount) {
        const err = new Error('Insufficient available balance');
        err.status = 400;
        throw err;
      }

      const [{ id }] = await trx('payout_requests').insert({
        reference: reference('PO'), account_id: account.id, requested_by: req.user.id, amount,
        destination_phone: destinationPhone, status: requiresApproval ? 'pending_approval' : 'processing',
        requires_approval: requiresApproval,
      }).returning('id');
      payoutId = id;

      const posted = await postLedgerTransaction(trx, {
        type: 'payout', sourceTable: 'payout_requests', sourceId: payoutId, amount,
        entries: [
          { ownerType: 'user', ownerId: req.user.id, direction: 'debit', amount },
          { ownerType: 'mpesa_suspense', ownerId: null, direction: 'credit', amount },
        ],
      });
      transactionId = posted.transactionId;
      await trx('payout_requests').where({ id: payoutId }).update({ ledger_transaction_id: transactionId });
    });

    if (!requiresApproval) {
      try {
        const result = await initiateB2C({ amount, phone: destinationPhone, remarks: 'OMARI payout', occasionRef: `PAYOUT-${payoutId}` });
        await db('payout_requests').where({ id: payoutId }).update({
          mpesa_conversation_id: result.ConversationID, mpesa_originator_conversation_id: result.OriginatorConversationID,
        });
      } catch (err) {
        await reverseLedgerTransaction(db, transactionId, { notes: 'B2C initiation failed synchronously' });
        await db('payout_requests').where({ id: payoutId }).update({ status: 'failed', failure_reason: err.message });
        return res.status(502).json({ error: 'Failed to initiate payout', details: err.message });
      }
    }

    res.status(201).json({ id: payoutId, status: requiresApproval ? 'pending_approval' : 'processing' });
  } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});

// POST /api/payouts/b2c/result — Safaricom's async B2C outcome. Unauthenticated
// by necessity (Safaricom can't authenticate as a specific OMARI user), same
// as mpesa.js's /callback. The only available mitigation against a forged
// call: only ever act on a payout that (a) exists and (b) is still
// 'processing' -- mirrors mpesa.js's own forgery-resistance guard exactly.
router.post('/b2c/result', async (req, res) => {
  try {
    const result = req.body?.Result;
    if (!result) return res.status(400).json({ error: 'Invalid result payload' });

    const payout = await db('payout_requests').where({ mpesa_originator_conversation_id: result.OriginatorConversationID }).first();
    if (!payout || payout.status !== 'processing') {
      return res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
    }

    if (result.ResultCode === 0) {
      const params = result.ResultParameters?.ResultParameter || [];
      const get = name => params.find(p => p.Key === name)?.Value;
      await db('payout_requests').where({ id: payout.id }).update({
        status: 'completed', mpesa_transaction_id: get('TransactionReceipt') || null,
        raw_result_callback: JSON.stringify(result), completed_at: new Date(),
      });
    } else {
      await db('payout_requests').where({ id: payout.id }).update({
        status: 'failed', failure_reason: result.ResultDesc, raw_result_callback: JSON.stringify(result),
      });
      await reverseLedgerTransaction(db, payout.ledger_transaction_id, { notes: `B2C failed: ${result.ResultDesc}` });
    }

    res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
  } catch (err) {
    res.status(500).json({ ResultCode: 1, ResultDesc: err.message });
  }
});

// POST /api/payouts/b2c/timeout — Safaricom's queue timeout callback, fired
// when a B2C request never resolves within Safaricom's own SLA.
router.post('/b2c/timeout', async (req, res) => {
  try {
    const result = req.body?.Result;
    const payout = result?.OriginatorConversationID
      ? await db('payout_requests').where({ mpesa_originator_conversation_id: result.OriginatorConversationID }).first()
      : null;
    if (payout && payout.status === 'processing') {
      await db('payout_requests').where({ id: payout.id }).update({ status: 'failed', failure_reason: 'Safaricom queue timeout' });
      await reverseLedgerTransaction(db, payout.ledger_transaction_id, { notes: 'B2C queue timeout' });
    }
    res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
  } catch (err) {
    res.status(500).json({ ResultCode: 1, ResultDesc: err.message });
  }
});

export default router;
