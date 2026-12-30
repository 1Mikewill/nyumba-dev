import { Router } from 'express';
import multer from 'multer';
import { v2 as cloudinary } from 'cloudinary';
import { db } from '../db.js';
import { can } from '../owner.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { agentListingBlock, AGENT_ID_REQUIRED_CODE } from '../agentIdentity.js';
import { reportError } from '../errors.js';
import { publicFacility } from '../stayExtras.js';

const router = Router();

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

// Buffers stay in memory just long enough to stream to Cloudinary -- same
// pattern as server/routes/listings.js.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

function uploadToCloudinary(buffer, folder) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream({ folder }, (err, result) => {
      if (err) reject(err); else resolve(result);
    });
    stream.end(buffer);
  });
}

// GET /api/properties/mine — caller's own buildings, any status. Defined
// before GET /:id so 'mine' isn't swallowed as an :id param, same ordering
// listings.js uses for its own /mine route.
router.get('/mine', requireAuth, async (req, res) => {
  try {
    const rows = await db('properties').where({ agent_id: req.user.id }).orderBy('created_at', 'desc');
    res.json(rows);
  } catch (err) { reportError(err, { route: 'GET /api/properties/mine', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// GET /api/properties/:id — public. The building plus its live unit-type
// listings, fetched fresh rather than relying on a client-side cache that
// may be filtered or paginated and miss a cheaper unit type.
router.get('/:id', async (req, res) => {
  try {
    const row = await db('properties').where({ id: req.params.id }).first();
    if (!row || row.status !== 'live') return res.status(404).json({ error: 'Not found' });
    const unit_types = await db('listings')
      .where({ property_id: row.id, status: 'live' })
      .select('id', 'title', 'unit_type', 'type', 'price', 'price_unit',
        'bedrooms', 'bathrooms', 'size', 'unit_count', 'photos', 'cover_photo');
    if (!unit_types.length) return res.status(404).json({ error: 'Not found' });
    // The building's facilities, for its stay room types (same scope as the
    // booking modal's add-ons).
    const facilities = unit_types.some(u => u.type === 'stay')
      ? await db('listing_facilities').where({ property_id: row.id, status: 'live' }).orderBy('id', 'asc')
        .select('id', 'name', 'description', 'price', 'rate_unit', 'photos', 'cover_photo')
      : [];
    res.json({ ...row, unit_types, facilities: facilities.map(publicFacility) });
  } catch (err) { reportError(err, { route: 'GET /api/properties/:id', userId: req.user?.id }); res.status(500).json({ error: err.message }); }
});

// POST /api/properties — landlord, agent, or host, same role list POST
// /api/listings uses: a multi-unit development for sale is a plausible agent
// listing too, not just a landlord rental, and a host's hotel/property IS a
// building with several room types -- the exact shape this table models.
router.post('/', requireAuth, requireRole('landlord','agent','host','admin'), async (req, res) => {
  try {
    const { title, county, town, area, description, lat, lng } = req.body;
    if (!title || !county || !town) {
      return res.status(400).json({ error: 'title, county, town required' });
    }
    const idBlock = await agentListingBlock(db, req.user);
    if (idBlock) return res.status(403).json({ error: idBlock, code: AGENT_ID_REQUIRED_CODE });
    const [{ id }] = await db('properties').insert({
      title, county, town, area, description, lat, lng,
      agent_id: req.user.id,
      status: req.user.role === 'landlord' && req.body.save_as_draft === true ? 'draft' : 'pending',
    }).returning('id');
    const savedPrivately = req.user.role === 'landlord' && req.body.save_as_draft === true;
    res.status(201).json({
      id,
      status: savedPrivately ? 'draft' : 'pending',
      message: savedPrivately ? 'Property saved privately' : 'Property submitted for review',
    });
  } catch (err) { reportError(err, { route: 'POST /api/properties', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// Submit a privately saved property after at least one unit type has been
// prepared for listing. The existing admin review gate remains unchanged.
router.post('/:id/submit', requireAuth, async (req, res) => {
  try {
    const result = await db.transaction(async trx => {
      const property = await trx('properties').where({ id: req.params.id }).forUpdate().first();
      if (!property) return { status: 404, error: 'Property not found' };
      if (property.agent_id !== req.user.id) return { status: 403, error: 'Not your property' };
      if (property.status !== 'draft') {
        return { status: 409, error: 'Only privately saved properties can be submitted from this flow' };
      }
      const unitType = await trx('listings')
        .where({ property_id: property.id, agent_id: req.user.id })
        .whereIn('status', ['pending', 'live'])
        .first('id');
      if (!unitType) return { status: 409, error: 'Add at least one unit type before listing this property' };

      await trx('properties').where({ id: property.id, status: 'draft' }).update({
        status: 'pending',
        updated_at: new Date(),
      });
      return { status: 200 };
    });
    if (result.status !== 200) return res.status(result.status).json({ error: result.error });
    res.json({ message: 'Property submitted for platform review', status: 'pending' });
  } catch (err) { reportError(err, { route: 'POST /api/properties/:id/submit', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// Archiving a property archives every one of its unit types along with it --
// a building that's gone (sold, demolished, taken off the market) can't be
// left with live or pending listings still pointing at it. Each unit type
// can still be restored and resubmitted individually later; restoring the
// property itself only ever returns the property to draft, same granularity
// as server/routes/listings.js's own restore.
router.post('/:id/archive', requireAuth, requireRole('landlord'), async (req, res) => {
  try {
    const result = await db.transaction(async trx => {
      const property = await trx('properties').where({ id: req.params.id }).forUpdate().first();
      if (!property) return { status: 404, error: 'Property not found' };
      if (property.agent_id !== req.user.id) return { status: 403, error: 'Not your property' };
      if (property.status === 'archived') return { status: 409, error: 'This property is already archived' };
      await trx('properties').where({ id: property.id }).update({ status: 'archived', updated_at: new Date() });
      await trx('listings').where({ property_id: property.id }).whereNot({ status: 'archived' })
        .update({ status: 'archived', updated_at: new Date() });
      return { status: 200 };
    });
    if (result.status !== 200) return res.status(result.status).json({ error: result.error });
    res.json({ message: 'Property and its unit types archived', status: 'archived' });
  } catch (err) { reportError(err, { route: 'POST /api/properties/:id/archive', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

router.post('/:id/restore', requireAuth, requireRole('landlord'), async (req, res) => {
  try {
    const property = await db('properties').where({ id: req.params.id }).first();
    if (!property) return res.status(404).json({ error: 'Property not found' });
    if (property.agent_id !== req.user.id) return res.status(403).json({ error: 'Not your property' });
    if (property.status !== 'archived') return res.status(409).json({ error: 'This property is not archived' });
    await db('properties').where({ id: property.id }).update({ status: 'draft', updated_at: new Date() });
    res.json({ message: 'Property restored privately', status: 'draft' });
  } catch (err) { reportError(err, { route: 'POST /api/properties/:id/restore', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// PUT /api/properties/:id
router.put('/:id', requireAuth, async (req, res) => {
  try {
    const row = await db('properties').where({ id: req.params.id }).first();
    if (!row) return res.status(404).json({ error: 'Not found' });
    const isAdmin = can(req.user, 'listings.manage');
    if (row.agent_id !== req.user.id && !isAdmin) {
      return res.status(403).json({ error: 'Not your property' });
    }
    if (row.status === 'archived' && !isAdmin) {
      return res.status(409).json({ error: 'This property is archived — restore it first' });
    }
    const allowed = ['title', 'county', 'town', 'area', 'description', 'photos', 'cover_photo', 'lat', 'lng'];
    if (isAdmin) allowed.push('status');
    const update = {};
    allowed.forEach(k => { if (req.body[k] !== undefined) update[k] = req.body[k]; });
    await db('properties').where({ id: req.params.id }).update(update);
    res.json({ message: 'Updated' });
  } catch (err) { reportError(err, { route: 'PUT /api/properties/:id', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// POST /api/properties/:id/photos — shared building photos. A separate step
// from POST / for the same reason listings.js splits it out: that route
// takes a plain JSON body, this one needs multipart/form-data for files.
router.post('/:id/photos', requireAuth, upload.array('photos', 20), async (req, res) => {
  try {
    const property = await db('properties').where({ id: req.params.id }).first();
    if (!property) return res.status(404).json({ error: 'Property not found' });
    if (property.agent_id !== req.user.id && !can(req.user, 'listings.manage')) {
      return res.status(403).json({ error: 'Not your property' });
    }
    if (!req.files || !req.files.length) return res.status(400).json({ error: 'No photos provided' });

    const uploaded = await Promise.all(
      req.files.map(f => uploadToCloudinary(f.buffer, `omari/properties/${property.id}`))
    );
    const urls = uploaded.map(u => u.secure_url);
    const existingPhotos = Array.isArray(property.photos) ? property.photos : [];
    const photos = existingPhotos.concat(urls);
    const coverPhoto = property.cover_photo || urls[0];
    await db('properties').where({ id: property.id }).update({
      photos: JSON.stringify(photos),
      cover_photo: coverPhoto,
    });
    res.json({ message: 'Photos uploaded', photos, cover_photo: coverPhoto });
  } catch (err) { reportError(err, { route: 'POST /api/properties/:id/photos', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

export default router;
