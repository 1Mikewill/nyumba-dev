import { Router } from 'express';
import { db } from '../../db.js';
import { LANDLORD_MONTHLY_PREMIUM_KES } from '../mpesa.js';
import { logAdminAction } from './helpers.js';
import { reportError } from '../../errors.js';

const router = Router();

// PATCH /api/admin/landlords/:userId/subscription — body: { active: boolean }
// Admin-side half of subscription enrollment -- the landlord's own self-serve
// toggle lives at POST /api/landlord/subscription/subscribe|cancel, and both
// land on the exact same landlord_subscriptions row (unique on landlord_id).
router.patch('/landlords/:userId/subscription', async (req, res) => {
  try {
    const { active } = req.body;
    if (typeof active !== 'boolean') return res.status(400).json({ error: 'active must be a boolean' });
    const landlord = await db('users').where({ id: req.params.userId, role: 'landlord' }).first();
    if (!landlord) return res.status(404).json({ error: 'Landlord not found' });

    if (active) {
      if (!LANDLORD_MONTHLY_PREMIUM_KES) return res.status(400).json({ error: 'Rent collection premium is not yet configured' });
      const existing = await db('landlord_subscriptions').where({ landlord_id: landlord.id }).first();
      if (existing) {
        await db('landlord_subscriptions').where({ id: existing.id }).update({
          status: 'active', amount: LANDLORD_MONTHLY_PREMIUM_KES,
          next_charge_at: db.raw("now() + interval '1 month'"), updated_at: new Date(),
        });
      } else {
        await db('landlord_subscriptions').insert({
          landlord_id: landlord.id, amount: LANDLORD_MONTHLY_PREMIUM_KES, status: 'active',
          next_charge_at: db.raw("now() + interval '1 month'"),
        });
      }
    } else {
      await db('landlord_subscriptions').where({ landlord_id: landlord.id }).update({ status: 'lapsed', updated_at: new Date() });
    }
    await logAdminAction(db, req.user.id, 'landlord_subscription.set', 'user', landlord.id, { active });
    res.json({ message: active ? 'Landlord subscription activated' : 'Landlord subscription deactivated' });
  } catch (err) { reportError(err, { route: 'PATCH /api/admin/landlords/:userId/subscription', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

export default router;
