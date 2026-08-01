import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { db, initDB, initExtendedDB } from './db.js';
import { metaForPath, injectMeta, buildSitemapXml, buildRobotsTxt } from './seo.js';

import authRoutes        from './routes/auth.js';
import listingsRoutes    from './routes/listings.js';
import agentsRoutes      from './routes/agents.js';
import bookingsRoutes    from './routes/bookings.js';
import alertsRoutes      from './routes/alerts.js';
import enquiriesRoutes   from './routes/enquiries.js';
import messagesRoutes    from './routes/messages.js';
import maintenanceRoutes from './routes/maintenance.js';
import crmRoutes        from './routes/crm.js';
import svcMktRoutes    from './routes/services_market.js';
import staysRoutes      from './routes/stays_ext.js';
import mpesaRoutes       from './routes/mpesa.js';
import landlordRoutes    from './routes/landlord.js';
import adminRoutes       from './routes/admin.js';
import savedPropertiesRoutes from './routes/saved-properties.js';
import recentlyViewedRoutes  from './routes/recently-viewed.js';
import requestsRoutes from './routes/requests.js';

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
app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors({ origin: PROD ? process.env.ALLOWED_ORIGIN : '*' }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Rate limiting
app.use('/api/', rateLimit({ windowMs: 15 * 60 * 1000, max: 300 }));
app.use('/api/auth/', rateLimit({ windowMs: 15 * 60 * 1000, max: 20 }));
app.use('/api/mpesa/', rateLimit({ windowMs: 60 * 1000, max: 30 }));

// ── Routes ───────────────────────────────────────────────────
app.use('/api/auth',        authRoutes);
app.use('/api/listings',    listingsRoutes);
app.use('/api/agents',      agentsRoutes);
app.use('/api/bookings',    bookingsRoutes);
app.use('/api/alerts',      alertsRoutes);
app.use('/api/enquiries',   enquiriesRoutes);
app.use('/api/messages',    messagesRoutes);
app.use('/api/maintenance', maintenanceRoutes);
app.use('/api/mpesa',       mpesaRoutes);
app.use('/api/crm',         crmRoutes);
app.use('/api/services/market', svcMktRoutes);
app.use('/api/stays/ext',   staysRoutes);
app.use('/api/landlord',    landlordRoutes);
app.use('/api/admin',       adminRoutes);
app.use('/api/saved-properties', savedPropertiesRoutes);
app.use('/api/recently-viewed',  recentlyViewedRoutes);
app.use('/api/requests', requestsRoutes);

// ── Health check ─────────────────────────────────────────────
app.get('/api/health', (_req, res) => res.json({
  status: 'ok', app: 'Nyumba Kenya Real Estate', version: '2.0.0',
  env: process.env.NODE_ENV, timestamp: new Date().toISOString(),
}));

// ── SEO: sitemap + robots (available in every env -- cheap, no build
// artifact dependency, and dev only ever matters for local curl checks
// since crawlers never hit a dev server) ───────────────────────
app.get('/sitemap.xml', (req, res) => {
  const siteOrigin = `${req.protocol}://${req.get('host')}`;
  res.type('application/xml').send(buildSitemapXml(siteOrigin));
});
app.get('/robots.txt', (req, res) => {
  const siteOrigin = `${req.protocol}://${req.get('host')}`;
  res.type('text/plain').send(buildRobotsTxt(siteOrigin));
});

// ── Serve frontend in production ─────────────────────────────
// index.html is read once at boot and meta/OG/JSON-LD tags are injected
// per-request based on the URL, mirroring updatePageMeta()'s client-side
// logic (see server/seo.js) so a crawler and a browser never disagree.
if (PROD) {
  const dist = path.join(__dirname, '..', 'dist');
  const indexHtmlTemplate = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
  app.use(express.static(dist, { index: false }));
  app.get('*', (req, res) => {
    const siteOrigin = `${req.protocol}://${req.get('host')}`;
    const meta = metaForPath(req.path);
    res.type('html').send(injectMeta(indexHtmlTemplate, meta, siteOrigin));
  });
}

// ── Start ────────────────────────────────────────────────────
async function start() {
  await initDB();
  await initExtendedDB();
  server = app.listen(PORT, () => {
    console.log(`\n🏠 Nyumba API  →  http://localhost:${PORT}`);
    console.log(`   Health      →  http://localhost:${PORT}/api/health`);
    console.log(`   M-Pesa STK  →  POST http://localhost:${PORT}/api/mpesa/stk\n`);
  });
}

// Only auto-start (bind a port, run migrations) when this file is the actual
// entry point -- lets tests `import { app } from './server/index.js'` and
// drive it directly with supertest, without a real listening server.
import { fileURLToPath as _f2p } from 'url';
if (process.argv[1] && _f2p(import.meta.url) === process.argv[1]) {
  start();
}

export { app };
