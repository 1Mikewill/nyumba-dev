import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

const router = Router();

function svcRef() {
  return 'SVC-' + Date.now().toString(36).toUpperCase();
}

// ── PROVIDERS ──────────────────────────────────────────────────────────────

// GET /api/services/market/providers
router.get('/providers', async (req, res) => {
  try {
    const { skill, location, q, top_pro, limit = 30 } = req.query;
    let query = db('service_providers')
      .where({ verified: true, available: true })
      .orderBy('rating', 'desc')
      .limit(Number(limit));
    if (location) query = query.where('location', location);
    if (top_pro)  query = query.where({ top_pro: true });
    if (q) query = query.whereLike('name', `%${q}%`);
    if (skill) query = query.whereLike('skills', `%${skill}%`);
    res.json(await query);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// GET /api/services/market/providers/me — caller's own provider profile
router.get('/providers/me', requireAuth, async (req, res) => {
  try {
    const provider = await db('service_providers').where({ user_id: req.user.id }).first();
    if (!provider) return res.status(404).json({ error: 'Not a provider' });
    res.json(provider);
  } catch (err) { res.status(500).json({ error: err.message }); }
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
    res.json({ ...provider, recent_reviews });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// POST /api/services/market/providers — register as service provider
router.post('/providers', requireAuth, async (req, res) => {
  try {
    const { name, phone, skills, location, hourly_rate, bio } = req.body;
    if (!name || !phone || !skills) {
      return res.status(400).json({ error: 'name, phone, and skills required' });
    }
    const existing = await db('service_providers').where({ user_id: req.user.id }).first();
    if (existing) return res.status(409).json({ error: 'Already registered as provider' });
    const [{ id }] = await db('service_providers').insert({
      user_id: req.user.id, name, phone,
      skills: JSON.stringify(Array.isArray(skills) ? skills : [skills]),
      location, hourly_rate, bio,
    }).returning('id');
    res.status(201).json({ id, message: 'Provider profile created — pending verification' });
  } catch (err) { res.status(500).json({ error: err.message }); }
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
    await db('service_providers').where({ id: req.params.id }).update(update);
    res.json({ message: 'Profile updated' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── SERVICE BOOKINGS ───────────────────────────────────────────────────────

// GET /api/services/market/bookings — customer sees their bookings
router.get('/bookings', requireAuth, async (req, res) => {
  try {
    const rows = await db('service_bookings')
      .where({ customer_id: req.user.id })
      .orderBy('created_at', 'desc');
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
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
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// POST /api/services/market/bookings — customer books a service
router.post('/bookings', requireAuth, async (req, res) => {
  try {
    const { provider_id, service_category, description, location,
            scheduled_at, estimated_hours = 2, emergency = false } = req.body;
    if (!service_category || !location || !scheduled_at) {
      return res.status(400).json({ error: 'service_category, location, scheduled_at required' });
    }

    // Calculate quoted amount
    let quoted_amount = null;
    if (provider_id) {
      const provider = await db('service_providers').where({ id: provider_id }).first();
      if (provider?.hourly_rate) {
        quoted_amount = provider.hourly_rate * estimated_hours;
        if (emergency) quoted_amount *= 1.5; // 50% surge for emergency
      }
    }

    const [{ id }] = await db('service_bookings').insert({
      reference: svcRef(), customer_id: req.user.id,
      provider_id, service_category, description, location,
      scheduled_at, estimated_hours, quoted_amount,
      emergency, status: 'pending',
    }).returning('id');
    res.status(201).json({ id, reference: (await db('service_bookings').where({ id }).first()).reference, quoted_amount });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// PATCH /api/services/market/bookings/:id/status — update booking status
router.patch('/bookings/:id/status', requireAuth, async (req, res) => {
  try {
    const { status, final_amount } = req.body;
    const valid = ['confirmed','in_progress','completed','cancelled'];
    if (!valid.includes(status)) return res.status(400).json({ error: 'Invalid status' });

    const booking = await db('service_bookings').where({ id: req.params.id }).first();
    if (!booking) return res.status(404).json({ error: 'Booking not found' });

    const update = { status, updated_at: new Date() };
    if (final_amount) update.final_amount = final_amount;
    await db('service_bookings').where({ id: req.params.id }).update(update);

    // Update provider's jobs count on completion
    if (status === 'completed' && booking.provider_id) {
      await db('service_providers')
        .where({ id: booking.provider_id })
        .increment('jobs_completed', 1);
    }
    res.json({ message: 'Status updated' });
  } catch (err) { res.status(500).json({ error: err.message }); }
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
  } catch (err) { res.status(500).json({ error: err.message }); }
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
  } catch (err) { res.status(500).json({ error: err.message }); }
});

export default router;
