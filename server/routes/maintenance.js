import { Router } from 'express';
import { db } from '../db.js';
import { can } from '../owner.js';
import { requireAuth } from '../middleware/auth.js';
import { notifyUser } from '../notify.js';
import { shouldNotify } from '../notificationPreferences.js';
import { logLandlordActivity } from '../landlordActivity.js';
import { reportError } from '../errors.js';

const router = Router();

router.get('/', requireAuth, async (req, res) => {
  try {
    // Left join, not inner: provider_id is null until WI-9's assignment flow
    // is actually used, and an inner join would silently drop every
    // unassigned request from this list.
    const rows = await db('maintenance as m')
      .leftJoin('service_providers as sp', 'm.provider_id', 'sp.id')
      .where({ 'm.landlord_id': req.user.id })
      .orWhere({ 'm.tenant_id': req.user.id })
      .orderBy('m.created_at', 'desc')
      .select('m.*', 'sp.name as provider_name', 'sp.phone as provider_phone');
    // The latest service booking made for each request (landlord repair
    // bookings, server/maintenanceBookings.js), so the card shows where the
    // job is: range sent, visit agreed, price agreed, under way or done.
    const ids = rows.map(r => r.id);
    const bookings = ids.length ? await db('service_bookings as b')
      .leftJoin('service_providers as bp', 'b.provider_id', 'bp.id')
      .whereIn('b.maintenance_id', ids)
      .orderBy('b.id', 'desc')
      .select('b.id', 'b.maintenance_id', 'b.reference', 'b.status', 'b.range_min', 'b.range_max', 'b.final_amount', 'b.quoted_amount',
        'b.provider_agreed_amount', 'b.customer_agreed_amount', 'b.emergency', 'bp.name as provider_name') : [];
    const latest = new Map();
    bookings.forEach(b => { if (!latest.has(b.maintenance_id)) latest.set(b.maintenance_id, b); });
    res.json(rows.map(r => ({ ...r, booking: latest.get(r.id) || null })));
  } catch (err) { reportError(err, { route: 'GET /api/maintenance', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

router.post('/', requireAuth, async (req, res) => {
  try {
    const { listing_id, tenant_id, title, description, priority } = req.body;
    if (!title) return res.status(400).json({ error: 'title required' });

    // landlord_id is never trusted from the client -- resolved from the listing's
    // actual owner, or from the caller's own id when a landlord logs a request
    // on a tenant's behalf.
    let landlordId = null;
    let tenantId = req.user.id;
    if (listing_id) {
      const listing = await db('listings').where({ id: listing_id }).first();
      landlordId = listing?.agent_id || null;
    }
    if (['landlord', 'admin'].includes(req.user.role) && tenant_id) {
      landlordId = req.user.id;
      tenantId = tenant_id;
    }

    const [{ id }] = await db('maintenance').insert({
      listing_id, tenant_id: tenantId, landlord_id: landlordId,
      title, description, priority: priority || 'medium', status: 'new',
    }).returning('id');

    // No landlord to attribute this to (e.g. no listing_id, filed by a
    // tenant with no resolvable owner) -- same silent no-op as
    // notifyUser() has for a missing real recipient (server/notify.js).
    if (landlordId) {
      await logLandlordActivity(db, landlordId, 'maintenance_created', {
        maintenance_id: id, title, priority: priority || 'medium', listing_id: listing_id || null, tenant_id: tenantId,
      });
      // Skip when the landlord filed it themselves (on a tenant's behalf) --
      // notifying someone about their own action is just noise.
      if (landlordId !== req.user.id && await shouldNotify(db, landlordId, 'maintenance_request')) {
        await notifyUser(db, {
          userId: landlordId, type: 'maintenance_request', link: 'my-dashboard',
          text: `New maintenance request: "${title}"`,
        });
      }
    }
    res.status(201).json({ id, message: 'Maintenance request logged' });
  } catch (err) { reportError(err, { route: 'POST /api/maintenance', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

router.patch('/:id', requireAuth, async (req, res) => {
  try {
    const row = await db('maintenance').where({ id: req.params.id }).first();
    if (!row) return res.status(404).json({ error: 'Not found' });
    const owns = row.landlord_id === req.user.id || row.tenant_id === req.user.id || can(req.user, 'owner');
    if (!owns) return res.status(403).json({ error: 'Not your maintenance request' });
    const { status, assigned_to, cost, provider_id } = req.body;
    if (status === 'completed' || status === 'done') {
      const open = await db('service_bookings').where({ maintenance_id: row.id })
        .whereIn('status', ['pending', 'range_sent', 'deposit_due', 'accepted', 'quoted', 'confirmed', 'in_progress']).first('id');
      if (open) return res.status(409).json({ error: 'A provider is booked for this repair. It is marked done when you and the provider both confirm the job done.' });
    }
    const update = { status, assigned_to, cost };
    if (status === 'completed' || status === 'done') update.completed_at = row.completed_at || new Date();
    // Never trust a provider_id the client sends without confirming it's a
    // real row -- same principle this codebase applies to every other
    // client-supplied foreign reference (e.g. listings.js's building_id).
    let assignedProvider = null;
    if (provider_id !== undefined) {
      if (provider_id === null) {
        update.provider_id = null;
      } else {
        assignedProvider = await db('service_providers').where({ id: provider_id }).first();
        if (!assignedProvider) return res.status(400).json({ error: 'Not a real provider' });
        update.provider_id = provider_id;
      }
    }
    await db('maintenance').where({ id: req.params.id }).update(update);
    // Only a real "status change" event when a status was actually sent --
    // this same endpoint also updates assigned_to/cost/provider_id alone
    // with no status in the body, which isn't the event this activity type
    // describes.
    if (row.landlord_id && status !== undefined) {
      await logLandlordActivity(db, row.landlord_id, 'maintenance_status_change', {
        maintenance_id: row.id, title: row.title, from: row.status, to: status, listing_id: row.listing_id,
      });
    }
    // A real assignment -- separate activity-feed entry from a status
    // change, since this can happen with status left untouched.
    if (row.landlord_id && assignedProvider) {
      await logLandlordActivity(db, row.landlord_id, 'maintenance_provider_assigned', {
        maintenance_id: row.id, title: row.title, provider_name: assignedProvider.name, listing_id: row.listing_id,
      });
    }
    res.json({ message: 'Updated' });
  } catch (err) { reportError(err, { route: 'PATCH /api/maintenance/:id', userId: req.user.id, maintenanceId: req.params.id }); res.status(500).json({ error: err.message }); }
});

export default router;
