// Featured agents. Two separate things on OMARI get "featured":
//
// - Listings: any listing of any type (rent, sale, stays and BnBs, land,
//   commercial) shows as featured whenever an OMARI admin features it. No
//   licence rule applies to listings.
// - Agents: an estate agent's own card shows as a featured agent only while
//   their EARB licence is verified (status 'verified' and not past its
//   expiry date), or while an OMARI admin has approved featuring for them.
//
// Shared by the server (server/featuring.js, the agents and admin routes)
// and the agent and admin screens, so the sentence an agent reads and the
// reason an admin sees are the same.

export const AGENT_FEATURING_EARB_MESSAGE =
  'You’re not a featured agent yet. A verified EARB licence gets you featured: add it under EARB in the CRM and wait for OMARI to verify it, or ask OMARI admin to approve featuring for you.';

// reason: 'earb' | 'admin' | 'none'
export function agentFeaturedReason({ earbVerified, agentOverride }) {
  if (earbVerified) return 'earb';
  if (agentOverride) return 'admin';
  return 'none';
}

export function agentIsFeatured(input) {
  return agentFeaturedReason(input) !== 'none';
}

// The line an agent sees under their EARB status.
export function agentFeaturingLine({ earbVerified, agentOverride }) {
  if (earbVerified) return 'You’re a featured agent: your EARB licence is verified, so your card shows in OMARI’s featured agents.';
  if (agentOverride) return 'You’re a featured agent: OMARI admin has approved featuring for you.';
  return AGENT_FEATURING_EARB_MESSAGE;
}
