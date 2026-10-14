// Real, per-user notification preferences. Originally landlord-only
// (Settings > Notifications in the Landlord Portal -- replaces five
// checkboxes that used to render hardcoded `checked` state and whose "Save"
// button fired a toast and wrote nothing), extended to hosts (WI-42, the
// Host Dashboard's own Bookings tab). The underlying table was renamed from
// landlord_notification_preferences to notification_preferences for this --
// it never had a role column, just user_id, so the old name was always a
// slight overstatement, and that exact wrong assumption (that it was
// landlord-only) is what caused a real cross-role leak this session: adding
// new_booking_received here without the `keys` scoping below made it appear
// in a landlord's own preferences response too, until a pinned test caught
// it. Reused from every notifyUser() call site that has an opt-out checkbox,
// so a preference here actually controls whether the notification fires --
// not a second UI-only control sitting next to the real one.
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
  // Host Dashboard equivalent of rent_payment_received, gating
  // POST /api/bookings' new stay-booking notifyUser() call (WI-42). This
  // table is landlord-named but has no role column -- just one row per
  // user_id -- so a host's row lives here too rather than a parallel table.
  new_booking_received: true,
};

// The full set is only ever used internally (the insert-defaults fallback
// below, and shouldNotify()'s single-key lookup, which doesn't care what
// else is in the object). A caller-facing read/write defaults to the whole
// set too, but every actual route below passes its OWN explicit, narrower
// `keys` -- without that, GET /api/landlord/notification-preferences started
// returning new_booking_received to every landlord the moment WI-42 added it
// here, a real regression tests/landlord-notification-preferences.test.js
// caught (that route's response is pinned to its original five keys exactly).
const ALL_PREFERENCE_KEYS = Object.keys(NOTIFICATION_PREFERENCE_DEFAULTS);

// Named subsets each route actually passes as `keys` -- see the two routes
// using these (server/routes/landlord.js, server/routes/stays_ext.js).
export const LANDLORD_PREFERENCE_KEYS = ['rent_payment_received', 'rent_overdue_alert', 'maintenance_request', 'new_tenant_message', 'lease_expiry'];
export const HOST_PREFERENCE_KEYS = ['new_booking_received'];

export async function getNotificationPreferences(dbOrTrx, userId, keys = ALL_PREFERENCE_KEYS) {
  const row = await dbOrTrx('notification_preferences').where({ user_id: userId }).first();
  const prefs = {};
  for (const key of keys) prefs[key] = NOTIFICATION_PREFERENCE_DEFAULTS[key];
  if (row) for (const key of keys) if (row[key] !== null && row[key] !== undefined) prefs[key] = !!row[key];
  return prefs;
}

// Upserts only the boolean fields actually present in `updates` -- a partial
// save (e.g. the Settings form only ever submits its own five checkboxes)
// never resets a field the caller didn't touch back to its default. `keys`
// scopes which fields THIS caller is allowed to touch at all (so a host
// saving new_booking_received can never accidentally -- or maliciously --
// also flip a landlord-only field in the same row, and vice versa).
export async function setNotificationPreferences(dbOrTrx, userId, updates, keys = ALL_PREFERENCE_KEYS) {
  const values = {};
  for (const key of keys) if (typeof updates[key] === 'boolean') values[key] = updates[key];

  const existing = await dbOrTrx('notification_preferences').where({ user_id: userId }).first();
  if (existing) {
    if (Object.keys(values).length) {
      await dbOrTrx('notification_preferences').where({ user_id: userId }).update({ ...values, updated_at: new Date() });
    }
  } else {
    await dbOrTrx('notification_preferences').insert({ user_id: userId, ...NOTIFICATION_PREFERENCE_DEFAULTS, ...values });
  }
  return getNotificationPreferences(dbOrTrx, userId, keys);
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
