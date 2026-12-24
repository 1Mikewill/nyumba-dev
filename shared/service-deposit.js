// The commitment deposit on an open service request, shared by the server and
// the browser. Pure, with no imports. Off unless SERVICE_DEPOSITS_ENABLED=true
// (server/serviceDeposits.js).
//
// Owner's decision, 2026-12-25: the client pays it after accepting the
// provider's cost range, and it comes off the final bill. It goes back to the
// client if the provider cancels or doesn't turn up, or if the client cancels
// at least 24 hours before the visit. If the client cancels later than that,
// or doesn't turn up, it goes to the provider for the wasted trip.

export const DEPOSIT_FREE_CANCEL_HOURS = 24;

export const isCommitmentDeposit = booking => booking?.deposit_terms === 'commitment';

// The last moment a client can cancel and get the deposit back. Null when no
// time was set for the visit: then it stays refundable until work starts.
export function depositFreeCancelUntil(scheduledAt) {
  if (!scheduledAt) return null;
  const at = new Date(scheduledAt).getTime();
  return Number.isFinite(at) ? new Date(at - DEPOSIT_FREE_CANCEL_HOURS * 60 * 60 * 1000) : null;
}

export function clientCancelRefundsDeposit(scheduledAt, now = new Date()) {
  const until = depositFreeCancelUntil(scheduledAt);
  return !until || now.getTime() <= until.getTime();
}
