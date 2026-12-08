import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { reportError } from '../errors.js';
import { attachStayExtras } from '../stayExtras.js';

const router = Router();

// GET /api/saved-properties — full joined rows for the Wishlist page
router.get('/', requireAuth, async (req, res) => {
  try {
    const rows = await db('saved_properties as sp')
      .join('listings as l', 'sp.listing_id', 'l.id')
      .join('users as u', 'l.agent_id', 'u.id')
      .where('sp.user_id', req.user.id)
      .where(q => q.where('l.status', 'live').orWhere('l.agent_id', req.user.id))
      .orderBy('sp.created_at', 'desc')
      .select('l.*', 'u.name as agent_name', 'u.phone as agent_phone', 'u.avatar_url as agent_avatar_url', 'sp.created_at as saved_at');
    // A stay's facilities, videos and deal, as every other listing feed
    // sends them: the app keeps one copy of each listing, and a bare row
    // from here used to replace the full one, emptying the stay's quick view.
    await attachStayExtras(db, rows);
    res.json(rows);
  } catch (err) { reportError(err, { route: 'GET /api/saved-properties', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// GET /api/saved-properties/ids — lightweight id list for the synchronous
// heart-icon cache (realPropCard renders synchronously, can't await a fetch)
router.get('/ids', requireAuth, async (req, res) => {
  try {
    const ids = await db('saved_properties').where({ user_id: req.user.id }).pluck('listing_id');
    res.json(ids);
  } catch (err) { reportError(err, { route: 'GET /api/saved-properties/ids', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// POST /api/saved-properties — idempotent save. Body: { listing_id }
router.post('/', requireAuth, async (req, res) => {
  try {
    const { listing_id } = req.body;
    if (!listing_id) return res.status(400).json({ error: 'listing_id required' });
    const listing = await db('listings').where({ id: listing_id }).first();
    // Listing numbers are guessable: nothing private or unreviewed unless it's yours.
    if (!listing || (listing.status !== 'live' && listing.agent_id !== req.user.id)) {
      return res.status(404).json({ error: 'Listing not found' });
    }
    await db('saved_properties').insert({ user_id: req.user.id, listing_id })
      .onConflict(['user_id', 'listing_id']).ignore();
    res.status(201).json({ message: 'Saved', listing_id });
  } catch (err) { reportError(err, { route: 'POST /api/saved-properties', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// DELETE /api/saved-properties/:listingId — un-save. Fetches first so
// deleting something never actually saved gets a real 404 instead of a
// false 200 (WI-16). Reuses the same where-clause for the check and the
// delete rather than assuming the table's primary-key shape.
router.delete('/:listingId', requireAuth, async (req, res) => {
  try {
    const where = { user_id: req.user.id, listing_id: req.params.listingId };
    const saved = await db('saved_properties').where(where).first();
    if (!saved) return res.status(404).json({ error: 'Not saved' });
    await db('saved_properties').where(where).del();
    res.json({ message: 'Removed' });
  } catch (err) { reportError(err, { route: 'DELETE /api/saved-properties/:listingId', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

export default router;
