import { Router } from 'express';
import { db } from '../../db.js';
import { notifyUser } from '../../notify.js';
import { computeListSummary, logAdminAction } from './helpers.js';
import { reportError } from '../../errors.js';
import { INSPECTION_STATUSES, INSPECTION_NOTE_MAX, inspectionStatusMessage } from '../../../shared/inspection-requests.js';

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
        'l.title as listing_title', 'l.town as listing_town', 'l.county as listing_county');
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
    });
    await sendPush?.();
    res.json({ message: `Request marked ${status}` });
  } catch (err) { reportError(err, { route: 'PATCH /api/admin/inspection-requests/:id', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

export default router;
