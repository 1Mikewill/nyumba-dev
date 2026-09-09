import webpush from 'web-push';
import { db } from './db.js';

// Unset in an environment that hasn't generated a real VAPID pair yet (e.g.
// a fresh clone before running `npx web-push generate-vapid-keys`) -- push
// just stays inert rather than crashing the server on boot, same "safe
// default, configure later" pattern used for M-Pesa/Cloudinary elsewhere.
export const PUSH_ENABLED = !!(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);

if (PUSH_ENABLED) {
  webpush.setVapidDetails(
    process.env.VAPID_CONTACT_EMAIL || 'mailto:admin@example.com',
    process.env.VAPID_PUBLIC_KEY,
    process.env.VAPID_PRIVATE_KEY
  );
}

// Sends a real push to every device this user has subscribed from, so a
// user signed in on two browsers gets it on both. Never throws -- called
// from notify.js right after every real in-app notification is created, and
// a push failure must never take down the notification (or whatever action
// triggered it) that's actually the primary thing happening.
//
// A subscription that comes back 404/410 (Gone) means the browser itself
// discarded it -- the user uninstalled, cleared site data, or the OS revoked
// permission -- so it's removed here rather than retried forever.
export async function sendPushToUser(userId, { title, body, url = '/' }) {
  if (!PUSH_ENABLED || !userId) return;
  const subs = await db('push_subscriptions').where({ user_id: userId });
  if (!subs.length) return;

  const payload = JSON.stringify({ title, body, url });
  await Promise.all(subs.map(async sub => {
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        payload
      );
    } catch (err) {
      if (err.statusCode === 404 || err.statusCode === 410) {
        await db('push_subscriptions').where({ id: sub.id }).delete().catch(() => {});
      } else {
        console.error(`Push send failed for user ${userId}, subscription ${sub.id}:`, err.message || err);
      }
    }
  }));
}
