import { Router } from 'express';
import { db } from '../../db.js';
import { reportError } from '../../errors.js';
import { logAdminAction } from './helpers.js';
import { getFreeUntil, setFreeUntil } from '../../billing.js';
import { isYmd } from '../../../shared/plans.js';
import { nairobiDateString } from '../../../shared/stay-pricing.js';

const router = Router();

// GET /api/admin/billing — the launch free period and who is paying.
router.get('/billing', async (_req, res) => {
  try {
    const today = nairobiDateString();
    const freeUntil = await getFreeUntil(db);
    const paying = await db('subscriptions')
      .where('paid_through', '>=', today)
      .groupBy('plan')
      .select('plan', db.raw('count(*)::int as n'));
    const [{ total }] = await db('subscription_payments')
      .where({ status: 'paid' })
      .where('paid_at', '>=', db.raw("date_trunc('month', now() AT TIME ZONE 'Africa/Nairobi') AT TIME ZONE 'Africa/Nairobi'"))
      .sum({ total: 'amount' });
    res.json({
      today,
      free_until: freeUntil,
      free_period_active: !!freeUntil && today <= freeUntil,
      paying: Object.fromEntries(paying.map(r => [r.plan, r.n])),
      collected_this_month: Number(total) || 0,
    });
  } catch (err) { reportError(err, { route: 'GET /api/admin/billing' }); res.status(500).json({ error: err.message }); }
});

// PUT /api/admin/billing/free-period — move the launch free period's last
// day. { free_until: 'YYYY-MM-DD' }. A date in the past ends it: charging
// starts the next day. Every change is in the admin audit log.
router.put('/billing/free-period', async (req, res) => {
  try {
    const value = req.body?.free_until;
    if (!isYmd(value)) return res.status(400).json({ error: 'free_until must be a date like 2027-01-31' });
    const previous = await getFreeUntil(db);
    await setFreeUntil(db, value, req.user.id);
    await logAdminAction(db, req.user.id, 'free_period_updated', 'platform_settings', null, { from: previous, to: value });
    const today = nairobiDateString();
    res.json({ free_until: value, free_period_active: today <= value, today });
  } catch (err) { reportError(err, { route: 'PUT /api/admin/billing/free-period', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

export default router;
