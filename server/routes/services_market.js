import { Router } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { v2 as cloudinary } from 'cloudinary';
import { db } from '../db.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { isValidKenyanPhone } from '../phone.js';
import { releaseEntriesForSource } from '../ledger.js';
import { reportError } from '../errors.js';

const router = Router();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..', '..');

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

// Provider verification documents (national ID, business permit, trade
// certification) -- local disk, same pattern as server/routes/listings.js's
// ownership-verification uploads (see that file's comment): these are
// private identity/compliance documents, not public marketplace photos, so
// they don't go through the Cloudinary path other provider-facing uploads
// might use.
const PROVIDER_VERIFICATION_UPLOAD_DIR = path.join(ROOT, 'data', 'uploads', 'provider-verifications');
const PROVIDER_VERIFICATION_ALLOWED_MIME = new Set([
  'application/pdf', 'image/jpeg', 'image/png',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);
const uploadProviderVerificationDoc = multer({
  storage: multer.diskStorage({
    destination: (req, _file, cb) => {
      const dir = path.join(PROVIDER_VERIFICATION_UPLOAD_DIR, String(req.params.id));
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (_req, file, cb) => {
      const safeName = file.originalname.replace(/[^a-zA-Z0-9.\-_]/g, '_');
      cb(null, `${Date.now()}-${Math.round(Math.random() * 1e9)}-${safeName}`);
    },
  }),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!PROVIDER_VERIFICATION_ALLOWED_MIME.has(file.mimetype)) return cb(new Error('Unsupported file type'));
    cb(null, true);
  },
});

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

// GET /api/services/market/providers
router.get('/providers', async (req, res) => {
  try {
    const { skill, location, q, top_pro, limit = 30 } = req.query;
    let query = db('service_providers as sp')
      .leftJoin('users as u', 'sp.user_id', 'u.id')
      .where({ 'sp.verified': true, 'sp.available': true })
      .orderBy('sp.rating', 'desc')
      .limit(Number(limit))
      .select('sp.*', 'u.email', 'u.avatar_url'); // email is needed for the real contact links (WhatsApp/SMS/Email use sp.phone directly)
    if (location) query = query.where('sp.location', location);
    if (top_pro)  query = query.where({ 'sp.top_pro': true });
    if (q) query = query.whereLike('sp.name', `%${q}%`);
    // sp.skills is a json column -- Postgres has no LIKE operator for json, so
    // match against its text representation instead (a real, live 500 this
    // fixed: whereLike() only ever worked under this project's earlier SQLite
    // mode, where a json column silently degrades to text).
    if (skill) query = query.whereRaw('sp.skills::text ilike ?', [`%${skill}%`]);
    res.json(await query);
  } catch (err) { reportError(err, { route: 'GET /api/services/market/providers', userId: req.user?.id }); res.status(500).json({ error: err.message }); }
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
    res.json({ ...provider, items });
  } catch (err) { reportError(err, { route: 'GET /api/services/market/providers/me', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// GET /api/services/market/providers/:id
router.get('/providers/:id', async (req, res) => {
  try {
    const provider = await db('service_providers').where({ id: req.params.id }).first();
    if (!provider) return res.status(404).json({ error: 'Provider not found' });
    const recent_reviews = await db('service_bookings')
      .where({ provider_id: provider.id })
      .whereNotNull('review')
      .orderBy('updated_at', 'desc')
      .limit(10)
      .select('rating', 'review', 'service_category', 'updated_at');
    // Public view: only live items, fetched fresh rather than relying on any
    // client-side cache -- same reasoning as properties.js's GET /:id.
    const items = await db('provider_services').where({ provider_id: provider.id, status: 'live' });
    res.json({ ...provider, recent_reviews, items });
  } catch (err) { reportError(err, { route: 'GET /api/services/market/providers/:id', userId: req.user?.id }); res.status(500).json({ error: err.message }); }
});

// POST /api/services/market/providers — register as service provider
router.post('/providers', requireAuth, async (req, res) => {
  try {
    const { name, phone, skills, location, hourly_rate, bio } = req.body;
    if (!name || !phone || !skills) {
      return res.status(400).json({ error: 'name, phone, and skills required' });
    }
    // This phone is what the real Contact-a-provider WhatsApp/Call/SMS links
    // get built from -- required, so it also has to actually be a phone.
    if (!isValidKenyanPhone(phone)) {
      return res.status(400).json({ error: 'Please enter a valid Kenyan phone number' });
    }
    const existing = await db('service_providers').where({ user_id: req.user.id }).first();
    if (existing) return res.status(409).json({ error: 'Already registered as provider' });
    const [{ id }] = await db('service_providers').insert({
      user_id: req.user.id, name, phone,
      skills: JSON.stringify(Array.isArray(skills) ? skills : [skills]),
      location, hourly_rate, bio,
    }).returning('id');
    res.status(201).json({ id, message: 'Provider profile created — pending verification' });
  } catch (err) { reportError(err, { route: 'POST /api/services/market/providers', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// PUT /api/services/market/providers/:id — update own profile
router.put('/providers/:id', requireAuth, async (req, res) => {
  try {
    const provider = await db('service_providers').where({ id: req.params.id }).first();
    if (!provider) return res.status(404).json({ error: 'Not found' });
    if (provider.user_id !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Not your profile' });
    }
    const allowed = ['bio','hourly_rate','location','available','skills'];
    const update = {};
    allowed.forEach(k => { if (req.body[k] !== undefined) update[k] = req.body[k]; });
    // sp.skills is a json column -- pg needs it pre-serialized, same as the
    // POST route above; nothing called this with an array until now, so this
    // 500 (invalid input syntax for type json) went undetected until then.
    if (update.skills !== undefined) update.skills = JSON.stringify(Array.isArray(update.skills) ? update.skills : [update.skills]);
    await db('service_providers').where({ id: req.params.id }).update(update);
    res.json({ message: 'Profile updated' });
  } catch (err) { reportError(err, { route: 'PUT /api/services/market/providers/:id', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// ── Provider catalog items (provider_services) ──────────────────────────
// A provider's bookable offerings -- mirrors properties.js's unit-type
// listing routes exactly (see that file). Not role-gated beyond requireAuth:
// anyone who can self-register as a provider (any role, see POST /providers
// above) can add items to their own profile, same openness as the profile
// itself.

// POST /api/services/market/providers/:id/items — add a catalog item
router.post('/providers/:id/items', requireAuth, async (req, res) => {
  try {
    const provider = await db('service_providers').where({ id: req.params.id }).first();
    if (!provider) return res.status(404).json({ error: 'Provider not found' });
    if (provider.user_id !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Not your profile' });
    }
    const { name, description, price, rate_unit, capacity } = req.body;
    if (!name || !price) return res.status(400).json({ error: 'name and price are required' });
    const [{ id }] = await db('provider_services').insert({
      provider_id: provider.id, name, description, price,
      rate_unit: rate_unit || 'hour', capacity: capacity || null,
    }).returning('id');
    res.status(201).json({ id, message: 'Item submitted for review' });
  } catch (err) { reportError(err, { route: 'POST /api/services/market/providers/:id/items', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// PUT /api/services/market/providers/:id/items/:itemId — update an item
router.put('/providers/:id/items/:itemId', requireAuth, async (req, res) => {
  try {
    const provider = await db('service_providers').where({ id: req.params.id }).first();
    if (!provider) return res.status(404).json({ error: 'Provider not found' });
    if (provider.user_id !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Not your profile' });
    }
    const item = await db('provider_services').where({ id: req.params.itemId, provider_id: provider.id }).first();
    if (!item) return res.status(404).json({ error: 'Item not found' });
    const allowed = ['name', 'description', 'price', 'rate_unit', 'capacity', 'photos', 'cover_photo'];
    if (req.user.role === 'admin') allowed.push('status');
    const update = {};
    allowed.forEach(k => { if (req.body[k] !== undefined) update[k] = req.body[k]; });
    await db('provider_services').where({ id: item.id }).update(update);
    res.json({ message: 'Item updated' });
  } catch (err) { reportError(err, { route: 'PUT /api/services/market/providers/:id/items/:itemId', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// POST /api/services/market/providers/:id/items/:itemId/photos
router.post('/providers/:id/items/:itemId/photos', requireAuth, uploadItemPhotos.array('photos', 10), async (req, res) => {
  try {
    const provider = await db('service_providers').where({ id: req.params.id }).first();
    if (!provider) return res.status(404).json({ error: 'Provider not found' });
    if (provider.user_id !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Not your profile' });
    }
    const item = await db('provider_services').where({ id: req.params.itemId, provider_id: provider.id }).first();
    if (!item) return res.status(404).json({ error: 'Item not found' });
    if (!req.files || !req.files.length) return res.status(400).json({ error: 'No photos provided' });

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

// POST /api/services/market/providers/:id/verification — submit an identity
// or compliance document (national ID, business permit, certification) for
// admin review. One active submission per provider; resubmitting replaces it
// and resets status back to pending. Same shape as
// POST /api/listings/:id/verification.
router.post('/providers/:id/verification', requireAuth, (req, res, next) => {
  uploadProviderVerificationDoc.single('document')(req, res, err => {
    if (err) return res.status(400).json({ error: err.message });
    next();
  });
}, async (req, res) => {
  try {
    const provider = await db('service_providers').where({ id: req.params.id }).first();
    if (!provider) return res.status(404).json({ error: 'Service provider not found' });
    if (provider.user_id !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Not your provider profile' });
    }
    if (!req.file) return res.status(400).json({ error: 'document is required' });

    const existing = await db('provider_verifications').where({ provider_id: provider.id }).first();
    if (existing) {
      const oldPath = path.join(ROOT, existing.file_path);
      fs.unlink(oldPath, () => {});
    }

    const relPath = path.relative(ROOT, req.file.path);
    const record = {
      provider_id: provider.id,
      submitted_by: req.user.id,
      document_type: req.body.document_type || 'id_document',
      filename: req.file.originalname,
      file_path: relPath,
      file_size: req.file.size,
      status: 'pending',
      rejection_reason: null,
      reviewed_by: null,
      reviewed_at: null,
      updated_at: new Date(),
    };
    if (existing) {
      await db('provider_verifications').where({ id: existing.id }).update(record);
    } else {
      await db('provider_verifications').insert(record);
    }
    res.status(201).json({ message: 'Verification document submitted' });
  } catch (err) { reportError(err, { route: 'POST /api/services/market/providers/:id/verification', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// GET /api/services/market/providers/:id/verification — the owner's own
// submission status. Same shape as GET /api/listings/:id/verification.
router.get('/providers/:id/verification', requireAuth, async (req, res) => {
  try {
    const provider = await db('service_providers').where({ id: req.params.id }).first();
    if (!provider) return res.status(404).json({ error: 'Service provider not found' });
    if (provider.user_id !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Not your provider profile' });
    }
    const row = await db('provider_verifications').where({ provider_id: req.params.id })
      .select('id', 'document_type', 'filename', 'status', 'rejection_reason', 'created_at', 'reviewed_at').first();
    res.json(row || null);
  } catch (err) { reportError(err, { route: 'GET /api/services/market/providers/:id/verification', userId: req.user.id }); res.status(500).json({ error: err.message }); }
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
    const rows = await db('service_bookings')
      .where({ provider_id: provider.id })
      .orderBy('scheduled_at', 'asc');
    res.json(rows);
  } catch (err) { reportError(err, { route: 'GET /api/services/market/bookings/provider', userId: req.user.id }); res.status(500).json({ error: err.message }); }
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
    const isAdmin = req.user.role === 'admin';
    const isCustomer = booking.customer_id === req.user.id;
    const isProvider = provider?.user_id === req.user.id;
    if (!isAdmin && !isCustomer && !isProvider) {
      return res.status(403).json({ error: 'Not your booking' });
    }

    const serviceItem = booking.service_item_id
      ? await db('provider_services').where({ id: booking.service_item_id }).first()
      : null;

    res.json({
      ...booking,
      provider: provider ? {
        id: provider.id, name: provider.name, phone: provider.phone, rating: provider.rating,
        current_lat: provider.current_lat, current_lng: provider.current_lng,
        last_location_update: provider.last_location_update,
      } : null,
      service_item: serviceItem,
    });
  } catch (err) { reportError(err, { route: 'GET /api/services/market/bookings/:id', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// POST /api/services/market/bookings — customer books a service
router.post('/bookings', requireAuth, async (req, res) => {
  try {
    let { provider_id, service_item_id, service_category, description, location, pickup_lat, pickup_lng,
          scheduled_at, estimated_hours = 2, emergency = false } = req.body;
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

    // Calculate quoted amount
    let quoted_amount = null;
    if (item) {
      // 'day'/'event' items are priced flat per booking -- estimated_hours
      // (the only duration field this schema has today) only makes sense to
      // multiply against an hourly rate, not a day rate or a flat event fee.
      quoted_amount = item.rate_unit === 'hour' ? Number(item.price) * estimated_hours : Number(item.price);
      if (emergency) quoted_amount *= 1.5;
    } else if (provider_id) {
      const provider = await db('service_providers').where({ id: provider_id }).first();
      if (provider?.hourly_rate) {
        quoted_amount = provider.hourly_rate * estimated_hours;
        if (emergency) quoted_amount *= 1.5; // 50% surge for emergency
      }
    }

    const [{ id }] = await db('service_bookings').insert({
      reference: svcRef(), customer_id: req.user.id,
      provider_id, service_item_id: service_item_id || null, service_category, description, location,
      pickup_lat: pickup_lat || null, pickup_lng: pickup_lng || null,
      scheduled_at, estimated_hours, quoted_amount,
      emergency, status: 'pending',
    }).returning('id');
    res.status(201).json({ id, reference: (await db('service_bookings').where({ id }).first()).reference, quoted_amount });
  } catch (err) { reportError(err, { route: 'POST /api/services/market/bookings', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// PATCH /api/services/market/bookings/:id/status — update booking status
router.patch('/bookings/:id/status', requireAuth, async (req, res) => {
  try {
    const { status, final_amount, quoted_amount } = req.body;
    const valid = ['confirmed','in_progress','completed','cancelled'];
    if (!valid.includes(status)) return res.status(400).json({ error: 'Invalid status' });

    if (final_amount !== undefined && (!Number.isFinite(Number(final_amount)) || Number(final_amount) < 0)) {
      return res.status(400).json({ error: 'final_amount must be a non-negative number' });
    }
    if (quoted_amount !== undefined && (!Number.isFinite(Number(quoted_amount)) || Number(quoted_amount) <= 0)) {
      return res.status(400).json({ error: 'quoted_amount must be a positive number' });
    }

    let bookingId;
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
      const isAdmin = req.user.role === 'admin';
      const isCustomer = booking.customer_id === req.user.id;
      const isProvider = provider?.user_id === req.user.id;

      if (!isAdmin && !isCustomer && !isProvider) {
        const err = new Error('Not authorized to update this booking');
        err.status = 403;
        throw err;
      }

      const allowedTransitions = {
        pending: ['confirmed', 'cancelled'],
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
      const customerAction = status === 'cancelled' && ['pending', 'confirmed'].includes(booking.status);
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
      // Lets a provider without a preset hourly_rate (or one overriding the
      // auto-quote) name a real price when confirming a job -- without this,
      // a booking whose quoted_amount came back null at creation time could
      // never be paid via STK at all (AMOUNT_SOURCES keys collection off
      // quoted_amount, and there's no other route that ever sets it).
      if (quoted_amount !== undefined && !isAdmin && !isProvider) {
        const err = new Error('Only the assigned provider or an admin can set quoted_amount');
        err.status = 403;
        throw err;
      }

      const update = { status, updated_at: new Date() };
      if (final_amount !== undefined) update.final_amount = Number(final_amount);
      if (quoted_amount !== undefined) update.quoted_amount = Number(quoted_amount);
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
      // with its earnings still stuck pending, or vice versa.
      if (status === 'completed') {
        await releaseEntriesForSource(trx, 'service_bookings', booking.id, 'service_payment');
      }
      bookingId = booking.id;
    });
    io?.to(`booking:${bookingId}`).emit('booking:status', { bookingId, status });
    res.json({ message: 'Status updated' });
  } catch (err) { reportError(err, { route: 'PATCH /api/services/market/bookings/:id/status', userId: req.user.id }); res.status(err.status || 500).json({ error: err.message }); }
});

// POST /api/services/market/bookings/:id/review — customer rates provider
router.post('/bookings/:id/review', requireAuth, async (req, res) => {
  try {
    const { rating, review } = req.body;
    if (!rating || rating < 1 || rating > 5) {
      return res.status(400).json({ error: 'rating must be 1-5' });
    }
    const booking = await db('service_bookings')
      .where({ id: req.params.id, customer_id: req.user.id }).first();
    if (!booking) return res.status(404).json({ error: 'Booking not found' });
    if (booking.status !== 'completed') {
      return res.status(400).json({ error: 'Can only review completed jobs' });
    }

    await db('service_bookings').where({ id: req.params.id }).update({ rating, review, updated_at: new Date() });

    // Recalculate provider average rating
    if (booking.provider_id) {
      const ratings = await db('service_bookings')
        .where({ provider_id: booking.provider_id })
        .whereNotNull('rating')
        .avg('rating as avg').first();
      const newRating = Number(ratings.avg || 0).toFixed(1);
      await db('service_providers').where({ id: booking.provider_id }).update({ rating: newRating });
    }
    res.json({ message: 'Review submitted' });
  } catch (err) { reportError(err, { route: 'POST /api/services/market/bookings/:id/review', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// ── CATEGORIES & PRICING ───────────────────────────────────────────────────

// GET /api/services/market/categories — static list with price ranges
router.get('/categories', async (_req, res) => {
  res.json([
    { id: 'cleaning',    icon: '🧹', name: 'Cleaning',          desc: 'Move-in/out, deep clean, housekeeping',  rate_min: 800,  rate_max: 2500 },
    { id: 'plumbing',    icon: '🔧', name: 'Plumbing',           desc: 'Repairs, installations, emergency',      rate_min: 1500, rate_max: 4000 },
    { id: 'electrical',  icon: '⚡', name: 'Electrical',         desc: 'Wiring, fault detection, installations', rate_min: 1800, rate_max: 5000 },
    { id: 'carpentry',   icon: '🔨', name: 'Carpentry',          desc: 'Custom furniture, wardrobes, repairs',   rate_min: 2000, rate_max: 5000 },
    { id: 'painting',    icon: '🎨', name: 'Painting',           desc: 'Interior, exterior, feature walls',      rate_min: 1500, rate_max: 4000 },
    { id: 'landscaping', icon: '🌿', name: 'Landscaping',        desc: 'Garden design, lawn care, trees',        rate_min: 1200, rate_max: 3500 },
    { id: 'security',    icon: '🔒', name: 'Security Systems',   desc: 'CCTV, alarms, access control',           rate_min: 2500, rate_max: 15000 },
    { id: 'pest',        icon: '🐛', name: 'Pest Control',       desc: 'Termites, rodents, fumigation',          rate_min: 2800, rate_max: 6000 },
    { id: 'pool',        icon: '🏊', name: 'Pool Maintenance',   desc: 'Cleaning, chemicals, pump service',      rate_min: 1800, rate_max: 4000 },
    { id: 'moving',      icon: '🚛', name: 'Moving & Removals',  desc: 'Packing, transport, unpacking',          rate_min: 3000, rate_max: 12000 },
  ]);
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

export default router;
