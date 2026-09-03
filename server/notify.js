// Creates one real, per-user notification row. A no-op if there's no real
// recipient to notify (e.g. a listing with no agent_id) -- silently skipping
// is correct here, not an error, since some of these relationships are
// already optional elsewhere in the schema.
//
// Accepts either the shared `db` or an open `trx` so a caller already inside
// a transaction (e.g. the agent-licence/listing-verification/commission
// approval flows) can post the notification atomically with the state
// change it's about, while a caller with no transaction in scope can just
// pass `db` directly.
export async function notifyUser(dbOrTrx, { userId, type, text, link = null }) {
  if (!userId) return;
  await dbOrTrx('notifications').insert({ user_id: userId, type, text, link });
}
