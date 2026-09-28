import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { reportError } from '../errors.js';

const router = Router();

// GET /api/saved-properties — full joined rows for the Wishlist page
router.get('/', requireAuth, async (req, res) => {
  try {
    const rows = await db('saved_properties as sp')
      .join('listings as l', 'sp.listing_id', 'l.id')
      .join('users as u', 'l.agent_id', 'u.id')
      .where('sp.user_id', req.user.id)
      .orderBy('sp.created_at', 'desc')
      .select('l.*', 'u.name as agent_name', 'u.phone as agent_phone', 'sp.created_at as saved_at');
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
    if (!listing) return res.status(404).json({ error: 'Listing not found' });
    await db('saved_properties').insert({ user_id: req.user.id, listing_id })
      .onConflict(['user_id', 'listing_id']).ignore();
    res.status(201).json({ message: 'Saved', listing_id });
  } catch (err) { reportError(err, { route: 'POST /api/saved-properties', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// DELETE /api/saved-properties/:listingId — un-save
router.delete('/:listingId', requireAuth, async (req, res) => {
  try {
    await db('saved_properties').where({ user_id: req.user.id, listing_id: req.params.listingId }).del();
    res.json({ message: 'Removed' });
  } catch (err) { reportError(err, { route: 'DELETE /api/saved-properties/:listingId', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

export default router;
