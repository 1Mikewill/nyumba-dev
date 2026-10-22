import { Router } from 'express';
import jwt from 'jsonwebtoken';
import { db } from '../db.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { reportError } from '../errors.js';

const router = Router();

// GET /api/agents
router.get('/', async (req, res) => {
  try {
    const { location, q, limit = 20 } = req.query;
    let query = db('agents')
      .join('users', 'agents.user_id', 'users.id')
      .select('agents.*', 'users.name', 'users.email', 'users.phone', 'users.avatar_url')
      .where('agents.verified', true)
      // created_at as a tiebreaker (same fix as WI-59's identical bug on
      // GET /api/services/market/providers): with no secondary sort, a tie
      // at rating 0 -- which every never-reviewed agent starts at --
      // resolves in arbitrary database row order, so a newly-verified
      // agent isn't guaranteed to land in the first `limit` rows once
      // enough other zero-rated agents exist. Newest-first among ties
      // means a fresh verification is reliably visible immediately.
      .orderBy([{ column: 'agents.rating', order: 'desc' }, { column: 'agents.created_at', order: 'desc' }])
      .limit(Number(limit));
    if (location) query = query.where('agents.location', location);
    if (q) query = query.whereLike('users.name', `%${q}%`);
    res.json(await query);
  } catch (err) { reportError(err, { route: 'GET /api/agents', userId: req.user?.id }); res.status(500).json({ error: err.message }); }
});

// GET /api/agents/:id
router.get('/:id', async (req, res) => {
  try {
    const agent = await db('agents')
      .join('users', 'agents.user_id', 'users.id')
      .select('agents.*', 'users.name', 'users.email', 'users.phone', 'users.avatar_url')
      .where('agents.id', req.params.id).first();
    if (!agent) return res.status(404).json({ error: 'Agent not found' });
    const listings = await db('listings')
      .where({ agent_id: agent.user_id, status: 'live' })
      .limit(10);
    res.json({ ...agent, listings });
  } catch (err) { reportError(err, { route: 'GET /api/agents/:id', userId: req.user?.id }); res.status(500).json({ error: err.message }); }
});

// POST /api/agents — register as agent
router.post('/', requireAuth, async (req, res) => {
  try {
    const { license_number, agency_name, location, years_experience, bio, specialties } = req.body;
    const existing = await db('agents').where({ user_id: req.user.id }).first();
    if (existing) return res.status(409).json({ error: 'Already registered as agent' });
    const [{ id }] = await db('agents').insert({
      user_id: req.user.id, license_number, agency_name,
      location, years_experience, bio,
      specialties: JSON.stringify(specialties || []),
    }).returning('id');
    await db('users').where({ id: req.user.id }).update({ role: 'agent' });

    const user = await db('users').where({ id: req.user.id })
      .select('id', 'name', 'email', 'phone', 'role', 'token_version').first();
    const token = jwt.sign(
      { id: user.id, email: user.email, role: user.role, token_version: user.token_version || 0 },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
    );
    delete user.token_version;

    res.status(201).json({ id, token, user, message: 'Agent profile created — pending verification' });
  } catch (err) { reportError(err, { route: 'POST /api/agents', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

export default router;
