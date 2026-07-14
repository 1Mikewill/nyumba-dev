import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

const router = Router();

// GET /api/listings
router.get('/', async (req, res) => {
  try {
    const { type, county, min_price, max_price, beds, q, featured, limit = 50, offset = 0 } = req.query;
    let query = db('listings').where({ status: 'live' });
    if (type)      query = query.where({ type });
    if (county)    query = query.where({ county });
    if (min_price) query = query.where('price', '>=', Number(min_price));
    if (max_price) query = query.where('price', '<=', Number(max_price));
    if (beds)      query = query.where('bedrooms', '>=', Number(beds));
    if (featured)  query = query.where({ featured: true });
    if (q) {
      const s = `%${q}%`;
      query = query.where(b => b.whereLike('title', s).orWhereLike('area', s).orWhereLike('town', s));
    }
    const total = await query.clone().count('id as count').first();
    const rows  = await query.clone().orderBy('created_at', 'desc').limit(Number(limit)).offset(Number(offset));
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
