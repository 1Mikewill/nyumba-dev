import { Router } from 'express';
import { db } from '../../db.js';
import { notifyUser } from '../../notify.js';
import { computeListSummary, logAdminAction } from './helpers.js';
import { reportError } from '../../errors.js';
import { INSPECTION_STATUSES, INSPECTION_NOTE_MAX, inspectionStatusMessage } from '../../../shared/inspection-requests.js';
import { STAY_TIERS, stayTierMessage } from '../../../shared/stay-tiers.js';

const router = Router();

// GET /api/admin/inspection-requests?status=pending -- hosts asking OMARI to
// inspect a stay for the OMARI Verified badge, oldest first, with the host's
// contact details so an admin can call to arrange it.
router.get('/inspection-requests', async (req, res) => {
  try {
    const status = INSPECTION_STATUSES.includes(req.query.status) ? req.query.status : 'pending';
    const limit = Math.min(Number(req.query.limit) || 50, 100);
    const offset = Number(req.query.offset) || 0;
    const query = db('stay_inspection_requests as r')
      .join('users as u', 'u.id', 'r.host_id')
      .join('listings as l', 'l.id', 'r.listing_id')
      .where('r.status', status);
    const total = await query.clone().count('r.id as count').first();
    const rows = await query.clone()
      .orderBy('r.created_at', 'asc').limit(limit).offset(offset)
      .select('r.*', 'u.name as host_name', 'u.email as host_email', 'u.phone as host_phone',
        'l.title as listing_title', 'l.town as listing_town', 'l.county as listing_county', 'l.stay_tier');
    const summary = await computeListSummary(db('stay_inspection_requests'), {
      breakdowns: [{ column: 'status', label: 'status' }], dateColumn: 'created_at',
    });
    res.json({ total: Number(total.count), data: rows, summary });
  } catch (err) { reportError(err, { route: 'GET /api/admin/inspection-requests', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// PATCH /api/admin/inspection-requests/:id -- move a request along: booked
// (with when, in the note), done, or declined (with why). The host is told.
router.patch('/inspection-requests/:id', async (req, res) => {
  try {
    const { status } = req.body || {};
    const adminNote = typeof req.body?.admin_note === 'string' ? req.body.admin_note.trim() : '';
    if (!INSPECTION_STATUSES.includes(status)) {
      return res.status(400).json({ error: `status must be one of: ${INSPECTION_STATUSES.join(', ')}` });
    }
    if (adminNote.length > INSPECTION_NOTE_MAX) return res.status(400).json({ error: `Keep the note under ${INSPECTION_NOTE_MAX} characters.` });
    if (status === 'declined' && !adminNote) return res.status(400).json({ error: 'Say why it was declined; the host sees it.' });
    const request = await db('stay_inspection_requests as r').join('listings as l', 'l.id', 'r.listing_id')
      .where('r.id', req.params.id).first('r.*', 'l.title as listing_title');
    if (!request) return res.status(404).json({ error: 'Request not found' });

    let sendPush;
    await db.transaction(async trx => {
      await trx('stay_inspection_requests').where({ id: request.id }).update({
        status, admin_note: adminNote || null,
        handled_by: status === 'pending' ? null : req.user.id,
        handled_at: status === 'pending' ? null : new Date(),
        updated_at: new Date(),
      });
      await logAdminAction(trx, req.user.id, 'inspection_request.status', 'inspection_request', request.id, { from: request.status, to: status, admin_note: adminNote || null });
      if (request.status !== status) {
        sendPush = await notifyUser(trx, {
          userId: request.host_id, type: 'inspection_request_status', link: 'host-dashboard',
          text: inspectionStatusMessage(status, request.listing_title, adminNote),
        });
      }
      // A badge rests on a finished inspection. Undo the only one and the
      // stay goes back to Listed.
      if (request.status === 'done' && status !== 'done') {
        const otherDone = await trx('stay_inspection_requests')
          .where({ listing_id: request.listing_id, status: 'done' }).whereNot({ id: request.id }).first('id');
        if (!otherDone) {
          await trx('listings').where({ id: request.listing_id }).whereNot({ stay_tier: 'listed' })
            .update({ stay_tier: 'listed', updated_at: new Date() });
        }
      }
    });
    await sendPush?.();
    res.json({ message: `Request marked ${status}` });
  } catch (err) { reportError(err, { route: 'PATCH /api/admin/inspection-requests/:id', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// PATCH /api/admin/stays/:listingId/tier {tier} -- give a stay its badge
// (shared/stay-tiers.js). Verified and Select both need a finished OMARI
// inspection of that stay; Listed takes the badge away. The host is told.
router.patch('/stays/:listingId/tier', async (req, res) => {
  try {
    const tier = req.body?.tier;
    if (!STAY_TIERS.includes(tier)) return res.status(400).json({ error: `tier must be one of: ${STAY_TIERS.join(', ')}` });
    const listing = await db('listings').where({ id: Number(req.params.listingId) || 0 }).first('id', 'type', 'title', 'agent_id', 'stay_tier');
    if (!listing) return res.status(404).json({ error: 'Stay not found' });
    if (listing.type !== 'stay') return res.status(400).json({ error: 'Only stays get an OMARI badge.' });
    if (tier !== 'listed') {
      const inspected = await db('stay_inspection_requests').where({ listing_id: listing.id, status: 'done' }).first('id');
      if (!inspected) return res.status(400).json({ error: 'Inspect this stay first: a badge needs a finished OMARI inspection.' });
    }
    if (listing.stay_tier === tier) return res.json({ message: 'No change', tier });

    let sendPush;
    await db.transaction(async trx => {
      await trx('listings').where({ id: listing.id }).update({ stay_tier: tier, updated_at: new Date() });
      await logAdminAction(trx, req.user.id, 'listing.stay_tier', 'listing', listing.id, { from: listing.stay_tier, to: tier });
      sendPush = await notifyUser(trx, {
        userId: listing.agent_id, type: 'stay_tier', link: 'host-dashboard',
        text: stayTierMessage(tier, listing.title),
      });
    });
    await sendPush?.();
    res.json({ message: tier === 'listed' ? 'Badge removed' : `Stay is now OMARI ${tier === 'select' ? 'Select' : 'Verified'}`, tier });
  } catch (err) { reportError(err, { route: 'PATCH /api/admin/stays/:listingId/tier', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

export default router;
