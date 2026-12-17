import { Router } from 'express';
import { db } from '../../db.js';
import { computeListSummary, logAdminAction } from './helpers.js';
import { reportError } from '../../errors.js';
import { providerDocsComplete } from '../../../shared/provider-documents.js';
import { emitAdminDecision } from './realtime.js';

const router = Router();

const VALID_STATUSES = ['pending', 'live', 'rejected'];

// GET /api/admin/service-items?status=pending — moderation queue for a
// provider's bookable catalog items (provider_services). Mirrors
// admin/properties.js's minimal shape deliberately, not admin/listings.js's
// fraud-flag computation -- price-outlier/duplicate-photo detection needs a
// real comparable dataset to mean anything, which a brand-new item category
// doesn't have yet. Review here is the item itself (name/price/description);
// the provider's own identity/compliance verification stays entirely
// separate, in admin/providers.js, exactly as it does today.
router.get('/service-items', async (req, res) => {
  try {
    const status = VALID_STATUSES.includes(req.query.status) ? req.query.status : 'pending';
    const { limit = 50, offset = 0 } = req.query;
    let query = db('provider_services as ps')
      .join('service_providers as sp', 'ps.provider_id', 'sp.id')
      .join('users as u', 'sp.user_id', 'u.id')
      .where('ps.status', status);
    const total = await query.clone().count('ps.id as count').first();
    const rows = await query.clone()
      .orderBy('ps.created_at', 'asc').limit(Math.min(Number(limit) || 50, 100)).offset(Number(offset) || 0)
      .select('ps.*', 'sp.name as provider_name', 'u.email as owner_email', 'u.phone as owner_phone');

    const summary = await computeListSummary(db('provider_services'), {
      breakdowns: [{ column: 'status', label: 'status' }], dateColumn: 'created_at',
    });
    res.json({ total: Number(total.count), data: rows, summary });
  } catch (err) { reportError(err, { route: 'GET /api/admin/service-items', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// PATCH /api/admin/service-items/:id/status — approve or reject
router.patch('/service-items/:id/status', async (req, res) => {
  try {
    const { status } = req.body;
    if (!VALID_STATUSES.includes(status)) {
      return res.status(400).json({ error: `status must be one of: ${VALID_STATUSES.join(', ')}` });
    }
    const item = await db('provider_services').where({ id: req.params.id }).first();
    if (!item) return res.status(404).json({ error: 'Service item not found' });
    const provider = await db('service_providers').where({ id: item.provider_id }).first();
    // A service only goes live once its provider has a verified ID and a
    // verified trade permit or accredited certificate.
    if (status === 'live') {
      const docs = await db('provider_verifications').where({ provider_id: item.provider_id });
      if (!providerDocsComplete(docs)) {
        return res.status(409).json({ error: 'This provider needs a verified ID and a verified trade permit or accredited certificate before their services can go live. Review their documents under Service Providers first.' });
      }
    }
    await db('provider_services').where({ id: req.params.id }).update({ status, updated_at: new Date() });
    await logAdminAction(db, req.user.id, 'service_item.status', 'service_item', item.id, { from: item.status, to: status });
    if (item.status !== status) emitAdminDecision(provider?.user_id, 'service_item', item.id, status);
    res.json({ message: `Item marked ${status}` });
  } catch (err) { reportError(err, { route: 'PATCH /api/admin/service-items/:id/status', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

export default router;
