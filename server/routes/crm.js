import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

const router = Router();

// ── LEADS ──────────────────────────────────────────────────────────────────

// GET /api/crm/leads — agent's leads, optionally filtered by stage
router.get('/leads', requireAuth, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const { stage, q, limit = 100 } = req.query;
    let query = db('leads')
      .where({ agent_id: req.user.id, archived: false })
      .orderBy('updated_at', 'desc')
      .limit(Number(limit));
    if (stage) query = query.where({ stage });
    if (q) {
      const s = `%${q}%`;
      query = query.where(b => b.whereLike('name', s).orWhereLike('phone', s).orWhereLike('email', s));
    }
    res.json(await query);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// GET /api/crm/leads/pipeline — kanban view grouped by stage
router.get('/leads/pipeline', requireAuth, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const stages = ['new_inquiry','qualified','viewing_booked','viewed','offer_made','closed','lost'];
    const leads = await db('leads')
      .where({ agent_id: req.user.id, archived: false })
      .orderBy('updated_at', 'desc');
    const pipeline = {};
    stages.forEach(s => { pipeline[s] = leads.filter(l => l.stage === s); });
    res.json({ pipeline, stages, total: leads.length });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// POST /api/crm/leads — create a new lead
router.post('/leads', requireAuth, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const { name, phone, email, source = 'direct', stage = 'new_inquiry',
            property_type, preferred_location, budget_min, budget_max, notes } = req.body;
    if (!name || !phone) return res.status(400).json({ error: 'name and phone required' });
    const [{ id }] = await db('leads').insert({
      agent_id: req.user.id, name, phone, email, source, stage,
      property_type, preferred_location, budget_min, budget_max, notes,
    }).returning('id');
    res.status(201).json({ id, message: 'Lead created' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// PATCH /api/crm/leads/:id/stage — move lead in pipeline
router.patch('/leads/:id/stage', requireAuth, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const { stage } = req.body;
    const valid = ['new_inquiry','qualified','viewing_booked','viewed','offer_made','closed','lost'];
    if (!valid.includes(stage)) return res.status(400).json({ error: 'Invalid stage' });
    const lead = await db('leads').where({ id: req.params.id, agent_id: req.user.id }).first();
    if (!lead) return res.status(404).json({ error: 'Lead not found' });
    await db('leads').where({ id: req.params.id }).update({ stage, updated_at: new Date() });
    res.json({ message: 'Stage updated', stage });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// PUT /api/crm/leads/:id — update lead details
router.put('/leads/:id', requireAuth, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const lead = await db('leads').where({ id: req.params.id, agent_id: req.user.id }).first();
    if (!lead) return res.status(404).json({ error: 'Lead not found' });
    const allowed = ['name','phone','email','source','stage','property_type',
                     'preferred_location','budget_min','budget_max','notes','matched_listing_id'];
    const update = {};
    allowed.forEach(k => { if (req.body[k] !== undefined) update[k] = req.body[k]; });
    update.updated_at = new Date();
    await db('leads').where({ id: req.params.id }).update(update);
    res.json({ message: 'Lead updated' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// DELETE /api/crm/leads/:id — archive a lead
router.delete('/leads/:id', requireAuth, requireRole('agent', 'admin'), async (req, res) => {
  try {
    await db('leads').where({ id: req.params.id, agent_id: req.user.id })
      .update({ archived: true, updated_at: new Date() });
    res.json({ message: 'Lead archived' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── CLIENT PREFERENCES ─────────────────────────────────────────────────────

// GET /api/crm/matches — smart property matching for agent's leads
router.get('/matches', requireAuth, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const { listing_id } = req.query;
    if (!listing_id) return res.status(400).json({ error: 'listing_id required' });
    const listing = await db('listings').where({ id: listing_id }).first();
    if (!listing) return res.status(404).json({ error: 'Listing not found' });

    // Find leads that match this listing
    const leads = await db('leads')
      .where({ agent_id: req.user.id, archived: false })
      .whereNotIn('stage', ['closed', 'lost']);

    const matches = leads.filter(lead => {
      const inBudget = (!lead.budget_min || listing.price >= lead.budget_min) &&
                       (!lead.budget_max || listing.price <= lead.budget_max);
      const locationMatch = !lead.preferred_location ||
        listing.town?.toLowerCase().includes(lead.preferred_location.toLowerCase()) ||
        listing.area?.toLowerCase().includes(lead.preferred_location.toLowerCase());
      const typeMatch = !lead.property_type ||
        listing.property_type?.toLowerCase() === lead.property_type.toLowerCase();
      return inBudget && locationMatch;
    });

    res.json({ listing, matches, count: matches.length });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── VIEWINGS ───────────────────────────────────────────────────────────────

// GET /api/crm/viewings
router.get('/viewings', requireAuth, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const viewings = await db('viewings')
      .where({ agent_id: req.user.id })
      .orderBy('scheduled_at', 'asc');
    res.json(viewings);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// POST /api/crm/viewings — schedule a viewing
router.post('/viewings', requireAuth, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const { lead_id, listing_id, scheduled_at, deposit_amount = 500 } = req.body;
    if (!lead_id || !listing_id || !scheduled_at) {
      return res.status(400).json({ error: 'lead_id, listing_id, scheduled_at required' });
    }
    const lead = await db('leads').where({ id: lead_id, agent_id: req.user.id }).first();
    if (!lead) return res.status(404).json({ error: 'Lead not found' });
    const [{ id }] = await db('viewings').insert({
      lead_id, listing_id, agent_id: req.user.id,
      scheduled_at, deposit_amount, status: 'pending',
    }).returning('id');
    // Also move lead to 'viewing_booked' stage
    await db('leads').where({ id: lead_id }).update({ stage: 'viewing_booked', updated_at: new Date() });
    res.status(201).json({ id, message: 'Viewing scheduled' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// PATCH /api/crm/viewings/:id — update status (confirmed, completed, ghosted)
router.patch('/viewings/:id', requireAuth, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const { status, feedback } = req.body;
    const viewing = await db('viewings').where({ id: req.params.id, agent_id: req.user.id }).first();
    if (!viewing) return res.status(404).json({ error: 'Viewing not found' });
    const update = { updated_at: new Date() };
    if (status) update.status = status;
    if (feedback) update.feedback = feedback;
    await db('viewings').where({ id: req.params.id }).update(update);

    // If completed, move lead to 'viewed'
    if (status === 'completed' && viewing.lead_id) {
      await db('leads').where({ id: viewing.lead_id }).update({ stage: 'viewed', updated_at: new Date() });
    }
    res.json({ message: 'Viewing updated' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── COMMISSIONS ────────────────────────────────────────────────────────────

// GET /api/crm/commissions
router.get('/commissions', requireAuth, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const rows = await db('commissions')
      .where({ agent_id: req.user.id })
      .orderBy('created_at', 'desc');

    const stats = {
      earned_this_month: 0,
      pending_total: 0,
      pipeline_value: 0,
      paid_ytd: 0,
    };
    const now = new Date();
    rows.forEach(r => {
      const created = new Date(r.created_at);
      if (r.status === 'paid') {
        stats.paid_ytd += Number(r.commission_amount);
        if (created.getMonth() === now.getMonth() && created.getFullYear() === now.getFullYear()) {
          stats.earned_this_month += Number(r.commission_amount);
        }
      }
      if (r.status === 'pending') stats.pending_total += Number(r.commission_amount);
    });

    res.json({ commissions: rows, stats });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// POST /api/crm/commissions — record a deal
router.post('/commissions', requireAuth, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const { listing_id, lead_id, deal_type = 'sale', property_price,
            commission_rate, expected_date, notes } = req.body;
    if (!property_price || !commission_rate) {
      return res.status(400).json({ error: 'property_price and commission_rate required' });
    }
    const commission_amount = property_price * commission_rate;
    const [{ id }] = await db('commissions').insert({
      agent_id: req.user.id, listing_id, lead_id, deal_type,
      property_price, commission_rate, commission_amount,
      expected_date, notes, status: 'pending',
    }).returning('id');
    res.status(201).json({ id, commission_amount, message: 'Commission recorded' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// PATCH /api/crm/commissions/:id/paid — mark commission as paid
router.patch('/commissions/:id/paid', requireAuth, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const { mpesa_ref } = req.body;
    await db('commissions').where({ id: req.params.id, agent_id: req.user.id })
      .update({ status: 'paid', paid_date: new Date(), mpesa_ref, updated_at: new Date() });
    res.json({ message: 'Commission marked as paid' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── EARB LICENCE ───────────────────────────────────────────────────────────

// GET /api/crm/licence
router.get('/licence', requireAuth, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const agent = await db('agents').where({ user_id: req.user.id }).first();
    if (!agent) return res.status(404).json({ error: 'Agent profile not found' });
    const licence = await db('agent_licences').where({ agent_id: agent.id }).first();
    res.json(licence || { status: 'not_registered' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// POST /api/crm/licence — submit EARB licence
router.post('/licence', requireAuth, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const { earb_number, issue_date, expiry_date } = req.body;
    if (!earb_number) return res.status(400).json({ error: 'earb_number required' });
    const agent = await db('agents').where({ user_id: req.user.id }).first();
    if (!agent) return res.status(404).json({ error: 'Agent profile not found' });

    const existing = await db('agent_licences').where({ agent_id: agent.id }).first();
    if (existing) {
      await db('agent_licences').where({ agent_id: agent.id })
        .update({ earb_number, issue_date, expiry_date, status: 'pending', updated_at: new Date() });
    } else {
      await db('agent_licences').insert({ agent_id: agent.id, earb_number, issue_date, expiry_date });
    }
    res.json({ message: 'Licence submitted for verification' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── PERFORMANCE DASHBOARD ──────────────────────────────────────────────────

// GET /api/crm/performance
router.get('/performance', requireAuth, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const agentId = req.user.id;
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

    const [totalLeads, monthLeads, viewings, closedDeals, commData] = await Promise.all([
      db('leads').where({ agent_id: agentId, archived: false }).count('id as n').first(),
      db('leads').where({ agent_id: agentId, archived: false }).where('created_at', '>=', monthStart).count('id as n').first(),
      db('viewings').where({ agent_id: agentId }).count('id as n').first(),
      db('leads').where({ agent_id: agentId, stage: 'closed' }).count('id as n').first(),
      db('commissions').where({ agent_id: agentId, status: 'paid' }).sum('commission_amount as total').first(),
    ]);

    const leadsBySource = await db('leads')
      .where({ agent_id: agentId })
      .groupBy('source')
      .select('source', db.raw('count(*) as count'));

    const totalLeadsN = Number(totalLeads.n) || 0;
    const closedN = Number(closedDeals.n) || 0;

    res.json({
      total_leads: totalLeadsN,
      leads_this_month: Number(monthLeads.n) || 0,
      total_viewings: Number(viewings.n) || 0,
      closed_deals: closedN,
      conversion_rate: totalLeadsN > 0 ? ((closedN / totalLeadsN) * 100).toFixed(1) : '0.0',
      commission_earned_kes: Number(commData.total) || 0,
      leads_by_source: leadsBySource,
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── MARKET INTELLIGENCE ────────────────────────────────────────────────────

// GET /api/crm/market — CMA data for a location
router.get('/market', requireAuth, async (req, res) => {
  try {
    const { location } = req.query;
    let query = db('market_data').orderBy('period', 'desc').limit(20);
    if (location) query = query.where('location', location);
    const data = await query;

    // Also fetch comparable listings
    let comparables = db('listings').where({ status: 'live' }).limit(5);
    if (location) comparables = comparables.where('town', location);
    const comps = await comparables;

    res.json({ market_data: data, comparables: comps });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// POST /api/crm/market — admin seeds market data
router.post('/market', requireAuth, requireRole('admin'), async (req, res) => {
  try {
    const { location, property_type, avg_price_psm, avg_rent, avg_nightly_rate,
            occupancy_rate, price_change_pct, trend, period } = req.body;
    const [{ id }] = await db('market_data').insert({
      location, property_type, avg_price_psm, avg_rent, avg_nightly_rate,
      occupancy_rate, price_change_pct, trend, period,
    }).returning('id');
    res.status(201).json({ id });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

export default router;
