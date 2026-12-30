import { Router } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { v2 as cloudinary } from 'cloudinary';
import { db } from '../db.js';
import { can } from '../owner.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { isValidKenyanPhone } from '../phone.js';
import { releaseEntriesForSource, postLedgerTransaction } from '../ledger.js';
import { reportError } from '../errors.js';
import { csvRow, sendCsv } from '../csv.js';
import { normalizeProviderStartingPrice, PROVIDER_PRICE_UNITS } from '../../shared/provider-pricing.js';
import { SKILL_CATEGORIES, SKILL_OPTIONS, normalizeSkill, normalizeSkills, skillsInCategory } from '../../shared/service-skills.js';
import { DEFAULT_RADIUS_KM, WIDEN_KM, parsePoint } from '../../shared/near-me.js';
import { jobPosition } from '../jobPosition.js';
import { readProviderBase } from '../providerLocation.js';
import { sniffImageType } from './avatars.js';
import {
  identityUpload, checkIdentityFiles, saveIdentityFiles, removeIdentityFiles,
  parseIdentityFiles, publicFileList, sendIdentityFile,
} from '../identityDocs.js';
import { PROVIDER_DOC_TYPES, providerDocSlot, providerDocsComplete } from '../../shared/provider-documents.js';
import {
  withEmergency, checkRange, parseKes, parseYearsExperience, REVIEW_MAX_LENGTH, REVIEW_REPLY_MAX_LENGTH,
} from '../../shared/service-pricing.js';
import { planForUser } from '../billing.js';
import { notifyUser } from '../notify.js';
import { maintenanceForBooking, onRepairBooked, onBookingCompleted, onBookingCancelled } from '../maintenanceBookings.js';
import { isCommitmentDeposit, serviceDepositsEnabled, settleCommitmentDeposit } from '../serviceDeposits.js';
import { clientCancelRefundsDeposit, depositFreeCancelUntil } from '../../shared/service-deposit.js';

const router = Router();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..', '..');

// WI-46: deposit_amount is a flat, per-category anti-no-show filter fee --
// deliberately well under that category's own rate_min, since it is not job
// payment. Charged once at request time on an open booking (no
// service_item_id); the real job cost is only known once the provider
// actually quotes it. Module-level so both GET /categories and POST
// /bookings (the deposit lookup) share one definition.
const SERVICE_CATEGORIES = [
  { id: 'cleaning',    icon: '🧹', name: 'Cleaning',          desc: 'Move-in/out, deep clean, housekeeping',  rate_min: 800,  rate_max: 2500,  deposit_amount: 150 },
  { id: 'plumbing',    icon: '🔧', name: 'Plumbing',           desc: 'Repairs, installations, emergency',      rate_min: 1500, rate_max: 4000,  deposit_amount: 200 },
  { id: 'electrical',  icon: '⚡', name: 'Electrical',         desc: 'Wiring, fault detection, installations', rate_min: 1800, rate_max: 5000,  deposit_amount: 200 },
  { id: 'carpentry',   icon: '🔨', name: 'Carpentry',          desc: 'Custom furniture, wardrobes, repairs',   rate_min: 2000, rate_max: 5000,  deposit_amount: 250 },
  { id: 'painting',    icon: '🎨', name: 'Painting',           desc: 'Interior, exterior, feature walls',      rate_min: 1500, rate_max: 4000,  deposit_amount: 200 },
  { id: 'landscaping', icon: '🌿', name: 'Landscaping',        desc: 'Garden design, lawn care, trees',        rate_min: 1200, rate_max: 3500,  deposit_amount: 150 },
  { id: 'security',    icon: '🔒', name: 'Security Systems',   desc: 'CCTV, alarms, access control',           rate_min: 2500, rate_max: 15000, deposit_amount: 300 },
  { id: 'pest',        icon: '🐛', name: 'Pest Control',       desc: 'Termites, rodents, fumigation',          rate_min: 2800, rate_max: 6000,  deposit_amount: 250 },
  { id: 'pool',        icon: '🏊', name: 'Pool Maintenance',   desc: 'Cleaning, chemicals, pump service',      rate_min: 1800, rate_max: 4000,  deposit_amount: 200 },
  { id: 'moving',      icon: '🚛', name: 'Moving & Removals',  desc: 'Packing, transport, unpacking',          rate_min: 3000, rate_max: 12000, deposit_amount: 300 },
];

// A provider's skills use the profile picker's values (service-skills.js),
// which name three categories differently from SERVICE_CATEGORIES above.
const SKILL_TO_CATEGORY = { pest_control: 'pest', security_cctv: 'security', pool_maintenance: 'pool' };

// The typical price range for a provider's first skill that has one, shown
// on their card only when they haven't set a starting price of their own.
// Skills typed at sign-up are free text ("Pest Control"), so they're
// normalized to the picker's snake_case form before matching.
export function priceHintForSkills(skills) {
  const list = Array.isArray(skills) ? skills : [];
  for (const raw of list) {
    const key = String(raw || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    const category = SERVICE_CATEGORIES.find(c => c.id === (SKILL_TO_CATEGORY[key] || key));
    if (category) return { category: category.id, min: category.rate_min, max: category.rate_max };
  }
  return null;
}

function withPriceHint(provider) {
  return { ...provider, price_hint: priceHintForSkills(provider.skills) };
}
// TESTING SWITCH. While SERVICE_DEPOSIT_OVERRIDE_KES is set to a whole number
// of shillings (1 or more), every open booking asks for that deposit instead
// of its category's figure, so a real-money payment can be tried for a few
// shillings. Remove the setting and the normal amounts return, with no
// release needed. Anything that is not a whole number of 1 or more is ignored
// rather than guessed at. Bookings already made keep the deposit they were
// created with.
export function serviceDepositFor(category) {
  const raw = process.env.SERVICE_DEPOSIT_OVERRIDE_KES;
  if (raw !== undefined && raw !== '' && /^[0-9]+$/.test(String(raw).trim())) {
    const override = Number(raw);
    if (override >= 1) return override;
  }
  return category?.deposit_amount ?? DEFAULT_DEPOSIT_AMOUNT;
}
const DEFAULT_DEPOSIT_AMOUNT = 200; // a category not in the list above (shouldn't happen from the real UI) still gets a real, if generic, filter fee

// Provider-services (catalog item) photos are public marketplace images --
// unlike the private verification documents below, these go through
// Cloudinary, same pattern as server/routes/properties.js/listings.js.
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});
const uploadItemPhotos = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });
function uploadToCloudinary(buffer, folder) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream({ folder }, (err, result) => {
      if (err) reject(err); else resolve(result);
    });
    stream.end(buffer);
  });
}

// Provider verification documents used to be written here; new uploads go
// through server/identityDocs.js (private, type-checked). The folder is kept
// so older files can still be found and removed. The allowed types below are
// also what dispute evidence accepts.
const PROVIDER_VERIFICATION_UPLOAD_DIR = path.join(ROOT, 'data', 'uploads', 'provider-verifications');
const PROVIDER_VERIFICATION_ALLOWED_MIME = new Set([
  'application/pdf', 'image/jpeg', 'image/png',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);

// Set once at server boot (server/index.js) so a completed HTTP status
// transition below can also push a live 'booking:status' event to anyone
// watching this booking's tracking map. Stays null under the test suite
// (which imports `app` directly and never calls start()/initSockets) --
// every emit is optional-chained so that's a silent no-op, not a crash.
let io = null;
export function setBookingSocketIO(ioInstance) { io = ioInstance; }

function svcRef() {
  return 'SVC-' + Date.now().toString(36).toUpperCase();
}

// ── PROVIDERS ──────────────────────────────────────────────────────────────

// Starting thresholds for "Top Pro" -- benchmarked against Thumbtack's own
// published criteria (real review volume + a real response/quality bar,
// recalculated periodically, never a flag a pro sets for themselves).
// sp.top_pro exists in the schema but nothing has ever set it true, so
// trusting it returned zero providers forever; computed from real,
// already-live rating/jobs_completed instead. Tune once there's enough real
// data to know what "top" actually looks like on this platform.
const TOP_PRO_MIN_RATING = 4.5;
const TOP_PRO_MIN_JOBS = 10;

// ── Availability ──
// Two separate things stop a provider being booked:
//   - sp.available, the provider's own switch (the dashboard's "Turn off
//     availability"). While it's off, new requests are refused; bookings
//     already confirmed carry on.
//   - an active job. A provider takes one job at a time, so they count as
//     booked from the moment a booking is confirmed (the customer approves
//     their quote, or they accept a catalog-item booking) until it is
//     completed or cancelled. While booked, new requests are refused and a
//     second booking can't be confirmed; requests sent before that wait (or
//     can be cancelled as before) until the job is done.
// Unavailable and busy providers still appear in the public list, marked as
// such, so customers can see them and come back -- they just can't book.
const ACTIVE_JOB_STATUSES = ['confirmed', 'in_progress'];

function activeJobQuery(conn, providerId) {
  return conn('service_bookings').where({ provider_id: providerId }).whereIn('status', ACTIVE_JOB_STATUSES);
}

// Refuses to confirm a booking while the same provider has another active
// job. Locks the provider row first so two confirmations racing for the same
// provider can't both see "no active job" and both go through.
async function assertProviderFreeToConfirm(trx, booking, message) {
  if (!booking.provider_id) return;
  await trx('service_providers').where({ id: booking.provider_id }).forUpdate().first();
  const other = await activeJobQuery(trx, booking.provider_id).whereNot({ id: booking.id }).first('id');
  if (other) {
    const err = new Error(message);
    err.status = 409;
    err.code = 'provider_busy';
    throw err;
  }
}

// Every spelling a stored skill can have for these real skill values: the
// value itself and its label, lowercased. Unknown text (an "Other" skill)
// matches itself.
function skillSpellings(values) {
  const out = new Set();
  for (const v of values) {
    if (!v) continue;
    out.add(String(v).toLowerCase());
    const known = SKILL_OPTIONS.find(o => o.value === v);
    if (known) out.add(known.label.toLowerCase());
  }
  return [...out];
}

function whereHasSkill(query, values) {
  const spellings = skillSpellings(values);
  if (!spellings.length) return query.whereRaw('false');
  return query.whereRaw(
    `EXISTS (SELECT 1 FROM json_array_elements_text(CASE WHEN json_typeof(sp.skills) = 'array' THEN sp.skills ELSE '[]'::json END) AS s(v) WHERE lower(trim(s.v)) = ANY(?))`,
    [spellings],
  );
}

// Everything a visitor may see about a provider. The table also holds their
// live job position, where they work from and how far they travel, which must
// never leave the server: add a column here only if it is meant to be public.
const PUBLIC_PROVIDER_COLUMNS = [
  'id', 'user_id', 'name', 'phone', 'skills', 'location', 'rating', 'review_count', 'jobs_completed',
  'verified', 'top_pro', 'subscription_tier', 'hourly_rate', 'starting_price', 'price_unit',
  'years_experience', 'bio', 'available', 'created_at',
];

// Verified providers with what their card needs, before any filter or order.
function publicProviders() {
  return db('service_providers as sp')
    .leftJoin('users as u', 'sp.user_id', 'u.id')
    .where({ 'sp.verified': true })
    .select(PUBLIC_PROVIDER_COLUMNS.map(c => `sp.${c}`))
    .select('u.email', 'u.avatar_url', // email is needed for the real contact links (WhatsApp/SMS/Email use sp.phone directly)
      db.raw('EXISTS (SELECT 1 FROM service_bookings sb WHERE sb.provider_id = sp.id AND sb.status = ANY(?)) AS busy', [ACTIVE_JOB_STATUSES]),
      // Portfolio counts for the card's "work photos / videos" button
      // (routes/provider-portfolio.js). Only verified providers are listed
      // here, the same ones whose portfolios are public.
      db.raw("(SELECT count(*) FROM provider_portfolio pp WHERE pp.provider_id = sp.id AND pp.kind = 'photo')::int AS portfolio_photos"),
      db.raw("(SELECT count(*) FROM provider_portfolio pp WHERE pp.provider_id = sp.id AND pp.kind = 'video_link')::int AS portfolio_videos"));
}

function badCategory(category) {
  return category && !SKILL_CATEGORIES.includes(category) ? `category must be one of: ${SKILL_CATEGORIES.join(', ')}` : null;
}

function filterProviders(query, { skill, category, q, top_pro }) {
  if (top_pro) query = query.where('sp.rating', '>=', TOP_PRO_MIN_RATING).andWhere('sp.jobs_completed', '>=', TOP_PRO_MIN_JOBS);
  if (q) query = query.whereLike('sp.name', `%${q}%`);
  // sp.skills is a json column -- Postgres has no LIKE operator for json, so
  // match against its text representation instead (a real, live 500 this
  // fixed: whereLike() only ever worked under this project's earlier SQLite
  // mode, where a json column silently degrades to text).
  // A skill or a whole category matches a provider whose skills list holds
  // that exact skill (shared/service-skills.js) -- by its value or, for
  // skills saved before sign-up used the pickers, its label in any case.
  // It used to be a substring match on the list's JSON text, and the
  // Book tab's category chips didn't filter at all.
  if (skill) query = whereHasSkill(query, [normalizeSkill(skill)]);
  if (category) query = whereHasSkill(query, skillsInCategory(category));
  return query;
}

// The provider's live fixed-price services, for the card: how many and the
// cheapest, so a customer can see there's a set price to book at.
async function providerCards(rows) {
  const ids = rows.map(r => r.id);
  const services = ids.length
    ? await db('provider_services').whereIn('provider_id', ids).where({ status: 'live' })
      .groupBy('provider_id').select('provider_id').count('id as n').min('price as from_price')
    : [];
  return rows.map(r => {
    const svc = services.find(x => x.provider_id === r.id);
    return withPriceHint({ ...r, services_count: svc ? Number(svc.n) : 0, services_from: svc ? Number(svc.from_price) : null });
  });
}

// GET /api/services/market/providers
router.get('/providers', async (req, res) => {
  try {
    const { location, limit = 30 } = req.query;
    const invalid = badCategory(req.query.category);
    if (invalid) return res.status(400).json({ error: invalid });
    let query = filterProviders(publicProviders(), req.query)
      // Bookable providers first, then providers on a job, then providers who
      // switched themselves off. Within each, created_at is a tiebreaker
      // (WI-59): with no secondary sort, a tie at rating 0 -- which every
      // never-reviewed provider starts at, and a lot of providers end up
      // permanently stuck at if they only ever get approved and never
      // actually reviewed -- resolves in arbitrary database row order. A
      // newly-approved provider isn't guaranteed to land in the first `limit`
      // rows among a large enough tie, even though it's correctly verified
      // and available. Newest-first among ties means a fresh approval is
      // reliably visible immediately, not dependent on how many other
      // zero-rated providers happen to already exist.
      // A provider with no reviews yet counts as 5.0 (shared/service-pricing.js).
      .orderByRaw('sp.available DESC, busy ASC, (CASE WHEN coalesce(sp.review_count, 0) = 0 THEN 5.0 ELSE sp.rating END) DESC, sp.created_at DESC')
      .limit(Number(limit));
    if (location) query = query.where('sp.location', location);
    res.json(await providerCards(await query));
  } catch (err) { reportError(err, { route: 'GET /api/services/market/providers', userId: req.user?.id }); res.status(500).json({ error: err.message }); }
});

// GET /api/services/market/providers/near?lat=&lng= (plus skill, category, q, top_pro)
// Providers taking jobs who cover that spot, nearest first (anyone on a job
// comes after those who are free). When nobody covers it, the closest ones
// within WIDEN_KM come back with widened: true so the app can say so.
// distance_km is a whole number between two rounded positions.
router.get('/providers/near', async (req, res) => {
  try {
    const at = parsePoint(req.query.lat, req.query.lng);
    if (!at) return res.status(400).json({ error: 'Choose a place in Kenya' });
    const invalid = badCategory(req.query.category);
    if (invalid) return res.status(400).json({ error: invalid });
    const km = `(6371 * acos(least(1, greatest(-1,
      sin(radians(?::float8)) * sin(radians(sp.base_lat::float8))
      + cos(radians(?::float8)) * cos(radians(sp.base_lat::float8)) * cos(radians(sp.base_lng::float8) - radians(?::float8))))))`;
    const from = [at.lat, at.lat, at.lng];
    const nearest = (within, args, most) => filterProviders(publicProviders(), req.query)
      .where('sp.available', true).whereNotNull('sp.base_lat').whereNotNull('sp.base_lng')
      .select(db.raw(`round(${km})::int AS distance_km`, from))
      .whereRaw(`${km} <= ${within}`, [...from, ...args])
      .orderByRaw(`busy ASC, ${km} ASC, sp.rating DESC, sp.id ASC`, from)
      .limit(most);
    let rows = await nearest('coalesce(sp.service_radius_km, ?)', [DEFAULT_RADIUS_KM], 30);
    const widened = rows.length === 0;
    if (widened) rows = await nearest('?', [WIDEN_KM], 10);
    res.json({ widened, providers: await providerCards(rows) });
  } catch (err) { reportError(err, { route: 'GET /api/services/market/providers/near' }); res.status(500).json({ error: err.message }); }
});

// GET /api/services/market/providers/me — caller's own provider profile.
// Includes every catalog item regardless of status (pending/live/rejected),
// unlike the public GET /providers/:id below which only shows live ones --
// same live-vs-mine split as properties.js's GET /:id vs GET /mine.
router.get('/providers/me', requireAuth, async (req, res) => {
  try {
    const provider = await db('service_providers').where({ user_id: req.user.id }).first();
    if (!provider) return res.status(404).json({ error: 'Not a provider' });
    const items = await db('provider_services').where({ provider_id: provider.id }).orderBy('created_at', 'desc');

    // WI-47: monthly_revenue/outstanding didn't exist for a provider anywhere
    // before this. monthly_revenue sums (deposit_amount + quoted_amount) for
    // every booking whose quote was approved this calendar month --
    // confirmed_at (set the moment status first reaches 'confirmed', below)
    // is what makes "this month" well-defined; a booking's own status can
    // move on to in_progress/completed later without confirmed_at changing.
    // This number is an estimate where it includes an open booking's
    // quoted_amount -- that portion is paid directly to the provider outside
    // the app, not verified by OMARI the way a catalog-item's full price or
    // the deposit itself are. outstanding sums deposit_amount for requests
    // still waiting on that deposit to be paid.
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const [{ monthly_revenue }] = await db('service_bookings')
      .where({ provider_id: provider.id })
      .where('confirmed_at', '>=', monthStart)
      .sum({ monthly_revenue: db.raw('coalesce(final_amount, coalesce(deposit_amount, 0) + coalesce(quoted_amount, 0))') });
    const [{ outstanding }] = await db('service_bookings')
      .where({ provider_id: provider.id, status: 'pending' })
      .whereNot('payment_status', 'paid')
      .sum({ outstanding: db.raw('coalesce(deposit_amount, 0)') });

    // The job (if any) that currently makes this provider unbookable -- see
    // ACTIVE_JOB_STATUSES. The dashboard's Availability card shows it.
    const activeJob = await activeJobQuery(db, provider.id)
      .orderBy('confirmed_at', 'asc')
      .first('id', 'reference', 'status', 'service_category', 'scheduled_at');

    res.json({
      ...provider, items, monthly_revenue: Number(monthly_revenue) || 0, outstanding: Number(outstanding) || 0,
      busy: !!activeJob, active_job: activeJob || null,
    });
  } catch (err) { reportError(err, { route: 'GET /api/services/market/providers/me', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// GET /api/services/market/providers/:id
router.get('/providers/:id', async (req, res) => {
  try {
    const provider = await db('service_providers').where({ id: req.params.id }).first(PUBLIC_PROVIDER_COLUMNS);
    if (!provider) return res.status(404).json({ error: 'Provider not found' });
    // Public reviews (2026-12-19): every rated job admin hasn't hidden, with
    // the reviewer's first name only and the provider's reply.
    const recent_reviews = (await db('service_bookings as sb')
      .leftJoin('users as u', 'sb.customer_id', 'u.id')
      .where({ 'sb.provider_id': provider.id, 'sb.review_hidden': false })
      .whereNotNull('sb.rating')
      .orderByRaw('coalesce(sb.reviewed_at, sb.updated_at) desc')
      .limit(20)
      .select('sb.id', 'sb.rating', 'sb.review', 'sb.service_category', 'sb.review_reply', 'sb.review_reply_at',
        db.raw('coalesce(sb.reviewed_at, sb.updated_at) as reviewed_at'), 'u.name as reviewer_name'))
      .map(({ reviewer_name, ...r }) => ({ ...r, reviewer: String(reviewer_name || 'Client').trim().split(/\s+/)[0] }));
    // Public view: only live items, fetched fresh rather than relying on any
    // client-side cache -- same reasoning as properties.js's GET /:id.
    const items = await db('provider_services').where({ provider_id: provider.id, status: 'live' });
    // busy only, never which job -- the customer side just needs to know the
    // provider can't take a booking right now.
    const busy = !!(await activeJobQuery(db, provider.id).first('id'));
    res.json({ ...withPriceHint(provider), busy, recent_reviews, items });
  } catch (err) { reportError(err, { route: 'GET /api/services/market/providers/:id', userId: req.user?.id }); res.status(500).json({ error: err.message }); }
});

// POST /api/services/market/providers — register as service provider
router.post('/providers', requireAuth, async (req, res) => {
  try {
    const { name, phone, skills, location, bio } = req.body;
    if (!name || !phone || !skills) {
      return res.status(400).json({ error: 'name, phone, and skills required' });
    }
    const pricing = normalizeProviderStartingPrice(req.body.starting_price, req.body.price_unit);
    if (pricing.error) return res.status(400).json({ error: pricing.error });
    // This phone is what the real Contact-a-provider WhatsApp/Call/SMS links
    // get built from -- required, so it also has to actually be a phone.
    if (!isValidKenyanPhone(phone)) {
      return res.status(400).json({ error: 'Please enter a valid Kenyan phone number' });
    }
    const experience = parseYearsExperience(req.body.years_experience);
    if (experience.error) return res.status(400).json({ error: experience.error });
    const existing = await db('service_providers').where({ user_id: req.user.id }).first();
    if (existing) return res.status(409).json({ error: 'Already registered as provider' });
    const base = await readProviderBase(req.body, { county: location });
    if (base.error) return res.status(400).json({ error: base.error });
    const [{ id }] = await db('service_providers').insert({
      user_id: req.user.id, name, phone,
      skills: JSON.stringify(normalizeSkills(skills)),
      location, bio, starting_price: pricing.starting_price, price_unit: pricing.price_unit,
      years_experience: experience.value, ...base.update,
    }).returning('id');
    res.status(201).json({ id, message: 'Provider profile created — pending verification', on_map: base.update.base_lat != null });
  } catch (err) { reportError(err, { route: 'POST /api/services/market/providers', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// PUT /api/services/market/providers/:id — update own profile
router.put('/providers/:id', requireAuth, async (req, res) => {
  try {
    const provider = await db('service_providers').where({ id: req.params.id }).first();
    if (!provider) return res.status(404).json({ error: 'Not found' });
    if (provider.user_id !== req.user.id && !can(req.user, 'services.manage')) {
      return res.status(403).json({ error: 'Not your profile' });
    }
    const allowed = ['bio','location','available','skills'];
    const update = {};
    allowed.forEach(k => { if (req.body[k] !== undefined) update[k] = req.body[k]; });
    if (req.body.years_experience !== undefined) {
      const experience = parseYearsExperience(req.body.years_experience);
      if (experience.error) return res.status(400).json({ error: experience.error });
      update.years_experience = experience.value;
    }
    // Starting price and unit are validated together. Sending starting_price
    // as null or '' clears it, so the card goes back to "Quote after viewing".
    // An old dashboard bundle that still sends hourly_rate updates the
    // starting price per hour instead of a column nothing displays any more.
    if (req.body.starting_price !== undefined || req.body.price_unit !== undefined) {
      const pricing = normalizeProviderStartingPrice(
        req.body.starting_price !== undefined ? req.body.starting_price : provider.starting_price,
        req.body.price_unit !== undefined ? req.body.price_unit : provider.price_unit,
      );
      if (pricing.error) return res.status(400).json({ error: pricing.error });
      Object.assign(update, pricing);
    } else if (req.body.hourly_rate !== undefined) {
      const pricing = normalizeProviderStartingPrice(req.body.hourly_rate, 'hour');
      if (pricing.error) return res.status(400).json({ error: pricing.error });
      Object.assign(update, pricing);
    }
    // sp.skills is a json column -- pg needs it pre-serialized, same as the
    // POST route above; nothing called this with an array until now, so this
    // 500 (invalid input syntax for type json) went undetected until then.
    if (update.skills !== undefined) {
      const skills = normalizeSkills(update.skills);
      if (!skills.length) return res.status(400).json({ error: 'Pick at least one service you offer' });
      update.skills = JSON.stringify(skills);
    }
    const base = await readProviderBase(req.body, { county: update.location ?? provider.location, existing: provider });
    if (base.error) return res.status(400).json({ error: base.error });
    Object.assign(update, base.update);
    if (Object.keys(update).length) await db('service_providers').where({ id: req.params.id }).update(update);
    const saved = { ...provider, ...update };
    res.json({ message: 'Profile updated', on_map: saved.base_lat != null });
  } catch (err) { reportError(err, { route: 'PUT /api/services/market/providers/:id', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// ── Provider catalog items (provider_services) ──────────────────────────
// A provider's bookable offerings -- mirrors properties.js's unit-type
// listing routes exactly (see that file). Not role-gated beyond requireAuth:
// anyone who can self-register as a provider (any role, see POST /providers
// above) can add items to their own profile, same openness as the profile
// itself.

// A fixed-price service a provider offers ("Fix a leaking tap, KES 1,500
// per job"). Checked the same way whether it's new or edited.
export const SERVICE_ITEM_UNITS = [...PROVIDER_PRICE_UNITS, 'session', 'event'];
const MAX_ITEM_PHOTOS = 10;
function serviceItemFields(body, partial) {
  const out = {};
  if (body.name !== undefined || !partial) {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name || name.length > 80) return { error: 'Give the service a name of up to 80 characters' };
    out.name = name;
  }
  if (body.description !== undefined) {
    const d = typeof body.description === 'string' ? body.description.trim() : '';
    if (d.length > 500) return { error: 'Keep the description under 500 characters' };
    out.description = d || null;
  }
  if (body.price !== undefined || !partial) {
    const price = Number(body.price);
    if (!(price > 0) || price > 10000000) return { error: 'Enter the price in KES' };
    out.price = Math.round(price);
  }
  if (body.rate_unit !== undefined || !partial) {
    const unit = body.rate_unit == null || body.rate_unit === '' ? 'job' : body.rate_unit;
    if (!SERVICE_ITEM_UNITS.includes(unit)) return { error: `rate_unit must be one of: ${SERVICE_ITEM_UNITS.join(', ')}` };
    out.rate_unit = unit;
  }
  if (body.capacity !== undefined) {
    const cap = body.capacity == null || body.capacity === '' ? null : Number(body.capacity);
    if (cap !== null && !(Number.isInteger(cap) && cap > 0 && cap <= 10000)) return { error: 'Capacity must be a whole number' };
    out.capacity = cap;
  }
  return { fields: out };
}

// POST /api/services/market/providers/:id/items — add a catalog item
router.post('/providers/:id/items', requireAuth, async (req, res) => {
  try {
    const provider = await db('service_providers').where({ id: req.params.id }).first();
    if (!provider) return res.status(404).json({ error: 'Provider not found' });
    if (provider.user_id !== req.user.id && !can(req.user, 'services.manage')) {
      return res.status(403).json({ error: 'Not your profile' });
    }
    if (!req.body.name || !req.body.price) return res.status(400).json({ error: 'name and price are required' });
    const checked = serviceItemFields(req.body, false);
    if (checked.error) return res.status(400).json({ error: checked.error });
    const [{ id }] = await db('provider_services').insert({
      provider_id: provider.id, ...checked.fields, status: 'pending',
    }).returning('id');
    res.status(201).json({ id, message: 'Item submitted for review' });
  } catch (err) { reportError(err, { route: 'POST /api/services/market/providers/:id/items', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// PUT /api/services/market/providers/:id/items/:itemId — update an item
router.put('/providers/:id/items/:itemId', requireAuth, async (req, res) => {
  try {
    const provider = await db('service_providers').where({ id: req.params.id }).first();
    if (!provider) return res.status(404).json({ error: 'Provider not found' });
    if (provider.user_id !== req.user.id && !can(req.user, 'services.manage')) {
      return res.status(403).json({ error: 'Not your profile' });
    }
    const item = await db('provider_services').where({ id: req.params.itemId, provider_id: provider.id }).first();
    if (!item) return res.status(404).json({ error: 'Item not found' });
    // Photos only change through the upload route below (which checks every
    // file), never by setting a URL here.
    const checked = serviceItemFields(req.body, true);
    if (checked.error) return res.status(400).json({ error: checked.error });
    const update = checked.fields;
    if (can(req.user, 'services.manage')) {
      if (req.body.status !== undefined) {
        if (!['pending', 'live', 'rejected'].includes(req.body.status)) return res.status(400).json({ error: 'status must be pending, live or rejected' });
        if (req.body.status === 'live' && item.status !== 'live') {
          const docs = await db('provider_verifications').where({ provider_id: provider.id });
          if (!providerDocsComplete(docs)) return res.status(409).json({ error: 'This provider needs a verified ID and a verified trade permit or accredited certificate before their services can go live.' });
        }
        update.status = req.body.status;
      }
    } else if (Object.keys(update).length && item.status !== 'pending') {
      // An owner's change to what customers see goes back for review.
      update.status = 'pending';
      update.review_note = null;
    }
    if (!Object.keys(update).length) return res.json({ message: 'Item updated' });
    await db('provider_services').where({ id: item.id }).update(update);
    res.json({ message: 'Item updated' });
  } catch (err) { reportError(err, { route: 'PUT /api/services/market/providers/:id/items/:itemId', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// POST /api/services/market/providers/:id/items/:itemId/photos
router.post('/providers/:id/items/:itemId/photos', requireAuth, uploadItemPhotos.array('photos', 10), async (req, res) => {
  try {
    const provider = await db('service_providers').where({ id: req.params.id }).first();
    if (!provider) return res.status(404).json({ error: 'Provider not found' });
    if (provider.user_id !== req.user.id && !can(req.user, 'services.manage')) {
      return res.status(403).json({ error: 'Not your profile' });
    }
    const item = await db('provider_services').where({ id: req.params.itemId, provider_id: provider.id }).first();
    if (!item) return res.status(404).json({ error: 'Item not found' });
    if (!req.files || !req.files.length) return res.status(400).json({ error: 'No photos provided' });
    if (req.files.some(f => !sniffImageType(f.buffer))) return res.status(400).json({ error: 'Every file must be a JPG, PNG or WebP image.' });
    const already = Array.isArray(item.photos) ? item.photos.length : 0;
    if (already + req.files.length > MAX_ITEM_PHOTOS) {
      return res.status(400).json({ error: `A service can have up to ${MAX_ITEM_PHOTOS} photos.` });
    }

    const uploaded = await Promise.all(
      req.files.map(f => uploadToCloudinary(f.buffer, `omari/provider-services/${item.id}`))
    );
    const urls = uploaded.map(u => u.secure_url);
    const existingPhotos = Array.isArray(item.photos) ? item.photos : [];
    const photos = existingPhotos.concat(urls);
    const coverPhoto = item.cover_photo || urls[0];
    await db('provider_services').where({ id: item.id }).update({
      photos: JSON.stringify(photos), cover_photo: coverPhoto,
    });
    res.json({ message: 'Photos uploaded', photos, cover_photo: coverPhoto });
  } catch (err) { reportError(err, { route: 'POST /api/services/market/providers/:id/items/:itemId/photos', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// The files a verification row holds: new uploads keep up to 3 in `files`;
// rows from before that kept one in file_path/filename.
export function providerVerificationFiles(row) {
  const files = parseIdentityFiles(row.files);
  if (files.length) return files;
  return row.file_path ? [{ filename: row.filename, file_path: row.file_path, file_size: row.file_size }] : [];
}

function removeProviderVerificationFiles(row) {
  if (row.files) return removeIdentityFiles(row.files);
  if (row.file_path) {
    const abs = path.join(ROOT, row.file_path);
    if (abs.startsWith(PROVIDER_VERIFICATION_UPLOAD_DIR)) fs.unlink(abs, () => {});
  }
}

function publicVerificationRow(row) {
  return {
    id: row.id, slot: row.slot || providerDocSlot(row.document_type), document_type: row.document_type,
    issuer: row.issuer || null, status: row.status, rejection_reason: row.rejection_reason,
    files: publicFileList(providerVerificationFiles(row)), created_at: row.created_at, reviewed_at: row.reviewed_at,
  };
}

// POST /api/services/market/providers/:id/verification — multipart:
// document_type (id_document | business_permit | certification), files[]
// (1 to 3 photos or a PDF), and issuer (the institution) for a certificate.
// A provider keeps one ID and one trade document (shared/provider-
// documents.js); uploading into a slot replaces what was there and sends it
// back for review, and the provider is only verified while both are.
router.post('/providers/:id/verification', requireAuth, identityUpload('files'), async (req, res) => {
  try {
    const provider = await db('service_providers').where({ id: req.params.id }).first();
    if (!provider) return res.status(404).json({ error: 'Service provider not found' });
    if (provider.user_id !== req.user.id && !can(req.user, 'services.manage')) {
      return res.status(403).json({ error: 'Not your provider profile' });
    }
    const documentType = req.body.document_type;
    if (!PROVIDER_DOC_TYPES[documentType]) {
      return res.status(400).json({ error: 'Choose what this is: your ID, a trade permit, or a certificate.' });
    }
    const issuer = String(req.body.issuer || '').trim().slice(0, 200);
    if (documentType === 'certification' && issuer.length < 3) {
      return res.status(400).json({ error: 'Name the accredited institution that issued the certificate.' });
    }
    const fileError = checkIdentityFiles(req.files);
    if (fileError) return res.status(400).json({ error: fileError });

    const slot = providerDocSlot(documentType);
    const files = saveIdentityFiles('providers', provider.id, req.files);
    const record = {
      provider_id: provider.id, submitted_by: req.user.id, document_type: documentType, slot,
      issuer: documentType === 'certification' ? issuer : null,
      files: JSON.stringify(files), filename: files[0].filename, file_path: files[0].file_path, file_size: files[0].file_size,
      status: 'pending', rejection_reason: null, reviewed_by: null, reviewed_at: null, updated_at: new Date(),
    };
    const existing = await db('provider_verifications').where({ provider_id: provider.id, slot }).first();
    await db.transaction(async trx => {
      if (existing) await trx('provider_verifications').where({ id: existing.id }).update(record);
      else await trx('provider_verifications').insert(record);
      const rows = await trx('provider_verifications').where({ provider_id: provider.id });
      await trx('service_providers').where({ id: provider.id }).update({ verified: providerDocsComplete(rows) });
    });
    if (existing) removeProviderVerificationFiles(existing);
    res.status(201).json({ message: slot === 'identity' ? 'ID submitted for review.' : 'Trade document submitted for review.' });
  } catch (err) {
    reportError(err, { route: 'POST /api/services/market/providers/:id/verification', userId: req.user.id });
    res.status(500).json({ error: 'Your document could not be saved. Please try again.' });
  }
});

// GET /api/services/market/providers/:id/verification — the owner's own
// documents, one per slot, and whether both are verified.
router.get('/providers/:id/verification', requireAuth, async (req, res) => {
  try {
    const provider = await db('service_providers').where({ id: req.params.id }).first();
    if (!provider) return res.status(404).json({ error: 'Service provider not found' });
    if (provider.user_id !== req.user.id && !can(req.user, 'services.manage')) {
      return res.status(403).json({ error: 'Not your provider profile' });
    }
    const rows = await db('provider_verifications').where({ provider_id: provider.id });
    const bySlot = Object.fromEntries(rows.map(r => [r.slot || providerDocSlot(r.document_type), publicVerificationRow(r)]));
    res.json({ identity: bySlot.identity || null, trade: bySlot.trade || null, complete: providerDocsComplete(rows) });
  } catch (err) { reportError(err, { route: 'GET /api/services/market/providers/:id/verification', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// GET /api/services/market/providers/:id/verification/:rowId/files/:index —
// the owner opens their own file (admins have their own route).
router.get('/providers/:id/verification/:rowId/files/:index', requireAuth, async (req, res) => {
  try {
    const provider = await db('service_providers').where({ id: req.params.id }).first();
    if (!provider || provider.user_id !== req.user.id) return res.status(404).json({ error: 'File not found' });
    const row = await db('provider_verifications').where({ id: req.params.rowId, provider_id: provider.id }).first();
    return sendIdentityFile(res, row ? providerVerificationFiles(row)[Number(req.params.index)] : null);
  } catch (err) {
    reportError(err, { route: 'GET /api/services/market/providers/:id/verification/:rowId/files/:index', userId: req.user.id });
    res.status(500).json({ error: 'Could not open the file.' });
  }
});

// ── SERVICE BOOKINGS ───────────────────────────────────────────────────────

// GET /api/services/market/bookings — customer sees their bookings
router.get('/bookings', requireAuth, async (req, res) => {
  try {
    const rows = await db('service_bookings')
      .where({ customer_id: req.user.id })
      .orderBy('created_at', 'desc');
    res.json(rows);
  } catch (err) { reportError(err, { route: 'GET /api/services/market/bookings', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// GET /api/services/market/bookings/provider — provider sees their jobs
router.get('/bookings/provider', requireAuth, async (req, res) => {
  try {
    const provider = await db('service_providers').where({ user_id: req.user.id }).first();
    if (!provider) return res.status(404).json({ error: 'Not a provider' });
    // The client's first name only, for the provider's reviews list.
    const rows = await db('service_bookings as b')
      .leftJoin('users as u', 'b.customer_id', 'u.id')
      .where({ 'b.provider_id': provider.id })
      .orderBy('b.scheduled_at', 'asc')
      .select('b.*', 'u.name as customer_full_name');
    res.json(rows.map(({ customer_full_name, ...r }) => ({
      ...r, customer_name: String(customer_full_name || 'Client').trim().split(/\s+/)[0],
    })));
  } catch (err) { reportError(err, { route: 'GET /api/services/market/bookings/provider', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// GET /api/services/market/bookings/provider.csv — WI-47, job history export.
// Registered before the plain /bookings/provider route's ':id' sibling below
// so 'provider.csv' can't be swallowed as an :id. Joins the customer's real
// name in -- the JSON route above doesn't need it (the frontend already has
// other ways to show who's who), but a bare numeric customer_id is useless
// in a file meant to be opened in a spreadsheet.
router.get('/bookings/provider.csv', requireAuth, async (req, res) => {
  try {
    const provider = await db('service_providers').where({ user_id: req.user.id }).first();
    if (!provider) return res.status(404).json({ error: 'Not a provider' });
    const rows = await db('service_bookings as b')
      .leftJoin('users as u', 'b.customer_id', 'u.id')
      .where('b.provider_id', provider.id)
      .orderBy('b.scheduled_at', 'desc')
      .select('b.scheduled_at', 'u.name as customer_name', 'b.service_category', 'b.deposit_amount', 'b.quoted_amount', 'b.final_amount', 'b.status', 'b.payment_status');
    const lines = [
      csvRow(['Date', 'Customer', 'Category', 'Deposit', 'Quoted/Remaining', 'Final Amount', 'Status', 'Payment Status']),
      ...rows.map(r => csvRow([
        r.scheduled_at ? new Date(r.scheduled_at).toISOString().slice(0, 10) : '',
        r.customer_name || '', r.service_category, r.deposit_amount ?? '', r.quoted_amount ?? '', r.final_amount ?? '',
        r.status, r.payment_status,
      ])),
    ];
    sendCsv(res, `omari-job-history-${new Date().getFullYear()}.csv`, lines);
  } catch (err) { reportError(err, { route: 'GET /api/services/market/bookings/provider.csv', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// GET /api/services/market/bookings/:id — one booking + its provider's live
// position, for the tracking map. Registered after the /bookings/provider
// literal route above so ':id' can't shadow it.
router.get('/bookings/:id', requireAuth, async (req, res) => {
  try {
    const booking = await db('service_bookings').where({ id: req.params.id }).first();
    if (!booking) return res.status(404).json({ error: 'Booking not found' });

    const provider = booking.provider_id
      ? await db('service_providers').where({ id: booking.provider_id }).first()
      : null;
    const isAdmin = can(req.user, 'services.view');
    const isCustomer = booking.customer_id === req.user.id;
    const isProvider = provider?.user_id === req.user.id;
    if (!isAdmin && !isCustomer && !isProvider) {
      return res.status(403).json({ error: 'Not your booking' });
    }
    // The provider's profile photo, for the tracking card -- the same photo
    // their public card already shows.
    let providerAvatarUrl = null;
    if (provider?.user_id) {
      const providerUser = await db('users').where({ id: provider.user_id }).first('avatar_url');
      providerAvatarUrl = providerUser?.avatar_url || null;
    }

    const serviceItem = booking.service_item_id
      ? await db('provider_services').where({ id: booking.service_item_id }).first()
      : null;

    res.json({
      ...booking,
      provider: provider ? {
        id: provider.id, name: provider.name, phone: provider.phone, rating: provider.rating, review_count: provider.review_count,
        avatar_url: providerAvatarUrl,
        ...jobPosition(provider, booking),
      } : null,
      service_item: serviceItem,
    });
  } catch (err) { reportError(err, { route: 'GET /api/services/market/bookings/:id', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// POST /api/services/market/bookings — customer books a service
router.post('/bookings', requireAuth, async (req, res) => {
  try {
    let { provider_id, service_item_id, service_category, description, location, pickup_lat, pickup_lng,
          scheduled_at, estimated_hours = 2, emergency = false, maintenance_id } = req.body;
    if (!location || !scheduled_at) {
      return res.status(400).json({ error: 'location, scheduled_at required' });
    }

    // Booking a specific catalog item (a provider's "Boardroom", "Training
    // Room", etc.) instead of the provider's one flat hourly_rate -- see
    // provider_services. provider_id is derived from the item, not trusted
    // from the client, so the two can never disagree; service_category
    // defaults to the item's own name if the client didn't send one, since
    // it already identifies what's being booked.
    let item = null;
    if (service_item_id) {
      item = await db('provider_services').where({ id: service_item_id }).first();
      if (!item) return res.status(404).json({ error: 'Service item not found' });
      if (item.status !== 'live') return res.status(400).json({ error: 'This item is not currently bookable' });
      provider_id = item.provider_id;
      if (!service_category) service_category = item.name;
    }
    if (!service_category) {
      return res.status(400).json({ error: 'service_category, location, scheduled_at required' });
    }

    // A landlord booking a provider for one of their maintenance requests.
    let maintenance = null;
    if (maintenance_id !== undefined && maintenance_id !== null && maintenance_id !== '') {
      try { maintenance = await maintenanceForBooking(db, maintenance_id, req.user); }
      catch (err) { if (err.status) return res.status(err.status).json({ error: err.message }); throw err; }
      if (provider_id === undefined || provider_id === null || provider_id === '') {
        return res.status(400).json({ error: 'Choose a provider for this repair' });
      }
    }

    // A booking for a specific provider needs that provider to be taking
    // work: switched on, and not already on a job (see ACTIVE_JOB_STATUSES).
    if (provider_id !== undefined && provider_id !== null && provider_id !== '') {
      const providerKey = Number(provider_id);
      if (!Number.isSafeInteger(providerKey) || providerKey <= 0) return res.status(400).json({ error: 'Invalid provider' });
      const provider = await db('service_providers').where({ id: providerKey }).first();
      if (!provider) return res.status(404).json({ error: 'Provider not found' });
      if (!provider.available) {
        return res.status(409).json({ error: `${provider.name} isn't taking new jobs right now.`, code: 'provider_unavailable' });
      }
      if (await activeJobQuery(db, provider.id).first('id')) {
        return res.status(409).json({ error: `${provider.name} is on another job and can be booked once it's complete.`, code: 'provider_busy' });
      }
      // Providers pay a monthly subscription (shared/plans.js); one whose
      // plan is unpaid after the free period takes no new requests.
      if (provider.user_id) {
        const owner = await db('users').where({ id: provider.user_id }).first('id', 'role');
        const plan = owner ? await planForUser(db, owner) : null;
        if (plan && plan.plan === 'provider' && !plan.active) {
          return res.status(409).json({ error: `${provider.name} isn't taking new jobs right now.`, code: 'provider_plan_due' });
        }
      }
      provider_id = provider.id;
    }

    // Catalog items already have a real, known, admin-reviewed price --
    // unchanged. An open booking (no item) has no way to know the real cost
    // until a provider actually sees the job, so it no longer guesses one;
    // it charges a flat, category-based deposit instead (WI-46) and leaves
    // quoted_amount null until the provider submits a real quote via PATCH
    // /bookings/:id/quote.
    // 2026-12-19: an open request takes no deposit. The provider sends a
    // cost range, then both sides enter the agreed price (PATCH .../range,
    // .../accept-range, .../agree). The client pays the provider directly.
    emergency = emergency === true || emergency === 'true';
    let quoted_amount = null;
    const deposit_amount = null;
    if (item) {
      // 'day'/'event' items are priced flat per booking -- estimated_hours
      // (the only duration field this schema has today) only makes sense to
      // multiply against an hourly rate, not a day rate or a flat event fee.
      const base = item.rate_unit === 'hour' ? Number(item.price) * estimated_hours : Number(item.price);
      quoted_amount = withEmergency(base, emergency);
    }

    const id = await db.transaction(async trx => {
      const [{ id: newId }] = await trx('service_bookings').insert({
        reference: svcRef(), customer_id: req.user.id,
        provider_id, service_item_id: service_item_id || null, service_category, description, location,
        pickup_lat: pickup_lat || null, pickup_lng: pickup_lng || null,
        scheduled_at, estimated_hours, quoted_amount, deposit_amount,
        emergency, status: 'pending', maintenance_id: maintenance ? maintenance.id : null,
      }).returning('id');
      if (maintenance) {
        const provider = await trx('service_providers').where({ id: provider_id }).first('id', 'name');
        await onRepairBooked(trx, maintenance, { id: newId }, provider);
      }
      return newId;
    });
    // The provider hears about the new request straight away.
    if (provider_id) {
      const owner = await db('service_providers').where({ id: provider_id }).first('user_id');
      if (owner?.user_id) {
        await notifyUser(db, {
          userId: owner.user_id, type: 'service_booking', link: 'provider-dashboard',
          text: `New ${emergency ? 'emergency ' : ''}request: ${service_category}${description ? ' (' + String(description).slice(0, 60) + ')' : ''}`,
        }).catch(err => console.error('[service booking notify]', err.message));
      }
    }
    res.status(201).json({ id, reference: (await db('service_bookings').where({ id }).first()).reference, quoted_amount, deposit_amount });
  } catch (err) { reportError(err, { route: 'POST /api/services/market/bookings', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// PATCH /api/services/market/bookings/:id/status — update booking status
router.patch('/bookings/:id/status', requireAuth, async (req, res) => {
  try {
    const { status, final_amount } = req.body;
    const valid = ['confirmed','in_progress','completed','cancelled'];
    if (!valid.includes(status)) return res.status(400).json({ error: 'Invalid status' });

    if (final_amount !== undefined && (!Number.isFinite(Number(final_amount)) || Number(final_amount) < 0)) {
      return res.status(400).json({ error: 'final_amount must be a non-negative number' });
    }

    let bookingId, settled;
    await db.transaction(async trx => {
      // Lock the record for the entire authorization + transition decision so
      // concurrent requests cannot both complete a job and double-count it.
      const booking = await trx('service_bookings').where({ id: req.params.id }).forUpdate().first();
      if (!booking) {
        const err = new Error('Booking not found');
        err.status = 404;
        throw err;
      }

      const provider = booking.provider_id
        ? await trx('service_providers').where({ id: booking.provider_id }).first()
        : null;
      // Changing someone's job can settle a deposit, so an admin needs the same switch as deciding a dispute.
      const isAdmin = can(req.user, 'money.disputes');
      const isCustomer = booking.customer_id === req.user.id;
      const isProvider = provider?.user_id === req.user.id;

      if (!isAdmin && !isCustomer && !isProvider) {
        const err = new Error('Not authorized to update this booking');
        err.status = 403;
        throw err;
      }

      // WI-46: an open booking (no service_item_id) can only reach
      // 'confirmed' through PATCH /bookings/:id/approve-quote, once a real
      // quote exists and the customer has actually approved it -- never
      // directly from 'pending' through this generic route, or the whole
      // deposit/quote/approve flow could just be skipped.
      if (status === 'confirmed' && booking.status === 'pending' && !booking.service_item_id) {
        const err = new Error('This request needs a cost range and an agreed price first -- see PATCH /bookings/:id/range and /agree');
        err.status = 409;
        throw err;
      }
      // Likewise, an open booking's completion is driven by BOTH sides
      // independently confirming (PATCH /bookings/:id/confirm-done), which
      // is also what releases its two ledger holds (deposit + commission
      // true-up). Completing it through this route instead would leave
      // those holds stuck in 'pending' forever.
      if (status === 'completed' && !booking.service_item_id) {
        const err = new Error('An open booking is completed once both sides confirm -- see PATCH /bookings/:id/confirm-done');
        err.status = 409;
        throw err;
      }

      const allowedTransitions = {
        pending: ['confirmed', 'cancelled'],
        range_sent: ['cancelled'], // -> accepted (or deposit_due) only via /accept-range
        deposit_due: ['cancelled'], // -> accepted only when the deposit is paid (routes/mpesa.js)
        accepted: ['cancelled'],   // -> confirmed only via /agree, once both prices match
        quoted: ['cancelled'], // quoted -> confirmed only via /approve-quote
        confirmed: ['in_progress', 'cancelled'],
        in_progress: ['completed', 'cancelled'],
        completed: [],
        cancelled: [],
      };
      if (!allowedTransitions[booking.status]?.includes(status)) {
        const err = new Error(`Cannot change a ${booking.status} booking to ${status}`);
        err.status = 409;
        throw err;
      }

      // Customers may withdraw a not-yet-started request. Providers drive
      // fulfilment and may also decline/cancel; admins retain operational access.
      const customerAction = status === 'cancelled' && ['pending', 'range_sent', 'deposit_due', 'accepted', 'quoted', 'confirmed'].includes(booking.status);
      if (!isAdmin && !(isProvider || (isCustomer && customerAction))) {
        const err = new Error('Not authorized for this status transition');
        err.status = 403;
        throw err;
      }
      if (final_amount !== undefined && !isAdmin && !isProvider) {
        const err = new Error('Only the assigned provider or an admin can set final_amount');
        err.status = 403;
        throw err;
      }

      // One job at a time: a provider already on a confirmed or in-progress
      // job can't take on a second one until it's done.
      if (status === 'confirmed') {
        await assertProviderFreeToConfirm(trx, booking,
          'This provider is already on another job. This booking can be confirmed once that job is complete.');
      }

      const update = { status, updated_at: new Date() };
      if (final_amount !== undefined) update.final_amount = Number(final_amount);
      // WI-47: only a catalog-item booking ever reaches 'confirmed' through
      // this generic route (the guard above sends an open booking to
      // /approve-quote instead), so this is always its real quote-approval
      // moment -- same meaning as /approve-quote's own confirmed_at.
      if (status === 'confirmed') update.confirmed_at = new Date();
      await trx('service_bookings').where({ id: booking.id }).update(update);

      // This can execute only on the one valid in_progress -> completed
      // transition above, making the provider metric naturally idempotent.
      if (status === 'completed' && booking.provider_id) {
        await trx('service_providers').where({ id: booking.provider_id }).increment('jobs_completed', 1);
      }

      // service_payment is a job_completed-hold type (HOLD_POLICY in
      // ledger.js) -- this transition is its one and only release trigger.
      // Runs inside the same trx as the status flip and provider metric
      // above, via a knex savepoint, so a job can never end up 'completed'
      // with its earnings still stuck pending, or vice versa. (Only a
      // catalog-item booking ever reaches 'completed' through this route --
      // the guard above sends an open booking to /confirm-done instead.)
      if (status === 'completed') {
        await releaseEntriesForSource(trx, 'service_bookings', booking.id, 'service_payment');
        await onBookingCompleted(trx, { ...booking, ...update });
      }
      if (status === 'cancelled') {
        await onBookingCancelled(trx, booking);
        // Whoever cancels decides where a paid commitment deposit goes
        // (shared/service-deposit.js). An admin's cancellation refunds it.
        const byClient = isCustomer && !isProvider && !isAdmin;
        if (byClient && isCommitmentDeposit(booking) && booking.payment_status === 'paid'
          && await trx('service_booking_disputes').where({ booking_id: booking.id, kind: 'provider_no_show', status: 'pending' }).first('id')) {
          throw httpError(409, 'OMARI is reviewing your report that the provider didn\u2019t come. Your deposit is safe until that is decided.');
        }
        const late = byClient && !clientCancelRefundsDeposit(booking.scheduled_at);
        settled = await settleCommitmentDeposit(trx, booking, {
          toProvider: late ? booking.deposit_amount : 0, actorId: req.user.id,
          why: late ? 'the client cancelled less than 24 hours before the visit' : `the ${byClient ? 'client' : isProvider ? 'provider' : 'OMARI team'} cancelled`,
        });
      }
      bookingId = booking.id;
    });
    await settled?.();
    io?.to(`booking:${bookingId}`).emit('booking:status', { bookingId, status });
    res.json({ message: 'Status updated' });
  } catch (err) { reportError(err, { route: 'PATCH /api/services/market/bookings/:id/status', userId: req.user.id }); res.status(err.status || 500).json({ error: err.message }); }
});

// WI-46: same rate the full-payment catalog-item path already uses
// (mpesa.js's identical constant) -- one shared business rate, not a second
// one to keep in sync.
const LEDGER_COMMISSION_RATE_SERVICE = Number(process.env.LEDGER_COMMISSION_RATE_SERVICE || 0);

// PATCH /api/services/market/bookings/:id/quote — the provider, having
// actually seen the job, names the real remaining cost. Only ever applies
// to an open booking (no service_item_id) whose deposit is already paid.
router.patch('/bookings/:id/quote', requireAuth, async (req, res) => {
  try {
    const { remaining_amount } = req.body;
    if (!Number.isFinite(Number(remaining_amount)) || Number(remaining_amount) <= 0) {
      return res.status(400).json({ error: 'remaining_amount must be a positive number' });
    }
    const booking = await db('service_bookings').where({ id: req.params.id }).first();
    if (!booking) return res.status(404).json({ error: 'Booking not found' });
    if (booking.service_item_id) return res.status(400).json({ error: 'This booking already has a fixed price -- no quote needed' });
    // Only requests made under the old deposit flow still use this route.
    if (!(Number(booking.deposit_amount) > 0) || isCommitmentDeposit(booking)) {
      return res.status(409).json({ error: 'Send a cost range instead -- see PATCH /bookings/:id/range' });
    }

    const provider = booking.provider_id ? await db('service_providers').where({ id: booking.provider_id }).first() : null;
    if (provider?.user_id !== req.user.id) return res.status(403).json({ error: 'Only the assigned provider can submit a quote' });
    if (booking.status !== 'pending') return res.status(409).json({ error: `Cannot quote a ${booking.status} booking` });
    if (booking.payment_status !== 'paid') return res.status(409).json({ error: 'The deposit has not been paid yet' });

    await db('service_bookings').where({ id: booking.id }).update({
      quoted_amount: Number(remaining_amount), status: 'quoted', updated_at: new Date(),
    });
    io?.to(`booking:${booking.id}`).emit('booking:status', { bookingId: booking.id, status: 'quoted' });
    res.json({ message: 'Quote submitted', deposit_amount: booking.deposit_amount, remaining_amount: Number(remaining_amount), total: Number(booking.deposit_amount) + Number(remaining_amount) });
  } catch (err) { reportError(err, { route: 'PATCH /api/services/market/bookings/:id/quote', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// PATCH /api/services/market/bookings/:id/approve-quote — the customer
// accepts the provider's quote. This is where OMARI's real commission gets
// worked out off the real total and netted against the PROVIDER's own
// ledger balance -- never a second charge to the customer, who already paid
// the deposit and settles the rest with the provider directly once the job
// is done.
router.patch('/bookings/:id/approve-quote', requireAuth, async (req, res) => {
  try {
    let bookingId;
    await db.transaction(async trx => {
      const booking = await trx('service_bookings').where({ id: req.params.id }).forUpdate().first();
      if (!booking) { const err = new Error('Booking not found'); err.status = 404; throw err; }
      if (booking.customer_id !== req.user.id) { const err = new Error('Only the customer who made this request can approve the quote'); err.status = 403; throw err; }
      if (booking.status !== 'quoted') { const err = new Error(`Cannot approve a ${booking.status} booking`); err.status = 409; throw err; }
      // One job at a time: if the provider took another job after quoting
      // this one, it waits until that job is complete.
      await assertProviderFreeToConfirm(trx, booking,
        'This provider is on another job right now. You can approve this quote once that job is complete.');

      await trx('service_bookings').where({ id: booking.id }).update({ status: 'confirmed', confirmed_at: new Date(), updated_at: new Date() });

      const total = Number(booking.deposit_amount) + Number(booking.quoted_amount);
      const trueCommission = +(total * LEDGER_COMMISSION_RATE_SERVICE).toFixed(2);
      const diff = +(trueCommission - Number(booking.deposit_amount)).toFixed(2);

      if (Math.abs(diff) > 0.005 && booking.provider_id) {
        const provider = await trx('service_providers').where({ id: booking.provider_id }).first();
        if (provider?.user_id) {
          const entries = diff > 0
            // Deposit undershot the real commission -- the shortfall comes
            // out of the provider's own balance, not a second customer charge.
            ? [
                { ownerType: 'user', ownerId: provider.user_id, direction: 'debit', amount: Math.abs(diff) },
                { ownerType: 'platform', ownerId: null, direction: 'credit', amount: Math.abs(diff) },
              ]
            // Deposit overshot -- the excess belongs to the provider, not
            // a customer refund (the deposit was never job payment anyway).
            : [
                { ownerType: 'platform', ownerId: null, direction: 'debit', amount: Math.abs(diff) },
                { ownerType: 'user', ownerId: provider.user_id, direction: 'credit', amount: Math.abs(diff) },
              ];
          await postLedgerTransaction(trx, {
            type: 'service_commission_trueup', sourceTable: 'service_bookings', sourceId: booking.id,
            amount: Math.abs(diff), commissionRate: LEDGER_COMMISSION_RATE_SERVICE, entries,
          });
        }
      }
      bookingId = booking.id;
    });
    io?.to(`booking:${bookingId}`).emit('booking:status', { bookingId, status: 'confirmed' });
    res.json({ message: 'Quote approved' });
  } catch (err) { reportError(err, { route: 'PATCH /api/services/market/bookings/:id/approve-quote', userId: req.user.id }); res.status(err.status || 500).json({ error: err.message }); }
});

// Shared by PATCH /bookings/:id/confirm-done and the admin dispute-resolution
// route below (a completion_dispute approved in the provider's favor sets
// customer_confirmed_at on the customer's behalf) -- one place that decides
// "are both sides confirmed yet" and does the completion side-effects, so
// the two call sites can never drift on what "done" actually means. Must be
// called with an open transaction.
async function applyBookingConfirmation(trx, booking, { asProvider = false, asCustomer = false } = {}) {
  const update = { updated_at: new Date() };
  if (asProvider) update.provider_confirmed_at = booking.provider_confirmed_at || new Date();
  if (asCustomer) update.customer_confirmed_at = booking.customer_confirmed_at || new Date();
  const bothConfirmed = !!(update.provider_confirmed_at || booking.provider_confirmed_at) && !!(update.customer_confirmed_at || booking.customer_confirmed_at);
  if (bothConfirmed) update.status = 'completed';
  await trx('service_bookings').where({ id: booking.id }).update(update);

  if (bothConfirmed) {
    if (booking.provider_id) await trx('service_providers').where({ id: booking.provider_id }).increment('jobs_completed', 1);
    // A commitment deposit is part of the price, so it goes to the provider
    // (never more than the price). The client pays them the rest directly.
    await settleCommitmentDeposit(trx, booking, { toProvider: booking.final_amount ?? booking.deposit_amount, why: 'the job is done' });
    await releaseEntriesForSource(trx, 'service_bookings', booking.id, 'service_deposit');
    await releaseEntriesForSource(trx, 'service_bookings', booking.id, 'service_commission_trueup');
    await onBookingCompleted(trx, booking);
  }
  return bothConfirmed;
}

// PATCH /api/services/market/bookings/:id/confirm-done — either side marks
// the job done independently; the booking only actually completes, and its
// held ledger entries only release, once BOTH have confirmed.

// ── Open requests: cost range, then a price both sides enter ──────────────
// Owner's decision 2026-12-19 (shared/service-pricing.js). No deposit, no
// visit fee, and no money through OMARI: the client pays the provider
// directly. The exception, when SERVICE_DEPOSITS_ENABLED=true, is a small
// commitment deposit the client pays to book the visit
// (server/serviceDeposits.js). The flow:
//   pending     -> the provider sends a range (PATCH /range)        -> range_sent
//   range_sent  -> the client accepts it (PATCH /accept-range)      -> accepted
//                  (the provider now visits; the job card has directions)
//                  or, with deposits on, -> deposit_due until it is paid
//   accepted    -> each side enters the agreed amount (PATCH /agree);
//                  when the two match                              -> confirmed
//   then in_progress and both sides confirming done, as before.

async function loadOpenBooking(trx, id) {
  const booking = await trx('service_bookings').where({ id }).forUpdate().first();
  if (!booking) { const err = new Error('Booking not found'); err.status = 404; throw err; }
  if (booking.service_item_id) { const err = new Error('This booking has a listed price -- no range or agreed price needed'); err.status = 400; throw err; }
  const provider = booking.provider_id ? await trx('service_providers').where({ id: booking.provider_id }).first() : null;
  return { booking, provider };
}

function httpError(status, message, code) {
  const err = new Error(message); err.status = status; if (code) err.code = code; return err;
}

// PATCH /api/services/market/bookings/:id/range {min, max, note?} -- the
// provider's likely cost before seeing the job.
router.patch('/bookings/:id/range', requireAuth, async (req, res) => {
  try {
    const range = checkRange(req.body?.min, req.body?.max);
    if (range.error) return res.status(400).json({ error: range.error });
    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 300) : '';
    let out;
    await db.transaction(async trx => {
      const { booking, provider } = await loadOpenBooking(trx, req.params.id);
      if (provider?.user_id !== req.user.id) throw httpError(403, 'Only the provider on this request can send a range');
      if (!['pending', 'range_sent'].includes(booking.status)) throw httpError(409, `Cannot send a range on a ${booking.status} request`);
      await trx('service_bookings').where({ id: booking.id }).update({
        range_min: range.min, range_max: range.max, range_note: note || null,
        range_sent_at: new Date(), status: 'range_sent', updated_at: new Date(),
      });
      const send = await notifyUser(trx, {
        userId: booking.customer_id, type: 'service_range', link: 'services',
        text: `${provider.name} expects your ${booking.service_category} job to cost KES ${range.min.toLocaleString('en-KE')} to ${range.max.toLocaleString('en-KE')}${booking.emergency ? ', plus the 30% emergency surcharge' : ''}. Accept it so they can come and see the job.`,
      });
      out = { bookingId: booking.id, send };
    });
    await out.send?.();
    io?.to(`booking:${out.bookingId}`).emit('booking:status', { bookingId: out.bookingId, status: 'range_sent' });
    res.json({ message: 'Range sent', status: 'range_sent', range_min: range.min, range_max: range.max });
  } catch (err) { if (!err.status) reportError(err, { route: 'PATCH /api/services/market/bookings/:id/range', userId: req.user.id }); res.status(err.status || 500).json({ error: err.message }); }
});

// PATCH /api/services/market/bookings/:id/accept-range -- the client is
// happy with the range, so the provider can come and see the job.
router.patch('/bookings/:id/accept-range', requireAuth, async (req, res) => {
  try {
    let out;
    await db.transaction(async trx => {
      const { booking, provider } = await loadOpenBooking(trx, req.params.id);
      if (booking.customer_id !== req.user.id) throw httpError(403, 'Only the client who made this request can accept the range');
      if (booking.status !== 'range_sent') throw httpError(409, `Cannot accept a range on a ${booking.status} request`);
      // With commitment deposits on, the visit is only agreed once the deposit
      // is paid (applyPaymentSuccess in routes/mpesa.js tells the provider).
      if (serviceDepositsEnabled()) {
        const deposit = serviceDepositFor(SERVICE_CATEGORIES.find(c => c.id === booking.service_category));
        await trx('service_bookings').where({ id: booking.id }).update({
          status: 'deposit_due', deposit_amount: deposit, deposit_terms: 'commitment', updated_at: new Date(),
        });
        out = { bookingId: booking.id, deposit, freeUntil: depositFreeCancelUntil(booking.scheduled_at) };
        return;
      }
      await trx('service_bookings').where({ id: booking.id }).update({ status: 'accepted', updated_at: new Date() });
      const send = provider?.user_id ? await notifyUser(trx, {
        userId: provider.user_id, type: 'service_range_accepted', link: 'provider-dashboard',
        text: `Your range for the ${booking.service_category} job was accepted. Open the job for directions, see it, then enter the price you agree on.`,
      }) : null;
      out = { bookingId: booking.id, send };
    });
    if (out.deposit) {
      io?.to(`booking:${out.bookingId}`).emit('booking:status', { bookingId: out.bookingId, status: 'deposit_due' });
      return res.json({
        message: 'Range accepted. Pay the deposit to book the visit.', status: 'deposit_due',
        deposit_amount: out.deposit, deposit_refundable_until: out.freeUntil,
      });
    }
    await out.send?.();
    io?.to(`booking:${out.bookingId}`).emit('booking:status', { bookingId: out.bookingId, status: 'accepted' });
    res.json({ message: 'Range accepted', status: 'accepted' });
  } catch (err) { if (!err.status) reportError(err, { route: 'PATCH /api/services/market/bookings/:id/accept-range', userId: req.user.id }); res.status(err.status || 500).json({ error: err.message }); }
});

// PATCH /api/services/market/bookings/:id/agree {amount} -- each side enters
// the price they agreed after the visit (before any emergency surcharge).
// The job is confirmed only once both figures match.
router.patch('/bookings/:id/agree', requireAuth, async (req, res) => {
  try {
    const amount = parseKes(req.body?.amount);
    if (amount === null) return res.status(400).json({ error: 'Enter the agreed price in KES' });
    let out;
    await db.transaction(async trx => {
      const { booking, provider } = await loadOpenBooking(trx, req.params.id);
      const isCustomer = booking.customer_id === req.user.id;
      const isProvider = provider?.user_id === req.user.id;
      if (!isCustomer && !isProvider) throw httpError(403, 'Only the client and the provider on this job can enter the agreed price');
      if (booking.status !== 'accepted') throw httpError(409, `Cannot agree a price on a ${booking.status} request`);

      const providerAmount = isProvider ? amount : (booking.provider_agreed_amount == null ? null : Number(booking.provider_agreed_amount));
      const customerAmount = isCustomer ? amount : (booking.customer_agreed_amount == null ? null : Number(booking.customer_agreed_amount));
      const update = { updated_at: new Date() };
      if (isProvider) update.provider_agreed_amount = amount;
      if (isCustomer) update.customer_agreed_amount = amount;

      const matched = providerAmount !== null && customerAmount !== null && providerAmount === customerAmount;
      const mismatch = providerAmount !== null && customerAmount !== null && providerAmount !== customerAmount;
      if (matched) {
        // Busy on another job: keep this side's figure, don't confirm yet.
        const other = booking.provider_id
          ? await activeJobQuery(trx, booking.provider_id).whereNot({ id: booking.id }).first('id') : null;
        if (other) {
          await trx('service_bookings').where({ id: booking.id }).update(update);
          out = { busy: true };
          return;
        }
        await assertProviderFreeToConfirm(trx, booking, 'This provider is on another job right now.');
        Object.assign(update, {
          quoted_amount: amount, final_amount: withEmergency(amount, booking.emergency),
          agreed_at: new Date(), confirmed_at: new Date(), status: 'confirmed',
        });
      }
      await trx('service_bookings').where({ id: booking.id }).update(update);

      const otherUserId = isProvider ? booking.customer_id : provider?.user_id;
      const who = isProvider ? (provider?.name || 'The provider') : 'The client';
      const text = matched
        ? `The price for the ${booking.service_category} job is agreed at KES ${withEmergency(amount, booking.emergency).toLocaleString('en-KE')}. The job is confirmed.`
        : mismatch
          ? `${who} entered KES ${amount.toLocaleString('en-KE')} for the ${booking.service_category} job, which doesn't match your figure. Check with each other and enter the same price.`
          : `${who} entered KES ${amount.toLocaleString('en-KE')} as the agreed price for the ${booking.service_category} job. Enter the same price to confirm the job.`;
      const send = await notifyUser(trx, { userId: otherUserId, type: 'service_agree', link: isProvider ? 'services' : 'provider-dashboard', text });
      out = { bookingId: booking.id, matched, mismatch, send, final: matched ? withEmergency(amount, booking.emergency) : null };
    });
    if (out.busy) {
      return res.status(409).json({
        error: 'The provider is on another job right now. Your price is saved; enter it again once that job is complete to confirm this one.',
        code: 'provider_busy',
      });
    }
    await out.send?.();
    if (out.matched) io?.to(`booking:${out.bookingId}`).emit('booking:status', { bookingId: out.bookingId, status: 'confirmed' });
    res.json(out.matched
      ? { message: 'Price agreed -- the job is confirmed', status: 'confirmed', final_amount: out.final }
      : out.mismatch
        ? { message: "Your price doesn't match the other side's. Check with each other and enter the same price.", status: 'accepted', mismatch: true }
        : { message: 'Saved -- waiting for the other side to enter the same price', status: 'accepted' });
  } catch (err) { if (!err.status) reportError(err, { route: 'PATCH /api/services/market/bookings/:id/agree', userId: req.user.id }); res.status(err.status || 500).json({ error: err.message, code: err.code }); }
});

router.patch('/bookings/:id/confirm-done', requireAuth, async (req, res) => {
  try {
    let result;
    await db.transaction(async trx => {
      const booking = await trx('service_bookings').where({ id: req.params.id }).forUpdate().first();
      if (!booking) { const err = new Error('Booking not found'); err.status = 404; throw err; }
      if (booking.service_item_id) { const err = new Error('This booking is not part of the dual-confirmation flow -- see PATCH /bookings/:id/status'); err.status = 400; throw err; }
      if (booking.status !== 'in_progress') { const err = new Error(`Cannot confirm done on a ${booking.status} booking`); err.status = 409; throw err; }

      const provider = booking.provider_id ? await trx('service_providers').where({ id: booking.provider_id }).first() : null;
      const isCustomer = booking.customer_id === req.user.id;
      const isProvider = provider?.user_id === req.user.id;
      if (!isCustomer && !isProvider) { const err = new Error('Not authorized to confirm this booking'); err.status = 403; throw err; }

      const completed = await applyBookingConfirmation(trx, booking, { asProvider: isProvider, asCustomer: isCustomer });
      result = { bookingId: booking.id, completed };
    });
    io?.to(`booking:${result.bookingId}`).emit('booking:status', { bookingId: result.bookingId, status: result.completed ? 'completed' : 'awaiting_other_confirmation' });
    res.json({ message: result.completed ? 'Job marked completed' : 'Confirmed -- waiting on the other side', completed: result.completed });
  } catch (err) { reportError(err, { route: 'PATCH /api/services/market/bookings/:id/confirm-done', userId: req.user.id }); res.status(err.status || 500).json({ error: err.message }); }
});

// WI-46 dispute/refund-request evidence -- private, admin-reviewed, same
// disk-storage + per-record-directory shape as provider verification docs
// above (not Cloudinary -- this isn't public marketplace content).
const DISPUTE_EVIDENCE_UPLOAD_DIR = path.join(ROOT, 'data', 'uploads', 'service-disputes');
const uploadDisputeEvidence = multer({
  storage: multer.diskStorage({
    destination: (req, _file, cb) => {
      const dir = path.join(DISPUTE_EVIDENCE_UPLOAD_DIR, req.params.id);
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (_req, file, cb) => {
      const safeName = file.originalname.replace(/[^a-zA-Z0-9.\-_]/g, '_');
      cb(null, `${Date.now()}-${Math.round(Math.random() * 1e9)}-${safeName}`);
    },
  }),
  limits: { fileSize: 10 * 1024 * 1024, files: 5 },
  fileFilter: (_req, file, cb) => {
    if (!PROVIDER_VERIFICATION_ALLOWED_MIME.has(file.mimetype)) return cb(new Error('Unsupported file type'));
    cb(null, true);
  },
});

// POST /api/services/market/bookings/:id/disputes — raise a dispute with
// evidence. Two distinct uses of one shape: a customer requesting their
// deposit back after rejecting a quote (kind: deposit_refund), or a
// provider proving a job they marked done when the customer won't confirm
// (kind: completion_dispute). Both land in the same admin review queue --
// see server/routes/admin/service-disputes.js.
router.post('/bookings/:id/disputes', requireAuth, (req, res, next) => {
  uploadDisputeEvidence.array('evidence', 5)(req, res, err => {
    if (err) return res.status(400).json({ error: err.message });
    next();
  });
}, async (req, res) => {
  try {
    const { kind, reason } = req.body;
    if (!['deposit_refund', 'completion_dispute', 'provider_no_show', 'client_no_show'].includes(kind)) {
      return res.status(400).json({ error: "kind must be 'deposit_refund', 'completion_dispute', 'provider_no_show' or 'client_no_show'" });
    }
    const booking = await db('service_bookings').where({ id: req.params.id }).first();
    if (!booking) return res.status(404).json({ error: 'Booking not found' });
    const provider = booking.provider_id ? await db('service_providers').where({ id: booking.provider_id }).first() : null;
    const isCustomer = booking.customer_id === req.user.id;
    const isProvider = provider?.user_id === req.user.id;

    if (kind === 'provider_no_show' || kind === 'client_no_show') {
      if (kind === 'provider_no_show' ? !isCustomer : !isProvider) {
        return res.status(403).json({ error: `Only the ${kind === 'provider_no_show' ? 'client' : 'provider'} on this job can report that` });
      }
      if (!isCommitmentDeposit(booking) || booking.payment_status !== 'paid' || booking.deposit_outcome) {
        return res.status(409).json({ error: 'No commitment deposit is being held on this job' });
      }
      if (!['accepted', 'confirmed'].includes(booking.status)) return res.status(409).json({ error: `Cannot report a missed visit on a ${booking.status} job` });
      if (booking.scheduled_at && new Date(booking.scheduled_at) > new Date()) return res.status(409).json({ error: 'The visit time hasn\u2019t passed yet' });
      if (await db('service_booking_disputes').where({ booking_id: booking.id, kind, status: 'pending' }).first('id')) {
        return res.status(409).json({ error: 'You already reported this. OMARI is reviewing it.' });
      }
    } else if (kind === 'deposit_refund') {
      if (isCommitmentDeposit(booking)) return res.status(409).json({ error: 'Cancel the job, or report that the provider didn\u2019t come' });
      if (!isCustomer) return res.status(403).json({ error: 'Only the customer who made this request can ask for the deposit back' });
      if (['completed', 'cancelled'].includes(booking.status)) return res.status(409).json({ error: `Cannot request a refund on a ${booking.status} booking` });
    } else {
      if (!isProvider) return res.status(403).json({ error: 'Only the assigned provider can dispute a completion' });
      if (!booking.provider_confirmed_at) return res.status(409).json({ error: 'Mark the job done yourself first -- see PATCH /bookings/:id/confirm-done' });
      if (booking.status === 'completed') return res.status(409).json({ error: 'This booking is already completed' });
    }

    const evidenceUrls = (req.files || []).map(f => '/' + path.relative(ROOT, f.path).replace(/\\/g, '/'));
    const [{ id }] = await db('service_booking_disputes').insert({
      booking_id: booking.id, kind, raised_by: req.user.id, reason: reason || null,
      evidence_urls: JSON.stringify(evidenceUrls), status: 'pending',
    }).returning('id');
    res.status(201).json({ id, message: 'Dispute submitted for review' });
  } catch (err) { reportError(err, { route: 'POST /api/services/market/bookings/:id/disputes', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// POST /api/services/market/bookings/:id/review — customer rates provider
router.post('/bookings/:id/review', requireAuth, async (req, res) => {
  try {
    const rating = Number(req.body?.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      return res.status(400).json({ error: 'rating must be 1-5' });
    }
    const review = typeof req.body?.review === 'string' ? req.body.review.trim() : '';
    if (review.length > REVIEW_MAX_LENGTH) return res.status(400).json({ error: `Keep the review under ${REVIEW_MAX_LENGTH} characters` });
    const booking = await db('service_bookings')
      .where({ id: req.params.id, customer_id: req.user.id }).first();
    if (!booking) return res.status(404).json({ error: 'Booking not found' });
    if (booking.status !== 'completed') {
      return res.status(400).json({ error: 'Can only review completed jobs' });
    }
    // Reviews are public (2026-12-19), so one per job and final.
    if (booking.rating != null) return res.status(409).json({ error: 'You already reviewed this job' });

    await db('service_bookings').where({ id: req.params.id }).update({
      rating, review: review || null, reviewed_at: new Date(), updated_at: new Date(),
    });
    if (booking.provider_id) await recalcProviderRating(db, booking.provider_id);
    res.json({ message: 'Review submitted' });
  } catch (err) { reportError(err, { route: 'POST /api/services/market/bookings/:id/review', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// The provider's public average and count, from reviews admin hasn't hidden.
export async function recalcProviderRating(conn, providerId) {
  const row = await conn('service_bookings')
    .where({ provider_id: providerId }).whereNotNull('rating').where({ review_hidden: false })
    .avg('rating as avg').count('id as n').first();
  const n = Number(row?.n) || 0;
  await conn('service_providers').where({ id: providerId }).update({
    rating: n ? Number(Number(row.avg).toFixed(1)) : 0, review_count: n,
  });
}

// POST /api/services/market/bookings/:id/review-reply {reply} -- the
// provider's one public reply to a review (editable).
router.post('/bookings/:id/review-reply', requireAuth, async (req, res) => {
  try {
    const reply = typeof req.body?.reply === 'string' ? req.body.reply.trim() : '';
    if (!reply) return res.status(400).json({ error: 'Write a reply' });
    if (reply.length > REVIEW_REPLY_MAX_LENGTH) return res.status(400).json({ error: `Keep the reply under ${REVIEW_REPLY_MAX_LENGTH} characters` });
    const booking = await db('service_bookings').where({ id: req.params.id }).first();
    if (!booking) return res.status(404).json({ error: 'Booking not found' });
    const provider = booking.provider_id ? await db('service_providers').where({ id: booking.provider_id }).first() : null;
    if (provider?.user_id !== req.user.id) return res.status(403).json({ error: 'Only the provider on this job can reply' });
    if (booking.rating == null) return res.status(409).json({ error: 'There is no review to reply to yet' });
    await db('service_bookings').where({ id: booking.id }).update({ review_reply: reply, review_reply_at: new Date() });
    res.json({ message: 'Reply posted' });
  } catch (err) { reportError(err, { route: 'POST /api/services/market/bookings/:id/review-reply', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// ── CATEGORIES & PRICING ───────────────────────────────────────────────────

// GET /api/services/market/categories — static list with price ranges
router.get('/categories', async (_req, res) => {
  res.json(SERVICE_CATEGORIES.map(c => ({
    ...c, deposit_amount: serviceDepositFor(c),
    // What a client pays today to book a visit, or null while deposits are off.
    commitment_deposit: serviceDepositsEnabled() ? serviceDepositFor(c) : null,
  })));
});

// GET /api/services/market/stats — marketplace stats
router.get('/stats', async (_req, res) => {
  try {
    const [providers, jobs, topPros] = await Promise.all([
      db('service_providers').where({ verified: true }).count('id as n').first(),
      db('service_bookings').where({ status: 'completed' }).count('id as n').first(),
      db('service_providers').where({ top_pro: true }).count('id as n').first(),
    ]);
    res.json({
      total_providers: Number(providers.n) || 0,
      jobs_completed:  Number(jobs.n) || 0,
      top_pros:        Number(topPros.n) || 0,
    });
  } catch (err) { reportError(err, { route: 'GET /api/services/market/stats', userId: req.user?.id }); res.status(500).json({ error: err.message }); }
});

export { applyBookingConfirmation };
export default router;
