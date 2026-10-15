import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { PUSH_ENABLED } from '../webPush.js';
import { reportError } from '../errors.js';

const router = Router();

// Public by design -- a VAPID public key is meant to be handed to the
// browser's Push API, not a secret. No auth required so the frontend can
// fetch it before a user has necessarily signed in on this device yet.
router.get('/vapid-public-key', (req, res) => {
  if (!PUSH_ENABLED) return res.status(404).json({ error: 'Push notifications are not configured on this server' });
  res.json({ publicKey: process.env.VAPID_PUBLIC_KEY });
});

// POST /api/push/subscribe -- called once the browser's own
// pushManager.subscribe() succeeds, handing back a PushSubscription object.
// Upserted on endpoint (unique) rather than inserted blind, since the same
// browser subscribing twice (e.g. re-enabling after having disabled it) is
// the same subscription, not a new device.
router.post('/subscribe', requireAuth, async (req, res) => {
  try {
    const { endpoint, keys } = req.body || {};
    if (!endpoint || !keys?.p256dh || !keys?.auth) {
      return res.status(400).json({ error: 'A real PushSubscription (endpoint + keys.p256dh + keys.auth) is required' });
    }
    const existing = await db('push_subscriptions').where({ endpoint }).first();
    if (existing) {
      await db('push_subscriptions').where({ endpoint }).update({ user_id: req.user.id, p256dh: keys.p256dh, auth: keys.auth });
    } else {
      await db('push_subscriptions').insert({ user_id: req.user.id, endpoint, p256dh: keys.p256dh, auth: keys.auth });
    }
    res.status(201).json({ message: 'Subscribed to push notifications' });
  } catch (err) { reportError(err, { route: 'POST /api/push/subscribe', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// POST /api/push/unsubscribe -- scoped to the caller's own subscriptions
// only, same "only touch your own rows" pattern used everywhere else in
// this app, even though an endpoint URL is already hard to guess.
router.post('/unsubscribe', requireAuth, async (req, res) => {
  try {
    const { endpoint } = req.body || {};
    if (!endpoint) return res.status(400).json({ error: 'endpoint is required' });
    // Fetches first so unsubscribing an endpoint that was never this user's
    // (or already removed) gets a real 404 instead of a false 200 (WI-16).
    const where = { endpoint, user_id: req.user.id };
    const sub = await db('push_subscriptions').where(where).first();
    if (!sub) return res.status(404).json({ error: 'Subscription not found' });
    await db('push_subscriptions').where(where).delete();
    res.json({ message: 'Unsubscribed from push notifications' });
  } catch (err) { reportError(err, { route: 'POST /api/push/unsubscribe', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// GET /api/push/status -- whether the signed-in user currently has at least
// one active subscription, so the frontend can render "Enabled"/"Enable"
// correctly on load instead of only tracking its own in-memory guess.
router.get('/status', requireAuth, async (req, res) => {
  try {
    const count = await db('push_subscriptions').where({ user_id: req.user.id }).count('id as n').first();
    res.json({ enabled: Number(count.n) > 0, pushConfigured: PUSH_ENABLED });
  } catch (err) { reportError(err, { route: 'GET /api/push/status', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

export default router;
