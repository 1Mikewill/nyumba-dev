import { Router } from 'express';
import { db } from '../../db.js';
import { computeListSummary, logAdminAction } from './helpers.js';
import { reportError } from '../../errors.js';
import { emitAdminDecision } from './realtime.js';

const router = Router();

const VALID_STATUSES = ['pending', 'live', 'rejected'];

// GET /api/admin/properties?status=pending — moderation queue for buildings.
// No fraud/plausibility flags here, unlike admin/listings.js's queue -- those
// signals (price outliers, duplicate photos/description) are priced and
// worded per unit type, so they stay on the listings a building contains,
// not the building shell itself.
router.get('/properties', async (req, res) => {
  try {
    const status = VALID_STATUSES.includes(req.query.status) ? req.query.status : 'pending';
    const { limit = 50, offset = 0 } = req.query;
    let query = db('properties as p').join('users as u', 'p.agent_id', 'u.id').where('p.status', status);
    const total = await query.clone().count('p.id as count').first();
    const rows = await query.clone()
      .orderBy('p.created_at', 'asc').limit(Math.min(Number(limit) || 50, 100)).offset(Number(offset) || 0)
      .select('p.*', 'u.name as agent_name', 'u.email as agent_email', 'u.phone as agent_phone');
    const propertyIds = rows.map(property => property.id);
    const unitTypes = propertyIds.length
      ? await db('listings').whereIn('property_id', propertyIds).whereIn('status', VALID_STATUSES)
        .orderBy('id', 'asc')
        .select('id', 'property_id', 'title', 'unit_type', 'type', 'price', 'price_unit', 'bedrooms', 'bathrooms', 'unit_count', 'status')
      : [];
    const unitsByProperty = new Map();
    for (const unit of unitTypes) {
      if (!unitsByProperty.has(unit.property_id)) unitsByProperty.set(unit.property_id, []);
      unitsByProperty.get(unit.property_id).push(unit);
    }
    rows.forEach(property => { property.unit_types = unitsByProperty.get(property.id) || []; });

    // Same unfiltered-breakdown rationale as admin/listings.js: "12 pending,
    // 80 live, 3 rejected" is a useful queue-size signal; a breakdown of only
    // the current status filter is not.
    const summary = await computeListSummary(db('properties'), {
      breakdowns: [{ column: 'status', label: 'status' }], dateColumn: 'created_at',
    });
    res.json({ total: Number(total.count), data: rows, summary });
  } catch (err) { reportError(err, { route: 'GET /api/admin/properties', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// PATCH /api/admin/properties/:id/status — approve or reject a building.
router.patch('/properties/:id/status', async (req, res) => {
  try {
    const { status } = req.body;
    if (!VALID_STATUSES.includes(status)) {
      return res.status(400).json({ error: `status must be one of: ${VALID_STATUSES.join(', ')}` });
    }
    const property = await db('properties').where({ id: req.params.id }).first();
    if (!property) return res.status(404).json({ error: 'Property not found' });
    // A 'draft' is a landlord's privately-saved property that hasn't been
    // submitted yet -- only POST /api/properties/:id/submit can move it out
    // of draft, since that's the only place the ownership and "at least one
    // unit type" checks are enforced. Without this gate, admin could push an
    // unsubmitted draft straight to pending/live, bypassing both checks.
    if (property.status === 'draft' || property.status === 'archived') {
      return res.status(409).json({ error: 'This property is not submitted for review' });
    }
    await db('properties').where({ id: req.params.id }).update({ status, updated_at: new Date() });
    await logAdminAction(db, req.user.id, 'property.status', 'property', property.id, { from: property.status, to: status });
    if (property.status !== status) emitAdminDecision(property.agent_id, 'property', property.id, status);
    res.json({ message: `Property marked ${status}` });
  } catch (err) { reportError(err, { route: 'PATCH /api/admin/properties/:id/status', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

export default router;
