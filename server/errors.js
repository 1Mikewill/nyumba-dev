import { Sentry } from './instrument.js';

// Every route in this codebase follows the same shape: catch its own error,
// log it, and hand back a plain 500. That's exactly the pattern that keeps
// an error from ever reaching Sentry -- its auto-instrumentation (wired up
// in instrument.js) only sees exceptions that escape all the way to
// Express's own unhandled-error path, not ones a route already caught and
// turned into a normal HTTP response. Call this from inside a catch block
// to get the same visibility a real crash would have, without changing how
// the route responds to its caller.
//
// No-ops the Sentry side when SENTRY_DSN is unset (dev machines, CI), same
// as instrument.js itself -- console.error still runs either way, so local
// dev doesn't lose anything by not having Sentry configured.
export function reportError(err, context = {}) {
  const { route, userId, ...extra } = context;
  if (process.env.SENTRY_DSN) {
    Sentry.captureException(err, {
      tags: route ? { route } : undefined,
      user: userId != null ? { id: String(userId) } : undefined,
      extra: Object.keys(extra).length ? extra : undefined,
    });
  }
  console.error(route ? `[${route}]` : '[error]', err);
}
