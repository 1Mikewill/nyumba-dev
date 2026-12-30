import { Router } from 'express';
import { db } from '../../db.js';
import { computeListSummary } from './helpers.js';
import { reportError } from '../../errors.js';
import { hideContacts } from '../../mask.js';

const router = Router();

// GET /api/admin/ledger/accounts — read-only reconciliation view. Same
// "no PATCH, ever" philosophy as the rest of this file's oversight routes: a
// posted ledger entry is never directly editable, only reversible.
router.get('/ledger/accounts', async (req, res) => {
  try {
    const { owner_type, limit = 50, offset = 0 } = req.query;
    let query = db('ledger_accounts as la')
      .leftJoin('users as u', function () { this.on('la.owner_id', '=', 'u.id').andOnVal('la.owner_type', '=', 'user'); });
    if (owner_type) query = query.where('la.owner_type', owner_type);
    const total = await query.clone().count('la.id as count').first();
    const rows = await query.clone()
      .orderBy('la.id').limit(Math.min(Number(limit) || 50, 100)).offset(Number(offset) || 0)
      .select('la.*', 'u.name as owner_name', 'u.email as owner_email');
    // No dateColumn -- accounts aren't created on any meaningful cadence, so a
    // "volume over time" trend for this one wouldn't mean anything.
    const summary = await computeListSummary(query, {
      breakdowns: [{ column: 'la.owner_type', label: 'owner_type' }],
      dateColumn: null,
    });
    const balanceTotals = await query.clone()
      .sum({ available: 'la.available_balance', pending: 'la.pending_balance' }).first();
    summary.totalAvailable = Number(balanceTotals.available) || 0;
    summary.totalPending = Number(balanceTotals.pending) || 0;
    res.json({ total: Number(total.count), data: hideContacts(req.user, rows), summary });
  } catch (err) { reportError(err, { route: 'GET /api/admin/ledger/accounts', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// GET /api/admin/ledger/transactions — read-only reconciliation view.
router.get('/ledger/transactions', async (req, res) => {
  try {
    const { type, status, source_table, limit = 50, offset = 0 } = req.query;
    let query = db('ledger_transactions');
    if (type) query = query.where({ type });
    if (status) query = query.where({ status });
    if (source_table) query = query.where({ source_table });
    const total = await query.clone().count('id as count').first();
    const rows = await query.clone()
      .orderBy('created_at', 'desc').limit(Math.min(Number(limit) || 50, 100)).offset(Number(offset) || 0);
    const summary = await computeListSummary(query, {
      breakdowns: [{ column: 'type', label: 'type' }, { column: 'status', label: 'status' }],
      revenue: { column: 'amount', apply: q => q.where('status', 'posted') },
    });
    res.json({ total: Number(total.count), data: hideContacts(req.user, rows), summary });
  } catch (err) { reportError(err, { route: 'GET /api/admin/ledger/transactions', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// GET /api/admin/ledger/reconcile — recomputes real sums straight from
// ledger_entries and diffs them against the materialized available_balance/
// pending_balance columns on each account. A standing safety net against the
// cached columns and the append-only entry history ever silently drifting
// apart, given this is money-critical cached state.
router.get('/ledger/reconcile', async (req, res) => {
  try {
    const accounts = await db('ledger_accounts');
    const drifted = [];
    for (const account of accounts) {
      const sums = await db('ledger_entries')
        .where({ account_id: account.id })
        .select('balance_state', db.raw("sum(case when direction = 'credit' then amount else -amount end) as net"))
        .groupBy('balance_state');
      const computed = { available: 0, pending: 0 };
      for (const s of sums) computed[s.balance_state] = Number(s.net) || 0;
      const actual = { available: Number(account.available_balance), pending: Number(account.pending_balance) };
      if (Math.abs(computed.available - actual.available) > 0.01 || Math.abs(computed.pending - actual.pending) > 0.01) {
        drifted.push({ account_id: account.id, owner_type: account.owner_type, owner_id: account.owner_id, computed, actual });
      }
    }
    res.json({ checked: accounts.length, drifted_count: drifted.length, drifted });
  } catch (err) { reportError(err, { route: 'GET /api/admin/ledger/reconcile', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

export default router;
