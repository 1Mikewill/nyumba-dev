// Loaded before every other module via NODE_OPTIONS=--import=./server/instrument.js
// (set in package.json's dev/dev:backend/start scripts) -- this has to happen
// before express/pg/etc are imported anywhere in the app, since that's how
// Sentry's auto-instrumentation patches them. A plain top-of-file
// `import * as Sentry` inside server/index.js can't guarantee that ordering
// under ESM, where static imports all hoist together.
//
// No-ops entirely when SENTRY_DSN is unset (dev machines, CI, anyone who
// hasn't set one up yet) -- same "optional, stays disabled if unset" pattern
// as SMTP/Google/VAPID in .env.example, not a hard requirement to boot.
import 'dotenv/config';
import * as Sentry from '@sentry/node';

if (process.env.SENTRY_DSN) {
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    environment: process.env.NODE_ENV || 'development',
    // Errors: unsampled. Traces: 100% in dev (cheap, low volume), 20% in
    // production -- enough to catch real bottlenecks without burning through
    // the trial/free-tier span budget on every request.
    tracesSampleRate: process.env.NODE_ENV === 'production' ? 0.2 : 1.0,
  });
}

export { Sentry };
