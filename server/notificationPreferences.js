// Real, per-landlord notification preferences (Settings > Notifications in
// the Landlord Portal) -- replaces five checkboxes that used to render
// hardcoded `checked` state and whose "Save" button fired a toast and wrote
// nothing. Reused from every landlord-facing notifyUser() call site that has
// an opt-out checkbox in that Settings panel, so a preference here actually
// controls whether the notification fires -- not a second UI-only control
// sitting next to the real one.
//
// Shape mirrors client_preferences (server/db.js) -- the existing "small
// per-user preference blob" in this codebase: one row per user, created
// lazily on first write, not for every signed-up user.
//
// Accepts either the shared `db` or an open `trx`, same contract as
// notifyUser() (server/notify.js), since some of the call sites that need to
// check a preference (e.g. server/routes/mpesa.js's applyPaymentSuccess) run
// inside a transaction.

export const NOTIFICATION_PREFERENCE_DEFAULTS = {
  rent_payment_received: true,
  rent_overdue_alert: true,
  maintenance_request: true,
  new_tenant_message: true,
  // Matches the old mock's own default -- the one checkbox that rendered
  // unchecked, since nothing in this app tracks lease end dates for an alert
  // yet (see the shouldNotify() note below).
  lease_expiry: false,
};

const PREFERENCE_KEYS = Object.keys(NOTIFICATION_PREFERENCE_DEFAULTS);

export async function getNotificationPreferences(dbOrTrx, userId) {
  const row = await dbOrTrx('landlord_notification_preferences').where({ user_id: userId }).first();
  const prefs = { ...NOTIFICATION_PREFERENCE_DEFAULTS };
  if (row) for (const key of PREFERENCE_KEYS) if (row[key] !== null && row[key] !== undefined) prefs[key] = !!row[key];
  return prefs;
}

// Upserts only the boolean fields actually present in `updates` -- a partial
// save (e.g. the Settings form only ever submits its own five checkboxes)
// never resets a field the caller didn't touch back to its default.
export async function setNotificationPreferences(dbOrTrx, userId, updates) {
  const values = {};
  for (const key of PREFERENCE_KEYS) if (typeof updates[key] === 'boolean') values[key] = updates[key];

  const existing = await dbOrTrx('landlord_notification_preferences').where({ user_id: userId }).first();
  if (existing) {
    if (Object.keys(values).length) {
      await dbOrTrx('landlord_notification_preferences').where({ user_id: userId }).update({ ...values, updated_at: new Date() });
    }
  } else {
    await dbOrTrx('landlord_notification_preferences').insert({ user_id: userId, ...NOTIFICATION_PREFERENCE_DEFAULTS, ...values });
  }
  return getNotificationPreferences(dbOrTrx, userId);
}

// The gate every landlord-facing notifyUser() call site checks before it
// fires. Fails OPEN (true) for a user with no row yet -- a landlord who has
// never opened Settings has not opted out of anything, so silence-by-default
// would just be a new, quieter bug in place of the old fake checkbox.
//
// rent_overdue_alert and lease_expiry are real, persisted preferences with no
// notifyUser() call gated on them yet -- this app has no scheduled job that
// detects a rent charge going overdue or a lease approaching its end date, so
// there is no real trigger to gate. Building that detection job is a
// separate feature (WI-34 note, see ops board); wiring a preference to a
// trigger that doesn't exist would just move the fakery from the checkbox to
// here.
export async function shouldNotify(dbOrTrx, userId, key) {
  if (!userId) return false;
  const prefs = await getNotificationPreferences(dbOrTrx, userId);
  return prefs[key] !== false;
}
