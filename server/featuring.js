// Server side of the featured-agent rule in shared/featuring.js: an agent's
// card is featured only while their EARB licence is verified (status
// 'verified' and not past its expiry date), or while an admin has approved
// featuring for them (one row in featuring_overrides). Listings are not
// covered: any listing an admin features shows as featured.
//
// GET /api/agents?featured=true runs through whereAgentFeatured(), so an
// agent whose licence expires or is revoked drops out of the featured agents
// without anyone touching it.

import { agentIsFeatured } from '../shared/featuring.js';

function today() {
  return new Date().toISOString().slice(0, 10);
}

// Map of user id -> { isAgent, earbStatus, earbVerified, agentOverride, featured }.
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
    const s = {
      isAgent: u.role === 'agent',
      earbStatus,
      earbVerified: earbStatus === 'verified',
      agentOverride: overrideSet.has(u.id),
    };
    s.featured = s.isAgent && agentIsFeatured(s);
    out.set(u.id, s);
  }
  return out;
}

export async function featuringStatusForUser(db, userId) {
  const map = await featuringStatusByUser(db, [userId]);
  return map.get(Number(userId)) || { isAgent: false, earbStatus: 'none', earbVerified: false, agentOverride: false, featured: false };
}

// SQL for "this agent is featured right now", for an agents query where
// userCol names the agent's user id (e.g. 'agents.user_id').
export function agentFeaturedSql(db, userCol) {
  const now = today();
  const licence = db('agents as fa').join('agent_licences as fal', 'fal.agent_id', 'fa.id')
    .whereRaw(`fa.user_id = ${userCol}`)
    .where('fal.status', 'verified')
    .where(b => b.whereNull('fal.expiry_date').orWhere('fal.expiry_date', '>=', now))
    .select(db.raw('1'));
  const override = db('featuring_overrides as fo').whereRaw(`fo.user_id = ${userCol}`).select(db.raw('1'));
  return { licence, override };
}

// Narrows an agents query to featured agents.
export function whereAgentFeatured(query, db, userCol = 'agents.user_id') {
  const { licence, override } = agentFeaturedSql(db, userCol);
  return query.where(function () { this.whereExists(licence).orWhereExists(override); });
}

// Adds an is_featured column to an agents query.
export function selectAgentFeatured(query, db, userCol = 'agents.user_id') {
  const { licence, override } = agentFeaturedSql(db, userCol);
  return query.select(db.raw('(exists (?) or exists (?)) as is_featured', [licence, override]));
}
