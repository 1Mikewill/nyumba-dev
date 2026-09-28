import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { notifyUser } from '../notify.js';
import { shouldNotify } from '../notificationPreferences.js';
import { logLandlordActivity } from '../landlordActivity.js';
import { reportError } from '../errors.js';

const router = Router();

router.get('/', requireAuth, async (req, res) => {
  try {
    const rows = await db('maintenance')
      .where({ landlord_id: req.user.id })
      .orWhere({ tenant_id: req.user.id })
      .orderBy('created_at', 'desc');
    res.json(rows);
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
    const owns = row.landlord_id === req.user.id || row.tenant_id === req.user.id || req.user.role === 'admin';
    if (!owns) return res.status(403).json({ error: 'Not your maintenance request' });
    const { status, assigned_to, cost } = req.body;
    await db('maintenance').where({ id: req.params.id }).update({ status, assigned_to, cost });
    // Only a real "status change" event when a status was actually sent --
    // this same endpoint also updates assigned_to/cost alone with no status
    // in the body, which isn't the event this activity type describes.
    if (row.landlord_id && status !== undefined) {
      await logLandlordActivity(db, row.landlord_id, 'maintenance_status_change', {
        maintenance_id: row.id, title: row.title, from: row.status, to: status,
      });
    }
    res.json({ message: 'Updated' });
  } catch (err) { reportError(err, { route: 'PATCH /api/maintenance/:id', userId: req.user.id, maintenanceId: req.params.id }); res.status(500).json({ error: err.message }); }
});

export default router;
