import { Router } from 'express';
import jwt from 'jsonwebtoken';
import { db } from '../db.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { reportError } from '../errors.js';
import { nairobiDateString } from '../../shared/stay-pricing.js';
import { whereAgentFeatured, selectAgentFeatured } from '../featuring.js';

const router = Router();

// Starting point for "handles premium listings" -- not a self-declared tag
// (benchmarked: Zillow shows an agent's real sold-price range instead of a
// chosen label). Tune once there's real pricing data to look at.
const LUXURY_PRICE_THRESHOLD = 20000000; // KES

// GET /api/agents
router.get('/', async (req, res) => {
  try {
    const { location, tier, q, featured, limit = 20 } = req.query;
    // Pro placement (shared/plans.js): agents paying for Agent Pro are
    // listed first and carry is_pro for a badge. Only real payments count --
    // during the launch free period and trials everyone has Pro features,
    // but nobody has bought placement, so the order is unchanged.
    const today = nairobiDateString();
    let query = db('agents')
      .join('users', 'agents.user_id', 'users.id')
      .leftJoin('subscriptions as sub', function () {
        this.on('sub.user_id', '=', 'agents.user_id').andOn('sub.plan', '=', db.raw('?', ['agent_pro']));
      })
      .select('agents.*', 'users.name', 'users.email', 'users.phone', 'users.avatar_url',
        db.raw('coalesce(sub.paid_through >= ?::date, false) as is_pro', [today]))
      .where('agents.verified', true)
      .orderByRaw('coalesce(sub.paid_through >= ?::date, false) desc', [today])
      // created_at as a tiebreaker (same fix as WI-59's identical bug on
      // GET /api/services/market/providers): with no secondary sort, a tie
      // at rating 0 -- which every never-reviewed agent starts at --
      // resolves in arbitrary database row order, so a newly-verified
      // agent isn't guaranteed to land in the first `limit` rows once
      // enough other zero-rated agents exist. Newest-first among ties
      // means a fresh verification is reliably visible immediately.
      .orderBy([{ column: 'agents.rating', order: 'desc' }, { column: 'agents.created_at', order: 'desc' }])
      .limit(Number(limit));
    // "Areas served" is derived from the agent's own real live listings
    // rather than trusted from a single self-declared field, which can go
    // stale or just be wrong the moment they start working a different area
    // -- benchmarked against how BuyRentKenya organizes its own agent
    // directory by real area, not a self-picked tag. agents.location is kept
    // only as the day-one bootstrap for an agent with no listings yet; the
    // moment they have one live listing anywhere, their self-declared value
    // stops counting on its own.
    if (location) {
      query = query.where(function () {
        this.whereExists(function () {
          this.select(1).from('listings')
            .whereRaw('listings.agent_id = agents.user_id')
            .andWhere('listings.county', location)
            .andWhere('listings.status', 'live');
        }).orWhere(function () {
          this.whereNotExists(function () {
            this.select(1).from('listings')
              .whereRaw('listings.agent_id = agents.user_id')
              .andWhere('listings.status', 'live');
          }).andWhere('agents.location', location);
        });
      });
    }
    if (tier === 'luxury') {
      query = query.whereExists(function () {
        this.select(1).from('listings')
          .whereRaw('listings.agent_id = agents.user_id')
          .andWhere('listings.type', 'buy')
          .andWhere('listings.status', 'live')
          .andWhere('listings.price', '>=', LUXURY_PRICE_THRESHOLD);
      });
    }
    if (q) query = query.whereILike('users.name', `%${q}%`);
    // Featured agents (shared/featuring.js): a verified, unexpired EARB
    // licence, or an admin's approval. Every agent row says whether it is
    // one, and ?featured=true returns only those (the home page's Featured
    // Agents).
    query = selectAgentFeatured(query, db);
    if (featured === 'true') query = whereAgentFeatured(query, db);
    res.json(await query);
  } catch (err) { reportError(err, { route: 'GET /api/agents', userId: req.user?.id }); res.status(500).json({ error: err.message }); }
});

// GET /api/agents/me — the signed-in agent's own card, for the card editor.
router.get('/me', requireAuth, requireRole('agent'), async (req, res) => {
  try {
    const agent = await db('agents').join('users', 'agents.user_id', 'users.id')
      .where('agents.user_id', req.user.id)
      .first('agents.id', 'agents.user_id', 'agents.agency_name', 'agents.location', 'agents.total_sales', 'agents.rating',
        'agents.review_count', 'agents.verified', 'users.name', 'users.avatar_url');
    if (!agent) return res.status(404).json({ error: 'Agent profile not found' });
    res.json(agent);
  } catch (err) { reportError(err, { route: 'GET /api/agents/me', userId: req.user.id }); res.status(500).json({ error: 'Could not load your card' }); }
});

// PUT /api/agents/me — the one figure an agent enters themselves. Cards say
// it is reported by the agent; OMARI doesn't check it.
router.put('/me', requireAuth, requireRole('agent'), async (req, res) => {
  try {
    const total = req.body.total_sales;
    if (typeof total !== 'number' || !Number.isInteger(total) || total < 0 || total > 9999) {
      return res.status(400).json({ error: 'Enter a whole number of properties sold, from 0 to 9999' });
    }
    const changed = await db('agents').where({ user_id: req.user.id }).update({ total_sales: total, updated_at: new Date() });
    if (!changed) return res.status(404).json({ error: 'Agent profile not found' });
    res.json({ message: 'Card saved', total_sales: total });
  } catch (err) { reportError(err, { route: 'PUT /api/agents/me', userId: req.user.id }); res.status(500).json({ error: 'Could not save your card' }); }
});

// ── Ratings ─────────────────────────────────────────────────────────────
// A rating has to come from a real client: a signed-in person who has
// messaged this agent on OMARI and had a reply. One rating each, which they
// can change. New agents start with none, never a made-up score.
async function ratingBlock(conn, agent, userId) {
  if (!agent || !agent.verified) return { status: 404, error: 'Agent not found' };
  if (agent.user_id === userId) return { status: 403, error: 'You can’t rate yourself' };
  const wrote = await conn('messages').where({ sender_id: userId, recipient_id: agent.user_id }).first('id');
  const replied = await conn('messages').where({ sender_id: agent.user_id, recipient_id: userId }).first('id');
  if (!wrote || !replied) return { status: 403, error: 'Message this agent on OMARI first. You can rate them once they have replied.' };
  return null;
}
const agentIdParam = req => (/^\d{1,9}$/.test(req.params.id) ? Number(req.params.id) : 0);

router.get('/:id/rating', requireAuth, async (req, res) => {
  try {
    const agent = await db('agents').where({ id: agentIdParam(req) }).first();
    const block = await ratingBlock(db, agent, req.user.id);
    if (block && block.status === 404) return res.status(404).json({ error: block.error });
    const mine = await db('agent_ratings').where({ agent_id: agent.id, user_id: req.user.id }).first('stars');
    res.json({ can_rate: !block, reason: block ? block.error : null, stars: mine ? mine.stars : null });
  } catch (err) { reportError(err, { route: 'GET /api/agents/:id/rating', userId: req.user.id }); res.status(500).json({ error: 'Could not check your rating' }); }
});

router.post('/:id/rating', requireAuth, async (req, res) => {
  try {
    const { stars } = req.body;
    if (!Number.isInteger(stars) || stars < 1 || stars > 5) return res.status(400).json({ error: 'Choose 1 to 5 stars' });
    const result = await db.transaction(async trx => {
      const agent = await trx('agents').where({ id: agentIdParam(req) }).forUpdate().first();
      const block = await ratingBlock(trx, agent, req.user.id);
      if (block) return block;
      await trx('agent_ratings').insert({ agent_id: agent.id, user_id: req.user.id, stars })
        .onConflict(['agent_id', 'user_id']).merge({ stars, updated_at: new Date() });
      const totals = await trx('agent_ratings').where({ agent_id: agent.id }).avg('stars as avg').count('* as n').first();
      const saved = { rating: Number(Number(totals.avg).toFixed(1)), review_count: Number(totals.n) };
      await trx('agents').where({ id: agent.id }).update(saved);
      return saved;
    });
    if (result.error) return res.status(result.status).json({ error: result.error });
    res.json({ message: 'Rating saved', ...result });
  } catch (err) { reportError(err, { route: 'POST /api/agents/:id/rating', userId: req.user.id }); res.status(500).json({ error: 'Could not save your rating' }); }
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
