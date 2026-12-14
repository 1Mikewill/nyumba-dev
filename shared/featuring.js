// Who can have listings featured on OMARI. Every property type (rent, sale,
// stays and BnBs, land, commercial) can be featured. For an estate agent's
// listings the rule is a verified EARB licence, unless an OMARI admin
// approves featuring for that agent or that listing. Landlords and hosts
// aren't EARB-licensed agents, so the rule doesn't apply to them.
//
// Shared by the server (server/featuring.js, the admin routes) and the
// agent and admin screens, so the wording the agent reads and the reason an
// admin sees are the same sentence.

export const FEATURING_EARB_MESSAGE =
  'Featuring needs a verified EARB licence. Add your EARB licence under EARB in the CRM and wait for OMARI to verify it, or ask OMARI admin to approve featuring for you.';

export const FEATURING_ADMIN_BLOCKED_MESSAGE =
  'This agent’s EARB licence isn’t verified, so their listings can only be featured with an admin’s approval.';

// reason: 'not_agent' | 'earb' | 'agent_override' | 'listing_override' | 'blocked'
export function featuringReason({ isAgent, earbVerified, agentOverride, listingOverride }) {
  if (!isAgent) return 'not_agent';
  if (earbVerified) return 'earb';
  if (agentOverride) return 'agent_override';
  if (listingOverride) return 'listing_override';
  return 'blocked';
}

export function featuringAllowed(input) {
  return featuringReason(input) !== 'blocked';
}

// The line an agent sees under their EARB status.
export function agentFeaturingLine({ earbVerified, agentOverride }) {
  if (earbVerified) return 'Your listings can be featured: your EARB licence is verified.';
  if (agentOverride) return 'OMARI admin has approved featuring for your listings.';
  return FEATURING_EARB_MESSAGE;
}
