// Server side of the featuring rule in shared/featuring.js: an agent's
// listings are featured only while their EARB licence is verified (status
// 'verified' and not past its expiry date), unless an admin has approved
// featuring for that agent (featuring_overrides) or for that one listing
// (listings.featured_override, set when an admin features it anyway).
//
// The public featured strip runs every featured listing through
// whereFeaturedVisible(), so a listing whose agent's licence expires or is
// revoked drops out of featured placement without anyone touching it.

import { featuringAllowed, featuringReason } from '../shared/featuring.js';

function today() {
  return new Date().toISOString().slice(0, 10);
}

// Map of user id -> { isAgent, earbStatus, earbVerified, agentOverride }.
export async function featuringStatusByUser(db, userIds) {
  const ids = [...new Set((userIds || []).filter(Boolean).map(Number))];
  const out = new Map();
  if (!ids.length) return out;
  const [users, licences, overrides] = await Promise.all([
    db('users').whereIn('id', ids).select('id', 'role'),
    db('agents as a').join('agent_licences as al', 'al.agent_id', 'a.id')
      .whereIn('a.user_id', ids).select('a.user_id', 'al.status', 'al.expiry_date'),
    db('featuring_overrides').whereIn('user_id', ids).select('user_id'),
  ]);
  const licenceBy = new Map(licences.map(l => [l.user_id, l]));
  const overrideSet = new Set(overrides.map(o => o.user_id));
  const now = today();
  for (const u of users) {
    const lic = licenceBy.get(u.id);
    const expiry = lic?.expiry_date ? new Date(lic.expiry_date).toISOString().slice(0, 10) : null;
    let earbStatus = lic?.status || 'none';
    if (earbStatus === 'verified' && expiry && expiry < now) earbStatus = 'expired';
    out.set(u.id, {
      isAgent: u.role === 'agent',
      earbStatus,
      earbVerified: earbStatus === 'verified',
      agentOverride: overrideSet.has(u.id),
    });
  }
  return out;
}

export async function featuringStatusForUser(db, userId) {
  const map = await featuringStatusByUser(db, [userId]);
  return map.get(Number(userId)) || { isAgent: false, earbStatus: 'none', earbVerified: false, agentOverride: false };
}

// Whether a listing may be featured, and why.
export async function listingFeaturingDecision(db, listing) {
  const s = await featuringStatusForUser(db, listing.agent_id);
  const input = { ...s, listingOverride: !!listing.featured_override };
  return { ...s, reason: featuringReason(input), allowed: featuringAllowed(input) };
}

// Narrows a listings query (aliases l = listings, u = owning user) to the
// featured listings that are allowed to show as featured right now.
export function whereFeaturedVisible(query, db, l = 'l', u = 'u') {
  const now = today();
  return query.where(`${l}.featured`, true).where(function () {
    this.whereNot(`${u}.role`, 'agent')
      .orWhere(`${l}.featured_override`, true)
      .orWhereExists(db('featuring_overrides as fo').whereRaw(`fo.user_id = ${l}.agent_id`).select(db.raw('1')))
      .orWhereExists(
        db('agents as fa').join('agent_licences as fal', 'fal.agent_id', 'fa.id')
          .whereRaw(`fa.user_id = ${l}.agent_id`)
          .where('fal.status', 'verified')
          .where(b => b.whereNull('fal.expiry_date').orWhere('fal.expiry_date', '>=', now))
          .select(db.raw('1')),
      );
  });
}
