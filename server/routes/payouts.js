import { payoutCallbackAllowed } from '../payoutCallback.js';
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { db } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { postLedgerTransaction, reverseLedgerTransaction, getOrCreateAccount } from '../ledger.js';
import { initiateB2C } from '../mpesaB2C.js';
import { normalizeKenyanPhone } from '../phone.js';
import { reportError } from '../errors.js';
import { notifyUser } from '../notify.js';
import { sendMail } from '../mailer.js';
import {
  parsePayoutMethod, getPayoutMethod, destinationFor, sameDestination, describeDestination,
  inPayoutDetailsHold, b2bPayoutsEnabled, sendPayout, PAYOUT_DETAILS_HOLD_HOURS,
} from '../payoutMethods.js';

const router = Router();

// The entire payout path ships behind this flag -- Safaricom B2C needs a
// real approved Initiator credential + certificate this repo doesn't have
// yet, so mocked-axios unit tests can prove this app's own logic but not the
// real integration. A manual sandbox/pilot run with real credentials gates
// flipping this, not green tests alone.
const PAYOUTS_ENABLED = process.env.PAYOUTS_ENABLED === 'true';
const APPROVAL_THRESHOLD = Number(process.env.LEDGER_PAYOUT_APPROVAL_THRESHOLD_KES || 10000);

// Guest refunds get their own flag rather than riding on PAYOUTS_ENABLED.
// They are a brand-new *direction* for money to leave the platform (to a
// guest who may have transacted exactly once, rather than to an agent with an
// earnings history), so they need their own sandbox-proven rollout and their
// own kill switch -- turning refunds off must not also strand every agent's
// withdrawals, and vice versa.
const REFUNDS_ENABLED = process.env.REFUNDS_ENABLED === 'true';

function reference(prefix) {
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
}

function fail(status, message) {
  return Object.assign(new Error(message), { status });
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
  } catch (err) { reportError(err, { route: 'GET /api/payouts/balance', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// GET /api/payouts/method — where the caller's withdrawals go: their saved
// payout details, or (with none saved) the phone on their account. Always
// readable, like the balance. hold_until is when withdrawals stop waiting for
// an admin after a change.
router.get('/method', requireAuth, async (req, res) => {
  try {
    const user = await db('users').where({ id: req.user.id }).first('id', 'phone', 'provider');
    const method = await getPayoutMethod(db, req.user.id);
    const destination = destinationFor(user, method);
    const held = inPayoutDetailsHold(method);
    res.json({
      saved: !!method,
      method: method?.method || (destination ? 'mpesa' : null),
      phone: destination?.phone || null,
      business_number: destination?.business_number || null,
      account_number: destination?.account_number || null,
      account_name: method?.account_name || null,
      description: describeDestination(destination),
      hold_until: held ? new Date(new Date(method.changed_at).getTime() + PAYOUT_DETAILS_HOLD_HOURS * 3600 * 1000).toISOString() : null,
      needs_password: user?.provider !== 'google',
      b2b_enabled: b2bPayoutsEnabled(),
    });
  } catch (err) { reportError(err, { route: 'GET /api/payouts/method', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// PUT /api/payouts/method — save where withdrawals go.
// { method: 'mpesa'|'paybill'|'till', phone?, business_number?,
//   account_number?, account_name?, password }. See server/payoutMethods.js
// for why this needs the password and what a change sets off.
router.put('/method', requireAuth, async (req, res) => {
  try {
    const parsed = parsePayoutMethod(req.body || {});
    const user = await db('users').where({ id: req.user.id }).first();
    if (!user) return res.status(404).json({ error: 'Account not found' });
    if (user.provider !== 'google') {
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      if (!password || !(await bcrypt.compare(password, user.password_hash))) {
        return res.status(403).json({ error: 'Enter your account password to change where payouts go.' });
      }
    }

    const previous = await getPayoutMethod(db, user.id);
    const before = destinationFor(user, previous);
    const after = destinationFor(user, parsed);
    const changed = !sameDestination(before, after);
    const now = new Date();
    const row = { ...parsed, updated_at: now };
    if (changed) row.changed_at = now;
    await db('payout_methods')
      .insert({ user_id: user.id, ...row, changed_at: changed ? now : (previous?.changed_at || null) })
      .onConflict('user_id').merge(row);

    if (changed) {
      const text = `Your payout details changed to ${describeDestination(after)}. For the next ${PAYOUT_DETAILS_HOLD_HOURS} hours, withdrawals wait for OMARI to check them. If you didn't make this change, contact OMARI now.`;
      await notifyUser(db, { userId: user.id, type: 'payout_details_changed', link: 'my-dashboard', text });
      // Never allowed to fail the save: the change is already stored.
      sendMail({
        to: user.email,
        subject: 'Your OMARI payout details changed',
        text: `Hi ${user.name || ''},\n\n${text}\n\nOMARI`,
      }).catch(err => reportError(err, { route: 'PUT /api/payouts/method email', userId: user.id }));
    }

    const saved = await getPayoutMethod(db, user.id);
    res.json({
      saved: true, changed, method: saved.method,
      description: describeDestination(after),
      hold_until: inPayoutDetailsHold(saved)
        ? new Date(new Date(saved.changed_at).getTime() + PAYOUT_DETAILS_HOLD_HOURS * 3600 * 1000).toISOString()
        : null,
    });
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    reportError(err, { route: 'PUT /api/payouts/method', userId: req.user.id });
    res.status(500).json({ error: err.message });
  }
});

// POST /api/payouts — request a withdrawal of the caller's own available
// balance. Debit-first design: funds are reserved (row-locked, atomically)
// before Safaricom is ever called, closing the double-spend window a
// "call Safaricom first" design would leave open. The destination is never
// accepted from the request body, so a compromised session can't redirect a
// payout elsewhere: it is the caller's saved payout details (changing those
// needs their password and holds withdrawals for an admin, see
// server/payoutMethods.js), or with none saved, the verified phone on file.
router.post('/', requireAuth, async (req, res) => {
  try {
    if (!PAYOUTS_ENABLED) return res.status(503).json({ error: 'Payouts are not yet enabled' });
    const amount = Number(req.body.amount);
    if (!Number.isFinite(amount) || amount <= 0) return res.status(400).json({ error: 'amount must be a positive number' });
    // M-Pesa only moves whole shillings, and the senders round up: a
    // fractional request would send more than was reserved.
    if (!Number.isInteger(amount)) return res.status(400).json({ error: 'Withdraw a whole number of shillings' });

    const user = await db('users').where({ id: req.user.id }).first();
    const method = await getPayoutMethod(db, req.user.id);
    const destination = destinationFor(user, method);
    if (!destination) return res.status(400).json({ error: 'No verified phone on file' });
    if (destination.type !== 'mpesa' && !b2bPayoutsEnabled()) {
      return res.status(503).json({ error: 'Payouts to a Paybill or Till are not switched on yet. Choose an M-Pesa number in your payout details, or try again later.' });
    }
    const destinationPhone = destination.phone;
    const held = inPayoutDetailsHold(method);
    const requiresApproval = amount >= APPROVAL_THRESHOLD || held;
    const holdReason = held ? 'new_payout_details' : (amount >= APPROVAL_THRESHOLD ? 'amount' : null);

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
        destination_phone: destinationPhone,
        destination_type: destination.type,
        destination_business_number: destination.business_number,
        destination_account_number: destination.account_number,
        status: requiresApproval ? 'pending_approval' : 'processing',
        requires_approval: requiresApproval, hold_reason: holdReason,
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
        const payout = await db('payout_requests').where({ id: payoutId }).first();
        const result = await sendPayout(payout, { remarks: 'OMARI payout', occasionRef: `PAYOUT-${payoutId}` });
        await db('payout_requests').where({ id: payoutId }).update({
          mpesa_conversation_id: result.ConversationID, mpesa_originator_conversation_id: result.OriginatorConversationID,
        });
      } catch (err) {
        await reverseLedgerTransaction(db, transactionId, { notes: 'B2C initiation failed synchronously' });
        await db('payout_requests').where({ id: payoutId }).update({ status: 'failed', failure_reason: err.message });
        return res.status(502).json({ error: 'Failed to initiate payout', details: err.message });
      }
    }

    res.status(201).json({
      id: payoutId, status: requiresApproval ? 'pending_approval' : 'processing',
      hold_reason: holdReason, destination: describeDestination(destination),
    });
  } catch (err) { reportError(err, { route: 'POST /api/payouts', userId: req.user.id }); res.status(err.status || 500).json({ error: err.message }); }
});

// GET /api/payouts/refunds — the caller's own refund requests, so a guest can
// see where their money is without asking support. Readable regardless of the
// flag; it only ever reports rows that already exist.
router.get('/refunds', requireAuth, async (req, res) => {
  try {
    const rows = await db('payout_requests as p')
      .leftJoin('bookings as b', 'p.booking_id', 'b.id')
      .where({ 'p.kind': 'refund', 'p.requested_by': req.user.id })
      .orderBy('p.created_at', 'desc')
      .select('p.id', 'p.reference', 'p.amount', 'p.status', 'p.requires_approval',
        'p.failure_reason', 'p.completed_at', 'p.created_at',
        'p.booking_id', 'b.reference as booking_reference');
    res.json(rows);
  } catch (err) { reportError(err, { route: 'GET /api/payouts/refunds', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// POST /api/payouts/refunds — request the M-Pesa refund owed on a cancelled,
// already-paid booking. { booking_id }.
//
// Why this exists: PATCH /api/bookings/:id/cancel reverses the booking's
// ledger transaction, which stops the agent being credited for a booking that
// never happened -- but it does NOT send the guest their money back. Worse,
// after the reversal every account is square again (mpesa_suspense goes from
// -gross back to 0) while the cash is still sitting at Safaricom, so the
// ledger understates both the platform's real cash and what it owes the
// guest. This route is what closes that.
//
// Deliberately an explicit request rather than firing automatically inside the
// cancel handler: this is the first time money has ever moved in this
// direction, and a cancellation silently pushing real cash out is not a
// property to hand a brand-new, never-sandbox-tested code path.
//
// Security properties inherited from POST / above, deliberately, not by
// accident:
//   - destination_phone is the *booking owner's* own verified users.phone,
//     read server-side. Never req.body -- a compromised session cannot
//     redirect a refund to an attacker's handset.
//   - the amount is re-derived from the reversed booking_payment transaction's
//     own recorded amount. Never req.body, same rule as booking totals.
//   - funds are reserved in the ledger before Safaricom is ever called.
//   - the same LEDGER_PAYOUT_APPROVAL_THRESHOLD_KES gate applies. A refund
//     goes to someone who may have transacted exactly once, so it earns at
//     least as much scrutiny as an agent withdrawal, not less.
router.post('/refunds', requireAuth, async (req, res) => {
  try {
    if (!REFUNDS_ENABLED) return res.status(503).json({ error: 'Refunds are not yet enabled' });
    const bookingId = Number(req.body?.booking_id);
    if (!Number.isInteger(bookingId) || bookingId <= 0) {
      return res.status(400).json({ error: 'booking_id must be a positive integer' });
    }

    const user = await db('users').where({ id: req.user.id }).first();
    if (!user?.phone) return res.status(400).json({ error: 'No verified phone on file' });
    const destinationPhone = normalizeKenyanPhone(user.phone);

    let refundId, transactionId, amount, requiresApproval;
    await db.transaction(async trx => {
      // Locked for the whole decision, exactly as the cancel handler does, so
      // two concurrent refund requests for one booking can't both pass the
      // "no refund in flight" check below and issue two B2C payments.
      const booking = await trx('bookings').where({ id: bookingId, user_id: req.user.id }).forUpdate().first();
      if (!booking) throw fail(404, 'Booking not found');
      if (booking.status !== 'cancelled') throw fail(409, 'Only a cancelled booking can be refunded');
      if (booking.payment_status !== 'paid') throw fail(409, 'This booking was never paid');

      // The reversal is the proof a refund is genuinely owed, and its recorded
      // amount is the only trustworthy figure for how much.
      const original = await trx('ledger_transactions')
        .where({ source_table: 'bookings', source_id: booking.id, type: 'booking_payment' }).first();
      if (!original) throw fail(409, 'This booking has no payment ledger transaction to refund');
      if (original.status !== 'reversed') throw fail(409, 'This booking payment has not been reversed');
      amount = Number(original.amount);
      // A stay booked with a deposit may also have had its balance paid in
      // the app, posted under its own source (server/routes/mpesa.js). The
      // cancel handler reverses it too, and the guest is owed both.
      const balancePayment = await trx('ledger_transactions')
        .where({ source_table: 'booking_balances', source_id: booking.id, type: 'booking_balance' }).first();
      if (balancePayment) {
        if (balancePayment.status !== 'reversed') throw fail(409, 'This booking\'s balance payment has not been reversed');
        amount = +(amount + Number(balancePayment.amount)).toFixed(2);
      }
      if (!(amount > 0)) throw fail(409, 'Nothing to refund on this booking');

      // A failed or rejected attempt may be retried; anything else means a
      // refund is already in flight or already paid.
      const inFlight = await trx('payout_requests')
        .where({ kind: 'refund', booking_id: booking.id })
        .whereNotIn('status', ['failed', 'rejected']).first();
      if (inFlight) throw fail(409, `A refund for this booking is already ${inFlight.status}`);

      requiresApproval = amount >= APPROVAL_THRESHOLD;
      const account = await getOrCreateAccount(trx, 'user', req.user.id);

      const [{ id }] = await trx('payout_requests').insert({
        reference: reference('RF'), kind: 'refund', booking_id: booking.id,
        account_id: account.id, requested_by: req.user.id, amount,
        destination_phone: destinationPhone,
        status: requiresApproval ? 'pending_approval' : 'processing',
        requires_approval: requiresApproval,
      }).returning('id');
      refundId = id;

      // Leg 1 -- the guest's claim. Keyed on the BOOKING, not on this refund
      // request, which makes it post at most once per booking for all time
      // via ledger_transactions' unique(source_table, source_id, type): a
      // retry after a failed send finds it already posted and credits nothing
      // a second time. The type must be 'refund_payable' rather than 'refund'
      // because reverseLedgerTransaction already burned ('bookings', id,
      // 'refund') on the cancellation -- reusing it would silently no-op
      // (postLedgerTransaction returns alreadyPosted) and we would fire a real
      // B2C payment backed by no ledger entry at all.
      await postLedgerTransaction(trx, {
        type: 'refund_payable', sourceTable: 'bookings', sourceId: booking.id, amount,
        createdBy: req.user.id, notes: `Refund owed to guest on cancelled booking ${booking.reference}`,
        entries: [
          { ownerType: 'mpesa_suspense', ownerId: null, direction: 'debit', amount },
          { ownerType: 'user', ownerId: req.user.id, direction: 'credit', amount },
        ],
      });

      // Because leg 1 is once-per-booking, a retry does NOT re-credit -- so
      // the claim must still be there to spend. It won't be if the guest
      // already withdrew it through POST /api/payouts after an earlier refund
      // attempt failed. Without this check leg 2 would drive the account
      // negative and pay them the same money twice. The account row is held
      // under our own forUpdate lock, so this reads our own writes and no one
      // can spend it between here and leg 2.
      const funded = await trx('ledger_accounts').where({ id: account.id }).first();
      if (Number(funded.available_balance) < amount) {
        throw fail(409, 'The refund balance for this booking is no longer available');
      }

      // Leg 2 -- the send. Identical in shape to an ordinary payout and keyed
      // on this request, so PATCH /api/admin/payouts/:id/approve|reject and
      // both B2C callbacks below operate on a refund with no changes at all.
      const posted = await postLedgerTransaction(trx, {
        type: 'payout', sourceTable: 'payout_requests', sourceId: refundId, amount,
        createdBy: req.user.id, notes: `Refund of booking ${booking.reference}`,
        entries: [
          { ownerType: 'user', ownerId: req.user.id, direction: 'debit', amount },
          { ownerType: 'mpesa_suspense', ownerId: null, direction: 'credit', amount },
        ],
      });
      transactionId = posted.transactionId;
      await trx('payout_requests').where({ id: refundId }).update({ ledger_transaction_id: transactionId });
    });

    if (!requiresApproval) {
      try {
        const result = await initiateB2C({ amount, phone: destinationPhone, remarks: 'OMARI refund', occasionRef: `REFUND-${refundId}` });
        await db('payout_requests').where({ id: refundId }).update({
          mpesa_conversation_id: result.ConversationID, mpesa_originator_conversation_id: result.OriginatorConversationID,
        });
      } catch (err) {
        // Only leg 2 is reversed. The guest's claim (leg 1) deliberately
        // survives -- they are still owed the money, and leaving the claim
        // standing is what makes a retry safe and keeps the liability visible
        // in the admin ledger views instead of vanishing on a failed send.
        await reverseLedgerTransaction(db, transactionId, { notes: 'B2C refund initiation failed synchronously' });
        await db('payout_requests').where({ id: refundId }).update({ status: 'failed', failure_reason: err.message });
        return res.status(502).json({ error: 'Failed to initiate refund', details: err.message });
      }
    }

    res.status(201).json({
      id: refundId, kind: 'refund', amount,
      status: requiresApproval ? 'pending_approval' : 'processing',
    });
  } catch (err) { reportError(err, { route: 'POST /api/payouts/refunds', userId: req.user.id }); res.status(err.status || 500).json({ error: err.message }); }
});

// POST /api/payouts/b2c/result — Safaricom's async B2C outcome. Unauthenticated
// by necessity (Safaricom can't authenticate as a specific OMARI user), same
// as mpesa.js's /callback. The only available mitigation against a forged
// call: only ever act on a payout that (a) exists and (b) is still
// 'processing' -- mirrors mpesa.js's own forgery-resistance guard exactly.
router.post('/b2c/result', async (req, res) => {
  if (!payoutCallbackAllowed(req)) return res.status(403).json({ error: 'Not allowed' });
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
      // B2C names the receipt TransactionReceipt; a B2B (Paybill or Till)
      // result carries it as the Result's own TransactionID.
      await db('payout_requests').where({ id: payout.id }).update({
        status: 'completed', mpesa_transaction_id: get('TransactionReceipt') || result.TransactionID || null,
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
    reportError(err, { route: 'POST /api/payouts/b2c/result', userId: req.user?.id });
    res.status(500).json({ ResultCode: 1, ResultDesc: err.message });
  }
});

// POST /api/payouts/b2c/timeout — Safaricom's queue timeout callback, fired
// when a B2C request never resolves within Safaricom's own SLA.
router.post('/b2c/timeout', async (req, res) => {
  if (!payoutCallbackAllowed(req)) return res.status(403).json({ error: 'Not allowed' });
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
    reportError(err, { route: 'POST /api/payouts/b2c/timeout', userId: req.user?.id });
    res.status(500).json({ ResultCode: 1, ResultDesc: err.message });
  }
});

export default router;
