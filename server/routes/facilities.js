import { Router } from 'express';
import multer from 'multer';
import { v2 as cloudinary } from 'cloudinary';
import { db } from '../db.js';
import { can } from '../owner.js';
import { requireAuth } from '../middleware/auth.js';
import { reportError } from '../errors.js';
import { sniffImageType } from './avatars.js';

// Host-owned bookable extras (Sawela Resort's Spa, Go-Karting, a Conference
// Room) -- see server/db.js's listing_facilities comment for why this is a
// dedicated table rather than a reuse of provider_services. A facility
// belongs to a property or a standalone listing, not to a provider identity,
// so ownership here is always checked against properties.agent_id/
// listings.agent_id, the same field (and same meaning -- the owning
// landlord/agent/host account) every other properties/listings route
// already checks against.

const router = Router();

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});
const MAX_FACILITY_PHOTOS = 10;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

// OMARI REVIEWER finding (High, confirmed): rate_unit went straight from the
// request body into the database and back out to the public booking page's
// innerHTML with no escaping on that one field (name is escaped; rate_unit
// was simply missed) -- a host could PATCH it to a script payload and steal
// a guest's or admin's session the moment they opened that stay's booking
// modal. Closing it here, not just on the client: an allowlist is the real
// fix (nothing reaches the page that was never a real option to begin with),
// client-side escaping is defense in depth, not the primary fix.
const VALID_RATE_UNITS = ['per_booking', 'per_night', 'per_guest', 'per_session'];
const VALID_STATUSES = ['live', 'hidden'];
// Same reasoning for price: a negative value would subtract from a stay's
// total (and shrink the service fee and any commission with it), and a
// non-numeric value reaches the decimal column as a raw, unhandled 500.
// MAX_PRICE is a generous sanity ceiling, not a real business limit --
// nothing in Kenyan market pricing for a bookable extra should ever
// approach it, so it only exists to catch a typo or an attempted overflow.
const MAX_PRICE = 10_000_000;
function priceError(price) {
  const n = Number(price);
  if (!Number.isFinite(n) || n < 0) return 'price must be a non-negative number';
  if (n > MAX_PRICE) return `price must not exceed ${MAX_PRICE}`;
  return null;
}
function uploadToCloudinary(buffer, folder) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream({ folder }, (err, result) => {
      if (err) reject(err); else resolve(result);
    });
    stream.end(buffer);
  });
}

// Resolves who actually owns a property_id/listing_id pair, so every write
// route below can share one ownership check instead of five slightly
// different copies of the same two lookups.
async function resolveOwner(propertyId, listingId) {
  if (propertyId) {
    const property = await db('properties').where({ id: propertyId }).first();
    return property ? property.agent_id : null;
  }
  if (listingId) {
    const listing = await db('listings').where({ id: listingId }).first();
    return listing ? listing.agent_id : null;
  }
  return null;
}

// GET /api/facilities/mine — every facility across every property/listing
// the caller owns, regardless of status, with the parent's own title
// attached so the Host Dashboard can group them without a second round
// trip. Defined before GET /:id so 'mine' isn't swallowed as an :id param,
// same ordering listings.js/properties.js use for their own /mine routes.
router.get('/mine', requireAuth, async (req, res) => {
  try {
    const myProperties = await db('properties').where({ agent_id: req.user.id }).select('id');
    const myListings = await db('listings').where({ agent_id: req.user.id }).select('id');
    const propertyIds = myProperties.map(p => p.id);
    const listingIds = myListings.map(l => l.id);
    if (!propertyIds.length && !listingIds.length) return res.json([]);

    const rows = await db('listing_facilities as f')
      .leftJoin('properties as p', 'f.property_id', 'p.id')
      .leftJoin('listings as l', 'f.listing_id', 'l.id')
      .where(qb => {
        if (propertyIds.length) qb.orWhereIn('f.property_id', propertyIds);
        if (listingIds.length) qb.orWhereIn('f.listing_id', listingIds);
      })
      .orderBy('f.created_at', 'desc')
      .select('f.*', 'p.title as property_title', 'l.title as listing_title');
    res.json(rows);
  } catch (err) { reportError(err, { route: 'GET /api/facilities/mine', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// GET /api/facilities/for-listing/:listingId — public, live-only. The real
// source the stay-booking modal reads from: property-level facilities when
// the listing has a property_id (so every room type under that property
// offers the same Spa/Go-Karting), the listing's own otherwise.
router.get('/for-listing/:listingId', async (req, res) => {
  try {
    const listing = await db('listings').where({ id: req.params.listingId }).first();
    if (!listing) return res.status(404).json({ error: 'Listing not found' });
    const rows = listing.property_id
      ? await db('listing_facilities').where({ property_id: listing.property_id, status: 'live' })
      : await db('listing_facilities').where({ listing_id: listing.id, status: 'live' });
    res.json(rows);
  } catch (err) { reportError(err, { route: 'GET /api/facilities/for-listing/:listingId', userId: req.user?.id }); res.status(500).json({ error: err.message }); }
});

// POST /api/facilities — exactly one of property_id/listing_id required.
router.post('/', requireAuth, async (req, res) => {
  try {
    const { property_id, listing_id, name, description, price, rate_unit } = req.body;
    if ((!property_id && !listing_id) || (property_id && listing_id)) {
      return res.status(400).json({ error: 'Provide exactly one of property_id or listing_id' });
    }
    if (!name || price == null) return res.status(400).json({ error: 'name and price required' });
    const priceErr = priceError(price);
    if (priceErr) return res.status(400).json({ error: priceErr });
    if (rate_unit !== undefined && !VALID_RATE_UNITS.includes(rate_unit)) {
      return res.status(400).json({ error: `rate_unit must be one of: ${VALID_RATE_UNITS.join(', ')}` });
    }

    const ownerId = await resolveOwner(property_id, listing_id);
    if (ownerId == null) return res.status(404).json({ error: 'Property or listing not found' });
    if (ownerId !== req.user.id && !can(req.user, 'listings.manage')) {
      return res.status(403).json({ error: 'Not yours to add a facility to' });
    }

    const [{ id }] = await db('listing_facilities').insert({
      property_id: property_id || null, listing_id: listing_id || null,
      name, description: description || null, price: Number(price),
      rate_unit: rate_unit || 'per_booking',
    }).returning('id');
    res.status(201).json({ id });
  } catch (err) { reportError(err, { route: 'POST /api/facilities', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// PATCH /api/facilities/:id
router.patch('/:id', requireAuth, async (req, res) => {
  try {
    const facility = await db('listing_facilities').where({ id: req.params.id }).first();
    if (!facility) return res.status(404).json({ error: 'Facility not found' });
    const ownerId = await resolveOwner(facility.property_id, facility.listing_id);
    if (ownerId !== req.user.id && !can(req.user, 'listings.manage')) {
      return res.status(403).json({ error: 'Not your facility' });
    }
    if (req.body.price !== undefined) {
      const priceErr = priceError(req.body.price);
      if (priceErr) return res.status(400).json({ error: priceErr });
    }
    if (req.body.rate_unit !== undefined && !VALID_RATE_UNITS.includes(req.body.rate_unit)) {
      return res.status(400).json({ error: `rate_unit must be one of: ${VALID_RATE_UNITS.join(', ')}` });
    }
    if (req.body.status !== undefined && !VALID_STATUSES.includes(req.body.status)) {
      return res.status(400).json({ error: `status must be one of: ${VALID_STATUSES.join(', ')}` });
    }

    const allowed = ['name', 'description', 'price', 'rate_unit', 'status'];
    const update = {};
    allowed.forEach(k => { if (req.body[k] !== undefined) update[k] = req.body[k]; });
    if (update.price !== undefined) update.price = Number(update.price);
    await db('listing_facilities').where({ id: facility.id }).update(update);
    res.json({ message: 'Updated' });
  } catch (err) { reportError(err, { route: 'PATCH /api/facilities/:id', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// DELETE /api/facilities/:id
router.delete('/:id', requireAuth, async (req, res) => {
  try {
    const facility = await db('listing_facilities').where({ id: req.params.id }).first();
    if (!facility) return res.status(404).json({ error: 'Facility not found' });
    const ownerId = await resolveOwner(facility.property_id, facility.listing_id);
    if (ownerId !== req.user.id && !can(req.user, 'listings.manage')) {
      return res.status(403).json({ error: 'Not your facility' });
    }
    await db('listing_facilities').where({ id: facility.id }).delete();
    res.json({ message: 'Deleted' });
  } catch (err) { reportError(err, { route: 'DELETE /api/facilities/:id', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// POST /api/facilities/:id/photos
router.post('/:id/photos', requireAuth, upload.array('photos', 10), async (req, res) => {
  try {
    const facility = await db('listing_facilities').where({ id: req.params.id }).first();
    if (!facility) return res.status(404).json({ error: 'Facility not found' });
    const ownerId = await resolveOwner(facility.property_id, facility.listing_id);
    if (ownerId !== req.user.id && !can(req.user, 'listings.manage')) {
      return res.status(403).json({ error: 'Not your facility' });
    }
    if (!req.files || !req.files.length) return res.status(400).json({ error: 'No photos provided' });
    // Check the bytes, not the browser's file type label: a renamed PDF or
    // video says image/* but would show as a broken picture to guests.
    if (req.files.some(f => !sniffImageType(f.buffer))) {
      return res.status(400).json({ error: 'Every file must be a JPG, PNG or WebP image.' });
    }
    const existingPhotos = Array.isArray(facility.photos) ? facility.photos : [];
    if (existingPhotos.length + req.files.length > MAX_FACILITY_PHOTOS) {
      const left = Math.max(0, MAX_FACILITY_PHOTOS - existingPhotos.length);
      return res.status(400).json({ error: left
        ? `A facility can have up to ${MAX_FACILITY_PHOTOS} photos. You can add ${left} more.`
        : `This facility already has ${MAX_FACILITY_PHOTOS} photos, the most it can have.` });
    }

    const uploaded = await Promise.all(
      req.files.map(f => uploadToCloudinary(f.buffer, `omari/facilities/${facility.id}`))
    );
    const urls = uploaded.map(u => u.secure_url);
    const photos = existingPhotos.concat(urls);
    const coverPhoto = facility.cover_photo || urls[0];
    await db('listing_facilities').where({ id: facility.id }).update({
      photos: JSON.stringify(photos), cover_photo: coverPhoto,
    });
    res.json({ message: 'Photos uploaded', photos, cover_photo: coverPhoto });
  } catch (err) {
    reportError(err, { route: 'POST /api/facilities/:id/photos', userId: req.user.id });
    // The storage service's own error text means nothing to a host.
    res.status(500).json({ error: 'The photos could not be saved right now. Please try again in a moment.' });
  }
});

export default router;
