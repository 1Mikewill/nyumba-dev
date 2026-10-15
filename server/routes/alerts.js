import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { createLeadForAgent } from '../leads.js';
import { reportError } from '../errors.js';

const router = Router();

// The mirror image of admin.js's notifyMatchingAlerts() (which checks a new
// LISTING against every saved alert to notify buyers) -- this checks a new
// ALERT against every already-live LISTING, so the relevant agent(s) get a
// real Pipeline lead the moment a buyer expresses this interest, not just
// whenever a future listing happens to match. Same matching fields
// (transaction type, price range, min bedrooms, county) for consistency.
// One lead per distinct agent, even if several of their listings match --
// createLeadForAgent's own phone+agent dedupe would collapse them anyway,
// but grouping first avoids redundant lookups and picks one representative
// matched_listing_id per agent instead of an arbitrary last-write-wins.
async function createLeadsForMatchingListings(alert, buyerId) {
  const listings = await db('listings')
    .where('status', 'live')
    .where('type', alert.transaction_type)
    .where(function () { if (alert.min_price != null) this.where('price', '>=', alert.min_price); })
    .where(function () { if (alert.max_price != null) this.where('price', '<=', alert.max_price); })
    .where(function () { if (alert.min_bedrooms != null) this.where('bedrooms', '>=', alert.min_bedrooms); })
    .where(function () { if (alert.location) this.whereRaw('county ILIKE ?', [alert.location]); })
    .whereNotNull('agent_id')
    .select('id', 'agent_id', 'property_type', 'county', 'price', 'title');

  const byAgent = new Map();
  for (const l of listings) if (!byAgent.has(l.agent_id)) byAgent.set(l.agent_id, l);

  for (const listing of byAgent.values()) {
    await createLeadForAgent(db, {
      agentId: listing.agent_id, buyerId, source: 'alert',
      propertyType: listing.property_type, preferredLocation: alert.location || listing.county,
      budgetMin: alert.min_price, budgetMax: alert.max_price,
      matchedListingId: listing.id,
      notes: `Saved a price alert "${alert.name}" matching your listing "${listing.title}".`,
    }).catch(err => console.error(`Failed to create lead for agent ${listing.agent_id} from alert:`, err.message || err));
  }
}

router.get('/', requireAuth, async (req, res) => {
  try {
    const rows = await db('alerts').where({ user_id: req.user.id, active: true });
    res.json(rows);
  } catch (err) { reportError(err, { route: 'GET /api/alerts', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

router.post('/', requireAuth, async (req, res) => {
  try {
    const { name, transaction_type, property_type, min_price, max_price, min_bedrooms, location, notify_via } = req.body;
    if (!name || !transaction_type) return res.status(400).json({ error: 'name and transaction_type required' });
    const [{ id }] = await db('alerts').insert({
      user_id: req.user.id, name, transaction_type, property_type,
      min_price, max_price, min_bedrooms, location,
      notify_via: JSON.stringify(notify_via || ['email']), active: true,
    }).returning('id');

    // A real buyer-interest signal for whichever agent(s) already have a
    // live listing matching this alert right now, filed as a real Pipeline
    // lead rather than only ever reaching them later if a *future* listing
    // happens to match (see notifyMatchingAlerts in admin.js for that other
    // direction). Awaited so no async work is left dangling past the
    // response -- createLeadsForMatchingListings/createLeadForAgent still
    // fail silently on their own terms, this just settles that before we
    // respond instead of orphaning it afterward.
    await createLeadsForMatchingListings(
      { name, transaction_type, min_price, max_price, min_bedrooms, location },
      req.user.id
    ).catch(err => console.error('Failed to create leads from new alert:', err.message || err));

    res.status(201).json({ id, name, message: 'Alert created' });
  } catch (err) { reportError(err, { route: 'POST /api/alerts', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// Fetches first so deleting a bad id, someone else's alert, or an already-
// deleted one gets a real 404 instead of a false 200 (WI-16) -- same
// active:true-scoped fetch-first shape as the /pause route right below,
// which already did this correctly.
router.delete('/:id', requireAuth, async (req, res) => {
  try {
    const alert = await db('alerts').where({ id: req.params.id, user_id: req.user.id, active: true }).first();
    if (!alert) return res.status(404).json({ error: 'Alert not found' });
    await db('alerts').where({ id: alert.id }).update({ active: false });
    res.json({ message: 'Alert deleted' });
  } catch (err) { reportError(err, { route: 'DELETE /api/alerts/:id', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

router.patch('/:id/pause', requireAuth, async (req, res) => {
  try {
    const alert = await db('alerts').where({ id: req.params.id, user_id: req.user.id, active: true }).first();
    if (!alert) return res.status(404).json({ error: 'Alert not found' });
    const paused = !alert.paused;
    await db('alerts').where({ id: req.params.id, user_id: req.user.id }).update({ paused });
    res.json({ id: alert.id, paused, message: paused ? 'Alert paused' : 'Alert resumed' });
  } catch (err) { reportError(err, { route: 'PATCH /api/alerts/:id/pause', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

export default router;
