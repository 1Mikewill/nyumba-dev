import { can } from './owner.js';

// Which permission each admin route needs, in one place. Every route under
// /api/admin must appear here: anything not listed is the owner's alone
// (fail closed), so a new admin route can never be open to every admin by
// accident. tests/admin-permissions.test.js fails if a registered route has no
// entry, and if an entry matches no route.
//
//   'any'   any admin (the page itself leaves out what they may not see)
//   'owner' the owner only
//   other   a permission key from shared/permissions.js
const POLICY = [
  // Landing page
  ['GET', '/overview', 'any'],
  ['GET', '/pending-counts', 'any'],
  ['GET', '/access', 'any'],
  ['GET', '/audit-log', 'owner'],

  // Listings and properties
  ['GET', '/listings', 'listings.view'],
  ['PATCH', '/listings/:id/status', 'listings.manage'],
  ['PATCH', '/listings/:id/stay-category', 'listings.manage'],
  ['PATCH', '/listings/:id/featured', 'listings.manage'],
  ['PUT', '/agents/:userId/featuring-approval', 'listings.manage'],
  ['GET', '/properties', 'listings.view'],
  ['PATCH', '/properties/:id/status', 'listings.manage'],
  ['GET', '/inspection-requests', 'listings.view'],
  ['PATCH', '/inspection-requests/:id', 'listings.manage'],
  ['PATCH', '/stays/:listingId/tier', 'listings.manage'],
  ['GET', '/video-reports', 'listings.view'],
  ['POST', '/video-reports/:kind/:videoId/:action', 'listings.manage'],

  // Verification
  ['GET', '/agent-licences', 'verification.view'],
  ['PATCH', '/agent-licences/:id/earb-check', 'verification.manage'],
  ['PATCH', '/agent-licences/:id/status', 'verification.manage'],
  ['GET', '/agent-id-documents', 'verification.view'],
  ['GET', '/agent-id-documents/:id/files/:index', 'verification.view'],
  ['PATCH', '/agent-id-documents/:id', 'verification.manage'],
  ['GET', '/listing-verifications', 'verification.view'],
  ['GET', '/listing-verifications/:id/file', 'verification.view'],
  ['PATCH', '/listing-verifications/:id/status', 'verification.manage'],
  ['GET', '/provider-verifications', 'verification.view'],
  ['GET', '/provider-verifications/:id/file', 'verification.view'],
  ['GET', '/provider-verifications/:id/files/:index', 'verification.view'],
  ['PATCH', '/provider-verifications/:id/status', 'verification.manage'],
  ['GET', '/service-providers', 'verification.view'],
  ['PATCH', '/service-providers/:id/verify', 'verification.manage'],

  // Services
  ['GET', '/service-items', 'services.view'],
  ['PATCH', '/service-items/:id/status', 'services.manage'],
  ['GET', '/service-reviews', 'services.view'],
  ['PATCH', '/service-reviews/:bookingId', 'services.manage'],
  ['GET', '/service-disputes', 'services.view'],
  ['GET', '/service-disputes/:id/evidence/:index', 'services.view'],
  ['PATCH', '/service-disputes/:id/status', 'money.disputes'], // settles a deposit

  // Bookings. Cancelling a booking that was paid also needs money.refunds
  // (checked in the route, because only it knows whether money was paid).
  ['GET', '/bookings', 'bookings.view'],
  ['PATCH', '/bookings/:id/cancel', 'bookings.manage'],
  ['POST', '/bookings/:id/refund-sent', 'money.refunds'],

  // Users
  ['GET', '/users', 'users.view'],
  ['GET', '/users/export.csv', 'users.contact'],
  ['GET', '/users/:id', 'users.view'],
  ['POST', '/users/:id/reveal', 'users.contact'],
  ['POST', '/users/invite-admin', 'owner'],
  ['PATCH', '/users/:id/suspend', 'users.manage'],       // an admin target stays the owner's alone, in the route
  ['PATCH', '/users/:id/role', 'users.manage'],          // so does choosing "admin", in the route
  ['PATCH', '/users/:id/permissions', 'owner'],
  ['GET', '/avatar-reports', 'users.view'],
  ['POST', '/avatar-reports/:userId/remove', 'users.manage'],
  ['POST', '/avatar-reports/:userId/dismiss', 'users.manage'],

  // Money. Prices, fees and commissions change what people pay: the owner's alone.
  ['GET', '/mpesa-transactions', 'money.view'],
  ['GET', '/ledger/accounts', 'money.view'],
  ['GET', '/ledger/transactions', 'money.view'],
  ['GET', '/ledger/reconcile', 'money.view'],
  ['GET', '/commissions', 'money.view'],
  ['PATCH', '/commissions/:id/status', 'owner'],
  ['GET', '/payouts', 'money.view'],
  ['PATCH', '/payouts/:id/approve', 'money.payouts'],
  ['PATCH', '/payouts/:id/reject', 'money.payouts'],
  ['GET', '/billing', 'money.view'],
  ['PUT', '/billing/free-period', 'owner'],
  ['PATCH', '/landlords/:userId/subscription', 'owner'],

  // Messages to users. Sending to many people is the owner's alone (in the route).
  ['GET', '/broadcasts', 'messages.use'],
  ['POST', '/broadcasts/count', 'messages.use'],
  ['POST', '/broadcasts/test', 'messages.use'],
  ['POST', '/broadcasts', 'owner'],
  ['POST', '/broadcasts/:id/stop', 'messages.use'],
];

// '/users/:id' -> an anchored, case-insensitive pattern like Express's own,
// with an optional trailing slash. ':name' is one path piece.
function toPattern(path) {
  const body = path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/:[A-Za-z]+/g, '[^/]+');
  return new RegExp(`^${body}/?$`, 'i');
}
const RULES = POLICY.map(([method, path, key]) => ({ method, path, key, pattern: toPattern(path) }));
export const ADMIN_POLICY = RULES;

// The key a request needs, or 'owner' when no rule matches (fail closed).
export function policyFor(method, path) {
  const rule = RULES.find(r => r.method === String(method).toUpperCase() && r.pattern.test(path));
  return rule ? rule.key : 'owner';
}

export function enforceAdminPolicy(req, res, next) {
  const key = policyFor(req.method, req.path);
  if (key === 'any' || can(req.user, key)) return next();
  res.status(403).json({ error: 'Not available', code: 'no_permission' });
}
