// One real, append-only per-landlord activity row -- feeds the Landlord
// Portal's "Recent Activity" card (previously a static "coming soon" string).
//
// Schema and intent mirror work_item_events (server/db.js) exactly: id, a
// column identifying the owning entity, `type`, a jsonb `payload` whose shape
// depends on `type`, and `created_at` -- never updated or deleted after
// insert, so it stays a trustworthy history even if the underlying row
// (a rent_payment, a maintenance request, a tenant) is later changed again.
//
// Call sites add exactly one of these inserts to a write path that already
// exists and already mutates this landlord's data (rent generation/payment,
// maintenance create/status-change, tenant create/update/end) -- this module
// never initiates the write itself.
export async function logLandlordActivity(dbOrTrx, landlordId, type, payload = null) {
  if (!landlordId) return;
  // payload is a jsonb column (matching work_item_events exactly) -- knex/pg
  // serializes a plain object for it directly, same as work_item_events'
  // own inserts in server/routes/ops.js.
  await dbOrTrx('landlord_activity').insert({ landlord_id: landlordId, type, payload });
}
