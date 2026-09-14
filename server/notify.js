import { sendPushToUser } from './webPush.js';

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
//
// Also sends a real push to every device this user has enabled push on --
// the single integration point that makes push "just work" for every event
// that already creates an in-app notification, rather than a parallel
// feature that only some call sites remember to wire up. `link` (a page id
// like 'alerts', or the virtual 'my-dashboard' target navigateNotifLink()
// already resolves) becomes a `?notif=` deep link the app reads on boot
// (src/js/app.js) -- not a raw path, since 'my-dashboard' isn't a real page.
// Awaited, not fire-and-forget: an un-awaited background call here already
// caused real test-suite hangs once this session (see server/leads.js) by
// outliving the request that started it.
//
// RETURN VALUE: undefined when the push has already been sent (the plain-`db`
// case), or a `sendPush()` function the caller MUST await after its
// transaction commits (the `trx` case). See the block comment below for why
// the push cannot be sent inline from inside a transaction.
export async function notifyUser(dbOrTrx, { userId, type, text, link = null }) {
  if (!userId) return;
  await dbOrTrx('notifications').insert({ user_id: userId, type, text, link });
  const origin = process.env.ALLOWED_ORIGIN || 'http://localhost:5173';
  const sendPush = () =>
    sendPushToUser(userId, { title: 'OMARI', body: text, url: link ? `${origin}/?notif=${link}` : origin })
      .catch(err => console.error(`Push notification failed for user ${userId}:`, err.message || err));

  // Inside a caller's transaction the push must NOT be sent here, for three
  // separate reasons -- the first of which is a live production-stability bug:
  //
  //  1. Pool self-deadlock. sendPushToUser() reads push_subscriptions off the
  //     shared `db` (server/webPush.js), i.e. it asks the pool for a SECOND
  //     connection while this transaction is still holding its first. The pool
  //     is max 10 (server/db.js), so 10 concurrent admin approvals -- each
  //     holding one connection and each blocking on a second that can never be
  //     freed -- deadlock until knex's 60s acquire timeout fires. That starves
  //     the ENTIRE API, not just the approval routes, since it's one shared pool.
  //  2. Row locks held across third-party network I/O. webpush.sendNotification()
  //     is an HTTPS call to FCM/Mozilla; awaiting it inline pinned the open
  //     transaction (and its locks on agents/listings/ledger_accounts) for the
  //     duration of an uncontrolled external request.
  //  3. Pushing before commit. A transaction that rolled back after this point
  //     had already told the user the thing happened.
  //
  // So hand the send back to the caller to run once the transaction has
  // committed. Forgetting to call it merely drops the push (fail-safe); it can
  // never reintroduce the deadlock.
  if (dbOrTrx.isTransaction) return sendPush;

  await sendPush();
}
