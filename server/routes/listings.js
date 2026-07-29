import { Router } from 'express';
import multer from 'multer';
import { v2 as cloudinary } from 'cloudinary';
import { db } from '../db.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

const router = Router();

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

// GET /api/listings
router.get('/', async (req, res) => {
  try {
    const { type, county, min_price, max_price, beds, q, featured, limit = 50, offset = 0 } = req.query;
    let query = db('listings as l')
      .join('users as u', 'l.agent_id', 'u.id')
      .where('l.status', 'live');
    if (type)      query = query.where('l.type', type);
    if (county)    query = query.where('l.county', county);
    if (min_price) query = query.where('l.price', '>=', Number(min_price));
    if (max_price) query = query.where('l.price', '<=', Number(max_price));
    if (beds)      query = query.where('l.bedrooms', '>=', Number(beds));
    if (featured)  query = query.where('l.featured', true);
    if (q) {
      const s = `%${q}%`;
      query = query.where(b => b.whereLike('l.title', s).orWhereLike('l.area', s).orWhereLike('l.town', s));
    }
    const total = await query.clone().count('l.id as count').first();
    const rows  = await query.clone()
      .orderBy('l.created_at', 'desc').limit(Number(limit)).offset(Number(offset))
      .select('l.*', 'u.name as agent_name', 'u.phone as agent_phone');
    res.json({ total: total.count, data: rows });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// GET /api/listings/mine — caller's own listings, any status
router.get('/mine', requireAuth, async (req, res) => {
  try {
    const rows = await db('listings').where({ agent_id: req.user.id }).orderBy('created_at', 'desc');
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// GET /api/listings/:id
router.get('/:id', async (req, res) => {
  try {
    const row = await db('listings').where({ id: req.params.id }).first();
    if (!row) return res.status(404).json({ error: 'Not found' });
    await db('listings').where({ id: row.id }).increment('views', 1);
    res.json(row);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// POST /api/listings — agent or landlord only
router.post('/', requireAuth, requireRole('agent','landlord','admin'), async (req, res) => {
  try {
    const { title, type, county, town, area, price, price_unit, bedrooms, bathrooms,
            size, description, features, zoning, nightly_rate, cleaning_fee } = req.body;
    if (!title || !type || !county || !town || !price) {
      return res.status(400).json({ error: 'title, type, county, town, price required' });
    }
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g,'-') + '-' + Date.now();
    const [{ id }] = await db('listings').insert({
      slug, title, type, county, town, area, price, price_unit,
      bedrooms, bathrooms, size, description,
      features: JSON.stringify(features || []),
      zoning, nightly_rate, cleaning_fee,
      agent_id: req.user.id, status: 'pending',
    }).returning('id');
    res.status(201).json({ id, slug, message: 'Listing submitted for review' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// PUT /api/listings/:id
router.put('/:id', requireAuth, async (req, res) => {
  try {
    const row = await db('listings').where({ id: req.params.id }).first();
    if (!row) return res.status(404).json({ error: 'Not found' });
    const isAdmin = req.user.role === 'admin';
    if (row.agent_id !== req.user.id && !isAdmin) {
      return res.status(403).json({ error: 'Not your listing' });
    }
    const allowed = ['title','price','description','features','photos','cover_photo'];
    if (isAdmin) allowed.push('status');
    const update  = {};
    allowed.forEach(k => { if (req.body[k] !== undefined) update[k] = req.body[k]; });
    await db('listings').where({ id: req.params.id }).update(update);
    res.json({ message: 'Updated' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// POST /api/listings/:id/photos — attach photos to an already-created listing.
// Kept as its own step rather than folded into POST / above, since that route
// takes a plain JSON body and this one needs multipart/form-data for files.
router.post('/:id/photos', requireAuth, upload.array('photos', 20), async (req, res) => {
  try {
    const listing = await db('listings').where({ id: req.params.id }).first();
    if (!listing) return res.status(404).json({ error: 'Listing not found' });
    if (listing.agent_id !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Not your listing' });
    }
    if (!req.files || !req.files.length) return res.status(400).json({ error: 'No photos provided' });

    const uploaded = await Promise.all(
      req.files.map(f => uploadToCloudinary(f.buffer, `nyumba/listings/${listing.id}`))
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
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// DELETE /api/listings/:id
router.delete('/:id', requireAuth, async (req, res) => {
  try {
    const row = await db('listings').where({ id: req.params.id }).first();
    if (!row) return res.status(404).json({ error: 'Not found' });
    if (row.agent_id !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Not your listing' });
    }
    await db('listings').where({ id: req.params.id }).delete();
    res.json({ message: 'Deleted' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

export default router;
