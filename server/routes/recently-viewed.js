import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { reportError } from '../errors.js';
import { attachStayExtras } from '../stayExtras.js';

const router = Router();

// POST /api/recently-viewed — upsert-on-view. Body: { listing_id }
router.post('/', requireAuth, async (req, res) => {
  try {
    const { listing_id } = req.body;
    if (!listing_id) return res.status(400).json({ error: 'listing_id required' });
    const listing = await db('listings').where({ id: listing_id }).first();
    // Listing numbers are guessable: nothing private or unreviewed unless it's yours.
    if (!listing || (listing.status !== 'live' && listing.agent_id !== req.user.id)) {
      return res.status(404).json({ error: 'Listing not found' });
    }
    await db('recently_viewed').insert({ user_id: req.user.id, listing_id, viewed_at: db.fn.now() })
      .onConflict(['user_id', 'listing_id']).merge({ viewed_at: db.fn.now() });
    res.status(201).json({ message: 'Tracked' });
  } catch (err) { reportError(err, { route: 'POST /api/recently-viewed', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// GET /api/recently-viewed?limit=8 — most-recent first, joined, capped
router.get('/', requireAuth, async (req, res) => {
  try {
    const limit = Math.min(Number(req.query.limit) || 8, 50);
    const rows = await db('recently_viewed as rv')
      .join('listings as l', 'rv.listing_id', 'l.id')
      .join('users as u', 'l.agent_id', 'u.id')
      .where('rv.user_id', req.user.id)
      .where(q => q.where('l.status', 'live').orWhere('l.agent_id', req.user.id))
      .orderBy('rv.viewed_at', 'desc')
      .limit(limit)
      .select('l.*', 'u.name as agent_name', 'u.phone as agent_phone', 'u.avatar_url as agent_avatar_url', 'rv.viewed_at');
    // A stay's facilities, videos and deal, as every other listing feed
    // sends them: the app keeps one copy of each listing, and a bare row
    // from here used to replace the full one, emptying the stay's quick view.
    await attachStayExtras(db, rows);
    res.json(rows);
  } catch (err) { reportError(err, { route: 'GET /api/recently-viewed', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// DELETE /api/recently-viewed — clear all
router.delete('/', requireAuth, async (req, res) => {
  try {
    await db('recently_viewed').where({ user_id: req.user.id }).del();
    res.json({ message: 'Cleared' });
  } catch (err) { reportError(err, { route: 'DELETE /api/recently-viewed', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

export default router;
