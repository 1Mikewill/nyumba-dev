import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { db, initDB, initExtendedDB } from './db.js';
import { injectMeta, buildSitemapXml, buildRobotsTxt } from './seo.js';
import { resolvePage, sitemapEntries, appPageIds } from './site-render.js';
import { HOME } from '../shared/site-pages.js';
import { LEGAL_PAGES, renderLegalPage } from './legalPages.js';
import { reportError } from './errors.js';
import { releaseMaturedHolds } from './ledger.js';
import { checkVideoLinks } from './videoTrust.js';
import { chargeLandlordSubscriptions, reconcilePendingStk } from './routes/mpesa.js';
import { expireUnpaidStays, completeFinishedStays } from './stayCancellation.js';
import { sendAutomaticRentReminders } from './tenantMessaging.js';
import { initSockets } from './sockets/index.js';
import newsRoutes from './routes/news.js';
import { sendQueuedBroadcasts } from './broadcasts.js';
import { isSensitivePath } from './security-paths.js';

import authRoutes        from './routes/auth.js';
import listingsRoutes    from './routes/listings.js';
import propertiesRoutes  from './routes/properties.js';
import agentsRoutes      from './routes/agents.js';
import avatarRoutes      from './routes/avatars.js';
import videoReportRoutes from './routes/video-reports.js';
import bookingsRoutes    from './routes/bookings.js';
import enquiriesRoutes   from './routes/enquiries.js';
import messagesRoutes, { setMessagesSocketIO } from './routes/messages.js';
import maintenanceRoutes from './routes/maintenance.js';
import crmRoutes        from './routes/crm.js';
import agentIdRoutes    from './routes/agent-id.js';
import svcMktRoutes, { setBookingSocketIO } from './routes/services_market.js';
import portfolioRoutes  from './routes/provider-portfolio.js';
import opsRoutes, { setOpsSocketIO } from './routes/ops.js';
import staysRoutes      from './routes/stays_ext.js';
import geocodeRoutes    from './routes/geocode.js';
import mpesaRoutes       from './routes/mpesa.js';
import paybillRoutes, { processQueuedPaybillReceipts } from './routes/mpesa-c2b.js';
import jengaIpnRoutes from './routes/jenga-ipn.js';
import kcbIpnRoutes from './routes/kcb-ipn.js';
import landlordBankRoutes from './routes/landlord-bank.js';
import payoutsRoutes     from './routes/payouts.js';
import landlordRoutes    from './routes/landlord.js';
import landlordMpesaRoutes from './routes/landlord-mpesa.js';
import tenantMessagesRoutes from './routes/tenant-messages.js';
import tenantInvitesRoutes from './routes/tenant-invites.js';
import myTenancyRoutes from './routes/my-tenancy.js';
import adminRoutes, { setAdminDecisionSocketIO } from './routes/admin/index.js';
import savedPropertiesRoutes from './routes/saved-properties.js';
import recentlyViewedRoutes  from './routes/recently-viewed.js';
import requestsRoutes from './routes/requests.js';
import notificationsRoutes from './routes/notifications.js';
import pushRoutes from './routes/push.js';
import platformRoutes from './routes/platform.js';
import billingRoutes from './routes/billing.js';
import facilitiesRoutes from './routes/facilities.js';
import metaRoutes from './routes/meta.js';
import whatsappRoutes from './routes/whatsapp.js';
import { retryFailedMetaEvents } from './metaLeads.js';
import { processCapiQueue } from './capi.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app  = express();
const PORT = process.env.PORT || 3001;
const PROD = process.env.NODE_ENV === 'production';
let server;

// Once uncaughtException/unhandledRejection fire, Node's own state (event loop,
// open handles) is no longer trustworthy — resuming as if nothing happened risks
// silent corruption. So we log the real error (previously lost the moment the
// process died), then exit on purpose and let nodemon/PM2 restart us clean.
function crashSafely(kind, err) {
  console.error(`\n[FATAL] ${kind} — ${new Date().toISOString()}`);
  console.error(err);
  const forceExit = setTimeout(() => process.exit(1), 5000);
  Promise.allSettled([
    server ? new Promise(resolve => server.close(resolve)) : Promise.resolve(),
    db.destroy(),
  ]).finally(() => {
    clearTimeout(forceExit);
    process.exit(1);
  });
}
process.on('uncaughtException', err => crashSafely('Uncaught exception', err));
process.on('unhandledRejection', reason => crashSafely('Unhandled rejection', reason));

// ── Security ────────────────────────────────────────────────
// Fail closed, not open: an unset ALLOWED_ORIGIN must never silently widen to
// "allow any origin" in production -- the cors package treats a falsy origin
// the same as '*', so this has to be an explicit boot-time assertion.
if (PROD && !process.env.ALLOWED_ORIGIN) {
  throw new Error('ALLOWED_ORIGIN must be set in production (refusing to fall back to an open CORS policy).');
}
app.set('trust proxy', PROD ? 1 : false); // rate limiting keys on req.ip -- wrong without this behind any real reverse proxy/load balancer

// Render gives every web service a permanent <name>.onrender.com URL that
// keeps working even after a custom domain is attached -- there's no platform
// setting to disable it (confirmed against Render's own support guidance).
// Left alone, that's a second live hostname for the whole app: a minor
// duplicate-content/SEO surface, and a real (if not security-critical) UX
// trap -- this app's auth is a JWT held client-side (no cookies at all, see
// server/middleware/auth.js), which localStorage scopes per-origin same as a
// cookie would be, so a user who signs in on the .onrender.com URL gets a
// token trapped there and appears signed out the moment they visit the real
// domain. Reuses ALLOWED_ORIGIN as the one source of truth for which
// hostname is canonical, rather than hardcoding the domain a second time.
if (PROD) {
  const canonicalHost = new URL(process.env.ALLOWED_ORIGIN).host;
  app.use((req, res, next) => {
    // Render's own health checker (render.yaml healthCheckPath) hits the
    // container directly, not through the canonical hostname -- redirecting
    // it here would read as a failed check, not a 200, and risk Render
    // treating a perfectly healthy deploy as down.
    if (req.path === '/api/health') return next();
    // req.secure reflects X-Forwarded-Proto (reliable here since 'trust
    // proxy' is already set above, specifically because the host's reverse
    // proxy sits in front of this app) -- added after finding the host
    // itself serves plain http:// directly instead of redirecting it: a
    // .htaccess rule meant to enforce this turned out to have no effect at
    // all on this host (confirmed: it was also supposed to 403 dotfiles,
    // and didn't -- see the sensitive-path block below), so this is the one
    // layer actually confirmed to run on every request.
    if (req.get('host') !== canonicalHost || !req.secure) {
      return res.redirect(301, `https://${canonicalHost}${req.originalUrl}`);
    }
    next();
  });

  // See security-paths.js's own header comment for why this host-level rule
  // (meant to 403 dotfiles/sensitive extensions) turned out to have no
  // effect, and why this Express-level check is the real enforcement point,
  // not a backup for one.
  app.use((req, res, next) => {
    if (req.path === '/api/health') return next();
    if (isSensitivePath(req.path)) return res.status(404).end();
    next();
  });
}
// crossOriginOpenerPolicy: helmet defaults to 'same-origin', which severs the
// popup-to-opener link Google Identity Services needs for its Sign-In-With-Google
// handshake -- breaks the button with a misleading "origin not allowed" log line
// even when the origin is correctly configured. 'same-origin-allow-popups' is
// Google's own documented recommendation: keeps the cross-window attack
// protection, just permits this one opener relationship.
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
}));
app.use(cors({ origin: PROD ? process.env.ALLOWED_ORIGIN : '*' }));
// Meta's webhook signature (X-Hub-Signature-256) is an HMAC of the exact
// bytes Meta sent, so this one route keeps its raw body; express.json below
// skips a body that's already been read.
app.use('/api/meta/webhook', express.raw({ type: '*/*', limit: '2mb' }));
// Equity (Jenga) notices are recorded exactly as sent, whatever their format,
// while we learn what that format is.
app.use('/api/jenga/ipn', express.raw({ type: '*/*', limit: '32kb' }));
app.use('/api/kcb/ipn', express.raw({ type: '*/*', limit: '32kb' }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Rate limiting
// Overridable so a heavy local/CI end-to-end run (a single clean pass of a
// large Playwright suite can itself approach this ceiling, purely from real
// page loads and dashboard interactions) can raise it for that context
// without ever touching the real, unset-by-default production value.
// Meta's webhook is exempt: every lead for every agent arrives from Meta's
// own servers, and a burst of leads must never be turned away (Meta would
// only retry them later). It's protected by its signature check instead.
app.use('/api/', rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.API_RATE_LIMIT_MAX) || 300,
  skip: req => req.path === '/meta/webhook',
}));
// Scoped to the actual credential-guessing/abuse-sensitive endpoints, not the
// whole /api/auth/ prefix -- GET/PUT /api/auth/me already require a valid JWT
// (requireAuth), so there's no brute-force surface there for this limiter to
// protect; it previously just throttled routine session-hydration checks that
// fire on every page load, which a heavy legitimate session (many tabs, a
// flaky network causing retries) could trip for no security benefit.
// Overridable for the same reason as the general limiter above -- a test run
// that adds coverage across all five of these routes (register, login,
// forgot-password, reset-password, google) shares one budget on this one
// limiter instance, and can approach the real default on its own.
const authRateLimit = rateLimit({ windowMs: 15 * 60 * 1000, max: Number(process.env.AUTH_RATE_LIMIT_MAX) || 20 });
['register', 'login', 'forgot-password', 'reset-password', 'google'].forEach(p => app.use(`/api/auth/${p}`, authRateLimit));
// Per-IP, not global (express-rate-limit's default keyGenerator). This was
// the one limiter of the three left hardcoded rather than overridable --
// deliberately, at the time, as a hard safety rail on top of requireAuth
// against the C2 vulnerability (unauthenticated STK pushes at strangers).
// Now that C2 is closed by auth itself, this is really just abuse/cost
// control like the other two, and being non-overridable only meant a
// legitimate high-volume test run (a concurrency stress test, say) had no
// way to raise it -- the same problem the two limiters above already solve.
app.use('/api/mpesa/', rateLimit({ windowMs: 60 * 1000, max: Number(process.env.MPESA_RATE_LIMIT_MAX) || 30 }));

// ── Routes ───────────────────────────────────────────────────
app.use('/api/auth',        authRoutes);
app.use('/api/listings',    listingsRoutes);
app.use('/api/properties',  propertiesRoutes);
app.use('/api/facilities',  facilitiesRoutes);
app.use('/api/agents',      agentsRoutes);
app.use('/api/avatars',     avatarRoutes);
app.use('/api/video-reports', videoReportRoutes);
app.use('/api/bookings',    bookingsRoutes);
app.use('/api/enquiries',   enquiriesRoutes);
app.use('/api/messages',    messagesRoutes);
app.use('/api/maintenance', maintenanceRoutes);
app.use('/api/mpesa',       mpesaRoutes);
app.use('/api/paybill',     paybillRoutes);
app.use('/api/jenga/', rateLimit({ windowMs: 60 * 1000, max: Number(process.env.JENGA_RATE_LIMIT_MAX) || 60 }));
app.use('/api/jenga',       jengaIpnRoutes);
app.use('/api/kcb/', rateLimit({ windowMs: 60 * 1000, max: Number(process.env.KCB_RATE_LIMIT_MAX) || 60 }));
app.use('/api/kcb',         kcbIpnRoutes);
app.use('/api/payouts',     payoutsRoutes);
app.use('/api/landlord/mpesa', landlordMpesaRoutes);
app.use('/api/landlord/bank', landlordBankRoutes);
app.use('/api/landlord/tenant-messages', tenantMessagesRoutes);
app.use('/api/tenant-invites', tenantInvitesRoutes);
app.use('/api/my-tenancy', myTenancyRoutes);
app.use('/api/crm',         crmRoutes);
app.use('/api/agent-id',    agentIdRoutes);
app.use('/api/services/market', svcMktRoutes);
app.use('/api/services/market', portfolioRoutes); // /providers/:id/portfolio... -- a provider's work photos and video links
app.use('/api/stays/ext',   staysRoutes);
app.use('/api/geocode',     geocodeRoutes);
app.use('/api/landlord',    landlordRoutes);
app.use('/api/admin',       adminRoutes);
app.use('/api/saved-properties', savedPropertiesRoutes);
app.use('/api/recently-viewed',  recentlyViewedRoutes);
app.use('/api/requests', requestsRoutes);
app.use('/api/notifications', notificationsRoutes);
app.use('/api/push', pushRoutes);
app.use('/api/ops', opsRoutes);
app.use('/api/platform', platformRoutes);
app.use('/api/billing', billingRoutes);
app.use('/api/meta', metaRoutes);
app.use('/api/whatsapp', whatsappRoutes);
app.use('/api/news', newsRoutes);

// ── Health check ─────────────────────────────────────────────
// Used to just return "ok" unconditionally -- Render's own load balancer
// points at this route (render.yaml's healthCheckPath), so a server that's
// up but can't reach Postgres would have kept passing this check and kept
// receiving real traffic it could only fail. Actually pinging the DB is
// what makes this check mean anything. Guarded with our own short timeout
// rather than trusting knex's default 60s acquireConnectionTimeout -- a
// health check that takes up to a minute to report "down" defeats the
// point of having one.
app.get('/api/health', async (_req, res) => {
  const base = {
    app: 'OMARI Kenya Platform', version: '2.0.0',
    env: process.env.NODE_ENV, timestamp: new Date().toISOString(),
  };
  try {
    await Promise.race([
      db.raw('select 1'),
      new Promise((_, reject) => setTimeout(() => reject(new Error('DB health check timed out')), 3000)),
    ]);
    res.json({ ...base, status: 'ok', database: 'ok' });
  } catch (err) {
    res.status(503).json({ ...base, status: 'error', database: 'unreachable' });
  }
});

// ── SEO: sitemap + robots (available in every env -- cheap, no build
// artifact dependency, and dev only ever matters for local curl checks
// since crawlers never hit a dev server) ───────────────────────
app.get('/sitemap.xml', async (req, res) => {
  const siteOrigin = `${req.protocol}://${req.get('host')}`;
  try {
    res.type('application/xml').send(buildSitemapXml(siteOrigin, await sitemapEntries(db)));
  } catch (err) {
    // An error, not a short list: a crawler keeps the last good copy.
    reportError(err, { route: 'GET /sitemap.xml' });
    res.status(503).type('text/plain').send('Sitemap unavailable, try again later');
  }
});
app.get('/robots.txt', (req, res) => {
  const siteOrigin = `${req.protocol}://${req.get('host')}`;
  res.type('text/plain').send(buildRobotsTxt(siteOrigin));
});

// ── Legal pages: /privacy, /terms, /data-deletion as plain HTML, in every
// env, so Meta's app settings and anyone without JavaScript can read them.
app.get(Object.keys(LEGAL_PAGES), (req, res) => {
  res.type('html').send(renderLegalPage(req.path));
});

// ── Serve frontend in production ─────────────────────────────
// index.html is read once at boot. Each address gets its own status, tags and
// readable content (server/site-render.js), so a crawler that can't run the
// app still gets the page.
export function servePages(target, indexHtmlTemplate) {
  const appPages = appPageIds(indexHtmlTemplate);
  target.get('*', async (req, res) => {
    const siteOrigin = `${req.protocol}://${req.get('host')}`;
    let page;
    try {
      page = await resolvePage(db, req.path, appPages);
    } catch (err) {
      // The app still opens. 503 tells crawlers to come back rather than
      // record a page with nothing on it.
      reportError(err, { route: 'GET page for crawlers' });
      page = { status: 503, meta: { title: HOME.title, desc: HOME.desc, url: req.path }, body: '' };
    }
    res.status(page.status).type('html').send(injectMeta(indexHtmlTemplate, page.meta, siteOrigin, page.body));
  });
}

if (PROD) {
  const dist = path.join(__dirname, '..', 'dist');
  const indexHtmlTemplate = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
  app.use(express.static(dist, { index: false }));
  servePages(app, indexHtmlTemplate);
}

// ── Start ────────────────────────────────────────────────────
async function start() {
  await initDB();
  await initExtendedDB();
  // WI-58 candidate fix, dev-only: 'localhost' is ambiguous on a dual-stack
  // machine (Node 17+ resolves it to IPv6 first), and Vite's dev proxy
  // (vite.config.js) now targets the literal IPv4 loopback address -- so
  // this has to actually be listening there too, or the two sides can
  // disagree about which stack they're talking over. Never applied in
  // production: binding only to 127.0.0.1 there would make the server
  // unreachable from outside the container (Render's own networking needs
  // every interface, not just loopback).
  const listenArgs = PROD ? [PORT] : [PORT, '127.0.0.1'];
  server = app.listen(...listenArgs, () => {
    console.log(`\n🏠 OMARI API  →  http://localhost:${PORT}`);
    console.log(`   Health      →  http://localhost:${PORT}/api/health`);
    console.log(`   M-Pesa STK  →  POST http://localhost:${PORT}/api/mpesa/stk\n`);
  });
  const socketIO = initSockets(server);
  setBookingSocketIO(socketIO);
  setMessagesSocketIO(socketIO);
  setOpsSocketIO(socketIO);
  setAdminDecisionSocketIO(socketIO);

  // Releases rent_payment (net_t_plus_1) and booking_payment (check_in) holds
  // once their maturity condition arrives. Hold periods here are measured in
  // days, not seconds, so an hourly in-process sweep is simple and sufficient
  // -- no cron dependency exists anywhere else in this repo. Caught per-tick
  // so one bad sweep (e.g. a transient DB blip) never becomes an uncaught
  // rejection that takes the whole server down.
  setInterval(() => {
    releaseMaturedHolds().catch(err => console.error('releaseMaturedHolds sweep failed:', err.message));
    chargeLandlordSubscriptions().catch(err => console.error('chargeLandlordSubscriptions sweep failed:', err.message));
    completeFinishedStays().catch(err => console.error('completeFinishedStays sweep failed:', err.message));
    // Only for landlords who turned automatic rent reminders on; quiet
    // outside 08:00-20:00 Nairobi time (see server/tenantMessaging.js).
    sendAutomaticRentReminders().catch(err => console.error('sendAutomaticRentReminders sweep failed:', err.message));
    // A small batch of linked videos each hour, so each is re-checked about
    // weekly (server/videoTrust.js).
    checkVideoLinks(db).catch(err => console.error('checkVideoLinks sweep failed:', err.message));
  }, 60 * 60 * 1000);
  setInterval(() => {
    processQueuedPaybillReceipts().catch(err => console.error('processQueuedPaybillReceipts sweep failed:', err.message));
  }, 15 * 1000);
  // Meta lead notifications a Graph or token problem left unfiled.
  // Payment prompts whose result never arrived or couldn't be confirmed yet.
  setInterval(() => {
    // Payments first, so a stay paid at the last minute isn't released.
    reconcilePendingStk().catch(err => console.error('reconcilePendingStk sweep failed:', err.message))
      .then(() => expireUnpaidStays()).catch(err => console.error('expireUnpaidStays sweep failed:', err.message));
  }, 60 * 1000);
  setInterval(() => {
    retryFailedMetaEvents(db).catch(err => console.error('retryFailedMetaEvents sweep failed:', err.message));
  }, 5 * 60 * 1000);
  // Admin messages to many users, a few at a time (server/broadcasts.js).
  setInterval(() => {
    sendQueuedBroadcasts().catch(err => console.error('sendQueuedBroadcasts sweep failed:', err.message));
  }, 20 * 1000);
  // CRM progress reported back to Meta (off unless META_CAPI_* is set).
  setInterval(() => {
    processCapiQueue(db).catch(err => console.error('processCapiQueue sweep failed:', err.message));
  }, 60 * 1000);
}

// Only auto-start (bind a port, run migrations) when this file is the actual
// entry point -- lets tests `import { app } from './server/index.js'` and
// drive it directly with supertest, without a real listening server.
import { fileURLToPath as _f2p } from 'url';
if (process.argv[1] && _f2p(import.meta.url) === process.argv[1]) {
  start();
}

export { app, start };
