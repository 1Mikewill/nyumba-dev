import { Router } from 'express';
import { db } from '../../db.js';
import { reportError } from '../../errors.js';
import { can } from '../../owner.js';

const router = Router();

// The permission that lets an admin open the queue each badge counts.
const NEEDS = {
  listings: 'listings.view', properties: 'listings.view', inspection_requests: 'listings.view', video_reports: 'listings.view',
  avatar_reports: 'users.view',
  licences: 'verification.view', listing_verifications: 'verification.view', provider_verifications: 'verification.view', agent_ids: 'verification.view',
  service_disputes: 'services.view', service_items: 'services.view',
  commissions: 'money.view', payouts: 'money.view', paybill_payments: 'money.view',
};

// GET /api/admin/pending-counts — everything waiting on an admin, for the
// sidebar badges (src/js/admin-counts.js). Each count uses the same joins and
// status as the queue it points at, so a badge never promises a row the list
// won't show. One statement of counting subqueries: the dashboard asks every
// minute, so it takes one connection and downloads no rows.
router.get('/pending-counts', async (req, res) => {
  try {
    const count = query => query.count('* as count');
    const queues = {
      listings: count(db('listings as l').join('users as u', 'l.agent_id', 'u.id').where('l.status', 'pending')),
      properties: count(db('properties as p').join('users as u', 'p.agent_id', 'u.id').where('p.status', 'pending')),
      // One per person with open reports, which is one row in that list.
      avatar_reports: db('avatar_reports as r').join('users as u', 'u.id', 'r.owner_user_id')
        .where('r.status', 'open').countDistinct('r.owner_user_id as count'),
      licences: count(db('agent_licences as al').join('agents as a', 'al.agent_id', 'a.id')
        .join('users as u', 'a.user_id', 'u.id').where('al.status', 'pending')),
      listing_verifications: count(db('listing_verifications as lv').join('listings as l', 'lv.listing_id', 'l.id')
        .join('users as u', 'l.agent_id', 'u.id').where('lv.status', 'pending')),
      provider_verifications: count(db('provider_verifications as pv').join('service_providers as sp', 'pv.provider_id', 'sp.id')
        .join('users as u', 'sp.user_id', 'u.id').where('pv.status', 'pending')),
      service_disputes: count(db('service_booking_disputes as d').join('service_bookings as b', 'd.booking_id', 'b.id')
        .join('users as u', 'd.raised_by', 'u.id').where('d.status', 'pending')),
      service_items: count(db('provider_services as ps').join('service_providers as sp', 'ps.provider_id', 'sp.id')
        .join('users as u', 'sp.user_id', 'u.id').where('ps.status', 'pending')),
      agent_ids: count(db('agent_id_documents as d').join('users as u', 'u.id', 'd.user_id').where('d.status', 'pending')),
      inspection_requests: count(db('stay_inspection_requests as r').join('users as u', 'u.id', 'r.host_id')
        .join('listings as l', 'l.id', 'r.listing_id').where('r.status', 'pending')),
      commissions: count(db('commissions as c').join('users as u', 'c.agent_id', 'u.id').where('c.status', 'pending')),
      // One per hidden video, the rows of that list (admin/video-reports.js).
      video_reports: db('video_reports').where('status', 'open').select(db.raw('count(distinct (kind, video_id)) as count')),
      payouts: count(db('payout_requests as p').join('users as u', 'p.requested_by', 'u.id').where('p.status', 'pending_approval')),
      // Rent payments to check against a statement, plus ones that arrived on
      // a Paybill no landlord account claims.
      paybill_payments: count(db('landlord_mpesa_receipts')
        .where('verification_state', 'unverified').orWhere('status', 'quarantined_shortcode')),
    };
    // Only the queues this admin may open: a badge never points at a section they can't see.
    const allowed = Object.keys(queues).filter(name => can(req.user, NEEDS[name]));
    if (!allowed.length) return res.json({});
    const row = await db.select(allowed.map(name => queues[name].as(name))).first();
    res.json(Object.fromEntries(allowed.map(name => [name, Number(row[name]) || 0])));
  } catch (err) {
    reportError(err, { route: 'GET /api/admin/pending-counts', userId: req.user.id });
    res.status(500).json({ error: 'Could not load the waiting counts' });
  }
});

export default router;
