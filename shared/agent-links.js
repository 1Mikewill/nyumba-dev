// Public links to one agent's card: /agent/<id> opens it, and
// /agent/<id>?rate=1 opens it ready for a client to rate the agent.
import { SITE_URL } from './site.js';

export function agentShareUrl(id) { return `${SITE_URL}/agent/${encodeURIComponent(id)}`; }
export function agentRateUrl(id) { return `${agentShareUrl(id)}?rate=1`; }

export function agentIdFromPath(pathname) {
  const m = /^\/agent\/(\d{1,9})\/?$/.exec(String(pathname || ''));
  return m && Number(m[1]) > 0 ? Number(m[1]) : null;
}

// The agent's own figure, always said to be their own.
export function agentSalesText(total) {
  const n = Number(total);
  if (!Number.isInteger(n) || n <= 0) return 'Sales not added yet';
  return `${n.toLocaleString('en-KE')} ${n === 1 ? 'property' : 'properties'} sold, reported by agent`;
}
