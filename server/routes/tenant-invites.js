// /api/tenant-invites -- the claimer side of a tenant invite (server/
// tenantInvites.js has the token logic; the landlord-side "send an invite"
// route lives in server/routes/landlord.js, alongside the other tenant
// management routes).
import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { reportError } from '../errors.js';
import { notifyUser } from '../notify.js';
import { findValidInvite, claimTenantInvite } from '../tenantInvites.js';

const router = Router();

// GET /api/tenant-invites/:token -- public. Safe to expose context before
// sign-in: the token itself is the capability (only ever sent to the real
// tenant's email), same reasoning as a password-reset confirmation page.
router.get('/:token', async (req, res) => {
  try {
    const invite = await findValidInvite(req.params.token);
    if (!invite) return res.status(404).json({ error: 'This invite is invalid or has expired' });
    const [tenant, landlord] = await Promise.all([
      db('tenants').where({ id: invite.tenant_id }).first(),
      db('users').where({ id: invite.landlord_id }).select('name').first(),
    ]);
    if (!tenant) return res.status(404).json({ error: 'This invite is invalid or has expired' });
    const listing = await db('listings').where({ id: tenant.listing_id }).select('title').first();
    res.json({
      tenant_name: tenant.name,
      landlord_name: landlord?.name || null,
      property: listing?.title || null,
      email: invite.email,
      already_linked: !!tenant.linked_user_id,
    });
  } catch (err) { reportError(err, { route: 'GET /api/tenant-invites/:token' }); res.status(500).json({ error: err.message }); }
});

// POST /api/tenant-invites/:token/claim -- the real consent step. Requires
// being signed in already (normal /login, /register or /google flow,
// completely unchanged) as the exact email the invite was sent to.
router.post('/:token/claim', requireAuth, async (req, res) => {
  try {
    const invite = await findValidInvite(req.params.token);
    if (!invite) return res.status(404).json({ error: 'This invite is invalid or has expired' });
    const result = await claimTenantInvite(invite, req.user.email, req.user.id);
    if (!result.ok) return res.status(403).json({ error: result.error });
    // Anything the landlord already shared before today never notified this
    // tenant (there was no linked account to notify) -- one catch-up
    // notification now, rather than it just sitting unannounced in their
    // document list until they happen to check.
    try {
      const sharedAlready = await db('tenant_document_shares')
        .where({ tenant_id: result.tenantId })
        .count('document_id as n').first();
      const count = Number(sharedAlready?.n) || 0;
      if (count > 0) {
        await notifyUser(db, {
          userId: req.user.id,
          type: 'tenant_documents_available',
          text: `You have ${count} document${count === 1 ? '' : 's'} shared by your landlord`,
          link: 'my-tenancy',
        });
      }
    } catch (err) {
      reportError(err, { route: 'tenant invite document notification', userId: req.user.id });
    }
    res.json({ message: 'Linked', tenant_id: result.tenantId, listing_id: result.listingId });
  } catch (err) { reportError(err, { route: 'POST /api/tenant-invites/:token/claim', userId: req.user?.id }); res.status(500).json({ error: err.message }); }
});

export default router;
