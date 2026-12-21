import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { reportError } from '../errors.js';
import { planForUser, periodFrom } from '../billing.js';
import { agentProPrice, BILLING_INTERVALS } from '../../shared/plans.js';

const router = Router();

// GET /api/billing/plan — where the caller's own plan stands: the launch
// free period, their trial, what's paid, and what a payment costs. 404 for a
// role with no plan (buyers, hosts).
router.get('/plan', requireAuth, async (req, res) => {
  try {
    const state = await planForUser(db, req.user);
    if (!state) return res.status(404).json({ error: 'There is no plan for this account type' });
    res.json(state);
  } catch (err) { reportError(err, { route: 'GET /api/billing/plan', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// POST /api/billing/payments — start a payment for the caller's own plan.
// { interval: 'month' | 'year' } (a year is Agent Pro only). The amount is
// worked out here and stored; the client then charges it with
// POST /api/mpesa/stk { source_table: 'subscription_payments', source_id }.
router.post('/payments', requireAuth, async (req, res) => {
  try {
    const state = await planForUser(db, req.user);
    if (!state) return res.status(403).json({ error: 'Only agents, landlords and service providers have a plan to pay for' });
    const requested = req.body?.interval ?? 'month';
    if (!BILLING_INTERVALS.includes(requested)) {
      return res.status(400).json({ error: 'interval must be month or year' });
    }
    if ((state.plan === 'landlord' || state.plan === 'provider') && requested === 'year') {
      return res.status(400).json({ error: state.plan === 'provider' ? 'Provider plans are paid monthly' : 'Landlord plans are paid monthly' });
    }
    const amount = state.plan === 'agent_pro' ? agentProPrice(requested) : state.price_month;
    if (!(amount > 0)) {
      return res.status(400).json({ error: 'Your first unit is free, so there is nothing to pay' });
    }
    const period = periodFrom(state, requested);
    const [{ id }] = await db('subscription_payments').insert({
      user_id: req.user.id, plan: state.plan, billing_interval: requested,
      units: state.units, amount, status: 'pending',
      period_start: period.start, period_end: period.end,
    }).returning('id');
    res.status(201).json({ id, amount, billing_interval: requested, period_start: period.start, period_end: period.end });
  } catch (err) { reportError(err, { route: 'POST /api/billing/payments', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// GET /api/billing/payments — the caller's own recent paid payments.
router.get('/payments', requireAuth, async (req, res) => {
  try {
    const rows = await db('subscription_payments')
      .where({ user_id: req.user.id, status: 'paid' })
      .orderBy('paid_at', 'desc')
      .limit(12)
      .select('id', 'plan', 'billing_interval', 'units', 'amount', 'period_start', 'period_end', 'mpesa_ref', 'paid_at');
    res.json(rows);
  } catch (err) { reportError(err, { route: 'GET /api/billing/payments', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

export default router;
