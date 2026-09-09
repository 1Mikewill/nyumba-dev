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
export async function notifyUser(dbOrTrx, { userId, type, text, link = null }) {
  if (!userId) return;
  await dbOrTrx('notifications').insert({ user_id: userId, type, text, link });
  const origin = process.env.ALLOWED_ORIGIN || 'http://localhost:5173';
  await sendPushToUser(userId, { title: 'OMARI', body: text, url: link ? `${origin}/?notif=${link}` : origin })
    .catch(err => console.error(`Push notification failed for user ${userId}:`, err.message || err));
}
