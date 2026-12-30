import { Router } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { v2 as cloudinary } from 'cloudinary';
import { db } from '../db.js';
import { can } from '../owner.js';
import { attachStayExtras } from '../stayExtras.js';
import { findPublicListing } from '../publicListing.js';
import { requireAuth, requireRole, optionalUserId } from '../middleware/auth.js';
import { agentListingBlock, AGENT_ID_REQUIRED_CODE } from '../agentIdentity.js';
import { reportError } from '../errors.js';
import { geocodePlace } from './geocode.js';
import { deriveStayVibe, STAY_VIBES } from '../stayVibe.js';
import { findDestination, whereInDestination } from '../stayDestinations.js';
import { TARGET_GUESTS, BOOKING_DURATIONS, upsertStayListingMeta } from '../stayListingMeta.js';
import { stayTierOrderSql } from '../../shared/stay-tiers.js';
import { parseAcres } from '../../shared/plot-size.js';
import { isTourStop, tourStopLabel, withTourPhoto, withoutTourPhoto } from '../../shared/property-tour.js';
import { sniffImageType } from './avatars.js';

const router = Router();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..', '..');

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

// Buffers stay in memory just long enough to stream to Cloudinary -- never
// touch local disk, so nothing here depends on the server's own filesystem.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

function uploadToCloudinary(buffer, folder) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream({ folder }, (err, result) => {
      if (err) reject(err); else resolve(result);
    });
    stream.end(buffer);
  });
}

// Ownership-verification documents (title deed, lease) -- local disk, same
// pattern as server/routes/landlord.js's document uploads. Deliberately not
// Cloudinary: that's wired up above for public listing photos only, and a
// legal document isn't something to hand a public-URL-serving asset host.
const VERIFICATION_UPLOAD_DIR = path.join(ROOT, 'data', 'uploads', 'verifications');
const VERIFICATION_ALLOWED_MIME = new Set([
  'application/pdf', 'image/jpeg', 'image/png',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);
const uploadVerificationDoc = multer({
  storage: multer.diskStorage({
    destination: (req, _file, cb) => {
      const dir = path.join(VERIFICATION_UPLOAD_DIR, String(req.params.id));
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
    if (!VERIFICATION_ALLOWED_MIME.has(file.mimetype)) return cb(new Error('Unsupported file type'));
    cb(null, true);
  },
});

// GET /api/listings
router.get('/', async (req, res) => {
  try {
    const { type, county, min_price, max_price, beds, zoning, property_type, verified, off_plan, stay_vibe, destination, q, place, max_beds, min_acres, max_acres, guests, check_in, check_out, featured, building_id, limit = 50, offset = 0 } = req.query;
    // Left join, not inner: property_id is null for every standalone listing
    // (the overwhelming majority today), and an inner join would silently
    // drop them from every search result. building_id is this filter's own
    // name, never property_id -- that query key already means a listing id
    // elsewhere (server/routes/landlord.js's income-statement route).
    let query = db('listings as l')
      .join('users as u', 'l.agent_id', 'u.id')
      .leftJoin('properties as pr', 'l.property_id', 'pr.id')
      .where('l.status', 'live');
    query = query.where(function() {
      this.whereNull('l.property_id').orWhere('pr.status', 'live');
    });
    if (type)        query = query.where('l.type', type);
    if (county)       query = query.where('l.county', county);
    if (min_price)    query = query.where('l.price', '>=', Number(min_price));
    if (max_price)    query = query.where('l.price', '<=', Number(max_price));
    if (beds)         query = query.where('l.bedrooms', '>=', Number(beds));
    if (max_beds)     query = query.where('l.bedrooms', '<=', Number(max_beds));
    if (zoning)       query = query.where('l.zoning', zoning);
    // Plot size, over min_acres and up to max_acres. A plot whose size can't
    // be read has no acres and so never matches a size filter.
    if (min_acres)    query = query.where('l.acres', '>', Number(min_acres));
    if (max_acres)    query = query.where('l.acres', '<=', Number(max_acres));
    // Free text for a place: any part of the county, town or area, or of the
    // title, in any letter case.
    if (place) {
      const s = `%${String(place).trim().replace(/[\\%_]/g, '\\$&')}%`;
      query = query.where(b => b.whereILike('l.county', s).orWhereILike('l.town', s).orWhereILike('l.area', s).orWhereILike('l.title', s));
    }
    // Leaves out stays known to be too small. One that hasn't said how many
    // it sleeps is kept, and the host confirms.
    if (guests)       query = query.where(b => b.whereNull('l.max_guests').orWhere('l.max_guests', '>=', Number(guests)));
    // Leaves out stays already booked for any of these nights, using the same
    // rule that stops double bookings (bookings_no_overlapping_stay_dates).
    if (check_in && check_out) {
      const ymd = /^\d{4}-\d{2}-\d{2}$/;
      if (!ymd.test(check_in) || !ymd.test(check_out) || Number.isNaN(Date.parse(check_in)) || Number.isNaN(Date.parse(check_out)) || check_out <= check_in) {
        return res.status(400).json({ error: 'check_out must be after check_in' });
      }
      query = query.whereNotExists(function () {
        this.select(1).from('bookings as bk').whereRaw('bk.listing_id = l.id')
          .where('bk.type', 'stay').whereNot('bk.status', 'cancelled')
          .where('bk.check_in', '<', check_out).where('bk.check_out', '>', check_in);
      });
    }
    if (property_type) query = query.where('l.property_type', property_type);
    if (verified === 'true') query = query.where('l.verified', true);
    if (off_plan === 'true') query = query.where('l.off_plan', true);
    if (stay_vibe)    query = query.where('l.stay_vibe', stay_vibe);
    // The Stays page's Destinations tab ("Browse Stays" on a destination
    // card) -- matched on the listing's own county and town, see
    // server/stayDestinations.js. An unknown id matches nothing rather than
    // silently returning every listing.
    if (destination) {
      const dest = findDestination(String(destination));
      query = dest ? whereInDestination(query, dest, 'l') : query.whereRaw('false');
    }
    // An OMARI Select stay is featured automatically (shared/stay-tiers.js).
    if (featured)     query = query.where(b => b.where('l.featured', true).orWhere(s => s.where('l.type', 'stay').where('l.stay_tier', 'select')));
    if (building_id)  query = query.where('l.property_id', building_id);
    if (q) {
      const s = `%${q}%`;
      query = query.where(b => b.whereILike('l.title', s).orWhereILike('l.area', s).orWhereILike('l.town', s).orWhereILike('l.county', s));
    }
    const total = await query.clone().count('l.id as count').first();
    // Stays: OMARI Select first, then Verified, then the rest by date. A
    // non-stay row is always 'listed', so other searches keep date order.
    const rows  = await query.clone()
      .orderByRaw(stayTierOrderSql('l'))
      .orderBy('l.created_at', 'desc').limit(Number(limit)).offset(Number(offset))
      .select('l.*', 'u.name as agent_name', 'u.phone as agent_phone', 'u.role as agent_role', 'u.avatar_url as agent_avatar_url',
        'pr.title as building_title', 'pr.cover_photo as building_cover_photo');
    // A stay's seasonal deal and video links (server/stayExtras.js).
    await attachStayExtras(db, rows);
    res.json({ total: total.count, data: rows });
  } catch (err) { reportError(err, { route: 'GET /api/listings', userId: req.user?.id }); res.status(500).json({ error: err.message }); }
});

// GET /api/listings/mine — caller's own listings, any status. Left join,
// not inner: most listings have no stays_listings row at all, and
// direct_booking_link is null for every one of them -- same left-join-for-
// optional-metadata idiom as the public GET /'s properties join above.
router.get('/mine', requireAuth, async (req, res) => {
  try {
    // saves_count: how many people have liked (saved) each listing, so its
    // owner sees the interest alongside views (owner request 2026-12-15).
    const rows = await db('listings as l')
      .leftJoin('stays_listings as sl', 'l.id', 'sl.listing_id')
      .where('l.agent_id', req.user.id)
      .orderBy('l.created_at', 'desc')
      .select('l.*', 'sl.direct_booking_link',
        db.raw('(select count(*)::int from saved_properties sp where sp.listing_id = l.id) as saves_count'));
    res.json(rows);
  } catch (err) { reportError(err, { route: 'GET /api/listings/mine', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// GET /api/listings/:id
router.get('/:id', async (req, res) => {
  try {
    // Non-live is hidden from this public detail endpoint whether the
    // listing stands alone or belongs to a property -- a standalone listing
    // used to skip this check entirely since it only ran inside the
    // property_id branch, leaving pending/rejected standalone listings
    // (and their view counts) fully exposed to anyone who had the id.
    // findPublicListing() applies that rule and adds the agent and building
    // fields a listing card needs, so a shared /listing/<id> link can open
    // the listing on its own.
    const row = await findPublicListing(db, req.params.id);
    if (!row) return res.status(404).json({ error: 'Not found' });
    // Views are counted by POST /:id/view below, which the listing's quick
    // view calls however it was opened. Counting here too would count a
    // shared-link visit twice (this fetch, then the quick view).
    await attachStayExtras(db, [row]);
    res.json(row);
  } catch (err) { reportError(err, { route: 'GET /api/listings/:id', userId: req.user?.id }); res.status(500).json({ error: err.message }); }
});

// POST /api/listings/:id/view — public. Counts one view of a live listing,
// for its owner's dashboard. The quick view calls it once per listing per
// browser session (src/js/listings.js), whether the listing was opened from
// search or a shared link; before this, only a shared link opened with
// nothing cached was ever counted. The owner's own views don't count.
router.post('/:id/view', async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: 'Not found' });
    const listing = await db('listings').where({ id, status: 'live' }).first('id', 'agent_id');
    if (!listing) return res.status(404).json({ error: 'Not found' });
    const viewerId = optionalUserId(req);
    if (viewerId === null || viewerId !== listing.agent_id) {
      await db('listings').where({ id }).increment('views', 1);
    }
    res.status(204).end();
  } catch (err) { reportError(err, { route: 'POST /api/listings/:id/view' }); res.status(500).json({ error: err.message }); }
});

// POST /api/listings — agent, landlord, or host (a host's room types are
// real listings under their building, same as a landlord's units)
router.post('/', requireAuth, requireRole('agent','landlord','host','admin'), async (req, res) => {
  try {
    const { title, type, property_type, county, town, area, price, price_unit, bedrooms, bathrooms,
            size, description, features, zoning, nightly_rate, cleaning_fee, deposit_amount,
            property_id, unit_type, unit_count, off_plan, save_as_draft,
            stay_vibe, target_guest, booking_duration, weekly_rate, monthly_rate, max_guests } = req.body;
    if (!title || !type || !county || !town || !price) {
      return res.status(400).json({ error: 'title, type, county, town, price required' });
    }
    const idBlock = await agentListingBlock(db, req.user);
    if (idBlock) return res.status(403).json({ error: idBlock, code: AGENT_ID_REQUIRED_CODE });
    // Stay search details from the Add a Stay form. Each is checked against
    // the exact codes the Stays page filters on, so a listing can never be
    // stored under a category, guest type or duration no filter will ever
    // match.
    if (type === 'stay') {
      if (stay_vibe && !STAY_VIBES.includes(stay_vibe)) {
        return res.status(400).json({ error: `stay_vibe must be one of: ${STAY_VIBES.join(', ')}` });
      }
      if (target_guest && !TARGET_GUESTS.includes(target_guest)) {
        return res.status(400).json({ error: `target_guest must be one of: ${TARGET_GUESTS.join(', ')}` });
      }
      if (booking_duration && !BOOKING_DURATIONS[booking_duration]) {
        return res.status(400).json({ error: `booking_duration must be one of: ${Object.keys(BOOKING_DURATIONS).join(', ')}` });
      }
    }
    // Grouping this listing as one unit type under a building (see
    // server/routes/properties.js) is opt-in and ownership-checked the same
    // way the listing itself is: you can only add a unit type to a building
    // you own.
    if (property_id) {
      const owns = await db('properties').where({ id: property_id, agent_id: req.user.id }).first();
      if (!owns) return res.status(403).json({ error: 'Not your property' });
      if (owns.status === 'archived') return res.status(409).json({ error: 'This property is archived' });
    }
    if (save_as_draft === true && (req.user.role !== 'landlord' || !property_id)) {
      return res.status(400).json({ error: 'Only landlords can save a unit type privately under a property' });
    }
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g,'-') + '-' + Date.now();
    // Best-effort, never blocks creation: a listing LocationIQ couldn't
    // place (not configured, down, an unrecognized area name) just doesn't
    // get a Map Search pin yet -- the same "feature just isn't on" shape as
    // deposit_amount/property_id above, not an error worth surfacing here.
    let geo = null;
    try { geo = await geocodePlace([area, town, county].filter(Boolean).join(', ')); } catch (e) { /* leave lat/lng null */ }
    const [{ id }] = await db('listings').insert({
      slug, title, type, property_type: property_type || null, county, town, area, price, price_unit,
      bedrooms, bathrooms, size, description,
      acres: type === 'land' ? parseAcres(size) : null,
      max_guests: type === 'stay' && Number.isInteger(Number(max_guests)) && Number(max_guests) > 0 && Number(max_guests) <= 500 ? Number(max_guests) : null,
      features: JSON.stringify(features || []),
      zoning, nightly_rate, cleaning_fee,
      deposit_amount: type === 'rent' ? deposit_amount : null,
      off_plan: type === 'buy' ? !!off_plan : false,
      // Derived from county unless the host picked a category on the Add a
      // Stay form (validated above) -- see server/stayVibe.js.
      stay_vibe: type === 'stay' ? (stay_vibe || deriveStayVibe(county)) : null,
      property_id: property_id || null, unit_type: unit_type || null, unit_count: unit_count || null,
      lat: geo?.lat ?? null, lng: geo?.lng ?? null,
      agent_id: req.user.id, status: save_as_draft === true ? 'draft' : 'pending',
    }).returning('id');
    // A stay with search details gets its stays_listings row in the same
    // request, so it shows up under the Monthly Stays tab and its guest-type
    // chips once approved -- before this, nothing ever tagged a listing with
    // a guest type, and those chips could only ever come back empty (WI-37).
    const hasStayMeta = booking_duration || target_guest || weekly_rate || monthly_rate;
    if (type === 'stay' && hasStayMeta) {
      const nights = BOOKING_DURATIONS[booking_duration || 'short'];
      await upsertStayListingMeta(db, { id, title }, {
        target_guest: target_guest || null,
        weekly_rate: weekly_rate || null,
        monthly_rate: monthly_rate || null,
        min_nights: nights.min_nights, max_nights: nights.max_nights,
      });
    }
    res.status(201).json({ id, slug, message: save_as_draft === true ? 'Unit type saved privately' : 'Listing submitted for review' });
  } catch (err) { reportError(err, { route: 'POST /api/listings', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// Submit a private landlord unit without exposing the other private units.
router.post('/:id/submit', requireAuth, requireRole('landlord'), async (req, res) => {
  try {
    const result = await db.transaction(async trx => {
      const listing = await trx('listings').where({ id: req.params.id }).forUpdate().first();
      if (!listing) return { status: 404, error: 'Unit type not found' };
      if (listing.agent_id !== req.user.id) return { status: 403, error: 'Not your unit type' };
      if (!['draft', 'unlisted'].includes(listing.status)) {
        return { status: 409, error: 'Only private or unlisted unit types can be submitted' };
      }
      if (listing.property_id) {
        const property = await trx('properties').where({ id: listing.property_id, agent_id: req.user.id }).forUpdate().first();
        if (!property || !['draft', 'pending', 'live'].includes(property.status)) {
          return { status: 409, error: 'This property cannot be submitted for review' };
        }
        if (property.status === 'draft') {
          await trx('properties').where({ id: property.id }).update({ status: 'pending', updated_at: new Date() });
        }
      }
      await trx('listings').where({ id: listing.id }).update({ status: 'pending', updated_at: new Date() });
      return { status: 200 };
    });
    if (result.error) return res.status(result.status).json({ error: result.error });
    res.json({ message: 'Unit type submitted for review' });
  } catch (err) {
    reportError(err, { route: 'POST /api/listings/:id/submit', userId: req.user.id });
    res.status(500).json({ error: 'Could not submit unit type for review' });
  }
});

// Agents and hosts take a listing off the public site, and put it back.
// Unlisting hides it everywhere the public looks (every public query filters
// on status 'live') without deleting it, its photos, enquiries or bookings.
// Relisting returns it to what it was: a listing that was live goes straight
// back live (an owner can already edit a live listing without re-review), and
// one still waiting for review goes back to waiting. Landlords keep their own
// unit-type flow below, so their requests skip this route.
const OWNER_LISTING_ACTIONS = {
  unlist: { from: ['live', 'pending'], message: 'Listing unlisted. It no longer shows on OMARI; relist it any time.' },
  relist: { from: ['unlisted'], message: null },
};
router.post('/:id/:action(unlist|relist)', requireAuth, (req, res, next) => (
  req.user.role === 'landlord' ? next('route') : next()
), async (req, res) => {
  try {
    const action = req.params.action;
    const result = await db.transaction(async trx => {
      const listing = await trx('listings').where({ id: req.params.id }).forUpdate().first();
      if (!listing) return { status: 404, error: 'Listing not found' };
      if (listing.agent_id !== req.user.id) return { status: 403, error: 'Not your listing' };
      if (!OWNER_LISTING_ACTIONS[action].from.includes(listing.status)) {
        return { status: 409, error: action === 'unlist'
          ? 'Only a live listing, or one waiting for review, can be unlisted'
          : 'Only an unlisted listing can be relisted' };
      }
      if (listing.property_id) {
        const property = await trx('properties').where({ id: listing.property_id }).first();
        if (property && property.status === 'archived') return { status: 409, error: 'This property is archived' };
      }
      const update = action === 'unlist'
        ? { status: 'unlisted', unlisted_from: listing.status }
        : { status: listing.unlisted_from === 'live' ? 'live' : 'pending', unlisted_from: null };
      await trx('listings').where({ id: listing.id }).update({ ...update, updated_at: new Date() });
      return { status: 200, to: update.status };
    });
    if (result.error) return res.status(result.status).json({ error: result.error });
    const message = action === 'unlist' ? OWNER_LISTING_ACTIONS.unlist.message
      : result.to === 'live' ? 'Listing relisted. It is live on OMARI again.'
      : 'Listing relisted. It is back in the review queue.';
    res.json({ message, status: result.to });
  } catch (err) {
    reportError(err, { route: 'POST /api/listings/:id/' + req.params.action, userId: req.user.id });
    res.status(500).json({ error: 'Could not change this listing. Please try again.' });
  }
});

router.post('/:id/:action(unlist|archive|restore)', requireAuth, requireRole('landlord'), async (req, res) => {
  try {
    const transitions = {
      unlist: { from: ['live', 'pending'], to: 'unlisted', message: 'Unit type unlisted' },
      archive: { from: ['draft', 'pending', 'live', 'rejected', 'unlisted'], to: 'archived', message: 'Unit type archived' },
      restore: { from: ['archived'], to: 'draft', message: 'Unit type restored privately' },
    };
    const transition = transitions[req.params.action];
    const result = await db.transaction(async trx => {
      const listing = await trx('listings').where({ id: req.params.id }).forUpdate().first();
      if (!listing) return { status: 404, error: 'Unit type not found' };
      if (listing.agent_id !== req.user.id) return { status: 403, error: 'Not your unit type' };
      if (!transition.from.includes(listing.status)) return { status: 409, error: 'This action is not available for the current status' };
      if (listing.property_id) {
        const property = await trx('properties').where({ id: listing.property_id, agent_id: req.user.id }).first();
        if (!property || property.status === 'archived') return { status: 409, error: 'This property is archived' };
      }
      await trx('listings').where({ id: listing.id }).update({ status: transition.to, updated_at: new Date() });
      return { status: 200 };
    });
    if (result.error) return res.status(result.status).json({ error: result.error });
    res.json({ message: transition.message, status: transition.to });
  } catch (err) {
    reportError(err, { route: 'POST /api/listings/:id/:action', userId: req.user.id });
    res.status(500).json({ error: 'Could not change unit type status' });
  }
});

// PUT /api/listings/:id
router.put('/:id', requireAuth, async (req, res) => {
  try {
    const row = await db('listings').where({ id: req.params.id }).first();
    if (!row) return res.status(404).json({ error: 'Not found' });
    const isAdmin = can(req.user, 'listings.manage');
    if (row.agent_id !== req.user.id && !isAdmin) {
      return res.status(403).json({ error: 'Not your listing' });
    }
    if (row.status === 'archived' && !isAdmin) {
      return res.status(409).json({ error: 'This unit type is archived — restore it first' });
    }
    const allowed = ['title','price','description','features','photos','cover_photo','deposit_amount',
      'property_id','unit_type','unit_count'];
    if (isAdmin) allowed.push('status');
    const update  = {};
    allowed.forEach(k => { if (req.body[k] !== undefined) update[k] = req.body[k]; });
    if (req.body.max_guests !== undefined) {
      const n = req.body.max_guests;
      if (row.type !== 'stay' || !Number.isInteger(n) || n < 1 || n > 500) return res.status(400).json({ error: 'Enter how many guests this stay sleeps, from 1 to 500' });
      update.max_guests = n;
    }
    if (update.property_id) {
      const owns = await db('properties').where({ id: update.property_id, agent_id: req.user.id }).first();
      if (!owns && !isAdmin) return res.status(403).json({ error: 'Not your property' });
    }
    await db('listings').where({ id: req.params.id }).update(update);
    res.json({ message: 'Updated' });
  } catch (err) { reportError(err, { route: 'PUT /api/listings/:id', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// POST /api/listings/:id/photos — attach photos to an already-created listing.
// Kept as its own step rather than folded into POST / above, since that route
// takes a plain JSON body and this one needs multipart/form-data for files.
router.post('/:id/photos', requireAuth, upload.array('photos', 20), async (req, res) => {
  try {
    const listing = await db('listings').where({ id: req.params.id }).first();
    if (!listing) return res.status(404).json({ error: 'Listing not found' });
    if (listing.agent_id !== req.user.id && !can(req.user, 'listings.manage')) {
      return res.status(403).json({ error: 'Not your listing' });
    }
    if (listing.status === 'archived') {
      return res.status(409).json({ error: 'This unit type is archived — restore it first' });
    }
    if (!req.files || !req.files.length) return res.status(400).json({ error: 'No photos provided' });

    const uploaded = await Promise.all(
      req.files.map(f => uploadToCloudinary(f.buffer, `omari/listings/${listing.id}`))
    );
    const urls = uploaded.map(u => u.secure_url);
    const existingPhotos = Array.isArray(listing.photos) ? listing.photos : [];
    const photos = existingPhotos.concat(urls);
    const coverPhoto = listing.cover_photo || urls[0];
    await db('listings').where({ id: listing.id }).update({
      photos: JSON.stringify(photos),
      cover_photo: coverPhoto,
    });
    res.json({ message: 'Photos uploaded', photos, cover_photo: coverPhoto });
  } catch (err) { reportError(err, { route: 'POST /api/listings/:id/photos', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// ── Property tour (shared/property-tour.js) ─────────────────────────────
// One photo per stop. The owner (or an admin) adds, replaces or removes them
// one at a time, so a dropped connection never loses the rest of the tour.
async function ownTourListing(trx, req) {
  const id = Number(req.params.id);
  const listing = Number.isInteger(id) && id > 0 ? await trx('listings').where({ id }).forUpdate().first() : null;
  if (!listing) return { status: 404, error: 'Listing not found' };
  if (listing.agent_id !== req.user.id && !can(req.user, 'listings.manage')) return { status: 403, error: 'Not your listing' };
  if (listing.status === 'archived') return { status: 409, error: 'This unit type is archived — restore it first' };
  if (!isTourStop(listing.type, req.params.stop)) return { status: 400, error: 'Unknown tour stop' };
  return { listing };
}

router.post('/:id/tour/:stop', requireAuth, (req, res, next) => {
  upload.single('photo')(req, res, err => {
    if (err) return res.status(400).json({ error: 'The photo must be a JPG, PNG or WebP under 10 MB.' });
    next();
  });
}, async (req, res) => {
  try {
    // Checked before the upload, so nobody can fill storage through a
    // listing that isn't theirs.
    const check = await db.transaction(trx => ownTourListing(trx, req));
    if (check.error) return res.status(check.status).json({ error: check.error });
    if (!req.file) return res.status(400).json({ error: 'Choose a photo' });
    if (!sniffImageType(req.file.buffer)) return res.status(400).json({ error: 'That file is not a JPG, PNG or WebP image.' });
    const uploaded = await uploadToCloudinary(req.file.buffer, `omari/listings/${check.listing.id}/tour`);
    const result = await db.transaction(async trx => {
      const again = await ownTourListing(trx, req);
      if (again.error) return again;
      const { listing } = again;
      const tour_photos = withTourPhoto(listing, {
        stop: req.params.stop, label: tourStopLabel(listing.type, req.params.stop, req.body.label), url: uploaded.secure_url,
      });
      await trx('listings').where({ id: listing.id }).update({ tour_photos: JSON.stringify(tour_photos), updated_at: new Date() });
      return { tour_photos };
    });
    if (result.error) return res.status(result.status).json({ error: result.error });
    res.json({ message: 'Tour photo saved', tour_photos: result.tour_photos });
  } catch (err) { reportError(err, { route: 'POST /api/listings/:id/tour/:stop', userId: req.user.id }); res.status(500).json({ error: 'Could not save this photo. Please try again.' }); }
});

router.delete('/:id/tour/:stop', requireAuth, async (req, res) => {
  try {
    const result = await db.transaction(async trx => {
      const own = await ownTourListing(trx, req);
      if (own.error) return own;
      const tour_photos = withoutTourPhoto(own.listing, req.params.stop);
      await trx('listings').where({ id: own.listing.id }).update({ tour_photos: JSON.stringify(tour_photos), updated_at: new Date() });
      return { tour_photos };
    });
    if (result.error) return res.status(result.status).json({ error: result.error });
    res.json({ message: 'Tour photo removed', tour_photos: result.tour_photos });
  } catch (err) { reportError(err, { route: 'DELETE /api/listings/:id/tour/:stop', userId: req.user.id }); res.status(500).json({ error: 'Could not remove this photo. Please try again.' }); }
});

// POST /api/listings/:id/verification — submit an ownership document (title
// deed, lease agreement) for admin review. One active submission per listing;
// resubmitting replaces it and resets status back to pending.
router.post('/:id/verification', requireAuth, (req, res, next) => {
  uploadVerificationDoc.single('document')(req, res, err => {
    if (err) return res.status(400).json({ error: err.message });
    next();
  });
}, async (req, res) => {
  try {
    const listing = await db('listings').where({ id: req.params.id }).first();
    if (!listing) return res.status(404).json({ error: 'Listing not found' });
    if (listing.agent_id !== req.user.id && !can(req.user, 'listings.manage')) {
      return res.status(403).json({ error: 'Not your listing' });
    }
    if (!req.file) return res.status(400).json({ error: 'document is required' });

    const existing = await db('listing_verifications').where({ listing_id: listing.id }).first();
    if (existing) {
      const oldPath = path.join(ROOT, existing.file_path);
      fs.unlink(oldPath, () => {});
    }

    const relPath = path.relative(ROOT, req.file.path);
    const record = {
      listing_id: listing.id,
      submitted_by: req.user.id,
      document_type: req.body.document_type || 'title_deed',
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
      await db('listing_verifications').where({ id: existing.id }).update(record);
    } else {
      await db('listing_verifications').insert(record);
    }
    res.status(201).json({ message: 'Verification document submitted' });
  } catch (err) { reportError(err, { route: 'POST /api/listings/:id/verification', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// GET /api/listings/:id/verification — the owner's own submission status
router.get('/:id/verification', requireAuth, async (req, res) => {
  try {
    const listing = await db('listings').where({ id: req.params.id }).first();
    if (!listing) return res.status(404).json({ error: 'Listing not found' });
    if (listing.agent_id !== req.user.id && !can(req.user, 'listings.manage')) {
      return res.status(403).json({ error: 'Not your listing' });
    }
    const row = await db('listing_verifications').where({ listing_id: req.params.id })
      .select('id', 'document_type', 'filename', 'status', 'rejection_reason', 'created_at', 'reviewed_at').first();
    res.json(row || null);
  } catch (err) { reportError(err, { route: 'GET /api/listings/:id/verification', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// DELETE /api/listings/:id
router.delete('/:id', requireAuth, async (req, res) => {
  try {
    const row = await db('listings').where({ id: req.params.id }).first();
    if (!row) return res.status(404).json({ error: 'Not found' });
    if (row.agent_id !== req.user.id && !can(req.user, 'listings.manage')) {
      return res.status(403).json({ error: 'Not your listing' });
    }
    await db('listings').where({ id: req.params.id }).delete();
    res.json({ message: 'Deleted' });
  } catch (err) { reportError(err, { route: 'DELETE /api/listings/:id', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

export default router;
