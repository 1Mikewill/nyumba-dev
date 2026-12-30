import { Router } from 'express';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { enforceAdminPolicy } from '../../adminPolicy.js';
import accessRoutes from './access.js';
import auditRoutes from './audit.js';
import overviewRoutes from './overview.js';
import pendingCountsRoutes from './pending-counts.js';
import listingsRoutes from './listings.js';
import propertiesRoutes from './properties.js';
import commissionsRoutes from './commissions.js';
import licencesRoutes from './licences.js';
import verificationsRoutes from './verifications.js';
import bookingsRoutes from './bookings.js';
import mpesaRoutes from './mpesa.js';
import providersRoutes from './providers.js';
import serviceItemsRoutes from './service-items.js';
import landlordsRoutes from './landlords.js';
import payoutsRoutes from './payouts.js';
import ledgerRoutes from './ledger.js';
import usersRoutes from './users.js';
import avatarRoutes from './avatars.js';
import serviceDisputesRoutes from './service-disputes.js';
import billingRoutes from './billing.js';
import inspectionsRoutes from './inspections.js';
import agentIdsRoutes from './agent-ids.js';
import videoReportsRoutes from './video-reports.js';
import serviceReviewsRoutes from './service-reviews.js';
import broadcastsRoutes from './broadcasts.js';
import { setAdminDecisionSocketIO } from './realtime.js';

// The entire admin surface used to live in one 930-line server/routes/admin.js
// -- split here into one file per resource (see the user's own audit: that
// concentration is exactly the shape of risk that let a fake-payment flow and
// an ops-auth gap both hide in this codebase before). Pure extraction: same
// URLs, same middleware, same registration order as the original file, just
// spread across files so a bug's blast radius is legible again. Each
// section file below exports a bare Router() with its own fully-qualified
// paths (e.g. '/listings', '/agent-licences/:id/status') -- mounting them
// with router.use(...) and no path prefix merges them at this router's root,
// identical to how they all lived directly on one router before.
const router = Router();
export { setAdminDecisionSocketIO };

// Every route below needs the permission listed for it in server/adminPolicy.js;
// a route with no entry there is the owner's alone.
router.use(requireAuth, requireRole('admin'), enforceAdminPolicy);

router.use(accessRoutes);
router.use(auditRoutes);
router.use(overviewRoutes);
router.use(pendingCountsRoutes);
router.use(listingsRoutes);
router.use(propertiesRoutes);
router.use(commissionsRoutes);
router.use(licencesRoutes);
router.use(inspectionsRoutes);
router.use(agentIdsRoutes);
router.use(verificationsRoutes);
router.use(bookingsRoutes);
router.use(mpesaRoutes);
router.use(providersRoutes);
router.use(serviceItemsRoutes);
router.use(landlordsRoutes);
router.use(payoutsRoutes);
router.use(ledgerRoutes);
router.use(usersRoutes);
router.use(avatarRoutes);
router.use(serviceDisputesRoutes);
router.use(billingRoutes);
router.use(videoReportsRoutes);
router.use(serviceReviewsRoutes);
router.use(broadcastsRoutes);

export default router;
